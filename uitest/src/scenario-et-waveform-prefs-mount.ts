// F-0111 (editor-tabs ET2.5, исправление ET2.7 — GnauralCore 92e2ed5) — ЗАМОК: панель дорожек, смонтированная по
// вкладке с УЖЕ открытым файлом, применяет настройки волны ЭТОГО файла (секция проекта `waveform`).
//
// С ET2.5 панель монтируется по вкладке, путь файла стоит до монтирования и потом не меняется. Восстановление секции
// `waveform` в TracksPanel реагировало только на СМЕНУ пути — и файл открывался с умолчанием редактора (последней
// правкой в любом файле), а не со своими настройками. Окно вида (`bindProjectViewState`) — вторая половина той же
// находки, её держат юнит et25-view-state-mount (T-168) и корпусный T-102.
//
//   1. у A миникарта «волна», у B — «наложение» (обе правки — жест в диалоге миникарты; секция дописана на диск);
//   2. вкладка A закрыта и A открыт заново — новая панель монтируется с путём A: миникарта «волна» (своя), а не
//      «наложение» (умолчание редактора после правки B);
//   3. щелчок по B — «наложение»: настройки у каждого файла свои.
//
// КОНТРОЛИ: перед повторным открытием A умолчание редактора (ключ хранилища окна) — «наложение», то есть ожидаемое
// «волна» ЛОЖНО без восстановления (иначе замок проходил бы сам); значение A на диске прочитано до и после — его
// никто не переписал; жесты не тронули исходный .gnaural A (sha256).
//
// Звук не запускается. Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-et-waveform-prefs-mount.ts [--headed]
import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { clickEditorTab, preloadFixture } from "./app-driver.ts"
import { ACTIVE_PANEL_SELECTOR, check, closeTab, finish, gnauralXml, info, newRunMark, openAppWindow, say, showsMark, tabOf, waitUntil } from "./et-scenario-kit.ts"
import { viewKeyPrefix } from "./hosts.ts"
import { PROJECT_FILE_NAME, projectDirFor } from "./project-dir.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3427)

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const runMark = newRunMark()
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: join(tmpdir(), "mindwave-uitest", `et-waveform-prefs-mount-${Date.now()}-${process.pid}`) })
interface Fixture { readonly stem: string; readonly path: string }
const fixtureOf = (aKey: string): Fixture => ({ stem: `etw-${aKey}-${runMark}`, path: join(sandbox.filesDir, `etw-${aKey}-${runMark}.gnaural`) })
const A = fixtureOf("alfa")
const B = fixtureOf("beta")
for (const [f, base] of [[A, 150], [B, 250]] as const) {
  await writeFile(f.path, gnauralXml(f.stem, [{ name: f.stem, entries: [[30, base, 4], [30, base + 40, 6]] }]), "utf8")
}
const sha = async (aPath: string): Promise<string> => createHash("sha256").update(await readFile(aPath)).digest("hex").slice(0, 16)

// Порядок пунктов диалога миникарты — MINIMAP_MODES в TracksPanel.vue.
const MINIMAP_MODES = ["spectrogram", "waveform", "overlay"] as const
type MinimapMode = (typeof MINIMAP_MODES)[number] | "?"

/** Значение `minimap` секции `waveform` файла на диске (project.scp.json песочницы); null — секции нет. */
const persistedMinimap = async (aFixture: Fixture): Promise<string | null> => {
  const dir = await projectDirFor(sandbox.sandboxDir, aFixture.path)
  if (dir === null) return null
  try {
    const data = JSON.parse(await readFile(join(dir, PROJECT_FILE_NAME), "utf8")) as { sections?: { waveform?: { minimap?: unknown } } }
    const value = data.sections?.waveform?.minimap
    return typeof value === "string" ? value : null
  } catch {
    return null // недописанный JSON при живой записи — дочитаем на следующем опросе
  }
}

