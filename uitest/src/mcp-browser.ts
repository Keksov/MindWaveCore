// UF4.6 (UF-D12): MCP-сервер, отдающий песочницу приложения наружу как инструменты.
// Нужен, чтобы AI-слой мог работать через ЗАЛОГИНЕННЫЙ Claude Code CLI (`claude -p --mcp-config`),
// не требуя ANTHROPIC_API_KEY: браузером и песочницей владеет этот процесс, агентом — CLI.
// Запускается не руками, а из ai-explore-cli.ts. Переменные: UITEST_ARTIFACT_DIR (куда писать
// скриншоты и findings.json).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { appendFile, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { z } from "zod"
import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"

const artifactDir = process.env.UITEST_ARTIFACT_DIR ?? process.cwd()
await mkdir(artifactDir, { recursive: true })

let sandbox: SandboxServer | null = null
let browser: Browser | null = null
let page: Page | null = null
let shotCounter = 0
const pageErrors: string[] = []

/** Ленивая инициализация: CLI поднимает MCP-сервер заранее, а браузер нужен только под первый вызов. */
async function ensurePage(): Promise<Page> {
  if (page !== null) {
    return page
  }
  sandbox = await startSandboxServer({ log: () => {} })
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } })
  // Как в model-fuzz: рассаживаем плавающие панели, чтобы они не перекрывали тулбар.
  await context.addInitScript(() => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 190, w: 760, h: 660 },
      "undo-journal": { x: 800, y: 190, w: 380, h: 460 },
      "point-inspector": { x: 1190, y: 190, w: 390, h: 460 },
      "track-list": { x: 800, y: 660, w: 380, h: 200 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`mindwave-panel-${panelId}-mode`, "floating")
      localStorage.setItem(`mindwave-panel-${panelId}-float`, JSON.stringify(rect))
    }
  })
  const created = await context.newPage()
  created.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await created.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await created.waitForTimeout(1000)
  await preloadFixture(created, sandbox.fixturePaths[0]!)
  await created.waitForTimeout(1500)
  page = created
  return created
}

async function shoot(): Promise<{ data: string; file: string }> {
  const target = await ensurePage()
  shotCounter += 1
  const file = `shot-${String(shotCounter).padStart(3, "0")}.jpg`
  const buffer = await target.screenshot({ type: "jpeg", quality: 70 })
  await writeFile(join(artifactDir, file), buffer)
  return { data: buffer.toString("base64"), file }
}

const server = new McpServer({ name: "uitest-browser", version: "1.0.0" })

server.registerTool(
  "screenshot",
  {
    description: "Скриншот приложения (1600x900, координаты 1:1) + текущий URL и ошибки страницы.",
    inputSchema: {},
  },
  async () => {
    const target = await ensurePage()
    const shot = await shoot()
    const errors = pageErrors.splice(0)
    return {
      content: [
        { type: "text", text: `URL: ${target.url()}${errors.length > 0 ? `\nОШИБКИ СТРАНИЦЫ: ${errors.join(" | ")}` : ""}` },
        { type: "image", data: shot.data, mimeType: "image/jpeg" },
      ],
    }
  },
)

server.registerTool(
  "click",
  {
    description: "Клик по координатам скриншота.",
    inputSchema: { x: z.number(), y: z.number(), double: z.boolean().optional() },
  },
  async ({ x, y, double }) => {
    const target = await ensurePage()
    await target.mouse.click(x, y, { clickCount: double === true ? 2 : 1 })
    await target.waitForTimeout(300)
    return { content: [{ type: "text", text: `клик (${x}, ${y})${double === true ? " двойной" : ""}` }] }
  },
)

server.registerTool(
  "type_text",
  {
    description: "Набрать текст в текущем фокусе (кликни по полю заранее). clear=true очищает поле.",
    inputSchema: { text: z.string(), clear: z.boolean().optional() },
  },
  async ({ text, clear }) => {
    const target = await ensurePage()
    if (clear === true) {
      await target.keyboard.press("ControlOrMeta+a")
    }
    await target.keyboard.type(text, { delay: 20 })
    return { content: [{ type: "text", text: `введено: ${text}` }] }
  },
)

server.registerTool(
  "press",
  {
    description: "Нажать клавишу/комбинацию в формате Playwright: Enter, Escape, Control+z, Control+y, Tab, ArrowUp.",
    inputSchema: { key: z.string() },
  },
  async ({ key }) => {
    const target = await ensurePage()
    await target.keyboard.press(key)
    await target.waitForTimeout(200)
    return { content: [{ type: "text", text: `нажато: ${key}` }] }
  },
)

server.registerTool(
  "wait",
  { description: "Подождать (мс, максимум 3000) — дебаунсы, анимации, перерисовка.", inputSchema: { ms: z.number() } },
  async ({ ms }) => {
    const target = await ensurePage()
    await target.waitForTimeout(Math.min(Math.max(ms, 0), 3000))
    return { content: [{ type: "text", text: `пауза ${ms} мс` }] }
  },
)

server.registerTool(
  "report_finding",
  {
    description: "Зафиксировать найденную аномалию. Вызывай после попытки воспроизвести её ещё раз.",
    inputSchema: {
      title: z.string(),
      severity: z.enum(["low", "medium", "high"]),
      steps: z.string(),
      expected: z.string(),
      actual: z.string(),
    },
  },
  async (finding) => {
    const shot = await shoot()
    await appendFile(join(artifactDir, "findings.jsonl"), `${JSON.stringify({ ...finding, screenshot: shot.file })}\n`)
    return { content: [{ type: "text", text: `находка записана: ${finding.title}` }] }
  },
)

const shutdown = async (): Promise<void> => {
  await browser?.close().catch(() => {})
  await sandbox?.stop().catch(() => {})
}
process.on("SIGTERM", () => void shutdown().then(() => process.exit(0)))
process.on("SIGINT", () => void shutdown().then(() => process.exit(0)))
process.on("exit", () => {
  void shutdown()
})

await server.connect(new StdioServerTransport())
