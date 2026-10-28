// editor-tabs ET5.1 (ET-D11, пункт «звук») — ЗАМОК звука во вкладках: то, чего НЕ держит T-67
// (scenario-f0041-file-switch.ts).
//
// T-67 уже стережёт: переход в другую вкладку звук не трогает; Пуск/Пробел во вкладке неиграющего файла —
// ровно один audio_start; Пробел и сразу X — не заиграло ничего (F-0042 на жесте); старт с локального
// плейхеда, поставленного полем «Позиция». Здесь — остальное из пункта «звук» ET-D11:
//   1. пометка играющего файла — на ЕГО вкладке (data-tab-playing и значок), на других её нет;
//   2. плейхеда ТРАНСПОРТА во вкладке неиграющего файла нет: пока A играет и её позиция идёт вперёд,
//      наложение плейхеда в активной вкладке B пусто (по пикселям холста, не по полю);
//   3. клик по графику B (настоящий клик по холсту «Общая волна») ставит ЛОКАЛЬНЫЙ плейхед B (ET-D3, п. 14),
//      а играющий A не перемотан: серверу не ушёл ни один audio_seek, позиция A идёт без скачка;
//   4. закрытие вкладки НЕИГРАЮЩЕГО файла звук не трогает, закрытие вкладки ИГРАЮЩЕГО — останавливает его
//      (сервер получил ровно один audio_stop, транспорт в простое, пометки ни на одной вкладке).
//
// КОНТРОЛИ (каждая главная проверка могла бы упасть):
//   * в вкладке ИГРАЮЩЕГО файла то же наложение плейхеда НЕ пусто — пиксели считаются, и транспорт виден там,
//     где ему положено быть (иначе «в B пусто» зеленело бы на сломанном счётчике);
//   * тот же клик по графику в вкладке ИГРАЮЩЕГО файла — настоящая перемотка: audio_seek доходит до сервера
//     (счётчик строк `[ui:ws] audio_seek` способен считать), позиция прыгает на место клика;
//   * позиция A за окно наблюдения РЕАЛЬНО растёт (иначе «плейхеда нет, пока идёт транспорт» могло быть
//     «транспорт стоит»);
//   * закрытие вкладки C (не играет) НЕ даёт audio_stop — счётчик не срабатывает на любое закрытие;
//   * до Пуска ни одна вкладка не помечена и в A наложение пусто (ожидаемое «после» ложно «до»).
//
// Файлы по 600 с: заведомо длиннее любого ожидания замка (доигрывание не подменит результат). Нужен ЖИВОЙ
// движок (звуковое устройство): молчание движка — красная строка, не пропуск.
// Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-et-tab-sound.ts [--headed]
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { clickEditorTab, normalizeTabPath, preloadFixture, readEditorStrip, TRACKS_PANEL_SELECTOR } from "./app-driver.ts"
import {
  check, closeTab, finish, gnauralXml, info, newRunMark, openAppWindow, say, showsMark, sleep, storeView,
  tabOf, transportButton, waitUntil,
} from "./et-scenario-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { countLines, logSize, logTail } from "./ws-break-stand.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3421)
const SCHEDULE_SEC = 600

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры и запускает движок")
const runMark = newRunMark()
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: join(tmpdir(), "mindwave-uitest", `et-tab-sound-${Date.now()}-${process.pid}`) })
const fixture = (aKey: string): { mark: string; path: string } => ({ mark: `ets-${aKey}-${runMark}`, path: join(sandbox.filesDir, `ets-${aKey}-${runMark}.gnaural`) })
const A = fixture("alfa")
const B = fixture("beta")
const C = fixture("gamma")
for (const [f, base] of [[A, 120], [B, 190], [C, 260]] as const) {
  await writeFile(f.path, gnauralXml(f.mark, [{ name: f.mark, entries: [[SCHEDULE_SEC / 2, base, 4], [SCHEDULE_SEC / 2, base + 30, 6]] }]), "utf8")
}

/** Сколько строк `[ui:ws] <тип>` сервер напечатал с офсета (лог песочницы — правда о том, что ушло). */
const serverLines = (aOffset: number, aType: string): number => countLines(logTail(sandbox.serverLogPath, aOffset), `[ui:ws] ${aType}`)

