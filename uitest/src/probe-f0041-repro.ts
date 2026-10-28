// ПРОБА-ВОСПРОИЗВЕДЕНИЕ находки F-0041 (план docs/file-switch-after-play). НИЧЕГО НЕ ЧИНИТ.
//
// Слово владельца (2026-08-22, дословно): «открыть файл, нажать play, остановить play, попытаться
// выбрать другой файл в дропдаун-списке Текущий файл — файл не меняется, остаётся старый, в консоли
// ошибок нет.» Уточнение: надпись на кнопке МЕНЯЕТСЯ на новый файл, кнопка-тоггл остаётся «Стоп»,
// вторая кнопка транспорта показывает «Продолжить» (то есть транспорт в paused, а не в idle).
//
// ЧТО ИМЕННО МЕРЯЕТСЯ (FS-D3). Надпись на кнопке дропдауна читает selectedPath напрямую и меняется
// ДАЖЕ НА ДЕФЕКТЕ — проверка надписи зазеленела бы ровно на симптоме. Поэтому вердикт выносит
// СОДЕРЖИМОЕ РЕДАКТОРА: заголовки дорожек, их число и длительность в статус-баре. Надпись снимается
// тоже — их РАСХОЖДЕНИЕ и есть находка.
//
// СБРОС ПЕРЕД КАЖДОЙ ПРОВЕРКОЙ. Проверка после действия ничего не значит, если ожидаемое состояние
// было истинным до него: перед каждым переключением проба ЯВНО возвращает редактор на файл A и
// убеждается в этом замером. Различимость A и B (разные имена голосов, разное число дорожек, разная
// длительность) проверяется ДО первого переключения.
//
// СОСТОЯНИЕ ТРАНСПОРТА берётся из стора (audio.remoteTransportState), а не выводится из вида кнопки
// (FS-D2). Надписи кнопок снимаются отдельно — как экранный признак того же.
//
// ТРАНСПОРТ ЖМЁТСЯ ПО НАМЕРЕНИЮ, А НЕ ПО ПОЗИЦИИ (pressTransport). Кнопок две, надписей на них
// четыре: тоггл показывает «Старт» или «Стоп», вторая «Пауза» или «Продолжить». Клик по номеру
// кнопки — это допущение о состоянии, и допущение оказалось ложным: после починки FS2.2 выбор
// файла сам останавливает сессию (FS-D5), так что в § 3 на тогле уже «Старт», и «остановка»
// по nth(0) ЗАПУСКАЛА воспроизведение, а ожидание idle зеленело первым же чтением. Подробности —
// в шапке pressTransport.
//
// СЛУЧАИ:
//   1. КОНТРОЛЬ — переключение в простое (транспорт не запускали). Обязано работать; если красное,
//      диагноз другой, и проба говорит об этом отдельной строкой.
//   2. ПАУЗА — путь владельца: «пуск», затем ПРОБЕЛ (handleTracksTogglePlay -> handlePauseResume),
//      затем выбор B из списка «Текущий файл». ЭТО И ЕСТЬ ВЕРДИКТ: красное ГЛАВНОЕ (FS-D3) здесь —
//      и только здесь — означает «F-0041 воспроизведена» (см. MAIN_CHECK и итоговую строку).
//   3. После НАСТОЯЩЕГО «стоп» — дошёл ли транспорт до idle и что показывает редактор тогда.
//      Живой сессии к этому моменту может уже не быть (её остановил выбор файла в § 2) — тогда
//      случай поднимает её ЗАНОВО, а не делает вид, что останавливает несуществующую.
//   4. Второй маршрут владельца целиком: «пуск» → кнопка «Стоп» → выбор B.
//
// На ПОЧИНЕННОМ коде проба зелёная целиком. Красное ГЛАВНОЕ в § 2 = находка вернулась; красное в
// предусловиях и сбросах — про сам прогон (движок не поднялся, состояние не сбросилось), и итог
// эти два случая НЕ путает.
//
// Запуск: HK_UITEST_PORT=3381 node src/probe-f0041-repro.ts [--headed]
// (нужна прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { chromium, type Page } from "playwright"

import { describeEditorStrip, pickRecentFile, preloadFixture, selectedFileLabel, tracksPanel } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3381)

/** Сколько ждём, пока редактор догонит выбранный файл. Оправдание срока — замер контроля (случай 1). */
const SWITCH_WAIT_MS = 20_000
/** Сколько ждём живого движка: «пуск» поднимает Gnaural.exe и звуковое устройство. */
const TRANSPORT_WAIT_MS = 60_000

