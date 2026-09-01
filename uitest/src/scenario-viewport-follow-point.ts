// VF1.2/VF1.3 (viewport-follow-point) — замок на следование вьюпорта за выбранной точкой.
//
// Что доказывается (план docs/viewport-follow-point, решения VF-D4/VF-D5/VF-D8/VF-D9):
//   1. точка ЗА окном ДО перехода → переход счётчиком номера → вьюпорт доехал, и именно ПАНОМ:
//      ширина окна не изменилась (revealSec, VF-D4). Предусловие «точка не видна» проверяется ДО
//      жеста, иначе проверка после действия ничего не значит;
//   2. настройка ВЫКЛЮЧЕНА → тот же переход к точке за окном окно НЕ меняет (строковое равенство),
//      и она же, включённая обратно, снова его двигает — значит окно держала настройка, а не случай;
//   3. драг вершины ЧЕРЕЗ соседнюю (дефолтный crossover переприсваивает selection ПОСРЕДИ жеста,
//      VF-D5) → вьюпорт не дёргается;
//   4. серия undo по голосу без видимых кривых → РОВНО ОДИН тост (VF-D8): watch срабатывает на
//      каждую смену селекции, а уведомление идёт только при ВХОДЕ в такой голос.
//
// Окно вьюпорта живёт в объекте spectrogramShared и в DOM не отражается — для проб TracksPanel
// выставляет на своём корне data-time-view («full» либо «start:end»), как PN1.3 завёл
// data-point-number-editor. Свидетель — состояние приложения, не пиксели канвы.
//
// Запуск: node src/scenario-viewport-follow-point.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertexToTime, findVertex, laneCanvases, laneDurationSecFromFile } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3377)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `viewport-follow-point-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
// points.gnaural: голос A — точки t=0,10,25,45,60; голос B — t=0,12,30,60.
const fixture = sandbox.fixturePaths[0]!

interface View { readonly start: number; readonly end: number }

/** Окно вьюпорта панели треков — строкой, как её отдаёт хук data-time-view. */
const viewRaw = async (aPage: Page): Promise<string> =>
  (await aPage.locator(".audio-page__output-section--spectrogram").first().getAttribute("data-time-view")) ?? ""
const parseView = (aRaw: string): View | null => {
  const parts = aRaw.split(":")
  if (parts.length !== 2) return null // «full» — окно не зумировано
  const start = Number(parts[0])
  const end = Number(parts[1])
  return Number.isFinite(start) && Number.isFinite(end) ? { start, end } : null
}
const viewNow = async (aPage: Page): Promise<View | null> => parseView(await viewRaw(aPage))
const width = (aView: View): number => aView.end - aView.start

const modelNumber = async (aPage: Page): Promise<string> =>
  (await aPage.locator(".point-inspector-panel__identity").first().getAttribute("data-point-number")) ?? ""
const numberInput = (aPage: Page): Locator =>
  aPage.locator("input[data-point-number-editor], [data-point-number-editor] input").first()
const baseInput = (aPage: Page): Locator => aPage.locator('span[data-step-field="baseFreq"] input').first()
const followBox = (aPage: Page): Locator => aPage.locator(".point-inspector-panel [data-follow-viewport]").first()

const pollUntil = async <T>(
  aPage: Page,
  aRead: () => Promise<T>,
  aMatches: (aValue: T) => boolean,
  aTimeoutMs = 10_000,
): Promise<T> => {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const value = await aRead()
    if (aMatches(value) || Date.now() >= deadline) return value
    await aPage.waitForTimeout(150)
  }
}

/** Перейти к точке номер N редактором номера (тот же путь, каким ходит владелец). */
const goToPoint = async (aPage: Page, aNumber: number): Promise<string> => {
  const editor = numberInput(aPage)
  await editor.fill(String(aNumber))
  await editor.press("Enter")
  return await pollUntil(aPage, async () => await modelNumber(aPage), (aN) => aN === String(aNumber))
}

/**
 * Геометрия канвы читается ЗАНОВО перед каждым жестом: скрытие полосы, открытие панели и тосты
 * двигают раскладку, а по устаревшему box мышь попадает не туда (первый прогон этой пробы так и
 * кликнул в соседнюю вершину и промахнулся колесом мимо канвы).
 */
const freshBox = async (aCanvas: Locator): Promise<{ x: number; y: number; width: number; height: number }> => {
  const box = await aCanvas.boundingBox()
  if (box === null) throw new Error("канва без геометрии")
  return box
}

/**
 * Ткнуть в вершину около времени t и ПРИВЕСТИ цель к нужному номеру редактором номера: клик по
 * канве целится по пикселям и законно промахивается в соседа (та же оговорка, что в
 * scenario-point-number-nav). Номер — свидетель модели, пиксель — только способ открыть точку.
 */
const targetPoint = async (aPage: Page, aCanvas: Locator, aNearSec: number, aDurationSec: number, aNumber: number): Promise<string> => {
  const box = await freshBox(aCanvas)
  const hit = await findVertex(aPage, aCanvas, aNearSec, { durationSec: aDurationSec })
  if (hit === null) throw new Error(`вершина около ${aNearSec}s не найдена`)
  await aPage.mouse.click(box.x + hit.x, box.y + hit.y)
  await aPage.waitForTimeout(700)
  return await goToPoint(aPage, aNumber)
}

