// editor-tabs ET5.1 (ET-D11, пункт «жизнь вкладки»; ET-D2, ET-D16) — ЗАМОК жизни вкладки в работе.
//
// T-22 уже стережёт «удаление проекта закрывает его вкладку». Здесь — остальное из пункта:
//   1. ПЕРЕИМЕНОВАНИЕ меняет путь вкладки (Меню → Проект → «Переименовать…», настоящий жест): на том же
//      месте полосы вкладка с новым путём, старой нет, число вкладок прежнее, активная та же, показаны те же
//      дорожки; соседние вкладки не тронуты;
//   2. ВНЕШНЯЯ ПРАВКА файла ФОНОВОЙ вкладки БЕЗ незаписанных правок — молчаливая перезагрузка (ET-D16): ни
//      значка, ни диалога; при возврате вкладка уже показывает внешнюю версию;
//   3. то же при НЕЗАПИСАННЫХ правках — значок `[data-editor-tab-conflict]` на ярлыке фоновой вкладки;
//      диалог «Файл изменён снаружи» НЕ открывается, пока вкладка в фоне, а активная вкладка не прервана
//      (активна по-прежнему, правка в ней доезжает до её файла); при активации диалог открывается ОДИН
//      раз; выбор «Перечитать файл» принимает внешнюю версию, значок и диалог исчезают.
//
// КАК СОЗДАЁТСЯ «НЕЗАПИСАННАЯ ПРАВКА». Правки сами доезжают до файла (QA-I03), поэтому грязная модель живёт
// считаные сотни миллисекунд. Чтобы она дожила до внешней правки по ПРАВИЛУ, а не по гонке, запись ТОЛЬКО
// файла этой вкладки обрывается на сети страницы (`page.route` на `/api/audio/editor/save`, по имени файла
// в теле): модель остаётся с незаписанной правкой — ровно то состояние, которое ET-D16 называет «с правками».
// Запись других вкладок идёт как обычно.
//
// КОНТРОЛИ:
//   * детекторы значка и диалога СРАБАТЫВАЮТ там, где конфликт есть (пункт 3), поэтому их молчание в
//     пункте 2 — настоящее; наоборот, в пункте 3 конфликта нет, пока внешней правки не было;
//   * перед внешней правкой убеждаемся, что запись обрыта (файл на диске не изменился, запросов записи
//     оборвано > 0) — «правка не записана» проверена, а не предположена;
//   * наблюдатель сервера ВИДЕЛ обе внешние правки (строки `schedule watcher -> audio_schedule_changed`);
//   * переименование: до жеста вкладка со старым путём ЕСТЬ, нового пути нет (ожидаемое «после» ложно «до»).
//
// Звук не запускается. Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-et-tab-life.ts [--headed]
import { access, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"

import { chromium, type Page } from "playwright"

import { clickEditorTab, normalizeTabPath, preloadFixture, readEditorStrip } from "./app-driver.ts"
import {
  baseFreqCell, check, editBaseFreq, fileBaseFreqs, finish, gnauralXml, info, newRunMark, openAppWindow, openTrackEditor,
  ownTabs, say, showsMark, sleep, startTrail, tabOf, waitUntil,
} from "./et-scenario-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3423)
const CONFLICT_TITLE = /Файл изменён снаружи|File changed on disk/u

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const runMark = newRunMark()
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: join(tmpdir(), "mindwave-uitest", `et-tab-life-${Date.now()}-${process.pid}`) })
interface Fixture { readonly stem: string; path: string; readonly base: number }
const fixtureOf = (aKey: string, aBase: number): Fixture => {
  const stem = `etl-${aKey}-${runMark}`
  return { stem, path: join(sandbox.filesDir, `${stem}.gnaural`), base: aBase }
}
const A = fixtureOf("alfa", 140)
const B = fixtureOf("beta", 240)
const C = fixtureOf("gamma", 340)
/** Метка голоса — то, что видно в заголовке дорожки; внешняя версия отличается меткой. */
const write = async (aFixture: Fixture, aVoice: string, aBase = aFixture.base): Promise<void> => {
  await writeFile(aFixture.path, gnauralXml(aFixture.stem, [{ name: aVoice, entries: [[40, aBase, 4], [40, aBase + 50, 6]] }]), "utf8")
}
for (const f of [A, B, C]) await write(f, `${f.stem}-v1`)