const browser = await chromium.launch({ headless: !headed })
try {
  const { page, errors } = await openAppWindow(browser, sandbox)
  const gear = (aPage: Page) => aPage.locator(`${ACTIVE_PANEL_SELECTOR} .audio-page__minimap-gear`).first()
  const dialog = (aPage: Page) => aPage.locator(".audio-page__minimap-dialog").first()
  const openDialog = async (): Promise<void> => {
    await gear(page).click({ timeout: 60_000 }) // шестерня есть, когда у миникарты есть данные (рендер файла)
    await dialog(page).waitFor({ timeout: 10_000 })
  }
  /** Режим миникарты глазами пользователя: пункт диалога с галочкой. */
  const shownMinimap = async (): Promise<MinimapMode> => {
    await openDialog()
    const items = dialog(page).locator(".q-item")
    const checked = await items.evaluateAll((aEls) => aEls.findIndex((aEl) =>
      Array.from(aEl.querySelectorAll("i")).some((aIcon) => aIcon.textContent?.trim() === "check")))
    await page.keyboard.press("Escape")
    await dialog(page).waitFor({ state: "hidden", timeout: 10_000 })
    return MINIMAP_MODES[checked] ?? "?"
  }
  const setMinimap = async (aMode: (typeof MINIMAP_MODES)[number]): Promise<void> => {
    await openDialog()
    await dialog(page).locator(".q-item").nth(MINIMAP_MODES.indexOf(aMode)).click({ timeout: 10_000 })
    await dialog(page).waitFor({ state: "hidden", timeout: 10_000 })
  }
  const open = async (aFixture: Fixture): Promise<void> => {
    await preloadFixture(page, aFixture.path)
    await waitUntil(() => showsMark(page, aFixture.stem), (aOk) => aOk, 60_000)
  }
  const editorDefault = async (): Promise<string | null> => await page.evaluate((aKey) => {
    try {
      return (JSON.parse(localStorage.getItem(aKey) ?? "null") as { minimap?: string } | null)?.minimap ?? null
    } catch {
      return null
    }
  }, `${viewKeyPrefix()}tracks-waveform`)
  const shaA = { before: await sha(A.path), after: "" }

  // ── 1. у каждого файла своя миникарта ──────────────────────────────────────────────────────────
  say("── 1. A: миникарта «волна»; B: «наложение»")
  await open(A)
  info(`A при первом открытии: «${await shownMinimap()}»`)
  await setMinimap("waveform")
  const aSaved = await waitUntil(() => persistedMinimap(A), (aValue) => aValue === "waveform", 15_000, 200)
  check("A: «волна» записана в секцию waveform файла", aSaved.ok, `на диске: ${aSaved.value}`)
  await open(B)
  await setMinimap("overlay")
  const bSaved = await waitUntil(() => persistedMinimap(B), (aValue) => aValue === "overlay", 15_000, 200)
  check("B: «наложение» записано в секцию waveform файла", bSaved.ok, `на диске: ${bSaved.value}`)

  // ── 2. повторное открытие A монтирует панель с уже стоящим путём ───────────────────────────────
  say("── 2. вкладка A закрыта, A открыт заново")
  await closeTab(page, A.path)
  const aClosed = await waitUntil(() => tabOf(page, A.path), (aTab) => aTab === undefined, 15_000, 150)
  check("вкладки A в полосе нет", aClosed.ok)
  const defaultBefore = await editorDefault()
  check("КОНТРОЛЬ: умолчание редактора перед открытием A — «наложение» (правка B), то есть «волна» без восстановления ложна",
    defaultBefore === "overlay", `умолчание: ${defaultBefore}`)
  await open(A)
  const aShown = await waitUntil(() => shownMinimap(), (aMode) => aMode === "waveform", 15_000, 300)
  check("A открыт со СВОЕЙ миникартой «волна», а не с умолчанием редактора (F-0111)", aShown.ok, `показано: «${aShown.value}» (за ${aShown.ms} мс)`)
  const aDisk = await persistedMinimap(A)
  check("значение A на диске не переписано", aDisk === "waveform", `на диске: ${aDisk}`)

  // ── 3. соседняя вкладка держит своё ─────────────────────────────────────────────────────────────
  say("── 3. щелчок по B")
  await clickEditorTab(page, B.path)
  await waitUntil(() => showsMark(page, B.stem), (aOk) => aOk, 30_000)
  const bShown = await waitUntil(() => shownMinimap(), (aMode) => aMode === "overlay", 15_000, 300)
  check("B показывает свою миникарту «наложение»", bShown.ok, `показано: «${bShown.value}»`)

  shaA.after = await sha(A.path)
  check("жесты настроек вида не тронули исходный .gnaural A (sha256 тот же)", shaA.before === shaA.after, `${shaA.before} → ${shaA.after}`)
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
finish("scenario-et-waveform-prefs-mount", "файл, открытый в новой панели вкладки, показывает свои настройки волны, а не умолчание редактора")
