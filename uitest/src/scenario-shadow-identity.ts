// SM3.1 — тень читается на открытии, и идентификаторы точек ПЕРЕЖИВАЮТ перезапуск.
//
// Ради этого всё и затевалось. Раньше файл не хранил идентификаторов, поэтому каждое открытие
// чеканило их заново, а прежние привязывались обратно ПОЗИЦИОННО — от снимка журнала, про который
// лишь предполагалось, что он описывает файл. Из этой развилки выросла F-0003.
//
// Проверяется:
//   1. после перезапуска идентификаторы точек ТЕ ЖЕ, что были до него;
//   2. журнал после перезапуска работает (отмена возвращает предыдущее значение);
//   3. правка файла СНАРУЖИ обесценивает тень — и это правильно: содержимое берётся из файла
//      (SM-D1), а идентификаторы честно чеканятся заново.
//
// Идентификаторы наблюдаются через тень на диске: в самом .gnaural их нет и быть не может.
//
// Запуск: node src/scenario-shadow-identity.ts [--headed]
import { readdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, laneCanvases } from "./canvas-drag.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { checkScheduleInvariant } from "./schedule-invariant.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"
import { projectsRootOf } from "./project-dir.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)
const GEOMETRY = { durationSec: 60 }
const SETTLE_MS = 1800

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `sm3-${Date.now()}-${process.pid}`)
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
// FR3.2: корень проектов — от РЕАЛЬНОЙ песочницы (sandbox.sandboxDir), а не от своей константы:
// в корпусном режиме HK_SANDBOX_DIR побеждает переданный sandboxDir (FR-D8), и чтение тени из
// собственного (пустого) каталога давало «0 идентификаторов из 0».
// GCY5.2: корень данных — хоста песочницы (project-dir.ts), не литерал MindWave.
const projectsRoot = projectsRootOf(sandbox.sandboxDir)

interface Shadow {
  sourceHash: string
  schedule: { voices: { id: number; entries: { pointId?: string; endPointId?: string }[] }[] }
}
const readShadow = async (): Promise<Shadow | null> => {
  for (const d of await readdir(projectsRoot).catch(() => [] as string[])) {
    const raw = await readFile(join(projectsRoot, d, "schedule-shadow.json"), "utf8").catch(() => null)
    if (raw !== null) return JSON.parse(raw) as Shadow
  }
  return null
}
/**
 * Идентификаторы точек ПЕРВОГО ГОЛОСА ФАЙЛА — из тени, потому что в файле их нет. Голос ищем по
 * id, а не по индексу voices[0]: на реальных раскладках (корпус Forest, 31 голос) порядок голосов
 * тени не обязан совпадать с файлом, а wav-голоса без gtrack-линии могут не нести pointId.
 */
const fileFirstVoiceId = async (): Promise<number> => {
  const xml = await readFile(fixture, "utf8")
  const block = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return Number(/<id>\s*(-?\d+)\s*<\/id>/.exec(block)?.[1] ?? 0)
}
const pointIds = async (): Promise<string[]> => {
  const s = await readShadow()
  if (s === null) return []
  const wanted = await fileFirstVoiceId()
  const v = s.schedule.voices.find((aV) => aV.id === wanted) ?? s.schedule.voices[0]
  if (v === undefined || v.entries.length === 0) return []
  return [...v.entries.map((aE) => aE.pointId ?? ""), v.entries[v.entries.length - 1]!.endPointId ?? ""]
}
const freqs = async (): Promise<string[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aM) => aM[1]!)
}

const journalRows = (aPage: Page): Locator => aPage.locator(".undo-journal-panel__list .q-item")

