// Замок F-0177 (план docs/spectrum-reconfigure-race, шаг SRR2.1, гвард QA-I84): смена параметров спектра, сделанная, пока
// график ещё грузится, не оставляет запросов к удалённому анализу — отказа «no active analysis» нет ни в сокете, ни
// текстом поверх графика.
//
// Дефект: `spectrogram:reconfigure` даёт анализу новый номер, прежний сервер удаляет. Отказ получали двое: сам график
// (неотправленные плитки в общей очереди страницы уходили с прежним номером) и мини-карта (она делит анализ с первым
// каналом «Общего спектра», а переоткрывается на 150 мс позже него).
//
// Гонка здесь ПОСТОЯННАЯ, а не случайная: ответы сервера о спектре идут через заслонку в сокете страницы
// (`page.routeWebSocket`). Заслонка закрыта — в полёте потолок плиток, остальные заведомо стоят в очереди; в этот момент
// и меняется «Окно». Порядок ответов заслонка не меняет.
//
// Раунды, каждый на своей странице и своём файле (свои «Параметры» в localStorage, окно анализа по умолчанию):
//   [1] контроль: приближение ×2 при закрытой заслонке, без смены параметров — отказов нет. Здесь же мерится очередь:
//       сколько плиток ушло уже после открытия заслонки. Приближение — пункт меню графика, один вид за один жест (колесо
//       давало череду видов, и последний мог просить одну плитку): следующие раунды стоят на тех же трёх плитках, значит
//       и очередь за ними та же;
//   [2] то же приближение, и «Окно» → 16384, пока очередь стоит: отказов 0, текста на графиках нет, график перерисован;
//   [3] две смены подряд: 16384, и сразу, как пошли плитки нового анализа, 4096 — то же, и график считан с 4096;
//   [4] мини-карта просит плитки после смены параметров и до своего переоткрытия: отказов 0.
// Раунд без своего предусловия (пустая очередь, мини-карта ничего не спросила) — КРАСНЫЙ: иначе он был бы зелёным сам собой.
//
// На прежнем use-spectrogram.ts красные [2], [3] и [4], на прежнем spectrogram-session.ts — только [4]; [1] зелёный и там.
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-reconfigure-race.ts [--headed]
import { writeFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium } from "playwright"

import { check, finish, frameDrawn, gnauralXml, info, newRunMark, waitUntil } from "./et-scenario-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { mainTiles, NO_ANALYSIS, openSpectrumGraph, SpectrumWire, type Frame, type SpectrumGraph as Graph } from "./spectrum-wire.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3490)
/** Потолок плиток в полёте на страницу — TILE_INFLIGHT_CAP в GnauralCore/ui/composables/use-spectrogram.ts. */
const INFLIGHT_CAP = 3
const sandbox = await startSandboxServer({ port: PORT })
const browser = await chromium.launch({ headless: !headed })
const runMark = newRunMark()
/** Свой файл на раунд: проект помнит масштаб, и второй раунд на том же файле начинал бы с уже приближённого вида. */
const newFile = async (aRound: number): Promise<string> => {
  const name = `srr-${runMark}-${aRound}`
  const file = join(sandbox.filesDir, `${name}.gnaural`)
  await writeFile(file, gnauralXml(name, [
    { name: "a", entries: [[900, 201.3, 4], [900, 333.7, 6]] },
    { name: "b", entries: [[1800, 517.1, 5]] },
  ]), "utf8")
  return file
}

/** Страница с открытым файлом, нарисованным «Общим спектром» и раскрытыми «Параметрами» — в покое, заслонка открыта. */
let lastWire: SpectrumWire | null = null
const openGraph = async (aRound: number): Promise<Graph> => {
  const file = await newFile(aRound)
  lastWire = new SpectrumWire()
  return await openSpectrumGraph(browser, sandbox.appUrl, file, lastWire)
}

/** Дождаться, пока страница упрётся в потолок плиток в полёте и перестанет слать. */
const waitStuck = async (aGraph: Graph): Promise<number> => {
  const mark = aGraph.wire.frames.length
  const stuck = await waitUntil(
    async () => aGraph.wire.waitingTiles() === INFLIGHT_CAP && Date.now() - (aGraph.wire.frames.at(-1)?.at ?? 0) >= 400,
    (aOk) => aOk, 15_000, 25,
  )
  if (!stuck.ok) throw new Error(`плиток в полёте ${aGraph.wire.waitingTiles()}, ждали ${INFLIGHT_CAP} (кадров с ожидания ${aGraph.wire.frames.length - mark})`)
  return aGraph.wire.waitingTiles()
}
const waitChangeSent = async (aGraph: Graph, aFrom: number, aWindow: number): Promise<Frame[]> => {
  const sent = await waitUntil(
    async () => aGraph.wire.sent("spectrogram:reconfigure", aFrom).filter((aFrame) => aFrame.m.window === aWindow),
    (aFrames) => aFrames.length >= 2, 15_000, 5,
  )
  if (!sent.ok) throw new Error(`смена окна на ${aWindow} не ушла по обоим каналам: ${sent.value.length}`)
  return sent.value
}
const checkClean = async (aRound: string, aGraph: Graph): Promise<void> => {
  const refusals = aGraph.wire.refusals()
  check(`${aRound} отказов «${NO_ANALYSIS}» нет`, refusals.length === 0, `${refusals.length}${refusals.length === 0 ? "" : `: ${refusals.join(", ")}`}`)
  const texts = await aGraph.errorTexts()
  check(`${aRound} текста ошибки на графиках нет`, texts.length === 0, JSON.stringify(texts))
}
const spots = (aFrames: readonly Frame[]): string => aFrames.map((aFrame) => `${aFrame.m.zoom}@${aFrame.m.timeStartSec?.toFixed(1)}`).join(" ")
/** Окна последней смены по обоим каналам и сколько плиток спрошено у её анализов. */
const tilesOfLastChange = (aGraph: Graph): { readonly window: string; readonly tiles: number } => {
  const last = aGraph.wire.frames.filter((aFrame) => !aFrame.out && aFrame.m.type === "spectrogram:reconfigured").slice(-2)
  const ids = new Set(last.map((aFrame) => aFrame.m.analysis!.analysisId))
  return {
    window: last.map((aFrame) => aFrame.m.analysis!.windowSize).join(", "),
    tiles: mainTiles(aGraph.wire.sent("spectrogram:get-tile")).filter((aFrame) => ids.has(aFrame.m.analysisId ?? "")).length,
  }
}

