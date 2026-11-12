// UF4.3 (UF-D10): AI-слой — агент-исследователь на @anthropic-ai/sdk поверх Playwright.
// Цикл: скриншот → модель выбирает действие (клик/ввод/клавиши) → исполняем → модель оценивает,
// не выглядит ли поведение приложения неправильным, и репортит report_finding.
// Запуск: node src/ai-explore.ts [--model=claude-sonnet-5] [--turns=30] [--headed]
// Требует ANTHROPIC_API_KEY (или профиль `ant auth login`). Отчёт: artifacts/ai-<ts>/report.json.
import Anthropic from "@anthropic-ai/sdk"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")

function getArg(aName: string): string | undefined {
  return process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")
}
const model = getArg("model") ?? "claude-sonnet-5"
const maxTurns = Number(getArg("turns") ?? 30)
const headed = process.argv.includes("--headed")

/** Сколько последних скриншотов остаются в контексте (старые заменяются текстом — стоимость). */
const KEEP_IMAGES = 3

const SYSTEM_PROMPT = `Ты — исследовательский QA-агент приложения MindWave (аудио-редактор бинауральных
ритмов: вкладки НАСТРОЙКИ/МОНИТОРИНГ/АУДИО/ЛОГ/АРХИВ; на АУДИО — дорожки с кривыми частот, волна,
спектр, панели «Параметры точки», «Журнал операций», «Параметры дорожек», таблица «Редактор трека»).
Открыт тестовый файл с точками; данные в песочнице — можно свободно править и ломать.

Твоя задача — находить ОШИБКИ ПО СМЫСЛУ, которые не ловятся автоматикой: кнопка не сделала ничего;
панель показывает устаревшие данные; значение после правки/отмены не то, что должно быть; элементы
наезжают друг на друга; действие необратимо без предупреждения. Комбинируй логичные сценарии
(правка точки → отмена → повтор; открытие/закрытие панелей; переключение вкладок туда-обратно)
с нелогичными (двойные клики, ввод мусора в числовые поля, быстрые последовательности).

Правила:
- После каждого действия бери screenshot и СРАВНИВАЙ ожидание с реальностью. Если поведение
  выглядит неправильным — сначала попробуй воспроизвести ещё раз, затем report_finding с шагами.
- НЕ кликай пункт меню «Выход»/«Exit». Не покидай приложение.
- Координаты клика — в пикселях скриншота (1600x900), 1:1.
- Когда бюджет ходов подходит к концу или сценарии исчерпаны — вызови finish с кратким итогом.`

const TOOLS: Anthropic.Tool[] = [
  {
    name: "screenshot",
    description: "Сделать скриншот текущего состояния приложения (1600x900). Возвращает изображение и текущий URL.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "click",
    description: "Кликнуть по координатам скриншота.",
    input_schema: {
      type: "object",
      properties: {
        x: { type: "integer" },
        y: { type: "integer" },
        double: { type: "boolean", description: "true — двойной клик" },
      },
      required: ["x", "y"],
      additionalProperties: false,
    },
  },
  {
    name: "type_text",
    description: "Набрать текст в текущем фокусе (кликни по полю заранее).",
    input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false },
  },
  {
    name: "press",
    description: "Нажать клавишу/комбинацию Playwright-формата: Enter, Escape, Control+z, Control+y, Tab, ArrowUp…",
    input_schema: { type: "object", properties: { key: { type: "string" } }, required: ["key"], additionalProperties: false },
  },
  {
    name: "wait",
    description: "Подождать (мс, максимум 3000) — для дебаунсов и анимаций.",
    input_schema: { type: "object", properties: { ms: { type: "integer" } }, required: ["ms"], additionalProperties: false },
  },
  {
    name: "report_finding",
    description: "Зафиксировать найденную аномалию/баг. Вызывай после попытки воспроизвести.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        severity: { type: "string", enum: ["low", "medium", "high"] },
        steps: { type: "string", description: "Шаги воспроизведения" },
        expected: { type: "string" },
        actual: { type: "string" },
      },
      required: ["title", "severity", "steps", "expected", "actual"],
      additionalProperties: false,
    },
  },
  {
    name: "finish",
    description: "Завершить сессию с кратким итогом исследования.",
    input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"], additionalProperties: false },
  },
]

interface Finding {
  readonly title: string
  readonly severity: string
  readonly steps: string
  readonly expected: string
  readonly actual: string
  readonly screenshot: string
}

const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)
const runDir = join(uitestDir, "artifacts", `ai-${stamp}`)
await mkdir(runDir, { recursive: true })

// Ключ берётся из ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / профиля `ant auth login`.
const client = new Anthropic()
try {
  // Префлайт ДО старта песочницы: валидирует и доступ, и id модели.
  await client.models.retrieve(model)
} catch (error) {
  const status = (error as { status?: number }).status
  if (status === 404) {
    console.error(`[ai] модель «${model}» не существует — проверь --model.`)
  } else {
    console.error("[ai] нет доступа к Claude API: задай ANTHROPIC_API_KEY (или ant auth login) и повтори.")
    console.error(`[ai] причина: ${String((error as Error).message ?? error).slice(0, 200)}`)
  }
  process.exit(2)
}
const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
const findings: Finding[] = []
let finishSummary: string | null = null
let screenshotCounter = 0
let turnsUsed = 0
const usageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

