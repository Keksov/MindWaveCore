// Замок F-0106 (план docs/file-switch-render, шаг SWR2.1, гвард QA-I83): открытый файл получает свои
// графики, не дожидаясь брошенных; пока их нет, на их месте видно рендер или ошибку.
//
// Находка (владелец 2026-10-22): «если открыть файл и не дождавшись рендера волны и спектра быстро
// открыть второй файл, то перестаёт отображаться волна и спектр, хотя никаких ошибок при этом не
// отображается». Два дефекта под одной жалобой:
//   — клиент: заглушки «Рендер» снимал ответ на ПЕРЕКРЫТОЕ открытие — панель пустела без часов и без
//     ошибки, пока показанный файл ещё рендерился (SWR1.1);
//   — сервер: рендер WAV шёл внутри очереди сессии, и графики показанного файла ждали полного рендера
//     каждого открытого до него (SWR1.2). В следе владельца — около четырёх минут.
//
// МЕРА (SWR-D7 в объёме SWR-D9; пункты о приоритете idle, обрыве и кэше брошенного — замки editor-tabs):
//   [КОНТРОЛЬ] одиночное спокойное открытие длинного файла рисуется, и его рендер в следе настоящий
//       («render завершён файл=…»): без этого красный ниже мог бы значить сломанную сборку, а не гонку;
//   [ЖЕСТ] A1, A2, A3 (длинные: рендер — секунды-десятки секунд) и C (короткий: доли секунды) подряд
//       через 0.3 с тем же действием стора, что и диалог открытия (selectExternalPath);
//   [СЛЕПОТА] ни одного снимка, где показан C, а на месте графиков нет ни графика, ни часов, ни
//       заглушки, ни ошибки;
//   [ПОРЯДОК] графики C нарисованы РАНЬШЕ, чем в следе появилась строка окончания рендера A2 и A3 —
//       сравнивается порядок событий, а не секунды (риск плана «многоядерная машина»): длинный и
//       короткий рендеры разведены специально. Чтобы сравнение не прошло само собой, после «C нарисован»
//       строки окончания A2 и A3 ДОЖИДАЮТСЯ — и обязаны быть «render завершён файл=…» (F-0155): рендер был, и был
//       настоящий, а не взят из кэша.
//
// Частоты фикстур сдвинуты на случайную долю герца на прогон: содержимое каждого прогона своё, рендер
// никогда не берётся из кэша прошлого прогона. Файлы называются с отметкой прогона — строки следа
// своих файлов отличимы от строк владельца (след хоста общий, AGENTS.md).
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-file-switch-render.ts [--headed]
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"
import { createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3406)
/** Длинный файл: рендер двух голосов в один поток (engineThreads: 1) — больше 15 с, на всех ядрах — в разы меньше. */
const LONG_SEC = 5400
/** Короткий файл: рендер — доли секунды. */
const SHORT_SEC = 60
const CLICK_GAP_MS = 300
/** Потолок ожидания одного рисования; до SWR1.2 C ждал бы три длинных рендера подряд (~45 с и больше). */
const DRAW_CEILING_MS = 40_000
/** Потолок ожидания строк окончания рендера брошенных — они идут параллельно, каждая ~15 с. */
const RENDER_END_CEILING_MS = 120_000
const POLL_MS = 150
const DRAWN_COLORS = 40
const noisy = (aText: string): boolean => aText.includes("willReadFrequently")

const say = (aText: string): void => console.log(aText)
const runMark = `${Date.now().toString(36)}`
const freqShift = Math.round(Math.random() * 500) / 100 // 0..5 Гц, на прогон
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
  <author>uitest file-switch-render</author>
  <schedule_description>F-0106 lock</schedule_description>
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
  readonly hourglasses: number
  readonly placeholders: number
  readonly spectrogramError: string | null
  readonly lastError: string | null
}

const graphState = async (aPage: Page): Promise<GraphState> =>
  await aPage.evaluate(() => {
    type Store = { displayFilePath: string | null; spectrogramError: string | null; lastError: string | null }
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
      hourglasses: document.querySelectorAll(".q-spinner-mat, .spectrogram-view svg.q-spinner").length,
      placeholders: document.querySelectorAll(".tracks-panel__graphs-loading").length,
      spectrogramError: store?.spectrogramError ?? null,
      lastError: store?.lastError ?? null,
    }
  })