/**
 * Пиксели плейхеда в наложениях графиков АКТИВНОЙ панели (внутри панели, ET-D11): число непрозрачных точек
 * холстов `*__overlay` линий-дорожек и волн. Плейхед — единственное, что на них рисуется без жеста выбора.
 */
const playheadPixels = async (aPage: Page): Promise<number> =>
  await aPage.evaluate((aPanel) => {
    let total = 0
    for (const canvas of document.querySelector(aPanel)?.querySelectorAll<HTMLCanvasElement>("canvas.gtrack-view__overlay, canvas.waveform-view__overlay") ?? []) {
      const ctx = canvas.getContext("2d")
      if (ctx === null || canvas.width === 0 || canvas.height === 0) continue
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) total += 1
    }
    return total
  }, TRACKS_PANEL_SELECTOR)

/** Локальный плейхед вкладки в сторе (источник, из которого рисуется курсор неиграющей вкладки). */
const localPlayhead = async (aPage: Page, aPath: string): Promise<number | null> =>
  await aPage.evaluate((aP) => {
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, { tabPlayheadFor(aPath: string): number | null }> } } } } }
      | null
    return root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.tabPlayheadFor(aP) ?? null
  }, aPath)

/** Общая волна активной панели: холст нарисован (не однотонный) — по нему кликают как по любому графику (SK2). */
const waveDrawn = async (aPage: Page): Promise<boolean> =>
  await aPage.evaluate((aPanel) => {
    const canvas = document.querySelector(aPanel)?.querySelector<HTMLCanvasElement>("canvas.waveform-view__canvas")
    if (canvas === null || canvas === undefined || canvas.width < 20 || canvas.height < 10) return false
    const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data
    const seen = new Set<number>()
    for (let i = 0; i < data.length; i += 16) seen.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)
    return seen.size >= 3
  }, TRACKS_PANEL_SELECTOR)

const clickWave = async (aPage: Page, aFraction: number): Promise<void> => {
  const canvas = aPage.locator(TRACKS_PANEL_SELECTOR).first().locator("canvas.waveform-view__canvas").first()
  const box = await canvas.boundingBox()
  if (box === null) throw new Error("холст волны без размеров")
  await canvas.click({ position: { x: box.width * aFraction, y: box.height / 2 }, timeout: 15_000 })
}

