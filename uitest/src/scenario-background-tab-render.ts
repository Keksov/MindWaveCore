// background-tab-render BTR2.1 (F-0158, F-0161; BTR-D1…D6) — ЗАМОК: вкладка в фоне дорисовывается, а предел памяти
// анализов держится и после правки.
//
// Что было сломано. F-0158: уходя в фон, график отменял своё открытие на сервере, рендер вкладки становился не
// «фоновым», а «брошенным», и третий такой обрывал старейшего — возврат на первую из трёх вкладок рендерил её заново.
// F-0161: предел памяти анализов (3 ГБ) сверялся только при открытии анализа, и правка, добавившая копию звука,
// превышала его до следующего открытия файла.
//
// Раунды:
//   [1] в КАЖДОМ из трёх режимов фоновых вкладок («Выгружать», «Модель и картинка», «Держит всё») — три файла подряд:
//       рендеры первых двух — «фон» и класс Idle у процесса ОС, у показанного — Normal; ни одного ОБОРВАН; каждый
//       файл рендерится один раз и до конца; возврат на первый — без нового рендера;
//   [2] возврат на вкладку при ИДУЩЕМ рендере, когда две соседние уже закрыты (их рендеры — брошенные, потолок в два
//       занят): рендер показанной возвращается на обычный приоритет и завершается ТЕМ ЖЕ процессом. Раунд ловит
//       «почти исправление», где уход отмену не шлёт, а возврат шлёт: показанная на миг становится третьей брошенной;
//   [3] КОНТРОЛЬ — закрытое по-прежнему бросается: две закрытые вкладки ничего не обрывают, третья обрывает
//       старейшую, и только её;
//   [4] «Держит всё», предел 1 ГБ (настройка программы), правка третьего файла по 1200 с: вытеснена давнейшая фоновая
//       БЕЗ новой регистрации анализа, показанный цел. То же при пределе по умолчанию, 3 ГБ, держит T-159.
//
// На коде до BTR1.1 и BTR1.2 падают [1], [2] и [4], контроль [3] зелёный: в нём вкладку закрывают, не уводя в фон.
//
// Частоты фикстур сдвинуты на случайную долю герца, имена — с меткой прогона: рендер всегда свой, не из кэша.
// Процессы выбираются по каталогу песочницы в командной строке. Звук не запускается. Раунд [4] держит ~1.3 ГБ копий
// звука в воркере: при свободной памяти меньше 3 ГБ он НЕ ВЫПОЛНЯЕТСЯ (красная строка).
// Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-background-tab-render.ts [--headed] [--rounds=1,2,3,4]
// (часть раундов — для разбора; замком считается только полный прогон, и частичный в конце так и называется).
import { writeFile } from "node:fs/promises"
import { freemem, tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { clickEditorTab, preloadFixture } from "./app-driver.ts"
import {
  check, closeTab, editBaseFreq, finish, frameDrawn, gnauralXml, info, newRunMark, openAppWindow, openTrackEditor, removeOwnSandbox,
  renderProcs, say, showsMark, sleep, startTrail, waitUntil, type AppWindow, type AppWindowOptions, type RenderProc,
} from "./et-scenario-kit.ts"
import { PRIORITY_RETURNS } from "./processes.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3483)
const roundsArg = process.argv.find((aArg) => aArg.startsWith("--rounds="))?.slice("--rounds=".length)
const rounds = new Set((roundsArg ?? "1,2,3,4").split(","))
/** Движок песочницы — в два потока (engineThreads, GRS-D13): на всех ядрах рендеры кончаются раньше жеста, а в один поток
 *  нет `--range`, то есть заплаток [4]. [1], [3]: рендер в одиночку — секунды, втроём — дольше: хватает на снимок процессов ОС, пока идут все три. */
const LONG_SEC = 5000
const SHOWN_SEC = 2500
/** [2]: рендер первой обязан ещё идти, когда две соседние открыты и закрыты. */
const RETURN_SEC = 9000
/** [4]: стерео-файл 1200 с, правленный с первой точки, — ≈0.42 ГБ своих копий звука: два в предел помещаются, три — нет. */
const BUDGET_GB = 1
const BUDGET_SEC = 1200
/** Темп жеста «листаю вкладки»: рендеры наслаиваются. */
const OPEN_GAP_MS = 300

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const runMark = newRunMark()
const freqShift = Math.round(Math.random() * 500) / 100
const sandboxDirName = `background-tab-render-${Date.now()}-${process.pid}`
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: join(tmpdir(), "mindwave-uitest", sandboxDirName), engineThreads: 2 })
const trail = await startTrail()