/**
 * Зум колесом ПО КАНВЕ. Точка жеста выбирается так, чтобы под курсором действительно была канва:
 * пристыкованная панель «Параметры точки» перекрывает её центр, и первый прогон этой пробы шесть
 * раз крутил колесо в панель — окно не менялось, а проба честно об этом и сообщила.
 */
const wheelZoomOnCanvas = async (aPage: Page, aCanvas: Locator, aNotches: number): Promise<number> => {
  const box = await freshBox(aCanvas)
  const y = box.y + box.height / 2
  for (const fraction of [0.5, 0.35, 0.25, 0.65, 0.15, 0.8]) {
    const x = box.x + box.width * fraction
    const under = await aPage.evaluate(([aX, aY]) => {
      const el = document.elementFromPoint(aX, aY)
      return el === null ? "" : String(el.className)
    }, [x, y])
    if (!under.includes("gtrack-view__canvas")) continue
    await aPage.mouse.move(x, y)
    for (let i = 0; i < aNotches; i += 1) {
      await aPage.mouse.wheel(0, -120)
      await aPage.waitForTimeout(120)
    }
    return fraction
  }
  throw new Error("не нашлось точки канвы, не перекрытой панелями — колесо крутить некуда")
}

const errors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const main = await context.newPage()
  main.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  main.on("console", (aMessage) => {
    if (aMessage.type() === "error" && !aMessage.text().startsWith("Failed to load resource")) {
      errors.push(`console.error: ${aMessage.text()}`)
    }
  })
  await main.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await main.waitForTimeout(1000)
  await preloadFixture(main, fixture)
  await main.waitForTimeout(2500)

  const durationA = await laneDurationSecFromFile(fixture)
  info(`длительность голоса A по файлу: ${durationA}с`)
  const startRaw = await viewRaw(main)
  const startView = parseView(startRaw)
  // На открытии файла окно материализуется полным окном клипа (GTrackView сеет fullWindow, когда
  // shared.view пуст) — «full» здесь не бывает, и это не зум.
  check("на старте окно охватывает весь клип (не зумировано)",
    startRaw === "full" || (startView !== null && startView.start <= 0.001 && startView.end >= durationA - 0.001),
    `data-time-view=${startRaw}`)

  // Открыть «Параметры точки» и нацелиться на вершину голоса A (t=25 — точка №3 из 5).
  await main.locator('button[aria-expanded]:has(i:text-is("adjust"))').first().click()
  await main.waitForTimeout(800)
  const canvasA = laneCanvases(main).first()
  const numberA = await targetPoint(main, canvasA, 25, durationA, 3)
  check("инспектор нацелен на точку №3 голоса A", numberA === "3", `номер ${numberA}`)
  check("чекбокс «Показывать выбранную точку» на форме есть и включён по умолчанию (VF-D9)",
    (await followBox(main).count()) === 1 && (await followBox(main).getAttribute("aria-checked")) === "true",
    `aria-checked=${await followBox(main).getAttribute("aria-checked")}`)

  // --- 4. Уведомление о голосе без видимых кривых: серия undo даёт ОДИН тост (VF-D8) ------------
  // Три правки по голосу B, потом селекция уводится в голос A, полоса B прячется — и серия undo
  // затаскивает селекцию обратно в скрытый голос. Вход один, значит и тост должен быть один.
  const canvasB = laneCanvases(main).nth(1)
  const numberB = await targetPoint(main, canvasB, 12, 60, 2)
  check("цель переехала на точку №2 голоса B", numberB === "2", `номер ${numberB}`)
  const startBase = Number(await baseInput(main).inputValue())
  for (let i = 1; i <= 3; i += 1) {
    await baseInput(main).fill(String(startBase + i))
    await baseInput(main).press("Enter")
    await main.waitForTimeout(400)
  }
  info(`три правки базы голоса B: ${startBase} → ${startBase + 3}`)

  await targetPoint(main, canvasA, 25, durationA, 3) // селекция обратно в голос A
  await main.locator(".lane-view__eye").nth(1).click() // спрятать полосу голоса B
  await main.waitForTimeout(600)
  check("полоса голоса B скрыта — канва осталась одна", (await laneCanvases(main).count()) === 1,
    `канв ${await laneCanvases(main).count()}`)

  const undoBtn = main.locator('.point-inspector-panel__toolbar button:has(i:text-is("undo"))').first()
  for (let i = 0; i < 3; i += 1) {
    await undoBtn.click()
    await main.waitForTimeout(500)
  }
  const toasts = main.locator('.q-notification:has-text("без видимых кривых")')
  const toastCount = await toasts.count()
  check("серия из трёх undo по скрытому голосу дала РОВНО ОДИН тост (VF-D8)", toastCount === 1,
    `тостов ${toastCount}`)

  // --- 1. Точка за окном ДО перехода → вьюпорт доехал ПАНОМ --------------------------------------
  const numberBack = await targetPoint(main, canvasA, 25, durationA, 3)
  check("цель снова точка №3 голоса A", numberBack === "3", `номер ${numberBack}`)

  // Зум колесом по канве — обычный жест пользователя (0.8 за щелчок, якорь под курсором).
  // Геометрия перечитывается: скрытие полосы B раскладку уже подвинуло.
  const wheelAt = await wheelZoomOnCanvas(main, canvasA, 6)
  info(`колесо крутили в точке ${(wheelAt * 100).toFixed(0)}% ширины канвы`)
  await main.waitForTimeout(600)
  const zoomed = await viewNow(main)
  check("зум колесом сузил окно", zoomed !== null && width(zoomed) < durationA - 1,
    `окно ${await viewRaw(main)}`)
  if (zoomed === null) throw new Error("окно не зумировалось — дальше проверять нечего")
  info(`окно после зума: ${zoomed.start.toFixed(3)}..${zoomed.end.toFixed(3)} (${width(zoomed).toFixed(3)}с)`)

  // ПРЕДУСЛОВИЕ, проверенное ДО жеста: точка №1 (t=0) вне окна.
  check("ПРЕДУСЛОВИЕ: точка №1 (t=0) сейчас ВНЕ окна", zoomed.start > 0.001,
    `начало окна ${zoomed.start.toFixed(3)}`)

  const numberAt1 = await goToPoint(main, 1)
  check("переход счётчиком к точке №1 состоялся", numberAt1 === "1", `номер ${numberAt1}`)
  const revealed = await pollUntil(main, async () => await viewNow(main), (aV) => aV !== null && aV.start <= 0.001)
  check("вьюпорт доехал: точка №1 (t=0) попала внутрь окна",
    revealed !== null && revealed.start <= 0.001 && revealed.end >= 0,
    `окно ${await viewRaw(main)}`)
  check("это ПАН, а не зум: ширина окна не изменилась (VF-D4)",
    revealed !== null && Math.abs(width(revealed) - width(zoomed)) < 0.002,
    `было ${width(zoomed).toFixed(3)}, стало ${revealed === null ? "?" : width(revealed).toFixed(3)}`)
  if (revealed === null) throw new Error("окно исчезло после reveal")

  // --- 3. Драг вершины ЧЕРЕЗ соседнюю: вьюпорт не дёргается (VF-D5) ------------------------------
  // Окно сейчас [0..w]; внутри него точки t=0 и t=10. Тащим первую через вторую к правому краю —
  // в дефолтном crossover это переприсваивает selection ПОСРЕДИ жеста.
  const dragGeom = { durationSec: width(revealed) }
  const target = Math.min(width(revealed) - 1.5, 14)
  const beforeDrag = await viewRaw(main)
  const dragHit = await findVertex(main, canvasA, 0 - revealed.start, dragGeom)
  check("вершина t=0 найдена в зумированном окне", dragHit !== null)
  if (dragHit !== null) {
    await dragVertexToTime(main, canvasA, dragHit, target - revealed.start, dragGeom, { steps: 10 })
    await main.waitForTimeout(900)
    const afterDrag = await viewRaw(main)
    check("драг ЧЕРЕЗ соседнюю точку вьюпорт не сдвинул (VF-D5)", afterDrag === beforeDrag,
      `было ${beforeDrag}, стало ${afterDrag}`)
    info(`после драга номер точки ${await modelNumber(main)} (crossover переиндексовал селекцию)`)
  }

  // --- 2. Выключено → окно не меняется; включено обратно → снова двигается ----------------------
  await followBox(main).click()
  await main.waitForTimeout(400)
  check("чекбокс выключен", (await followBox(main).getAttribute("aria-checked")) === "false",
    `aria-checked=${await followBox(main).getAttribute("aria-checked")}`)
  const viewBeforeOff = await viewRaw(main)
  const offView = parseView(viewBeforeOff)
  check("ПРЕДУСЛОВИЕ: точка №5 (t=60) вне окна", offView !== null && offView.end < 60,
    `окно ${viewBeforeOff}`)
  const numberAt5 = await goToPoint(main, 5)
  check("переход к точке №5 при выключенной настройке состоялся", numberAt5 === "5", `номер ${numberAt5}`)
  await main.waitForTimeout(700)
  check("настройка выключена → окно НЕ изменилось", (await viewRaw(main)) === viewBeforeOff,
    `было ${viewBeforeOff}, стало ${await viewRaw(main)}`)

  await followBox(main).click()
  await main.waitForTimeout(400)
  check("чекбокс включён обратно", (await followBox(main).getAttribute("aria-checked")) === "true",
    `aria-checked=${await followBox(main).getAttribute("aria-checked")}`)
  const numberAt4 = await goToPoint(main, 4)
  check("переход к точке №4 состоялся", numberAt4 === "4", `номер ${numberAt4}`)
  const backOn = await pollUntil(main, async () => await viewRaw(main), (aV) => aV !== viewBeforeOff)
  check("включённая настройка снова двигает окно — значит окно держала именно она",
    backOn !== viewBeforeOff, `окно ${backOn}`)

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-viewport-follow-point: OK" : `scenario-viewport-follow-point: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
