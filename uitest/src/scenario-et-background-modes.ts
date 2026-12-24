// editor-tabs ET5.1 (ET-D11, пункт «режимы фона»; ET-D4, ET-D13, ET-D24) — ЗАМОК трёх режимов фоновой вкладки.
//
// Один и тот же жест в каждом режиме — три файла подряд, возврат на первый — и одни и те же измерители;
// различие режимов видно в РАЗНИЦЕ измерений (поэтому каждый режим служит контролем двух других):
//   «Выгружать» (unload):       возврат — ОТКРЫТИЕ файла заново: журнал файла принимается с сервера снова
//                               (запросы цепочки `GET /api/projects/undo-log?…` > 0);
//   «Модель и картинка»:        уход в фон ОСВОБОЖДАЕТ анализы файла на сервере (след `file released … analyses=N`,
//                               N > 0, reason=background); возврат показывает кадр СРАЗУ, без песочных часов,
//                               журнал заново не принимается (0 запросов), к освобождённому анализу запросов нет;
//   «Держит всё» (keep-all):    анализы фоновых НЕ освобождаются (ни одной строки `file released` при уходе в
//                               фон; сервер ведёт фон: `file background …`); возврат — кадр сразу, без часов.
//   Сверх бюджета (ET-D24): в «Держит всё» файлы, чьи копии звука вместе больше предела 3 ГБ, — откатывается
//                               самая ДАВНЯЯ фоновая (`analysis evicted reason=budget`), показанная — никогда;
//                               возврат к откатанной переоткрывает её анализы.
//
// Режим «Модель и картинка» — умолчание продукта (окно без засева); «Выгружать» засеян в хранилище окна;
// «Держит всё» включается НАСТОЯЩИМ жестом — Меню → Настройки → «Внешний вид» → «Вкладки» → переключатель (`data-background-mode-option`),
// смена действует сразу и сохраняется (контроль: переключатель показывал умолчание до жеста, ключ хранилища
// стал `keep-all` после).
//
// КОНТРОЛИ: «кадр нарисован» мерится по ЧИСЛУ цветов холстов (однотонный холст — не кадр); «часов нет» —
// по реально видимым значкам загрузки, а измеритель проверен на заведомо загружающемся первом открытии файла
// (часы там БЫВАЮТ или кадра нет — иначе «часов нет при возврате» пусто); освобождения считаются на ТЕХ ЖЕ
// файлах в двух режимах с противоположным ожиданием.
//
// Звук не запускается. Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui. Бюджетная фаза держит ~3.8 ГБ копий звука
// в воркере и столько же WAV в кэше песочницы — при свободной памяти меньше 8 ГБ она НЕ ВЫПОЛНЯЕТСЯ (красная строка).
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-et-background-modes.ts [--headed]
import { writeFile } from "node:fs/promises"
import { freemem, tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { clickEditorTab, preloadFixture } from "./app-driver.ts"
import {
  check, editBaseFreq, finish, frameDrawn, gnauralXml, hourglasses, info, newRunMark, openAppWindow, openTrackEditor, removeOwnSandbox, say, showsMark, sleep, startTrail, waitUntil,
  type AppWindow, type Waited,
} from "./et-scenario-kit.ts"
import { viewKey } from "./hosts.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3424)
/** 4410 с — 778 МБ копии звука на файл: четыре не помещаются в бюджет 3 ГБ, три — помещаются (T-151). */
const LONG_SEC = 3600

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const runMark = newRunMark()
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: join(tmpdir(), "mindwave-uitest", `et-background-modes-${Date.now()}-${process.pid}`) })
const trail = await startTrail()

