// Замок F-0178 (план docs/spectrum-lost-change, шаг SLC2.1, гвард QA-I128): «Общий спектр» посчитан с тем «Окном», которое
// стоит в «Параметрах», даже если его сменили, пока прежний запрос графика не отвечен.
//
// Дефект: график отправлял смену, только если был в покое, а иначе забывал о ней. В «Параметрах» новое значение,
// мини-карта посчитана с ним, график — с прежним, ошибки нет.
//
// Ожидание здесь не случайное: ответы сервера о спектре стоят за заслонкой в сокете страницы (spectrum-wire.ts). Ответы на
// закрытие идут мимо неё, иначе переоткрытие графика не наступает и [4], [5] ничего не проверяют. Что страница уже
// увидела очередное значение, видно по мини-карте: она переоткрывается с ним сама, позже дребезга графика.
//
// Раунды, каждый на своей странице и своём файле; окно по умолчанию — 2048:
//   [1] контроль: одна смена в покое;
//   [2] три смены до ответа на первую: график посчитан с последней, средняя не отправлена;
//   [3] смена и возврат к прежнему значению до ответа: график посчитан с прежним;
//   [4] смена, пока файл открывается после смены набора «в общем спектре»;
//   [5] смена, пока файл открывается после правки точки (правка сохраняется сама, прежний кадр остаётся на экране).
// Раунд без своего предусловия (прежний запрос уже отвечен, страница смены не увидела) — КРАСНЫЙ.
//
// На SpectrogramView.vue до SLC1.1 красные [2]–[5], [1] зелёный и там.
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-spectrum-last-params.ts [--headed]
import { writeFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium } from "playwright"

import { check, editBaseFreq, finish, frameDrawn, gnauralXml, info, newRunMark, openTrackEditor, waitUntil } from "./et-scenario-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { mainTiles, NO_ANALYSIS, openSpectrumGraph, SpectrumWire, type SpectrumGraph } from "./spectrum-wire.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3491)
const FIRST_WINDOW = 2048
/** Графики набора «в общем спектре»: спектр и волна, по каналу на каждый. */
const STACK_GRAPHS = 4
const CHANNELS = 2

const sandbox = await startSandboxServer({ port: PORT })
const browser = await chromium.launch({ headless: !headed })
const runMark = newRunMark()
let lastWire: SpectrumWire | null = null
const openGraph = async (aRound: number): Promise<SpectrumGraph> => {
  const name = `slc-${runMark}-${aRound}`
  const file = join(sandbox.filesDir, `${name}.gnaural`)
  await writeFile(file, gnauralXml(name, [
    { name: "a", entries: [[300, 201.3 + aRound, 4], [300, 333.7, 6]] },
    { name: "b", entries: [[600, 517.1, 5]] },
  ]), "utf8")
  lastWire = new SpectrumWire({ passCloses: true })
  return await openSpectrumGraph(browser, sandbox.appUrl, file, lastWire)
}

/** Выбрать «Окно» и дождаться, пока страница его увидит: мини-карта попросила открытие с ним. */
const pickSeen = async (aGraph: SpectrumGraph, aWindow: number): Promise<void> => {
  const mark = aGraph.wire.frames.length
  await aGraph.pick(aWindow)
  const seen = await waitUntil(
    async () => aGraph.wire.sent("spectrogram:open", mark).some((aFrame) => aFrame.m.window === aWindow && aFrame.m.soloVoiceIds === undefined),
    (aOk) => aOk, 15_000, 20,
  )
  if (!seen.ok) throw new Error(`окно ${aWindow} выбрано, а мини-карта с ним не переоткрылась`)
}
/** Окна отправленных смен, по порядку. */
const changesSent = (aGraph: SpectrumGraph, aFrom: number): number[] =>
  aGraph.wire.sent("spectrogram:reconfigure", aFrom).map((aFrame) => aFrame.m.window ?? 0)