/** «Нарисовано» — пиксели: пустая рамка — единицы цветов, спектр с данными — сотни (как в пробе). */
const drawn = (aState: GraphState, aPath: string): boolean =>
  aState.displayFilePath === aPath &&
  aState.waves > 0 && aState.spectra > 0 &&
  aState.waveColors.every((aCount) => aCount >= 3) &&
  aState.spectrumColors.every((aCount) => aCount >= DRAWN_COLORS)

/**
 * Жалоба владельца дословно: файл показан, а на месте графиков ни графика, ни часов, ни ошибки. Счёт
 * спиннеров страницы сюда НЕ входит: один спиннер на странице есть и при нарисованных графиках (контроль
 * пробы: spinners=1), и с ним «слепо» не стало бы никогда — замок прошёл бы сам собой.
 */
const blind = (aState: GraphState, aPath: string): boolean =>
  aState.displayFilePath === aPath && aState.waves === 0 && aState.spectra === 0 && aState.placeholders === 0 &&
  aState.spectrogramError === null && aState.lastError === null

const brief = (aState: GraphState): string =>
  `file=${aState.displayFilePath?.split(/[\\/]/u).pop() ?? "null"} wave=${aState.waves}[${aState.waveColors.join(",")}] ` +
  `spec=${aState.spectra}[${aState.spectrumColors.join(",")}] spinners=${aState.hourglasses} placeholders=${aState.placeholders} ` +
  `specErr=${aState.spectrogramError ?? "-"} err=${aState.lastError ?? "-"}`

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

/**
 * Строки следа об окончании НАСТОЯЩЕГО рендера своих файлов: `render завершён файл=<имя>.gnaural pid=…` — её пишет единый
 * пропуск, когда кончился процесс. Прежний признак «wav ОТРЕНДЕРЕН ЗАНОВО» зависел от того, какой из ждущих дождался:
 * с F-0130 первое открытие страницы отменяется перебившим его вторым, и тот же рендер подписан «wav дождался чужого
 * рендера» (F-0155, триаж 2026-12-24).
 */
const trailCursor = createUiDiagCursor(uiDiagTrail)
// `at` — метка времени САМОЙ строки (её пишет сервер), а не момент чтения: опрос следа запаздывает, и
// строка, записанная до «C нарисован», могла бы прочитаться после.
const renderEnds = new Map<string, { readonly line: string; readonly at: number }>()
const lineTime = (aLine: string): number => Date.parse(aLine.slice(0, aLine.indexOf(" ")))
const pumpTrail = async (aStems: readonly string[]): Promise<void> => {
  for (const line of await trailCursor.take()) {
    if (!line.includes("server | render завершён ")) continue
    for (const stem of aStems) {
      if (line.includes(`файл=${stem}.gnaural `) && !renderEnds.has(stem)) renderEnds.set(stem, { line, at: lineTime(line) })
    }
  }
}