/**
 * Имя ТОЙ САМОЙ проверки, по которой выносится вердикт «F-0041 воспроизведена». Оно константа не
 * ради порядка: итог печатается по ФАКТУ этой строки, а не по одному лишь числу красных. Раньше
 * итог утверждал «Красное ГЛАВНОЕ = F-0041 воспроизведена» при ЛЮБОМ красном — и в прогонах, где
 * падал сброс § 4, проба объявляла находку воспроизведённой, хотя ГЛАВНОЕ было зелёным.
 */
const MAIN_CHECK = "ГЛАВНОЕ (FS-D3): из ПАУЗЫ выбор B переключает СОДЕРЖИМОЕ редактора на B"

interface CheckResult {
  readonly name: string
  readonly ok: boolean
}

let failures = 0
/** Все проверки прогона по порядку: итог называет упавшие поимённо и ищет здесь же MAIN_CHECK. */
const results: CheckResult[] = []
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  results.push({ name: aName, ok: aOk })
  if (!aOk) failures += 1
}

const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

/** Что видно в РЕДАКТОРЕ. Ничего из этого не читает selectedPath — всё висит на displayFilePath. */
interface EditorSignature {
  readonly laneCount: number
  readonly laneTitles: readonly string[]
  /** Показывается в отчёте, но в сравнение НЕ входит — см. sameSignature. */
  readonly durationText: string
}

/** Что видно в СТОРЕ. Состояние транспорта берётся отсюда, а не с экрана (FS-D2). */
interface StoreSnapshot {
  readonly selectedPath: string | null
  readonly displayFilePath: string | null
  readonly activeFilePath: string | null
  readonly remoteTransportState: string
  readonly activePlaybackMode: string | null
  readonly canStop: boolean
  readonly canResume: boolean
  readonly durationSec: number
  readonly voiceNames: readonly string[]
  readonly lastError: string | null
  readonly recentFiles: readonly string[]
}

interface ConsoleEntry {
  readonly type: string
  readonly text: string
}

const baseName = (aPath: string): string => aPath.split(/[\\/]/u).pop() ?? aPath

const signatureText = (aSignature: EditorSignature): string =>
  `дорожек ${aSignature.laneCount}, длительность ${aSignature.durationText === "" ? "(нет)" : aSignature.durationText}, заголовки [${aSignature.laneTitles.join(" | ")}]`

/**
 * Личность файла на экране — это ДОРОЖКИ: их число и заголовки с именами голосов. Длительность в
 * сравнение НЕ входит, и это ЗАМЕР, а не осторожность: у одного и того же файла статус-бар
 * показывает 00:01:00.00 до «пуска» (длительность из дампа расписания) и 00:01:00.09 после
 * (durationSec отдаёт remoteDurationSec — то, что сообщил движок). Держи её в подписи — и «сброс на
 * A» краснел бы от разницы в девять сотых секунды, ничего не говоря про переключение файла.
 */
const sameSignature = (aLeft: EditorSignature, aRight: EditorSignature): boolean =>
  aLeft.laneCount === aRight.laneCount &&
  aLeft.laneTitles.join("") === aRight.laneTitles.join("")

async function readSignature(aPage: Page): Promise<EditorSignature> {
  // ET-D11 (ET3.3): запросы к содержимому редактора — внутри панели дорожек, не по документу.
  const panel = tracksPanel(aPage)
  const laneCount = await panel.locator("[data-gtrack-lane]").count()
  const titles = await panel
    .locator(".tracks-panel__gtrack-header:not(.tracks-panel__overall-header) .tracks-panel__gtrack-header-title")
    .allInnerTexts()
  const durationLocator = panel.locator(".track-status-bar__duration").first()
  const durationText = (await durationLocator.count()) === 0 ? "" : (await durationLocator.innerText()).trim()
  return { laneCount, laneTitles: titles.map((aTitle) => aTitle.trim()), durationText }
}

/** Стор прод-сборки достаётся через публичный $pinia корня Quasar (#q-app) — как в app-driver. */
async function readStore(aPage: Page): Promise<StoreSnapshot> {
  return await aPage.evaluate(() => {
    type Voice = { description?: string }
    type Audio = {
      selectedPath: string | null
      displayFilePath: string | null
      activeFilePath: string | null
      remoteTransportState: string
      activePlaybackMode: string | null
      canStop: boolean
      canResume: boolean
      durationSec: number
      gnauralSchedule: { voices?: Voice[] } | null
      lastError: string | null
      recentFiles: string[]
    }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Audio> } } } } }
      | null
    const store = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")
    if (store === undefined) {
      return {
        selectedPath: null,
        displayFilePath: null,
        activeFilePath: null,
        remoteTransportState: "(стор не найден)",
        activePlaybackMode: null,
        canStop: false,
        canResume: false,
        durationSec: -1,
        voiceNames: [],
        lastError: null,
        recentFiles: [],
      }
    }
    return {
      selectedPath: store.selectedPath,
      displayFilePath: store.displayFilePath,
      activeFilePath: store.activeFilePath,
      remoteTransportState: String(store.remoteTransportState),
      activePlaybackMode: store.activePlaybackMode,
      canStop: store.canStop === true,
      canResume: store.canResume === true,
      durationSec: store.durationSec,
      voiceNames: (store.gnauralSchedule?.voices ?? []).map((aVoice) => aVoice.description ?? ""),
      lastError: store.lastError,
      recentFiles: [...store.recentFiles],
    }
  })
}

