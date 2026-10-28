// editor-tabs ET5.1 (ET-D11): ОБЩАЯ ОБВЯЗКА семи сценариев-замков вкладок (scenario-et-*.ts). Один сценарий —
// одна тема и один процесс; здесь только то, что у них одинаково и что нельзя писать семь раз по-разному:
//   * вердикты `check` в одном стиле «ПРОШЛО / НЕ ПРОШЛО», итог и код выхода;
//   * ожидание ТОЛЬКО по условию (`waitUntil`: потолок — страховка, настоящее время печатается);
//   * след сервера ui-diag.log с ОТМЕТКИ, взятой при старте прогона (`startTrail`): след хоста общий с
//     другими прогонами и сессиями владельца, поэтому читается только то, что дописано после отметки, и
//     только ЗАВЕРШЁННЫЕ строки (память «Чтение ui-diag наперегонки с дозаписью»); строки своих файлов
//     отличимы по метке прогона в имени;
//   * схемы расписаний (тональные голоса с литеральными точками — без preparse-генератора), чтение
//     состояния сторов и заголовков дорожек АКТИВНОЙ панели (ET-D11: запросы внутри панели, не по документу);
//   * окно приложения с плавающим редактором дорожки и журналом (известные места — жест воспроизводим).
// Ни одной проверки здесь нет: вердикты выносят сценарии.
import { readFile } from "node:fs/promises"

import type { Browser, BrowserContext, Page } from "playwright"

import { normalizeTabPath, readEditorStrip, TRACKS_PANEL_SELECTOR, type EditorStripTab } from "./app-driver.ts"
import { viewKeyPrefix } from "./hosts.ts"
import type { SandboxServer } from "./sandbox.ts"
import { uiDiagTrail } from "./sandbox.ts"

// ── вердикты ────────────────────────────────────────────────────────────────────────────────────

let failures = 0
export const say = (aText: string): void => console.log(aText)
export const info = (aLine: string): void => console.log(`  · ${aLine}`)
export const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}
export const failureCount = (): number => failures

/** Итоговая строка и выход: «scenario-…: ЗЕЛЁНО <что доказано>» или «НЕ ПРОШЛО ПРОВЕРОК: N». */
export function finish(aScenario: string, aGreenText: string): never {
  say("")
  say(failures === 0 ? `${aScenario}: ЗЕЛЁНО — ${aGreenText}` : `${aScenario}: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`)
  process.exit(failures === 0 ? 0 : 1)
}

// ── время ──────────────────────────────────────────────────────────────────────────────────────

export const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

export interface Waited<T> {
  readonly value: T
  readonly ok: boolean
  /** Сколько ждали. Печатается всегда: зелёное «за 3 мс» и «за 50 с» — разные утверждения. */
  readonly ms: number
}

/** Ждёт УСЛОВИЯ; потолок — страховка от зависания прогона, не порог качества. */
export async function waitUntil<T>(
  aRead: () => Promise<T>,
  aOk: (aValue: T) => boolean,
  aTimeoutMs: number,
  aPollMs = 100,
): Promise<Waited<T>> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await sleep(aPollMs)
  }
}

// ── след сервера ────────────────────────────────────────────────────────────────────────────────

export interface Trail {
  /** Дочитать завершённые строки, дописанные после прошлого вызова; вернуть только новые. */
  pump(): Promise<string[]>
  /** Все строки с отметки прогона (после последнего `pump`). */
  readonly lines: readonly string[]
  /** Строки, подходящие под образец, по всем прочитанным. */
  grep(aPattern: RegExp): string[]
  /** Отметка «с этого места»: индекс в `lines`, чтобы потом спросить «что появилось после». */
  mark(): number
  since(aMark: number, aPattern?: RegExp): string[]
}

/** Отметка берётся СЕЙЧАС: прежнее содержимое общего ui-diag.log сценарию не принадлежит. */
export async function startTrail(): Promise<Trail> {
  let offset = await uiDiagTrail.size()
  const lines: string[] = []
  const pump = async (): Promise<string[]> => {
    if ((await uiDiagTrail.size()) < offset) offset = 0
    const fresh = await uiDiagTrail.since(offset)
    const end = fresh.lastIndexOf(0x0a) + 1
    if (end === 0) return []
    offset += end
    const taken = fresh.subarray(0, end).toString("utf8").split("\n").map((aLine) => aLine.replace(/\r$/u, ""))
    taken.pop() // пустой хвост после последнего \n
    for (const line of taken) lines.push(line)
    return taken
  }
  return {
    pump,
    lines,
    grep: (aPattern) => lines.filter((aLine) => aPattern.test(aLine)),
    mark: () => lines.length,
    since: (aMark, aPattern) => lines.slice(aMark).filter((aLine) => aPattern === undefined || aPattern.test(aLine)),
  }
}

