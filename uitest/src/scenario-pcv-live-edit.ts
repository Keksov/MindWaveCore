// T-176 (QA-I97) — замок pcm-viz PCV2.13 (PCV-D18, владелец п. 15): живая правка полей точки, на байтовой копии Forest.
// Заведён из пробы PCV2.12 (probe-pcv212-live-edit.ts) без изменения мер; красный на коде до PCV2.12.
//
// «клип на графике должен сразу изменять свою позицию, а не дожидаться, когда фокус покинет редактор времени.
// Кстати, это правило нужно применять и при редактировании точек на графике».
//
// Раскладка: дорожка 1 — «Громкость» бинаурального голоса (первая в стопке, с осью времени сверху — не меряется);
// дорожка 2 — тот же голос в «Базе»; дорожка 3 — 26Nature в «Клипах». Окно — 40..220 с.
//
//   [1] клип: клик по вершине запуска 26Nature открывает «Параметры точки» на ней; ввод нового времени с клавиатуры
//       (фокус остаётся в поле) меняет холст дорожки 3 — ДО ухода фокуса; шага журнала ещё нет («Отменить» серая);
//       вне отрезка соседей холст не изменился; уход фокуса (Tab) — шаг есть; «Отменить» возвращает холст байт в байт
//       и снова гаснет — шаг был один;
//   [2] то же для «Базовой частоты» вершины бинаурального голоса на дорожке 2;
//   [3] то же для ячейки «Базовая частота» таблицы (Shift+клик по соседней вершине — диапазон, режим таблицы);
//   контроль меры: два снимка холста подряд без ввода совпадают (на холсте ничего не движется само).
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-live-edit.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  binauralVoice, clipSummary, firstOpen, forestSandbox, geometryOf, laneCanvas, meanVol, openForest, pcmVoice, putSection, readCanvas,
  volumeLane, waitFor, type CanvasPixels,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3439)
const WIN = { startSec: 40, endSec: 220 } // точки 26Nature редкие (65,6 / 124,0 / 191,3 с): оба соседа запуска 124 с — в кадре

const lane = (aId: number, aVoiceIds: number[], aMode: string): Record<string, unknown> =>
  ({ id: aId, voiceIds: aVoiceIds, mode: aMode, modes: [aMode], modeHeights: { [aMode]: 160 }, hidden: false })

