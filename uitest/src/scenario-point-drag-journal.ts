// T-11 — замок находки F-0003 и инварианта QA-I14: драг точки ЧЕРЕЗ СОСЕДЕЙ вместе с журналом.
//
// Владелец описал сломавшую трек последовательность так: «перетаскивал точку через соседей,
// откатывал журнал, возвращал обратно и т.п.». Здесь она проходится целиком и детерминированно, а
// после каждого блока состояние сверяется С ФАЙЛОМ (JPI-D5): во время дефекта таблица и инспектор
// показывают правдоподобное, и только .gnaural на диске говорит правду.
//
// Что стережёт:
//   A — драг через соседа: файл пересортирован, точек столько же;
//   B — драг обратно: то же в другую сторону;
//   C — откат по записи журнала: состояние сдвинулось, массив цел;
//   D — возврат вперёд;
//   E — перезагрузка (модель пересобирается, id точек перевыпускаются) и отмена ПОСЛЕ неё;
//   F — брошенная ветка: откат, правка поверх, затем применение шага ветки (путь checkout).
//
// Блок F — тот самый, что в журнале владельца дал коммит с дельтой «удалить все 36, вставить 37».
//
// Запуск: node src/scenario-point-drag-journal.ts [--headed]
import { readFile, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, laneCanvases, laneDurationSecFromFile } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"
import { checkInvariantIn, countsOf } from "./schedule-invariant.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)
const SETTLE_MS = 1600

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `dragjournal-${Date.now()}-${process.pid}`)
let sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
// Масштаб оси времени берётся ИЗ ФАЙЛА, а не задаётся числом: зашитые 60 с были верны для маленькой
// фикстуры и мимо на корпусе (1494 с), отчего гипотеза колонки не срабатывала ни разу и каждый
// захват уходил в полный обход канвы — тест делал не то, что задумано, и стоил вчетверо дороже.
const GEOMETRY = { durationSec: await laneDurationSecFromFile(fixture) }
console.log(`  · длительность дорожки по файлу: ${GEOMETRY.durationSec.toFixed(1)} с`)

interface FilePoint { readonly t: number; readonly base: number }
const filePoints = async (): Promise<FilePoint[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  let t = 0
  return [...voice.matchAll(/<entry\b[^>]*\bduration="(-?[\d.]+)"[^>]*\bbasefreq="([\d.]+)"/g)].map((aM) => {
    const point: FilePoint = { t, base: Number(aM[2]) }
    t += Number(aM[1])
    return point
  })
}
const show = (aPoints: readonly FilePoint[]): string =>
  aPoints.map((aP) => `${aP.base}@${aP.t.toFixed(1)}`).join(", ")

const journalRows = (aPage: Page): Locator => aPage.locator(".undo-journal-panel__list .q-item")
const applyItem = (aPage: Page): Locator =>
  aPage.locator('.q-item:has-text("откатить состояние к этой записи")').first()
const branchHeads = (aPage: Page): Locator => aPage.locator(".undo-journal-panel__branch-head")
const branchSteps = (aPage: Page): Locator => aPage.locator(".undo-journal-panel__branch-step")

