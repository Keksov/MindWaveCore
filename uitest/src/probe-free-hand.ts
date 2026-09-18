// NP6.3 (new-project) — ЖИВОЙ ЗАМОК РЕЖИМА FREE HAND: что делает ОДИНОЧНЫЙ КЛИК по графику.
//
// Дословно из плана (new-project-plan.md:444-446): «uitest-проба Free Hand (`probe-free-hand.ts` на
// `canvas-drag.ts`): клик внутри → шаг `point-insert` со значением у курсора (ДОПУСК ПО ПИКСЕЛЯМ, не
// равенство); клик правее последней → голос удлинился; вне режима тот же клик → seek (регрессия
// `probe-seek-any-graph.ts`)».
//
// ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ, ЧЕГО НЕ ВИДЯТ СОРОК ЮНИТОВ NP6.2. Юниты (`np62-free-hand.test.ts`) запирают
// ПРАВИЛО — `curvePointAt`/`pickFreeHandTarget`/`planFreeHandPoint` и оп `addFreeHandPoint`. Они не
// могут сказать, что:
//   * кнопка-тоггл ВООБЩЕ ЕСТЬ в тулбаре, включает режим и что режим доезжает пропом до КАЖДОЙ
//     канвы дорожки (проп → `onClick` → эмит → обработчик хоста — ни одно звено юнит не проходит);
//   * значение новой точки — ЗНАЧЕНИЕ У КУРСОРА, а не значение кривой: это утверждение о переводе
//     пикселя в величину (`cursorToTimeValue` → `valuePatchForMode` → ось), и проверяемо оно только
//     ОБРАТНЫМ ходом — точка обязана нарисоваться там, куда ткнули;
//   * `seek` в режиме вправду подавлен (обработчик один и тот же, и ветка режима стоит ПЕРЕД ним);
//   * панель «Параметры точки» не открывается ДАЖЕ когда клик попал в существующую вершину — а это
//     ровно тот клик, который вне режима её открывает;
//   * шаг попал В ЖУРНАЛ видом `point-insert` (журнал живёт на сервере, клиент держит зеркало);
//   * Escape вправду выходит из режима (запись стоит первой в цепочке — но цепочка живая);
//   * правка доехала до ФАЙЛА (write-through) — независимый от клиента оракул.
//
// ЧЕГО ЭТА ПРОБА НЕ ПРОВЕРЯЕТ (названо нарочно):
//   * ХОТКЕЙ `A` — режим включается кнопкой тулбара (владелец п.4: «нужна соответствующая кнопка»);
//     клавиша заперта юнитами таблицы хоткеев, а Escape здесь живой, потому что он и есть выход.
//   * ОТКАЗЫ правила (`левее первой`, `в этом месте точка уже есть`) и их строку в статус-баре —
//     это `planFreeHandPoint` и его юниты; здесь предмет — три жеста из плана шага.
//   * ВЫБОР ЦЕЛИ среди нескольких голосов одной дорожки: в раскладке по умолчанию (GT-D13) у каждого
//     тонального голоса СВОЯ дорожка, и подстраивать раскладку значило бы менять предмет.
//   * ЗВУК и умолчания Настроек для ПУСТОГО голоса (NP-D16).
//
// ПОЧЕМУ СВОЯ ФИКСТУРА, А НЕ `points.gnaural`. Формат .gnaural ЦИКЛИЧЕН: последняя точка голоса —
// это конец последнего сегмента (`segmentsToPoints` при `cyclic=true` дописывает её), то есть она
// стоит РОВНО НА ДЛИТЕЛЬНОСТИ голоса. В `points.gnaural` оба голоса длятся все 60 с, а длительность
// расписания — максимум по голосам, поэтому последние точки обоих голосов сидят на правом краю окна
// и «кликнуть ПРАВЕЕ последней» там невозможно физически. Нужен голос КОРОЧЕ расписания — здесь
// второй голос длится 24 с при окне 0..60 с, и справа от него 36 секунд пустого графика. Фикстура
// кладётся в песочницу (внутрь забора MW_WRITE_FENCE), а не в `uitest/fixtures`: новый файл там
// сдвинул бы `fixturePaths[0]` у всех соседних сценариев.
//
// ПОЧЕМУ У ПРАВОЙ ВЕТКИ ПРОВЕРЯЕТСЯ ВРЕМЯ, А НЕ ЗНАЧЕНИЕ. Тот же цикличный хвост: на коммите
// `mirrorCyclicTail` переписывает значения ПОСЛЕДНЕЙ точки значениями первой — в файле их просто
// негде хранить. Значение добавленной в конец точки поэтому теряется ПО УСТРОЙСТВУ ФОРМАТА, и
// требовать его здесь значило бы запереть несуществующее обещание. Предмет правой ветки — что голос
// УДЛИНИЛСЯ и что удлинился он ровно до времени под курсором.
//
// КАК МЕРЯЕТСЯ «ЗНАЧЕНИЕ У КУРСОРА» — ДОПУСК В ПИКСЕЛЯХ, И ПОЧЕМУ ИМЕННО ОБРАТНЫМ ХОДОМ. Перевода
// «y → величина» у харнесса нет и заводить его нельзя: ось базовой частоты логарифмическая и
// автоподбирается по данным, так что своя формула была бы второй, расходящейся реализацией — ровно
// та ошибка, на которой уже дважды получались уверенные неверные диагнозы (память
// call-the-real-function-in-probes). Поэтому вопрос задаётся В ПИКСЕЛЯХ и отвечает на него САМО
// приложение: где нарисована вершина, говорит его хит-тест (над вершиной канва получает класс
// `gtrack-view__canvas--point`, радиус 8 px). Колонка клика сканируется мышью сверху вниз с шагом
// 1 px, отрезок попаданий симметричен относительно центра вершины, и его середина — измеренный
// центр. Погрешность такой середины ≤ 0,5 px (дискретность шага), допуск взят 2 px.
//
// ДОПУСК ОБЯЗАН РАЗЛИЧАТЬ, И ЭТО ИЗМЕРЯЕТСЯ, А НЕ ДЕКЛАРИРУЕТСЯ. Главный способ такой пробы
// «сойтись самой собой» — потребовать того, что верно и без режима. Поэтому клик ставится ЗАВЕДОМО
// ДАЛЕКО от кривой, и расстояние до неё печатается: обе вершины сегмента измеряются тем же
// хит-тестом, а перевод «величина → y» монотонен, поэтому кривая внутри сегмента целиком лежит
// между их ординатами — значит расстояние от курсора до кривой НЕ МЕНЬШЕ, чем до ближней из них.
// Проба падает, если этот запас не превышает допуск многократно: слабый замок хуже отсутствующего.
//
// ЖЕСТ АДРЕСУЕТ ВЬЮПОРТ. Без `scrollIntoViewIfNeeded` клик не случается вовсе, а проба рапортует
// «ничего не изменилось» (память probe-drag-needs-scroll). Геометрия канвы перечитывается ПЕРЕД
// КАЖДОЙ фазой: панель точки, если она всё же откроется на сломанной сборке, займёт место в доке и
// сдвинет графики.
//
// Запуск: node src/probe-free-hand.ts [--headed]   (нужен свежий `bun run build` в MindWaveCore/ui)
import { readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { parseTime } from "../../../GnauralCore/ui/composables/time-format.ts"
import { preloadFixture } from "./app-driver.ts"
import { laneCanvases, laneDurationSecFromFile, xToTime } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3395)