interface Fixture { readonly stem: string; readonly path: string }
let seed = 0
/** Файлы фазы: своё имя (метка режима и прогона), свои частоты — рендер всегда настоящий. */
const makeFiles = async (aPhase: string, aCount: number, aSec: number): Promise<Fixture[]> => {
  const files: Fixture[] = []
  for (let i = 0; i < aCount; i += 1) {
    seed += 1
    const stem = `ebm-${aPhase}-${i + 1}-${runMark}`
    const path = join(sandbox.filesDir, `${stem}.gnaural`)
    const half = Math.round(aSec / 2)
    await writeFile(path, gnauralXml(stem, [
      { name: stem, entries: [[half, 110 + seed * 9 + Math.random(), 4], [half, 150 + seed * 9, 6]] },
      { name: `${stem}-b`, entries: [[half, 200 + seed * 9, 5], [half, 230 + seed * 9, 7]] },
    ]), "utf8")
    files.push({ stem, path })
  }
  return files
}

interface ReturnReport {
  /** Кадр стоит на первом замере сразу после щелчка. */
  readonly immediateFrame: boolean
  /** Хоть раз за ~1 с после щелчка были видны часы. */
  readonly hourglassSeen: boolean
  /** Хоть раз за ~1 с после щелчка кадра НЕ было. */
  readonly frameMissingSeen: boolean
  readonly journalGets: number
  readonly frameLater: boolean
}

const undoGets: string[] = []

/** Возврат на вкладку жестом владельца и измерение первой секунды. */
async function returnTo(aPage: Page, aFixture: Fixture): Promise<ReturnReport> {
  const getsBefore = undoGets.length
  await clickEditorTab(aPage, aFixture.path)
  await aPage.evaluate(() => new Promise((aResolve) => requestAnimationFrame(() => aResolve(null))))
  const immediateFrame = await frameDrawn(aPage)
  let hourglassSeen = false
  let frameMissingSeen = !immediateFrame
  for (let i = 0; i < 16; i += 1) {
    if ((await hourglasses(aPage)) > 0) hourglassSeen = true
    if (!(await frameDrawn(aPage))) frameMissingSeen = true
    await sleep(60)
  }
  const later = await waitUntil(() => frameDrawn(aPage), (aOk) => aOk, 60_000, 150)
  await sleep(500) // хвост плиток дорисовывается
  return { immediateFrame, hourglassSeen, frameMissingSeen, journalGets: undoGets.length - getsBefore, frameLater: later.ok }
}

/** Открыть файлы подряд; каждый ждёт СВОЕГО кадра (рендер не наслаивается на следующий жест). */
async function openAll(aPage: Page, aFiles: readonly Fixture[]): Promise<{ firstOpenHourglass: boolean; firstOpenFrameMissing: boolean }> {
  let firstOpenHourglass = false
  let firstOpenFrameMissing = false
  for (const [index, file] of aFiles.entries()) {
    await preloadFixture(aPage, file.path)
    await waitUntil(() => showsMark(aPage, file.stem), (aOk) => aOk, 60_000)
    if (index === 0) {
      // Измеритель часов/кадра на ЗАВЕДОМО загружающемся первом открытии: холодный кэш — кадра ещё нет.
      for (let i = 0; i < 10; i += 1) {
        if ((await hourglasses(aPage)) > 0) firstOpenHourglass = true
        if (!(await frameDrawn(aPage))) firstOpenFrameMissing = true
        await sleep(40)
      }
    }
    const drawn = await waitUntil(() => frameDrawn(aPage), (aOk) => aOk, 90_000, 150)
    info(`открыт ${file.stem}: кадр за ${drawn.ms} мс`)
    await sleep(700) // хвост плиток
  }
  return { firstOpenHourglass, firstOpenFrameMissing }
}

const releasedOf = (aStem: string, aFromMark: number): { analyses: number; line: string }[] =>
  trail.since(aFromMark, new RegExp(`file released file=${aStem}\\.gnaural analyses=\\d+`, "u")).map((aLine) => ({
    analyses: Number(/analyses=(\d+)/u.exec(aLine)?.[1] ?? "0"), line: aLine,
  }))
const backgroundedOf = (aStem: string, aFromMark: number): string[] =>
  trail.since(aFromMark, new RegExp(`file background \\(shown: \\S+\\) file=${aStem}\\.gnaural`, "u"))