const trail = await startTrail()
const watcherLines = (aFixture: Fixture, aFromMark: number): string[] =>
  trail.since(aFromMark, new RegExp(`schedule watcher -> audio_schedule_changed file=${aFixture.stem}\\.gnaural`, "u"))

const nameField = (aPage: Page) => aPage.locator('input[data-testid="project-name-input"]').first()
/** Настоящий жест: Меню → Проект → «Переименовать…» → имя → подтвердить (пункт бывает серым, пока проект открывается). */
async function renameActiveProject(aPage: Page, aNewName: string): Promise<void> {
  const deadline = Date.now() + 60_000
  for (;;) {
    await aPage.locator(".audio-page__menu-file").first().click({ timeout: 20_000 })
    await aPage.locator('.app-menu-list .q-item:has(i:text-is("folder_special"))').first().click({ timeout: 20_000 })
    const item = aPage.locator('.app-menu-list .q-item:has(i:text-is("drive_file_rename_outline"))').first()
    await item.waitFor({ timeout: 20_000 })
    const disabled = await item.evaluate((aEl) => aEl.classList.contains("disabled") || aEl.getAttribute("aria-disabled") === "true")
    if (!disabled) {
      await item.click({ timeout: 20_000 })
      break
    }
    if (Date.now() > deadline) throw new Error("пункт «Переименовать…» так и остался серым")
    await aPage.keyboard.press("Escape")
    await aPage.keyboard.press("Escape")
    await sleep(400)
  }
  await nameField(aPage).waitFor({ timeout: 20_000 })
  await nameField(aPage).fill(aNewName)
  await aPage.locator('[data-testid="project-name-confirm"]').first().click({ timeout: 20_000 })
}