/** Подъём страницы + сетевой круг + разбор расписания движком. */
const OPEN_WAIT_MS = 60_000
/** Правка расписания: write-through идёт дебаунсом, журнал — своей очередью. */
const OPERATION_WAIT_MS = 30_000
/**
 * Допуск попадания новой точки — В ПИКСЕЛЯХ (план шага дословно: «допуск по пикселям, не
 * равенство»). Измеренный центр вершины знает шаг сканирования, то есть ±0,5 px; 2 px — четырёхкратный
 * запас к этой дискретности и ничего больше. Ослаблять его нельзя: различать он обязан промах в
 * ДЕСЯТКИ пикселей (значение кривой вместо значения курсора), и фактический запас проба печатает.
 */
const TOLERANCE_PX = 2
/** Во сколько раз расстояние «курсор ↔ кривая» обязано превышать допуск, чтобы замок что-то значил. */
const DISCRIMINATION_FACTOR = 8
/** Шаг сканирования колонки мышью: 1 px — дискретность измерения центра вершины. */
const SCAN_STEP_PX = 1
/** Радиус хит-теста вершины в приложении (HIT_RADIUS_PX в GTrackView.vue) — им ограничен отрезок. */
const HIT_RADIUS_PX = 8

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

// ---------------------------------------------------------------------------------------------
// Фикстура: длинный голос (60 с) задаёт ось времени, короткий (24 с) оставляет справа пустое место.
// Форма — та же, что у `uitest/fixtures/points.gnaural`: литеральные точки, без preparse-генератора,
// поэтому правки честно персистятся в файл и его можно читать как оракул.
// ---------------------------------------------------------------------------------------------
const FIXTURE_NAME = "np63-free-hand.gnaural"
const FIXTURE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>uitest free hand</title>
  <author>uitest harness</author>
  <schedule_description>NP6.3: длинный голос задаёт ось времени, короткий оставляет место справа.</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>free hand long</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="10" basefreq="140" beatfreq="4" volume_left="0.5" volume_right="0.5"/>
      <entry duration="15" basefreq="160" beatfreq="6" volume_left="0.6" volume_right="0.6"/>
      <entry duration="20" basefreq="200" beatfreq="8" volume_left="0.5" volume_right="0.5"/>
      <entry duration="15" basefreq="180" beatfreq="5" volume_left="0.4" volume_right="0.4"/>
    </entries>
  </voice>
  <voice>
    <id>1</id>
    <type>0</type>
    <description>free hand short</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="12" basefreq="90" beatfreq="3" volume_left="0.5" volume_right="0.5"/>
      <entry duration="12" basefreq="110" beatfreq="7" volume_left="0.55" volume_right="0.55"/>
    </entries>
  </voice>
