// NP6.3 (new-project) — ЖИВОЙ ЗАМОК РЕЖИМА FREE HAND: что делает ОДИНОЧНЫЙ КЛИК по графику.
//
// Дословно из плана (new-project-plan.md:444-446): «uitest-проба Free Hand (`probe-free-hand.ts` на
// `canvas-drag.ts`): клик внутри → шаг `point-insert` со значением у курсора (ДОПУСК ПО ПИКСЕЛЯМ, не
// равенство); клик правее последней → голос удлинился; вне режима тот же клик → seek (регрессия
// `probe-seek-any-graph.ts`)».
//
// NP7.11 (решения владельца на приёмке NP7.1, пункт 5) ПОМЕНЯЛ ДВА ОБЕЩАНИЯ, и проба переписана под
// них, а не просто ослаблена:
//   * NP-D38 — «клик по существующей точке должен быть таким же как и в обычном режиме». Фаза 5
//     запирала обратное («в режиме панель не открывается»); теперь она требует, чтобы клик по
//     вершине в режиме открыл «Параметры точки» на ЭТОЙ точке и не добавил новой.
//   * NP-D39 — «не существует возможности добавить точку справа от последней точки»: в режиме ось
//     продолжается правее конца расписания на запас. Фаза 2 меряет, что запас появился и что он
//     шире зоны попадания в концевую вершину; новая фаза 4б кликает в него у САМОГО ДЛИННОГО голоса —
//     того, у которого до NP7.11 правее последней точки не было ни пикселя; фаза 4в (NP7.13,
//     NP-D41) — клики подряд в крайний правый пиксель, после каждого запас обязан вернуться; фаза 6 —
//     что после выхода окно вернулось в прежнюю ось; фаза 7 (NP7.13) — что своя запись при кликах
//     подряд не поднимает «Файл изменён снаружи», в том числе когда ответ на неё потерян или пришёл
//     позже уведомления наблюдателя (порядок задаётся перехватом запроса записи). ВЕЛИЧИНУ запаса
//     эта проба не проверяет: её правило
//     (`freeHandAxisSec`) заперто юнитами np711-free-hand-axis.test.ts, а харнесс, импортируя модуль
//     ui с бесрасширенными импортами, в node не запустится — переписывать же правило здесь значило бы
//     завести вторую его реализацию. Окно проба читает хуком `data-time-view` (VF1.2), а не выводит.
//
// NP7.7 (решения владельца на приёмке NP7.1) добавил СТРОКУ СОСТОЯНИЯ:
//   * NP-D31 — поле длительности показывает длину расписания, а не звука: фаза 0 (открытие) и фаза 4б
//     (расписание удлинилось, звук отстаёт); длина звука, которую фаза 6 раньше брала из того же
//     поля, читается теперь хуком `data-audio-sec`;
//   * NP-D32 — после клика, чьё значение забрал цикличный хвост, строка это объясняет: фазы 4 и 4б
//     (дописывание — подсказка есть), фаза 3 (вставка внутри — подсказки нет). Правило «когда»
//     заперто юнитами np77-status-bar.test.ts, в том числе против настоящей модели.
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
//   * клик по ПУСТОМУ месту в режиме панель «Параметры точки» не открывает, а клик по существующей
//     вершине — открывает, ровно как вне режима (NP-D38; до NP7.11 здесь запиралось обратное);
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
// стоит РОВНО НА ДЛИТЕЛЬНОСТИ голоса. Длительность расписания — максимум по голосам, поэтому
// последняя точка самого длинного голоса сидит на правом краю оси, и до NP7.11 «кликнуть ПРАВЕЕ
// последней» у него было невозможно физически. Фикстура держит ОБА случая: второй голос длится 24 с
// при расписании 60 с (справа от него пустой график и без запаса — фаза 4), первый длится все 60 с
// (правее него только запас режима — фаза 4б). Фикстура кладётся в песочницу (внутрь забора
// HK_WRITE_FENCE), а не в `uitest/fixtures`: новый файл там сдвинул бы `fixturePaths[0]` у всех
// соседних сценариев.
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
// «ничего не изменилось» (память probe-drag-needs-scroll). Геометрия канвы И ОКНО ВРЕМЕНИ
// перечитываются ПЕРЕД КАЖДОЙ фазой: панель точки (фаза 5 открывает её нарочно) занимает место в
// доке и сдвигает графики, а режим меняет окно (NP-D39).
//
// Запуск: node src/probe-free-hand.ts [--headed]   (нужен свежий `bun run build` в MindWaveCore/ui)
import { readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page, type Response as PwResponse } from "playwright"

import { parseTime } from "../../../GnauralCore/ui/composables/time-format.ts"
import { preloadFixture } from "./app-driver.ts"
import { laneCanvases, laneDurationSecFromFile, xToTime } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3395)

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
/** NP7.13 (NP-D41): кликов подряд в крайнее правое положение — первый проверяет, что запас вернулся,
 *  следующие — что это повторяется. */
const EXTEND_CLICKS = 3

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
/**
 * Длительность из статус-бара. С NP7.7 (NP-D31) это длина РАСПИСАНИЯ живой модели, а не звука.
 * Вместе с числом возвращается его ТОЧНОСТЬ — половина младшего разряда напечатанного: поле
 * округляет по своему формату, и сверять его точнее, чем оно печатает, значило бы требовать
 * невозможного, а грубее — не различать.
 */
