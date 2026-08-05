// F-0003, шаг 3: воспроизвести повреждение АВТОНОМНО.
//
// Владелец описал это так: «перетаскивал точку через соседей, откатывал журнал, возвращал обратно и
// т.п.». Точной последовательности нет ни у него, ни у меня, поэтому здесь не сценарий, а ПОИСК:
// детерминированная по семени последовательность жестов, и после КАЖДОГО проверяется инвариант
// QA-I14 — точки голоса строго упорядочены по времени, их число меняют только вставка и удаление.
//
// Алфавит жестов подобран по улике, а не наугад. В файле владельца один блок точек имел ЛИШНЮЮ
// точку, другой — НЕДОСТАЮЩУЮ, то есть в сессии были и вставка, и удаление; а перенос id точек при
// пересборке модели идёт ПОЗИЦИОННО (adoptPointIdsFrom), так что именно смена ЧИСЛА точек сдвигает
// привязку. Поэтому в алфавите есть вставка, удаление и перезагрузка, а не только драги и откаты.
//
// Проверка идёт по трём независимым каналам: сторож порядка в модели (journalTripwire), сторож
// расхождения идентификаторов в проигрывании дельт (DELTA ID MISMATCH) и чтение .gnaural с диска.
//
// Запуск: node src/probe-f0003-repro.ts [--seed=N] [--actions=N] [--big] [--headed]
import { copyFile, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, findVertex, laneCanvases } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"

const arg = (aName: string, aFallback: number): number => {
  const found = process.argv.find((aA) => aA.startsWith(`--${aName}=`))
  return found === undefined ? aFallback : Number(found.split("=")[1])
}
const headed = process.argv.includes("--headed")
/** --big: то самое расписание владельца (36 точек, 31 голос) вместо четырёхточечной фикстуры. */
const useBig = process.argv.includes("--big")
const SEED = arg("seed", 20260805)
const ACTIONS = arg("actions", 30)
const PORT = Number(process.env.MW_UITEST_PORT ?? 3377)
const DIAG_LOG = join(import.meta.dirname, "..", "..", "server", "var", "ui-diag.log")
const BIG_FIXTURE = join(import.meta.dirname, "..", "evidence", "f0003-ForestMeditation-pristine.gnaural")
const SETTLE_MS = 1400

const makeRng = (aSeed: number): (() => number) => {
  let s = aSeed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rng = makeRng(SEED)
const pick = <T>(aItems: readonly T[]): T => aItems[Math.floor(rng() * aItems.length)]!
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0003repro-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })

let fixture = sandbox.fixturePaths[0]!
if (useBig) {
  fixture = join(sandbox.filesDir, "ForestMeditation.gnaural")
  await copyFile(BIG_FIXTURE, fixture)
}

interface FilePoint { readonly t: number; readonly base: number }
const filePoints = async (): Promise<FilePoint[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  let t = 0
  return [...voice.matchAll(/<entry\b[^>]*?\bduration="(-?[\d.]+)"[\s\S]*?\bbasefreq="([\d.]+)"/g)].map((aM) => {
    const point: FilePoint = { t, base: Number(aM[2]) }
    t += Number(aM[1])
    return point
  })
}
const show = (aPoints: readonly FilePoint[]): string => {
  const head = aPoints.slice(0, 6).map((aP) => `${aP.base}@${aP.t.toFixed(1)}`).join(", ")
  return aPoints.length > 6 ? `${head} … (${aPoints.length} точек)` : head
}
const disorder = (aPoints: readonly FilePoint[]): string | null => {
  for (let i = 1; i < aPoints.length; i += 1) {
    if (aPoints[i]!.t < aPoints[i - 1]!.t) {
      return `индекс ${i}: время ${aPoints[i - 1]!.t.toFixed(3)} -> ${aPoints[i]!.t.toFixed(3)}`
    }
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
    localStorage.setItem("mindwave-panel-undo-journal-float", JSON.stringify({ x: 1120, y: 110, w: 460, h: 830 }))
  })
  const page = await context.newPage()
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(useBig ? 6000 : 3500)
  await laneCanvases(page).first().waitFor({ timeout: 30_000 })
  const journalButton = page.locator('button:has(i:text-is("history"))').first()
  if (await journalButton.count() > 0) {
    await journalButton.click()
    await page.waitForTimeout(1200)
  }
  return page
}