/** С каким окном посчитан анализ, у которого каждый канал «Общего спектра» просил плитку последней. */
const drawnWindows = (aGraph: SpectrumGraph): number[] => {
  // Отмена открытия идёт с номером самого открытия, но без канала, — она бы его затёрла.
  const channelOf = new Map(aGraph.wire.frames.filter((aFrame) => aFrame.out && aFrame.m.channel !== undefined).map((aFrame) => [aFrame.m.requestId, aFrame.m.channel]))
  const analyses = new Map(aGraph.wire.frames.filter((aFrame) => !aFrame.out && aFrame.m.analysis !== undefined)
    .map((aFrame) => [aFrame.m.analysis!.analysisId, { window: aFrame.m.analysis!.windowSize, channel: channelOf.get(aFrame.m.requestId) }]))
  const last = new Map<number, number>()
  for (const tile of mainTiles(aGraph.wire.sent("spectrogram:get-tile"))) {
    const analysis = analyses.get(tile.m.analysisId ?? "")
    if (analysis?.channel !== undefined) last.set(analysis.channel, analysis.window)
  }
  return [...last.values()]
}
/** Открыть заслонку, дождаться тишины и сверить график с «Параметрами». */
const checkArrived = async (aRound: string, aGraph: SpectrumGraph, aWindow: number): Promise<void> => {
  aGraph.wire.release()
  await waitUntil(async () => drawnWindows(aGraph), (aWindows) => aWindows.length === CHANNELS && aWindows.every((aOne) => aOne === aWindow), 10_000, 50)
  await aGraph.wire.quiet(aRound)
  const drawn = drawnWindows(aGraph)
  const shown = await aGraph.shownWindow()
  check(`${aRound} оба канала посчитаны с окном из «Параметров»`, shown === aWindow && drawn.length === CHANNELS && drawn.every((aOne) => aOne === shown),
    `в «Параметрах» ${shown}, посчитано ${drawn.join(", ")}`)
  const refusals = aGraph.wire.refusals()
  const texts = await aGraph.errorTexts()
  check(`${aRound} график нарисован, отказов «${NO_ANALYSIS}» и текста ошибки нет`, await frameDrawn(aGraph.page) && refusals.length === 0 && texts.length === 0,
    `отказов ${refusals.length}, текст ${JSON.stringify(texts)}`)
}
/** Заслонка закрыта, смена на 16384 отправлена по обоим каналам и не отвечена. */
const holdFirstChange = async (aGraph: SpectrumGraph): Promise<number> => {
  const mark = aGraph.wire.frames.length
  aGraph.wire.hold()
  await pickSeen(aGraph, 16384)
  return mark
}
/** Дождаться, пока переоткроются все графики набора, — их открытия стоят без ответа. */
const waitReopening = async (aRound: string, aGraph: SpectrumGraph, aFrom: number): Promise<void> => {
  const opens = await waitUntil(
    async () => aGraph.wire.sent("spectrogram:open", aFrom).filter((aFrame) => aFrame.m.soloVoiceIds !== undefined).length,
    (aCount) => aCount >= STACK_GRAPHS, 15_000, 20,
  )
  if (!opens.ok) throw new Error(`${aRound}: переоткрылось графиков ${opens.value}, ждали ${STACK_GRAPHS}`)
}
/** Открытия графиков набора всё ещё без ответа, и все ушли с прежним окном. */
const checkStillOpening = (aRound: string, aGraph: SpectrumGraph): void => {
  const waiting = aGraph.wire.waiting("spectrogram:open").filter((aFrame) => aFrame.m.soloVoiceIds !== undefined)
  check(`${aRound} предусловие: файл ещё открывается, с прежним окном`, waiting.length >= STACK_GRAPHS && waiting.every((aFrame) => aFrame.m.window === FIRST_WINDOW),
    `без ответа ${waiting.length}: ${waiting.map((aFrame) => aFrame.m.window).join(", ")}`)
}

try {
  // --- [1] ---------------------------------------------------------------------------------------
  const control = await openGraph(1)
  const before = drawnWindows(control)
  check("[1] предусловие: график посчитан с окном по умолчанию", before.length === CHANNELS && before.every((aOne) => aOne === FIRST_WINDOW), before.join(", "))
  let mark = control.wire.frames.length
  await pickSeen(control, 4096)
  await checkArrived("[1]", control, 4096)
  check("[1] смена отправлена один раз на канал", changesSent(control, mark).join() === "4096,4096", changesSent(control, mark).join(", "))
  await control.page.close()

  // --- [2] ---------------------------------------------------------------------------------------
  const thrice = await openGraph(2)
  mark = await holdFirstChange(thrice)
  await pickSeen(thrice, 8192)
  await pickSeen(thrice, 4096)
  check("[2] предусловие: первая смена ещё без ответа по обоим каналам, других не отправлено",
    thrice.wire.waiting("spectrogram:reconfigure").length === CHANNELS && changesSent(thrice, mark).join() === "16384,16384", changesSent(thrice, mark).join(", "))
  await checkArrived("[2]", thrice, 4096)
  check("[2] средняя смена не отправлена, последняя — один раз на канал", changesSent(thrice, mark).join() === "16384,16384,4096,4096", changesSent(thrice, mark).join(", "))
  await thrice.page.close()

  // --- [3] ---------------------------------------------------------------------------------------
  const back = await openGraph(3)
  mark = await holdFirstChange(back)
  await pickSeen(back, FIRST_WINDOW)
  check("[3] предусловие: смена ещё без ответа по обоим каналам, возврат не отправлен",
    back.wire.waiting("spectrogram:reconfigure").length === CHANNELS && changesSent(back, mark).join() === "16384,16384", changesSent(back, mark).join(", "))
  await checkArrived("[3]", back, FIRST_WINDOW)
  await back.page.close()

  // --- [4] ---------------------------------------------------------------------------------------
  const solo = await openGraph(4)
  mark = solo.wire.frames.length
  solo.wire.hold()
  await solo.page.locator('[data-gtrack-lane-bar="1"] .tracks-panel__gtrack-header-act').filter({ hasText: "graphic_eq" }).click({ timeout: 15_000 })
  await waitReopening("[4]", solo, mark)
  await pickSeen(solo, 4096)
  checkStillOpening("[4]", solo)
  await checkArrived("[4]", solo, 4096)
  await solo.page.close()

  // --- [5] ---------------------------------------------------------------------------------------
  const saved = await openGraph(5)
  await openTrackEditor(saved.page)
  await saved.wire.quiet("[5] редактор")
  mark = saved.wire.frames.length
  saved.wire.hold()
  await editBaseFreq(saved.page, "0:0", "210", "0:1")
  await waitReopening("[5]", saved, mark)
  await pickSeen(saved, 4096)
  checkStillOpening("[5]", saved)
  await checkArrived("[5]", saved, 4096)
  await saved.page.close()
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
  info(`последние кадры спектра:\n${(lastWire as SpectrumWire | null)?.tail(40) ?? ""}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-spectrum-last-params", "«Общий спектр» посчитан с последним выбранным окном")