const readStatusDuration = async (aPage: Page): Promise<{ readonly sec: number; readonly tolSec: number; readonly text: string }> => {
  const text = (await aPage.locator(".track-status-bar__duration").first().innerText()).trim()
  const decimals = /\.(\d+)$/u.exec(text)?.[1]?.length ?? 0
  return { sec: parseTime(text, text.includes(":") ? "hms" : "sec"), tolSec: 0.5 * 10 ** -decimals + 1e-9, text }
}
/** Длина ЗВУКА панели — хук `data-audio-sec` у корня (NP7.7): в поле длительности её больше нет. */
const readAudioSec = async (aPage: Page): Promise<number> =>
  Number(await aPage.locator("[data-audio-sec]").first().getAttribute("data-audio-sec"))

// --- строка сообщений статус-бара (NP7.7, NP-D32) -----------------------------------------------
// Подпись про цикличный хвост сверяется с ОБЕИМИ локалями модуля (язык песочницы проба не выбирает),
// читанными из самих файлов — своя копия текста разошлась бы с ними при первой правке.
const I18N_DIR = new URL("../../../GnauralCore/ui/i18n/", import.meta.url)
const CYCLIC_TAIL_TEXTS: readonly string[] = await Promise.all(["ru.json", "en.json"].map(async (aFile) => {
  const tree = JSON.parse(await readFile(new URL(aFile, I18N_DIR), "utf8")) as { audio: Record<string, string> }
  const text = tree.audio.freeHandCyclicTail
  if (typeof text !== "string" || text === "") throw new Error(`нет audio.freeHandCyclicTail в ${aFile}`)
  return text
}))
const readHint = async (aPage: Page): Promise<{ readonly text: string; readonly alert: boolean }> => {
  const hint = aPage.locator(".track-status-bar__hint").first()
  if ((await hint.count()) === 0) return { text: "", alert: false }
  const text = (await hint.innerText().catch(() => "")).trim()
  const cls = (await hint.getAttribute("class").catch(() => null)) ?? ""
  return { text, alert: cls.includes("track-status-bar__hint--alert") }
}
const isCyclicTailHint = (aText: string): boolean => CYCLIC_TAIL_TEXTS.includes(aText)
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

/**
 * Окно времени панели — ИЗ ХУКА `data-time-view` (VF1.2: «full» — окна ещё нет, иначе «start:end»
 * с тремя знаками). Не выводится из длительности: с NP7.11 режим сам меняет окно (запас правее
 * конца расписания, NP-D39), и вывод «окно = 0..длительность» мерил бы чужую ось.
 */
interface TimeView { readonly startSec: number; readonly endSec: number; readonly raw: string }
async function readTimeView(aPage: Page, aDurationSec: number): Promise<TimeView> {
  const raw = (await aPage.locator("[data-time-view]").first().getAttribute("data-time-view")) ?? "(нет хука)"
  const parts = raw.split(":").map(Number)
  if (parts.length !== 2 || !parts.every(Number.isFinite)) return { startSec: 0, endSec: aDurationSec, raw }
  return { startSec: parts[0]!, endSec: parts[1]!, raw }
}