interface Fixture { readonly stem: string; readonly path: string }
let seed = 0
const makeFile = async (aKey: string, aSec: number): Promise<Fixture> => {
  seed += 1
  const stem = `btr-${aKey}-${runMark}`
  const path = join(sandbox.filesDir, `${stem}.gnaural`)
  const half = Math.round(aSec / 2)
  const base = 100 + seed * 7 + freqShift
  await writeFile(path, gnauralXml(stem, [{ name: stem, entries: [[half, base, 4], [half, base + 40, 6]] }]), "utf8")
  return { stem, path }
}

/** Строки единого пропуска о файле: `server | render <что> файл=<stem>.gnaural pid=…`. */
const renderLines = (aFile: Fixture, aFromMark: number, aWhat: RegExp): string[] =>
  trail.since(aFromMark, new RegExp(`server \\| render .*файл=${aFile.stem}\\.gnaural`, "u")).filter((aLine) => aWhat.test(aLine))
const STARTED = /render начат/u
const FINISHED = /render завершён/u
const BACKGROUND = /понижен до idle \(фон\)/u
/** Ждать только с отметки ПЕРЕД закрытием: при показе файл открывается дважды (BTR-D7) и на миг тоже «брошен». */
const ABANDONED = /понижен до idle \(брошен\)|-> брошен/u
const NORMAL = /обычный приоритет/u
const ABORTED = /ОБОРВАН/u
const abortedLines = (aFromMark: number): string[] => trail.since(aFromMark, /server \| render ОБОРВАН/u)
const short = (aLines: readonly string[]): string => aLines.map((aLine) => aLine.replace(/^.*server \| /u, "").slice(0, 110)).join(" | ") || "(нет)"
const pidOf = (aLine: string | undefined): number | null => {
  const m = /pid=(\d+)/u.exec(aLine ?? "")
  return m === null ? null : Number(m[1])
}
const procOf = (aProcs: readonly RenderProc[], aFile: Fixture): RenderProc | undefined => aProcs.find((aProc) => aProc.commandLine.includes(aFile.stem))
const prioOf = (aProcs: readonly RenderProc[], aFile: Fixture): string => procOf(aProcs, aFile)?.priority ?? "(нет процесса)"

const waitNoRenders = async (aWhat: string): Promise<void> => {
  const quiet = await waitUntil(() => renderProcs(sandboxDirName), (aProcs) => aProcs.length === 0, 240_000, 400)
  check(`предусловие (${aWhat}): процессов рендера этой песочницы нет`, quiet.ok, `живых ${quiet.value.length}, ждали ${quiet.ms} мс`)
  await trail.pump()
}
const waitLine = async (aFile: Fixture, aFromMark: number, aWhat: RegExp, aTimeoutMs = 60_000): Promise<boolean> =>
  (await waitUntil(async () => { await trail.pump(); return renderLines(aFile, aFromMark, aWhat).length > 0 }, (aOk) => aOk, aTimeoutMs, 50)).ok
const waitFrame = async (aPage: Page, aFile: Fixture, aTimeoutMs = 120_000) =>
  await waitUntil(async () => await showsMark(aPage, aFile.stem) && await frameDrawn(aPage), (aOk) => aOk, aTimeoutMs, 150)

const browser = await chromium.launch({ headless: !headed })
const inWindow = async (aOptions: AppWindowOptions, aRun: (aWindow: AppWindow) => Promise<void>): Promise<void> => {
  const win = await openAppWindow(browser, sandbox, { floatingPanels: false, ...aOptions })
  try {
    await aRun(win)
    check("ошибок страницы нет", win.errors.length === 0, win.errors.slice(0, 3).join(" | "))
  } finally {
    await win.context.close().catch(() => undefined)
  }
}
/** Раунд — заголовок, тишина движка, своё окно; не выбран в --rounds — пропущен. */
const round = async (aId: string, aTitle: string, aOptions: AppWindowOptions, aRun: (aWindow: AppWindow) => Promise<void>): Promise<void> => {
  if (!rounds.has(aId)) return
  say(`══ [${aId}] ${aTitle}`)
  await waitNoRenders(`[${aId}]`)
  await inWindow(aOptions, aRun)
}