/**
 * Бывшая надпись кнопки «Текущий файл» — та, что владелец видел сменившейся, — это ВЫБОР ПОЛЬЗОВАТЕЛЯ
 * (audio.selectedPath, ET3.3); её переосмысление под вкладки — шаг ET3.4. Имя файла без пути.
 */
async function readDropdownLabel(aPage: Page): Promise<string> {
  return await selectedFileLabel(aPage)
}

/** Одна кнопка транспорта: НАДПИСЬ (aria-label = ярлык + хоткей) и доступность. */
interface TransportButton {
  readonly index: number
  readonly label: string
  readonly disabled: boolean
}

type TransportIntent = "start" | "stop" | "pause" | "resume"

/**
 * Слова, по которым узнаётся НАМЕРЕНИЕ кнопки. Позиция кнопки намерения не несёт: кнопок две, а
 * надписей на них четыре — тоггл показывает «Старт» или «Стоп» (use-audio-transport.ts:61), вторая
 * «Пауза» или «Продолжить». Рабочая локаль приложения — ru (`DEFAULT_LOCALE`, HostKitCore/ui/app/host-i18n.ts), en держится как
 * запасная того же i18n. Сравнение по ЦЕЛОМУ слову: надпись это «<ярлык> (<хоткей>)», а «Стоп» и
 * «Старт» по префиксу не различить.
 */
const INTENT_WORDS: Record<TransportIntent, readonly string[]> = {
  start: ["Старт", "Start"],
  stop: ["Стоп", "Stop"],
  pause: ["Пауза", "Pause"],
  resume: ["Продолжить", "Resume"],
}

const intentOfLabel = (aLabel: string): TransportIntent | null => {
  for (const [intent, words] of Object.entries(INTENT_WORDS)) {
    if (words.some((aWord) => aLabel === aWord || aLabel.startsWith(`${aWord} `))) {
      return intent as TransportIntent
    }
  }
  return null
}

const transportControls = (aPage: Page) => aPage.locator(".gnaural-transport-controls").first()

/** Что за кнопки сейчас на экране — читается КАЖДЫЙ раз перед нажатием, состояние их переписывает. */
async function readTransportButtons(aPage: Page): Promise<TransportButton[]> {
  const buttons = transportControls(aPage).locator("button")
  const count = await buttons.count()
  const found: TransportButton[] = []
  for (let index = 0; index < count; index += 1) {
    const button = buttons.nth(index)
    // На этой странице транспорт в toolbar-варианте: подписи нет, надпись живёт в aria-label
    // (GnauralTransportControls.vue). innerText — на случай обычного варианта, с подписью.
    const aria = ((await button.getAttribute("aria-label")) ?? "").trim()
    const label = aria === "" ? (await button.innerText()).trim() : aria
    found.push({ index, label, disabled: await button.isDisabled() })
  }
  return found
}

const describeButtons = (aButtons: readonly TransportButton[]): string =>
  aButtons.length === 0
    ? "(кнопок нет)"
    : aButtons
      .map((aButton) => `#${aButton.index} «${aButton.label}»${aButton.disabled ? " (недоступна)" : ""}`)
      .join(", ")

async function waitUntil<T>(
  aRead: () => Promise<T>,
  aOk: (aValue: T) => boolean,
  aTimeoutMs: number,
  aPollMs = 300,
): Promise<{ value: T; ok: boolean; elapsedMs: number }> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) {
      return { value, ok: true, elapsedMs: Date.now() - startedAt }
    }
    if (Date.now() - startedAt >= aTimeoutMs) {
      return { value, ok: false, elapsedMs: Date.now() - startedAt }
    }
    await sleep(aPollMs)
  }
}

interface TransportPress {
  readonly ok: boolean
  /** Что именно произошло — печатается всегда: «нажали Старт вместо Стопа» видно только отсюда. */
  readonly note: string
}