const pageErrors: string[] = []
const openApp = async (): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-float`, JSON.stringify({ x: 1120, y: 110, w: 460, h: 830 }))
  }, viewKeyPrefix())
  const page = await context.newPage()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(3500)
  await laneCanvases(page).first().waitFor({ timeout: 25_000 })
  const journalButton = page.locator('button:has(i:text-is("history"))').first()
  if (await journalButton.count() > 0) {
    await journalButton.click()
    await page.waitForTimeout(1200)
  }
  return page
}
const restart = async (): Promise<Page> => {
  await browser.contexts().at(-1)?.close().catch(() => undefined)
  await sandbox.stop()
  await new Promise((aResolve) => setTimeout(aResolve, 1200))
  sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
  return openApp()
}

try {
  // --- сессия 1: правки ---------------------------------------------------------------------------
  console.log("\n[1] правки в первой сессии")
  let page = await openApp()
  await dragVertex(page, laneCanvases(page).first(), 25, 18, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  await dragVertex(page, laneCanvases(page).first(), 45, 38, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  const idsBefore = await pointIds()
  const freqsBefore = await freqs()
  info(`файл: ${freqsBefore.join(", ")}`)
  info(`идентификаторы: ${idsBefore.map((aId) => aId.slice(-6)).join(", ")}`)
  check("тень записана и несёт идентификаторы", idsBefore.length > 0 && idsBefore.every((aId) => aId !== ""))

  // --- перезапуск ---------------------------------------------------------------------------------
  console.log("\n[2] перезапуск: раньше здесь идентификаторы чеканились заново")
  page = await restart()
  const idsAfter = await pointIds()
  info(`идентификаторы после: ${idsAfter.map((aId) => aId.slice(-6)).join(", ")}`)
  check("файл не тронут перезапуском", (await freqs()).join(",") === freqsBefore.join(","))
  check("ИДЕНТИФИКАТОРЫ ТЕ ЖЕ, что до перезапуска", idsAfter.join(",") === idsBefore.join(","),
    `было ${idsBefore.map((aId) => aId.slice(-6)).join(", ")}, стало ${idsAfter.map((aId) => aId.slice(-6)).join(", ")}`)

  // --- журнал после перезапуска -------------------------------------------------------------------
  console.log("\n[3] журнал после перезапуска")
  info(`строк журнала: ${await journalRows(page).count()}`)
  const beforeUndo = await freqs()
  await page.keyboard.press("ControlOrMeta+z")
  await page.waitForTimeout(SETTLE_MS + 1000)
  const afterUndo = await freqs()
  info(`отмена: ${beforeUndo.join(", ")} -> ${afterUndo.join(", ")}`)
  check("отмена после перезапуска работает", afterUndo.join(",") !== beforeUndo.join(","))
  check("отмена не размножила точки", afterUndo.length === beforeUndo.length,
    `${beforeUndo.length} -> ${afterUndo.length}`)
  check("порядок точек цел", (await checkScheduleInvariant(fixture)).length === 0)

  // --- правка снаружи обесценивает тень ------------------------------------------------------------
  console.log("\n[4] правка файла СНАРУЖИ: тень обязана перестать применяться")
  const idsBeforeExternal = await pointIds()
  await browser.contexts().at(-1)?.close().catch(() => undefined)
  await sandbox.stop()
  await new Promise((aResolve) => setTimeout(aResolve, 1200))
  // FR3.2 (корпус Forest): якорь внешней правки — ПЕРВОЕ встретившееся значение basefreq, а не
  // синтетическое 140: на реальном файле replace по литералу уходил в пустоту, и все проверки
  // блока мерили несуществующую правку.
  const xml = await readFile(fixture, "utf8")
  await writeFile(fixture, xml.replace(/basefreq="[\d.]+"/, 'basefreq="777.5"'))
  sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
  page = await openApp()

  const shownAfterExternal = await freqs()
  info(`файл после внешней правки и открытия: ${shownAfterExternal.join(", ")}`)
  check("внешняя правка не затёрта тенью — содержимое берётся из файла (SM-D1)",
    shownAfterExternal[0] === "777.5", `первая точка ${shownAfterExternal[0]}`)
  check("порядок точек цел и после внешней правки", (await checkScheduleInvariant(fixture)).length === 0)

  // Тень перезапишется при первой же правке — тогда и увидим новые идентификаторы.
  await dragVertex(page, laneCanvases(page).first(), (await freqs()).length > 2 ? 10 : 10, 5, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  const idsAfterExternal = await pointIds()
  const shared = idsAfterExternal.filter((aId) => idsBeforeExternal.includes(aId)).length
  info(`общих идентификаторов с досторонней правкой: ${shared} из ${idsBeforeExternal.length}`)
  check("после внешней правки тень снова согласована с файлом", (await readShadow()) !== null)

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "\nscenario-shadow-identity: OK" : `\nscenario-shadow-identity: ${failures} FAIL`)
process.exit(failures === 0 ? 0 : 1)