const openApp = async (): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-float`, JSON.stringify({ x: 1120, y: 110, w: 460, h: 830 }))
  }, viewKeyPrefix())
  const page = await context.newPage()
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

/** Откат по строке журнала — два шага: выбрать строку, затем «Применить». */
/**
 * Ждать, пока файл ПЕРЕСТАНЕТ меняться.
 *
 * Ночной прогон 2026-08-13: сценарий закрыл окно через фиксированную паузу после возврата вперёд, а
 * автозапись в этот момент ещё летела — на диске остался предыдущий кадр. При следующем открытии
 * программа честно доиграла незаписанный хвост (F-0006: «переместил точку и быстро закрыл»), файл
 * догнал журнал, и оракул «переоткрытие файл не тронуло» упал на РАЗНИЦЕ, которую сам и создал.
 * Дефекта в программе нет; неверна была мера. Фиксированную паузу заменяет условие: файл считается
 * осевшим, когда его mtime и размер не менялись aQuietMs подряд.
 */
const waitFileSettled = async (aQuietMs = 1800, aTimeoutMs = 25_000): Promise<void> => {
  const deadline = Date.now() + aTimeoutMs
  let last = ""
  let stableSince = Date.now()
  while (Date.now() < deadline) {
    const s = await stat(fixture).catch(() => null)
    const now = s === null ? "" : `${s.mtimeMs}:${s.size}`
    if (now !== last) {
      last = now
      stableSince = Date.now()
    } else if (Date.now() - stableSince >= aQuietMs) {
      return
    }
    await new Promise((aResolve) => setTimeout(aResolve, 150))
  }
}

const rollbackToRow = async (aPage: Page, aIndex: number): Promise<boolean> => {
  const rows = journalRows(aPage)
  if (aIndex < 0 || aIndex >= await rows.count()) return false
  await rows.nth(aIndex).click()
  await aPage.waitForTimeout(800)
  let applied = false
  if (await applyItem(aPage).count() > 0 && !(await applyItem(aPage).isDisabled().catch(() => true))) {
    await applyItem(aPage).click()
    await aPage.waitForTimeout(3000)
    applied = true
  }
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(SETTLE_MS)
  await waitFileSettled()
  return applied
}

let page = await openApp()
const pageErrors: string[] = []
page.on("pageerror", (aError) => pageErrors.push(String(aError)))

try {
  const baseline = await countsOf(fixture)
  const start = await filePoints()
  info(`файл на старте: ${show(start)}`)
  check("на старте точки в порядке", start.every((aP, aI) => aI === 0 || aP.t >= start[aI - 1]!.t), show(start))

  // --- A: драг через соседа --------------------------------------------------------------------
  console.log("\n[A] драг точки через соседа")
  await dragVertex(page, laneCanvases(page).first(), 25, 5, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  const afterA = await filePoints()
  info(`после драга: ${show(afterA)}`)
  check("драг дошёл до файла", show(afterA) !== show(start))
  check("точек столько же", afterA.length === start.length, `было ${start.length}, стало ${afterA.length}`)
  await checkInvariantIn(fixture, check, baseline, "A: массив цел после перехода через соседа")

  // --- B: драг обратно -------------------------------------------------------------------------
  console.log("\n[B] драг обратно, в другую сторону")
  await dragVertex(page, laneCanvases(page).first(), afterA[1]!.t, 40, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  const afterB = await filePoints()
  info(`после обратного драга: ${show(afterB)}`)
  check("точек по-прежнему столько же", afterB.length === start.length, `${start.length} -> ${afterB.length}`)
  await checkInvariantIn(fixture, check, baseline, "B: массив цел после обратного перехода")

  // --- C/D: откат по журналу и возврат ----------------------------------------------------------
  console.log("\n[C] откат по записи журнала")
  const rows = await journalRows(page).count()
  info(`строк журнала: ${rows}`)
  const rolled = await rollbackToRow(page, rows - 1) // самая ранняя запись
  const afterC = await filePoints()
  info(`после отката: ${show(afterC)}`)
  check("откат применился", rolled)
  check("откат изменил состояние", show(afterC) !== show(afterB), `до ${show(afterB)}, после ${show(afterC)}`)
  await checkInvariantIn(fixture, check, baseline, "C: массив цел после отката")

  console.log("\n[D] возврат вперёд")
  await rollbackToRow(page, 0) // верхняя запись — вершина линии
  const afterD = await filePoints()
  info(`после возврата: ${show(afterD)}`)
  await checkInvariantIn(fixture, check, baseline, "D: массив цел после возврата")

  // --- E: перезагрузка и отмена после неё --------------------------------------------------------
  console.log("\n[E] перезагрузка: модель пересобирается, id точек перевыпускаются")
  await page.context().close()
  page = await openApp()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  const afterReload = await filePoints()
  info(`файл после переоткрытия: ${show(afterReload)}`)
  check("переоткрытие файл не тронуло", show(afterReload) === show(afterD), `до ${show(afterD)}, после ${show(afterReload)}`)
  check("журнал пережил перезагрузку", await journalRows(page).count() > 0, `строк: ${await journalRows(page).count()}`)
  await checkInvariantIn(fixture, check, baseline, "E: массив цел после переоткрытия")

  await page.keyboard.press("ControlOrMeta+z")
  await page.waitForTimeout(SETTLE_MS + 800)
  const afterUndo = await filePoints()
  info(`после отмены: ${show(afterUndo)}`)
  check("отмена после перезагрузки не размножила точки", afterUndo.length === start.length,
    `${start.length} -> ${afterUndo.length}`)
  await checkInvariantIn(fixture, check, baseline, "E: массив цел после отмены за перезагрузкой")

  // --- F: брошенная ветка (путь checkout) --------------------------------------------------------
  console.log("\n[F] брошенная ветка: откат, правка поверх, применение шага ветки")
  const rowsF = await journalRows(page).count()
  if (rowsF > 2) await rollbackToRow(page, rowsF - 2)
  const forkBase = await filePoints()
  await dragVertex(page, laneCanvases(page).first(), forkBase[1]!.t, 50, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS + 1200)
  await checkInvariantIn(fixture, check, baseline, "F: массив цел после правки поверх отката")

  const section = page.locator(".undo-journal-panel__branches").first()
  if (await branchHeads(page).count() > 0) {
    if (!(await branchHeads(page).first().isVisible().catch(() => false)) && await section.count() > 0) {
      await section.locator(".q-item").first().click()
      await page.waitForTimeout(1500)
    }
    await branchHeads(page).first().click()
    await page.waitForTimeout(2500)
    const steps = await branchSteps(page).count()
    info(`брошенных веток: ${await branchHeads(page).count()}, шагов в первой: ${steps}`)
    if (steps > 0) {
      const before = await filePoints()
      await branchSteps(page).first().click()
      await page.waitForTimeout(900)
      if (await applyItem(page).count() > 0 && !(await applyItem(page).isDisabled().catch(() => true))) {
        await applyItem(page).click()
        await page.waitForTimeout(3500)
      }
      await page.keyboard.press("Escape")
      await page.waitForTimeout(SETTLE_MS + 1200)
      const after = await filePoints()
      info(`шаг ветки применён: ${show(before)} -> ${show(after)}`)
      check("применение шага ветки не размножило точки", after.length === start.length,
        `${start.length} -> ${after.length}`)
      await checkInvariantIn(fixture, check, baseline, "F: массив цел после применения шага брошенной ветки")
    } else {
      check("в брошенной ветке есть шаги", false, "ветка раскрылась, но шагов нет")
    }
  } else {
    check("ветка появилась после правки поверх отката", false, "голов веток нет")
  }

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0
  ? "scenario-point-drag-journal: OK"
  : `scenario-point-drag-journal: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