/**
 * Нажать транспорт ПО НАМЕРЕНИЮ и дождаться состояния, ради которого жали.
 *
 * ЗАЧЕМ ОНА ЕСТЬ. Раньше проба жала кнопку по ПОЗИЦИИ (`.gnaural-transport-controls button` nth(0))
 * с молчаливым допущением «там сейчас Стоп». Тоггл же показывает то «Старт», то «Стоп»: после
 * починки FS2.2 (выбор файла останавливает сессию, FS-D5) к § 3 транспорт уже в простое, на кнопке
 * «Старт» — и «остановка» ЗАПУСКАЛА воспроизведение. Ждать при этом было нечего: транспорт и так
 * был idle, ожидание зеленело ПЕРВЫМ ЖЕ чтением за 1–2 мс (у настоящей остановки — 300+ мс), проба
 * шла дальше, а § 4 гонялся с ею же начатым стартом и краснел на сбросе.
 *
 * Отсюда два правила. Первое: кнопка ищется по НАДПИСИ, а не по номеру. Второе: намерение
 * ОТВЕРГАЕТСЯ, если состояние-цель истинно уже сейчас, — иначе ожидание проходит само собой и
 * меряет тишину вместо перехода.
 */
async function pressTransport(aPage: Page, aIntent: "start" | "stop"): Promise<TransportPress> {
  const target = aIntent === "start" ? "playing" : "idle"
  const buttons = await readTransportButtons(aPage)
  const before = await readStore(aPage)
  const shown = describeButtons(buttons)

  if (before.remoteTransportState === target) {
    return { ok: false, note: `нечего нажимать: транспорт УЖЕ в «${target}» (кнопки: ${shown})` }
  }
  const button = buttons.find((aButton) => intentOfLabel(aButton.label) === aIntent)
  if (button === undefined) {
    return { ok: false, note: `на экране нет кнопки с намерением «${aIntent}»: ${shown}` }
  }
  if (button.disabled) {
    return { ok: false, note: `кнопка «${button.label}» недоступна (${shown})` }
  }

  await transportControls(aPage).locator("button").nth(button.index).click({ timeout: 15_000 })
  const waited = await waitUntil(
    async () => await readStore(aPage),
    (aStore) => aStore.remoteTransportState === target,
    TRANSPORT_WAIT_MS,
  )
  return {
    ok: waited.ok,
    note: `кнопка «${button.label}»: ${before.remoteTransportState} → ${waited.value.remoteTransportState} за ${waited.elapsedMs} мс (ждали «${target}»)`,
  }
}

/** Привести транспорт в ПРОСТОЙ и убедиться замером. «Уже стоял» и «остановили» — разные факты, оба в отчёт. */
async function ensureIdle(aPage: Page): Promise<TransportPress> {
  const before = await readStore(aPage)
  if (before.remoteTransportState === "idle" && !before.canStop) {
    return { ok: true, note: "транспорт уже в простое" }
  }
  const press = await pressTransport(aPage, "stop")
  const after = await readStore(aPage)
  return {
    ok: after.remoteTransportState === "idle" && !after.canStop,
    note: `было ${before.remoteTransportState} (canStop=${before.canStop}); ${press.note}`,
  }
}

/** НАСТОЯЩИЙ жест владельца (ET3.3): недавний файл в меню «+» полосы вкладок (бывший список «Текущий файл»). */
async function pickFromDropdown(aPage: Page, aPath: string): Promise<void> {
  await pickRecentFile(aPage, aPath)
  // Меню закрывается через v-close-popup; ждём именно исчезновения, а не времени.
  await aPage.locator(".editor-tab-strip__menu").first().waitFor({ state: "detached", timeout: 10_000 }).catch(() => undefined)
}

const sandbox = await startSandboxServer({ port: PORT })
const browser = await chromium.launch({ headless: !headed })
const consoleLog: ConsoleEntry[] = []
const takeConsole = (): ConsoleEntry[] => consoleLog.splice(0, consoleLog.length)
const noisy = (aEntries: readonly ConsoleEntry[]): ConsoleEntry[] =>
  aEntries.filter((aEntry) => aEntry.type === "error" || aEntry.type === "warning" || aEntry.type === "pageerror")
/** Полный список сообщений консоли за окно — «ошибок нет» само по себе ещё не говорит, ЧТО было. */
const consoleText = (aEntries: readonly ConsoleEntry[]): string =>
  aEntries.length === 0
    ? "(пусто)"
    : aEntries.map((aEntry) => `${aEntry.type}: ${aEntry.text.slice(0, 120)}`).join(" | ")