</gnaural>
`

/**
 * Длительности голосов ПО ФАЙЛУ — сумма длительностей записей каждого `<voice>`. Независимый от
 * клиента оракул: формат хранит длительности, поэтому сумма по голосу И ЕСТЬ время его последней
 * точки (цикличный хвост — конец последнего сегмента). Им меряется «голос удлинился».
 */
async function voiceLengthsFromFile(aPath: string): Promise<number[]> {
  const xml = await readFile(aPath, "utf8").catch(() => "")
  return xml.split("<voice>").slice(1).map((aChunk) => {
    const voice = aChunk.slice(0, aChunk.indexOf("</voice>"))
    return [...voice.matchAll(/<entry\b[^>]*\bduration="(-?[\d.]+)"/gu)]
      .reduce((aSum, aMatch) => aSum + Math.max(0, Number(aMatch[1])), 0)
  })
}

/** Число записей каждого голоса в файле — «точек стало больше» видно и так. */
async function voiceEntryCounts(aPath: string): Promise<number[]> {
  const xml = await readFile(aPath, "utf8").catch(() => "")
  return xml.split("<voice>").slice(1)
    .map((aChunk) => (aChunk.slice(0, aChunk.indexOf("</voice>")).match(/<entry\b/gu) ?? []).length)
}

async function waitVoiceLength(aPath: string, aIndex: number, aExpected: number, aTolSec: number): Promise<number> {
  const deadline = Date.now() + OPERATION_WAIT_MS
  let value = (await voiceLengthsFromFile(aPath))[aIndex] ?? -1
  while (Date.now() < deadline && Math.abs(value - aExpected) > aTolSec) {
    await sleep(250)
    value = (await voiceLengthsFromFile(aPath))[aIndex] ?? -1
  }
  return value
}

/** Дождаться, пока write-through допишет файл: у голоса стало ожидаемое число записей. Ждать надо
 *  УСЛОВИЕ, а не срок, — иначе оракул читается до записи и проба краснеет на своей же гонке. */
async function waitVoiceEntryCount(aPath: string, aIndex: number, aExpected: number): Promise<number> {
  const deadline = Date.now() + OPERATION_WAIT_MS
  let value = (await voiceEntryCounts(aPath))[aIndex] ?? -1
  while (Date.now() < deadline && value !== aExpected) {
    await sleep(250)
    value = (await voiceEntryCounts(aPath))[aIndex] ?? -1
  }
  return value
}

// --- позиция проигрывателя -------------------------------------------------------------------
// Читается из поля «Позиция» статус-бара — того самого, что видит владелец; строка разбирается
// НАСТОЯЩЕЙ parseTime из ui (своя копия разбора была бы второй реализацией). Тот же приём, что в
// probe-seek-any-graph.
const positionInput = (aPage: Page): Locator => aPage.locator(".track-status-bar__input input").first()
const readPositionSec = async (aPage: Page): Promise<number> => {
  const text = (await positionInput(aPage).inputValue()).trim()
  return parseTime(text, text.includes(":") ? "hms" : "sec")
}

// --- журнал ------------------------------------------------------------------------------------
// «Журнал операций» — тоггл, состояние читается из `aria-expanded` самой кнопки (приём NP3.3).
// Панель ОТКРЫВАЕТСЯ ТОЛЬКО НА ВРЕМЯ ЧТЕНИЯ: она плавающая и перекрыла бы графики, по которым вся
// проба и кликает. Вид шага опознаётся ИКОНКОЙ (подписи зависят от языка): `point-insert` →
// `add_circle_outline` (undo-journal-kind-label.ts).
const POINT_INSERT_ICON = "add_circle_outline"

async function setUndoJournal(aPage: Page, aOpen: boolean): Promise<void> {
  const button = aPage.locator('button[aria-expanded]:has(i:text-is("history"))').first()
  await button.waitFor({ timeout: 20_000 })
  if (((await button.getAttribute("aria-expanded")) === "true") !== aOpen) {
    await button.click({ timeout: 20_000 })
  }
  await sleep(aOpen ? 800 : 250)
}

/** Открыть журнал, ДОЖДАТЬСЯ ожидаемого числа строк вида (журнал живёт на сервере, клиент держит
 *  зеркало — ждать надо условие, а не срок), закрыть и вернуть увиденное. */
async function journalInsertRows(aPage: Page, aExpected: number): Promise<number> {
  await setUndoJournal(aPage, true)
  const rows = aPage.locator(`.undo-journal-panel__list .q-item:has(i:text-is("${POINT_INSERT_ICON}"))`)
  const deadline = Date.now() + OPERATION_WAIT_MS
  let count = await rows.count()
  while (Date.now() < deadline && count !== aExpected) {
    await sleep(250)
    count = await rows.count()
  }
  await setUndoJournal(aPage, false)
  return count
}

// --- хит-тест приложения как измерительный прибор ----------------------------------------------

/** Стоит ли курсор НА вершине — по классу, который канва выставляет сама (`pointAtPixel`). */
const overVertex = async (aCanvas: Locator): Promise<boolean> => {
  const cls = await aCanvas.getAttribute("class").catch(() => null)
  return cls !== null && cls.includes("gtrack-view__canvas--point")
}

/** Подвести курсор к пикселю канвы и спросить приложение, вершина ли там. */
async function hoverIsVertex(aPage: Page, aCanvas: Locator, aX: number, aY: number): Promise<boolean> {
  const box = await aCanvas.boundingBox()
  if (box === null) throw new Error("канва без геометрии")
  await aPage.mouse.move(box.x + aX, box.y + aY)
  await sleep(60)
  return await overVertex(aCanvas)
}

/**
 * ИЗМЕРЕННЫЙ центр вершины в колонке `aX`: колонка сканируется мышью сверху вниз, попадания
 * подтверждает сам хит-тест приложения, отрезок попаданий симметричен относительно центра вершины
 * (круг радиуса 8 px), поэтому его середина — и есть центр. `null` — в колонке вершин нет.
 *
 * Своей арифметики оси здесь нет вовсе: измеряется ровно то, что нарисовано.
 */
async function vertexCentreY(aPage: Page, aCanvas: Locator, aX: number): Promise<number | null> {
  const box = await aCanvas.boundingBox()
  if (box === null) throw new Error("канва без геометрии")
  // Сбрасываем наведение: после предыдущего жеста курсор мог остаться на вершине.
  await aPage.mouse.move(box.x + 2, box.y + 2)
  let lo = -1
  let hi = -1
  for (let y = 1; y < box.height - 1; y += SCAN_STEP_PX) {
    await aPage.mouse.move(box.x + aX, box.y + y)
    if (!(await overVertex(aCanvas))) {
      // Отрезок попаданий один и непрерывный; всё, что после него, — уже другая вершина.
      if (lo >= 0) break
      continue
    }
    if (lo < 0) lo = y
    hi = y
  }
  return lo < 0 ? null : (lo + hi) / 2
}

/** Панель «Параметры точки» (PI2.3 — это @panel, а не q-dialog). */
const pointPanels = async (aPage: Page): Promise<number> => await aPage.locator(".point-inspector-panel").count()

/** Канва первого (единственного) графика дорожки по её порядковому номеру в стопке. */
const laneCanvas = (aPage: Page, aIndex: number): Locator =>
  aPage.locator("[data-gtrack-lane]").nth(aIndex).locator("canvas.gtrack-view__canvas").first()

/** Прокрутить канву в вид и вернуть её СВЕЖУЮ геометрию плюс перевод «время ↔ пиксель». */
async function lanePlot(aPage: Page, aCanvas: Locator, aDurationSec: number): Promise<{
  readonly width: number
  readonly height: number
  readonly xOf: (aSec: number) => number
  readonly tOf: (aX: number) => number
}> {
  await aCanvas.scrollIntoViewIfNeeded()
  await sleep(150)
  const box = await aCanvas.boundingBox()
  if (box === null) throw new Error("канва без геометрии")
  const width = Math.floor(box.width)
  // Поля осей — те же, что у harness-перевода xToTime (AXIS_MARGIN в GTrackView.vue: 46 и 8).
  // Прямой ход берётся обращением ОБРАТНОГО, чтобы второй формулы в пробе не появилось.
  const plotW = Math.max(1, width - 46 - 8)
  return {
    width,
    height: box.height,
    xOf: (aSec: number) => Math.round(46 + (aSec / aDurationSec) * plotW),
    tOf: (aX: number) => xToTime(aX, aDurationSec, width),
  }
}

// ---------------------------------------------------------------------------------------------

const sandboxDir = join(tmpdir(), "mindwave-uitest", `np63-free-hand-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const errors: string[] = []

