// editor-tabs ET5.1 (ET-D11, первый пункт: «вкладки и история») — ЗАМОК: у каждого файла своя вкладка со
// своими дорожками и СВОЕЙ историей правок; переключение вкладок историю не теряет и не смешивает.
//
// ЧТО СТЕРЕЖЁТСЯ (ET-D1, ET-D9, ET-D4 «Модель и картинка» по умолчанию):
//   1. три файла — три вкладки полосы, у каждой свои дорожки (заголовки дорожек АКТИВНОЙ панели называют
//      голоса именно её файла и не называют чужих);
//   2. правка в A → переход в B → правка в B → возврат в A: правка A на месте (модель жива в памяти), а
//      журнал A заново НЕ принимался — ни одного запроса цепочки журнала `GET /api/projects/undo-log?…` за
//      всё время ухода (след — сеть страницы, не догадка);
//   3. Ctrl+Z в A отменяет ТОЛЬКО правку A (файл A вернулся, файл B с правкой B не тронут: журнал не общий),
//      а Ctrl+Z в B — правку B;
//   4. повторное открытие A (штатный жест: «+» → недавний) вкладку не плодит, а активирует.
//
// КОНТРОЛИ (проверка, что главная проверка могла бы упасть, а не зеленеет сама):
//   * счётчик запросов журнала УВИДЕЛ запросы при первом открытии файлов (> 0) — иначе «ноль запросов при
//     возврате» ничего бы не значило (матчер мог не совпадать с адресом ручки);
//   * заголовки дорожек трёх файлов РАЗЛИЧИМЫ (метки разные) и переключаются вместе со щелчком — иначе
//     «у каждой вкладки свои дорожки» было бы истинно всегда;
//   * Ctrl+Z нажимается, только когда ожидаемое состояние ЛОЖНО до жеста (файл A = правка, а не исходное);
//   * открытие четвёртого файла ДОБАВЛЯЕТ вкладку (3 → 4): счёт вкладок способен расти, поэтому «повторное
//     открытие A их не прибавило» — утверждение, а не пустота.
//
// Звук в сценарии не запускается. Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-et-tabs-history.ts [--headed]
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { clickEditorTab, pickRecentFile, preloadFixture } from "./app-driver.ts"
import {
  baseFreqCell, check, editBaseFreq, fileBaseFreqs, finish, gnauralXml, info, laneTitles, newRunMark,
  openAppWindow, openTrackEditor, ownTabs, pressWindowKey, say, showsMark, sleep, tabOf, waitUntil,
} from "./et-scenario-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3420)

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const runMark = newRunMark()
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: join(tmpdir(), "mindwave-uitest", `et-tabs-history-${Date.now()}-${process.pid}`) })

interface Fixture { readonly mark: string; readonly path: string; readonly base: number }
const fixtureOf = (aKey: string, aBase: number): Fixture => {
  const mark = `eth-${aKey}-${runMark}`
  return { mark, path: join(sandbox.filesDir, `${mark}.gnaural`), base: aBase }
}
const A = fixtureOf("alfa", 150)
const B = fixtureOf("beta", 250)
const C = fixtureOf("gamma", 350)
const D = fixtureOf("delta", 450)
for (const f of [A, B, C, D]) {
  await writeFile(f.path, gnauralXml(f.mark, [{ name: f.mark, entries: [[40, f.base, 4], [40, f.base + 60, 6], [40, f.base + 90, 5]] }]), "utf8")
}

