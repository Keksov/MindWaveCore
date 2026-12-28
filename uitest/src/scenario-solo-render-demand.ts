// Замок F-0130 (план docs/solo-render-demand, шаг SRD3.1, гвард QA-I109): рендер прежнего набора голосов, которого
// больше никто не ждёт, уходит в idle и под потолок брошенных — при открытой вкладке, а не после её закрытия.
//
// Находка (2026-11-22/23, PTB1.4, T-05 на корпусе mindwave): фазз быстро меняет набор голосов графиков, и на каждый
// новый набор сервер запускает полный рендер файла (ForestMeditation — ~75 с); рендеры прежних наборов шли с обычным
// приоритетом и без потолка, пока вкладка показывала файл (спрос считался на файл целиком), — до 19 одновременно, сервер
// отвечал на запросы страницы по 40–50 с. Решения SRD-D1..D5: спрос — у открытия; клиент шлёт `spectrogram:cancel-open`
// для перебитого открытия; сервер отзывает его ждущего в пропуске; рендер без ждущих — брошенный (idle, потолок 2).
//
// Жест — настоящий: кнопка «в общем спектре/волне» (graphic_eq) на полосе дорожки, как в T-199
// (scenario-analysis-memory.ts): каждый щелчок — новый набор голосов общего спектра и волны, то есть новый рендер, а
// графики перебивают свои открытия прежнего набора. Серия из CLICKS щелчков с шагом CLICK_GAP_MS.
//
// Длительность фикстуры — ЗАМЕР, а не подгонка (2026-11-23, Gnaural.exe GnauralCore/cli/build/x64, <in> -o <out>, как у
// сервера; scratchpad render-time.mjs): 4 голоса — 600 с → 1,56 с, 1800 с → 4,88 с, 3600 с → 10,77 с; 1 голос — 3600 с →
// 7,69 с, 7200 с → 15,48 с; 2 голоса — 3600 с → 8,95 с. То есть ≈2,1–3 мс рендера на секунду звука. При SEC = 3000
// рендер самого лёгкого набора (один голос) ≈6,4 с — вдвое дольше серии (5 × 600 мс = 3 с), и ещё дольше под
// параллельной нагрузкой серии. С 2026-12-28 рендер делится по времени и на всех ядрах тот же файл считается
// примерно в семь раз быстрее, поэтому движок песочницы идёт в один поток (engineThreads: 1, GRS-D13): 2 мс на секунду звука голоса. Посылка проверяется самим прогоном ([0]: рендеры промежуточных наборов к концу серии
// ещё шли) — сломайся она на другой машине, замок скажет «ничего не мерит», а не позеленеет сам.
//
//   [0] контроль: файл загружен, графики общего спектра нарисованы до серии; пока шёл первый рендер (без смен) — ни
//       одного обрыва своего файла; каждый промежуточный набор дошёл до сервера («source acquire … solo=<набор>»), и к
//       концу серии хотя бы MIN_IN_FLIGHT их рендеров ещё не досчитаны (иначе прогон ничего не мерит);
//   [1] сервер получил отмены («open cancelled requestId=») и отозвал ждущих («render ждущий отозван … файл=<свой>»);
//       рендеры промежуточных наборов брошены при ОТКРЫТОЙ вкладке: «render понижен до idle (брошен) файл=<свой>» и
//       сверх потолка «render ОБОРВАН брошенный (третий) файл=<свой>» — не меньше (в полёте − 2);
//   [2] свидетель ОС сразу после серии: процессов Gnaural.exe своей песочницы с обычным приоритетом — не больше
//       NORMAL_CEILING (последний набор и, возможно, фоновая достройка), остальные — Idle;
//   [3] последний набор досчитан и нарисован, «no active analysis» и ошибок страницы нет.
// На коде до SRD1.1 (GnauralCore без отзыва ждущего, сессии без cancel-open и клиента без отмены) падают [1] — ни
// отмен, ни понижений, ни обрывов при открытой вкладке — и [2]: все рендеры серии идут с обычным приоритетом.
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-solo-render-demand.ts [--headed]
import { execFileSync } from "node:child_process"
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Page } from "playwright"

