// SK2.1 (план seek-any-graph) — ЗАМОК находки F-0040: клик по ЛЮБОМУ графику времени перемещает
// позицию проигрывателя, в любом состоянии транспорта.
//
// ЧТО ИМЕННО СТЕРЕЖЁТСЯ. Все графики вкладки «Треки» отдают один и тот же @seek="handleSeek";
// различаются они одним пропом: кривые дорожек и соло-подрожки смонтированы с seekable=true, а
// общая волна (TracksPanel.vue:579) и общий спектр (:698) — с seekable=canSeek, который до первой
// загрузки файла движком ложен. Вторая сторона той же дыры — ПУСТАЯ дорожка: GTrackView.onClick
// выходит на !hasData раньше, чем доходит до перемотки (SK-D4).
//
// Проба НИЧЕГО НЕ ЗАПУСКАЕТ: файл открыт, транспорт в простое — ровно то состояние, про которое
// владелец сказал «клик должен срабатывать в любом состоянии, в том числе и сразу после открытия
// файла» (2026-08-22).
//
// КАК МЕРЯЕТСЯ. Позиция читается из поля «Позиция» статус-бара — того самого, что видит владелец.
// Строка разбирается НАСТОЯЩЕЙ parseTime из ui: своя копия разбора — это вторая, расходящаяся
// реализация, на которой уже дважды получались уверенные неверные диагнозы. Разбор одним вызовом
// покрывает все шесть форматов: у двоеточных парсинг идёт справа налево одинаково, у секундных это
// просто число.
//
// ПЕРЕД КАЖДЫМ КЛИКОМ позиция сбрасывается ЯВНО в заведомо другое место, и сам сброс проверяется
// (SK-D6): проверка после действия ничего не значит, если ожидаемое состояние было истинным ДО него.
// Каждая поверхность проходит два круга с разных концов оси — «попало случайно» так не проходит.
//
// ГОТОВНОСТЬ ГРАФИКА (SK-D8). Гейт в обработчиках ДВОЙНОЙ: seekable И наличие данных
// (hasAudio в WaveformView, hasAnalysis в SpectrogramView). Вторую половину план не снимает, поэтому
// проба кликает только по ОТРИСОВАННОМУ графику: ждёт исчезновения спиннера подготовки и непустых
// пикселей канвы. Без этого краснота и зелень мигали бы от гонки с подготовкой анализа.
//
// НА НЫНЕШНЕМ КОДЕ (до SK2.2/SK2.3) проба обязана падать ровно на общей волне, общем спектре и
// пустой дорожке — и быть зелёной на кривой и соло-подрожках. После починки зелено всё.
//
// Последним разделом идут СОСЕДНИЕ жесты кривой (клик по вершине открывает её диалог; Ctrl- и
// Shift-клик не перематывают): SK2.3 переставляет гейт hasData ровно в том обработчике, мимо
// которого они ходят, — починка одной стороны не должна тихо ломать соседнюю.
//
// Запуск: node src/probe-seek-any-graph.ts [--headed]   (нужен свежий `bun run build` в MindWaveCore/ui)
import { chromium, type Locator, type Page } from "playwright"

import { parseTime } from "../../../GnauralCore/ui/composables/time-format.ts"
import { preloadFixture } from "./app-driver.ts"
import { findVertex, laneDurationSecFromFile } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3379)

/** Доля ширины канвы, куда кликаем в каждом круге, и точка сброса перед ним (доля длительности). */
const ROUNDS = [
  { name: "круг A", resetFraction: 0, clickFraction: 0.7 },
  { name: "круг B", resetFraction: 1, clickFraction: 0.25 },
] as const

/**
 * Допуск попадания — доля длительности. Клик адресует ШИРИНУ канвы, а ось времени занимает её без
 * полей осей (~46 px слева, ~8 справа на ~1400 px), поэтому предсказание «доля ширины = доля
 * времени» врёт на единицы процентов. Считать поля здесь — снова заводить вторую геометрию;
 * достаточно допуска заведомо шире этой ошибки и заведомо уже, чем расстояние между кругами.
 */
const TOLERANCE_FRACTION = 0.1

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}

interface Surface {
  /** Имя для отчёта — им же в ledger записывается, что именно красное. */
  readonly title: string
  /** Корень графика: у него ждём спиннер подготовки и по нему находим канву. */
  readonly root: Locator
  readonly canvasSelector: string
  /** Кривая дорожки: у неё есть хит-тест вершин, клик по вершине открывает диалог, а не перематывает. */
  readonly hasVertices: boolean
}

const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

/** Секунды из строки статус-бара. Формат определяется её же видом — разбирает НАСТОЯЩАЯ parseTime. */
const secFromText = (aText: string): number => parseTime(aText.trim(), aText.includes(":") ? "hms" : "sec")