try {
  // --- [1] ---------------------------------------------------------------------------------------
  const control = await openGraph(1)
  let mark = control.wire.frames.length
  control.wire.hold()
  await control.zoomTwice()
  await waitStuck(control)
  const stuckOn = spots(mainTiles(control.wire.sent("spectrogram:get-tile", mark)))
  const stuckAt = control.wire.frames.length
  control.wire.release()
  await control.wire.quiet("[1]")
  const queued = mainTiles(control.wire.sent("spectrogram:get-tile", stuckAt)).length
  check("[1] предусловие: за плитками в полёте стоит очередь", queued > 0, `в полёте ${INFLIGHT_CAP}, в очереди ${queued}`)
  await checkClean("[1]", control)
  await control.page.close()

  // --- [2] ---------------------------------------------------------------------------------------
  const single = await openGraph(2)
  mark = single.wire.frames.length
  single.wire.hold()
  await single.zoomTwice()
  await waitStuck(single)
  const before = await single.picture()
  await single.pick(16384)
  const [change] = await waitChangeSent(single, mark, 16384)
  const sentBefore = spots(mainTiles(single.wire.sent("spectrogram:get-tile", mark).filter((aFrame) => aFrame.at <= change!.at)))
  check("[2] предусловие: в момент смены вид и плитки в полёте те же, что в [1], — очередь за ними не пуста", sentBefore === stuckOn, sentBefore)
  single.wire.release()
  await single.wire.quiet("[2]")
  await checkClean("[2]", single)
  const redrawn = tilesOfLastChange(single)
  check("[2] график перерисован с новым окном", redrawn.window === "16384, 16384" && redrawn.tiles > INFLIGHT_CAP && (await single.picture()) !== before && await frameDrawn(single.page),
    `окна ${redrawn.window}, плиток ${redrawn.tiles}`)
  await single.page.close()

  // --- [3] ---------------------------------------------------------------------------------------
  const twice = await openGraph(3)
  mark = twice.wire.frames.length
  twice.wire.hold()
  await twice.zoomTwice()
  await waitStuck(twice)
  await twice.pick(16384)
  await waitChangeSent(twice, mark, 16384)
  // Пропустить ответы на первую смену, и только их: плитки её анализа встают в очередь.
  const passed = twice.wire.frames.length
  twice.wire.releaseThroughChanges(2)
  await waitStuck(twice)
  const second = twice.wire.frames.length
  await twice.pick(4096)
  await waitChangeSent(twice, second, 4096)
  const sentNew = mainTiles(twice.wire.sent("spectrogram:get-tile", passed)).length
  check("[3] предусловие: из плиток первой смены ушли только те, что в полёте, остальные в очереди", sentNew === INFLIGHT_CAP, `отправлено ${sentNew}, просит вид ${INFLIGHT_CAP + queued}`)
  twice.wire.release()
  await twice.wire.quiet("[3]")
  await checkClean("[3]", twice)
  const latest = tilesOfLastChange(twice)
  check("[3] график перерисован с последним окном", latest.window === "4096, 4096" && latest.tiles > INFLIGHT_CAP && await frameDrawn(twice.page),
    `окна ${latest.window}, плиток ${latest.tiles}`)
  await twice.page.close()

  // --- [4] ---------------------------------------------------------------------------------------
  const mini = await openGraph(4)
  mark = mini.wire.frames.length
  mini.wire.hold()
  // Другая ширина окна программы — другой вид у мини-карты: её плитки встают в ту же очередь.
  await mini.page.setViewportSize({ width: 1300, height: 1000 })
  await waitStuck(mini)
  await mini.pick(16384)
  const changes = await waitChangeSent(mini, mark, 16384)
  mini.wire.release()
  await mini.wire.quiet("[4]")
  const oldIds = new Set(changes.map((aFrame) => aFrame.m.analysisId))
  const firstChange = mini.wire.frames.indexOf(changes[0]!)
  const late = mini.wire.frames.slice(firstChange).filter((aFrame) =>
    aFrame.out && aFrame.m.type === "spectrogram:get-tile" && oldIds.has(aFrame.m.analysisId) && (aFrame.m.viewBinCount ?? 999) <= 128).length
  check("[4] предусловие: мини-карта просила плитки прежнего анализа после смены параметров", late > 0, `${late}`)
  await checkClean("[4]", mini)
  info(`кадров спектра в [4]: ${mini.wire.frames.length}`)
  await mini.page.close()
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
  info(`последние кадры спектра:\n${(lastWire as SpectrumWire | null)?.tail(40) ?? ""}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-reconfigure-race", "смена параметров не оставляет запросов к удалённому анализу")
