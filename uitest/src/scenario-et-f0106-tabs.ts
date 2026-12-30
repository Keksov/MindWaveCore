// editor-tabs ET5.1 (ET-D11, пункт «F-0106 во вкладках»; ET-D8, SWR-D4/D5/D6) — ЗАМОК приоритета и обрыва рендера
// вкладок. T-148 (scenario-file-switch-render.ts) стережёт тот же F-0106 на ВЫБОРЕ файла; здесь — то же на
// ВКЛАДКАХ и с тем, что добавил ET4.3: «фон» и «закрыто» — разные состояния спроса.
//
// Фаза 1 — ТРИ ДЛИННЫХ ФАЙЛА ПОДРЯД (L1, L2 по 9000 с, L3 — 3000 с, через 0.3 с):
//   * рендеры L1 и L2 (фоновые вкладки) идут с приоритетом Idle, рендер L3 (активная) — Normal: в ОДНОМ снимке
//     живых процессов ОС (`Get-Process … PriorityClass`) — не по словам сервера, а по классу процесса; в следе
//     сервера стоят строки `render понижен до idle (фон) файл=…` с pid этих процессов;
//   * активная L3 рисуется, НЕ ДОЖИДАЯСЬ фоновых: кадр L3 нарисован РАНЬШЕ, чем кончились рендеры L1 и L2
//     (по метке времени конца рендера в следе сервера против момента кадра на странице);
//   * фоновые рендеры ДОХОДЯТ ДО КЭША: строки конца рендера L1 и L2 есть, и возврат на L1 после этого кадр рисует
//     из кэша — нового рендера L1 нет.
// Фаза 2 — АКТИВАЦИЯ ВОЗВРАЩАЕТ ОБЫЧНЫЙ ПРИОРИТЕТ (P1, P2 по 9000 с): пока P1 в фоне — Idle; щелчок по вкладке P1 —
//   строка `render обычный приоритет (спрос)` и живой класс Normal; P2, ушедшая в фон, — Idle.
// Фаза 3 — ЗАКРЫТИЕ (Q1, Q2, Q3 по 9000 с): закрытая вкладка с идущим рендером — БРОШЕННЫЙ; брошенных больше двух
//   не держится: закрытие Q1 и Q2 ничего не обрывает (потолок два), закрытие Q3 (третий брошенный) обрывает
//   СТАРЕЙШИЙ — Q1: строка `render ОБОРВАН брошенный (третий) файл=Q1`, процесс Q1 погашен, Q2 и Q3 живы.
//
// КОНТРОЛИ: снимок процессов различает классы (Normal у L3 против Idle у L1/L2 в одном снимке); обрыв срабатывает
// ТОЛЬКО на третьем закрытии (после двух — ни одной строки ОБОРВАН и все процессы живы); сравнение «кадр раньше
// конца фоновых» имеет смысл, только если у L1/L2 строки конца вообще появились; перед фазой чужих процессов
// рендера в песочнице нет (предыдущая фаза доведена до конца).
//
// Частоты фикстур сдвинуты на случайную долю герца на прогон — рендер всегда свой, не из кэша; имена с меткой
// прогона. Процессы выбираются по каталогу песочницы в командной строке и никогда по имени программы.
// Звук не запускается. Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-et-f0106-tabs.ts [--headed]
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { clickEditorTab, preloadFixture } from "./app-driver.ts"
import {
  check, closeTab, finish, frameDrawn, gnauralXml, info, newRunMark, openAppWindow, removeOwnSandbox, renderProcs, say, showsMark, sleep,
  startTrail, waitUntil, type RenderProc, type Trail,
} from "./et-scenario-kit.ts"
import { PRIORITY_RETURNS } from "./processes.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3425)
const LONG_SEC = 9000
const MIDDLE_SEC = 3000
const OPEN_GAP_MS = 300

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const runMark = newRunMark()
const freqShift = Math.round(Math.random() * 500) / 100
const sandboxDirName = `et-f0106-tabs-${Date.now()}-${process.pid}`
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: join(tmpdir(), "mindwave-uitest", sandboxDirName), engineThreads: 1 })
const trail = await startTrail()