try {
  const fixture = join(sandbox.filesDir, FIXTURE_NAME)
  await writeFile(fixture, FIXTURE_XML, "utf8")

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Журнал — плавающим в ИЗВЕСТНОМ месте (нижняя правая четверть): доковые ячейки зависят от
  // раскладки владельца, а панель обязана не перекрывать графики, по которым идут все жесты.
  await context.addInitScript(() => {
    localStorage.setItem("mindwave-panel-undo-journal-mode", "floating")
    localStorage.setItem("mindwave-panel-undo-journal-float", JSON.stringify({ x: 1180, y: 560, w: 470, h: 400 }))
  })
  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)
  await page.locator(".track-status-bar").waitFor({ timeout: OPEN_WAIT_MS })
  await laneCanvases(page).first().waitFor({ timeout: OPEN_WAIT_MS })
  await sleep(1500)

  // ── ФАЗА 0. ПРЕДУСЛОВИЯ ──────────────────────────────────────────────────────────────────────
  say("── предусловия")
  info(`фикстура: ${fixture}`)
  // Масштаб оси времени — длительность расписания, а она равна максимуму по голосам, то есть
  // длительности ПЕРВОГО (длинного) голоса. Его и читает харнессная laneDurationSecFromFile.
  const durationSec = await laneDurationSecFromFile(fixture)
  const modelDuration = await page.evaluate(() => {
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } } | null
    const audio = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio") as
      | { gnauralSchedule: { totalTimeSec?: number } | null } | undefined
    return audio?.gnauralSchedule?.totalTimeSec ?? null
  })
  check("предусловие: ось времени — вся длительность расписания",
    modelDuration === durationSec, `по файлу ${durationSec} с, у расписания ${String(modelDuration)} с`)

  const lanes = await page.locator("[data-gtrack-lane]").count()
  check("предусловие: два голоса — две дорожки (по одной кривой на каждой)", lanes === 2, `дорожек ${lanes}`)
  const lengths0 = await voiceLengthsFromFile(fixture)
  const counts0 = await voiceEntryCounts(fixture)
  check("предусловие: второй голос КОРОЧЕ расписания — справа от него есть пустое место",
    (lengths0[1] ?? 0) > 0 && (lengths0[1] ?? 0) < durationSec,
    `длины голосов по файлу: ${JSON.stringify(lengths0)}, записей: ${JSON.stringify(counts0)}`)
  const insertRows0 = await journalInsertRows(page, 0)
  check("предусловие: шагов point-insert в журнале ещё нет", insertRows0 === 0, `строк ${insertRows0}`)
  check("предусловие: панель «Параметры точки» закрыта", (await pointPanels(page)) === 0)

  const freeHandBtn = page.locator('button[aria-label="Free Hand"]').first()

  // ── ФАЗА 1. КОНТРОЛЬ: ВНЕ РЕЖИМА ТОТ ЖЕ КЛИК ПЕРЕМАТЫВАЕТ ────────────────────────────────────
  //
  // Стоит ПЕРВОЙ нарочно. Во-первых, это половина предмета шага (регрессия seek). Во-вторых, без
  // неё «в режиме позиция не поехала» ничего не значило бы: проверка после действия пуста, если
  // ожидаемое состояние было истинным и до него (память assertions-that-pass-by-themselves) — а
  // здесь она заодно доказывает, что клик ВООБЩЕ доходит до канвы.
  say("")
  say("── 1. вне режима: одиночный клик по пустому месту графика перематывает")
  {
    const canvas = laneCanvas(page, 0)
    const plot = await lanePlot(page, canvas, durationSec)
    const x = plot.xOf(20)
    const y = Math.round(plot.height * 0.7)
    check("контроль: цель клика — пустое место, не вершина", !(await hoverIsVertex(page, canvas, x, y)))
    await canvas.click({ position: { x, y } })
    await sleep(600)
    const got = await readPositionSec(page)
    const want = plot.tOf(x)
    check("вне режима: клик перематывает в точку клика",
      Math.abs(got - want) <= plot.tOf(46 + TOLERANCE_PX) - plot.tOf(46),
      `позиция ${got.toFixed(3)} с, ждали ${want.toFixed(3)} с`)
    check("вне режима: панель точки не открылась", (await pointPanels(page)) === 0)
    const lengths = await voiceLengthsFromFile(fixture)
    check("вне режима: клик по пустому месту НЕ добавляет точку",
      JSON.stringify(lengths) === JSON.stringify(lengths0), `длины ${JSON.stringify(lengths)}`)
  }

  // ── ФАЗА 2. РЕЖИМ ВКЛЮЧАЕТСЯ КНОПКОЙ ТУЛБАРА ─────────────────────────────────────────────────
  say("")
  say("── 2. режим Free Hand включается кнопкой тулбара")
  const btnCount = await freeHandBtn.count()
  check("кнопка-тоггл «Free Hand» есть в тулбаре", btnCount === 1, `кнопок ${btnCount}`)
  if (btnCount === 1) {
    await freeHandBtn.click({ timeout: 20_000 })
    await sleep(400)
  }
  const expandedOn = btnCount === 1 ? await freeHandBtn.getAttribute("aria-expanded") : "(кнопки нет)"
  const hintText = await page.locator(".track-status-bar__hint").first().innerText().catch(() => "")
  check("режим включён: кнопка нажата и статус-строка объясняет, что клик больше не перематывает",
    expandedOn === "true" && hintText.includes("Escape"),
    `aria-expanded=${String(expandedOn)}, статус-строка ${JSON.stringify(hintText)}`)

  // ── ФАЗА 3. КЛИК ВНУТРИ СЕГМЕНТА: ТОЧКА СО ЗНАЧЕНИЕМ У КУРСОРА ────────────────────────────────
  say("")
  say("── 3. в режиме: клик ВНУТРИ сегмента добавляет точку со значением у курсора")
  {
    const canvas = laneCanvas(page, 0)
    const plot = await lanePlot(page, canvas, durationSec)
    // Сегмент 25..45 с — самый широкий у длинного голоса; цель — его середина, подальше от вершин.
    const x = plot.xOf(32)
    const y = Math.round(plot.height * 0.7)
    check("цель клика — пустое место сегмента, не вершина", !(await hoverIsVertex(page, canvas, x, y)))

    // Запас различимости: кривая внутри сегмента лежит МЕЖДУ ординатами его концов (перевод
    // «величина → y» монотонен), поэтому расстояние до неё не меньше, чем до ближней из вершин.
    const yLeft = await vertexCentreY(page, canvas, plot.xOf(25))
    const yRight = await vertexCentreY(page, canvas, plot.xOf(45))
    const margin = yLeft === null || yRight === null ? -1 : y - Math.max(yLeft, yRight)
    check("замок различает: курсор поставлен заведомо далеко от кривой",
      margin >= TOLERANCE_PX * DISCRIMINATION_FACTOR,
      `вершины сегмента на y=${String(yLeft)} и y=${String(yRight)}, курсор y=${y} → запас ${margin.toFixed(1)} px `
      + `при допуске ${TOLERANCE_PX} px`)

    const posBefore = await readPositionSec(page)
    await canvas.click({ position: { x, y } })
    await sleep(900)

    const posAfter = await readPositionSec(page)
    check("в режиме: seek подавлен — позиция не поехала за кликом",
      Math.abs(posAfter - posBefore) <= 0.001, `${posBefore.toFixed(3)} с -> ${posAfter.toFixed(3)} с`)
    check("в режиме: панель «Параметры точки» не открылась", (await pointPanels(page)) === 0)

    const countAfter = await waitVoiceEntryCount(fixture, 0, (counts0[0] ?? 0) + 1)
    const lengthAfter = (await voiceLengthsFromFile(fixture))[0] ?? -1
    check("в файле у голоса стало на одну запись больше, длительность голоса не изменилась",
      countAfter === (counts0[0] ?? 0) + 1 && Math.abs(lengthAfter - (lengths0[0] ?? 0)) <= 0.001,
      `записей ${counts0[0]} -> ${countAfter}, длина ${lengths0[0]} -> ${lengthAfter}`)

    // ВРЕМЯ новой точки — по файлу: сумма длительностей записей ДО неё. Она вставлена в сегмент
    // 25..45, поэтому её время = 10 + 15 + длительность третьей записи.
    const xml = await readFile(fixture, "utf8")
    const voice0 = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
    const durs = [...voice0.matchAll(/<entry\b[^>]*\bduration="(-?[\d.]+)"/gu)].map((aM) => Number(aM[1]))
    const newTime = (durs[0] ?? 0) + (durs[1] ?? 0) + (durs[2] ?? 0)
    const wantTime = plot.tOf(x)
    const secPerPx = plot.tOf(46 + 1) - plot.tOf(46)
    check("время новой точки — время под курсором (допуск в пикселях)",
      Math.abs(newTime - wantTime) <= TOLERANCE_PX * secPerPx,
      `по файлу ${newTime.toFixed(3)} с, под курсором ${wantTime.toFixed(3)} с, `
      + `допуск ${(TOLERANCE_PX * secPerPx).toFixed(3)} с; длительности записей ${JSON.stringify(durs)}`)

    // ЗНАЧЕНИЕ — обратным ходом: где приложение нарисовало новую точку.
    const centre = await vertexCentreY(page, canvas, x)
    check("в колонке клика появилась вершина", centre !== null, centre === null ? "хит-тест молчит" : `центр y=${centre}`)
    if (centre !== null) {
      check("значение новой точки — значение у курсора (допуск в пикселях)",
        Math.abs(centre - y) <= TOLERANCE_PX,
        `кликали y=${y}, приложение нарисовало точку на y=${centre} → ${Math.abs(centre - y).toFixed(1)} px `
        + `при допуске ${TOLERANCE_PX} px (кривая была на ${margin.toFixed(1)} px выше)`)
    }
    const onVertex = await hoverIsVertex(page, canvas, x, y)
    check("хит-тест приложения находит вершину РОВНО в пикселе клика", onVertex,
      `радиус хит-теста ${HIT_RADIUS_PX} px`)

    const rows = await journalInsertRows(page, 1)
    check("в журнале появился ровно один шаг point-insert", rows === 1, `строк ${rows}`)
  }

  // ── ФАЗА 4. КЛИК ПРАВЕЕ ПОСЛЕДНЕЙ ТОЧКИ: ГОЛОС УДЛИНИЛСЯ ─────────────────────────────────────
  //
  // Значение здесь НЕ проверяется и проверено быть не может: `mirrorCyclicTail` переписывает
  // значения последней точки значениями первой — в цикличном формате их негде хранить. Предмет —
  // время и удлинение (см. шапку).
  say("")
  say("── 4. в режиме: клик ПРАВЕЕ последней точки удлиняет голос")
  {
    const canvas = laneCanvas(page, 1)
    const plot = await lanePlot(page, canvas, durationSec)
    const shortLenBefore = (await voiceLengthsFromFile(fixture))[1] ?? -1
    const x = plot.xOf(48)
    const y = Math.round(plot.height * 0.5)
    check("цель клика правее последней точки короткого голоса",
      plot.tOf(x) > shortLenBefore, `клик на ${plot.tOf(x).toFixed(3)} с, голос кончается на ${shortLenBefore} с`)
    check("цель клика — пустое место, не вершина", !(await hoverIsVertex(page, canvas, x, y)))

    const posBefore = await readPositionSec(page)
    await canvas.click({ position: { x, y } })
    await sleep(900)
    const posAfter = await readPositionSec(page)
    check("в режиме: seek подавлен и здесь", Math.abs(posAfter - posBefore) <= 0.001,
      `${posBefore.toFixed(3)} с -> ${posAfter.toFixed(3)} с`)
    check("в режиме: панель «Параметры точки» не открылась", (await pointPanels(page)) === 0)

    const wantTime = plot.tOf(x)
    const secPerPx = plot.tOf(46 + 1) - plot.tOf(46)
    const shortLenAfter = await waitVoiceLength(fixture, 1, wantTime, TOLERANCE_PX * secPerPx)
    check("голос удлинился ровно до времени под курсором",
      shortLenAfter > shortLenBefore && Math.abs(shortLenAfter - wantTime) <= TOLERANCE_PX * secPerPx,
      `длина голоса ${shortLenBefore} с -> ${shortLenAfter} с, под курсором ${wantTime.toFixed(3)} с, `
      + `допуск ${(TOLERANCE_PX * secPerPx).toFixed(3)} с`)
    const lengthsNow = await voiceLengthsFromFile(fixture)
    check("длительность РАСПИСАНИЯ не изменилась — удлинился только этот голос",
      Math.abs((lengthsNow[0] ?? 0) - durationSec) <= 0.001, `длины ${JSON.stringify(lengthsNow)}`)

    const rows = await journalInsertRows(page, 2)
    check("в журнале второй шаг point-insert", rows === 2, `строк ${rows}`)
  }

  // ── ФАЗА 5. КЛИК ПО СУЩЕСТВУЮЩЕЙ ВЕРШИНЕ В РЕЖИМЕ: ПАНЕЛЬ НЕ ОТКРЫВАЕТСЯ ──────────────────────
  //
  // Тот же клик, который ВНЕ режима открывает «Параметры точки» (GT10.25). NP-D14 требует, чтобы в
  // режиме он её не открывал, и это единственная проверка «панель не открывается», у которой есть
  // зубы: клик по пустому месту её не открывает и без всякого режима.
  say("")
  say("── 5. в режиме: клик по существующей вершине не открывает панель точки")
  {
    const canvas = laneCanvas(page, 0)
    const plot = await lanePlot(page, canvas, durationSec)
    const x = plot.xOf(10)
    const centre = await vertexCentreY(page, canvas, x)
    if (centre === null) {
      check("вершина для клика найдена", false, "хит-тест не нашёл вершину на 10 с")
    } else {
      const y = Math.round(centre)
      check("цель клика — существующая вершина", await hoverIsVertex(page, canvas, x, y), `y=${y}`)
      await canvas.click({ position: { x, y } })
      await sleep(900)
      const panels = await pointPanels(page)
      check("клик по вершине В РЕЖИМЕ не открывает «Параметры точки»", panels === 0, `панелей ${panels}`)
      if (panels > 0) {
        // Сломанная сборка: панель заняла место в доке и сдвинула графики — пробуем закрыть, иначе
        // следующая фаза мерила бы чужую геометрию и краснела бы не по своей причине.
        await page.keyboard.press("Escape")
        await sleep(500)
        info(`панель точки открылась; после Escape панелей ${await pointPanels(page)}`)
      }
    }
  }

  // ── ФАЗА 6. ESCAPE ВЫКЛЮЧАЕТ РЕЖИМ, И ТОТ ЖЕ КЛИК СНОВА ПЕРЕМАТЫВАЕТ ──────────────────────────
  say("")
  say("── 6. Escape выходит из режима, и клик снова перематывает")
  {
    await page.keyboard.press("Escape")
    await sleep(500)
    const expandedOff = btnCount === 1 ? await freeHandBtn.getAttribute("aria-expanded") : "(кнопки нет)"
    check("Escape выключил режим", expandedOff === "false" || expandedOff === null,
      `aria-expanded=${String(expandedOff)}`)
    if (expandedOff === "true") {
      await freeHandBtn.click({ timeout: 20_000 })
      await sleep(400)
      info("режим выключен кнопкой — дальше меряется поведение ВНЕ режима")
    }

    const canvas = laneCanvas(page, 0)
    const plot = await lanePlot(page, canvas, durationSec)
    // ТОТ ЖЕ КЛИК — того же вида (одиночный, без модификаторов, по пустому месту графика), но в
    // другой колонке: в колонке фазы 3 теперь стоит поставленная там точка, и клик по ВЕРШИНЕ вне
    // режима открывает её панель — это другое правило, а не отсутствие перемотки.
    const x = plot.xOf(52)
    const y = Math.round(plot.height * 0.7)
    check("цель клика — пустое место, не вершина", !(await hoverIsVertex(page, canvas, x, y)))
    const lengthsBefore = await voiceLengthsFromFile(fixture)
    // Считается ПРИРОСТ, а не абсолют: на сборке, где предыдущая фаза открыла панель и та не
    // закрылась, абсолютная проверка краснела бы не про этот клик.
    const panelsBefore = await pointPanels(page)
    await canvas.click({ position: { x, y } })
    await sleep(700)
    const got = await readPositionSec(page)
    const want = plot.tOf(x)
    const secPerPx = plot.tOf(46 + 1) - plot.tOf(46)
    check("вне режима клик снова перематывает",
      Math.abs(got - want) <= TOLERANCE_PX * secPerPx,
      `позиция ${got.toFixed(3)} с, ждали ${want.toFixed(3)} с`)
    check("вне режима клик снова НЕ добавляет точку",
      JSON.stringify(await voiceLengthsFromFile(fixture)) === JSON.stringify(lengthsBefore),
      `длины ${JSON.stringify(lengthsBefore)}`)
    const panelsAfter = await pointPanels(page)
    check("вне режима: клик по пустому месту не открывает панель точки", panelsAfter === panelsBefore,
      `панелей ${panelsBefore} -> ${panelsAfter}`)
  }

  check("страница без исключений", errors.length === 0, errors.join(" | "))
  say("")
  say(`ИТОГО: ${failures === 0 ? "Free Hand живой: клик рисует точку у курсора, вне режима перематывает" : `не прошло проверок: ${failures}`}`)
} finally {
  await browser.close()
  await sandbox.stop()
}

process.exit(failures === 0 ? 0 : 1)
