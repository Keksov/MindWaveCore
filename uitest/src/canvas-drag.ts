// Способность харнесса: ТАЩИТЬ ВЕРШИНУ МЫШЬЮ по графику трека.
//
// До неё весь графический слой был вне охвата — ни один прогон не трогал канву (в src не было ни
// mouse.down, ни pointerdown), и находка F-0003 живёт именно там: точку тащат через соседей.
//
// ГДЕ ВЕРШИНА. Канва рисует точку в (x, y), и попадание в неё — евклидов радиус 8 px вокруг центра
// (pointAtPixel в GTrackView.vue). Пересчитывать здесь ось значений нельзя: это была бы вторая,
// расходящаяся реализация — ровно та ошибка, на которой уже дважды получались уверенные неверные
// диагнозы (память call-the-real-function-in-probes). Поэтому:
//
//   x  вычисляется по времени — отображение времени в пиксель линейное и известное
//      (plotX = 46, plotW = ширина − 46 − 8, окно на открытии = весь трек), это лишь ГИПОТЕЗА поиска;
//   y  НЕ вычисляется вовсе — колонка сканируется мышью сверху вниз, а попадание подтверждает САМО
//      приложение: над вершиной канва получает класс `gtrack-view__canvas--point`, и всплывает
//      подсказка с временем и частотой этой точки.
//
// То есть где вершина, решает хит-тест приложения; наша арифметика только сужает область поиска, и
// ошибиться незаметно она не может — захват сверяется с ожидаемым временем.
import type { Locator, Page } from "playwright"

/** Поля канвы (AXIS_MARGIN / AXIS_PLAIN_MARGIN в GTrackView.vue) — только для гипотезы поиска. */
const PLOT_LEFT = 46
const PLOT_RIGHT = 8
/** Шаг сканирования по вертикали: заведомо меньше радиуса попадания (8 px), чтобы не проскочить. */
const SCAN_STEP_PX = 5
/** Порог, после которого жест считается драгом, а не кликом (DRAG_THRESHOLD_PX в GTrackView.vue). */
const DRAG_THRESHOLD_PX = 3

export interface VertexHit {
  /** Координаты в системе канвы (CSS-пиксели от её левого верхнего угла). */
  readonly x: number
  readonly y: number
  /** Что показала подсказка приложения в момент захвата — время и базовая частота этой вершины. */
  readonly timeLabel: string
  readonly baseLabel: string
}

export interface LaneGeometry {
  readonly durationSec: number
}

/**
 * Длительность дорожки ПО ФАЙЛУ — сумма длительностей точек первого голоса. Окно на открытии равно
 * всему треку, поэтому это и есть масштаб оси времени.
 *
 * Зачем считать, а не задавать числом. Числом и задавали: `durationSec: 60` — верно для маленькой
 * фикстуры и втрое-в двадцать пять раз мимо на корпусе (1494 с). Гипотеза колонки при таком промахе
 * не срабатывает НИКОГДА, и каждый захват уходит в полный обход канвы: T-11 стоил 240 с, T-12 —
 * 1200 с, и в этом простое, между прочим, вызревала находка F-0026. Тест, который молча работает не
 * тем способом, каким задуман, — это не медленный тест, а другой тест.
 */