interface Fixture { readonly stem: string; readonly path: string }
let seed = 0
const makeFile = async (aKey: string, aSec: number): Promise<Fixture> => {
  seed += 1
  const stem = `efl-${aKey}-${runMark}`
  const path = join(sandbox.filesDir, `${stem}.gnaural`)
  const half = Math.round(aSec / 2)
  await writeFile(path, gnauralXml(stem, [{ name: stem, entries: [[half, 100 + seed * 11 + freqShift, 4], [half, 140 + seed * 11 + freqShift, 6]] }]), "utf8")
  return { stem, path }
}

const lineTime = (aLine: string): number => Date.parse(aLine.slice(0, aLine.indexOf(" ")))
const pidOf = (aLine: string): number | null => {
  const m = /pid=(\d+)/u.exec(aLine)
  return m === null ? null : Number(m[1])
}
/** Строки рендер-прохода о файле: `server | render <что> файл=<stem>.gnaural pid=…`. */
const renderLines = (aTrail: Trail, aStem: string, aWhat: RegExp, aFromMark = 0): string[] =>
  aTrail.since(aFromMark, new RegExp(`server \\| render .*файл=${aStem}\\.gnaural`, "u")).filter((aLine) => aWhat.test(aLine))
/**
 * Конец рендера файла: `render завершён файл=<stem>.gnaural pid=…` — её пишет единый пропуск, когда кончился процесс.
 * Прежний признак «wav ОТРЕНДЕРЕН ЗАНОВО» зависел от того, какой из ждущих дождался (F-0155; замена — BTR-D8).
 */
const renderEnd = (aStem: string, aFromMark = 0): string | undefined =>
  trail.since(aFromMark, new RegExp(`server \\| render завершён файл=${aStem}\\.gnaural `, "u"))[0]
const procOf = (aProcs: readonly RenderProc[], aStem: string): RenderProc | undefined => aProcs.find((aProc) => aProc.commandLine.includes(aStem))
const prioOf = (aProcs: readonly RenderProc[], aStem: string): string => procOf(aProcs, aStem)?.priority ?? "(нет процесса)"

/** Доведён до конца всё, что рендерилось в песочнице: перед фазой чужих процессов нет. */
async function waitNoRenders(aWhat: string): Promise<void> {
  const quiet = await waitUntil(() => renderProcs(sandboxDirName), (aProcs) => aProcs.length === 0, 240_000, 500)
  check(`предусловие (${aWhat}): процессов рендера этой песочницы нет`, quiet.ok, `живых: ${quiet.value.length} (ждали ${quiet.ms} мс)`)
}