const actionsLog: string[] = []
let tripped: { action: string; where: string; detail: string } | null = null
let page = await openApp()
const pageErrors: string[] = []
page.on("pageerror", (aError) => pageErrors.push(String(aError)))

try {
  const start = await filePoints()
  const duration = start.length === 0 ? 60 : start[start.length - 1]!.t + 15
  const geometry = { durationSec: useBig ? 1500 : 60 }
  info(`файл на старте: ${show(start)}; длительность окна ${geometry.durationSec}s (последняя точка ${duration.toFixed(0)}s)`)
  console.log(`\nпоиск: seed=${SEED}, жестов=${ACTIONS}, фикстура=${useBig ? "ForestMeditation (36 точек)" : "points (4 точки)"}\n`)

  for (let step = 1; step <= ACTIONS && tripped === null; step += 1) {
    const points = await filePoints()
    const rows = await journalRows(page).count()
    const lane = laneCanvases(page).first()
    let label = ""

    const kind = pick(rows > 1
      ? ["drag", "drag", "drag", "insert", "delete", "undo", "redo", "rollback", "rollback", "branch", "reload"]
      : ["drag", "drag", "insert", "undo"])

    if ((kind === "drag" || kind === "insert" || kind === "delete") && points.length >= 3) {
      const idx = 1 + Math.floor(rng() * (points.length - 2))
      const from = points[idx]!.t
      if (kind === "drag") {
        const target = pick(points.filter((aP) => Math.abs(aP.t - from) > geometry.durationSec / 30))
        const to = Math.max(1, Math.min(geometry.durationSec - 1, target.t + (rng() < 0.5 ? -2 : 2)))
        label = `drag ${from.toFixed(1)}s -> ${to.toFixed(1)}s`
        try {
          await dragVertex(page, lane, from, to, geometry, { dy: Math.floor(rng() * 20) - 10 })
        } catch (error) {
          label += ` [${error instanceof Error ? error.message : String(error)}]`
        }
      } else if (kind === "insert") {
        // Вставка: Ctrl-клик по КРИВОЙ. Прицеливаемся рядом с известной вершиной — там кривая
        // проходит близко к её ординате; пробуем несколько сдвигов, пока число точек не вырастет.
        label = `insert рядом с ${from.toFixed(1)}s`
        const hit = await findVertex(page, lane, from, geometry)
        const box = await lane.boundingBox()
        if (hit !== null && box !== null) {
          for (const dx of [14, 20, -14, -20, 28]) {
            await page.keyboard.down("Control")
            await page.mouse.click(box.x + hit.x + dx, box.y + hit.y)
            await page.keyboard.up("Control")
            await page.waitForTimeout(900)
            if ((await filePoints()).length > points.length) { label += ` [+1 при dx=${dx}]`; break }
          }
        } else {
          label += " [вершина-ориентир не найдена]"
        }
      } else {
        // Удаление: выбрать вершину кликом, затем Delete.
        label = `delete точки на ${from.toFixed(1)}s`
        const hit = await findVertex(page, lane, from, geometry)
        const box = await lane.boundingBox()
        if (hit !== null && box !== null) {
          await page.mouse.click(box.x + hit.x, box.y + hit.y)
          await page.waitForTimeout(700)
          await page.keyboard.press("Escape") // клик по вершине открывает инспектор — закрываем
          await page.waitForTimeout(400)
          await page.mouse.move(box.x + hit.x, box.y + hit.y)
          await page.keyboard.press("Delete")
          await page.waitForTimeout(900)
          if ((await filePoints()).length < points.length) label += " [-1]"
        } else {
          label += " [вершина не найдена]"
        }
      }
    } else if (kind === "undo") {
      label = "undo (Ctrl+Z)"
      await page.keyboard.press("Control+z")
    } else if (kind === "redo") {
      label = "redo (Ctrl+Y)"
      await page.keyboard.press("Control+y")
    } else if (kind === "reload") {
      label = "перезагрузка (новый контекст — id точек перевыпускаются)"
      await page.context().close()
      page = await openApp()
      page.on("pageerror", (aError) => pageErrors.push(String(aError)))
    } else if (kind === "branch") {
      label = "применить шаг брошенной ветки (checkout)"
      const section = page.locator(".undo-journal-panel__branches").first()
      if (await section.count() > 0 && await branchHeads(page).count() > 0) {
        if (!(await branchHeads(page).first().isVisible().catch(() => false))) {
          await section.locator(".q-item").first().click()
          await page.waitForTimeout(1500)
        }
        await branchHeads(page).first().click()
        await page.waitForTimeout(2000)
        if (await branchSteps(page).count() > 0) {
          await branchSteps(page).first().click()
          await page.waitForTimeout(800)
          if (await applyItem(page).count() > 0 && !(await applyItem(page).isDisabled().catch(() => true))) {
            await applyItem(page).click()
            await page.waitForTimeout(3000)
          } else label += " [пункт недоступен]"
          await page.keyboard.press("Escape")
        } else label += " [шагов в ветке нет]"
      } else label += " [веток нет]"
    } else {
      const target = Math.floor(rng() * rows)
      label = `rollback -> строка ${target} из ${rows}`
      await journalRows(page).nth(target).click()
      await page.waitForTimeout(700)
      if (await applyItem(page).count() > 0 && !(await applyItem(page).isDisabled().catch(() => true))) {
        await applyItem(page).click()
        await page.waitForTimeout(2500)
      } else {
        label += " [пункт отката недоступен]"
      }
      await page.keyboard.press("Escape")
    }

    await page.waitForTimeout(SETTLE_MS)
    actionsLog.push(label)

    const tail = await diagTail()
    const tripLine = tail.split("\n").find((aL) => aL.includes("TRIPWIRE"))
    const mismatchLine = tail.split("\n").find((aL) => aL.includes("DELTA ID MISMATCH"))
    const after = await filePoints()
    const fileDisorder = disorder(after)

    console.log(`${String(step).padStart(2)}. ${label}`)
    if (after.length !== points.length) info(`точек в файле: ${points.length} -> ${after.length}`)
    if (mismatchLine !== undefined) info(mismatchLine.trim())

    if (tripLine !== undefined) tripped = { action: label, where: "модель (сторож порядка)", detail: tripLine.trim() }
    else if (fileDisorder !== null) tripped = { action: label, where: "файл", detail: fileDisorder }
    else if (mismatchLine !== undefined) tripped = { action: label, where: "проигрывание дельты", detail: mismatchLine.trim() }

    if (tripped !== null) {
      console.log(`\n*** ИНВАРИАНТ QA-I14 НАРУШЕН на жесте ${step} ***`)
      info(`где: ${tripped.where}`)
      info(`что: ${tripped.detail}`)
      info(`файл: ${show(after)}`)
    }
  }

  console.log("\n--- последовательность жестов ---")
  actionsLog.forEach((aLabel, aI) => console.log(`${String(aI + 1).padStart(2)}. ${aLabel}`))
  console.log(`\nфайл в конце: ${show(await filePoints())}`)
  if (pageErrors.length > 0) console.log(`ошибки страницы: ${pageErrors.join(" | ")}`)
} finally {
  await browser.close()
  await sandbox.stop()
}

console.log(tripped === null
  ? `\nprobe-f0003-repro: seed=${SEED} — повреждение НЕ воспроизведено за ${ACTIONS} жестов`
  : `\nprobe-f0003-repro: seed=${SEED} — ПОВРЕЖДЕНИЕ ВОСПРОИЗВЕДЕНО`)
process.exit(tripped === null ? 1 : 0)