const browser = await chromium.launch({ headless: !headed })
try {
  const { page, errors } = await openAppWindow(browser, sandbox)
  /** Запросы цепочки журнала проекта (приём журнала с диска) — свидетель «журнал принимался заново». */
  const undoGets: string[] = []
  let undoInFlight = 0
  const isUndoGet = (aReq: { method(): string; url(): string }): boolean =>
    aReq.method() === "GET" && aReq.url().includes("/api/projects/undo-log")
  page.on("request", (aReq) => {
    if (!isUndoGet(aReq)) return
    undoGets.push(aReq.url())
    undoInFlight += 1
  })
  page.on("requestfinished", (aReq) => { if (isUndoGet(aReq)) undoInFlight -= 1 })
  page.on("requestfailed", (aReq) => { if (isUndoGet(aReq)) undoInFlight -= 1 })
  /**
   * Приём журнала открытого файла закончился: запрос его цепочки УШЁЛ (счёт вырос с `aFrom`), ответов не ждёт
   * ни один, и новых не было `aQuietMs`. Дорожки нового файла показываются РАНЬШЕ, чем уходит запрос его
   * журнала: счёт, снятый сразу по показу, на холодном прогоне ловил опоздавший запрос ЭТОГО файла как чужой
   * (R 2026-11-02, T-155 «новых запросов: 1» — первый прогон после сборки, одиночные — 13/13 зелёных).
   */
  const journalSettled = async (aFrom: number, aQuietMs = 600): Promise<boolean> => {
    let seen = undoGets.length
    let quietSince = Date.now()
    const waited = await waitUntil(async () => {
      if (undoGets.length !== seen) { seen = undoGets.length; quietSince = Date.now() }
      return undoGets.length > aFrom && undoInFlight === 0 && Date.now() - quietSince >= aQuietMs
    }, (aOk) => aOk, 30_000)
    return waited.ok
  }

  const shown = async (aFixture: Fixture, aOthers: readonly Fixture[]): Promise<boolean> => {
    const titles = await laneTitles(page)
    return titles.some((aTitle) => aTitle.includes(aFixture.mark)) && !titles.some((aTitle) => aOthers.some((aOther) => aTitle.includes(aOther.mark)))
  }
  const activate = async (aFixture: Fixture, aOthers: readonly Fixture[]): Promise<number> => {
    await clickEditorTab(page, aFixture.path)
    const waited = await waitUntil(() => shown(aFixture, aOthers), (aOk) => aOk, 30_000)
    if (!waited.ok) info(`не дождались дорожек ${aFixture.mark}: ${JSON.stringify(await laneTitles(page))}`)
    return waited.ms
  }

  // ── 1. три файла — три вкладки, у каждой свои дорожки ──────────────────────────────────────────
  say("── 1. три файла — три вкладки, у каждой свои дорожки")
  const getsBeforeOpen = undoGets.length
  for (const f of [A, B, C]) {
    await preloadFixture(page, f.path)
    const waited = await waitUntil(() => showsMark(page, f.mark), (aOk) => aOk, 60_000)
    info(`открыт ${f.mark}: дорожки показаны за ${waited.ms} мс`)
  }
  const strip = await ownTabs(page, [A.path, B.path, C.path])
  check("три файла — ровно три вкладки полосы, по порядку открытия",
    strip.length === 3 && strip[0]?.path.includes(A.mark) === true && strip[1]?.path.includes(B.mark) === true && strip[2]?.path.includes(C.mark) === true,
    JSON.stringify(strip.map((aTab) => aTab.name)))
  check("активна последняя открытая (C)", (await tabOf(page, C.path))?.active === true)
  check("КОНТРОЛЬ: счётчик журнала УВИДЕЛ запросы при первых открытиях файлов (иначе «ноль при возврате» ничего не значит)",
    undoGets.length > getsBeforeOpen, `GET undo-log при открытии трёх файлов: ${undoGets.length - getsBeforeOpen}`)

  const marks = [A, B, C]
  for (const f of marks) {
    const ms = await activate(f, marks.filter((aOther) => aOther !== f))
    const titles = await laneTitles(page)
    check(`у вкладки ${f.mark} свои дорожки: названы её голоса и не названы чужие`,
      await shown(f, marks.filter((aOther) => aOther !== f)), `за ${ms} мс; заголовки: ${JSON.stringify(titles)}`)
  }
  check("КОНТРОЛЬ: заголовки трёх файлов различимы (метки разные) — переключение действительно меняет экран",
    new Set(marks.map((aFixture) => aFixture.mark)).size === 3)

  // ── 2. правка в A → B (своя правка) → возврат в A ──────────────────────────────────────────────
  say("── 2. правка в A, переход в B (правка и там), возврат в A")
  await activate(A, [B, C])
  await openTrackEditor(page)
  await editBaseFreq(page, "0:0", "321", "0:1")
  const aWritten = await waitUntil(() => fileBaseFreqs(A.path), (aFreqs) => aFreqs[0] === "321", 20_000)
  check("правка A дошла до файла A сама (QA-I03)", aWritten.ok, `в файле A: ${aWritten.value.join(", ")} (за ${aWritten.ms} мс)`)

  const getsBeforeLeave = undoGets.length
  await activate(B, [A, C])
  await openTrackEditor(page)
  await editBaseFreq(page, "0:1", "654", "0:0")
  const bWritten = await waitUntil(() => fileBaseFreqs(B.path), (aFreqs) => aFreqs[1] === "654", 20_000)
  check("правка B дошла до файла B, файл A не тронут второй правкой",
    bWritten.ok && (await fileBaseFreqs(A.path))[0] === "321" && (await fileBaseFreqs(A.path))[1] === String(A.base + 60),
    `B: ${bWritten.value.join(", ")}; A: ${(await fileBaseFreqs(A.path)).join(", ")}`)

  await activate(A, [B, C])
  await openTrackEditor(page)
  const aCell = await waitUntil(() => baseFreqCell(page, "0:0").inputValue(), (aValue) => aValue === "321", 15_000)
  check("возврат в A: правка A на месте в открытой таблице (модель жива в памяти)", aCell.ok, `ячейка 0:0 = ${aCell.value}`)
  check("возврат в A: журнал заново НЕ принимался — ни одного GET undo-log за уход в B и возврат",
    undoGets.length === getsBeforeLeave, `новых запросов: ${undoGets.length - getsBeforeLeave}`)

  // ── 3. Ctrl+Z отменяет правку своей вкладки ────────────────────────────────────────────────────
  say("── 3. Ctrl+Z в A отменяет правку A, а не B")
  check("предусловие Ctrl+Z: правка A стоит в файле (ожидаемое состояние до жеста ЛОЖНО)",
    (await fileBaseFreqs(A.path))[0] === "321", (await fileBaseFreqs(A.path)).join(", "))
  await pressWindowKey(page, "ControlOrMeta+z")
  const aUndone = await waitUntil(() => fileBaseFreqs(A.path), (aFreqs) => aFreqs[0] === String(A.base), 20_000)
  check("Ctrl+Z в A вернул файл A к исходному", aUndone.ok, `в файле A: ${aUndone.value.join(", ")} (за ${aUndone.ms} мс)`)
  await sleep(1500) // окно, в котором чужая отмена успела бы дойти до файла B (условия нет: «ничего не случилось» ждать нечем)
  const bAfter = await fileBaseFreqs(B.path)
  check("правка B после Ctrl+Z в A цела (журналы вкладок не общие)", bAfter[1] === "654", bAfter.join(", "))
  const aTable = await waitUntil(() => baseFreqCell(page, "0:0").inputValue(), (aValue) => aValue === String(A.base), 10_000)
  check("таблица A показывает исходное значение после отмены", aTable.ok, `ячейка 0:0 = ${aTable.value}`)

  await activate(B, [A, C])
  await pressWindowKey(page, "ControlOrMeta+z")
  const bUndone = await waitUntil(() => fileBaseFreqs(B.path), (aFreqs) => aFreqs[1] === String(B.base + 60), 20_000)
  check("КОНТРОЛЬ: Ctrl+Z во вкладке B отменяет правку B (отмена идёт в активную вкладку, а не «в A всегда»)",
    bUndone.ok && (await fileBaseFreqs(A.path))[0] === String(A.base), `B: ${bUndone.value.join(", ")}; A: ${(await fileBaseFreqs(A.path)).join(", ")}`)

  // ── 4. повторное открытие активирует вкладку, а не плодит ──────────────────────────────────────
  say("── 4. повторное открытие файла активирует его вкладку")
  const getsBeforeD = undoGets.length
  await preloadFixture(page, D.path)
  await waitUntil(() => showsMark(page, D.mark), (aOk) => aOk, 60_000)
  info(`дорожки D показаны; запросов журнала D к этому моменту: ${undoGets.length - getsBeforeD}`)
  const withD = await ownTabs(page, [A.path, B.path, C.path, D.path])
  check("КОНТРОЛЬ: открытие четвёртого файла ДОБАВИЛО вкладку (3 → 4) — счёт вкладок способен расти",
    withD.length === 4, `вкладок: ${withD.length}`)
  check("открытие D: журнал нового файла принят и приём закончился (иначе его опоздавший запрос лёг бы в счёт A)",
    await journalSettled(getsBeforeD), `запросов журнала с открытия D: ${undoGets.length - getsBeforeD}; в полёте: ${undoInFlight}`)
  const getsBeforeReopen = undoGets.length
  await pickRecentFile(page, A.path)
  const reopened = await waitUntil(() => shown(A, [B, C, D]), (aOk) => aOk, 30_000)
  const afterReopen = await ownTabs(page, [A.path, B.path, C.path, D.path])
  check("повторное открытие A: активна вкладка A, новых вкладок нет (их по-прежнему 4)",
    reopened.ok && afterReopen.length === 4 && (await tabOf(page, A.path))?.active === true,
    `показ A за ${reopened.ms} мс; вкладки: ${JSON.stringify(afterReopen.map((aTab) => aTab.name + (aTab.active ? "*" : "")))}`)
  check("повторное открытие A: журнал не принимался заново", undoGets.length === getsBeforeReopen,
    `новых запросов: ${undoGets.length - getsBeforeReopen}${undoGets.length > getsBeforeReopen ? ` — ${undoGets.slice(getsBeforeReopen).join(" ; ")}` : ""}`)

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
finish("scenario-et-tabs-history", "у каждой вкладки свои дорожки и своя история; возврат не принимает журнал заново; Ctrl+Z — в активную; повторное открытие активирует")
