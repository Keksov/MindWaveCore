// F-0003, целевая гипотеза: склейку даёт ПРОИГРЫВАНИЕ ДЕЛЬТЫ ПО ЧУЖИМ ИДЕНТИФИКАТОРАМ.
//
// applyPointsDeltaSide (gtrack-model.ts) восстанавливает массив по id точек: выкидывает из текущего
// состояния всё, чей id упомянут в дельте, и вставляет точки дельты на записанные индексы. Если id
// не совпали, из текущего состояния не выкидывается НИЧЕГО, а точки дельты добавляются целиком —
// [все точки дельты][все точки модели], без сортировки. Ровно структура файла владельца: 38 + 37.
//
// Откуда берутся чужие id: при перечитывании файла модель перевыпускает id точек, а журнал
// привязывает записанные обратно ПО ИНДЕКСУ (undo-log-adoption). Драг «через соседа» индексы как раз
// и переставляет — значит связка «драг через соседа + перезагрузка + откат журнала» должна ломать
// массив. Владелец за сессию перезапускался, поэтому у него сошлось, а у случайного поиска без
// перезагрузки — нет.
//
// Запуск: node src/probe-f0003-rebase.ts [--headed]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, laneCanvases } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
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

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0003rebase-${Date.now()}-${process.pid}`)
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

/** Свежий контекст = новый JS-realm: модель строится заново и перевыпускает id точек. */
const openApp = async (): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(() => {
    localStorage.setItem("mindwave-panel-undo-journal-mode", "floating")
    localStorage.setItem("mindwave-panel-undo-journal-float", JSON.stringify({ x: 1180, y: 300, w: 400, h: 560 }))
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

try {
  // --- сессия 1: драги ЧЕРЕЗ соседей, чтобы переставить индексы -----------------------------
  console.log("[сессия 1] драги через соседа")
  const page1 = await openApp()
  const errors1: string[] = []
  page1.on("pageerror", (aError) => errors1.push(String(aError)))
  const lane1 = laneCanvases(page1).first()

  info(`файл на старте: ${show(await filePoints())}`)
  await dragVertex(page1, lane1, 25, 5, GEOMETRY)   // через соседа влево: индекс 2 -> 1
  await page1.waitForTimeout(SETTLE_MS)
  info(`после драга 1: ${show(await filePoints())}`)
  await dragVertex(page1, lane1, 45, 8, GEOMETRY)   // ещё один переход, глубже
  await page1.waitForTimeout(SETTLE_MS)
  const afterDrags = await filePoints()
  info(`после драга 2: ${show(afterDrags)}`)

  const tail1 = await diagTail()
  const crossovers = tail1.split("\n").filter((aL) => aL.includes("CROSSOVER")).length
  check("драги переставили индексы (переходы через соседа состоялись)", crossovers > 0, `переходов: ${crossovers}`)
  check("после драгов порядок в файле цел", disorder(afterDrags) === null, show(afterDrags))
  check("после драгов число точек не изменилось", afterDrags.length === 4, `точек: ${afterDrags.length}`)
  check("сторож в сессии 1 молчит", !tail1.includes("TRIPWIRE"))
  await page1.context().close()

  // --- сессия 2: перезагрузка (id перевыпускаются) + откат журнала ---------------------------
  console.log("\n[сессия 2] перезагрузка и откат журнала")
  const page2 = await openApp()
  const errors2: string[] = []
  page2.on("pageerror", (aError) => errors2.push(String(aError)))

  const reopened = await filePoints()
  info(`файл после переоткрытия: ${show(reopened)}`)
  check("переоткрытие само по себе файл не испортило", disorder(reopened) === null, show(reopened))

  const openTail = await diagTail()
  const openLine = openTail.split("\n").find((aL) => aL.includes("OPEN: after restore"))
  if (openLine !== undefined) info(openLine.trim())

  const rows = await journalRows(page2).count()
  info(`строк журнала после переоткрытия: ${rows}`)
  check("журнал пережил переоткрытие", rows > 0, `строк: ${rows}`)

  // Откатываемся к самой ранней записи — это и есть проигрывание дельт.
  if (rows > 1) {
    const before = await filePoints()
    await journalRows(page2).nth(rows - 1).click()
    await page2.waitForTimeout(800)
    if (await applyItem(page2).count() > 0 && !(await applyItem(page2).isDisabled().catch(() => true))) {
      await applyItem(page2).click()
      await page2.waitForTimeout(3000)
    } else {
      info("пункт отката недоступен")
    }
    await page2.keyboard.press("Escape")
    await page2.waitForTimeout(SETTLE_MS)

    const after = await filePoints()
    const tail2 = await diagTail()
    const trip = tail2.split("\n").find((aL) => aL.includes("TRIPWIRE"))
    info(`файл до отката:    ${show(before)}`)
    info(`файл после отката: ${show(after)}`)

    const broken = disorder(after) !== null || after.length !== before.length || trip !== undefined
    if (broken) {
      console.log("\n*** ПОВРЕЖДЕНИЕ ВОСПРОИЗВЕДЕНО ***")
      if (trip !== undefined) info(`сторож: ${trip.trim()}`)
      if (disorder(after) !== null) info(`порядок в файле нарушен: ${disorder(after)}`)
      if (after.length !== before.length) info(`число точек: ${before.length} -> ${after.length}`)
      for (const line of tail2.split("\n").filter((aL) => aL.includes("rollback") || aL.includes("checkout"))) {
        info(line.trim())
      }
    }
    check("ГИПОТЕЗА: откат после перезагрузки ломает массив точек", broken,
      broken ? "воспроизведено" : "массив цел — гипотеза не подтвердилась этой последовательностью")
  }
  check("ошибок страницы нет", errors1.length === 0 && errors2.length === 0,
    [...errors1, ...errors2].join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
}

console.log(failures === 0 ? "\nprobe-f0003-rebase: гипотеза подтверждена" : `\nprobe-f0003-rebase: ${failures} несовпадений`)
process.exit(failures === 0 ? 0 : 1)