// ── расписания ──────────────────────────────────────────────────────────────────────────────────

export interface VoiceSpec {
  readonly name: string
  /** [длительность, несущая, биение] точек. */
  readonly entries: readonly (readonly [number, number, number])[]
}

/** Расписание с литеральными точками; имена голосов видны в заголовках дорожек. */
export const gnauralXml = (aTitle: string, aVoices: readonly VoiceSpec[]): string => {
  const voices = aVoices.map((aVoice, aIndex) => `  <voice>
    <id>${aIndex}</id>
    <type>0</type>
    <description>${aVoice.name}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
${aVoice.entries.map(([aDur, aBase, aBeat]) =>
    `      <entry duration="${aDur}" basefreq="${aBase}" beatfreq="${aBeat}" volume_left="0.5" volume_right="0.5"/>`).join("\n")}
    </entries>
  </voice>`).join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${aTitle}</title>
  <author>uitest editor-tabs</author>
  <schedule_description>ET5.1: фикстура замка вкладок</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

/** Метка прогона: уникальна, коротка, годится в имя файла и в голос — строки своих файлов отличимы. */
export const newRunMark = (): string => `${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 2).toString(36)}`

/** Несущие всех точек файла из самого файла: свидетель записи и отмены (правка доезжает до файла сама, QA-I03). */
export async function fileBaseFreqs(aPath: string): Promise<string[]> {
  const xml = await readFile(aPath, "utf8")
  return [...xml.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/gu)].map((aMatch) => aMatch[1]!)
}

// ── окно приложения ─────────────────────────────────────────────────────────────────────────────

export interface AppWindow {
  readonly context: BrowserContext
  readonly page: Page
  /** pageerror окна — каждый сценарий в конце требует пустоты. */
  readonly errors: string[]
}

export interface AppWindowOptions {
  /** Режим фона вкладок (значение настройки, ключ — хоста); не задан — умолчание продукта. */
  readonly backgroundMode?: "unload" | "model-and-frame" | "keep-all"
  /**
   * Панели плавающими в известных местах: по умолчанию редактор дорожки и журнал; `false` — доковая раскладка
   * продукта; словарь — свои панели `{id: {x, y, w, h}}`.
   */
  readonly floatingPanels?: boolean | Readonly<Record<string, { x: number; y: number; w: number; h: number }>>
  readonly viewport?: { width: number; height: number }
  /** Свой контекст (для перезапуска окна в том же хранилище): иначе новый. */
  readonly context?: BrowserContext
  /** Навесить слушатели на страницу ДО перехода (сокет, открытый при загрузке, иначе не виден). */
  readonly beforeGoto?: (aPage: Page) => void
}

/** Новое окно приложения (контекст = хранилище окна). Страница уже открыта на маршруте хоста, полоса вкладок есть. */
export async function openAppWindow(aBrowser: Browser, aSandbox: SandboxServer, aOptions: AppWindowOptions = {}): Promise<AppWindow> {
  const context = aOptions.context ?? await aBrowser.newContext({ viewport: aOptions.viewport ?? { width: 1700, height: 1000 } })
  if (aOptions.context === undefined) {
    const defaultFloats = {
      "track-editor": { x: 20, y: 240, w: 800, h: 700 },
      "undo-journal": { x: 840, y: 240, w: 400, h: 480 },
    }
    const floats = aOptions.floatingPanels === false ? null : aOptions.floatingPanels === true || aOptions.floatingPanels === undefined ? defaultFloats : aOptions.floatingPanels
    await context.addInitScript(({ aPrefix, aMode, aFloats }: { aPrefix: string; aMode: string | null; aFloats: Record<string, { x: number; y: number; w: number; h: number }> | null }) => {
      // Гард «засеяно один раз»: initScript идёт на КАЖДОЙ навигации, и без него перезагрузка вернула бы
      // стартовые значения вместо накопленных (в т. ч. список вкладок прошлого сеанса).
      if (localStorage.getItem("et-scenario-seeded") !== null) return
      localStorage.setItem("et-scenario-seeded", "1")
      if (aMode !== null) localStorage.setItem(`${aPrefix}editor-background-mode`, aMode)
      if (aFloats !== null) {
        for (const [panelId, rect] of Object.entries(aFloats)) {
          localStorage.setItem(`${aPrefix}panel-${panelId}-mode`, "floating")
          localStorage.setItem(`${aPrefix}panel-${panelId}-float`, JSON.stringify(rect))
        }
      }
    }, { aPrefix: viewKeyPrefix(), aMode: aOptions.backgroundMode ?? null, aFloats: floats })
  }
  const page = await context.newPage()
  const errors: string[] = []
  page.on("pageerror", (aError) => errors.push(String(aError)))
  aOptions.beforeGoto?.(page)
  await page.goto(aSandbox.appUrl, { waitUntil: "load" })
  await page.locator("[data-editor-tab-strip]").first().waitFor({ timeout: 60_000 })
  return { context, page, errors }
}

