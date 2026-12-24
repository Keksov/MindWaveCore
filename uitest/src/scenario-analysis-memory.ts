// Замок F-0131 (план docs/analysis-memory, шаг AMS1.4, гвард QA-I84 в уточнённой редакции): закрытые клиентом анализы
// ПОКАЗАННОГО файла освобождаются по порогу памяти; график на экране свой анализ не теряет; настройка «не освобождать»
// возвращает прежнее поведение.
//
// Находка (2026-11-22, PTB1.4): за прогон фаззера процесс спектрограммы набирал 7,7–10,6 ГБ — у показанного файла сервер
// не освобождал ни одного анализа, даже закрытого: каждая смена набора голосов общего спектра оставляла ещё одну
// расшифрованную копию звука, след «analysis budget exceeded, only shown files left — nothing evicted». Решения AMS-D1..D4:
// сессия считает открытые графики анализа; закрытые анализы показанного файла уходят по порогу, давнейшие первыми;
// порог и режим «не освобождать» — настройка (`/api/analysis-memory`, раздел «Аудио-кэш»).
//
// Жест — настоящий: кнопка «в общем спектре/волне» (graphic_eq) на полосе дорожки. Она меняет набор голосов общего
// спектра и волны (mixVoiceIds) — каждый новый набор это новый рендер и новые анализы по каналам, а прежние графики свой
// анализ закрывают. Наборы обходятся без повторов (путь по вершинам 4-куба без пустого набора), так что тёплых
// попаданий нет и каждая смена — новая память.
//
// Давление — ПРАВКОЙ (F-0160, триаж 2026-12-24). С F-0138 (QA-I115) анализ готового WAV отображён и частной памяти не
// держит (decodedMB=0): одна смена набора бюджета больше не занимает, и сценарий мерил пустоту. Свою копию анализ
// получает от заплатки. Поэтому перед каждой сменой набора — правка базовой частоты первой точки звучащего голоса:
// изменённый кусок велик, заплатка ложится в частную память показанных анализов, а смена набора их закрывает.
//
// Раскладка: свой файл (имя с отметкой прогона — след хоста общий с запущенной программой владельца, AGENTS.md) из
// четырёх бинауральных голосов по 600 с — 105,8 МБ на канал; четыре полосы без соло-графиков (soloMode off), общий
// спектр. Порог ставится ручкой в 1 ГБ (9 копий): нагрузка на машину меньше, чем на умолчании 3 ГБ (сценарий родился
// из жалобы владельца на память, AMS-D5).
//   [0] контроль: ручка приняла порог; после каждой смены набора сервер открыл новые анализы этого набора (иначе жест не
//       сработал и прогон ничего не мерит); графики общего спектра нарисованы;
//   [1] основная фаза (7 смен, 16 копий при пороге 9): в следе есть «analysis evicted reason=budget file=<свой> … open=0
//       shown=1» — закрытые анализы показанного файла освобождены;
//   [2] основная фаза: нет «only shown files left — nothing evicted» этой песочницы (строки с budgetMB=1000);
//   [3] в сокете страницы нет «no active analysis», графики общего спектра нарисованы после последней смены;
//   [4] контроль настройки: «не освобождать» включено ручкой — ещё 7 смен без единого вытеснения своего файла, и давление
//       было (строка «nothing evicted … keepClosedShown=1»).
// На коде до AMS1.1 (сессия без счёта открытых графиков и без настройки; замерено подменой копией 2026-11-22) падают [1]
// — 0 вытеснений за 7 смен: показанный файл не освобождает ничего — и [4] «давление было»: порог 1 ГБ ей неизвестен,
// а до её 3 ГБ прогон не дорастает (2,2 ГБ к концу).
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-analysis-memory.ts [--headed]
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { baseFreqCell, editBaseFreq } from "./et-scenario-kit.ts"
import { firstOpen, openForest, putSection } from "./pcm-clip-kit.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"
import { createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3467)
const VOICES = 4
const SEC = 600
const BUDGET_GB = 1
const MAIN_STEPS = 7
const NO_ANALYSIS = "no active analysis"
const DRAWN_COLORS = 40
const DRAW_CEILING_MS = 90_000
const STEP_CEILING_MS = 120_000
const SETTLE_MS = 2_500
const POLL_MS = 250