async function takeScreenshot(aPage: Page): Promise<{ base64: string; file: string }> {
  screenshotCounter += 1
  const file = `shot-${String(screenshotCounter).padStart(3, "0")}.jpg`
  const buffer = await aPage.screenshot({ type: "jpeg", quality: 70 })
  await writeFile(join(runDir, file), buffer)
  return { base64: buffer.toString("base64"), file }
}

/** Старые изображения заменяем текстом-заглушкой — в контексте остаются последние KEEP_IMAGES. */
function trimOldImages(aMessages: Anthropic.MessageParam[]): void {
  let seen = 0
  for (let i = aMessages.length - 1; i >= 0; i -= 1) {
    const content = aMessages[i].content
    if (!Array.isArray(content)) {
      continue
    }
    for (const block of content) {
      if (block.type !== "tool_result" || !Array.isArray(block.content)) {
        continue
      }
      for (let j = 0; j < block.content.length; j += 1) {
        if (block.content[j].type === "image") {
          seen += 1
          if (seen > KEEP_IMAGES) {
            block.content[j] = { type: "text", text: "[скриншот удалён из контекста — возьми новый при необходимости]" }
          }
        }
      }
    }
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, sandbox.fixturePaths[0])
  await page.waitForTimeout(1500)

  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: "Начинай исследование. Сначала сделай screenshot и осмотрись." },
  ]

  exploration: while (turnsUsed < maxTurns) {
    turnsUsed += 1
    const response = await client.messages.create({
      model,
      max_tokens: 2048,
      system: SYSTEM_PROMPT,
      tools: TOOLS,
      messages,
      cache_control: { type: "ephemeral" },
    })
    usageTotals.input += response.usage.input_tokens
    usageTotals.output += response.usage.output_tokens
    usageTotals.cacheRead += response.usage.cache_read_input_tokens ?? 0
    usageTotals.cacheWrite += response.usage.cache_creation_input_tokens ?? 0

    if (response.stop_reason === "refusal") {
      console.log("[ai] модель отклонила запрос (refusal) — завершаем")
      break
    }
    for (const block of response.content) {
      if (block.type === "text" && block.text.trim() !== "") {
        console.log(`[ai] ${block.text.trim().slice(0, 300)}`)
      }
    }
    if (response.stop_reason !== "tool_use") {
      break
    }

    messages.push({ role: "assistant", content: response.content })
    const results: Anthropic.ToolResultBlockParam[] = []
    for (const block of response.content) {
      if (block.type !== "tool_use") {
        continue
      }
      const input = block.input as Record<string, unknown>
      let content: Anthropic.ToolResultBlockParam["content"] = "ok"
      switch (block.name) {
        case "screenshot": {
          const shot = await takeScreenshot(page)
          content = [
            { type: "text", text: `URL: ${page.url()}${pageErrors.length > 0 ? `; pageerrors: ${pageErrors.splice(0).join(" | ")}` : ""}` },
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: shot.base64 } },
          ]
          break
        }
        case "click": {
          const double = input.double === true
          await page.mouse.click(Number(input.x), Number(input.y), { clickCount: double ? 2 : 1 })
          await page.waitForTimeout(300)
          break
        }
        case "type_text":
          await page.keyboard.type(String(input.text), { delay: 20 })
          break
        case "press":
          await page.keyboard.press(String(input.key))
          await page.waitForTimeout(200)
          break
        case "wait":
          await page.waitForTimeout(Math.min(Number(input.ms) || 0, 3000))
          break
        case "report_finding": {
          const shot = await takeScreenshot(page)
          findings.push({
            title: String(input.title),
            severity: String(input.severity),
            steps: String(input.steps),
            expected: String(input.expected),
            actual: String(input.actual),
            screenshot: shot.file,
          })
          console.log(`[ai] НАХОДКА [${input.severity}]: ${input.title}`)
          content = `находка №${findings.length} записана`
          break
        }
        case "finish":
          finishSummary = String(input.summary)
          break
        default:
          content = `неизвестный инструмент: ${block.name}`
      }
      results.push({ type: "tool_result", tool_use_id: block.id, content })
    }
    messages.push({ role: "user", content: results })
    trimOldImages(messages)
    if (finishSummary !== null) {
      break exploration
    }
  }
} catch (error) {
  if (error instanceof Anthropic.AuthenticationError) {
    console.error("[ai] нет доступа к Claude API: задай ANTHROPIC_API_KEY (или ant auth login) и повтори.")
    process.exit(2)
  }
  throw error
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

const report = { model, startedAt: stamp, turnsUsed, maxTurns, findings, summary: finishSummary, usage: usageTotals }
await writeFile(join(runDir, "report.json"), JSON.stringify(report, null, 2))
console.log(`\n[ai] ходов: ${turnsUsed}/${maxTurns}, находок: ${findings.length}; отчёт: ${join(runDir, "report.json")}`)
if (finishSummary !== null) {
  console.log(`[ai] итог: ${finishSummary}`)
}
process.exit(findings.length > 0 ? 1 : 0)
