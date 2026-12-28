// Замок плана docs/zero-anchor-chunks (шаг ZAC3.3, ZAC-D7/D8; находка F-0133, инвариант QA-I111).
//
// Владелец 2026-11-24: «Баг: куски через пропуск» — «рендер куска подчиняется тому же единому пропуску, что и полный
// рендер: видимый график первым, брошенные под потолком, отменённое открытие свой кусок отзывает».
//
// Что было (T-05 на корпусе mindwave 2026-11-23): после правки, задевшей голос с начала, каждый график со своим набором
// соло заказывал кусок «весь файл» (заплатка IR8.2, прогрев IR8.3) — 16 Gnaural.exe разом по 38–58 с, с обычным
// приоритетом, мимо пропуска render-pass.ts: ни потолка брошенных, ни понижения, отмена и закрытие графика их не
// останавливали.
//
// Жесты настоящие: правка базовой частоты первой точки голоса 0 в «Редакторе трека» (голос с начала — кусок во весь файл),
// затем «Скрыть» на трекбаре дорожек, чьи графики ждут свои куски: размонтированный график шлёт `spectrogram:cancel-open`.
//
// Раскладка: свой файл, 4 бинауральных голоса по 2 entry (SEC секунд — рендер куска одного набора идёт секунды, см.
// замер в scenario-solo-render-demand.ts: ≈2,1–3 мс рендера на секунду звука); 7 дорожек с графиком-спектром по своим
// голосам (soloMode «spectrum»), в каждой — голос 0: {0}, {0,1}, {0,2}, {0,3}, {0,1,2}, {0,1,3}, {0,2,3}; плюс общий спектр
// (все голоса). Правка голоса 0 задевает все 8 наборов.
//   [0] контроль: все графики нарисованы до правки; после правки — процессов Gnaural.exe песочницы разом не меньше
//       MIN_CHUNKS (куски идут; иначе прогон ничего не мерит), P — их число в момент скрытия;
//   [1] куски — через пропуск: строки «render начат (обычный) файл=<свой> кусок …» — не меньше MIN_CHUNKS;
//   [2] скрыты дорожки 2–7: сервер получил отмены, ждущие кусков отозваны («render ждущий отозван … кусок»,
//       «chunk wait withdrawn … producer withdrawn»), куски скрытых понижены до idle («понижен до idle (брошен)») и сверх
//       потолка брошенных (2) оборваны («ОБОРВАН брошенный (третий)») — не меньше (P − 2) и (P − 2 − 2);
//   [3] свидетель ОС сразу после скрытия: Gnaural.exe песочницы с обычным приоритетом — не больше 2 (дорожка 1 и общий
//       спектр), Idle — не больше 2 (потолок брошенных);
//   [4] итог: видимые графики (дорожка 1, общий спектр) досчитаны и нарисованы, заплатка дорожки 1 применена (её кусок
//       дошёл, без «FAILED»), график дорожки 1 = график свежего открытия файла после перезагрузки страницы (пиксель в
//       пиксель), «no active analysis» и ошибок страницы нет.
// До ZAC2.1 (куски мимо пропуска) падают [1] (строк пропуска с меткой куска нет), [2] (ни отзывов, ни понижений, ни
// обрывов кусков) и [3] (все куски — обычный приоритет, пока не досчитаются).
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-chunk-render-pass.ts [--headed]
import { execFileSync } from "node:child_process"
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Page } from "playwright"

import { editBaseFreq, openTrackEditor } from "./et-scenario-kit.ts"
import { firstOpen, openForest, putSection } from "./pcm-clip-kit.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"
import { createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3470)
const VOICES = 4
const SEC = 3000
const LANE_SETS: readonly (readonly number[])[] = [[0], [0, 1], [0, 2], [0, 3], [0, 1, 2], [0, 1, 3], [0, 2, 3]]
const HIDDEN_LANES = [2, 3, 4, 5, 6, 7]
const MIN_CHUNKS = 5
const ABANDONED_CEILING = 2
const NORMAL_CEILING = 2
const NO_ANALYSIS = "no active analysis"
const DRAWN_COLORS = 40
const DRAW_CEILING_MS = 180_000
const CHUNKS_CEILING_MS = 60_000
const SETTLE_CEILING_MS = 240_000
const POLL_MS = 250