const say = (aText: string): void => console.log(aText)
let failures = 0
const check = (aOk: boolean, aWhat: string): void => {
  if (!aOk) failures += 1
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aWhat}`)
}

const runMark = Date.now().toString(36)
const stem = `ams-${runMark}`
const freqShift = Math.round(Math.random() * 500) / 100
const scheduleXml = (): string => {
  const voices = Array.from({ length: VOICES }, (_, aIndex) => `  <voice>
    <id>${aIndex}</id>
    <type>0</type>
    <description>ams v${aIndex}</description>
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
  <author>uitest analysis-memory</author>
  <schedule_description>F-0131 lock</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

/**
 * Путь по наборам «в общем спектре» — от полного, шаг = одна кнопка, без повторов и без пустого набора (пустой гасит
 * общие графики: открывать нечего). Набор — битовая маска полос.
 */
const mixPath = (): number[] => {
  const full = (1 << VOICES) - 1
  const path = [full]
  const seen = new Set(path)
  const extend = (): boolean => {
    // Все 15 непустых наборов не обойти: куб двудольный (по чётности числа голосов), «чётных» непустых 7, «нечётных» 8,
    // а путь от полного (чётный) чередует доли — 14 наборов, 13 смен, это максимум.
    if (path.length === full - 1) return true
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

const trailCursor = createUiDiagCursor(uiDiagTrail)
const lines: string[] = []
const pumpTrail = async (): Promise<void> => {
  for (const line of await trailCursor.take()) if (line.includes(" server | ")) lines.push(line)
}
const wsAnalysisErrors: string[] = []
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `analysis-memory-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
try {
  const putMemory = async (aKeepClosedShown: boolean): Promise<string> => {
    const response = await fetch(`${sandbox.baseUrl}/api/analysis-memory`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ analysisMemory: { keepClosedShown: aKeepClosedShown, budgetGb: BUDGET_GB } }),
    })
    return `${response.status} ${await response.text()}`
  }
  const accepted = await putMemory(false)
  check(
    accepted === `200 {"analysisMemory":{"keepClosedShown":false,"budgetGb":${BUDGET_GB}}}`,
    `[0] ручка /api/analysis-memory приняла порог ${BUDGET_GB} ГБ — ${accepted}`,
  )

  const file = join(sandbox.filesDir, `${stem}.gnaural`)
  await writeFile(file, scheduleXml(), "utf8")
  const { voices, projectId } = await firstOpen(browser, sandbox, file)
  check(voices.length === VOICES, `расписание загружено: голосов ${voices.length}`)
  const lanes = voices.map((aVoice, aIndex) => ({
    id: aIndex + 1, voiceIds: [aVoice.id], mode: "base", modes: ["base"], modeHeights: { base: 70 }, hidden: false, soloMode: "off",
  }))
  const status = await putSection(sandbox, projectId, "gtrackLanes", { lanes })
  check(status === 200, `раскладка из ${lanes.length} полос без соло-графиков записана в проект песочницы (${status})`)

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
  await page.setViewportSize({ width: 1600, height: 1600 })
  const drawnStart = Date.now()
  let state = await spectraState(page)
  while (!allDrawn(state) && Date.now() - drawnStart < DRAW_CEILING_MS) {
    await pumpTrail()
    await sleep(POLL_MS)
    state = await spectraState(page)
  }
  check(allDrawn(state), `[0] графики общего спектра нарисованы до первой смены (${Date.now() - drawnStart} мс) — [${state.colors.join(",")}]`)
  if (!allDrawn(state)) throw new Error("контроль не прошёл — дальше нечего мерить")

  const path = mixPath()
  const labelOf = (aMask: number): string =>
    aMask === (1 << VOICES) - 1 ? "mix" : voices.filter((_, aIndex) => (aMask & (1 << aIndex)) !== 0).map((aVoice) => aVoice.id).sort((a, b) => a - b).join(",")
  /** Новые (не тёплые) открытия набора — строки «open solo=<набор> acquireMs=… analysisMs=…». */
  const freshOpens = (aLabel: string): number =>
    lines.filter((aLine) => aLine.includes(`server | open solo=${aLabel} acquireMs=`) && aLine.includes("analysisMs=")).length
  const ownEvictions = (): string[] => lines.filter((aLine) => aLine.includes("server | analysis evicted ") && aLine.includes(`file=${stem}.gnaural`))
  const ourNothingEvicted = (aKeep: 0 | 1): string[] =>
    lines.filter((aLine) => aLine.includes("only shown files left — nothing evicted") && aLine.includes(`budgetMB=${BUDGET_GB * 1000} keepClosedShown=${aKeep}`))

  /** Правка звучащего голоса: заплатка показанных анализов — их частная копия куска (строки «patch solo=<набор> … ranges=»). */
  let edits = 0
  const patchesOf = (aLabel: string): number =>
    lines.filter((aLine) => aLine.includes(`server | patch solo=${aLabel} `) && aLine.includes("ranges=")).length
  const editAudible = async (aMask: number): Promise<number> => {
    const lane = voices.findIndex((_, aBit) => (aMask & (1 << aBit)) !== 0)
    const label = labelOf(aMask)
    const before = patchesOf(label)
    edits += 1
    // Редактор показывает одну дорожку: кнопка на полосе нужной переводит его на неё.
    const cell = baseFreqCell(page, `${voices[lane]!.id}:0`)
    if (!(await cell.isVisible().catch(() => false))) {
      await page.locator(`[data-gtrack-lane-bar="${lane + 1}"] button:has(i:text-is("edit_note"))`).first().click({ timeout: 15_000 })
      await cell.waitFor({ timeout: 20_000 })
    }
    await editBaseFreq(page, `${voices[lane]!.id}:0`, String(Math.round((200 + edits * 3 + freqShift) * 1000) / 1000), `${voices[lane]!.id}:1`)
    const started = Date.now()
    while (patchesOf(label) === before && Date.now() - started < STEP_CEILING_MS) {
      await pumpTrail()
      await sleep(POLL_MS)
    }
    let seen = patchesOf(label)
    let quietFrom = Date.now()
    while (Date.now() - quietFrom < SETTLE_MS && Date.now() - started < STEP_CEILING_MS) {
      await pumpTrail()
      await sleep(POLL_MS)
      if (patchesOf(label) !== seen) {
        seen = patchesOf(label)
        quietFrom = Date.now()
      }
    }
    return seen - before
  }

  const step = async (aIndex: number): Promise<boolean> => {
    const from = path[aIndex - 1]!
    const patched = await editAudible(from)
    const to = path[aIndex]!
    const laneIndex = Math.log2(from ^ to)
    const label = labelOf(to)
    const before = freshOpens(label)
    const button = page.locator(`[data-gtrack-lane-bar="${laneIndex + 1}"] .tracks-panel__gtrack-header-act`).filter({ hasText: "graphic_eq" })
    await button.click()
    const started = Date.now()
    while (freshOpens(label) - before < 2 && Date.now() - started < STEP_CEILING_MS) {
      await pumpTrail()
      await sleep(POLL_MS)
    }
    // Каналы и волна открываются не одновременно — дождаться тишины по этому набору.
    let seen = freshOpens(label)
    let quietFrom = Date.now()
    while (Date.now() - quietFrom < SETTLE_MS && Date.now() - started < STEP_CEILING_MS) {
      await pumpTrail()
      await sleep(POLL_MS)
      if (freshOpens(label) !== seen) {
        seen = freshOpens(label)
        quietFrom = Date.now()
      }
    }
    const opened = freshOpens(label) - before
    say(`    смена ${aIndex}: заплаток прежнего набора ${patched}; полоса ${laneIndex + 1}, набор ${label} — новых анализов ${opened} за ${Date.now() - started} мс; вытеснений своего файла всего ${ownEvictions().length}`)
    return opened >= 2 && patched > 0
  }

  // ---- основная фаза: порог 1 ГБ, «не освобождать» выключено ----
  let stepsOk = 0
  for (let index = 1; index <= MAIN_STEPS; index += 1) if (await step(index)) stepsOk += 1
  check(stepsOk === MAIN_STEPS, `[0] каждая смена набора открыла новые анализы (основная фаза: ${stepsOk} из ${MAIN_STEPS})`)
  const mainEvictions = ownEvictions()
  const closedShown = mainEvictions.filter((aLine) => /reason=budget .* open=0 shown=1 /u.test(aLine))
  check(
    closedShown.length > 0,
    `[1] закрытые анализы показанного файла освобождены по порогу — ${closedShown.length} (${closedShown[0]?.replace(/^.* server \| /u, "").slice(0, 200) ?? "строки нет"})`,
  )
  check(
    mainEvictions.every((aLine) => /open=0 /u.test(aLine)),
    `[1] ни один анализ с открытым графиком не вытеснен — ${mainEvictions.filter((aLine) => !/open=0 /u.test(aLine)).length}`,
  )
  const mainNothing = ourNothingEvicted(0)
  check(mainNothing.length === 0, `[2] нет «only shown files left — nothing evicted» — ${mainNothing.length} (${mainNothing[0]?.replace(/^.* server \| /u, "").slice(0, 200) ?? ""})`)
  state = await spectraState(page)
  const drawnAt = Date.now()
  while (!allDrawn(state) && Date.now() - drawnAt < DRAW_CEILING_MS) {
    await sleep(POLL_MS)
    state = await spectraState(page)
  }
  check(allDrawn(state) && !state.noAnalysisOnPage, `[3] графики общего спектра нарисованы после основной фазы — [${state.colors.join(",")}], «no active analysis» на странице: ${state.noAnalysisOnPage}`)

  // ---- контроль настройки: «не освобождать» включено — без перезапуска и без перезагрузки страницы ----
  const keep = await putMemory(true)
  check(keep.startsWith('200 {"analysisMemory":{"keepClosedShown":true'), `[4] ручка включила «не освобождать» — ${keep}`)
  const evictionsBefore = ownEvictions().length
  let controlOk = 0
  for (let index = MAIN_STEPS + 1; index < path.length; index += 1) if (await step(index)) controlOk += 1
  check(controlOk === path.length - 1 - MAIN_STEPS, `[0] каждая смена набора открыла новые анализы (контроль: ${controlOk} из ${path.length - 1 - MAIN_STEPS})`)
  const controlEvictions = ownEvictions().slice(evictionsBefore)
  check(controlEvictions.length === 0, `[4] с «не освобождать» вытеснений своего файла нет — ${controlEvictions.length} (${controlEvictions[0]?.replace(/^.* server \| /u, "").slice(0, 200) ?? ""})`)
  const pressure = ourNothingEvicted(1)
  check(pressure.length > 0, `[4] давление было: «nothing evicted … keepClosedShown=1» — ${pressure.length} (${pressure.at(-1)?.replace(/^.* server \| /u, "").slice(0, 200) ?? "строки нет"})`)

  state = await spectraState(page)
  check(allDrawn(state), `[3] графики общего спектра нарисованы в конце — [${state.colors.join(",")}]`)
  check(wsAnalysisErrors.length === 0, `[3] в сокете нет «no active analysis» — ${wsAnalysisErrors.length} (${wsAnalysisErrors[0] ?? ""})`)
} catch (aError) {
  check(false, `сценарий дошёл до конца — ${String(aError)}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
say(failures === 0 ? "scenario-analysis-memory: ЗЕЛЕНО — закрытые анализы показанного файла освобождаются по порогу, «не освобождать» их держит" : `scenario-analysis-memory: КРАСНО — ${failures}`)
process.exit(failures === 0 ? 0 : 1)