// ── состояние ───────────────────────────────────────────────────────────────────────────────────

export interface StoreView {
  readonly displayFilePath: string | null
  readonly selectedPath: string | null
  readonly remoteTransportState: string
  readonly canStop: boolean
  readonly playingFilePath: string | null
  readonly positionSec: number
  readonly tabs: readonly string[]
}

/** Снимок аудио-стора через публичный `$pinia` прод-сборки (тем же способом, что app-driver.ts). */
export const storeView = async (aPage: Page): Promise<StoreView> =>
  await aPage.evaluate(() => {
    type Store = {
      displayFilePath: string | null
      selectedPath: string | null
      remoteTransportState: string
      canStop: boolean
      playingFilePath: string | null
      positionSec: number
      editorTabs: readonly { path: string }[]
    }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    const store = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")
    return {
      displayFilePath: store?.displayFilePath ?? null,
      selectedPath: store?.selectedPath ?? null,
      remoteTransportState: store?.remoteTransportState ?? "(нет стора)",
      canStop: store?.canStop ?? false,
      playingFilePath: store?.playingFilePath ?? null,
      positionSec: store?.positionSec ?? 0,
      tabs: (store?.editorTabs ?? []).map((aTab) => aTab.path),
    }
  })

/** Заголовки дорожек АКТИВНОЙ панели (внутри панели, ET-D11): «<режим> · <имена голосов>». */
export const laneTitles = async (aPage: Page): Promise<string[]> =>
  await aPage.evaluate((aPanel) =>
    [...(document.querySelector(aPanel)?.querySelectorAll<HTMLElement>(
      ".tracks-panel__gtrack-header:not(.tracks-panel__overall-header) .tracks-panel__gtrack-header-title",
    ) ?? [])].map((aEl) => (aEl.textContent ?? "").trim()).filter((aText) => aText !== ""), TRACKS_PANEL_SELECTOR)

export const samePath = (aLeft: string | null, aRight: string | null): boolean =>
  aLeft !== null && aRight !== null && normalizeTabPath(aLeft) === normalizeTabPath(aRight)

/** Вкладки полосы, оставленные только среди перечисленных путей (noname и чужое сценарию не принадлежат), по порядку полосы. */
export async function ownTabs(aPage: Page, aPaths: readonly string[]): Promise<EditorStripTab[]> {
  const wanted = new Set(aPaths.map(normalizeTabPath))
  return (await readEditorStrip(aPage)).filter((aTab) => wanted.has(normalizeTabPath(aTab.path)))
}

export const tabOf = async (aPage: Page, aPath: string): Promise<EditorStripTab | undefined> =>
  (await readEditorStrip(aPage)).find((aTab) => samePath(aTab.path, aPath))

/** Показан файл с этим голосом: заголовок дорожки активной панели называет его метку. */
export const showsMark = async (aPage: Page, aMark: string): Promise<boolean> =>
  (await laneTitles(aPage)).some((aTitle) => aTitle.includes(aMark))

/** Нажать клавишу окна так, как жмёт человек, не целясь: фокус снят с полей и кнопок. */
export async function pressWindowKey(aPage: Page, aKey: string): Promise<void> {
  await aPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
  await aPage.keyboard.press(aKey)
}

// ── редактор дорожки (таблица точек) ───────────────────────────────────────────────────────────

export const baseFreqCell = (aPage: Page, aRow: string) =>
  aPage.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()

/** Раскрыть редактор дорожки (идемпотентно: кнопка-тоггл, а у открытого панель уже стоит). */
export async function openTrackEditor(aPage: Page): Promise<void> {
  const cell = baseFreqCell(aPage, "0:0")
  if (await cell.isVisible().catch(() => false)) return
  await aPage.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  await cell.waitFor({ timeout: 20_000 })
}

/** Правка ячейки с уходом фокуса — путь, который надёжно фиксируется (F-0002): значение, Enter, клик в соседнюю. */
export async function editBaseFreq(aPage: Page, aRow: string, aValue: string, aNextRow: string): Promise<void> {
  const cell = baseFreqCell(aPage, aRow)
  await cell.fill(aValue)
  await cell.press("Enter")
  await baseFreqCell(aPage, aNextRow).click()
}

// ── вкладки и транспорт ─────────────────────────────────────────────────────────────────────────

/** Настоящий жест: крестик вкладки с этим путём (индексом, а не селектором — обратные слэши ломают CSS). */
export async function closeTab(aPage: Page, aPath: string): Promise<void> {
  const tabs = await readEditorStrip(aPage)
  const index = tabs.findIndex((aTab) => samePath(aTab.path, aPath))
  if (index < 0) throw new Error(`closeTab: вкладки «${aPath}» в полосе нет (есть: ${JSON.stringify(tabs.map((aTab) => aTab.path))})`)
  await aPage.locator("[data-editor-tab-strip] [data-editor-tab]").nth(index).locator("[data-editor-tab-close]").click({ timeout: 15_000 })
}