export async function laneDurationSecFromFile(aFixturePath: string): Promise<number> {
  const { readFile } = await import("node:fs/promises")
  const xml = await readFile(aFixturePath, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  const total = [...voice.matchAll(/<entry\b[^>]*\bduration="(-?[\d.]+)"/gu)]
    .reduce((aSum, aMatch) => aSum + Math.max(0, Number(aMatch[1])), 0)
  if (!Number.isFinite(total) || total <= 0) {
    throw new Error(`canvas-drag: не удалось прочитать длительность дорожки из ${aFixturePath}`)
  }
  return total
}

/** Канвы графиков трека, сверху вниз, в порядке отрисовки. */
export const laneCanvases = (aPage: Page): Locator => aPage.locator("canvas.gtrack-view__canvas")

/** Пиксель по времени — гипотеза поиска, не истина: подтверждает попадание приложение. */
const timeToX = (aTimeSec: number, aDurationSec: number, aWidth: number): number => {
  const plotW = Math.max(1, aWidth - PLOT_LEFT - PLOT_RIGHT)
  const fraction = aDurationSec <= 0 ? 0 : aTimeSec / aDurationSec
  return PLOT_LEFT + fraction * plotW
}

/** Обратно: в какую точку времени попадёт пиксель — нужно, чтобы прицелиться в цель драга. */
export const xToTime = (aX: number, aDurationSec: number, aWidth: number): number => {
  const plotW = Math.max(1, aWidth - PLOT_LEFT - PLOT_RIGHT)
  return ((aX - PLOT_LEFT) / plotW) * aDurationSec
}

/** Текст подсказки приложения (телепортируется в body), или "" если её нет. */
const tooltipRows = async (aPage: Page): Promise<string[]> => {
  const tip = aPage.locator("div.app-tooltip").first()
  if (await tip.count() === 0 || !(await tip.isVisible().catch(() => false))) return []
  const text = await tip.innerText().catch(() => "")
  return text.split("\n").map((aLine) => aLine.trim()).filter((aLine) => aLine !== "")
}

/** Стоит ли курсор сейчас НА вершине — по классу, который канва выставляет сама. */
const overVertex = async (aCanvas: Locator): Promise<boolean> => {
  const cls = await aCanvas.getAttribute("class").catch(() => null)
  return cls !== null && cls.includes("gtrack-view__canvas--point")
}

/**
 * Найти вершину с временем `aTimeSec`: встать в вычисленную колонку и просканировать её мышью,
 * пока приложение не скажет «ты на вершине». `aExpectTimeLabel` (если задан) сверяется с подсказкой,
 * так что захват НЕ ТОЙ точки не пройдёт молча.
 */
export async function findVertex(
  aPage: Page,
  aCanvas: Locator,
  aTimeSec: number,
  aGeometry: LaneGeometry,
  aExpectTimeLabel?: string,
): Promise<VertexHit | null> {
  const box = await aCanvas.boundingBox()
  if (box === null) return null
  // Сбрасываем наведение: после предыдущего жеста курсор мог остаться на вершине, и первая же
  // проверка класса дала бы ложное попадание не в ту точку.
  await aPage.mouse.move(box.x + 2, box.y + 2)

  const probeColumn = async (aX: number): Promise<VertexHit | null> => {
    if (aX < PLOT_LEFT || aX > box.width - PLOT_RIGHT) return null
    for (let y = 2; y < box.height - 2; y += SCAN_STEP_PX) {
      await aPage.mouse.move(box.x + aX, box.y + y)
      if (!(await overVertex(aCanvas))) continue
      const rows = await tooltipRows(aPage)
      const timeLabel = rows.find((aRow) => /\d+:\d\d/.test(aRow)) ?? ""
      const baseLabel = rows.find((aRow) => aRow.includes("Hz")) ?? ""
      if (aExpectTimeLabel !== undefined && !rows.some((aRow) => aRow.includes(aExpectTimeLabel))) continue
      return { x: aX, y, timeLabel, baseLabel }
    }
    return null
  }

  // 1) Колонка по времени — гипотеза, дешёвая и почти всегда верная.
  const baseX = timeToX(aTimeSec, aGeometry.durationSec, box.width)
  for (const dx of [0, -3, 3, -6, 6, -9, 9]) {
    const hit = await probeColumn(baseX + dx)
    if (hit !== null) return hit
  }

  // 2) Промах — полный обход канвы. Ось значений после Ctrl-драга получает запас (GT10.39), точка
  // уезжает по вертикали, а при желании и по горизонтали; арифметике здесь верить нельзя, и обход
  // спрашивает у приложения напрямую. Медленно, зато не врёт.
  const hits: VertexHit[] = []
  for (let x = PLOT_LEFT; x <= box.width - PLOT_RIGHT; x += 6) {
    const hit = await probeColumn(x)
    if (hit !== null) hits.push(hit)
  }
  if (hits.length === 0) return null
  // Из найденных берём ближайшую к ожидаемой колонке — это и есть искомое время.
  return hits.reduce((aBest, aHit) => (Math.abs(aHit.x - baseX) < Math.abs(aBest.x - baseX) ? aHit : aBest))
}

/**
 * Протащить захваченную вершину к времени `aTargetSec`, по желанию меняя значение (сдвиг по y).
 *
 * Драг идёт под УДЕРЖИВАЕМЫМ Ctrl: без модификатора нажатие на вершину — это не драг, а клик
 * (onPointerDown в GTrackView.vue открывает драг только под Ctrl/Meta/Shift; голое нажатие уходит в
 * onClick — инспектор точки или перемотка). Shift тоже открыл бы драг, но он же на отпускании
 * делает выбор диапазона, поэтому берём именно Ctrl.
 *
 * Движение идёт НЕСКОЛЬКИМИ шагами: один прыжок не воспроизводит настоящий драг — приложение
 * пересчитывает индекс точки на каждом pointermove, и вся суть режима «через соседа» именно в этом.
 */
export async function dragVertexToTime(
  aPage: Page,
  aCanvas: Locator,
  aHit: VertexHit,
  aTargetSec: number,
  aGeometry: LaneGeometry,
  aOptions: { readonly dy?: number; readonly steps?: number } = {},
): Promise<void> {
  const box = await aCanvas.boundingBox()
  if (box === null) throw new Error("canvas-drag: канва без геометрии")
  const targetX = timeToX(aTargetSec, aGeometry.durationSec, box.width)
  const targetY = aHit.y + (aOptions.dy ?? 0)
  const steps = Math.max(2, aOptions.steps ?? 8)

  await aPage.mouse.move(box.x + aHit.x, box.y + aHit.y)
  await aPage.keyboard.down("ControlOrMeta")
  try {
    await aPage.mouse.down()
    // Первый шаг обязан превысить порог клика, иначе жест закроется как клик.
    const firstX = aHit.x + Math.sign(targetX - aHit.x || 1) * (DRAG_THRESHOLD_PX + 2)
    await aPage.mouse.move(box.x + firstX, box.y + aHit.y)
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps
      await aPage.mouse.move(box.x + (firstX + (targetX - firstX) * t), box.y + (aHit.y + (targetY - aHit.y) * t))
    }
    await aPage.mouse.up()
  } finally {
    await aPage.keyboard.up("ControlOrMeta")
  }
}

/** Драг одним вызовом: найти вершину по времени и утащить её к другому времени. */
export async function dragVertex(
  aPage: Page,
  aCanvas: Locator,
  aFromSec: number,
  aToSec: number,
  aGeometry: LaneGeometry,
  aOptions: { readonly dy?: number; readonly steps?: number; readonly expectTimeLabel?: string } = {},
): Promise<VertexHit> {
  const hit = await findVertex(aPage, aCanvas, aFromSec, aGeometry, aOptions.expectTimeLabel)
  if (hit === null) throw new Error(`canvas-drag: вершина на ${aFromSec}s не найдена`)
  await dragVertexToTime(aPage, aCanvas, hit, aToSec, aGeometry, aOptions)
  return hit
}