let failures = 0
const check = (aOk: boolean, aWhat: string): void => {
  if (!aOk) failures += 1
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aWhat}`)
}

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `file-switch-render-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir, engineThreads: 1 })
const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  page.on("console", (aMsg) => {
    if ((aMsg.type() === "error" || aMsg.type() === "warning") && !noisy(aMsg.text())) say(`    [console.${aMsg.type()}] ${aMsg.text().slice(0, 300)}`)
  })
  page.on("pageerror", (aError) => say(`    [pageerror] ${String(aError).slice(0, 300)}`))
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await trailCursor.take() // отметка: дальше — только строки этого прогона

  // [КОНТРОЛЬ]
  const control = join(sandbox.filesDir, `fsr-control-${runMark}.gnaural`)
  await writeFile(control, scheduleXml("fsr control", LONG_SEC), "utf8")
  await preloadFixture(page, control)
  const controlStarted = Date.now()
  let controlState = await graphState(page)
  while (!drawn(controlState, control) && Date.now() - controlStarted < DRAW_CEILING_MS * 2) {
    await new Promise((aResolve) => setTimeout(aResolve, POLL_MS))
    controlState = await graphState(page)
  }
  await pumpTrail([stemOf(control)])
  const controlEnd = renderEnds.get(stemOf(control))
  check(
    drawn(controlState, control) && controlEnd !== undefined,
    `[КОНТРОЛЬ] спокойное открытие длинного файла нарисовано за ${Date.now() - controlStarted} мс, рендер настоящий — ` +
      `${brief(controlState)}; след: ${controlEnd?.line.slice(0, 160) ?? "НЕТ строки окончания рендера"}`,
  )
  if (failures > 0) throw new Error("контроль не прошёл — сценарий мерил бы сломанную сборку, а не гонку")

  // [ЖЕСТ]
  const longs = ["a1", "a2", "a3"].map((aName) => join(sandbox.filesDir, `fsr-${aName}-${runMark}.gnaural`))
  const short = join(sandbox.filesDir, `fsr-c-${runMark}.gnaural`)
  for (const file of longs) await writeFile(file, scheduleXml(`fsr ${stemOf(file)}`, LONG_SEC), "utf8")
  await writeFile(short, scheduleXml(`fsr ${stemOf(short)}`, SHORT_SEC), "utf8")
  const stems = [...longs, short].map(stemOf)
  const startedAt = Date.now()
  for (const file of [...longs, short]) {
    await select(page, file)
    await new Promise((aResolve) => setTimeout(aResolve, CLICK_GAP_MS))
  }

  // [СЛЕПОТА] + момент «C нарисован»
  const blindSnapshots: string[] = []
  let snapshots = 0
  let prev = ""
  let cDrawnAt: number | null = null
  let state = await graphState(page)
  for (;;) {
    await pumpTrail(stems)
    if (state.displayFilePath === short) snapshots += 1
    if (blind(state, short)) blindSnapshots.push(`+${Date.now() - startedAt} мс: ${brief(state)}`)
    const line = brief(state)
    if (line.replace(/\[[\d,-]*\]/gu, "") !== prev.replace(/\[[\d,-]*\]/gu, "")) say(`    +${Date.now() - startedAt} мс: ${line}`)
    prev = line
    if (drawn(state, short)) {
      cDrawnAt = Date.now() // снимок взят ДО этой отметки, так что «нарисован» не позже неё
      break
    }
    if (Date.now() - startedAt > DRAW_CEILING_MS) break
    await new Promise((aResolve) => setTimeout(aResolve, POLL_MS))
    state = await graphState(page)
  }
  check(
    blindSnapshots.length === 0 && snapshots > 0,
    `[СЛЕПОТА] снимков с показанным C: ${snapshots}, слепых (ни графика, ни часов, ни заглушки, ни ошибки): ${blindSnapshots.length}` +
      (blindSnapshots.length === 0 ? "" : ` — первые: ${blindSnapshots.slice(0, 3).join(" | ")}`),
  )
  check(cDrawnAt !== null, `C нарисован${cDrawnAt === null ? ` НЕ за ${DRAW_CEILING_MS} мс` : ` через ${cDrawnAt - startedAt} мс после начала жеста`}`)

  // [ПОРЯДОК]: дождаться окончания рендеров брошенных, чтобы сравнение было с реальными событиями.
  const longStems = longs.map(stemOf)
  const waitStarted = Date.now()
  while (longStems.some((aStem) => !renderEnds.has(aStem)) && Date.now() - waitStarted < RENDER_END_CEILING_MS) {
    await new Promise((aResolve) => setTimeout(aResolve, 500))
    await pumpTrail(stems)
  }
  for (const [index, stem] of longStems.entries()) {
    const end = renderEnds.get(stem)
    say(`    ${stem}: ${end === undefined ? "строки окончания рендера НЕТ" : `+${end.at - startedAt} мс — ${end.line.slice(0, 150)}`}`)
    if (index === 0) continue // A1 — первый брошенный; мера плана — A2 и A3
    check(
      end !== undefined && cDrawnAt !== null && end.at > cDrawnAt,
      `[ПОРЯДОК] C нарисован раньше окончания настоящего рендера ${stem}`,
    )
  }
} finally {
  await browser.close()
  await sandbox.stop()
  say(`журнал сервера: ${sandbox.serverLogPath}`)
}
say(failures === 0 ? "ИТОГ: ПРОШЛО" : `ИТОГ: НЕ ПРОШЛО (${failures})`)
process.exit(failures === 0 ? 0 : 1)