/** Кнопка транспорта по иконке (play_arrow / pause / stop). */
export const transportButton = (aPage: Page, aIcon: string) =>
  aPage.locator(`.gnaural-transport-controls button:has(i:text-is("${aIcon}"))`).first()

// ── картинка графиков ───────────────────────────────────────────────────────────────────────────

/** Корень панели АКТИВНОЙ вкладки (в документе всегда одна такая панель, ET4.1). */
export const ACTIVE_PANEL_SELECTOR = '.audio-page__output-section--spectrogram[data-tab-panel-active="true"]'

/** Кадр спектра активной панели нарисован: ВСЕ холсты спектра не однотонны (разреженная выборка цветов). */
export const frameDrawn = async (aPage: Page): Promise<boolean> => await aPage.evaluate((aSel) => {
  const all = [...(document.querySelector(aSel)?.querySelectorAll<HTMLCanvasElement>("canvas.spectrogram-view__canvas") ?? [])]
  if (all.length === 0) return false
  return all.every((aCanvas) => {
    if (aCanvas.width < 4 || aCanvas.height < 4) return false
    const data = aCanvas.getContext("2d")!.getImageData(0, 0, aCanvas.width, aCanvas.height).data
    const seen = new Set<string>()
    for (let i = 0; i < data.length; i += 4 * 97) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]}`)
    return seen.size > 8
  })
}, ACTIVE_PANEL_SELECTOR)

/** Видимые значки загрузки (песочные часы) графиков активной панели. */
export const hourglasses = async (aPage: Page): Promise<number> => await aPage.evaluate((aSel) =>
  [...(document.querySelector(aSel)?.querySelectorAll<HTMLElement>(".spectrogram-view__loading") ?? [])].filter((aEl) => aEl.offsetParent !== null).length, ACTIVE_PANEL_SELECTOR)

// ── процессы рендера ────────────────────────────────────────────────────────────────────────────

export interface RenderProc {
  readonly pid: number
  /** Класс приоритета процесса сейчас: Idle / Normal / … */
  readonly priority: string
  readonly commandLine: string
}

/**
 * Живые процессы Gnaural.exe ЭТОЙ песочницы (по каталогу песочницы в командной строке) и их класс приоритета —
 * живое чтение ОС, а не слова сервера. Чужие процессы (сессии владельца, другие прогоны) не попадают: убивать
 * и считать можно только то, чья командная строка называет НАШУ песочницу.
 */
export async function renderProcs(aSandboxDirName: string): Promise<RenderProc[]> {
  if (!/^[A-Za-z0-9._-]+$/u.test(aSandboxDirName)) throw new Error(`renderProcs: недопустимое имя каталога песочницы «${aSandboxDirName}»`)
  const script =
    "Get-CimInstance Win32_Process -Filter \"Name='Gnaural.exe'\" | Where-Object { $_.CommandLine -like '*" + aSandboxDirName + "*' } | " +
    "ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($p) { \"$($_.ProcessId)|$($p.PriorityClass)|$($_.CommandLine)\" } }"
  const { execFile } = await import("node:child_process")
  const out = await new Promise<string>((aResolve) => {
    execFile("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, maxBuffer: 1 << 22 }, (_aError, aStdout) => aResolve(String(aStdout ?? "")))
  })
  return out.split(/\r?\n/u).filter((aLine) => aLine.includes("|")).map((aLine) => {
    const [pid, priority, ...rest] = aLine.split("|")
    return { pid: Number(pid), priority: priority ?? "?", commandLine: rest.join("|") }
  })
}

// ── уборка ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Убрать каталог песочницы ЭТОГО прогона: тяжёлые сценарии (рендер часовых файлов) оставляют в кэше песочницы
 * гигабайты WAV (фаза «F-0106» — ≈9 ГБ за прогон; диск доходил до нуля). Удаляется только каталог с ожидаемым
 * префиксом имени, лежащий прямо в %TEMP%/mindwave-uitest; всё остальное — отказ без удаления.
 */
export async function removeOwnSandbox(aSandboxDir: string, aNamePrefix: string): Promise<void> {
  const { rm } = await import("node:fs/promises")
  const { tmpdir } = await import("node:os")
  const { basename, dirname, join, resolve } = await import("node:path")
  const dir = resolve(aSandboxDir)
  const root = resolve(join(tmpdir(), "mindwave-uitest"))
  if (aNamePrefix.length < 4 || dirname(dir).toLowerCase() !== root.toLowerCase() || !basename(dir).startsWith(aNamePrefix)) return
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
}