const positionInput = (aPage: Page): Locator => aPage.locator(".track-status-bar__input input").first()

const readPositionSec = async (aPage: Page): Promise<number> =>
  secFromText(await positionInput(aPage).inputValue())

const readDurationSec = async (aPage: Page): Promise<number> =>
  secFromText(await aPage.locator(".track-status-bar__duration").first().innerText())

/** Сброс позиции ПУТЁМ САМОГО ПРИЛОЖЕНИЯ: поле «Позиция» коммитит по Enter (blur -> commit). */
async function setPositionSec(aPage: Page, aSec: number): Promise<void> {
  const input = positionInput(aPage)
  await input.click()
  await input.fill(String(Math.round(aSec * 1000) / 1000))
  await input.press("Enter")
  await sleep(250)
}

/** Нарисована ли канва вообще (разреженная выборка: однотонная канва = ещё не рисовали). */
const canvasDrawn = async (aCanvas: Locator): Promise<boolean> =>
  await aCanvas.evaluate((aEl) => {
    const canvas = aEl as HTMLCanvasElement
    const ctx = canvas.getContext("2d")
    if (ctx === null || canvas.width === 0 || canvas.height === 0) return false
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const r0 = data[0] ?? 0
    const g0 = data[1] ?? 0
    const b0 = data[2] ?? 0
    for (let i = 4; i + 2 < data.length; i += 4 * 37) {
      if (Math.abs((data[i] ?? 0) - r0) > 8 || Math.abs((data[i + 1] ?? 0) - g0) > 8 || Math.abs((data[i + 2] ?? 0) - b0) > 8) {
        return true
      }
    }
    return false
  })

/**
 * Ждать, пока по графику вообще ЕСТЬ смысл кликать (SK-D8): канва в DOM, спиннер подготовки ушёл,
 * пиксели нарисованы. Возвращает false, если не дождались, — это отдельная строка отчёта, а не
 * молчаливый пропуск.
 */
async function waitGraphReady(aSurface: Surface, aTimeoutMs = 120_000): Promise<boolean> {
  const canvas = aSurface.root.locator(aSurface.canvasSelector).first()
  try {
    await canvas.waitFor({ timeout: aTimeoutMs })
  } catch {
    return false
  }
  // Жест адресует ВЬЮПОРТ: без прокрутки mouse.* уходит мимо графика, и проба рапортует «не двигается».
  await canvas.scrollIntoViewIfNeeded().catch(() => undefined)
  const deadline = Date.now() + aTimeoutMs
  while (Date.now() < deadline) {
    const preparing = await aSurface.root.locator(".spectrogram-view__loading").count()
    const box = await canvas.boundingBox()
    if (preparing === 0 && box !== null && box.width > 20 && box.height > 20 && await canvasDrawn(canvas)) {
      return true
    }
    await sleep(500)
  }
  return false
}

/**
 * Точка клика, заведомо НЕ на вершине. Где вершина — решает хит-тест САМОГО приложения: над вершиной
 * канва получает класс gtrack-view__canvas--point. Своя арифметика попадания была бы той же второй
 * реализацией, что и разбор времени.
 */
async function clickPoint(
  aPage: Page,
  aCanvas: Locator,
  aFraction: number,
  aHasVertices: boolean,
): Promise<{ readonly x: number; readonly y: number }> {
  const box = await aCanvas.boundingBox()
  if (box === null) throw new Error("канва без геометрии")
  const x = box.width * aFraction
  if (!aHasVertices) return { x, y: box.height * 0.5 }
  for (const share of [0.5, 0.28, 0.72, 0.14, 0.86]) {
    const y = box.height * share
    await aPage.mouse.move(box.x + x, box.y + y)
    await sleep(80)
    const cls = (await aCanvas.getAttribute("class")) ?? ""
    if (!cls.includes("gtrack-view__canvas--point")) return { x, y }
  }
  return { x, y: box.height * 0.5 }
}

/** Диалог точки, если клик всё же попал в вершину: закрыть и сказать об этом (молча — нельзя). */
async function closeStrayDialog(aPage: Page): Promise<boolean> {
  if ((await aPage.locator(".q-dialog").count()) === 0) return false
  await aPage.keyboard.press("Escape")
  await sleep(300)
  return true
}

const sandbox = await startSandboxServer({ port: PORT })
const fixture = sandbox.fixturePaths[0]
if (fixture === undefined) throw new Error("нет фикстур в песочнице")