/** Сколько пикселей двух снимков одного холста различаются заметно (порог видимости ~8/255) в полосе x0..x1 (CSS). */
function pixelDiff(aA: CanvasPixels, aB: CanvasPixels, aX0: number, aX1: number): number {
  if (aA.w !== aB.w || aA.data.length !== aB.data.length) return Number.POSITIVE_INFINITY
  const h = aA.data.length / 4 / aA.w
  const c0 = Math.max(0, Math.floor(aX0 * aA.dpr))
  const c1 = Math.min(aA.w, Math.ceil(aX1 * aA.dpr))
  let n = 0
  for (let y = 0; y < h; y += 1) {
    for (let x = c0; x < c1; x += 1) {
      const o = (y * aA.w + x) * 4
      if (Math.max(Math.abs(aA.data[o]! - aB.data[o]!), Math.abs(aA.data[o + 1]! - aB.data[o + 1]!), Math.abs(aA.data[o + 2]! - aB.data[o + 2]!)) > 8) n += 1
    }
  }
  return n
}

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-live-edit-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const long = pcmVoice(voices, "26Nature.wav")
  const clipSec = (await clipSummary(sandbox, long.audioFilePath)).durationSec ?? 0

  // Запуск 26Nature в окне, у которого и сосед слева, и сосед справа — в окне, а до следующего ≥ 6 с: время
  // двигается на +3 с, перескока нет.
  const li = long.entries.findIndex((aE, aI) => aI > 0 && aE.startSec > WIN.startSec + 5 && aE.durationSec >= 6 && aE.startSec + aE.durationSec < WIN.endSec - 2 && meanVol(aE) > 0.05 && long.entries[aI - 1]!.startSec > WIN.startSec)
  if (li < 0) throw new Error("у 26Nature нет подходящего запуска в окне: " + JSON.stringify(long.entries.filter((aE) => aE.startSec > 30 && aE.startSec < 200).map((aE) => [aE.startSec.toFixed(2), aE.durationSec.toFixed(2), meanVol(aE).toFixed(3)])))
  const launch = long.entries[li]!
  const prevSec = long.entries[li - 1]!.startSec
  const nextSec = launch.startSec + launch.durationSec
  const newSec = Math.round((launch.startSec + 3) * 100) / 100
  info(`26Nature: точка ${li + 1} на ${launch.startSec.toFixed(3)} с (соседи ${prevSec.toFixed(3)} и ${nextSec.toFixed(3)} с, клип ${clipSec.toFixed(1)} с) → ${newSec} с`)

  const bi = binaural.entries.findIndex((aE, aI) => aI > 0 && aE.startSec > WIN.startSec + 5 && aE.startSec + aE.durationSec < WIN.endSec - 2 && binaural.entries[aI - 1]!.startSec > WIN.startSec)
  if (bi < 0) throw new Error("у бинаурального голоса нет вершины с соседями в окне")
  const bPoint = binaural.entries[bi]!
  const bPrev = binaural.entries[bi - 1]!.startSec
  const bNext = bPoint.startSec + bPoint.durationSec
  info(`бинауральный голос: вершина ${bi + 1} на ${bPoint.startSec.toFixed(3)} с (соседи ${bPrev.toFixed(3)} и ${bNext.toFixed(3)} с)`)

  const lanes = [volumeLane(1, binaural.id), lane(2, [binaural.id], "base"), lane(3, [long.id], "clips")]
  const status = [await putSection(sandbox, projectId, "gtrackLanes", { lanes }), await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })]
  check("раскладка и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  // «Показывать выбранную точку» выключена: иначе выбор точки сдвигает окно графиков, и карта время → x расходится с экраном.
  const page: Page = await openForest(browser, sandbox, fixture, async (aPage) => {
    await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
  })
  for (const id of [1, 2, 3]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await page.mouse.move(2, 2)
  await page.waitForTimeout(3000) // сводки клипов и первый рисунок

  const panel = page.locator(".point-inspector-panel").first()
  const undoBtn = panel.locator('button[aria-label="Отменить"]')
  // В Gnauralcity «Свойства точки» — плавающее окно поверх графиков: перед кликом по вершине его закрывают.
  const closeInspector = async (): Promise<void> => {
    await page.locator(".panel-window", { has: panel }).locator('button[aria-label="Закрыть"]').first().click()
    await panel.waitFor({ state: "detached", timeout: 5000 }).catch(() => undefined)
  }
  const undoEnabled = async (): Promise<boolean> => (await undoBtn.count()) > 0 && !(await undoBtn.isDisabled())

  /** Снимок холста, дождавшись, пока два подряд не совпадут (перерисовка по кадру). */
  const settled = async (aCanvas: Locator): Promise<CanvasPixels> => {
    let prev = await readCanvas(aCanvas)
    for (let i = 0; i < 100; i += 1) {
      await page.waitForTimeout(400)
      const cur = await readCanvas(aCanvas)
      if (pixelDiff(prev, cur, 0, cur.cssW) === 0) return cur
      prev = cur
    }
    return prev
  }

  /** Ввод с клавиатуры в поле, фокус остаётся в нём; затем мера до ухода, Tab, мера после, «Отменить». */
  const liveCase = async (aTag: string, aCanvas: Locator, aInput: Locator, aValue: string, aX0: number, aX1: number) => {
    const before = await settled(aCanvas)
    const again = await settled(aCanvas)
    check(`${aTag} контроль меры: два снимка без ввода совпадают`, pixelDiff(before, again, 0, before.cssW) === 0)
    check(`${aTag} до ввода «Отменить» серая (журнал песочницы пуст)`, !(await undoEnabled()))
    await aInput.click()
    await page.keyboard.press("ControlOrMeta+A")
    await page.keyboard.type(aValue, { delay: 60 })
    const typed = await settled(aCanvas)
    const focused = await aInput.evaluate((aEl) => aEl === document.activeElement)
    const inside = pixelDiff(before, typed, aX0, aX1)
    const outside = pixelDiff(before, typed, 0, aX0 - 2) + pixelDiff(before, typed, aX1 + 2, typed.cssW)
    check(`${aTag} фокус всё ещё в поле`, focused)
    check(`${aTag} холст изменился ДО ухода фокуса (между соседями)`, inside > 50, `${inside} пикс.`)
    return { before, typed, outside }
  }
  const finishCase = async (aTag: string, aCanvas: Locator, aBefore: CanvasPixels) => {
    check(`${aTag} шага журнала до ухода фокуса нет («Отменить» серая)`, !(await undoEnabled()))
    await page.keyboard.press("Tab")
    const stepped = await waitFor(undoEnabled, (aOn) => aOn, 5000)
    check(`${aTag} уход фокуса — шаг журнала есть`, stepped)
    await undoBtn.click()
    const restored = await waitFor(async () => pixelDiff(aBefore, await settled(aCanvas), 0, aBefore.cssW), (aN) => aN === 0, 8000)
    check(`${aTag} «Отменить» возвращает холст байт в байт`, restored === 0, `${restored} пикс.`)
    const one = await waitFor(async () => !(await undoEnabled()), (aOff) => aOff, 5000)
    check(`${aTag} после одной отмены «Отменить» снова серая — шаг был один`, one)
    await page.mouse.move(2, 2)
  }

  // --- [1] время клипа ---
  const clipCanvas = laneCanvas(page, 3)
  await clipCanvas.scrollIntoViewIfNeeded()
  const clipPx = await readCanvas(clipCanvas)
  const g3 = geometryOf(clipPx, WIN)
  const clipBox = (await clipCanvas.boundingBox())!
  await page.mouse.click(clipBox.x + g3.timeToX(launch.startSec), clipBox.y + g3.yOf(meanVol(launch)))
  const timeInput = panel.locator('[data-step-field="timeSec"] input')
  await timeInput.waitFor({ timeout: 10_000 })
  // Окно свойств — плавающее, поверх дорожек: увести его вниз, под дорожки, чтобы клики по вершинам шли в графики.
  const title = page.locator(".panel-window", { has: panel }).locator(".panel-window__drag").first()
  const tb = (await title.boundingBox())!
  await page.mouse.move(tb.x + 40, tb.y + tb.height / 2)
  await page.mouse.down()
  await page.mouse.move(tb.x + 40, tb.y + tb.height / 2 + 300, { steps: 8 })
  await page.mouse.move(tb.x + 40, 760, { steps: 8 })
  await page.mouse.up()
  const head = await panel.locator("[data-point-number]").getAttribute("data-point-number")
  check("[1] «Параметры точки» открыты на запуске 26Nature", head === String(li + 1), `точка ${head}, ожидается ${li + 1}`)
  const c1 = await liveCase("[1]", clipCanvas, timeInput, String(newSec), g3.timeToX(prevSec), g3.timeToX(nextSec))
  check("[1] вне отрезка соседей холст клипа не изменился", c1.outside === 0, `${c1.outside} пикс.`)
  await finishCase("[1]", clipCanvas, c1.before)

  // --- [2] базовая частота вершины бинаурального голоса ---
  await closeInspector()
  const baseCanvas = laneCanvas(page, 2)
  await baseCanvas.scrollIntoViewIfNeeded()
  const basePx = await settled(baseCanvas)
  const g2 = geometryOf(basePx, WIN)
  const vx = g2.timeToX(bPoint.startSec)
  // Вершина — середина закрашенного столбца на её x (линия базы посреди полосы биений).
  const colInk: number[] = []
  for (let y = 12; y < basePx.cssH - 12; y += 1) {
    const o = (Math.round(y * basePx.dpr) * basePx.w + Math.round(vx * basePx.dpr)) * 4
    const d = Math.max(Math.abs(basePx.data[o]! - 15), Math.abs(basePx.data[o + 1]! - 23), Math.abs(basePx.data[o + 2]! - 42))
    if (d > 40) colInk.push(y)
  }
  if (colInk.length === 0) throw new Error("на x вершины бинаурального голоса нет кривой")
  const vy = (colInk[0]! + colInk[colInk.length - 1]!) / 2
  const baseBox = (await baseCanvas.boundingBox())!
  info(`[2] клик по вершине: x ${vx.toFixed(1)}, y ${vy.toFixed(1)} (столбец ${colInk[0]}..${colInk[colInk.length - 1]}, ${colInk.length} пикс.), холст ${basePx.cssW}x${basePx.cssH}`)
  await page.screenshot({ path: join(sandboxDir, "pcv212-base.png") })
  await page.mouse.click(baseBox.x + vx, baseBox.y + vy)
  const head2 = await waitFor(async () => await panel.locator("[data-point-number]").getAttribute("data-point-number"), (aH) => aH === String(bi + 1), 5000)
  check("[2] «Параметры точки» открыты на вершине бинаурального голоса", head2 === String(bi + 1), `точка ${head2}, ожидается ${bi + 1}`)
  const baseInput = panel.locator('[data-step-field="baseFreq"] input')
  const oldBase = Number(await baseInput.inputValue())
  const c2 = await liveCase("[2]", baseCanvas, baseInput, String(Math.round((oldBase + 15) * 10) / 10), g2.timeToX(bPrev), g2.timeToX(bNext))
  info(`[2] база ${oldBase} → ${Math.round((oldBase + 15) * 10) / 10} Гц; вне отрезка соседей изменилось ${c2.outside} пикс. (ось частоты могла перешкалироваться — не проверка)`)
  await finishCase("[2]", baseCanvas, c2.before)

  // --- [3] ячейка таблицы ---
  // Окно свойств к этому месту пристыковано и не закрывается: закрытие меняет ширину холстов. Геометрия — заново.
  const nb = await settled(baseCanvas)
  const g3b = geometryOf(nb, WIN)
  const box3 = (await baseCanvas.boundingBox())!
  const colY = (aX: number): number => {
    const ys: number[] = []
    for (let y = 12; y < nb.cssH - 12; y += 1) {
      const o = (Math.round(y * nb.dpr) * nb.w + Math.round(aX * nb.dpr)) * 4
      if (Math.max(Math.abs(nb.data[o]! - 15), Math.abs(nb.data[o + 1]! - 23), Math.abs(nb.data[o + 2]! - 42)) > 40) ys.push(y)
    }
    return ys.length === 0 ? Number.NaN : (ys[0]! + ys[ys.length - 1]!) / 2
  }
  // Вершина 11 выделена с [2]; Shift+клик по соседней справа выделяет диапазон 11..12 (MSR-D1) — режим таблицы.
  const nx = g3b.timeToX(bNext)
  const colInk2: number[] = []
  for (let y = 12; y < nb.cssH - 12; y += 1) {
    const o = (Math.round(y * nb.dpr) * nb.w + Math.round(nx * nb.dpr)) * 4
    const d = Math.max(Math.abs(nb.data[o]! - 15), Math.abs(nb.data[o + 1]! - 23), Math.abs(nb.data[o + 2]! - 42))
    if (d > 40) colInk2.push(y)
  }
  // page.mouse.click модификаторов не принимает (это опция locator.click) — Shift держит клавиатура.
  await page.keyboard.down("Shift")
  await page.mouse.click(box3.x + nx, box3.y + (colInk2[0]! + colInk2[colInk2.length - 1]!) / 2)
  await page.keyboard.up("Shift")
  const cell = panel.locator(`td[data-step-field="baseFreq"][data-step-row="${binaural.id}:${bi}"] input`)
  const inTable = await waitFor(async () => await cell.count(), (aN) => aN > 0, 5000)
  if (inTable === 0) await page.screenshot({ path: join(sandboxDir, "pcv212-table.png") })
  check("[3] Shift+клик по соседней вершине — режим таблицы, строка вершины есть", inTable > 0, `строк ${await panel.locator("td[data-step-row]").count()}`)
  if (inTable > 0) {
    const oldCell = Number(await cell.inputValue())
    const c3 = await liveCase("[3]", baseCanvas, cell, String(Math.round((oldCell + 15) * 10) / 10), g3b.timeToX(bPrev), g3b.timeToX(bNext))
    info(`[3] вне отрезка соседей изменилось ${c3.outside} пикс. (перешкалирование оси — не проверка)`)
    await finishCase("[3]", baseCanvas, c3.before)
  }

  await page.close()
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-pcv-live-edit", "живая правка: время клипа, частота вершины и ячейка таблицы видны на графике до ухода фокуса, уход — один шаг")
