// Замок F-0118 (план docs/analysis-count-shown, шаг ACS1.2, гвард QA-I84): предел ЧИСЛА анализов на файл не вытесняет
// графики показанного файла.
//
// Находка (владелец 2026-11-14, PAUSE LNP5.7): «В открытой сейчас программе на общем спектре L отоюражается сообщение no
// active analysis; send spectrogram:open first». У ForestMeditation владельца семь анализов спектра: общий спектр по
// каналам и соло-спектры полос. Предел шести на файл (ET-D24) выбрал жертвой давнейший анализ ТОГО ЖЕ файла — общий
// спектр L, который на экране. Решение ACS-D1: у показанного файла предел числа не вытесняет; показанный файл сверх шести —
// строка следа «analysis count over cap, shown file kept».
//
// Раскладка: свой файл (имя с отметкой прогона — след хоста общий с запущенной программой владельца, AGENTS.md) из семи
// бинауральных голосов по 60 с; у каждого голоса своя полоса с соло-спектром + общий спектр — больше шести анализов
// одного показанного файла.
//   [0] контроль: графиков спектра столько, сколько полос + общий, хоть один нарисован; и проверка — нарисованы все;
//   [1] давление было: в следе «analysis count over cap, shown file kept file=<свой файл>» (иначе проверка прошла бы без
//       события — на коде до ACS1.1 вместо неё вытеснение);
//   [2] в следе нет вытеснения анализа своего файла;
//   [3] после смены размера окна (все графики просят тайлы заново) в сокете страницы нет «no active analysis», на
//       странице — тоже; графики спектра по-прежнему нарисованы.
// До ACS1.1 падают [0] «нарисованы все», [1], [2] и [3].
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-analysis-count-shown.ts [--headed]
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { firstOpen, openForest, putSection } from "./pcm-clip-kit.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"
import { createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3464)
const VOICES = 7
const SEC = 60
const NO_ANALYSIS = "no active analysis"
const DRAWN_COLORS = 40
const DRAW_CEILING_MS = 60_000
const QUIET_MS = 3_000
const AFTER_RESIZE_MS = 8_000
const POLL_MS = 250

