// TP1.1 (F-0011): кто заводит проект для ВРЕМЕННОГО входа рендера.
//
// Создать проект на диске может только ProjectStoreImpl.openProject, а вызывают его ровно двое:
// projectVoiceMuteMap (server.ts:275, чтение секции voiceState) и обработчик POST /api/projects/open
// (server.ts:1561). Чтением не различить — поэтому измеряем.
//
// Пробник наблюдает ОБЕ стороны сразу:
//   - все HTTP-запросы страницы к /api/projects/open (кто и с каким путём) — со стороны клиента;
//   - появление каталогов проектов в песочнице — со стороны диска.
// Если проект для `.solo-*`/`.sl-*` появился, а запроса с таким путём не было, остаётся один
// вызывающий — mute-map. Дополнительно печатается строка стека, если сервер запущен с
// MW_PROJECT_TRACE=1 (временная инструментация openProject, снимается сразу после замера).
//
// Запуск: node src/probe-temp-project.ts [--headed]  (корпус должен быть посеян)
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

const gnauralPath = await corpusGnauralPath()
const projectsDir = join(corpusDir, "localappdata", "KKSoundCore", "projects")
const filesDir = join(corpusDir, "files", "ForestMeditation")

const listProjects = async (): Promise<string[]> => (await readdir(projectsDir).catch(() => [] as string[])).sort()
const listTemps = async (): Promise<string[]> =>
  (await readdir(filesDir).catch(() => [] as string[])).filter((aName) => aName.startsWith(".")).sort()

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const opens: string[] = []
  page.on("request", (aRequest) => {
    if (aRequest.url().includes("/api/projects/open")) {
      opens.push(`${new Date().toISOString()} ${aRequest.postData()?.slice(0, 200) ?? "(no body)"}`)
    }
  })
  page.on("pageerror", (aError) => console.log(`[probe][pageerror] ${String(aError)}`))

  const projectsBefore = await listProjects()
  console.log(`[probe] проектов до: ${projectsBefore.length}`)

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, gnauralPath)
  await page.waitForTimeout(4000)

  // Временный вход появляется, только когда эффективный XML отличается от исходного, то есть при
  // solo или project-mute. Глушим первый голос через панель списка треков — это и есть project mute.
  await page.locator('button[aria-label="Параметры дорожек"]').first().click().catch(() => undefined)
  await page.waitForTimeout(1200)
  const muteButtons = page.locator('button:has(i:text-is("volume_up")), button:has(i:text-is("volume_off"))')
  const muteCount = await muteButtons.count()
  console.log(`[probe] кнопок звука в списке треков: ${muteCount}`)
  if (muteCount > 0) {
    await muteButtons.first().click()
    console.log("[probe] голос заглушён — рендер должен пойти через временный вход")
  }

  // Ждём появления временных файлов и/или новых проектов.
  const deadline = Date.now() + 90_000
  let sawTemp: string[] = []
  let newProjects: string[] = []
  while (Date.now() < deadline) {
    const temps = await listTemps()
    if (temps.length > 0) sawTemp = [...new Set([...sawTemp, ...temps])]
    newProjects = (await listProjects()).filter((aName) => !projectsBefore.includes(aName))
    if (newProjects.length > 0) break
    await sleep(1000)
  }

  console.log("\n===================== НАБЛЮДЕНИЕ =====================")
  console.log(`временные файлы, замеченные рядом с исходником: ${sawTemp.length === 0 ? "нет" : sawTemp.join(", ")}`)
  console.log(`НОВЫЕ проекты: ${newProjects.length === 0 ? "нет" : newProjects.join(", ")}`)
  for (const dir of newProjects) {
    const raw = await readFile(join(projectsDir, dir, "project.scp.json"), "utf8").catch(() => null)
    const source = raw === null ? "?" : (JSON.parse(raw) as { source?: { path?: string } }).source?.path ?? "?"
    console.log(`  ${dir} -> ${source}`)
  }
  console.log(`запросов клиента к /api/projects/open: ${opens.length}`)
  for (const line of opens) console.log(`  ${line}`)
  const clientNamedTemp = opens.some((aLine) => /[\\/]\.[^\\/"]+\.gnaural/.test(aLine))
  console.log(clientNamedTemp
    ? "\n[probe] ВЫВОД: временный путь назвал КЛИЕНТ через POST /api/projects/open"
    : "\n[probe] ВЫВОД: клиент временный путь не называл — если проект появился, его завёл серверный вызов (projectVoiceMuteMap)")
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