const browser = await chromium.launch({ headless: !headed })
try {
  const { page, errors } = await openAppWindow(browser, sandbox, { floatingPanels: false })

  // ══ Фаза 1 ═══════════════════════════════════════════════════════════════════════════════════
  say("══ фаза 1: три длинных файла подряд (L1, L2 — 9000 с, L3 — 3000 с)")
  await waitNoRenders("фаза 1")
  const L1 = await makeFile("l1", LONG_SEC)
  const L2 = await makeFile("l2", LONG_SEC)
  const L3 = await makeFile("l3", MIDDLE_SEC)
  await trail.pump()
  const mark1 = trail.mark()
  for (const file of [L1, L2, L3]) {
    await preloadFixture(page, file.path)
    await sleep(OPEN_GAP_MS) // темп жеста «листаю»: рендеры наслаиваются (как CLICK_GAP_MS у T-148)
  }
  // Опрос: снимок живых процессов + след + кадр L3, пока не наберётся «все три живы» и кадр L3 не нарисован.
  interface Snapshot { readonly at: number; readonly procs: readonly RenderProc[] }
  const snapshots: Snapshot[] = []
  let framedAt: number | null = null
  const phase1 = await waitUntil(async () => {
    await trail.pump()
    if (framedAt === null && await showsMark(page, L3.stem) && await frameDrawn(page)) framedAt = Date.now()
    snapshots.push({ at: Date.now(), procs: await renderProcs(sandboxDirName) })
    return framedAt !== null && renderEnd(L3.stem, mark1) !== undefined
  }, (aDone) => aDone, 240_000, 100)
  await trail.pump()
  // Вне Windows рендер понижают через секунду без спроса (PRIORITY_SETTLE_MS): первый общий снимок застаёт прежние классы.
  const allThree = snapshots.filter((aSnap) => [L1, L2, L3].every((aFile) => procOf(aSnap.procs, aFile.stem) !== undefined))
  const together = PRIORITY_RETURNS ? allThree[0] : allThree.at(-1)
  info(`фаза 1: опрос ${phase1.ms} мс, снимков ${snapshots.length}; кадр L3 нарисован ${framedAt === null ? "НЕ" : `в +${framedAt - snapshots[0]!.at} мс от первого снимка`}`)
  check("три рендера шли одновременно (в одном снимке ОС живы процессы L1, L2 и L3) — очереди друг за другом нет",
    together !== undefined, together === undefined ? `снимков ${snapshots.length}, лучший: ${Math.max(...snapshots.map((aSnap) => aSnap.procs.length))} процесс(а)` : `pid ${together.procs.map((aProc) => aProc.pid).join(", ")}`)
  // У L3 запрещён только «(фон)»: «(брошен)» на миг даёт двойное открытие при показе файла (BTR-D7, BTR-D8).
  const lowered = [L1, L2].map((aFile) => renderLines(trail, aFile.stem, /понижен до idle \(фон\)/u, mark1))
  check("в следе сервера L1 и L2 понижены до idle как ФОНОВЫЕ (`понижен до idle (фон)` с pid), а L3 — нет",
    lowered.every((aList) => aList.length > 0) && renderLines(trail, L3.stem, /понижен до idle \(фон\)/u, mark1).length === 0,
    `L1: ${lowered[0]?.length}, L2: ${lowered[1]?.length}, L3: ${renderLines(trail, L3.stem, /понижен до idle \(фон\)/u, mark1).length}`)
  if (together !== undefined) {
    check("КОНТРОЛЬ + ГЛАВНОЕ: в том же снимке ОС рендер активной L3 — Normal, а рендеры фоновых L1 и L2 — Idle",
      prioOf(together.procs, L3.stem) === "Normal" && prioOf(together.procs, L1.stem) === "Idle" && prioOf(together.procs, L2.stem) === "Idle",
      `L1=${prioOf(together.procs, L1.stem)}, L2=${prioOf(together.procs, L2.stem)}, L3=${prioOf(together.procs, L3.stem)}`)
  }
  check("активная L3 нарисована (кадр спектра и дорожки)", framedAt !== null)

  // Фоновые рендеры доходят до кэша: ждём строки конца L1 и L2.
  const ends = await waitUntil(async () => { await trail.pump(); return [L1, L2].every((aFile) => renderEnd(aFile.stem, mark1) !== undefined) }, (aOk) => aOk, 240_000, 500)
  const endOf = (aFile: Fixture): number => lineTime(renderEnd(aFile.stem, mark1) ?? "")
  check("КОНТРОЛЬ: рендеры фоновых L1 и L2 дошли до конца (строки конца в следе) — фон не бросает работу", ends.ok, `за ${ends.ms} мс`)
  if (ends.ok && framedAt !== null) {
    check("активная L3 нарисована РАНЬШЕ, чем кончились рендеры фоновых L1 и L2 — она не дожидалась их",
      framedAt < endOf(L1) && framedAt < endOf(L2) && endOf(L3) < endOf(L1) && endOf(L3) < endOf(L2),
      `кадр L3 в ${new Date(framedAt).toISOString().slice(11, 23)}Z; конец рендера: L3 ${renderEnd(L3.stem, mark1)?.slice(11, 23)}, L1 ${renderEnd(L1.stem, mark1)?.slice(11, 23)}, L2 ${renderEnd(L2.stem, mark1)?.slice(11, 23)}`)
  }
  await waitNoRenders("конец фазы 1")
  const markReturn = trail.mark()
  await clickEditorTab(page, L1.path)
  const l1Back = await waitUntil(async () => await showsMark(page, L1.stem) && await frameDrawn(page), (aOk) => aOk, 120_000, 150)
  await sleep(1000)
  await trail.pump()
  check("возврат на L1: кадр нарисован из кэша — нового рендера L1 нет", l1Back.ok && renderEnd(L1.stem, markReturn) === undefined,
    `кадр за ${l1Back.ms} мс; новых строк конца рендера L1: ${renderEnd(L1.stem, markReturn) === undefined ? 0 : 1}`)

  // ══ Фаза 2 ═══════════════════════════════════════════════════════════════════════════════════
  say("══ фаза 2: щелчок по фоновой вкладке возвращает обычный приоритет")
  const P1 = await makeFile("p1", LONG_SEC)
  const P2 = await makeFile("p2", LONG_SEC)
  await trail.pump()
  const mark2 = trail.mark()
  for (const file of [P1, P2]) {
    await preloadFixture(page, file.path)
    await sleep(OPEN_GAP_MS)
  }
  const p1Idle = await waitUntil(async () => {
    await trail.pump()
    return renderLines(trail, P1.stem, /понижен до idle \(фон\)/u, mark2).length > 0 ? await renderProcs(sandboxDirName) : []
  }, (aProcs) => procOf(aProcs, P1.stem)?.priority === "Idle", 120_000, 150)
  check("предусловие: пока P1 в фоне, её рендер живой и Idle (живой класс процесса)", p1Idle.ok,
    `P1=${prioOf(p1Idle.value, P1.stem)}, P2=${prioOf(p1Idle.value, P2.stem)}`)
  const markClick = trail.mark()
  await clickEditorTab(page, P1.path)
  // Ждём ОДНОГО из двух исходов: строка «обычный приоритет (спрос)» для P1 или конец рендера P1. Каждый тик —
  // след и живой снимок процессов вместе, чтобы класс читался в момент строки.
  interface DemandTick { readonly line: boolean; readonly procs: readonly RenderProc[] }
  const demand = await waitUntil(async (): Promise<DemandTick> => {
    await trail.pump()
    return { line: renderLines(trail, P1.stem, /обычный приоритет \(спрос\)/u, markClick).length > 0, procs: await renderProcs(sandboxDirName) }
  }, (aTick) => aTick.line || procOf(aTick.procs, P1.stem) === undefined, 90_000, 150)
  await trail.pump()
  info(`после щелчка по P1: ${demand.ms} мс до исхода; строка спроса: ${demand.value.line}; P1=${prioOf(demand.value.procs, P1.stem)}; конец рендера P1 в следе: ${renderEnd(P1.stem, markClick) !== undefined}`)
  check("щелчок по вкладке P1 при идущем рендере: в следе `render обычный приоритет (спрос)` ДО конца рендера P1, живой класс P1 — Normal",
    demand.value.line && (!PRIORITY_RETURNS || prioOf(demand.value.procs, P1.stem) === "Normal"),
    `строка спроса: ${demand.value.line}; живой класс P1: ${prioOf(demand.value.procs, P1.stem)}; рендер P1 шёл ещё ${demand.ms} мс после щелчка на Idle (ET-D8: «активация возвращает обычный приоритет»)`)
  const loweredP2 = await waitUntil(async () => { await trail.pump(); return renderLines(trail, P2.stem, /понижен до idle \(фон\)/u, markClick).length > 0 }, (aOk) => aOk, 10_000, 100)
  check("P2, ушедшая в фон щелчком по P1, понижена до idle (строка следа `понижен до idle (фон)` после щелчка)", loweredP2.ok, `за ${loweredP2.ms} мс`)
  await waitNoRenders("конец фазы 2")

  // ══ Фаза 3 ═══════════════════════════════════════════════════════════════════════════════════
  say("══ фаза 3: закрытие вкладок с идущим рендером — брошенные, третий обрывает старейший")
  const Q = [await makeFile("q1", LONG_SEC), await makeFile("q2", LONG_SEC), await makeFile("q3", LONG_SEC)]
  await trail.pump()
  const mark3 = trail.mark()
  for (const file of Q) {
    await preloadFixture(page, file.path)
    await sleep(OPEN_GAP_MS)
  }
  const allAlive = await waitUntil(() => renderProcs(sandboxDirName), (aProcs) => Q.every((aFile) => procOf(aProcs, aFile.stem) !== undefined), 120_000, 150)
  check("предусловие: рендеры Q1, Q2 и Q3 идут одновременно", allAlive.ok, `процессов ${allAlive.value.length}`)
  const pids = Q.map((aFile) => procOf(allAlive.value, aFile.stem)?.pid ?? null)
  const abortedNow = (): string[] => trail.since(mark3, /server \| render ОБОРВАН/u)
  await closeTab(page, Q[0]!.path)
  await waitUntil(async () => { await trail.pump(); return renderLines(trail, Q[0]!.stem, /брошен/u, mark3).length > 0 }, (aOk) => aOk, 15_000, 100)
  await closeTab(page, Q[1]!.path)
  await waitUntil(async () => { await trail.pump(); return renderLines(trail, Q[1]!.stem, /брошен/u, mark3).length > 0 }, (aOk) => aOk, 15_000, 100)
  const afterTwo = await renderProcs(sandboxDirName)
  await trail.pump()
  check("КОНТРОЛЬ: после закрытия двух вкладок (брошенных двое — потолок) ничего не оборвано: нет строк ОБОРВАН, все три процесса живы",
    abortedNow().length === 0 && Q.every((aFile) => procOf(afterTwo, aFile.stem) !== undefined),
    `ОБОРВАН: ${abortedNow().length}; живых из трёх: ${Q.filter((aFile) => procOf(afterTwo, aFile.stem) !== undefined).length}`)
  await closeTab(page, Q[2]!.path)
  const aborted = await waitUntil(async () => { await trail.pump(); return abortedNow() }, (aLines) => aLines.length > 0, 30_000, 100)
  const abortedPid = aborted.value[0] === undefined ? null : pidOf(aborted.value[0])
  check("закрытие Q3 (третий брошенный) оборвало ровно одну работу — СТАРЕЙШУЮ, Q1 (`ОБОРВАН брошенный (третий) файл=Q1`)",
    aborted.value.length === 1 && aborted.value[0]!.includes(`файл=${Q[0]!.stem}.gnaural`), aborted.value.map((aLine) => aLine.slice(24, 150)).join(" | ") || "(ничего)")
  const q1Gone = await waitUntil(() => renderProcs(sandboxDirName), (aProcs) => abortedPid !== null && !aProcs.some((aProc) => aProc.pid === abortedPid), 20_000, 200)
  check("процесс оборванного Q1 погашен (его pid из строки следа больше не живёт), pid совпадает с тем, что был у Q1 до закрытий",
    q1Gone.ok && abortedPid === pids[0], `pid в следе ${abortedPid}, был ${pids[0]}`)
  const survivors = q1Gone.value
  check("брошенные Q2 и Q3 не оборваны: строк ОБОРВАН про них нет (рендер доходит до кэша)",
    !aborted.value.some((aLine) => aLine.includes(Q[1]!.stem) || aLine.includes(Q[2]!.stem)) && !abortedNow().some((aLine) => aLine.includes(Q[1]!.stem) || aLine.includes(Q[2]!.stem)),
    `живых сейчас: Q2=${procOf(survivors, Q[1]!.stem) !== undefined}, Q3=${procOf(survivors, Q[2]!.stem) !== undefined}`)
  await waitNoRenders("конец фазы 3")
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  // Девятитысячесекундные рендеры оставляют в кэше песочницы ≈9 ГБ WAV за прогон: убираем за собой (улики — в выводе).
  await removeOwnSandbox(sandbox.sandboxDir, "et-f0106-tabs-")
}
finish("scenario-et-f0106-tabs", "фон рендерится в idle, активная не ждёт фоновых, фон доходит до кэша; закрытый — брошенный, третий обрывает старейший")
