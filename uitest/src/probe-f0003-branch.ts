// F-0003, вторая попытка гипотезы: склейку даёт CHECKOUT — «применить» шаг БРОШЕННОЙ ВЕТКИ.
//
// Оконные строки журнала откатываются через rollbackToCursor (undo/redo по шагам в памяти, id точек
// свои) — эта дорога в probe-f0003-rebase оказалась целой. Но у панели есть вторая: глубокие строки и
// шаги брошенных веток применяются через checkoutUndoCommit -> reconstructLogStateAt, то есть
// состояние ПЕРЕСОБИРАЕТСЯ из серверного журнала (снимок + проигрывание дельт) и ставится в живую
// модель через replaceVoicePoints. Именно там id точек могут разойтись с живыми, а
// applyPointsDeltaSide на расхождение не проверяет — она просто ничего не удалит и допишет всё.
//
// Ветка появляется ровно от того, что описал владелец: откатился, потом снова правил — прежний хвост
// становится брошенной линией, и «возврат обратно» к ней идёт уже через checkout.
//
// Запуск: node src/probe-f0003-branch.ts [--headed] [--no-reload]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, laneCanvases } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const noReload = process.argv.includes("--no-reload")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3377)
const DIAG_LOG = join(import.meta.dirname, "..", "..", "server", "var", "ui-diag.log")
const GEOMETRY = { durationSec: 60 }
const SETTLE_MS = 1600

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0003branch-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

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
const disorder = (aPoints: readonly FilePoint[]): string | null => {
  for (let i = 1; i < aPoints.length; i += 1) {
    if (aPoints[i]!.t < aPoints[i - 1]!.t) return `индекс ${i}: ${aPoints[i - 1]!.t.toFixed(1)} -> ${aPoints[i]!.t.toFixed(1)}`
  }
  return null
}

let diagRead = 0
const diagTail = async (): Promise<string> => {
  const all = await readFile(DIAG_LOG, "utf8").catch(() => "")
  const tail = all.slice(diagRead)
  diagRead = all.length
  return tail
}

const journalRows = (aPage: Page): Locator => aPage.locator(".undo-journal-panel__list .q-item")
const applyItem = (aPage: Page): Locator =>
  aPage.locator('.q-item:has-text("откатить состояние к этой записи")').first()
const branchHeads = (aPage: Page): Locator => aPage.locator(".undo-journal-panel__branch-head")
const branchSteps = (aPage: Page): Locator => aPage.locator(".undo-journal-panel__branch-step")

const openApp = async (): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(() => {
    localStorage.setItem("mindwave-panel-undo-journal-mode", "floating")
    localStorage.setItem("mindwave-panel-undo-journal-float", JSON.stringify({ x: 1120, y: 120, w: 460, h: 820 }))
  })
  const page = await context.newPage()
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(3500)
  await laneCanvases(page).first().waitFor({ timeout: 20_000 })
  const journalButton = page.locator('button:has(i:text-is("history"))').first()
  if (await journalButton.count() > 0) {
    await journalButton.click()
    await page.waitForTimeout(1200)
  }
  return page
}

/** Откат по строке журнала (оконной) — два шага: выбрать строку, затем «Применить». */
const rollbackToRow = async (aPage: Page, aIndex: number): Promise<void> => {
  await journalRows(aPage).nth(aIndex).click()
  await aPage.waitForTimeout(800)
  if (await applyItem(aPage).count() > 0 && !(await applyItem(aPage).isDisabled().catch(() => true))) {
    await applyItem(aPage).click()
    await aPage.waitForTimeout(3000)
  }
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(SETTLE_MS)
}