try {
  const fixtureA = sandbox.fixturePaths.find((aPath) => baseName(aPath).toLowerCase() === "points.gnaural")
  const fixtureB = sandbox.fixturePaths.find((aPath) => baseName(aPath).toLowerCase() === "hypnosis.gnaural")
  if (fixtureA === undefined || fixtureB === undefined) {
    throw new Error(`в песочнице нет нужных фикстур: ${sandbox.fixturePaths.join(", ")}`)
  }
  say(`файл A: ${fixtureA}`)
  say(`файл B: ${fixtureB}`)

  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  page.on("console", (aMsg) => consoleLog.push({ type: aMsg.type(), text: aMsg.text() }))
  page.on("pageerror", (aError) => consoleLog.push({ type: "pageerror", text: String(aError) }))

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(800)

  // --- 0. Различимость A и B, замером, ДО первого переключения ------------------------------------
  say("")
  say("── 0. Различимы ли расписания A и B (замер до всякого переключения)")
  // B открывается ПЕРВЫМ только ради списка недавних: в него попадают оба, а редактор остаётся на A.
  await preloadFixture(page, fixtureB)
  await tracksPanel(page).locator(".track-status-bar").waitFor({ timeout: 60_000 })
  await tracksPanel(page).locator("[data-gtrack-lane]").first().waitFor({ timeout: 60_000 })
  await waitUntil(async () => await readSignature(page), (aSig) => aSig.laneCount > 0 && aSig.durationText !== "", 30_000)
  const signatureB = await readSignature(page)
  const storeAtB = await readStore(page)
  info(`B в редакторе: ${signatureText(signatureB)}`)
  info(`B в сторе: голоса [${storeAtB.voiceNames.join(" | ")}], durationSec=${storeAtB.durationSec}`)

  await preloadFixture(page, fixtureA)
  await waitUntil(
    async () => await readStore(page),
    (aStore) => aStore.displayFilePath === fixtureA && aStore.voiceNames.length > 0,
    30_000,
  )
  await waitUntil(async () => await readSignature(page), (aSig) => aSig.laneCount > 0 && aSig.durationText !== "", 30_000)
  const signatureA = await readSignature(page)
  const storeAtA = await readStore(page)
  info(`A в редакторе: ${signatureText(signatureA)}`)
  info(`A в сторе: голоса [${storeAtA.voiceNames.join(" | ")}], durationSec=${storeAtA.durationSec}`)

  check(
    "предусловие: расписания A и B различимы на экране",
    !sameSignature(signatureA, signatureB),
    `A → ${signatureText(signatureA)}   ПРОТИВ   B → ${signatureText(signatureB)}`,
  )
  check(
    "предусловие: оба файла есть в списке «Текущий файл»",
    storeAtA.recentFiles.includes(fixtureA) && storeAtA.recentFiles.includes(fixtureB),
    `недавние: [${storeAtA.recentFiles.map(baseName).join(", ")}]`,
  )
  check(
    "предусловие: транспорт в простое до начала",
    storeAtA.remoteTransportState === "idle",
    `remoteTransportState=${storeAtA.remoteTransportState}`,
  )

  // --- 1. КОНТРОЛЬ: переключение в простое --------------------------------------------------------
  say("")
  say("── 1. КОНТРОЛЬ: выбор B из списка «Текущий файл», транспорт НЕ запускали")
  takeConsole()
  const controlStore = await readStore(page)
  check(
    "сброс: перед контролем редактор показывает A",
    sameSignature(await readSignature(page), signatureA),
    `remoteTransportState=${controlStore.remoteTransportState}`,
  )
  await pickFromDropdown(page, fixtureB)
  const controlWait = await waitUntil(
    async () => await readSignature(page),
    (aSig) => sameSignature(aSig, signatureB),
    SWITCH_WAIT_MS,
  )
  const controlLabel = await readDropdownLabel(page)
  const controlAfter = await readStore(page)
  const controlConsole = takeConsole()
  info(`бывшая надпись «Текущий файл» (выбор, selectedPath): «${controlLabel}»; ${await describeEditorStrip(page)}`)
  info(`редактор: ${signatureText(controlWait.value)}`)
  info(`стор: selectedPath=${baseName(controlAfter.selectedPath ?? "(нет)")}, displayFilePath=${baseName(controlAfter.displayFilePath ?? "(нет)")}, remoteTransportState=${controlAfter.remoteTransportState}, activePlaybackMode=${controlAfter.activePlaybackMode ?? "null"}`)
  info(`консоль за переключение: всего ${controlConsole.length}, из них ошибок/предупреждений ${noisy(controlConsole).length} — ${consoleText(controlConsole)}`)
  check(
    "КОНТРОЛЬ: в простое выбор файла переключает редактор",
    controlWait.ok,
    `${controlWait.elapsedMs} мс; редактор → ${signatureText(controlWait.value)}`,
  )
  if (!controlWait.ok) {
    say("!!! КОНТРОЛЬ КРАСНЫЙ: переключение не работает и БЕЗ запуска проигрывателя — диагноз плана")
    say("!!! (не-idle транспорт приколол displayFilePath) НЕ подтверждается этой пробой.")
  }

  // Возврат на A — он же сброс перед случаем 2, и проверяется замером.
  await pickFromDropdown(page, fixtureA)
  const backToA = await waitUntil(
    async () => await readSignature(page),
    (aSig) => sameSignature(aSig, signatureA),
    SWITCH_WAIT_MS,
  )
  check("сброс: редактор вернулся на A", backToA.ok, `${backToA.elapsedMs} мс; ${signatureText(backToA.value)}`)

  // --- 2. ПУТЬ ВЛАДЕЛЬЦА: пуск -> пробел (пауза) -> выбор B ---------------------------------------
  say("")
  say("── 2. ПУТЬ ВЛАДЕЛЬЦА: «пуск» → ПРОБЕЛ → выбор B из списка «Текущий файл»")
  takeConsole()
  info(`кнопки транспорта до «пуска»: ${describeButtons(await readTransportButtons(page))}`)
  const started = await pressTransport(page, "start")
  const afterStart = await readStore(page)
  info(`после «пуска»: ${started.note}; activeFilePath=${baseName(afterStart.activeFilePath ?? "(нет)")}, lastError=${afterStart.lastError ?? "нет"}`)
  check(
    "предусловие: движок дошёл до playing",
    started.ok,
    `${started.note}, lastError=${afterStart.lastError ?? "нет"}`,
  )

  if (started.ok) {
    // Пробел, а не кнопка: это ровно тот жест, который владелец называет «остановить play»
    // (window-слушатель в ФАЗЕ ЗАХВАТА, TracksPanel.vue:3653 — сфокусированная кнопка его не съест).
    await page.keyboard.press("Space")
    const paused = await waitUntil(
      async () => await readStore(page),
      (aStore) => aStore.remoteTransportState === "paused",
      TRANSPORT_WAIT_MS,
    )
    info(`после ПРОБЕЛА: remoteTransportState=${paused.value.remoteTransportState}, activePlaybackMode=${paused.value.activePlaybackMode ?? "null"}, canStop=${paused.value.canStop}, canResume=${paused.value.canResume}`)
    info(`кнопки транспорта: ${describeButtons(await readTransportButtons(page))}`)
    check(
      "предусловие: ПРОБЕЛ поставил ПАУЗУ (экран владельца: «Стоп» + «Продолжить»)",
      paused.value.remoteTransportState === "paused",
      `remoteTransportState=${paused.value.remoteTransportState}`,
    )

    const signatureBeforeSwitch = await readSignature(page)
    check(
      "сброс: перед переключением редактор показывает A",
      sameSignature(signatureBeforeSwitch, signatureA),
      signatureText(signatureBeforeSwitch),
    )

    const stateAtSwitch = await readStore(page)
    takeConsole()
    await pickFromDropdown(page, fixtureB)
    const pausedWait = await waitUntil(
      async () => await readSignature(page),
      (aSig) => sameSignature(aSig, signatureB),
      SWITCH_WAIT_MS,
    )
    const pausedLabel = await readDropdownLabel(page)
    const pausedAfter = await readStore(page)
    const pausedConsole = takeConsole()

    say("")
    say("   ЗАМЕР В МОМЕНТ ПЕРЕКЛЮЧЕНИЯ:")
    info(`remoteTransportState в момент выбора: ${stateAtSwitch.remoteTransportState}`)
    info(`бывшая НАДПИСЬ «Текущий файл» (выбор, selectedPath): «${pausedLabel}»  (ждали «${baseName(fixtureB)}»); ${await describeEditorStrip(page)}`)
    info(`РЕДАКТОР: ${signatureText(pausedWait.value)}`)
    info(`         A выглядит как: ${signatureText(signatureA)}`)
    info(`         B выглядит как: ${signatureText(signatureB)}`)
    info(`стор: selectedPath=${baseName(pausedAfter.selectedPath ?? "(нет)")}, displayFilePath=${baseName(pausedAfter.displayFilePath ?? "(нет)")}, activeFilePath=${baseName(pausedAfter.activeFilePath ?? "(нет)")}`)
    info(`стор: activePlaybackMode=${pausedAfter.activePlaybackMode ?? "null"}, canStop=${pausedAfter.canStop}, голоса расписания [${pausedAfter.voiceNames.join(" | ")}]`)
    info(`консоль за переключение: всего ${pausedConsole.length}, ошибок/предупреждений ${noisy(pausedConsole).length} — ${consoleText(pausedConsole)}`)

    check(
      "бывшая НАДПИСЬ «Текущий файл» (выбор, selectedPath) сменилась на B (то, что видел владелец — и почему замок нельзя ставить на надпись)",
      pausedLabel.includes(baseName(fixtureB)),
      `«${pausedLabel}»`,
    )
    check(
      MAIN_CHECK,
      pausedWait.ok,
      `${pausedWait.elapsedMs} мс; редактор → ${signatureText(pausedWait.value)}`,
    )
    check(
      "в консоли нет ошибок/предупреждений за это переключение",
      noisy(pausedConsole).length === 0,
      `${noisy(pausedConsole).length}`,
    )

    // --- 3. Что происходит, когда транспорт всё-таки останавливают ------------------------------
    say("")
    say("── 3. Тот же экран после НАСТОЯЩЕГО «стоп» (кнопка-тоггл): отпускает ли прикол")
    // Состояние, которое этому случаю нужно, СОЗДАЁТСЯ, а не предполагается. Живой сессии здесь
    // может уже не быть: по FS-D5 её останавливает сам выбор файла в § 2 — тогда на тогле «Старт»,
    // и клик по нему (раньше — по позиции nth(0)) не останавливал, а ЗАПУСКАЛ воспроизведение.
    const beforeStopSignature = await readSignature(page)
    const beforeStopStore = await readStore(page)
    info(`кнопки транспорта: ${describeButtons(await readTransportButtons(page))}`)
    info(`стор: remoteTransportState=${beforeStopStore.remoteTransportState}, canStop=${beforeStopStore.canStop}, displayFilePath=${baseName(beforeStopStore.displayFilePath ?? "(нет)")}`)

    if (beforeStopStore.remoteTransportState === "idle") {
      info("живой сессии нет — её остановил сам выбор файла в § 2 (FS-D5); поднимаю заново, иначе «стопу» нечего останавливать")
      const restarted = await pressTransport(page, "start")
      check("предусловие § 3: сессия поднята заново (иначе «стоп» ничего не значит)", restarted.ok, restarted.note)
    }

    const liveBeforeStop = await readStore(page)
    check(
      "предусловие § 3: перед «стоп» транспорт НЕ в простое (иначе ожидание idle прошло бы само собой)",
      liveBeforeStop.remoteTransportState !== "idle",
      `remoteTransportState=${liveBeforeStop.remoteTransportState}, canStop=${liveBeforeStop.canStop}`,
    )

    if (liveBeforeStop.remoteTransportState !== "idle") {
      const realStop = await pressTransport(page, "stop")
      const afterStopWait = await waitUntil(
        async () => await readSignature(page),
        (aSig) => sameSignature(aSig, signatureB),
        SWITCH_WAIT_MS,
      )
      const afterStopStore = await readStore(page)
      info(`настоящий «стоп»: ${realStop.note}`)
      info(`редактор после «стоп», БЕЗ нового выбора файла: ${signatureText(afterStopWait.value)}`)
      info(`стор: selectedPath=${baseName(afterStopStore.selectedPath ?? "(нет)")}, displayFilePath=${baseName(afterStopStore.displayFilePath ?? "(нет)")}`)
      check(
        "транспорт после настоящего «стоп» доходит до idle (подветка A2 не подтверждается)",
        realStop.ok,
        realStop.note,
      )
      check(
        "после «стоп» редактор показывает выбранный B (прикол displayFilePath не держит)",
        afterStopWait.ok,
        `${afterStopWait.elapsedMs} мс; ${signatureText(afterStopWait.value)}; до «стоп» на экране был ${
          sameSignature(beforeStopSignature, signatureB)
            ? "УЖЕ B — строка ПОДТВЕРЖДАЮЩАЯ: приколотого экрана после починки не создать, различает случай 2"
            : "A — строка РАЗЛИЧАЮЩАЯ: прикол отпустил именно «стоп»"
        }`,
      )
    }
  }

  // --- 4. Второй маршрут: пуск -> НАСТОЯЩИЙ «стоп» -> выбор B ------------------------------------
  say("")
  say("── 4. ВТОРОЙ МАРШРУТ: «пуск» → кнопка «Стоп» → выбор B (буквальные слова владельца)")
  // Сброс начинается с ТРАНСПОРТА, и это не перестраховка: пока сессия жива, displayFilePath
  // приколот к файлу движка, и «редактор показывает A» не наступит, сколько его ни жди.
  const idleBeforeRoute2 = await ensureIdle(page)
  check("сброс: перед вторым маршрутом транспорт в простое", idleBeforeRoute2.ok, idleBeforeRoute2.note)
  await pickFromDropdown(page, fixtureA)
  const resetToA = await waitUntil(
    async () => await readSignature(page),
    (aSig) => sameSignature(aSig, signatureA),
    SWITCH_WAIT_MS,
  )
  const resetStore = await readStore(page)
  check(
    "сброс: перед вторым маршрутом редактор показывает A",
    resetToA.ok,
    `${resetToA.elapsedMs} мс; ${signatureText(resetToA.value)}; remoteTransportState=${resetStore.remoteTransportState}, selectedPath=${baseName(resetStore.selectedPath ?? "(нет)")}`,
  )

  const startedAgain = await pressTransport(page, "start")
  check("предусловие: движок дошёл до playing (второй маршрут)", startedAgain.ok, startedAgain.note)

  if (startedAgain.ok) {
    const realStop2 = await pressTransport(page, "stop")
    const stopped = await readStore(page)
    info(`после кнопки «Стоп»: ${realStop2.note}`)
    info(`стор: activePlaybackMode=${stopped.activePlaybackMode ?? "null"}, canStop=${stopped.canStop}`)
    info(`кнопки транспорта: ${describeButtons(await readTransportButtons(page))}`)
    check("предусловие: кнопка «Стоп» довела транспорт до простоя", realStop2.ok, realStop2.note)

    const stateAtSwitch2 = await readStore(page)
    takeConsole()
    await pickFromDropdown(page, fixtureB)
    const stopWait = await waitUntil(
      async () => await readSignature(page),
      (aSig) => sameSignature(aSig, signatureB),
      SWITCH_WAIT_MS,
    )
    const stopLabel = await readDropdownLabel(page)
    const stopConsole = takeConsole()
    info(`remoteTransportState в момент выбора: ${stateAtSwitch2.remoteTransportState}`)
    info(`НАДПИСЬ: «${stopLabel}»; РЕДАКТОР: ${signatureText(stopWait.value)}`)
    info(`консоль за переключение: всего ${stopConsole.length}, ошибок/предупреждений ${noisy(stopConsole).length} — ${consoleText(stopConsole)}`)
    check(
      "после НАСТОЯЩЕГО «стоп» выбор B переключает содержимое редактора",
      stopWait.ok,
      `состояние в момент выбора: ${stateAtSwitch2.remoteTransportState}; ${stopWait.elapsedMs} мс; ${signatureText(stopWait.value)}`,
    )
  }

  // Оставить движок остановленным — иначе следующий прогон получит чужую живую сессию.
  const idleAtExit = await ensureIdle(page)
  check("хвост: движок оставлен остановленным", idleAtExit.ok, idleAtExit.note)

  const tail = takeConsole()
  say("")
  say(`── Консоль страницы за весь прогон (хвост): всего ${tail.length}, ошибок/предупреждений ${noisy(tail).length}`)
  for (const entry of noisy(tail).slice(0, 10)) {
    info(`${entry.type}: ${entry.text}`)
  }

  // ИТОГ ГОВОРИТ О ТОМ, ЧТО ДЕЙСТВИТЕЛЬНО УПАЛО. Находка воспроизведена ровно тогда, когда красное
  // само ГЛАВНОЕ (FS-D3); красное в предусловиях и сбросах — это про прогон, а не про находку, и
  // выдавать одно за другое проба уже пробовала: в шатких прогонах она объявляла F-0041
  // воспроизведённой, пока ГЛАВНОЕ было зелёным.
  say("")
  const mainCheck = results.find((aResult) => aResult.name === MAIN_CHECK)
  if (failures === 0) {
    say("ИТОГО: все проверки зелёные, включая «ГЛАВНОЕ (FS-D3)» — дефект F-0041 этим прогоном НЕ воспроизведён.")
  } else {
    say(`ИТОГО: не прошло проверок ${failures}:`)
    for (const failed of results.filter((aResult) => !aResult.ok)) {
      info(`НЕ ПРОШЛО: ${failed.name}`)
    }
    if (mainCheck === undefined) {
      say("ИТОГО: «ГЛАВНОЕ (FS-D3)» НЕ ПРОВЕРЯЛОСЬ (движок не дошёл до playing) — о F-0041 этот прогон не говорит ничего.")
    } else if (mainCheck.ok) {
      say("ИТОГО: «ГЛАВНОЕ (FS-D3)» ЗЕЛЁНОЕ — F-0041 этим прогоном НЕ воспроизведена; красное выше про другое (см. список).")
    } else {
      say("ИТОГО: «ГЛАВНОЕ (FS-D3)» КРАСНОЕ — F-0041 ВОСПРОИЗВЕДЕНА: из паузы выбор файла не доезжает до редактора.")
    }
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

process.exit(failures === 0 ? 0 : 1)