const say = (aText: string): void => console.log(aText)
let failures = 0
const check = (aOk: boolean, aWhat: string): void => {
  if (!aOk) failures += 1
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aWhat}`)
}

const runMark = Date.now().toString(36)
const stem = `zac-chunks-${runMark}`
const freqShift = Math.round(Math.random() * 500) / 100
const baseOf = (aVoice: number, aEntry: number): number => Math.round((120 + aVoice * 60 + aEntry * 30 + freqShift) * 100) / 100
const scheduleXml = (): string => {
  const voices = Array.from({ length: VOICES }, (_, aIndex) => `  <voice>
    <id>${aIndex}</id>
    <type>0</type>
    <description>zac v${aIndex}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="${SEC / 2}" basefreq="${baseOf(aIndex, 0)}" beatfreq="${3 + aIndex}" volume_left="0.4" volume_right="0.4"/>
      <entry duration="${SEC / 2}" basefreq="${baseOf(aIndex, 1)}" beatfreq="${4 + aIndex}" volume_left="0.4" volume_right="0.4"/>
    </entries>
  </voice>`).join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${stem}</title>
  <author>uitest chunk-render-pass</author>
  <schedule_description>F-0133 lock</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

interface GraphState {
  /** Ключ — номер дорожки графика-соло или «mix» для общего спектра; значение — число цветов холста (-1 — пустой). */
  readonly colors: Record<string, number[]>
  readonly noAnalysisOnPage: boolean
}
const graphState = async (aPage: Page): Promise<GraphState> =>
  await aPage.evaluate((aNeedle) => {
    const colors = (aCanvas: HTMLCanvasElement): number => {
      const ctx = aCanvas.getContext("2d")
      if (ctx === null || aCanvas.width === 0 || aCanvas.height === 0) return -1
      const data = ctx.getImageData(0, 0, aCanvas.width, aCanvas.height).data
      const seen = new Set<number>()
      for (let i = 0; i < data.length; i += 16) seen.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)
      return seen.size
    }
    const out: Record<string, number[]> = {}
    for (const canvas of document.querySelectorAll<HTMLCanvasElement>(".spectrogram-view__canvas")) {
      const key = canvas.closest<HTMLElement>("[data-graph-lane]")?.dataset.graphLane ?? "mix"
      ;(out[key] ??= []).push(colors(canvas))
    }
    return { colors: out, noAnalysisOnPage: document.body.innerText.includes(aNeedle) }
  }, NO_ANALYSIS)
const drawn = (aState: GraphState, aKeys: readonly string[]): boolean =>
  aKeys.every((aKey) => (aState.colors[aKey] ?? []).length > 0 && aState.colors[aKey]!.every((aCount) => aCount >= DRAWN_COLORS))
const showState = (aState: GraphState): string => Object.entries(aState.colors).map(([aKey, aList]) => `${aKey}:${aList.join("/")}`).join(" ")

/** Отпечаток графика дорожки 1: размер холста и sha его пикселей. */
interface Print { readonly w: number; readonly h: number; readonly sha: string }
const lane1Print = async (aPage: Page): Promise<Print | null> =>
  await aPage.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-graph-lane="1"] .spectrogram-view__canvas')
    const ctx = canvas?.getContext("2d")
    if (canvas == null || ctx == null || canvas.width === 0 || canvas.height === 0) return null
    const digest = await crypto.subtle.digest("SHA-256", ctx.getImageData(0, 0, canvas.width, canvas.height).data)
    return { w: canvas.width, h: canvas.height, sha: [...new Uint8Array(digest)].slice(0, 6).map((aB) => aB.toString(16).padStart(2, "0")).join("") }
  })
const showPrint = (aP: Print | null): string => (aP === null ? "нет холста" : `${aP.w}x${aP.h} sha ${aP.sha}`)

/** Процессы Gnaural.exe, чья командная строка содержит метку песочницы: PID и класс приоритета ОС (как в T-200). */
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
const showProcesses = (aList: ReadonlyArray<{ pid: number; priority: string }>): string => aList.map((aP) => `${aP.pid}:${aP.priority}`).join(" ") || "нет"

const trailCursor = createUiDiagCursor(uiDiagTrail)
const lines: string[] = []
const pumpTrail = async (): Promise<void> => {
  for (const line of await trailCursor.take()) if (line.includes(" server | ")) lines.push(line)
}
const pageErrors: string[] = []
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `chunk-render-pass-${Date.now()}-${process.pid}`)
const sandboxMark = basename(sandboxDir)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir, engineThreads: 2 })
const browser = await chromium.launch({ headless: !headed })
try {
  const file = join(sandbox.filesDir, `${stem}.gnaural`)
  await writeFile(file, scheduleXml(), "utf8")
  const { voices, projectId } = await firstOpen(browser, sandbox, file)
  check(voices.length === VOICES, `[0] расписание загружено: голосов ${voices.length}`)
  const lanes = LANE_SETS.map((aSet, aIndex) => ({
    id: aIndex + 1, voiceIds: aSet.map((aV) => voices[aV]!.id), mode: "base", modes: ["base"], modeHeights: { base: 70 }, hidden: false,
    soloMode: "spectrum",
  }))
  const status = await putSection(sandbox, projectId, "gtrackLanes", { lanes })
  check(status === 200, `[0] раскладка из ${lanes.length} дорожек с графиком-спектром по своим голосам записана (${status})`)

  await trailCursor.take() // отметка: дальше — только строки этого прогона
  const page = await openForest(browser, sandbox, file, async (aPage) => {
    aPage.on("pageerror", (aError) => {
      pageErrors.push(String(aError).slice(0, 300))
      say(`    [pageerror] ${String(aError).slice(0, 300)}`)
    })
  })
  await page.setViewportSize({ width: 1600, height: 2400 })
  const allKeys = [...lanes.map((aLane) => String(aLane.id)), "mix"]
  const visibleKeys = ["1", "mix"]
  const drawStart = Date.now()
  let state = await graphState(page)
  while ((!drawn(state, allKeys) || gnauralProcesses(sandboxMark).length > 0) && Date.now() - drawStart < DRAW_CEILING_MS) {
    await pumpTrail()
    await sleep(1_000)
    state = await graphState(page)
  }
  await pumpTrail()
  check(drawn(state, allKeys), `[0] все ${allKeys.length} графиков нарисованы до правки (${Date.now() - drawStart} мс) — ${showState(state)}`)
  if (!drawn(state, allKeys)) throw new Error("контроль не прошёл — дальше нечего мерить")

  // ---- правка голоса 0 с начала: база первой точки ----
  const editFrom = lines.length
  await openTrackEditor(page)
  const newBase = String(Math.round((baseOf(0, 0) + 37) * 100) / 100)
  await editBaseFreq(page, "0:0", newBase, "0:1")
  say(`    правка: голос 0, точка 1, база ${baseOf(0, 0)} → ${newBase}`)

  // ---- дождаться кусков: процессы песочницы ----
  const chunksStart = Date.now()
  let processes = gnauralProcesses(sandboxMark)
  let peak = processes.length
  while (processes.length < MIN_CHUNKS && Date.now() - chunksStart < CHUNKS_CEILING_MS) {
    await sleep(POLL_MS)
    processes = gnauralProcesses(sandboxMark)
    peak = Math.max(peak, processes.length)
  }
  const atHide = processes.length
  say(`    куски: процессов песочницы в момент скрытия ${atHide} (пик ожидания ${peak}, ${Date.now() - chunksStart} мс после правки) — ${showProcesses(processes)}`)
  check(atHide >= MIN_CHUNKS, `[0] после правки Gnaural.exe песочницы разом: ${atHide} (нужно ≥ ${MIN_CHUNKS}) — иначе прогон ничего не мерит`)

  // ---- скрыть дорожки 2–7 ----
  const hideFrom = lines.length
  for (const id of HIDDEN_LANES) await page.locator(`[data-gtrack-lane-bar="${id}"] .lane-view__eye`).click()
  await sleep(800)
  const afterHide = gnauralProcesses(sandboxMark)
  await pumpTrail()
  say(`    скрыты дорожки ${HIDDEN_LANES.join(", ")}; Gnaural.exe песочницы сразу после: ${showProcesses(afterHide)}`)

  // ---- дождаться конца: к обоим видимым графикам пришёл результат куска, процессов песочницы нет, холст устоялся ----
  // «Нарисован» истинно и для графика ДО правки, а процессы кончаются раньше, чем заплатка ложится на график (замер
  // 2026-11-25: кусок досчитан в :39.6, «patch solo=0» в :44.8) — ждать надо строку результата, а не тишину.
  // Результат куска у графика — заплатка на месте (IR8.2) или WAV, собранный из прошлого и куска (IR8.3).
  const chunkArrived = (aSolo: string): boolean =>
    lines.slice(editFrom).some((aLine) => new RegExp(`patch solo=${aSolo} ms=\\d+ ranges=`, "u").test(aLine) || aLine.includes(`wav СОБРАН из прошлого WAV + куска solo=${aSolo} `))
  const settleStart = Date.now()
  state = await graphState(page)
  while ((!drawn(state, visibleKeys) || !chunkArrived("0") || !chunkArrived("mix") || gnauralProcesses(sandboxMark).length > 0) && Date.now() - settleStart < SETTLE_CEILING_MS) {
    await pumpTrail()
    await sleep(1_000)
    state = await graphState(page)
  }
  let printFinal = await lane1Print(page)
  for (let i = 0; i < 30; i += 1) {
    await sleep(1_000)
    const next = await lane1Print(page)
    if (next !== null && printFinal !== null && next.sha === printFinal.sha) break
    printFinal = next
  }
  await pumpTrail()
  state = await graphState(page)
  const sinceEdit = lines.slice(editFrom)
  const sinceHide = lines.slice(hideFrom)
  const ownChunk = (aFrom: readonly string[], aNeedle: string): string[] =>
    aFrom.filter((aLine) => aLine.includes(`render ${aNeedle}`) && aLine.includes(`файл=${stem}.gnaural кусок `))
  const strip = (aLine: string | undefined): string => aLine?.replace(/^.* server \| /u, "").slice(0, 170) ?? "строки нет"

  // [1] куски — через пропуск
  const started = ownChunk(sinceEdit, "начат")
  const startedNormal = started.filter((aLine) => aLine.includes("начат (обычный)"))
  check(startedNormal.length >= MIN_CHUNKS,
    `[1] куски идут через пропуск: «render начат (обычный) … кусок» ${startedNormal.length} (всего строк начала куска ${started.length}, нужно ≥ ${MIN_CHUNKS}) — ${strip(started[0])}`)

  // [2] отмены скрытых, отзывы, понижения, обрывы
  const hiddenInFlight = Math.max(0, atHide - NORMAL_CEILING)
  const cancels = sinceHide.filter((aLine) => aLine.includes("open cancelled requestId="))
  check(cancels.length >= hiddenInFlight, `[2] сервер получил отмены открытий скрытых графиков: ${cancels.length} (нужно ≥ ${hiddenInFlight})`)
  const withdrawnWaiters = ownChunk(sinceHide, "ждущий отозван")
  const withdrawnProducers = sinceHide.filter((aLine) => aLine.includes("chunk wait withdrawn") && aLine.includes("producer withdrawn"))
  check(withdrawnWaiters.length >= hiddenInFlight && withdrawnProducers.length >= hiddenInFlight,
    `[2] ждущие кусков скрытых графиков отозваны: в пропуске ${withdrawnWaiters.length}, производители сессии ${withdrawnProducers.length} (нужно ≥ ${hiddenInFlight}) — ${strip(withdrawnWaiters[0])}`)
  const demoted = ownChunk(sinceHide, "понижен до idle (брошен)")
  check(demoted.length >= hiddenInFlight, `[2] куски скрытых брошены и понижены до idle: ${demoted.length} (нужно ≥ ${hiddenInFlight}) — ${strip(demoted[0])}`)
  const aborted = ownChunk(sinceHide, "ОБОРВАН брошенный (третий)")
  const abortNeed = Math.max(0, hiddenInFlight - ABANDONED_CEILING)
  check(aborted.length >= abortNeed, `[2] сверх потолка брошенных (${ABANDONED_CEILING}) старейшие куски оборваны: ${aborted.length} (нужно ≥ ${abortNeed}) — ${strip(aborted[0])}`)
  const visibleWithdrawn = withdrawnWaiters.filter((aLine) => / solo=0 /u.test(aLine) || / solo=mix /u.test(aLine))
  check(visibleWithdrawn.length === 0, `[2] куски видимых графиков (solo=0, mix) не отозваны: ${visibleWithdrawn.length} — ${strip(visibleWithdrawn[0])}`)

  // [3] свидетель ОС
  const normal = afterHide.filter((aP) => aP.priority === "Normal")
  const idle = afterHide.filter((aP) => aP.priority === "Idle")
  check(normal.length <= NORMAL_CEILING && idle.length <= ABANDONED_CEILING,
    `[3] сразу после скрытия Gnaural.exe песочницы: обычный приоритет ${normal.length} (потолок ${NORMAL_CEILING}), Idle ${idle.length} (потолок ${ABANDONED_CEILING}); всего ${afterHide.length}`)

  // [4] итог видимых графиков
  const failedPatch = sinceEdit.filter((aLine) => aLine.includes("patch solo=0 FAILED") || aLine.includes("patch solo=mix FAILED"))
  const arrivedLine = (aSolo: string): string | undefined =>
    sinceEdit.find((aLine) => new RegExp(`patch solo=${aSolo} ms=\\d+ ranges=`, "u").test(aLine) || aLine.includes(`wav СОБРАН из прошлого WAV + куска solo=${aSolo} `))
  check(drawn(state, visibleKeys) && !state.noAnalysisOnPage,
    `[4] видимые графики досчитаны и нарисованы — ${showState(state)}; «no active analysis» на странице: ${state.noAnalysisOnPage}`)
  check(chunkArrived("0") && chunkArrived("mix"),
    `[4] куски видимых графиков дошли: дорожка 1 — ${strip(arrivedLine("0"))}; общий спектр — ${strip(arrivedLine("mix"))}`)
  // Свидетель итога: перезагрузка страницы (та же раскладка — скрытые дорожки записаны в проект) открывает файл заново, и
  // график дорожки 1 строится из свежего открытия; итог сессии обязан совпасть с ним пиксель в пиксель. Сравнение «до/после
  // правки» здесь не годится: скрытие соседних дорожек меняет размер холста (замер 2026-11-25: 1594x108 → 762x108).
  await page.reload({ waitUntil: "load" })
  const reloadStart = Date.now()
  let reloaded = await graphState(page)
  while ((!drawn(reloaded, visibleKeys) || gnauralProcesses(sandboxMark).length > 0) && Date.now() - reloadStart < SETTLE_CEILING_MS) {
    await sleep(1_000)
    reloaded = await graphState(page)
  }
  await sleep(1_500)
  const printReload = await lane1Print(page)
  check(printFinal !== null && printReload !== null && printFinal.w === printReload.w && printFinal.h === printReload.h && printFinal.sha === printReload.sha,
    `[4] график дорожки 1 после правки = свежее открытие файла (перезагрузка): итог ${showPrint(printFinal)}, перезагрузка ${showPrint(printReload)}`)
  check(failedPatch.length === 0, `[4] заплатки видимых графиков без FAILED — ${strip(failedPatch[0])}`)
  check(pageErrors.length === 0, `[4] ошибок страницы нет — ${pageErrors.length}`)
} catch (aError) {
  check(false, `сценарий дошёл до конца — ${String(aError)}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
say(failures === 0 ? "scenario-chunk-render-pass: ЗЕЛЕНО — куски графиков идут через пропуск, скрытые отозваны и под потолком брошенных" : `scenario-chunk-render-pass: КРАСНО — ${failures}`)
process.exit(failures === 0 ? 0 : 1)