const say = (aText: string): void => console.log(aText)
let failures = 0
const check = (aOk: boolean, aWhat: string): void => {
  if (!aOk) failures += 1
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aWhat}`)
}

const runMark = Date.now().toString(36)
const stem = `acs-${runMark}`
const freqShift = Math.round(Math.random() * 500) / 100
const scheduleXml = (): string => {
  const voices = Array.from({ length: VOICES }, (_, aIndex) => `  <voice>
    <id>${aIndex}</id>
    <type>0</type>
    <description>acs v${aIndex}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="${SEC / 2}" basefreq="${110 + aIndex * 40 + freqShift}" beatfreq="${3 + aIndex}" volume_left="0.4" volume_right="0.4"/>
      <entry duration="${SEC / 2}" basefreq="${140 + aIndex * 40 + freqShift}" beatfreq="${4 + aIndex}" volume_left="0.4" volume_right="0.4"/>
    </entries>
  </voice>`).join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${stem}</title>
  <author>uitest analysis-count-shown</author>
  <schedule_description>F-0118 lock</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

interface SpectraState {
  readonly colors: number[]
  readonly graphErrors: string[]
  readonly noAnalysisOnPage: boolean
}
const spectraState = async (aPage: Page): Promise<SpectraState> =>
  await aPage.evaluate((aNeedle) => {
    const colors = (aCanvas: HTMLCanvasElement): number => {
      const ctx = aCanvas.getContext("2d")
      if (ctx === null || aCanvas.width === 0 || aCanvas.height === 0) return -1
      const data = ctx.getImageData(0, 0, aCanvas.width, aCanvas.height).data
      const seen = new Set<number>()
      for (let i = 0; i < data.length; i += 16) seen.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)
      return seen.size
    }
    return {
      colors: [...document.querySelectorAll<HTMLCanvasElement>(".spectrogram-view__canvas")].map(colors),
      graphErrors: [...document.querySelectorAll(".spectrogram-view__error")].map((aEl) => (aEl.textContent ?? "").trim()),
      noAnalysisOnPage: document.body.innerText.includes(aNeedle),
    }
  }, NO_ANALYSIS)
const allDrawn = (aState: SpectraState): boolean =>
  aState.colors.length >= VOICES + 1 && aState.colors.every((aCount) => aCount >= DRAWN_COLORS)

const trailCursor = createUiDiagCursor(uiDiagTrail)
const ownLines: string[] = []
const pumpTrail = async (): Promise<void> => {
  for (const line of await trailCursor.take()) if (line.includes(`file=${stem}.gnaural`)) ownLines.push(line)
}
const wsAnalysisErrors: string[] = []

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `analysis-count-shown-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
try {
  const file = join(sandbox.filesDir, `${stem}.gnaural`)
  await writeFile(file, scheduleXml(), "utf8")
  const { voices, projectId } = await firstOpen(browser, sandbox, file)
  check(voices.length === VOICES, `расписание загружено: голосов ${voices.length}`)
  const lanes = voices.map((aVoice, aIndex) => ({
    id: aIndex + 1, voiceIds: [aVoice.id], mode: "base", modes: ["base"], modeHeights: { base: 90 }, hidden: false,
    soloMode: "spectrum", soloSpectrumHeight: 90,
  }))
  const status = await putSection(sandbox, projectId, "gtrackLanes", { lanes })
  check(status === 200, `раскладка из ${lanes.length} полос с соло-спектром записана в проект песочницы (${status})`)

  await trailCursor.take() // отметка: дальше — только строки этого прогона
  const page = await openForest(browser, sandbox, file, async (aPage) => {
    aPage.on("pageerror", (aError) => say(`    [pageerror] ${String(aError).slice(0, 300)}`))
    aPage.on("websocket", (aWs) => {
      aWs.on("framereceived", (aFrame) => {
        const text = typeof aFrame.payload === "string" ? aFrame.payload : aFrame.payload.toString("utf8")
        if (text.includes("spectrogram:error") && text.includes(NO_ANALYSIS)) wsAnalysisErrors.push(text.slice(0, 200))
      })
    })
  })
  await page.setViewportSize({ width: 1600, height: 2400 }) // все полосы на экране — их графики просят тайлы
  const started = Date.now()
  let state = await spectraState(page)
  while (!allDrawn(state) && Date.now() - started < DRAW_CEILING_MS) {
    await pumpTrail()
    await new Promise((aResolve) => setTimeout(aResolve, POLL_MS))
    state = await spectraState(page)
  }
  // Контроль — среда работает: графиков спектра столько, сколько полос + общий, и хоть один нарисован. «Нарисованы все» —
  // уже проверка: на коде до ACS1.1 графики вытесненных анализов не рисуются вовсе (красный прогон: 3 из 9 пустые).
  const environmentOk = state.colors.length >= VOICES + 1 && state.colors.some((aCount) => aCount >= DRAWN_COLORS)
  check(environmentOk, `[0] контроль: графиков спектра ${state.colors.length}, нарисован хоть один — [${state.colors.join(",")}]`)
  if (!environmentOk) throw new Error("контроль не прошёл — дальше нечего мерить")
  check(allDrawn(state), `[0] все графики спектра нарисованы (${Date.now() - started} мс) — [${state.colors.join(",")}]`)
  const quietFrom = Date.now()
  while (Date.now() - quietFrom < QUIET_MS) {
    await pumpTrail()
    await new Promise((aResolve) => setTimeout(aResolve, POLL_MS))
  }

  await page.setViewportSize({ width: 1300, height: 2400 })
  const resizedAt = Date.now()
  let sawError: string | null = null
  while (Date.now() - resizedAt < AFTER_RESIZE_MS) {
    await pumpTrail()
    state = await spectraState(page)
    if (sawError === null && (state.noAnalysisOnPage || state.graphErrors.some((aText) => aText.includes(NO_ANALYSIS)))) {
      sawError = `+${Date.now() - resizedAt} мс: ошибки ${JSON.stringify(state.graphErrors)}`
    }
    await new Promise((aResolve) => setTimeout(aResolve, POLL_MS))
  }
  await pumpTrail()

  const overCap = ownLines.filter((aLine) => aLine.includes("analysis count over cap, shown file kept"))
  const evicted = ownLines.filter((aLine) => aLine.includes("server | analysis evicted "))
  check(overCap.length > 0, `[1] давление было: показанный файл держит больше шести анализов — ${overCap[0]?.slice(0, 160) ?? "строки нет"}`)
  check(evicted.length === 0, `[2] в следе нет вытеснения анализа своего файла — ${evicted.length} (${evicted[0]?.slice(0, 160) ?? ""})`)
  check(wsAnalysisErrors.length === 0, `[3] в сокете нет «no active analysis» — ${wsAnalysisErrors.length} (${wsAnalysisErrors[0] ?? ""})`)
  check(sawError === null && !state.noAnalysisOnPage, `[3] на странице нет «no active analysis» после смены размера окна — ${sawError ?? "чисто"}`)
  check(allDrawn(state), `[3] графики спектра по-прежнему нарисованы — [${state.colors.join(",")}]`)
} catch (aError) {
  check(false, `сценарий дошёл до конца — ${String(aError)}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
say(failures === 0 ? "scenario-analysis-count-shown: ЗЕЛЕНО — предел числа анализов не вытесняет графики показанного файла" : `scenario-analysis-count-shown: КРАСНО — ${failures}`)
process.exit(failures === 0 ? 0 : 1)