try {
  // --- сессия 1: правки, откат, снова правка => появляется брошенная ветка -------------------
  console.log("[сессия 1] драги, откат, повторная правка (рождение ветки)")
  let page = await openApp()
  const errors: string[] = []
  page.on("pageerror", (aError) => errors.push(String(aError)))
  let lane = laneCanvases(page).first()

  info(`файл на старте: ${show(await filePoints())}`)
  await dragVertex(page, lane, 25, 5, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  await dragVertex(page, lane, 45, 30, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  await dragVertex(page, lane, 10, 50, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  const tip = await filePoints()
  info(`вершина линии: ${show(tip)}`)

  const rowsBefore = await journalRows(page).count()
  info(`строк журнала: ${rowsBefore}`)
  await rollbackToRow(page, rowsBefore - 2) // откат вглубь, но не в самое начало
  info(`после отката: ${show(await filePoints())}`)

  // Правка ПОСЛЕ отката — прежний хвост становится брошенной веткой.
  await dragVertex(page, lane, (await filePoints())[1]!.t, 40, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS + 1500)
  const forked = await filePoints()
  info(`после правки поверх отката: ${show(forked)}`)
  check("после ветвления порядок цел", disorder(forked) === null, show(forked))

  // --- перезагрузка: модель перевыпускает id точек -------------------------------------------
  if (!noReload) {
    console.log("\n[перезагрузка] новый контекст — id точек перевыпускаются")
    await page.context().close()
    page = await openApp()
    page.on("pageerror", (aError) => errors.push(String(aError)))
    lane = laneCanvases(page).first()
    const reopened = await filePoints()
    info(`файл после переоткрытия: ${show(reopened)}`)
    check("переоткрытие файл не испортило", disorder(reopened) === null, show(reopened))
  }

  // --- сессия 2: «вернуть обратно» — применить шаг брошенной ветки (checkout) ----------------
  console.log("\n[возврат] применяем шаг брошенной ветки")
  await diagTail()
  const heads = await branchHeads(page).count()
  info(`брошенных веток в панели: ${heads}`)
  check("ветка появилась (откат + правка поверх)", heads > 0, `голов веток: ${heads}`)

  if (heads > 0) {
    // Секция брошенных веток — свёрнутый q-expansion-item; головы веток внутри и невидимы, пока
    // она закрыта (OB-D1). Раскрываем её, потом саму ветку.
    const section = page.locator(".undo-journal-panel__branches").first()
    if (await section.count() > 0 && !(await branchHeads(page).first().isVisible().catch(() => false))) {
      await section.locator(".q-expansion-item__toggle-icon, .q-item").first().click()
      await page.waitForTimeout(2000)
      info(`секция веток раскрыта; голова ветки видима: ${await branchHeads(page).first().isVisible().catch(() => false)}`)
    }
    await branchHeads(page).first().click() // раскрыть ветку
    await page.waitForTimeout(2500)
    const steps = await branchSteps(page).count()
    info(`шагов в ветке: ${steps}`)
    if (steps > 0) {
      const before = await filePoints()
      await branchSteps(page).first().click()
      await page.waitForTimeout(900)
      if (await applyItem(page).count() > 0 && !(await applyItem(page).isDisabled().catch(() => true))) {
        await applyItem(page).click()
        await page.waitForTimeout(3500)
      } else {
        info("пункт «Применить» на шаге ветки недоступен")
      }
      await page.keyboard.press("Escape")
      await page.waitForTimeout(SETTLE_MS + 1500)

      const after = await filePoints()
      const tail = await diagTail()
      const trip = tail.split("\n").find((aL) => aL.includes("TRIPWIRE"))
      info(`файл до применения ветки:    ${show(before)}`)
      info(`файл после применения ветки: ${show(after)}`)
      for (const line of tail.split("\n").filter((aL) => aL.includes("checkout") || aL.includes("merge"))) {
        info(line.trim())
      }

      const broken = disorder(after) !== null || after.length !== before.length || trip !== undefined
      if (broken) {
        console.log("\n*** ПОВРЕЖДЕНИЕ ВОСПРОИЗВЕДЕНО ***")
        if (trip !== undefined) info(`сторож: ${trip.trim()}`)
        if (disorder(after) !== null) info(`порядок в файле нарушен: ${disorder(after)}`)
        if (after.length !== before.length) info(`число точек: ${before.length} -> ${after.length}`)
      }
      check("ГИПОТЕЗА: применение шага брошенной ветки ломает массив точек", broken,
        broken ? "воспроизведено" : "массив цел")
    }
  }
  check("ошибок страницы нет", errors.length === 0, errors.join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
}

console.log(failures === 0 ? "\nprobe-f0003-branch: гипотеза подтверждена" : `\nprobe-f0003-branch: ${failures} несовпадений`)
process.exit(failures === 0 ? 0 : 1)
