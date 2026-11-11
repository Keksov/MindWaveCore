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
//   5. ДВА ПОКАЗА одного флага (VF-D10): чекбокс на форме точки и чекбокс в «Свойствах проекта» →
//      «Редактор» (lane-panel LNP1.2, LNP-D5; до него — низ «Списка треков») ходят вместе в обе
//      стороны — состояние одно, зеркал два;
//   6. ОТСОЕДИНЁННОЕ окно (PW-D11): переход счётчиком ИЗ РЕБЁНКА двигает вьюпорт в ГЛАВНОМ окне, и
//      чекбокс ребёнка ходит вместе с чекбоксом «Свойств проекта» в главном.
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
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)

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
/** Время выбранной точки ПО МОДЕЛИ (поле формы). Числа из фикстуры сюда подставлять нельзя: драг
 *  выше двигает точки, и «точка №5 = 60с» перестаёт быть правдой на середине сценария. */
const pointSec = async (aPage: Page): Promise<number> =>
  Number(await aPage.locator('span[data-step-field="timeSec"] input').first().inputValue())
const outside = (aView: View | null, aSec: number): boolean =>
  aView !== null && (aSec < aView.start - 0.001 || aSec > aView.end + 0.001)
const inside = (aView: View | null, aSec: number): boolean =>
  aView !== null && aSec >= aView.start - 0.001 && aSec <= aView.end + 0.001
const followBox = (aPage: Page): Locator => aPage.locator(".point-inspector-panel [data-follow-viewport]").first()
// LNP1.2 (LNP-D5): второй показ флага живёт в «Свойствах проекта» → «Редактор».
const propsFollowBox = (aPage: Page): Locator => aPage.locator("[data-schedule-props-editor] [data-follow-viewport]").first()
const checked = async (aBox: Locator): Promise<string> => (await aBox.getAttribute("aria-checked")) ?? ""
/**
 * Переключить чекбокс с КЛАВИАТУРЫ: панели «Параметры точки» и «Свойства проекта» перекрывают друг
 * друга (плавающее окно инспектора ложится поверх соседней панели), и обычный клик мышью в такой
 * чекбокс перехватывает верхняя панель. Space по сфокусированному role="checkbox" — тот же
 * пользовательский жест, только без спора за пиксель.
 */