const watchWindow = (aWindow: AppWindow): void => {
  aWindow.page.on("request", (aReq) => {
    if (aReq.method() === "GET" && aReq.url().includes("/api/projects/undo-log")) undoGets.push(aReq.url())
  })
}

const browser = await chromium.launch({ headless: !headed })
try {
  // ══ «Выгружать» ═══════════════════════════════════════════════════════════════════════════════
  say("══ режим «Выгружать»")
  {
    const win = await openAppWindow(browser, sandbox, { backgroundMode: "unload", floatingPanels: false })
    watchWindow(win)
    const files = await makeFiles("unload", 3, 60)
    await trail.pump()
    const mark = trail.mark()
    const first = await openAll(win.page, files)
    check("КОНТРОЛЬ измерителя: на холодном первом открытии файла кадра ещё нет или видны часы (измеритель способен их увидеть)",
      first.firstOpenFrameMissing || first.firstOpenHourglass, `кадра не было: ${first.firstOpenFrameMissing}, часы: ${first.firstOpenHourglass}`)
    await trail.pump()
    const back = await returnTo(win.page, files[0]!)
    await trail.pump()
    info(`возврат на ${files[0]!.stem}: кадр сразу=${back.immediateFrame}, часы=${back.hourglassSeen}, кадра не было=${back.frameMissingSeen}, запросов журнала=${back.journalGets}`)
    check("«Выгружать»: возврат — открытие файла заново: журнал принимается с сервера снова (запросов цепочки > 0)",
      back.journalGets > 0, `GET undo-log при возврате: ${back.journalGets}`)
    check("«Выгружать»: картинка НЕ держалась — после щелчка кадра сразу нет (или видны часы), в отличие от «Модель и картинка»",
      back.frameMissingSeen || back.hourglassSeen, `кадр сразу=${back.immediateFrame}, часы=${back.hourglassSeen}`)
    check("«Выгружать»: после возврата кадр в итоге нарисован", back.frameLater)
    const unloadReleased = files.slice(0, 2).map((aFile) => releasedOf(aFile.stem, mark).length)
    info(`строк «file released» за фазу у первых двух файлов: ${unloadReleased.join(", ")}`)
    check("«Выгружать»: ошибок страницы нет", win.errors.length === 0, win.errors.slice(0, 3).join(" | "))
    await win.page.close()
  }

  // ══ «Модель и картинка» (умолчание) → переключение на «Держит всё» жестом ══════════════════════
  say("══ режим «Модель и картинка» (умолчание)")
  const win = await openAppWindow(browser, sandbox, { floatingPanels: false })
  watchWindow(win)
  const modeKey = viewKey("editor-background-mode")
  const radios = async (): Promise<string> => JSON.stringify(await win.page.evaluate(() =>
    [...document.querySelectorAll("[data-background-mode-option]")].map((aEl) => `${aEl.getAttribute("data-background-mode-option")}:${aEl.getAttribute("aria-checked")}`)))
  const openSettings = async (): Promise<void> => {
    await win.page.locator('button:has-text("Меню")').first().click({ timeout: 15_000 })
    await win.page.locator('.q-item:has-text("Настройки")').first().click({ timeout: 15_000 })
    // ET5.4 (ET-D28, владелец п. 26): режим фона — в разделе «Внешний вид», подраздел «Вкладки».
    await win.page.locator('.q-item:has-text("Внешний вид")').first().click({ timeout: 15_000 })
    await win.page.locator('[data-settings-subsection="tabs"]').first().waitFor({ timeout: 15_000 })
    await win.page.locator("[data-background-mode-option]").first().waitFor({ timeout: 15_000 })
  }
  {
    const files = await makeFiles("model", 3, 60)
    await trail.pump()
    const mark = trail.mark()
    await openAll(win.page, files)
    await trail.pump()
    const released = files.slice(0, 2).map((aFile) => releasedOf(aFile.stem, mark))
    info(`освобождено: ${files.slice(0, 2).map((aFile, i) => `${aFile.stem}:${released[i]!.map((aR) => aR.analyses).join("+") || "-"}`).join("; ")}`)
    check("«Модель и картинка»: уход alfa и beta в фон освободил их анализы на сервере (след: analyses > 0, reason=background)",
      released.every((aList) => aList.some((aR) => aR.analyses > 0 && aR.line.includes("reason=background"))),
      released.map((aList) => aList.map((aR) => aR.line.slice(28, 130)).join(" / ") || "(нет)").join(" || "))
    const markBack = trail.mark()
    const back = await returnTo(win.page, files[0]!)
    await trail.pump()
    const releasedLast = releasedOf(files[2]!.stem, markBack)
    const unknown = trail.since(markBack, /request for unknown analysis/u).length
    info(`возврат на ${files[0]!.stem}: кадр сразу=${back.immediateFrame}, часы=${back.hourglassSeen}, кадра не было=${back.frameMissingSeen}, запросов журнала=${back.journalGets}`)
    check("«Модель и картинка»: возврат — кадр стоит на ПЕРВОМ же замере после щелчка и ни разу не пропадал, песочных часов нет",
      back.immediateFrame && !back.frameMissingSeen && !back.hourglassSeen)
    check("«Модель и картинка»: журнал заново НЕ принимался (модель и история в памяти) — 0 запросов цепочки",
      back.journalGets === 0, `GET undo-log при возврате: ${back.journalGets}`)
    check("«Модель и картинка»: уход gamma в фон освободил её анализы, к освобождённому анализу запросов нет",
      releasedLast.some((aR) => aR.analyses > 0) && unknown === 0, `освобождений gamma ${releasedLast.length}; запросов к неизвестному анализу ${unknown}`)
    check("«Модель и картинка»: после возврата кадр на месте и позже", back.frameLater)

    // Переключатель настроек: умолчание показано, жест переключает и сохраняет.
    await openSettings()
    const before = await radios()
    check("КОНТРОЛЬ: переключатель в настройках показывает умолчание «Модель и картинка» (до жеста)",
      before.includes("model-and-frame:true") && before.includes("keep-all:false"), before)
    await win.page.locator('[data-background-mode-option="keep-all"]').first().click({ timeout: 15_000 })
    const stored = await waitUntil(() => win.page.evaluate((aKey) => localStorage.getItem(aKey), modeKey), (aValue) => aValue === "keep-all", 10_000)
    check("переключение «Держит всё» сохранено в хранилище окна и переключатель его показывает",
      stored.ok && (await radios()).includes("keep-all:true"), `ключ ${modeKey} = ${stored.value}; ${await radios()}`)
    await win.page.keyboard.press("Escape")
    await sleep(500)
  }

  // ══ «Держит всё» ═══════════════════════════════════════════════════════════════════════════════
  say("══ режим «Держит всё» (включён в настройках жестом)")
  {
    const files = await makeFiles("keep", 3, 60)
    await trail.pump()
    const mark = trail.mark()
    await openAll(win.page, files)
    await trail.pump()
    const released = files.slice(0, 2).map((aFile) => releasedOf(aFile.stem, mark).length)
    const backgrounded = files.slice(0, 2).map((aFile) => backgroundedOf(aFile.stem, mark).length)
    info(`освобождений: ${released.join(", ")}; «file background»: ${backgrounded.join(", ")}`)
    check("«Держит всё»: уход alfa и beta в фон анализы НЕ освободил (ни одной строки «file released» у них)",
      released.every((aCount) => aCount === 0), `строк: ${released.join(", ")}`)
    check("КОНТРОЛЬ: сервер ведёт фон — открытие другого файла перевело alfa и beta в фон («file background»), то есть след способен говорить об этих файлах",
      backgrounded.every((aCount) => aCount > 0), `строк: ${backgrounded.join(", ")}`)
    const markBack = trail.mark()
    const back = await returnTo(win.page, files[0]!)
    await trail.pump()
    info(`возврат на ${files[0]!.stem}: кадр сразу=${back.immediateFrame}, часы=${back.hourglassSeen}, кадра не было=${back.frameMissingSeen}, запросов журнала=${back.journalGets}`)
    check("«Держит всё»: возврат — кадр стоит на первом замере и не пропадал, часов нет, журнал заново не принимался",
      back.immediateFrame && !back.frameMissingSeen && !back.hourglassSeen && back.journalGets === 0, `запросов журнала ${back.journalGets}`)
    check("«Держит всё»: уход gamma в фон анализы не освободил", releasedOf(files[2]!.stem, markBack).length === 0)
    check("«Держит всё»: ошибок страницы нет", win.errors.length === 0, win.errors.slice(0, 3).join(" | "))
  }
  // ══ «Держит всё»: сверх бюджета откатывается самая давняя фоновая ════════════════════════════════
  // Бюджет сессии — 3 ГБ по различным копиям звука (SWR-D14); копия — на файл И КАНАЛ, стерео-файл 3600 с —
  // ≈1.27 ГБ. Два таких файла помещаются (≈2.5 ГБ), третий — нет (≈3.8 ГБ): после его правки, без нового открытия
  // (BTR-D5, F-0161), откатывается самая давняя ФОНОВАЯ (файл 1), остальные целы. Возврат к файлу 1 открывает его
  // готовый WAV отображением (QA-I115): бюджета он не занимает, и откатывать больше некого.
  say("══ режим «Держит всё»: бюджет памяти анализов (ET-D24)")
  await win.page.close()
  await win.context.close()
  const freeGb = freemem() / 1024 ** 3
  info(`свободной памяти до фазы: ${freeGb.toFixed(1)} ГБ (фаза держит до ~3.8 ГБ копий звука в воркере и столько же WAV на диске)`)
  if (freeGb < 8) {
    check("бюджетная фаза: памяти достаточно для трёх файлов по 3600 с (нужно ≥ 8 ГБ свободных)", false, `свободно ${freeGb.toFixed(1)} ГБ — фаза не выполнена`)
  } else {
    const budgetWin = await openAppWindow(browser, sandbox, { backgroundMode: "keep-all", floatingPanels: false })
    const longs = await makeFiles("budget", 3, LONG_SEC)
    await trail.pump()
    const budgetMark = trail.mark()
    const evictions = (aFromMark: number): { file: string; decodedMb: number }[] =>
      trail.since(aFromMark, /analysis evicted reason=budget /u).map((aLine) => ({
        file: /file=(\S+)/u.exec(aLine)?.[1] ?? "?", decodedMb: Number(/decodedMB=(\d+)/u.exec(aLine)?.[1] ?? "0"),
      }))
    const drawnOf = async (aFixture: Fixture): Promise<Waited<boolean>> =>
      await waitUntil(async () => { await trail.pump(); return await showsMark(budgetWin.page, aFixture.stem) && await frameDrawn(budgetWin.page) }, (aOk) => aOk, 240_000, 250)
    const names = (aList: readonly { file: string }[]): string => [...new Set(aList.map((aE) => aE.file))].join(", ") || "(ничего)"
    // F-0157 (триаж 2026-12-24): с F-0138 (QA-I115) анализ готового WAV отображён и частной памяти не держит — одно
    // открытие бюджета не занимает. Свою копию звука анализ получает от заплатки: правка первой точки меняет звук
    // с начала, и кусок заплатки — весь файл, те же ≈1.27 ГБ, на которые рассчитана фаза.
    const patchLines = (aFromMark: number): number => trail.since(aFromMark, /server \| patch solo=\S+ .*ranges=/u).length
    // Запросы к откатанному считаются с заплаток третьего файла: до них откатов нет (контроль ниже). Правка сама даёт след
    // «unknown analysis» — reconfigure меняет номер анализа, пока запрос к прежнему в пути; к бюджету он не относится.
    let evictMark = budgetMark
    for (const [index, file] of longs.entries()) {
      const before = evictions(budgetMark).length
      await preloadFixture(budgetWin.page, file.path)
      const drawn = await drawnOf(file)
      const editMark = trail.mark()
      await openTrackEditor(budgetWin.page)
      await editBaseFreq(budgetWin.page, "0:0", String(231 + index * 7 + (Date.now() % 97) / 10), "0:1")
      const patched = await waitUntil(async () => { await trail.pump(); return patchLines(editMark) }, (aN) => aN >= 2, 120_000, 250)
      check(`предусловие: правка файла ${index + 1} легла заплатками (своя копия звука)`, patched.ok, `заплаток ${patched.value} за ${patched.ms} мс`)
      evictMark = trail.mark()
      await sleep(2500) // предел сверяется, когда файл затих на 1,5 с после правки (BTR-D6), — дать проверке дойти до следа
      await trail.pump()
      info(`открыт ${file.stem}: кадр за ${drawn.ms} мс; новые вытеснения по бюджету: ${names(evictions(budgetMark).slice(before))}`)
      if (index === 1) {
        check("КОНТРОЛЬ: два файла по 3600 с (≈2.5 ГБ копий) бюджет 3 ГБ не превышают — вытеснений нет (откат не срабатывает вхолостую)",
          drawn.ok && evictions(budgetMark).length === 0, `вытеснений: ${evictions(budgetMark).length}`)
      }
    }
    // F-0161: копию третьего файла добавила правка — предел обязан сработать сам, без следующего открытия.
    await waitUntil(async () => { await trail.pump(); return evictions(budgetMark).length }, (aN) => aN >= 2, 15_000, 250)
    await sleep(500)
    await trail.pump()
    const afterThird = evictions(budgetMark)
    check("третий файл (≈3.8 ГБ вместе) превысил бюджет: после правки, без нового открытия, откатана САМАЯ ДАВНЯЯ фоновая — файл 1; более новая фоновая (2) и показанный (3) целы",
      afterThird.length > 0 && afterThird.every((aE) => aE.file === `${longs[0]!.stem}.gnaural`),
      `вытеснено: ${names(afterThird)} (decodedMB перед откатом: ${afterThird.map((aE) => aE.decodedMb).join(", ")})`)
    check("после отката бюджет соблюдён: последняя запись следа уже не выше предела — анализы файла 1 откатаны ЦЕЛИКОМ (копия одного файла — две, по каналам)",
      afterThird.length >= 2, `вытеснено анализов: ${afterThird.length}`)
    const markReturn = trail.mark()
    await clickEditorTab(budgetWin.page, longs[0]!.path)
    const back = await drawnOf(longs[0]!)
    await sleep(1500)
    await trail.pump()
    const afterReturn = evictions(markReturn)
    check("возврат к откатанному файлу 1: анализы открыты заново и кадр нарисован; открытие отображено и бюджета не занимает — больше никто не откатан",
      back.ok && afterReturn.length === 0 && trail.since(markReturn, /server \| open solo=mix acquireMs=/u).length > 0,
      `кадр за ${back.ms} мс; вытеснено: ${names(afterReturn)}`)
    check("бюджетная фаза: запросов к откатанному анализу нет, ошибок страницы нет",
      trail.since(evictMark, /request for unknown analysis/u).length === 0 && budgetWin.errors.length === 0,
      `запросов к неизвестному анализу: ${trail.since(evictMark, /request for unknown analysis/u).length}; ошибок: ${budgetWin.errors.slice(0, 2).join(" | ")}`)
    await budgetWin.page.close()
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  // Бюджетная фаза оставляет в кэше песочницы ~3–4 ГБ WAV: убираем за собой (улики — в выводе прогона).
  await removeOwnSandbox(sandbox.sandboxDir, "et-background-modes-")
}
finish("scenario-et-background-modes", "три режима фона различаются именно так, как решено: выгрузка, освобождение анализов, удержание")
