// SM4.1 — миграция: у проектов, заведённых ДО теней, её нет. Первое же открытие должно построить
// тень, взяв идентификаторы там, где они и так лежат — в журнале.
//
// Существующий проект здесь изображается честно: сессия правок (журнал наполняется, тень пишется),
// затем файл тени УДАЛЯЕТСЯ. Получается ровно то состояние, в котором сейчас живут все проекты
// владельца: журнал есть, тени нет.
//
// Главная проверка — не «тень появилась», а «идентификаторы в ней ТЕ ЖЕ». Тень с новыми
// идентификаторами была бы хуже её отсутствия: она выглядит рабочей, а дельты журнала адресуют
// точки, которых в ней нет.
//
// Запуск: node src/probe-sm4-migration.ts [--headed]
import { readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, laneCanvases } from "./canvas-drag.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { checkScheduleInvariant } from "./schedule-invariant.ts"
import { uitestPort } from "./uitest-env.ts"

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

const sandboxDir = join(tmpdir(), "mindwave-uitest", `sm4-${Date.now()}-${process.pid}`)
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
const projectsRoot = join(sandboxDir, "localappdata", "KKSoundCore", "projects")

interface Shadow {
  sourceHash: string
  savedAtMs: number
  schedule: { voices: { id: number; entries: { pointId?: string; endPointId?: string }[] }[] }
}
const shadowFile = async (): Promise<string | null> => {
  for (const d of await readdir(projectsRoot).catch(() => [] as string[])) {
    const p = join(projectsRoot, d, "schedule-shadow.json")
    if (await readFile(p, "utf8").then(() => true).catch(() => false)) return p
  }
  return null
}
const readShadow = async (): Promise<Shadow | null> => {
  const p = await shadowFile()
  return p === null ? null : JSON.parse(await readFile(p, "utf8")) as Shadow
}
const pointIds = async (): Promise<string[]> => {
  const s = await readShadow()
  if (s === null) return []
  const v = s.schedule.voices[0]!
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
  await context.addInitScript(() => {
    localStorage.setItem("mindwave-panel-undo-journal-mode", "floating")
    localStorage.setItem("mindwave-panel-undo-journal-float", JSON.stringify({ x: 1120, y: 110, w: 460, h: 830 }))
  })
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
  // --- заводим проект как «существующий до теней» ---------------------------------------------
  console.log("\n[1] сессия правок — журнал наполняется")
  let page = await openApp()
  await dragVertex(page, laneCanvases(page).first(), 25, 18, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  await dragVertex(page, laneCanvases(page).first(), 45, 38, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  const idsOriginal = await pointIds()
  const freqsOriginal = await freqs()
  info(`файл: ${freqsOriginal.join(", ")}`)
  info(`идентификаторы: ${idsOriginal.map((aId) => aId.slice(-6)).join(", ")}`)
  check("тень записана в обычной сессии", idsOriginal.length > 0)

  console.log("\n[2] удаляем тень — получается проект, заведённый ДО теней")
  await browser.contexts().at(-1)?.close().catch(() => undefined)
  await sandbox.stop()
  await new Promise((aResolve) => setTimeout(aResolve, 1200))
  const path = await shadowFile()
  if (path !== null) await rm(path, { force: true })
  check("тени больше нет", await shadowFile() === null)
  sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })

  // --- открытие: тень должна построиться сама -------------------------------------------------
  console.log("\n[3] открытие такого проекта")
  page = await openApp()
  await page.waitForTimeout(2500) // запись тени идёт после восстановления
  const migrated = await readShadow()
  check("тень построена на открытии", migrated !== null)
  const idsMigrated = await pointIds()
  info(`идентификаторы после миграции: ${idsMigrated.map((aId) => aId.slice(-6)).join(", ")}`)
  check("ГЛАВНОЕ: идентификаторы ТЕ ЖЕ, что были до удаления тени",
    idsMigrated.join(",") === idsOriginal.join(","),
    `было ${idsOriginal.map((aId) => aId.slice(-6)).join(", ")}, стало ${idsMigrated.map((aId) => aId.slice(-6)).join(", ")}`)
  check("файл не тронут миграцией", (await freqs()).join(",") === freqsOriginal.join(","))
  check("порядок точек цел", (await checkScheduleInvariant(fixture)).length === 0)

  // --- журнал после миграции --------------------------------------------------------------------
  console.log("\n[4] журнал после миграции")
  info(`строк журнала: ${await journalRows(page).count()}`)
  const beforeUndo = await freqs()
  await page.keyboard.press("ControlOrMeta+z")
  await page.waitForTimeout(SETTLE_MS + 1000)
  const afterUndo = await freqs()
  info(`отмена: ${beforeUndo.join(", ")} -> ${afterUndo.join(", ")}`)
  check("отмена после миграции работает", afterUndo.join(",") !== beforeUndo.join(","))
  check("отмена не размножила точки", afterUndo.length === beforeUndo.length,
    `${beforeUndo.length} -> ${afterUndo.length}`)
  check("порядок точек цел после отмены", (await checkScheduleInvariant(fixture)).length === 0)

  // --- второй перезапуск: тень уже своя ----------------------------------------------------------
  console.log("\n[5] ещё один перезапуск — тень должна просто примениться")
  const idsBeforeSecond = await pointIds()
  page = await restart()
  const idsAfterSecond = await pointIds()
  check("идентификаторы пережили и второй перезапуск",
    idsAfterSecond.join(",") === idsBeforeSecond.join(","),
    `было ${idsBeforeSecond.map((aId) => aId.slice(-6)).join(", ")}, стало ${idsAfterSecond.map((aId) => aId.slice(-6)).join(", ")}`)

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "\nprobe-sm4-migration: OK" : `\nprobe-sm4-migration: ${failures} FAIL`)
process.exit(failures === 0 ? 0 : 1)