const toggleBox = async (aPage: Page, aBox: Locator): Promise<void> => {
  await aBox.focus()
  await aPage.keyboard.press(" ")
  await aPage.waitForTimeout(400)
}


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
  const numberAt5 = await goToPoint(main, 5)
  check("переход к точке №5 при выключенной настройке состоялся", numberAt5 === "5", `номер ${numberAt5}`)
  await main.waitForTimeout(700)
  // ПРЕДУСЛОВИЕ сверяется с окном, снятым ДО перехода: время точки переход не меняет, поэтому
  // читать его можно и после. Числа фикстуры не годятся — драг выше сдвинул точки голоса A.
  const sec5 = await pointSec(main)
  check("ПРЕДУСЛОВИЕ: время точки №5 лежит ВНЕ окна, снятого до перехода",
    outside(offView, sec5), `точка ${sec5.toFixed(3)}с, окно ${viewBeforeOff}`)
  check("настройка выключена → окно НЕ изменилось", (await viewRaw(main)) === viewBeforeOff,
    `было ${viewBeforeOff}, стало ${await viewRaw(main)}`)

  await followBox(main).click()
  await main.waitForTimeout(400)
  check("чекбокс включён обратно", (await followBox(main).getAttribute("aria-checked")) === "true",
    `aria-checked=${await followBox(main).getAttribute("aria-checked")}`)
  const numberAt4 = await goToPoint(main, 4)
  check("переход к точке №4 состоялся", numberAt4 === "4", `номер ${numberAt4}`)
  const backOn = await pollUntil(main, async () => await viewRaw(main), (aV) => aV !== viewBeforeOff)
  const sec4 = await pointSec(main)
  check("включённая настройка снова двигает окно — значит окно держала именно она",
    backOn !== viewBeforeOff && inside(parseView(backOn), sec4),
    `точка ${sec4.toFixed(3)}с, окно ${backOn}`)

  // --- 5. Два показа одного флага ходят вместе (VF-D10) -----------------------------------------
  await main.locator('button[aria-label="Свойства проекта"]').first().click()
  await main.waitForTimeout(900)
  check("панель «Свойства проекта» открыта и её чекбокс показывает то же значение",
    (await propsFollowBox(main).count()) === 1 && (await checked(propsFollowBox(main))) === (await checked(followBox(main))),
    `свойства ${await checked(propsFollowBox(main))} vs форма ${await checked(followBox(main))}`)

  await toggleBox(main, propsFollowBox(main)) // выключаем ИЗ «СВОЙСТВ ПРОЕКТА»
  check("переключение в «Свойствах проекта» видно на форме точки",
    (await checked(followBox(main))) === "false" && (await checked(propsFollowBox(main))) === "false",
    `форма ${await checked(followBox(main))}, свойства ${await checked(propsFollowBox(main))}`)
  await toggleBox(main, followBox(main)) // включаем обратно С ФОРМЫ
  check("переключение на форме видно в «Свойствах проекта» (обратное направление)",
    (await checked(propsFollowBox(main))) === "true" && (await checked(followBox(main))) === "true",
    `свойства ${await checked(propsFollowBox(main))}, форма ${await checked(followBox(main))}`)

  // --- 6. Отсоединённое окно: переход из ребёнка двигает вьюпорт в главном (PW-D11) --------------
  const panel = main.locator(".panel-window:has(.point-inspector-panel)")
  await panel.locator(".panel-window__dock-menu-btn").click()
  await main.locator(".q-menu .panel-minimap").waitFor({ timeout: 5_000 })
  const [child] = await Promise.all([
    context.waitForEvent("page"),
    main.locator('.q-menu .q-item:has-text("Отдельное окно")').click(),
  ])
  child.on("pageerror", (aError) => errors.push(`[ребёнок] pageerror: ${String(aError)}`))
  await child.waitForLoadState()
  await numberInput(child).waitFor({ timeout: 20_000 })
  check("инспектор уехал в отдельное окно",
    (await main.locator(".point-inspector-panel").count()) === 0 && (await modelNumber(child)) !== "",
    `в ребёнке номер ${await modelNumber(child)}`)

  // Сброс состояния перед проверкой: цель — точка №1 (t=0), окно уводится от неё зумом.
  await goToPoint(child, 1)
  await main.waitForTimeout(500)
  const beforeChild = await viewNow(main)
  const childAt5 = await goToPoint(child, 5)
  check("переход счётчиком ИЗ РЕБЁНКА состоялся", childAt5 === "5", `номер ${childAt5}`)
  const childSec5 = await pointSec(child)
  check("ПРЕДУСЛОВИЕ: время точки №5 вне окна главного, снятого ДО перехода",
    outside(beforeChild, childSec5), `точка ${childSec5.toFixed(3)}с, окно ${beforeChild === null ? "?" : `${beforeChild.start.toFixed(3)}:${beforeChild.end.toFixed(3)}`}`)
  const afterChild = await pollUntil(main, async () => await viewNow(main), (aV) => inside(aV, childSec5))
  check("вьюпорт ГЛАВНОГО окна доехал по действию из отсоединённого окна",
    inside(afterChild, childSec5), `точка ${childSec5.toFixed(3)}с, окно ${await viewRaw(main)}`)
  check("и это по-прежнему пан: ширина окна не изменилась",
    afterChild !== null && beforeChild !== null && Math.abs(width(afterChild) - width(beforeChild)) < 0.002,
    `было ${beforeChild === null ? "?" : width(beforeChild).toFixed(3)}, стало ${afterChild === null ? "?" : width(afterChild).toFixed(3)}`)

  // Чекбокс ребёнка — зеркало из снапшота: переключение в нём должно дойти до «Свойств проекта»
  // главного окна (действие идёт через мост и применяется к синглтону здесь).
  await toggleBox(child, followBox(child))
  const listAfterChild = await pollUntil(main, async () => await checked(propsFollowBox(main)), (aV) => aV === "false")
  check("переключение чекбокса в ОТСОЕДИНЁННОМ окне видно в «Свойствах проекта» главного",
    listAfterChild === "false", `в свойствах ${listAfterChild}`)
  await toggleBox(main, propsFollowBox(main)) // и обратно: главное окно → ребёнок
  const childBack = await pollUntil(child, async () => await checked(followBox(child)), (aV) => aV === "true")
  check("переключение в главном окне видно в ОТСОЕДИНЁННОМ (зеркало пришло по мосту)",
    childBack === "true", `в ребёнке ${childBack}`)

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-viewport-follow-point: OK" : `scenario-viewport-follow-point: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