const browser = await chromium.launch({ headless: !headed })
try {
  const { page, errors } = await openAppWindow(browser, sandbox, { floatingPanels: false, viewport: { width: 1700, height: 1000 } })
  const strip = async (aFixture: { path: string }) => await tabOf(page, aFixture.path)

  say("── подготовка: три вкладки, активна A, ничего не играет")
  for (const f of [A, B, C]) {
    await preloadFixture(page, f.path)
    await waitUntil(() => showsMark(page, f.mark), (aOk) => aOk, 60_000)
  }
  await clickEditorTab(page, A.path)
  await waitUntil(() => showsMark(page, A.mark), (aOk) => aOk, 30_000)
  const waveA = await waitUntil(() => waveDrawn(page), (aOk) => aOk, 90_000)
  info(`волна A нарисована за ${waveA.ms} мс`)
  const idle = await storeView(page)
  const marksBefore = (await readEditorStrip(page)).filter((aTab) => aTab.playing).length
  check("предусловие: транспорт в простое и ни одна вкладка не помечена играющей",
    idle.remoteTransportState === "idle" && marksBefore === 0,
    `транспорт=${idle.remoteTransportState}, пометок=${marksBefore}`)
  // Простаивающий плейхед тоже виден (нулевая позиция) — пиксели считаются и без звука; пусто бывает только
  // у вкладки, чей плейхед null (чужой транспорт без своего клика), и именно это стережёт пункт 2.
  info(`наложение плейхеда в A в простое: ${await playheadPixels(page)} пикселей (курсор в нуле)`)

  say("── 1. A играет: пометка на её вкладке, плейхед транспорта рисуется в ней")
  const logAtPlay = logSize(sandbox.serverLogPath)
  await transportButton(page, "play_arrow").click({ timeout: 15_000 })
  const playing = await waitUntil(() => storeView(page), (aView) => aView.remoteTransportState === "playing" && aView.positionSec > 1, 90_000)
  check("предусловие: движок играет A и позиция идёт (нет звукового устройства? смотри журнал сервера)",
    playing.ok && normalizeTabPath(playing.value.playingFilePath ?? "") === normalizeTabPath(A.path),
    `транспорт=${playing.value.remoteTransportState}, играет=${playing.value.playingFilePath}, позиция=${playing.value.positionSec.toFixed(1)} с (за ${playing.ms} мс; журнал ${sandbox.serverLogPath})`)
  if (!playing.ok) throw new Error("движок не заиграл — остальное не измерить")
  const markA = await strip(A)
  const markOthers = (await readEditorStrip(page)).filter((aTab) => aTab.playing && normalizeTabPath(aTab.path) !== normalizeTabPath(A.path))
  const playingIcons = await page.locator("[data-editor-tab-strip] [data-editor-tab-playing]").count()
  check("пометка играющего — на вкладке A (атрибут и значок), на других вкладках её нет",
    markA?.playing === true && markOthers.length === 0 && playingIcons === 1,
    `A.playing=${markA?.playing}, чужих пометок=${markOthers.length}, значков в полосе=${playingIcons}`)
  const pixelsInA = await waitUntil(() => playheadPixels(page), (aCount) => aCount > 0, 15_000)
  check("КОНТРОЛЬ: в вкладке ИГРАЮЩЕГО файла наложение плейхеда НЕ пусто (пиксели считаются, транспорт виден где положено)",
    pixelsInA.ok, `пикселей плейхеда в A: ${pixelsInA.value} (за ${pixelsInA.ms} мс)`)

  say("── 2. переход в B: A играет дальше, плейхеда транспорта в B нет")
  await clickEditorTab(page, B.path)
  await waitUntil(() => showsMark(page, B.mark), (aOk) => aOk, 30_000)
  const waveB = await waitUntil(() => waveDrawn(page), (aOk) => aOk, 90_000)
  info(`волна B нарисована за ${waveB.ms} мс`)
  const at0 = (await storeView(page)).positionSec
  const sampled: number[] = []
  const observed = await waitUntil(async () => {
    sampled.push(await playheadPixels(page))
    return (await storeView(page)).positionSec
  }, (aPos) => aPos >= at0 + 2, 30_000, 150)
  const stillA = await storeView(page)
  check("КОНТРОЛЬ: за окно наблюдения позиция играющего A выросла не меньше чем на 2 с (транспорт идёт, а не стоит)",
    observed.ok, `позиция ${at0.toFixed(1)} → ${stillA.positionSec.toFixed(1)} с, замеров наложения: ${sampled.length}`)
  check("в активной вкладке B за всё окно наблюдения наложение плейхеда пусто (транспорт A в ней не рисуется)",
    sampled.length > 0 && sampled.every((aCount) => aCount === 0), `пикселей по замерам: ${sampled.join(",")}`)
  check("звук A не тронут переходом: играет A, пометка на A, активна B, audio_stop серверу не уходил",
    normalizeTabPath(stillA.playingFilePath ?? "") === normalizeTabPath(A.path) && stillA.remoteTransportState === "playing" &&
      (await strip(A))?.playing === true && (await strip(B))?.active === true && (await strip(B))?.playing === false &&
      serverLines(logAtPlay, "audio_stop") === 0,
    `играет=${stillA.playingFilePath}, audio_stop=${serverLines(logAtPlay, "audio_stop")}`)

  say("── 3. клик по графику B ставит локальный плейхед B, A не перемотан")
  const seeksBefore = serverLines(logAtPlay, "audio_seek")
  const posBeforeClick = (await storeView(page)).positionSec
  check("предусловие: у B ещё нет локального плейхеда", (await localPlayhead(page, B.path)) === null, String(await localPlayhead(page, B.path)))
  await clickWave(page, 0.3)
  const local = await waitUntil(() => localPlayhead(page, B.path), (aSec) => aSec !== null, 15_000)
  const expectedSec = SCHEDULE_SEC * 0.3
  check(`клик на 30 % волны B поставил локальный плейхед B около ${expectedSec} с`,
    local.ok && Math.abs((local.value ?? 0) - expectedSec) <= 60, `плейхед B = ${local.value} с (за ${local.ms} мс)`)
  const pixelsInB = await waitUntil(() => playheadPixels(page), (aCount) => aCount > 0, 15_000)
  check("локальный плейхед B нарисован в B (наложение перестало быть пустым)", pixelsInB.ok, `пикселей: ${pixelsInB.value}`)
  await sleep(1500) // окно, в котором перемотка играющего дошла бы до сервера (условия нет: ждём отсутствия события)
  const afterClick = await storeView(page)
  check("A не перемотан: серверу не ушёл audio_seek, позиция A идёт вперёд без скачка на место клика",
    serverLines(logAtPlay, "audio_seek") === seeksBefore && afterClick.positionSec >= posBeforeClick && afterClick.positionSec < expectedSec / 2 &&
      normalizeTabPath(afterClick.playingFilePath ?? "") === normalizeTabPath(A.path),
    `audio_seek с клика: ${serverLines(logAtPlay, "audio_seek") - seeksBefore}; позиция A ${posBeforeClick.toFixed(1)} → ${afterClick.positionSec.toFixed(1)} с`)

  say("── контроль: тот же клик в вкладке ИГРАЮЩЕГО файла перематывает звук")
  await clickEditorTab(page, A.path)
  await waitUntil(() => showsMark(page, A.mark), (aOk) => aOk, 30_000)
  await waitUntil(() => waveDrawn(page), (aOk) => aOk, 30_000)
  const seeksBeforeA = serverLines(logAtPlay, "audio_seek")
  await clickWave(page, 0.6)
  const sought = await waitUntil(() => storeView(page), (aView) => aView.positionSec >= SCHEDULE_SEC * 0.5, 20_000)
  check("КОНТРОЛЬ: клик по графику вкладки играющего A — настоящая перемотка (audio_seek ушёл, позиция около 60 %)",
    sought.ok && serverLines(logAtPlay, "audio_seek") > seeksBeforeA, `audio_seek: +${serverLines(logAtPlay, "audio_seek") - seeksBeforeA}; позиция ${sought.value.positionSec.toFixed(1)} с (за ${sought.ms} мс)`)

  say("── 4. закрытие вкладок: неиграющая звук не трогает, играющая — останавливает")
  await clickEditorTab(page, B.path)
  await waitUntil(() => showsMark(page, B.mark), (aOk) => aOk, 30_000)
  const logAtClose = logSize(sandbox.serverLogPath)
  await closeTab(page, C.path)
  const cGone = await waitUntil(() => tabOf(page, C.path), (aTab) => aTab === undefined, 15_000)
  await sleep(1500) // окно, в котором лишний стоп дошёл бы до сервера
  const afterC = await storeView(page)
  check("КОНТРОЛЬ: закрытие вкладки C (она не играет) звук не тронуло — вкладки нет, A играет, audio_stop нет",
    cGone.ok && afterC.remoteTransportState === "playing" && normalizeTabPath(afterC.playingFilePath ?? "") === normalizeTabPath(A.path) &&
      serverLines(logAtClose, "audio_stop") === 0,
    `транспорт=${afterC.remoteTransportState}, audio_stop=${serverLines(logAtClose, "audio_stop")}`)
  await closeTab(page, A.path)
  const aGone = await waitUntil(() => tabOf(page, A.path), (aTab) => aTab === undefined, 15_000)
  const stopped = await waitUntil(() => storeView(page), (aView) => aView.remoteTransportState === "idle" && aView.playingFilePath === null, 60_000)
  const marksAfter = (await readEditorStrip(page)).filter((aTab) => aTab.playing).length
  check("закрытие вкладки ИГРАЮЩЕГО A остановило звук: вкладки нет, транспорт в простое, ровно один audio_stop, пометок нет",
    aGone.ok && stopped.ok && serverLines(logAtClose, "audio_stop") === 1 && marksAfter === 0,
    `транспорт=${stopped.value.remoteTransportState} за ${stopped.ms} мс, играет=${stopped.value.playingFilePath}, audio_stop=${serverLines(logAtClose, "audio_stop")}, пометок=${marksAfter}`)
  check("активной осталась B", (await tabOf(page, B.path))?.active === true)
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
finish("scenario-et-tab-sound", "пометка на вкладке играющего; плейхеда транспорта в чужой вкладке нет; клик по графику B не перематывает A; закрытие играющей останавливает звук")