import { firstOpen, openForest, putSection } from "./pcm-clip-kit.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"
import { createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3468)
const VOICES = 4
const SEC = 3000
const CLICKS = 5
const CLICK_GAP_MS = 600
const MIN_IN_FLIGHT = 3
const NORMAL_CEILING = 2
const NO_ANALYSIS = "no active analysis"
const DRAWN_COLORS = 40
const DRAW_CEILING_MS = 120_000
const SETTLE_CEILING_MS = 180_000
const POLL_MS = 250

const say = (aText: string): void => console.log(aText)
let failures = 0
const check = (aOk: boolean, aWhat: string): void => {
  if (!aOk) failures += 1
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aWhat}`)
}

const runMark = Date.now().toString(36)
const stem = `srd-${runMark}`
const freqShift = Math.round(Math.random() * 500) / 100
const scheduleXml = (): string => {
  const voices = Array.from({ length: VOICES }, (_, aIndex) => `  <voice>
    <id>${aIndex}</id>
    <type>0</type>
    <description>srd v${aIndex}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="${SEC / 2}" basefreq="${120 + aIndex * 60 + freqShift}" beatfreq="${3 + aIndex}" volume_left="0.4" volume_right="0.4"/>
      <entry duration="${SEC / 2}" basefreq="${150 + aIndex * 60 + freqShift}" beatfreq="${4 + aIndex}" volume_left="0.4" volume_right="0.4"/>
    </entries>
  </voice>`).join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${stem}</title>
  <author>uitest solo-render-demand</author>
  <schedule_description>F-0130 lock</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

/** Путь по наборам «в общем спектре» от полного: шаг — одна кнопка, без повторов и без пустого набора (как в T-199). */
const mixPath = (aSteps: number): number[] => {
  const full = (1 << VOICES) - 1
  const path = [full]
  const seen = new Set(path)
  const extend = (): boolean => {
    if (path.length === aSteps + 1) return true
    const last = path.at(-1)!
    for (let bit = 0; bit < VOICES; bit += 1) {
      const next = last ^ (1 << bit)
      if (next === 0 || seen.has(next)) continue
      path.push(next)
      seen.add(next)
      if (extend()) return true
      path.pop()
      seen.delete(next)
    }
    return false
  }
  if (!extend()) throw new Error("пути по наборам нет")
  return path
}

interface SpectraState {
  readonly colors: number[]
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
      noAnalysisOnPage: document.body.innerText.includes(aNeedle),
    }
  }, NO_ANALYSIS)
const allDrawn = (aState: SpectraState): boolean => aState.colors.length > 0 && aState.colors.every((aCount) => aCount >= DRAWN_COLORS)

/** Процессы Gnaural.exe, чья командная строка содержит метку песочницы: PID и класс приоритета ОС. */
const gnauralProcesses = (aMark: string): Array<{ pid: number; priority: string }> => {
  const script =
    `Get-CimInstance Win32_Process -Filter "Name='Gnaural.exe'" | Where-Object { $_.CommandLine -like '*${aMark}*' } | ` +
    `ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($null -ne $p) { '{0} {1}' -f $_.ProcessId, $p.PriorityClass } }`
  const out = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8" })
  return out
    .split(/\r?\n/u)
    .map((aLine) => aLine.trim())
    .filter((aLine) => aLine !== "")
    .map((aLine) => {
      const [pid, priority] = aLine.split(" ")
      return { pid: Number(pid), priority: priority ?? "?" }
    })
}

const trailCursor = createUiDiagCursor(uiDiagTrail)
const lines: string[] = []
const pumpTrail = async (): Promise<void> => {
  for (const line of await trailCursor.take()) if (line.includes(" server | ")) lines.push(line)
}
const atMs = (aLine: string): number => Date.parse(aLine.slice(0, aLine.indexOf(" ")))
const wsAnalysisErrors: string[] = []
const pageErrors: string[] = []
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `solo-render-demand-${Date.now()}-${process.pid}`)
const sandboxMark = basename(sandboxDir)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir, engineThreads: 1 })
const browser = await chromium.launch({ headless: !headed })
try {
  const file = join(sandbox.filesDir, `${stem}.gnaural`)
  await writeFile(file, scheduleXml(), "utf8")
  const { voices, projectId } = await firstOpen(browser, sandbox, file)
  check(voices.length === VOICES, `[0] расписание загружено: голосов ${voices.length}`)
  const lanes = voices.map((aVoice, aIndex) => ({
    id: aIndex + 1, voiceIds: [aVoice.id], mode: "base", modes: ["base"], modeHeights: { base: 70 }, hidden: false, soloMode: "off",
  }))
  const status = await putSection(sandbox, projectId, "gtrackLanes", { lanes })
  check(status === 200, `[0] раскладка из ${lanes.length} полос без соло-графиков записана в проект песочницы (${status})`)

  await trailCursor.take() // отметка: дальше — только строки этого прогона
  const page = await openForest(browser, sandbox, file, async (aPage) => {
    aPage.on("pageerror", (aError) => {
      pageErrors.push(String(aError).slice(0, 300))
      say(`    [pageerror] ${String(aError).slice(0, 300)}`)
    })
    aPage.on("websocket", (aWs) => {
      aWs.on("framereceived", (aFrame) => {
        const text = typeof aFrame.payload === "string" ? aFrame.payload : aFrame.payload.toString("utf8")
        if (text.includes("spectrogram:error") && text.includes(NO_ANALYSIS)) wsAnalysisErrors.push(text.slice(0, 200))
      })
    })
  })
  await page.setViewportSize({ width: 1600, height: 1600 })
  const drawnStart = Date.now()
  let state = await spectraState(page)
  while (!allDrawn(state) && Date.now() - drawnStart < DRAW_CEILING_MS) {
    await pumpTrail()
    await sleep(POLL_MS)
    state = await spectraState(page)
  }
  await pumpTrail()
  check(allDrawn(state), `[0] графики общего спектра нарисованы до серии (${Date.now() - drawnStart} мс) — [${state.colors.join(",")}]`)
  if (!allDrawn(state)) throw new Error("контроль не прошёл — дальше нечего мерить")
  const own = (aNeedle: string, aFrom = 0): string[] =>
    lines.slice(aFrom).filter((aLine) => aLine.includes(aNeedle) && aLine.includes(`файл=${stem}.gnaural`))
  const initialAborts = own("render ОБОРВАН брошенный")
  check(initialAborts.length === 0, `[0] пока шёл первый рендер (без смен набора) — обрывов своего файла нет: ${initialAborts.length}`)
  say(`    до серии: понижений своего файла ${own("render понижен до idle (брошен)").length}, отмен ${lines.filter((aLine) => aLine.includes("open cancelled requestId=")).length}`)

  // ---- серия смен набора ----
  const path = mixPath(CLICKS)
  const labelOf = (aMask: number): string =>
    aMask === (1 << VOICES) - 1 ? "mix" : voices.filter((_, aIndex) => (aMask & (1 << aIndex)) !== 0).map((aVoice) => aVoice.id).sort((a, b) => a - b).join(",")
  const intermediate = path.slice(1, -1).map(labelOf)
  const finalLabel = labelOf(path.at(-1)!)
  const seriesFrom = lines.length
  const seriesStart = Date.now()
  for (let index = 1; index <= CLICKS; index += 1) {
    const laneIndex = Math.log2(path[index - 1]! ^ path[index]!)
    await page.locator(`[data-gtrack-lane-bar="${laneIndex + 1}"] .tracks-panel__gtrack-header-act`).filter({ hasText: "graphic_eq" }).click()
    if (index < CLICKS) await sleep(CLICK_GAP_MS)
  }
  // Дать последним открытиям дойти до сервера и отменам — до пропуска, и сразу мерить ОС.
  await sleep(800)
  const seriesEnd = Date.now()
  const processes = gnauralProcesses(sandboxMark)
  await pumpTrail()
  say(`    серия: ${CLICKS} щелчков за ${seriesEnd - seriesStart} мс; наборы ${path.map(labelOf).join(" → ")}; Gnaural.exe песочницы: ${processes.map((aP) => `${aP.pid}:${aP.priority}`).join(" ") || "нет"}`)

  // ---- дождаться конца: последний набор нарисован, рендеров песочницы не осталось ----
  const settleStart = Date.now()
  state = await spectraState(page)
  while ((!allDrawn(state) || gnauralProcesses(sandboxMark).length > 0) && Date.now() - settleStart < SETTLE_CEILING_MS) {
    await pumpTrail()
    await sleep(1_000)
    state = await spectraState(page)
  }
  await pumpTrail()
  const series = lines.slice(seriesFrom)

  // [0] посылка
  const acquired = intermediate.filter((aLabel) => series.some((aLine) => aLine.includes(`server | source acquire ${stem}.gnaural`) && aLine.includes(` solo=${aLabel} `)))
  check(acquired.length === intermediate.length, `[0] каждый промежуточный набор дошёл до сервера — ${acquired.length} из ${intermediate.length} (${intermediate.join(" | ")})`)
  const renderedBy = (aLabel: string): number | null => {
    const done = series.find((aLine) => aLine.includes(`wav ОТРЕНДЕРЕН ЗАНОВО solo=${aLabel} `))
    return done === undefined ? null : atMs(done)
  }
  const inFlight = intermediate.filter((aLabel) => {
    const done = renderedBy(aLabel)
    return done === null || done > seriesEnd
  })
  check(inFlight.length >= MIN_IN_FLIGHT, `[0] к концу серии не досчитаны рендеры промежуточных наборов: ${inFlight.length} (нужно ≥ ${MIN_IN_FLIGHT}) — иначе прогон ничего не мерит`)

  // [1] отмены, отзывы, понижения, обрывы — при открытой вкладке
  const cancels = series.filter((aLine) => aLine.includes("open cancelled requestId="))
  check(cancels.length >= intermediate.length, `[1] сервер получил отмены перебитых открытий: ${cancels.length} (нужно ≥ ${intermediate.length})`)
  const withdrawn = own("render ждущий отозван", seriesFrom)
  check(withdrawn.length >= intermediate.length, `[1] ждущие отозваны в пропуске: ${withdrawn.length} (нужно ≥ ${intermediate.length})`)
  const demoted = own("render понижен до idle (брошен)", seriesFrom)
  const aborted = own("render ОБОРВАН брошенный (третий)", seriesFrom)
  check(demoted.length >= 1, `[1] рендеры прежних наборов брошены при открытой вкладке: понижений до idle ${demoted.length}`)
  check(
    aborted.length >= inFlight.length - 2,
    `[1] сверх потолка брошенных (2) старейшие оборваны: ${aborted.length} (нужно ≥ ${inFlight.length - 2}) — ${aborted[0]?.replace(/^.* server \| /u, "").slice(0, 160) ?? "строки нет"}`,
  )

  // [2] свидетель ОС
  const normal = processes.filter((aP) => aP.priority === "Normal")
  check(
    normal.length <= NORMAL_CEILING,
    `[2] сразу после серии Gnaural.exe песочницы с обычным приоритетом: ${normal.length} (потолок ${NORMAL_CEILING}); всего ${processes.length}, Idle ${processes.filter((aP) => aP.priority === "Idle").length}`,
  )

  // [3] итог
  check(renderedBy(finalLabel) !== null || series.some((aLine) => aLine.includes(`solo=${finalLabel} `) && aLine.includes("wav ")), `[3] последний набор (${finalLabel}) досчитан`)
  check(allDrawn(state) && !state.noAnalysisOnPage, `[3] графики общего спектра нарисованы после серии — [${state.colors.join(",")}], «no active analysis» на странице: ${state.noAnalysisOnPage}`)
  check(wsAnalysisErrors.length === 0, `[3] в сокете нет «no active analysis» — ${wsAnalysisErrors.length} (${wsAnalysisErrors[0] ?? ""})`)
  check(pageErrors.length === 0, `[3] ошибок страницы нет — ${pageErrors.length}`)
} catch (aError) {
  check(false, `сценарий дошёл до конца — ${String(aError)}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
say(failures === 0 ? "scenario-solo-render-demand: ЗЕЛЕНО — рендеры прежних наборов голосов брошены и под потолком при открытой вкладке" : `scenario-solo-render-demand: КРАСНО — ${failures}`)
process.exit(failures === 0 ? 0 : 1)