const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(800)
  await preloadFixture(page, fixture)
  await page.locator(".track-status-bar").waitFor({ timeout: 60_000 })
  await page.locator("canvas.gtrack-view__canvas").first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(1500)

  const durationSec = await readDurationSec(page)
  info(`фикстура: ${fixture}`)
  info(`длительность по статус-бару: ${durationSec} с`)
  check("статус-бар знает длительность", Number.isFinite(durationSec) && durationSec > 0, `${durationSec} с`)

  // --- подготовка поверхностей ---------------------------------------------------------------
  // 1) Соло-подрожки первой дорожки: каретка в баре дорожки -> чипы «Волна» и «Спектр» (обе части
  //    вместе дают soloMode='both', размещение по умолчанию — отдельным графиком ниже).
  await page.locator(".tracks-panel__gtrack-header .lane-view__caret").first().click()
  const menu = page.locator(".lane-view__menu")
  await menu.waitFor({ timeout: 15_000 })
  // Чип — это q-btn, его текст лежит во вложенном span, поэтому :text-is по самому чипу не находит
  // ничего; фильтр по полному тексту элемента заодно отсекает третий чип «Волна+Спектр».
  for (const label of ["Волна", "Спектр"]) {
    await menu.locator(".lane-view__chip").filter({ hasText: new RegExp(`^${label}$`, "u") }).first().click()
    await sleep(300)
  }
  await page.keyboard.press("Escape")
  await sleep(500)

  // 2) ПУСТАЯ дорожка (SK-D4): кнопка «+ gtrack-дорожка» добавляет дорожку БЕЗ голосов.
  const lanesBefore = await page.locator("[data-gtrack-lane]").count()
  await page.locator('button[aria-label="gtrack-дорожка"]').first().click()
  await sleep(800)
  const lanesAfter = await page.locator("[data-gtrack-lane]").count()
  check("пустая дорожка добавлена", lanesAfter === lanesBefore + 1, `дорожек было ${lanesBefore}, стало ${lanesAfter}`)

  // 3) Каналы общих стопок — сколько их на самом деле, столько и кликаем.
  const channelsOf = async (aKind: string): Promise<string[]> =>
    await page.evaluate((aSel) =>
      [...document.querySelectorAll<HTMLElement>(`[data-track-kind="${aSel}"]`)]
        .map((aEl) => aEl.dataset.trackChannel ?? "?"), aKind)
  const waveChannels = await channelsOf("waveform")
  const spectrumChannels = await channelsOf("spectrogram")
  info(`каналов общей волны: ${waveChannels.length} [${waveChannels.join(", ")}], общего спектра: ${spectrumChannels.length} [${spectrumChannels.join(", ")}]`)

  const surfaces: Surface[] = [
    {
      title: "кривая дорожки",
      root: page.locator("[data-gtrack-lane]").first(),
      canvasSelector: "canvas.gtrack-view__canvas",
      hasVertices: true,
    },
    {
      title: "соло-подрожка «волна»",
      root: page.locator(".tracks-panel__sublane .waveform-view").first(),
      canvasSelector: "canvas.waveform-view__canvas",
      hasVertices: false,
    },
    {
      title: "соло-подрожка «спектр»",
      root: page.locator(".tracks-panel__sublane .spectrogram-view").first(),
      canvasSelector: "canvas.spectrogram-view__canvas",
      hasVertices: false,
    },
    ...waveChannels.map((aCh) => ({
      title: `общая волна, канал ${aCh}`,
      root: page.locator(`[data-track-kind="waveform"][data-track-channel="${aCh}"]`),
      canvasSelector: "canvas.waveform-view__canvas",
      hasVertices: false,
    })),
    ...spectrumChannels.map((aCh) => ({
      title: `общий спектр, канал ${aCh}`,
      root: page.locator(`[data-track-kind="spectrogram"][data-track-channel="${aCh}"]`),
      canvasSelector: "canvas.spectrogram-view__canvas",
      hasVertices: false,
    })),
    {
      title: "пустая дорожка (без голосов)",
      root: page.locator("[data-gtrack-lane]").last(),
      canvasSelector: "canvas.gtrack-view__canvas",
      hasVertices: true,
    },
  ]

  // --- сам замок -------------------------------------------------------------------------------
  const tolerance = durationSec * TOLERANCE_FRACTION
  for (const surface of surfaces) {
    say("")
    say(`── ${surface.title}`)
    if (!(await waitGraphReady(surface))) {
      check(`${surface.title}: график отрисован`, false, "не дождались готовности (канва/спиннер/пиксели)")
      continue
    }
    const canvas = surface.root.locator(surface.canvasSelector).first()
    // Диагностика, а не проверка: значение пропа видно в DOM классом --seekable. Она объясняет,
    // ПОЧЕМУ поверхность красная (проп или гейт данных), но вердикт выносит только позиция.
    const cls = (await canvas.getAttribute("class")) ?? ""
    info(`проп seekable в DOM: ${cls.includes("--seekable") ? "true" : "false"}`)

    for (const round of ROUNDS) {
      const resetSec = durationSec * round.resetFraction
      await setPositionSec(page, resetSec)
      const afterReset = await readPositionSec(page)
      if (Math.abs(afterReset - resetSec) > tolerance) {
        check(`${surface.title} / ${round.name}: сброс позиции`, false,
          `просили ${resetSec.toFixed(2)} с, поле показывает ${afterReset.toFixed(2)} с`)
        continue
      }

      const point = await clickPoint(page, canvas, round.clickFraction, surface.hasVertices)
      await canvas.click({ position: point })
      await sleep(400)
      if (await closeStrayDialog(page)) {
        info(`${round.name}: клик попал в вершину — диалог закрыт, круг переигран ниже по вертикали`)
        const retry = await clickPoint(page, canvas, round.clickFraction, surface.hasVertices)
        await canvas.click({ position: { x: retry.x, y: retry.y } })
        await sleep(400)
        await closeStrayDialog(page)
      }

      const got = await readPositionSec(page)
      const expected = durationSec * round.clickFraction
      const ok = Math.abs(got - expected) <= tolerance
      check(
        `${surface.title} / ${round.name}: клик перематывает`,
        ok,
        `сброс ${afterReset.toFixed(2)} с -> клик на ${(round.clickFraction * 100).toFixed(0)}% -> поле ${got.toFixed(2)} с (ждали ~${expected.toFixed(2)} ± ${tolerance.toFixed(2)})`,
      )
    }
  }

  // --- соседние жесты кривой ---------------------------------------------------------------
  // SK2.3 переставляет гейт hasData внутри GTrackView.onClick, а мимо этого гейта ходят два других
  // жеста: клик по вершине (диалог точки) и клик с модификатором (редактирование, не перемотка).
  // Замок обязан держать и их — иначе починка одной стороны тихо ломает соседнюю.
  say("")
  say("── соседние жесты кривой")
  // Модификаторы — на ПУСТОЙ дорожке: там нет ни вершин, ни кривых, поэтому жест заведомо ничего не
  // правит в расписании, а правило то же самое — Ctrl/Shift-клик не перематывает.
  const emptyCanvas = page.locator("[data-gtrack-lane]").last().locator("canvas.gtrack-view__canvas").first()
  await emptyCanvas.scrollIntoViewIfNeeded()
  for (const modifier of ["Control", "Shift"] as const) {
    await setPositionSec(page, 0)
    const before = await readPositionSec(page)
    const box = await emptyCanvas.boundingBox()
    if (box === null) {
      check(`${modifier}-клик по графику НЕ перематывает`, false, "канва без геометрии")
      continue
    }
    await emptyCanvas.click({ position: { x: box.width * 0.65, y: box.height * 0.5 }, modifiers: [modifier] })
    await sleep(400)
    const after = await readPositionSec(page)
    check(`${modifier}-клик по графику НЕ перематывает`, Math.abs(after - before) <= 0.01, `${before.toFixed(2)} -> ${after.toFixed(2)}`)
  }

  // Клик по вершине идёт ПОСЛЕДНИМ: он открывает панель «Параметры точки» (PI2.3 — это @panel, а не
  // q-dialog), а та занимает место в доке и сдвигает геометрию остальных графиков.
  const laneCanvas = page.locator("[data-gtrack-lane]").first().locator("canvas.gtrack-view__canvas").first()
  await laneCanvas.scrollIntoViewIfNeeded()
  await setPositionSec(page, 0)
  const beforeVertex = await readPositionSec(page)
  const panelsBefore = await page.locator(".point-inspector-panel").count()
  // Где вершина — снова решает приложение (findVertex сканирует колонку и ждёт класса --point).
  const geometry = { durationSec: await laneDurationSecFromFile(fixture) }
  const vertex = await findVertex(page, laneCanvas, geometry.durationSec * 0.5, geometry)
  if (vertex === null) {
    check("клик по вершине открывает «Параметры точки»", false, "вершина не найдена — проверка не выполнена")
  } else {
    await laneCanvas.click({ position: { x: vertex.x, y: vertex.y } })
    await sleep(900)
    const panelsAfter = await page.locator(".point-inspector-panel").count()
    const posAfterVertex = await readPositionSec(page)
    check(
      "клик по вершине открывает «Параметры точки» и НЕ перематывает",
      panelsAfter > panelsBefore && Math.abs(posAfterVertex - beforeVertex) <= 0.01,
      `вершина ${vertex.timeLabel || "(без подписи)"}, панелей ${panelsBefore} -> ${panelsAfter}, позиция ${beforeVertex.toFixed(2)} -> ${posAfterVertex.toFixed(2)}`,
    )
  }

  say("")
  say(`ИТОГО: ${failures === 0 ? "все поверхности перематывают, соседние жесты целы" : `не прошло проверок: ${failures}`}`)
} finally {
  await browser.close()
  await sandbox.stop()
}

process.exit(failures === 0 ? 0 : 1)