/** Прокрутить канву в вид и вернуть её СВЕЖУЮ геометрию, окно и перевод «время ↔ пиксель». */
async function lanePlot(aPage: Page, aCanvas: Locator, aDurationSec: number): Promise<{
  readonly width: number
  readonly height: number
  readonly view: TimeView
  readonly xOf: (aSec: number) => number
  readonly tOf: (aX: number) => number
}> {
  await aCanvas.scrollIntoViewIfNeeded()
  await sleep(150)
  const box = await aCanvas.boundingBox()
  if (box === null) throw new Error("канва без геометрии")
  const width = Math.floor(box.width)
  const view = await readTimeView(aPage, aDurationSec)
  const span = view.endSec - view.startSec
  // Поля осей — те же, что у harness-перевода xToTime (AXIS_MARGIN в GTrackView.vue: 46 и 8).
  // Прямой ход берётся обращением ОБРАТНОГО, чтобы второй формулы в пробе не появилось; окно
  // учитывается сдвигом на его начало, а его ширина идёт туда, где у xToTime длительность.
  const plotW = Math.max(1, width - 46 - 8)
  return {
    width,
    height: box.height,
    view,
    xOf: (aSec: number) => Math.round(46 + ((aSec - view.startSec) / span) * plotW),
    tOf: (aX: number) => view.startSec + xToTime(aX, span, width),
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
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-float`, JSON.stringify({ x: 1180, y: 560, w: 470, h: 400 }))
  }, viewKeyPrefix())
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

  // NP7.7 (NP-D31): поле длительности — длина РАСПИСАНИЯ, а не звука. Звук кончается хвостом блока
  // рендера и потому длиннее; различает ли замок, видно по печати, а доказано — в фазе 4б, где звук
  // ещё и отстаёт от удлинённого расписания (там же проверка «замок различает»).
  // Звук рендерится после открытия — ждём, пока хук его покажет, иначе «различие» мерилось бы с нулём.
  let audio0 = await readAudioSec(page)
  for (const deadline = Date.now() + OPEN_WAIT_MS; !(audio0 > 0) && Date.now() < deadline; audio0 = await readAudioSec(page)) {
    await sleep(250)
  }
  const status0 = await readStatusDuration(page)
  check("строка состояния: длительность — длина расписания, а не звука (NP-D31)",
    Math.abs(status0.sec - durationSec) <= status0.tolSec,
    `в поле «${status0.text}» = ${status0.sec} с (точность ±${status0.tolSec.toFixed(4)} с), расписание ${durationSec} с, `
    + `звук ${audio0.toFixed(3)} с`)
  let durationDiscriminated = Math.abs(audio0 - durationSec) > status0.tolSec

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
  // Окно ДО режима — предусловие фазы 2: «запас появился» ничего не значит, если ось и так тянулась
  // правее конца (память assertions-that-pass-by-themselves).
  const viewBefore = await readTimeView(page, durationSec)
  check("предусловие: вне режима окно — вся ось, и кончается она на конце расписания",
    viewBefore.startSec <= 0.001 && Math.abs(viewBefore.endSec - durationSec) <= 0.001, `окно ${viewBefore.raw}`)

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

  // NP-D39: ось в режиме продолжается правее конца расписания, и полный вид остаётся полным — запас
  // сразу на экране. «Виден и кликабелен» меряется в пикселях и против того, что им мешает: клик в
  // запасе не должен попадать в концевую вершину, значит, запас обязан быть шире её зоны попадания.
  // Замеренная здесь ширина запаса — эталон фазы 4в: после каждого клика запас обязан вернуться
  // ТАКИМ ЖЕ, а не каким-нибудь (первый прогон NP7.13 поймал возврат «вполовину»).
  let entryMarginPx = 0
  {
    const plot = await lanePlot(page, laneCanvas(page, 0), durationSec)
    const plotW = plot.width - 46 - 8
    const marginPx = plot.xOf(plot.view.endSec) - plot.xOf(durationSec)
    entryMarginPx = marginPx
    check("в режиме ось продолжается правее конца расписания, и полный вид остался полным",
      plot.view.startSec <= 0.001 && plot.view.endSec > durationSec + 0.001,
      `окно ${viewBefore.raw} -> ${plot.view.raw}, конец расписания ${durationSec} с`)
    check("запас на экране шире зоны попадания в концевую вершину — в него можно кликнуть мимо неё",
      marginPx > 2 * HIT_RADIUS_PX,
      `запас ${(plot.view.endSec - durationSec).toFixed(3)} с = ${marginPx} px из ${plotW} px графика `
      + `(${((100 * marginPx) / plotW).toFixed(1)} %), радиус попадания ${HIT_RADIUS_PX} px`)
  }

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

    // NP7.7 (NP-D32): вставка внутри набора значение не теряет — строка остаётся пояснением режима.
    // Читается сразу после клика: ответ на жест живёт в строке несколько секунд.
    const hint = await readHint(page)
    check("вставка внутри: строка состояния НЕ говорит про цикличный хвост — значение клика сохранилось",
      !isCyclicTailHint(hint.text) && !hint.alert && hint.text.includes("Escape"),
      `строка ${JSON.stringify(hint.text)}, предупреждение ${hint.alert}`)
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

    // NP7.7 (NP-D32): подсказка про хвост обещана только цикличному расписанию, поэтому предусловие —
    // флаг самого расписания (у фикстуры тега нет, а отсутствие по формату и значит «цикличное»).
    const cyclicFlag = await page.evaluate(() => {
      const root = document.querySelector("#q-app") as
        | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } } | null
      const audio = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio") as
        | { gnauralSchedule: { cyclic?: boolean } | null } | undefined
      return audio?.gnauralSchedule === null || audio?.gnauralSchedule === undefined ? null : audio.gnauralSchedule.cyclic ?? true
    })
    check("предусловие: расписание цикличное — значение последней точки у него равно первой", cyclicFlag === true,
      `cyclic=${String(cyclicFlag)}`)
    const hintBefore = await readHint(page)
    check("предусловие: до клика строка не говорит про цикличный хвост", !isCyclicTailHint(hintBefore.text),
      `строка ${JSON.stringify(hintBefore.text)}`)

    const posBefore = await readPositionSec(page)
    await canvas.click({ position: { x, y } })
    await sleep(900)
    const hint = await readHint(page)
    check("клик правее последней на цикличном расписании: строка состояния объясняет, что значение взято у первой точки (NP-D32)",
      isCyclicTailHint(hint.text) && hint.alert, `строка ${JSON.stringify(hint.text)}, предупреждение ${hint.alert}`)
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

  // ── ФАЗА 4б. КЛИК В ЗАПАСЕ ОСИ: УДЛИНЯЕТСЯ САМЫЙ ДЛИННЫЙ ГОЛОС (NP-D39) ───────────────────────
  //
  // Ровно то, чего владелец не мог сделать на приёмке NP7.1: последняя точка самого длинного голоса
  // стоит на конце расписания, правее неё до NP7.11 пикселя не было. Теперь есть запас режима — клик
  // в его середину обязан удлинить ЭТОТ голос до времени под курсором, а с ним и всё расписание.
  say("")
  say("── 4б. в режиме: клик В ЗАПАСЕ правее конца расписания удлиняет САМЫЙ ДЛИННЫЙ голос")
  {
    const canvas = laneCanvas(page, 0)
    const plot = await lanePlot(page, canvas, durationSec)
    const lengthsBefore = await voiceLengthsFromFile(fixture)
    const longLenBefore = lengthsBefore[0] ?? -1
    check("предусловие: у этой дорожки самый длинный голос — его конец и есть конец расписания",
      Math.abs(longLenBefore - durationSec) <= 0.001 && lengthsBefore.every((aLen) => aLen <= longLenBefore),
      `длины голосов по файлу ${JSON.stringify(lengthsBefore)}, расписание ${durationSec} с`)
    // Середина видимого запаса — заведомо дальше от концевой вершины, чем её зона попадания (фаза 2).
    const x = plot.xOf((durationSec + plot.view.endSec) / 2)
    const y = Math.round(plot.height * 0.7)
    check("цель клика — в запасе: правее конца расписания и внутри графика",
      plot.tOf(x) > durationSec && x < plot.width - 8,
      `клик на ${plot.tOf(x).toFixed(3)} с (x=${x} из ${plot.width}), окно ${plot.view.raw}`)
    check("цель клика — пустое место, не вершина", !(await hoverIsVertex(page, canvas, x, y)))

    // Ответ фазы 4 мог ещё не погаснуть — тогда «подсказка появилась» прошла бы сама собой (память
    // assertions-that-pass-by-themselves). Ждём, пока строка вернётся к пояснению режима, и проверяем.
    {
      let before = await readHint(page)
      for (const deadline = Date.now() + OPERATION_WAIT_MS; isCyclicTailHint(before.text) && Date.now() < deadline; before = await readHint(page)) {
        await sleep(250)
      }
      check("предусловие: до клика в запасе строка не говорит про цикличный хвост", !isCyclicTailHint(before.text),
        `строка ${JSON.stringify(before.text)}`)
    }
    const posBefore = await readPositionSec(page)
    await canvas.click({ position: { x, y } })
    await sleep(900)
    const hint = await readHint(page)
    check("клик в запасе — тоже дописывание: строка объясняет цикличный хвост (NP-D32)",
      isCyclicTailHint(hint.text) && hint.alert, `строка ${JSON.stringify(hint.text)}, предупреждение ${hint.alert}`)
    const posAfter = await readPositionSec(page)
    check("в режиме: seek подавлен и в запасе", Math.abs(posAfter - posBefore) <= 0.001,
      `${posBefore.toFixed(3)} с -> ${posAfter.toFixed(3)} с`)
    check("в режиме: панель «Параметры точки» не открылась", (await pointPanels(page)) === 0)

    const wantTime = plot.tOf(x)
    const secPerPx = plot.tOf(46 + 1) - plot.tOf(46)
    const longLenAfter = await waitVoiceLength(fixture, 0, wantTime, TOLERANCE_PX * secPerPx)
    check("самый длинный голос удлинился ровно до времени под курсором",
      longLenAfter > longLenBefore && Math.abs(longLenAfter - wantTime) <= TOLERANCE_PX * secPerPx,
      `длина голоса ${longLenBefore} с -> ${longLenAfter} с, под курсором ${wantTime.toFixed(3)} с, `
      + `допуск ${(TOLERANCE_PX * secPerPx).toFixed(3)} с`)
    const lengthsNow = await voiceLengthsFromFile(fixture)
    check("вместе с ним выросло всё расписание — этот голос по-прежнему самый длинный",
      lengthsNow.every((aLen) => aLen <= (lengthsNow[0] ?? -1)) && (lengthsNow[0] ?? -1) > durationSec,
      `длины ${JSON.stringify(lengthsNow)}`)

    // NP7.7 (NP-D31): поле длительности идёт за расписанием ЖИВОЙ модели — сразу, а не после
    // перерисовки звука. Звук здесь либо ещё старый, либо уже перерисован с хвостом блока — в обоих
    // случаях он не равен расписанию, и именно здесь замок различает «расписание» и «звук».
    const status = await readStatusDuration(page)
    const audioNow = await readAudioSec(page)
    check("строка состояния: длительность выросла вместе с расписанием (NP-D31)",
      Math.abs(status.sec - longLenAfter) <= status.tolSec,
      `в поле «${status.text}» = ${status.sec} с, расписание по файлу ${longLenAfter.toFixed(3)} с, звук ${audioNow.toFixed(3)} с`)
    durationDiscriminated ||= Math.abs(audioNow - longLenAfter) > status.tolSec
    check("замок длительности различает: хотя бы раз длина звука отличалась от длины расписания больше точности поля",
      durationDiscriminated, `фаза 0: звук ${audio0.toFixed(3)} с при расписании ${durationSec} с; `
      + `здесь: звук ${audioNow.toFixed(3)} с при расписании ${longLenAfter.toFixed(3)} с`)

    const rows = await journalInsertRows(page, 3)
    check("в журнале третий шаг point-insert", rows === 3, `строк ${rows}`)
  }

  // ── ФАЗА 4в. КЛИКИ ПОДРЯД В КРАЙНЕЕ ПРАВОЕ ПОЛОЖЕНИЕ: ЗАПАС ВОССТАНАВЛИВАЕТСЯ (NP-D41) ─────────
  //
  // Владелец на приёмке NP7.11, дословно: «если поставь новую точку в крайнее правое положение, то
  // новое место не появляется, график продлить невозможно. При добавлении очередной точки правее от
  // текущей последней нужно автоматически добавлять новое пустое место справа». Поэтому клик идёт
  // в ПОСЛЕДНИЙ пиксель графика, и не раз: каждый обязан удлинить голос до времени под курсором, и
  // после каждого справа от нового конца обязан снова быть запас шире зоны попадания в вершину —
  // иначе следующий клик пришёлся бы на только что поставленную точку. Кликов три: первый проверяет,
  // что запас вернулся, второй и третий — что это повторяется, а не случилось один раз.
  say("")
  say(`── 4в. в режиме: ${EXTEND_CLICKS} клика подряд в крайнее правое положение, после каждого запас снова справа`)
  for (let click = 1; click <= EXTEND_CLICKS; click += 1) {
    const canvas = laneCanvas(page, 0)
    const plot = await lanePlot(page, canvas, durationSec)
    const lenBefore = (await voiceLengthsFromFile(fixture))[0] ?? -1
    const marginBefore = plot.xOf(plot.view.endSec) - plot.xOf(lenBefore)
    check(`клик ${click}: до клика справа от конца голоса есть запас`, marginBefore > 2 * HIT_RADIUS_PX,
      `конец голоса ${lenBefore} с, окно ${plot.view.raw}, запас ${marginBefore} px`)
    // Последний пиксель графика: его правая граница — ширина канвы минус правое поле оси (8 px).
    const x = plot.width - 8 - 1
    const y = Math.round(plot.height * 0.7)
    if (await hoverIsVertex(page, canvas, x, y)) {
      check(`клик ${click}: крайний правый пиксель — пустое место, не вершина`, false,
        `x=${x}: там вершина — прошлый клик не оставил места правее себя`)
      break
    }
    await canvas.click({ position: { x, y } })
    await sleep(900)
    const wantTime = plot.tOf(x)
    const secPerPx = plot.tOf(46 + 1) - plot.tOf(46)
    const lenAfter = await waitVoiceLength(fixture, 0, wantTime, TOLERANCE_PX * secPerPx)
    check(`клик ${click}: голос удлинился до времени под курсором`,
      lenAfter > lenBefore && Math.abs(lenAfter - wantTime) <= TOLERANCE_PX * secPerPx,
      `длина ${lenBefore} с -> ${lenAfter} с, под курсором ${wantTime.toFixed(3)} с`)
    const after = await lanePlot(page, canvas, durationSec)
    const marginAfter = after.xOf(after.view.endSec) - after.xOf(lenAfter)
    // «Тот же, что при входе»: полный вид режима всегда ставит конец расписания на одну и ту же долю
    // графика. Допуск — хвост звука: звук длиннее расписания на доли секунды, и ось режима считается
    // от большего из них (при входе хвост был, после клика — до перерисовки его ещё нет).
    check(`клик ${click}: после клика справа от нового конца снова запас — того же размера, что при входе`,
      marginAfter > 2 * HIT_RADIUS_PX && Math.abs(marginAfter - entryMarginPx) <= 2 * TOLERANCE_PX,
      `окно ${plot.view.raw} -> ${after.view.raw}, конец голоса ${lenAfter} с, запас ${marginAfter} px `
      + `(при входе ${entryMarginPx} px)`)
  }
  {
    const rows = await journalInsertRows(page, 3 + EXTEND_CLICKS)
    check(`в журнале ещё ${EXTEND_CLICKS} шага point-insert`, rows === 3 + EXTEND_CLICKS, `строк ${rows}`)
  }

  // ── ФАЗА 5. КЛИК ПО СУЩЕСТВУЮЩЕЙ ВЕРШИНЕ В РЕЖИМЕ — КАК ВНЕ РЕЖИМА (NP-D38) ──────────────────
  //
  // Владелец на приёмке NP7.1, пункт 5: «клик по существующей точке должен быть таким же как и в
  // обычном режиме». Вне режима этот клик выделяет точку и открывает «Параметры точки» (GT10.25; это
  // же запирает probe-seek-any-graph). До NP7.11 здесь запиралось ОБРАТНОЕ — «в режиме панель не
  // открывается», — а клик по подсвеченной вершине добавлял новый узел. Три зуба: панель открылась,
  // открылась НА ЭТОЙ точке (номер из снапшота инспектора), и новой точки нет ни в файле, ни в журнале.
  say("")
  say("── 5. в режиме: клик по существующей вершине выделяет её и открывает «Параметры точки» (NP-D38)")
  {
    const canvas = laneCanvas(page, 0)
    const plot = await lanePlot(page, canvas, durationSec)
    // Вершина на 10 с — ВТОРАЯ точка длинного голоса (0, 10, 25, …): фазы 3 и 4б дописывали точки
    // правее, её номер от них не зависит.
    const x = plot.xOf(10)
    const centre = await vertexCentreY(page, canvas, x)
    if (centre === null) {
      check("вершина для клика найдена", false, "хит-тест не нашёл вершину на 10 с")
    } else {
      const y = Math.round(centre)
      check("цель клика — существующая вершина", await hoverIsVertex(page, canvas, x, y), `y=${y}`)
      const countsBefore = await voiceEntryCounts(fixture)
      // Журнал — ПРИРОСТОМ от прочитанного здесь, а не абсолютом «3»: на сборке без NP7.11 фаза 4б
      // шага не добавляет, а этот клик добавляет, — и абсолютная тройка сходилась бы сама собой
      // (так и случилось на red-before прогоне).
      const rowsBefore = await journalInsertRows(page, 3 + EXTEND_CLICKS)
      const posBefore = await readPositionSec(page)
      const panelsBefore = await pointPanels(page)
      check("предусловие: панель «Параметры точки» до клика закрыта", panelsBefore === 0, `панелей ${panelsBefore}`)
      await canvas.click({ position: { x, y } })
      await sleep(900)
      const panels = await pointPanels(page)
      check("клик по вершине В РЕЖИМЕ открывает «Параметры точки», как вне режима", panels > panelsBefore,
        `панелей ${panelsBefore} -> ${panels}`)
      const number = await page.locator(".point-inspector-panel__identity").first()
        .getAttribute("data-point-number").catch(() => null)
      check("и открывает её на ЭТОЙ точке — второй точке длинного голоса", number === "2",
        `data-point-number=${String(number)}`)
      const posAfter = await readPositionSec(page)
      check("клик по вершине не перематывает — ни в режиме, ни вне его", Math.abs(posAfter - posBefore) <= 0.001,
        `${posBefore.toFixed(3)} с -> ${posAfter.toFixed(3)} с`)
      // «Новой точки нет» — отсутствие, условием его не дождёшься; выжидается срок, после которого
      // проверяются и файл, и журнал (журнал к тому же читается с ожиданием прежнего числа строк).
      await sleep(1500)
      const countsAfter = await voiceEntryCounts(fixture)
      check("новой точки нет: записей у голосов столько же", JSON.stringify(countsAfter) === JSON.stringify(countsBefore),
        `записей ${JSON.stringify(countsBefore)} -> ${JSON.stringify(countsAfter)}`)
      const rows = await journalInsertRows(page, rowsBefore)
      check("и шага point-insert в журнале не прибавилось", rows === rowsBefore, `строк ${rowsBefore} -> ${rows}`)
    }
    // Панель открыта нарочно — и закрывается здесь же, её собственной кнопкой: плавающая, она
    // ложится поверх графиков, и после фаз 4б/4в (ось длиннее — те же секунды левее) накрыла бы
    // колонку фазы 6 (так и упал первый прогон NP7.13: «point-inspector-panel__body … intercepts
    // pointer events»). Escape тут не годится — он первым делом выходит из режима.
    const closeBtn = page.locator('.panel-window:has(.point-inspector-panel) .panel-window__titlebar .q-btn:has(i:text-is("close"))').first()
    if ((await closeBtn.count()) > 0) {
      await closeBtn.click({ timeout: 15_000 })
      await sleep(400)
    }
    check("панель «Параметры точки» закрыта перед фазой 6", (await pointPanels(page)) === 0,
      `панелей ${await pointPanels(page)}`)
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

    // NP-D39, второй вопрос брифа: окно было на всю ось режима — после выхода оно обязано вернуться на
    // всё нарисованное: расписание, каким оно стало после фаз 4б/4в, или его звук, если тот длиннее
    // (звук кончается хвостом блока рендера, а до перерисовки после правки отстаёт от расписания).
    // Не на окно режима и не на один звук: выход «по звуку» обрезал бы кривые, пока звук отстаёт.
    // Верхняя граница — длина звука. До NP7.7 она читалась из поля длительности статус-бара (с
    // точностью до сотых), с NP-D31 там расписание, и звук читается хуком `data-audio-sec`: три знака,
    // как у окна, — отсюда допуск 0,001 (два округления по 0,0005).
    const viewAfter = await readTimeView(page, durationSec)
    const scheduleNow = Math.max(...(await voiceLengthsFromFile(fixture)))
    const audioNow = await readAudioSec(page)
    check("после выхода окно вернулось на всё нарисованное — от начала до конца расписания или его звука",
      viewAfter.startSec <= 0.001 && viewAfter.endSec >= scheduleNow - 0.001
      && viewAfter.endSec <= Math.max(scheduleNow, audioNow) + 0.001,
      `окно ${viewAfter.raw}; конец расписания до фаз 4б/4в ${durationSec} с, после ${scheduleNow.toFixed(3)} с, `
      + `звук (data-audio-sec) ${audioNow.toFixed(3)} с`)

    const canvas = laneCanvas(page, 0)
    const plot = await lanePlot(page, canvas, durationSec)
    // ТОТ ЖЕ КЛИК — того же вида (одиночный, без модификаторов, по пустому месту графика), но в
    // другой колонке: в колонке фазы 3 теперь стоит поставленная там точка, и клик по ВЕРШИНЕ вне
    // режима открывает её панель — это другое правило, а не отсутствие перемотки.
    const x = plot.xOf(52)
    const y = Math.round(plot.height * 0.7)
    check("цель клика — пустое место, не вершина", !(await hoverIsVertex(page, canvas, x, y)))
    const lengthsBefore = await voiceLengthsFromFile(fixture)
    // Считается ПРИРОСТ, а не абсолют: если конец фазы 5 не смог закрыть панель точки (она открыта
    // там нарочно, NP-D38), абсолютная проверка краснела бы не про этот клик.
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

  // ── ФАЗА 7. NP7.13: СВОЯ ЗАПИСЬ НЕ ВЫГЛЯДИТ ВНЕШНЕЙ ПРАВКОЙ ────────────────────────────────────
  //
  // Владелец, дословно: «добавил две точки во второй голос. После этого получил сообщение: Файл
  // изменён снаружи … Хотя никто не трогал этот файл». Его след: запись шага легла на диск, а ответ на
  // неё до клиента не дошёл, — и следующая запись приняла СВОЮ ЖЕ запись за чужую. Юнит
  // (np713-own-write-race.test.ts) запирает все порядки на стабе; здесь те же сцены на НАСТОЯЩЕМ
  // сервере и настоящем наблюдателе файла, и порядок снова задаётся конструкцией, а не везением:
  //   7а — клики подряд без вмешательства, чаще, чем круг записи: записи и уведомления перекрываются;
  //   7б — сервер запись ПОЛОЖИЛ, а ответ заменён пустым 500 (ровно так отвечает дев-прокси Vite,
  //        когда у него рвётся связь с бэкендом) — следующий клик обязан записаться без диалога;
  //   7в — придержаны и ответ, и перезагрузка по уведомлению наблюдателя; проба пропускает их строго
  //        в порядке «клик (модель ушла вперёд) → перезагрузка → ответ» — диалога нет, файл
  //        догоняет редактор.
  // Оракул — ФАЙЛ (длина самого длинного голоса = время под последним кликом, число записей) и
  // отсутствие диалога «Файл изменён снаружи» (по заголовку на обоих языках).
  say("")
  say("── 7. клики подряд правее последней: своя запись не поднимает «Файл изменён снаружи» ни при каком порядке ответа и уведомления")
  {
    const CONFLICT_TITLE = /Файл изменён снаружи|File changed on disk/u
    const conflictDialogs = async (): Promise<number> =>
      await page.locator(".q-dialog").filter({ hasText: CONFLICT_TITLE }).count()
    const SAVE_ROUTE = "**/api/audio/editor/save"

    if (btnCount === 1) {
      await freeHandBtn.click({ timeout: 20_000 })
      await sleep(400)
    }
    check("режим снова включён", btnCount === 1 && (await freeHandBtn.getAttribute("aria-expanded")) === "true")
    check("предусловие: диалога «Файл изменён снаружи» нет", (await conflictDialogs()) === 0)

    /** Клик в крайний правый пиксель длинного голоса; возвращает время под курсором и допуск. */
    const clickFarRight = async (): Promise<{ readonly wantSec: number; readonly tolSec: number }> => {
      const canvas = laneCanvas(page, 0)
      const plot = await lanePlot(page, canvas, durationSec)
      const x = plot.width - 8 - 1
      const y = Math.round(plot.height * 0.7)
      await canvas.click({ position: { x, y } })
      return { wantSec: plot.tOf(x), tolSec: TOLERANCE_PX * (plot.tOf(46 + 1) - plot.tOf(46)) }
    }

    // 7а. Подряд, без вмешательства: пауза короче круга «запись → уведомление → перезагрузка».
    {
      const countsBefore = await voiceEntryCounts(fixture)
      let last = { wantSec: 0, tolSec: 0 }
      for (let click = 0; click < 3; click += 1) {
        last = await clickFarRight()
        await sleep(350)
      }
      const len = await waitVoiceLength(fixture, 0, last.wantSec, last.tolSec)
      await sleep(1500) // хвост: перезагрузки и уведомления последнего круга
      const counts = await voiceEntryCounts(fixture)
      check("7а: три клика подряд — файл догнал редактор (длина голоса = время под последним кликом, +3 записи)",
        Math.abs(len - last.wantSec) <= last.tolSec && counts[0] === (countsBefore[0] ?? 0) + 3,
        `длина ${len.toFixed(3)} с, под курсором ${last.wantSec.toFixed(3)} с; записей ${countsBefore[0]} -> ${counts[0]}`)
      check("7а: диалога «Файл изменён снаружи» нет", (await conflictDialogs()) === 0)
    }

    // 7б. Ответ на ЛЁГШУЮ запись потерян.
    {
      let lostStatus: number | null = null
      let armed = true
      await page.route(SAVE_ROUTE, async (aRoute) => {
        if (!armed || aRoute.request().method() !== "POST") return await aRoute.continue()
        armed = false
        const real = await aRoute.fetch() // сервер ВПРАВДУ пишет файл
        lostStatus = real.status()
        await aRoute.fulfill({ status: 500, contentType: "text/plain", body: "" })
      })
      const first = await clickFarRight()
      const lenFirst = await waitVoiceLength(fixture, 0, first.wantSec, first.tolSec)
      check("7б: предпосылка — сервер запись положил (200), а клиент ответа не получил",
        lostStatus === 200 && Math.abs(lenFirst - first.wantSec) <= first.tolSec,
        `ответ сервера ${String(lostStatus)}, длина в файле ${lenFirst.toFixed(3)} с, под курсором ${first.wantSec.toFixed(3)} с`)
      await sleep(1500) // уведомление наблюдателя и его перезагрузка успевают прийти
      const second = await clickFarRight()
      const lenSecond = await waitVoiceLength(fixture, 0, second.wantSec, second.tolSec)
      await sleep(1000)
      check("7б: следующий клик записался — своя потерянная запись не принята за чужую",
        Math.abs(lenSecond - second.wantSec) <= second.tolSec,
        `длина ${lenSecond.toFixed(3)} с, под курсором ${second.wantSec.toFixed(3)} с`)
      check("7б: диалога «Файл изменён снаружи» нет", (await conflictDialogs()) === 0)
      await page.unroute(SAVE_ROUTE)
    }

    // 7в. Уведомление обгоняет ответ, а модель уже ушла вперёд. ОБА конца гонки держит проба, а не
    // время: перехватываются и ответ на запись, и перезагрузка расписания, которую вызывает
    // уведомление наблюдателя. Первая редакция держала только ответ и ждала, что перезагрузка сама
    // придёт после клика, — у координатора она трижды из трёх успевала раньше (пока шёл route.fetch),
    // и предпосылка краснела. Теперь порядок такой, и только такой:
    //   запись легла → перезагрузка по уведомлению ЗАПРОШЕНА и придержана → клик (модель ушла вперёд)
    //   → перезагрузка отпущена и дошла до модели → только потом отпущен ответ на запись.
    {
      const SCHEDULE_ROUTE = "**/api/audio/schedule**"
      let scheduleRequests = 0
      let scheduleResponses = 0
      const onResponse = (aResponse: PwResponse): void => {
        if (aResponse.url().includes("/api/audio/schedule")) scheduleResponses += 1
      }
      page.on("response", onResponse)
      let openScheduleGate: () => void = () => undefined
      let scheduleGate: Promise<void> = Promise.resolve()
      await page.route(SCHEDULE_ROUTE, async (aRoute) => {
        scheduleRequests += 1
        await scheduleGate
        await aRoute.continue()
      })
      let held = false
      let reloadBeforeAnswer = false
      let nextClick: { readonly wantSec: number; readonly tolSec: number } | null = null
      // Предпосылка читается, только когда обработчик ДОРАБОТАЛ: первая редакция проверяла её, едва
      // появлялся второй клик, — а ждать перезагрузку обработчик начинает после него. Отсюда красное
      // «перезагрузка до ответа false» у координатора: проверка успевала раньше, чем было что проверять.
      let handlerFinished: () => void = () => undefined
      const handlerDone = new Promise<void>((aResolve) => { handlerFinished = aResolve })
      let armed = true
      await page.route(SAVE_ROUTE, async (aRoute) => {
        if (!armed || aRoute.request().method() !== "POST") return await aRoute.continue()
        armed = false
        // Ворота закрываются ДО того, как сервер положит файл: перезагрузка по уведомлению не
        // проскочит, как бы быстро наблюдатель ни заговорил.
        scheduleGate = new Promise<void>((aResolve) => { openScheduleGate = aResolve })
        const requestsBefore = scheduleRequests
        const responsesBefore = scheduleResponses
        const real = await aRoute.fetch() // файл на диске, наблюдатель заговорит
        held = true
        const deadline = Date.now() + 10_000
        while (scheduleRequests === requestsBefore && Date.now() < deadline) await sleep(50)
        const reloadRequested = scheduleRequests > requestsBefore
        nextClick = await clickFarRight() // модель уходит вперёд, пока ни перезагрузки, ни ответа нет
        await sleep(100)
        openScheduleGate()
        while (scheduleResponses === responsesBefore && Date.now() < deadline) await sleep(50)
        reloadBeforeAnswer = reloadRequested && scheduleResponses > responsesBefore
        await sleep(300) // перезагрузка уведомления доходит до модели
        await aRoute.fulfill({ response: real })
        handlerFinished()
      })
      await clickFarRight()
      await Promise.race([handlerDone, sleep(OPERATION_WAIT_MS)])
      const want = nextClick as { readonly wantSec: number; readonly tolSec: number } | null
      check("7в: предпосылка — ответ придержан, перезагрузка по уведомлению запрошена и дошла РАНЬШЕ него, уже после клика",
        held && reloadBeforeAnswer && want !== null, `придержан ${held}, перезагрузка до ответа ${reloadBeforeAnswer}`)
      if (want !== null) {
        const len = await waitVoiceLength(fixture, 0, want.wantSec, want.tolSec)
        await sleep(1000)
        check("7в: файл догнал редактор — длина голоса = время под вторым кликом",
          Math.abs(len - want.wantSec) <= want.tolSec, `длина ${len.toFixed(3)} с, под курсором ${want.wantSec.toFixed(3)} с`)
      }
      check("7в: диалога «Файл изменён снаружи» нет", (await conflictDialogs()) === 0)
      openScheduleGate()
      await page.unroute(SAVE_ROUTE)
      await page.unroute(SCHEDULE_ROUTE)
      page.off("response", onResponse)
    }

    await page.keyboard.press("Escape")
    await sleep(400)
  }

  check("страница без исключений", errors.length === 0, errors.join(" | "))
  say("")
  say(`ИТОГО: ${failures === 0 ? "Free Hand живой: клик рисует точку у курсора, запас оси удлиняет самый длинный голос, клик по вершине — как вне режима, вне режима перематывает; своя запись не поднимает «Файл изменён снаружи»" : `не прошло проверок: ${failures}`}`)
} finally {
  await browser.close()
  await sandbox.stop()
}

process.exit(failures === 0 ? 0 : 1)