try {
  // ══ [1] ══════════════════════════════════════════════════════════════════════════════════════
  for (const [mode, title] of [["unload", "Выгружать"], ["model-and-frame", "Модель и картинка"], ["keep-all", "Держит всё"]] as const) {
    await round("1", `«${title}»: три файла подряд, фоновые дорисовываются`, { backgroundMode: mode }, async ({ page }) => {
      const files = [await makeFile(`${mode}-1`, LONG_SEC), await makeFile(`${mode}-2`, LONG_SEC), await makeFile(`${mode}-3`, SHOWN_SEC)]
      const [first, second, shown] = files as [Fixture, Fixture, Fixture]
      await trail.pump()
      const mark = trail.mark()
      for (const file of files) {
        await preloadFixture(page, file.path)
        await sleep(OPEN_GAP_MS)
      }
      // Ждём ИСХОДА: оборванный рендер в снимок уже не попадёт и до конца не дойдёт — его ждать нечего.
      const seen = new Set<string>()
      const states = (aProcs: readonly RenderProc[]): string => files.map((aFile, i) => `${i + 1}=${prioOf(aProcs, aFile)}`).join(", ")
      const together = await waitUntil(async () => { const procs = await renderProcs(sandboxDirName); seen.add(states(procs)); return procs },
        (aProcs) => prioOf(aProcs, first) === "Idle" && prioOf(aProcs, second) === "Idle" && prioOf(aProcs, shown) === "Normal", 10_000, 50)
      check(`[1] ${mode}: в одном снимке ОС рендеры ушедших в фон — Idle, показанной — Normal`, together.ok,
        together.ok ? states(together.value) : `снимки: ${[...seen].join(" | ")}`)
      const ended = await waitUntil(async () => { await trail.pump(); return files.every((aFile) => renderLines(aFile, mark, FINISHED).length + renderLines(aFile, mark, ABORTED).length > 0) }, (aOk) => aOk, 120_000, 200)
      await waitNoRenders(`[1] ${mode}: рендеры кончились`)
      check(`[1] ${mode}: первые два понижены как ФОНОВЫЕ, показанный — нет`,
        renderLines(first, mark, BACKGROUND).length > 0 && renderLines(second, mark, BACKGROUND).length > 0 && renderLines(shown, mark, BACKGROUND).length === 0)
      check(`[1] ${mode}: ни один рендер не оборван`, abortedLines(mark).length === 0, short(abortedLines(mark)))
      check(`[1] ${mode}: каждый файл отрендерен один раз и до конца`,
        ended.ok && files.every((aFile) => renderLines(aFile, mark, STARTED).length === 1 && renderLines(aFile, mark, FINISHED).length === 1),
        files.map((aFile, i) => `${i + 1}: начат ${renderLines(aFile, mark, STARTED).length}, завершён ${renderLines(aFile, mark, FINISHED).length}`).join("; "))
      const back = trail.mark()
      await clickEditorTab(page, first.path)
      const drawn = await waitFrame(page, first)
      await sleep(1000)
      await trail.pump()
      check(`[1] ${mode}: возврат на первую вкладку — кадр нарисован без нового рендера`, drawn.ok && renderLines(first, back, STARTED).length === 0,
        `кадр за ${drawn.ms} мс; новых рендеров ${renderLines(first, back, STARTED).length}`)
    })
  }

  // ══ [2] ══════════════════════════════════════════════════════════════════════════════════════
  await round("2", "возврат на вкладку при идущем рендере, две соседние закрыты", {}, async ({ page }) => {
    const [first, second, third] = [await makeFile("r1", RETURN_SEC), await makeFile("r2", RETURN_SEC), await makeFile("r3", RETURN_SEC)]
    await trail.pump()
    const mark = trail.mark()
    for (const file of [first, second, third]) {
      await preloadFixture(page, file.path)
      await waitLine(file, mark, /render процесс/u)
      await sleep(OPEN_GAP_MS)
    }
    const pid = pidOf(renderLines(first, mark, /render процесс/u)[0])
    await trail.pump()
    const closing = trail.mark()
    await closeTab(page, second.path)
    check("[2] предусловие: закрытая вторая — брошенная", await waitLine(second, closing, ABANDONED, 10_000))
    const returned = trail.mark()
    await closeTab(page, third.path)
    const shown = await waitUntil(() => showsMark(page, first.stem), (aOk) => aOk, 15_000, 50)
    check("[2] предусловие: третья закрыта и брошена, показана первая", shown.ok && await waitLine(third, returned, ABANDONED, 10_000))
    const raised = await waitUntil(() => renderProcs(sandboxDirName), (aProcs) => !PRIORITY_RETURNS || prioOf(aProcs, first) === "Normal", 15_000, 50)
    await trail.pump()
    check("[2] рендер показанной вернулся на обычный приоритет (строка спроса и класс процесса ОС), процесс тот же",
      raised.ok && procOf(raised.value, first)?.pid === pid && renderLines(first, returned, NORMAL).length > 0,
      `класс ${prioOf(raised.value, first)}, pid ${procOf(raised.value, first)?.pid ?? "—"}, был ${pid}`)
    const drawn = await waitFrame(page, first)
    await trail.pump()
    const finished = renderLines(first, mark, FINISHED)
    check("[2] рендер показанной завершён ТЕМ ЖЕ процессом: начат один раз, не оборван",
      finished.length === 1 && pidOf(finished[0]) === pid && renderLines(first, mark, STARTED).length === 1,
      `начат ${renderLines(first, mark, STARTED).length}, завершён ${short(finished)}; ОБОРВАН: ${short(abortedLines(mark))}`)
    check("[2] кадр показанной нарисован", drawn.ok, `за ${drawn.ms} мс`)
  })

  // ══ [3] ══════════════════════════════════════════════════════════════════════════════════════
  await round("3", "КОНТРОЛЬ: закрытые вкладки — брошенные, третья обрывает старейшую", {}, async ({ page }) => {
    const files = [await makeFile("q1", LONG_SEC), await makeFile("q2", LONG_SEC), await makeFile("q3", LONG_SEC)]
    await trail.pump()
    const mark = trail.mark()
    // Каждую закрывают ПОКАЗАННОЙ: в фон ни одна не уходит, и контроль не зависит от самой находки.
    for (const [index, file] of files.entries()) {
      await preloadFixture(page, file.path)
      const running = await waitLine(file, mark, /render процесс/u)
      await waitUntil(() => showsMark(page, file.stem), (aOk) => aOk, 15_000, 50)
      await sleep(OPEN_GAP_MS) // второе открытие показа (BTR-D7) уже прошло
      await trail.pump()
      const closing = trail.mark()
      await closeTab(page, file.path)
      const abandoned = await waitLine(file, closing, ABANDONED, 10_000)
      if (index === 1) {
        const alive = await renderProcs(sandboxDirName)
        await trail.pump()
        check("[3] две закрытые: обе брошены, живы и не оборваны (потолок — два)",
          running && abandoned && abortedLines(mark).length === 0 && files.slice(0, 2).every((aFile) => procOf(alive, aFile) !== undefined),
          `живых ${alive.length}; ОБОРВАН: ${short(abortedLines(mark))}`)
      }
    }
    const aborted = await waitUntil(async () => { await trail.pump(); return abortedLines(mark) }, (aLines) => aLines.length > 0, 20_000, 100)
    await waitNoRenders("[3]: рендеры кончились")
    check("[3] третья закрытая оборвала старейшую — и только её",
      aborted.ok && abortedLines(mark).length === 1 && abortedLines(mark)[0]!.includes(`файл=${files[0]!.stem}.gnaural`), short(abortedLines(mark)))
    check("[3] вторая и третья дошли до конца", files.slice(1).every((aFile) => renderLines(aFile, mark, FINISHED).length === 1))
  })

  // ══ [4] ══════════════════════════════════════════════════════════════════════════════════════
  await round("4", "«Держит всё»: правка третьего файла вытесняет давнейшую фоновую без нового открытия", { backgroundMode: "keep-all" }, async ({ page }) => {
    const freeGb = freemem() / 1024 ** 3
    if (freeGb < 3) {
      check("[4] памяти достаточно (нужно ≥ 3 ГБ свободных)", false, `свободно ${freeGb.toFixed(1)} ГБ — раунд не выполнен`)
      return
    }
    const accepted = await fetch(`${sandbox.baseUrl}/api/analysis-memory`, {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ analysisMemory: { keepClosedShown: false, budgetGb: BUDGET_GB } }),
    })
    check(`[4] предусловие: предел памяти анализов — ${BUDGET_GB} ГБ, настройка принята`, accepted.ok, `ответ ${accepted.status}`)
    const files = [await makeFile("m1", BUDGET_SEC), await makeFile("m2", BUDGET_SEC), await makeFile("m3", BUDGET_SEC)]
    await trail.pump()
    const mark = trail.mark()
    const evicted = (): string[] => trail.since(mark, /analysis evicted reason=budget /u)
    let edited = mark
    for (const [index, file] of files.entries()) {
      await preloadFixture(page, file.path)
      const drawn = await waitFrame(page, file, 240_000)
      await openTrackEditor(page)
      await trail.pump()
      edited = trail.mark()
      // Правка первой точки меняет звук с начала: кусок заплатки — весь файл, у обоих каналов своя копия.
      await editBaseFreq(page, "0:0", String(231 + index * 7 + (Date.now() % 97) / 10), "0:1")
      const patched = await waitUntil(async () => { await trail.pump(); return trail.since(edited, /server \| patch solo=\S+ .*ranges=/u).length }, (aN) => aN >= 2, 120_000, 100)
      check(`[4] предусловие: файл ${index + 1} нарисован, правка легла заплатками`, drawn.ok && patched.ok, `заплаток ${patched.value} за ${patched.ms} мс`)
      if (index < 2) {
        await sleep(2500) // срок тишины 1,5 с и сама проверка: два файла предела не превышают — вытеснять нечего
        await trail.pump()
        check(`[4] КОНТРОЛЬ: правка файла ${index + 1} предел не превысила — вытеснений нет`, evicted().length === 0, short(evicted()))
      }
    }
    const gone = await waitUntil(async () => { await trail.pump(); return evicted() }, (aLines) => aLines.length >= 2, 20_000, 100)
    await sleep(1000)
    await trail.pump()
    const lines = evicted()
    const lastEviction = trail.lines.lastIndexOf(lines.at(-1) ?? "")
    // Регистрация анализа — единственное, что вытесняло до BTR1.2; её строка — `open … acquireMs=… analysisMs=…`.
    const registered = trail.lines.slice(edited, lastEviction < 0 ? undefined : lastEviction).filter((aLine) => /server \| open solo=\S+ acquireMs=\d+ analysisMs=/u.test(aLine))
    check("[4] правка третьего файла превысила предел — вытеснены ОБА канала файла 1 и только они",
      gone.ok && lines.every((aLine) => aLine.includes(`file=${files[0]!.stem}.gnaural `)), `за ${gone.ms} мс: ${short(lines)}`)
    check("[4] вытеснение пришло без новой регистрации анализа", lines.length > 0 && registered.length === 0, short(registered))
    check("[4] показанный третий цел: кадр на месте, запросов к вытесненному анализу после вытеснения нет",
      (await waitFrame(page, files[2]!, 15_000)).ok && lastEviction >= 0 && trail.since(lastEviction, /request for unknown analysis/u).length === 0)
    info(`decodedMB перед вытеснениями: ${lines.map((aLine) => /decodedMB=(\d+)/u.exec(aLine)?.[1]).join(", ")}`)
  })
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  // Часовые рендеры оставляют в кэше песочницы гигабайты WAV: убираем за собой (улики — в выводе прогона).
  await removeOwnSandbox(sandbox.sandboxDir, "background-tab-render-")
}
if (roundsArg !== undefined) finish("scenario-background-tab-render", `ЧАСТИЧНЫЙ ПРОГОН, раунды ${roundsArg}: замком не считается`)
finish("scenario-background-tab-render", "вкладка в фоне дорисовывается во всех трёх режимах, возврат её рендер не обрывает, закрытые обрываются по-прежнему, предел памяти держится после правки")
