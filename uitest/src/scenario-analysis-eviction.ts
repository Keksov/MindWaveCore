// Замок F-0107 (план docs/file-switch-render, шаг SWR3.3, гвард QA-I84): график на экране не теряет свой
// анализ — пределы памяти сессии не вытесняют анализы показанного файла.
//
// Находка (владелец 2026-10-27): «Сейчас на экране в одном из голосов спектра видно сообщениея no active
// analysis; send spectrogram:open first». Два пути к одной ошибке:
//   — у файла длиннее ~71 минуты четыре графика спектра, каждый был отдельным анализом со своей копией
//     звука (778 МБ на 73 минуты), и предел сессии 3 ГБ держал три: четвёртое открытие вытесняло один из
//     графиков ЭТОГО ЖЕ файла (SWR3.1 — одна копия на файл, SWR3.2 — предел считает её один раз);
//   — после SWR1.2 рендер брошенного файла кончается позже, чем нарисован показанный, и его анализы,
//     зарегистрированные самыми свежими, вытесняли графики показанного по пределу шести (SWR3.2 —
//     анализ стар, как его открытие).
// Вытесненный график узнаёт об этом на следующем запросе тайла — смена размера окна заставляет все
// графики попросить тайлы заново, и тогда на месте спектра появляется ошибка.
//
// МЕРА (SWR-D15). Главный признак — ответ сервера «no active analysis» в сокете страницы: у графика,
// который сам ничего не рисует (анализ панели, волна поверх анализа спектра), ошибка на экран не выходит
// — первый прогон этого сценария так и нашёл третий путь (позднее тёплое попадание второго открытия
// брошенного графика, SWR-D14), при чистой странице. Текст страницы проверяется тоже.
//   [ДЛИННЫЙ] спокойное открытие файла 4500 с с двумя голосами рисуется (контроль: иначе дальше нечего
//       мерить); после смены размера окна «no active analysis» нет ни в сокете, ни на странице; в следе нет
//       вытеснения анализа этого файла;
//   [БРОШЕННЫЕ] A1, A2, A3 (2400 с: рендер — секунды) и C (60 с) подряд через 0.3 с; C нарисован РАНЬШЕ
//       окончания рендеров брошенных (иначе поздней регистрации не было бы — проверка прошла бы без
//       события); после окончания всех трёх и затишья следа — смена размера окна: у C нет «no active
//       analysis», C по-прежнему нарисован, в следе нет вытеснения анализа C, а вытеснения анализов
//       брошенных — есть (предел шести сработал: давление было). С editor-tabs ET4.1 брошенные — фоновые
//       вкладки, их анализы освобождает уход в фон (`release-file`): контроль засчитывает освобождение.
//
// Частоты сдвинуты на случайную долю герца на прогон, имена — с отметкой прогона: рендер всегда свой,
// строки следа своих файлов отличимы от чужих (след хоста общий, AGENTS.md).
//
// Память: на коде ДО исправления воркер держит до ~2.4 ГБ (три копии по ~794 МБ) — перед прогоном
// сверить свободную память.
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-analysis-eviction.ts [--headed]
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"
import { createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3407)
/** Четыре анализа по 4500 × 44100 × 4 = 794 МБ — 3.18 ГБ, больше предела 3 ГБ, если копия у каждого своя. */
const HUGE_SEC = 4500
/** Брошенные: рендер — секунды, заметно дольше, чем рисуется C. */
const LONG_SEC = 2400
const SHORT_SEC = 60
const CLICK_GAP_MS = 300
const DRAW_CEILING_MS = 60_000
const RENDER_END_CEILING_MS = 120_000
/** Затишье следа после окончания рендеров брошенных: их открытия и вытеснения успели пройти. */
const QUIET_MS = 4_000
/** После смены размера окна — время на запросы тайлов всех графиков. */
const AFTER_RESIZE_MS = 8_000
const POLL_MS = 200
const DRAWN_COLORS = 40
const NO_ANALYSIS = "no active analysis"
const noisy = (aText: string): boolean => aText.includes("willReadFrequently")