const browser = await chromium.launch({ headless: !headed })
try {
  const { page, errors } = await openAppWindow(browser, sandbox, {
    floatingPanels: {
      "track-editor": { x: 20, y: 240, w: 800, h: 700 },
      "undo-journal": { x: 840, y: 240, w: 400, h: 480 },
      "project-name": { x: 1250, y: 40, w: 440, h: 320 },
    },
  })
  const dialogs = async (): Promise<number> => await page.locator(".q-dialog").filter({ hasText: CONFLICT_TITLE }).count()
  const badges = async (): Promise<number> => await page.locator("[data-editor-tab-strip] [data-editor-tab-conflict]").count()
  const titleOf = async (): Promise<string> => (await page.locator(".audio-page__output-section--spectrogram .tracks-panel__gtrack-header-title").first().innerText().catch(() => "")).trim()

  say("── подготовка: три вкладки A, B, C; активна B")
  for (const f of [A, B, C]) {
    await preloadFixture(page, f.path)
    await waitUntil(() => showsMark(page, `${f.stem}-v1`), (aOk) => aOk, 60_000)
  }
  await clickEditorTab(page, B.path)
  await waitUntil(() => showsMark(page, `${B.stem}-v1`), (aOk) => aOk, 30_000)

  // ── 1. переименование ─────────────────────────────────────────────────────────────────────────
  say("── 1. «Переименовать…» меняет путь вкладки")
  const oldB = B.path
  const renamed = join(dirname(oldB), `${B.stem}-ren.gnaural`)
  const beforeRename = await ownTabs(page, [A.path, oldB, C.path, renamed])
  check("предусловие: вкладка со СТАРЫМ путём B есть, вкладки с новым путём нет (ожидаемое «после» ложно «до»)",
    beforeRename.some((aTab) => normalizeTabPath(aTab.path) === normalizeTabPath(oldB)) && !beforeRename.some((aTab) => normalizeTabPath(aTab.path) === normalizeTabPath(renamed)) && beforeRename.length === 3,
    JSON.stringify(beforeRename.map((aTab) => aTab.name)))
  await renameActiveProject(page, `${B.stem}-ren`)
  const afterRename = await waitUntil(
    async () => await ownTabs(page, [A.path, oldB, C.path, renamed]),
    (aTabs) => aTabs.some((aTab) => normalizeTabPath(aTab.path) === normalizeTabPath(renamed)),
    60_000,
  )
  // Полоса осела: три одинаковых снимка подряд (переименование и открытие нового пути идут цепочкой шагов).
  let lastShape = ""
  let stable = 0
  const settledStrip = await waitUntil(async () => {
    const shape = JSON.stringify((await ownTabs(page, [A.path, oldB, C.path, renamed])).map((aTab) => aTab.name + (aTab.active ? "*" : "")))
    stable = shape === lastShape ? stable + 1 : 0
    lastShape = shape
    return { shape, stable }
  }, (aState) => aState.stable >= 3, 15_000, 300)
  const strip = await ownTabs(page, [A.path, oldB, C.path, renamed])
  info("полоса после переименования: " + settledStrip.value.shape)
  const renamedAt = strip.findIndex((aTab) => normalizeTabPath(aTab.path) === normalizeTabPath(renamed))
  check("после «Переименовать…» вкладка с НОВЫМ путём стоит на месте прежней (второй в полосе после A) и активна",
    afterRename.ok && renamedAt === 1 && strip[renamedAt]?.active === true,
    "позиция " + renamedAt + "; за " + afterRename.ms + " мс; " + settledStrip.value.shape)
  check("после «Переименовать…» вкладки со СТАРЫМ путём больше нет (файла по нему нет — вкладка вела бы в пустоту)",
    !strip.some((aTab) => normalizeTabPath(aTab.path) === normalizeTabPath(oldB)), settledStrip.value.shape)
  check("после «Переименовать…» вкладок по-прежнему три (A, B-переименованная, C), соседние не тронуты",
    strip.length === 3 && normalizeTabPath(strip[0]?.path ?? "") === normalizeTabPath(A.path) && strip.some((aTab) => normalizeTabPath(aTab.path) === normalizeTabPath(C.path)),
    settledStrip.value.shape)
  const moved = await access(renamed).then(() => true, () => false)
  const oldGone = await access(oldB).then(() => false, () => true)
  check("файл на диске переехал (новый путь есть, старого нет)", moved && oldGone, `новый=${moved}, старый исчез=${oldGone}`)
  check("переименованная вкладка по-прежнему показывает те же дорожки (голос B)", await showsMark(page, `${B.stem}-v1`), await titleOf())
  B.path = renamed

  // ── 2. внешняя правка фоновой вкладки без правок — молчаливая перезагрузка ─────────────────────
  say("── 2. внешняя правка файла фоновой A без незаписанных правок — молча")
  const markA = trail.mark()
  await write(A, `${A.stem}-ext`, A.base + 11)
  const sawA = await waitUntil(async () => { await trail.pump(); return watcherLines(A, markA).length > 0 }, (aOk) => aOk, 30_000, 200)
  check("КОНТРОЛЬ: наблюдатель сервера увидел внешнюю правку A", sawA.ok, `за ${sawA.ms} мс`)
  // Перезагрузка в фоне идёт по тому же сообщению; окно наблюдения — пока перезагрузка успеет и
  // значок/диалог, будь они, появились бы: ждём условия «след затих» (три пустых опроса).
  let quiet = 0
  while (quiet < 3) { quiet = (await trail.pump()).length === 0 ? quiet + 1 : 0; await sleep(500) }
  check("A в фоне: значка конфликта нет и диалога нет (правок не было — внешняя версия принята молча)",
    (await badges()) === 0 && (await dialogs()) === 0, `значков ${await badges()}, диалогов ${await dialogs()}`)
  check("активная вкладка B не прервана: активна, диалога нет", (await tabOf(page, B.path))?.active === true && (await dialogs()) === 0)
  await clickEditorTab(page, A.path)
  const aShows = await waitUntil(() => showsMark(page, `${A.stem}-ext`), (aOk) => aOk, 30_000, 50)
  check("возврат на A: уже показана ВНЕШНЯЯ версия (голос -ext), диалога нет",
    aShows.ok && (await dialogs()) === 0, `за ${aShows.ms} мс; заголовок: ${await titleOf()}`)
  await clickEditorTab(page, B.path)
  await waitUntil(() => showsMark(page, `${B.stem}-v1`), (aOk) => aOk, 30_000)

  // ── 3. внешняя правка фоновой вкладки С незаписанными правками — значок, диалог при активации ───
  say("── 3. то же при незаписанных правках — значок, диалог только при активации")
  await clickEditorTab(page, C.path)
  await waitUntil(() => showsMark(page, `${C.stem}-v1`), (aOk) => aOk, 30_000)
  await openTrackEditor(page)
  let abortedSaves = 0
  await page.route("**/api/audio/editor/save", async (aRoute) => {
    if ((aRoute.request().postData() ?? "").includes(C.stem)) {
      abortedSaves += 1
      await aRoute.abort()
      return
    }
    await aRoute.continue()
  })
  const cOnDisk = (await fileBaseFreqs(C.path)).join()
  await editBaseFreq(page, "0:0", "999", "0:1")
  const aborted = await waitUntil(async () => abortedSaves, (aCount) => aCount > 0, 15_000, 100)
  check("предусловие: запись C оборвана на сети, правка в модели не записана (файл C на диске прежний)",
    aborted.ok && (await fileBaseFreqs(C.path)).join() === cOnDisk && (await baseFreqCell(page, "0:0").inputValue()) === "999",
    `оборвано записей: ${abortedSaves}; в файле ${(await fileBaseFreqs(C.path)).join(", ")}; в таблице 0:0 = ${await baseFreqCell(page, "0:0").inputValue()}`)
  check("предусловие: до внешней правки конфликта нет — значка 0, диалога 0", (await badges()) === 0 && (await dialogs()) === 0)

  await clickEditorTab(page, B.path)
  await waitUntil(() => showsMark(page, `${B.stem}-v1`), (aOk) => aOk, 30_000)
  const markC = trail.mark()
  await write(C, `${C.stem}-ext`, C.base + 21)
  const badge = await waitUntil(badges, (aCount) => aCount > 0, 30_000, 100)
  const badgeTab = (await readEditorStrip(page)).filter((aTab) => aTab.path !== "").length
  const cTabHasBadge = await page.locator("[data-editor-tab-strip] [data-editor-tab]").evaluateAll(
    (aEls, aStem) => aEls.filter((aEl) => (aEl.getAttribute("data-tab-path") ?? "").includes(aStem) && aEl.querySelector("[data-editor-tab-conflict]") !== null && aEl.getAttribute("data-tab-conflict") === "true").length,
    C.stem)
  await trail.pump()
  check("КОНТРОЛЬ: наблюдатель сервера увидел внешнюю правку C", watcherLines(C, markC).length > 0, `строк: ${watcherLines(C, markC).length}`)
  check("значок конфликта появился на ярлыке C (и только на нём)", badge.ok && cTabHasBadge === 1 && badge.value === 1,
    `значков в полосе ${badge.value} за ${badge.ms} мс; на ярлыке C: ${cTabHasBadge} (вкладок ${badgeTab})`)
  // Окно «диалога нет»: значок уже стоит, то есть слой конфликт поднял; будь диалог над активной B — он был бы здесь.
  await sleep(1500)
  check("диалог «Файл изменён снаружи» НЕ открыт, пока C в фоне; активная B не прервана", (await dialogs()) === 0 && (await tabOf(page, B.path))?.active === true,
    `диалогов ${await dialogs()}`)
  await openTrackEditor(page)
  const bValue = String(B.base + 77)
  await editBaseFreq(page, "0:0", bValue, "0:1")
  const bWritten = await waitUntil(() => fileBaseFreqs(B.path), (aFreqs) => aFreqs[0] === bValue, 20_000)
  check("активная B не прервана: правка в ней доезжает до её файла, диалога по-прежнему нет", bWritten.ok && (await dialogs()) === 0,
    `в файле B: ${bWritten.value.join(", ")}`)

  await clickEditorTab(page, C.path)
  const opened = await waitUntil(dialogs, (aCount) => aCount > 0, 30_000, 100)
  await sleep(1000) // окно, в котором второй диалог того же конфликта успел бы открыться
  check("при активации C диалог открылся ровно ОДИН раз, значок ещё на месте (выбор не сделан)", opened.ok && (await dialogs()) === 1 && (await badges()) === 1,
    `диалогов ${await dialogs()}, значков ${await badges()}`)
  await page.locator(".q-dialog").filter({ hasText: CONFLICT_TITLE }).getByRole("button", { name: /Перечитать файл|Reload/u }).click({ timeout: 15_000 })
  const resolved = await waitUntil(async () => `${await dialogs()}/${await badges()}`, (aState) => aState === "0/0", 20_000, 100)
  const adopted = await waitUntil(() => showsMark(page, `${C.stem}-ext`), (aOk) => aOk, 20_000, 100)
  check("«Перечитать файл»: внешняя версия C принята (голос -ext), диалога и значка нет", resolved.ok && adopted.ok,
    `диалоги/значки: ${resolved.value}; заголовок: ${await titleOf()}`)
  await page.unroute("**/api/audio/editor/save")
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
info(`журнал сервера: ${sandbox.serverLogPath}`)
finish("scenario-et-tab-life", "переименование меняет путь вкладки; внешняя правка фоновой — молча, а с правками — значок и диалог только при активации")