const say = (aText: string): void => console.log(aText)
const runMark = `${Date.now().toString(36)}`
const freqShift = Math.round(Math.random() * 500) / 100
let seed = 0
const scheduleXml = (aTitle: string, aSec: number): string => {
  seed += 1
  const half = Math.round(aSec / 2)
  const voices = [0, 1].map((aIndex) => `  <voice>
    <id>${aIndex}</id>
    <type>0</type>
    <description>${aTitle} v${aIndex}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="${half}" basefreq="${100 + seed * 7 + aIndex * 30 + freqShift}" beatfreq="${4 + aIndex}" volume_left="0.5" volume_right="0.5"/>
      <entry duration="${half}" basefreq="${130 + seed * 7 + aIndex * 30 + freqShift}" beatfreq="${6 + aIndex}" volume_left="0.5" volume_right="0.5"/>
    </entries>
  </voice>`).join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${aTitle}</title>
  <author>uitest analysis-eviction</author>
  <schedule_description>F-0107 lock</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

interface GraphState {
  readonly displayFilePath: string | null
  readonly waves: number
  readonly spectra: number
  readonly waveColors: number[]
  readonly spectrumColors: number[]
  /** Тексты ошибок графиков спектра на странице. */
  readonly graphErrors: string[]
  /** «no active analysis» где угодно в тексте страницы. */
  readonly noAnalysisOnPage: boolean
}

const graphState = async (aPage: Page): Promise<GraphState> =>
  await aPage.evaluate((aNeedle) => {
    type Store = { displayFilePath: string | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    const store = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")
    const colors = (aCanvas: HTMLCanvasElement): number => {
      const ctx = aCanvas.getContext("2d")
      if (ctx === null || aCanvas.width === 0 || aCanvas.height === 0) return -1
      const data = ctx.getImageData(0, 0, aCanvas.width, aCanvas.height).data
      const seen = new Set<number>()
      for (let i = 0; i < data.length; i += 16) seen.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)
      return seen.size
    }
    const waves = [...document.querySelectorAll<HTMLCanvasElement>(".waveform-view__canvas")]
    const spectra = [...document.querySelectorAll<HTMLCanvasElement>(".spectrogram-view__canvas")]
    return {
      displayFilePath: store?.displayFilePath ?? null,
      waves: waves.length,
      spectra: spectra.length,
      waveColors: waves.map(colors),
      spectrumColors: spectra.map(colors),
      graphErrors: [...document.querySelectorAll(".spectrogram-view__error")].map((aEl) => (aEl.textContent ?? "").trim()),
      noAnalysisOnPage: document.body.innerText.includes(aNeedle),
    }
  }, NO_ANALYSIS)

const drawn = (aState: GraphState, aPath: string): boolean =>
  aState.displayFilePath === aPath &&
  aState.waves > 0 && aState.spectra > 0 &&
  aState.waveColors.every((aCount) => aCount >= 3) &&
  aState.spectrumColors.every((aCount) => aCount >= DRAWN_COLORS)

const brief = (aState: GraphState): string =>
  `file=${aState.displayFilePath?.split(/[\\/]/u).pop() ?? "null"} wave=${aState.waves}[${aState.waveColors.join(",")}] ` +
  `spec=${aState.spectra}[${aState.spectrumColors.join(",")}] errors=${JSON.stringify(aState.graphErrors)} ` +
  `noAnalysisOnPage=${aState.noAnalysisOnPage}`

const select = async (aPage: Page, aPath: string): Promise<void> => {
  await aPage.evaluate((aP) => {
    type Store = { selectExternalPath(aPath: string, aKind: string): void }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.selectExternalPath(aP, "gnaural")
  }, aPath)
}

const stemOf = (aPath: string): string => aPath.split(/[\\/]/u).pop()!.replace(/\.gnaural$/u, "")

const trailCursor = createUiDiagCursor(uiDiagTrail)
const lineTime = (aLine: string): number => Date.parse(aLine.slice(0, aLine.indexOf(" ")))
/** Строки окончания рендера своих файлов (`wav … файл=<имя>-…`), вытеснения и открытия этого прогона. */
const renderEnds = new Map<string, { readonly line: string; readonly at: number }>()
const evictions: string[] = []
/** editor-tabs ET4.1: «освобождено» — уход вкладки в фон освобождает анализы её файла (ET1.2 `release-file`). */
const releases: string[] = []
let lastOpenAt = 0
const pumpTrail = async (aStems: readonly string[]): Promise<void> => {
  for (const line of await trailCursor.take()) {
    if (line.includes("server | analysis evicted ")) evictions.push(line)
    if (line.includes("server | file released ")) releases.push(line)
    if (line.includes("server | open ")) lastOpenAt = Date.now()
    if (!line.includes("server | wav ")) continue
    for (const stem of aStems) {
      if (line.includes(`файл=${stem}-`) && !renderEnds.has(stem)) renderEnds.set(stem, { line, at: lineTime(line) })
    }
  }
}
const evictionsOf = (aStem: string): string[] => evictions.filter((aLine) => aLine.includes(`file=${aStem}.gnaural`))
const releasesOf = (aStem: string): string[] => releases.filter((aLine) => aLine.includes(`file=${aStem}.gnaural`))

const waitDrawn = async (aPage: Page, aPath: string, aStems: readonly string[]): Promise<{ state: GraphState; at: number | null }> => {
  const started = Date.now()
  let state = await graphState(aPage)
  while (!drawn(state, aPath) && Date.now() - started < DRAW_CEILING_MS) {
    await pumpTrail(aStems)
    await new Promise((aResolve) => setTimeout(aResolve, POLL_MS))
    state = await graphState(aPage)
  }
  return { state, at: drawn(state, aPath) ? Date.now() : null }
}

/** Сменить размер окна и в течение AFTER_RESIZE_MS собрать худшее: любой снимок с ошибкой анализа. */
const resizeAndWatch = async (aPage: Page, aWidth: number, aStems: readonly string[]): Promise<{ last: GraphState; sawError: string | null }> => {
  await aPage.setViewportSize({ width: aWidth, height: 1000 })
  const started = Date.now()
  let sawError: string | null = null
  let last = await graphState(aPage)
  while (Date.now() - started < AFTER_RESIZE_MS) {
    await pumpTrail(aStems)
    if (sawError === null && (last.noAnalysisOnPage || last.graphErrors.some((aText) => aText.includes(NO_ANALYSIS)))) {
      sawError = `+${Date.now() - started} мс: ${brief(last)}`
    }
    await new Promise((aResolve) => setTimeout(aResolve, POLL_MS))
    last = await graphState(aPage)
  }
  return { last, sawError }
}

/**
 * Ответы сервера «no active analysis» из сокета страницы. Главный признак: ошибка тайла у графика,
 * который ничего не рисует сам (анализ панели, волна поверх анализа спектра), на экран не выходит —
 * так её и нашёл первый прогон этого сценария (вытеснен анализ панели C, страница чистая).
 */
const wsAnalysisErrors: { readonly at: number; readonly text: string }[] = []
const wsErrorsSince = (aFrom: number): string[] =>
  wsAnalysisErrors.filter((aE) => aE.at >= aFrom).map((aE) => aE.text)

let failures = 0
const check = (aOk: boolean, aWhat: string): void => {
  if (!aOk) failures += 1
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aWhat}`)
}

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `analysis-eviction-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  page.on("console", (aMsg) => {
    if ((aMsg.type() === "error" || aMsg.type() === "warning") && !noisy(aMsg.text())) say(`    [console.${aMsg.type()}] ${aMsg.text().slice(0, 300)}`)
  })
  page.on("pageerror", (aError) => say(`    [pageerror] ${String(aError).slice(0, 300)}`))
  page.on("websocket", (aWs) => {
    aWs.on("framereceived", (aFrame) => {
      const text = typeof aFrame.payload === "string" ? aFrame.payload : aFrame.payload.toString("utf8")
      if (text.includes("spectrogram:error") && text.includes(NO_ANALYSIS)) wsAnalysisErrors.push({ at: Date.now(), text: text.slice(0, 200) })
    })
  })
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await trailCursor.take() // отметка: дальше — только строки этого прогона

  // [ДЛИННЫЙ]
  const huge = join(sandbox.filesDir, `ae-huge-${runMark}.gnaural`)
  await writeFile(huge, scheduleXml("ae huge", HUGE_SEC), "utf8")
  await preloadFixture(page, huge)
  const hugeStarted = Date.now()
  const hugePhase = Date.now()
  const hugeDrawn = await waitDrawn(page, huge, [stemOf(huge)])
  check(
    hugeDrawn.at !== null,
    `[ДЛИННЫЙ] контроль: спокойное открытие файла ${HUGE_SEC} с нарисовано за ${Date.now() - hugeStarted} мс — ${brief(hugeDrawn.state)}`,
  )
  if (hugeDrawn.at === null) throw new Error("контроль не прошёл — дальше нечего мерить")
  const hugeAfter = await resizeAndWatch(page, 1200, [stemOf(huge)])
  check(
    hugeAfter.sawError === null && !hugeAfter.last.noAnalysisOnPage,
    `[ДЛИННЫЙ] после смены размера окна «${NO_ANALYSIS}» на странице нет` +
      (hugeAfter.sawError === null ? ` — ${brief(hugeAfter.last)}` : ` — ЕСТЬ: ${hugeAfter.sawError}`),
  )
  check(
    wsErrorsSince(hugePhase).length === 0,
    `[ДЛИННЫЙ] сервер ни разу не ответил «${NO_ANALYSIS}» (ответов: ${wsErrorsSince(hugePhase).length}` +
      `${wsErrorsSince(hugePhase).length === 0 ? "" : ` — ${wsErrorsSince(hugePhase)[0]}`})`,
  )
  check(
    evictionsOf(stemOf(huge)).length === 0,
    `[ДЛИННЫЙ] в следе нет вытеснения анализа показанного файла (вытеснений его: ${evictionsOf(stemOf(huge)).length}` +
      `${evictionsOf(stemOf(huge)).length === 0 ? "" : ` — ${evictionsOf(stemOf(huge))[0]!.slice(0, 200)}`})`,
  )

  // [БРОШЕННЫЕ]
  await page.setViewportSize({ width: 1600, height: 1000 })
  const longs = ["a1", "a2", "a3"].map((aName) => join(sandbox.filesDir, `ae-${aName}-${runMark}.gnaural`))
  const short = join(sandbox.filesDir, `ae-c-${runMark}.gnaural`)
  for (const file of longs) await writeFile(file, scheduleXml(`ae ${stemOf(file)}`, LONG_SEC), "utf8")
  await writeFile(short, scheduleXml(`ae ${stemOf(short)}`, SHORT_SEC), "utf8")
  const stems = [...longs, short].map(stemOf)
  const startedAt = Date.now()
  let shortShownAt = Number.POSITIVE_INFINITY
  for (const file of [...longs, short]) {
    if (file === short) shortShownAt = Date.now()
    await select(page, file)
    await new Promise((aResolve) => setTimeout(aResolve, CLICK_GAP_MS))
  }
  const shortDrawn = await waitDrawn(page, short, stems)
  check(shortDrawn.at !== null, `[БРОШЕННЫЕ] C нарисован${shortDrawn.at === null ? ` НЕ за ${DRAW_CEILING_MS} мс` : ` через ${shortDrawn.at - startedAt} мс после начала жеста`}`)

  const longStems = longs.map(stemOf)
  const waitStarted = Date.now()
  while (longStems.some((aStem) => !renderEnds.has(aStem)) && Date.now() - waitStarted < RENDER_END_CEILING_MS) {
    await new Promise((aResolve) => setTimeout(aResolve, 500))
    await pumpTrail(stems)
  }
  for (const stem of longStems) {
    const end = renderEnds.get(stem)
    say(`    ${stem}: ${end === undefined ? "строки окончания рендера НЕТ" : `+${end.at - startedAt} мс — ${end.line.slice(0, 150)}`}`)
  }
  const lateEnds = longStems.filter((aStem) => {
    const end = renderEnds.get(aStem)
    return end !== undefined && shortDrawn.at !== null && end.at > shortDrawn.at
  })
  check(
    lateEnds.length === longStems.length,
    `[БРОШЕННЫЕ] контроль: рендеры брошенных кончились ПОСЛЕ того, как нарисован C (${lateEnds.length} из ${longStems.length}) — поздняя регистрация была`,
  )
  // Затишье: открытия брошенных, их регистрация и вытеснения прошли.
  const quietStarted = Date.now()
  lastOpenAt = Date.now()
  while (Date.now() - lastOpenAt < QUIET_MS && Date.now() - quietStarted < 30_000) {
    await new Promise((aResolve) => setTimeout(aResolve, 300))
    await pumpTrail(stems)
  }
  const shortAfter = await resizeAndWatch(page, 1200, stems)
  check(
    shortAfter.sawError === null && drawn(shortAfter.last, short),
    `[БРОШЕННЫЕ] после окончания брошенных и смены размера окна у C нет «${NO_ANALYSIS}», C нарисован` +
      (shortAfter.sawError === null ? ` — ${brief(shortAfter.last)}` : ` — ЕСТЬ: ${shortAfter.sawError}`),
  )
  check(
    wsErrorsSince(shortShownAt).length === 0,
    `[БРОШЕННЫЕ] пока показан C, сервер ни разу не ответил «${NO_ANALYSIS}» (ответов: ${wsErrorsSince(shortShownAt).length}` +
      `${wsErrorsSince(shortShownAt).length === 0 ? "" : ` — ${wsErrorsSince(shortShownAt)[0]}`})`,
  )
  check(
    evictionsOf(stemOf(short)).length === 0,
    `[БРОШЕННЫЕ] в следе нет вытеснения анализа C (вытеснений C: ${evictionsOf(stemOf(short)).length}` +
      `${evictionsOf(stemOf(short)).length === 0 ? "" : ` — ${evictionsOf(stemOf(short))[0]!.slice(0, 200)}`})`,
  )
  // editor-tabs ET4.1 (ET-D4, «Модель и картинка»): брошенный файл — это фоновая вкладка, и её анализы
  // освобождаются уходом в фон (`release-file`, ET1.2); открытие, чей рендер кончился после освобождения,
  // анализ уже не регистрирует. Давление на предел шести поэтому снимает освобождение, а не вытеснение —
  // контроль «давление было» засчитывает то и другое: у КАЖДОГО брошенного файла есть строка освобождения
  // или вытеснения (до ET4.1 — только вытеснение).
  const abandonedEvictions = longStems.reduce((aSum, aStem) => aSum + evictionsOf(aStem).length, 0)
  const unreleased = longStems.filter((aStem) => releasesOf(aStem).length === 0 && evictionsOf(aStem).length === 0)
  check(
    unreleased.length === 0,
    `[БРОШЕННЫЕ] контроль: анализы брошенных отпущены — освобождением (строк ${longStems.reduce((aSum, aStem) => aSum + releasesOf(aStem).length, 0)}) ` +
      `или вытеснением (строк ${abandonedEvictions}; всего вытеснений ${evictions.length})` +
      (unreleased.length === 0 ? "" : ` — НЕ отпущены: ${unreleased.join(", ")}`),
  )
} finally {
  await browser.close()
  await sandbox.stop()
  say(`журнал сервера: ${sandbox.serverLogPath}`)
}
say(failures === 0 ? "ИТОГ: ПРОШЛО" : `ИТОГ: НЕ ПРОШЛО (${failures})`)
process.exit(failures === 0 ? 0 : 1)
