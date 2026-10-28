// FS2.1 (план docs/file-switch-after-play) — ЗАМОК находки F-0041: выбор другого файла переключает
// РЕДАКТОР, в каком бы состоянии ни был транспорт.
//
// ЧТО ИМЕННО СТЕРЕЖЁТСЯ. Надпись на кнопке «Текущий файл» читает selectedPath напрямую
// (AudioPage.vue:668), а весь остальной редактор — displayFilePath, который при
// activePlaybackMode === 'gnaural' жёстко равен remoteFilePath (stores/audio.ts:165-175). Пока
// сессия не в idle — а штатная ПАУЗА это ровно оно, — выбор нового файла молча не доезжает до
// редактора: надпись новая, тело старое. Именно это и увидел владелец 2026-08-22.
//
// ПОЭТОМУ ЗАМОК СТОИТ НА СМЫСЛЕ, А НЕ НА НАДПИСИ (FS-D3). Проверяется тело редактора — заголовки
// дорожек вкладки «Треки», в которых стоят ИМЕНА ГОЛОСОВ открытого расписания
// (TracksPanel.vue:1957 gtrackLaneLabel: «<режимы> · <имена голосов>»). Замок на надписи зазеленел
// бы на самом дефекте, и чтобы это не осталось словами, надпись здесь ТОЖЕ читается — но отдельной
// строкой-КОНТРОЛЕМ: в красном прогоне видно, как она уже показывает B, пока тело показывает A.
//
// ЧТО ДЕРЖАЛ ЗАМОК ДО ET3.4 (FS-D5, решение владельца 2026-08-22): «выбор файла ОСТАНАВЛИВАЕТ сессию и
// переключает»; исход «переключить показ, оставив звук старого файла» был запрещён.
//
// ЧТО ДЕРЖИТ ТЕПЕРЬ (editor-tabs ET3.4, ET-D3 — пп. 2, 13, 14 владельца 2026-10-26; переписан по п. 15
// «Снять, замки переписать»): со вкладками открытие файла — это активация ВКЛАДКИ, и звук оно НЕ ТРОГАЕТ;
// вкладка играющего файла помечена. Поэтому после каждого переключения из живой/приостановленной сессии
// проверяется обратное прежнему: транспорт в том же состоянии, играет A, серверу не ушло ни одного
// audio_stop (лог сервера). Звук переключает Пуск: случаи 4–7 — кнопка «Пуск» и Пробел во вкладке
// неиграющего файла (стоп и старт одним жестом: один audio_start, сервер перезапускает сам), F-0042 на
// этом жесте (Пробел и сразу X — не заиграло ничего) и старт с локального плейхеда вкладки (п. 14).
// Главная проверка первых трёх случаев — ТЕЛО редактора — прежняя: это и есть F-0041.
//
// ПОЧЕМУ ФИКСТУРЫ ДЛИННЫЕ — И ЭТО НЕ УКРАШЕНИЕ. У дефекта есть путь к ложной зелени: расписание
// может просто ДОИГРАТЬ до конца, движок выйдет сам, транспорт станет idle — и редактор
// переключится без всякой починки. На первом прогоне этого замка с 60-секундной фикстурой случай
// «играет» именно так и «прошёл» (в логе сервера при этом НЕТ audio_stop — останавливать было
// некому). Поэтому оба расписания здесь свои и длятся SCHEDULE_SEC = 600 с: любое ожидание замка
// (не больше 60 с) кончается задолго до конца файла, и «зелено» может означать только переключение,
// а не доигрывание. Времена всех ожиданий печатаются — чтобы подмена была видна, а не подразумевалась.
//
// СЛУЧАИ 1–3: простой (КОНТРОЛЬ — переключение и сегодня работает, починка не смеет его сломать),
// ПАУЗА и ЖИВОЕ ВОСПРОИЗВЕДЕНИЕ; 4–7 — звук во вкладках (ET3.4, выше). Перед каждым состояние сбрасывается ЯВНО (транспорт остановлен,
// выбор возвращён на A) и сам сброс проверяется: проверка после действия ничего не значит, если
// ожидаемое состояние было истинным ДО него. Ожидание — только по УСЛОВИЮ (правило 5 QA-контура:
// фиксированные паузы уже родили ложную находку F-0001).
//
// ЖЕСТ — НАСТОЯЩИЙ: клик по списку «Текущий файл» (AudioPage.vue:37 → audio.selectPath), то есть
// ровно то, что делал владелец. Предзагрузка фикстур идёт через app-driver (тот же путь, что и
// диалог открытия) и только в простое: при живой сессии displayFilePath приколот, и preloadFixture
// честно не дождался бы своего условия.
//
// Нужен ЖИВОЙ движок (звуковое устройство): случаи «играет» и «пауза» без него не состоятся, и
// молчание движка здесь не выдаётся за зелёное — это отдельная красная строка.
//
// Запуск: node src/scenario-f0041-file-switch.ts [--headed]   (нужна свежая сборка MindWaveCore/ui)
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Page } from "playwright"

import {
  clickEditorTab,
  describeEditorStrip,
  normalizeTabPath,
  pickRecentFile,
  preloadFixture,
  readEditorStrip,
  selectedFileLabel,
  tracksPanel,
  TRACKS_PANEL_SELECTOR,
} from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { countLines, logSize, logTail } from "./ws-break-stand.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3382)

/** Длительность обоих расписаний. Заведомо больше любого ожидания замка — см. шапку. */
const SCHEDULE_SEC = 600
/** Потолок ожидания переключения. Держится ЗАВЕДОМО ниже SCHEDULE_SEC: доиграть файл не успеет. */
const SWITCH_WAIT_MS = 60_000
/**
 * ET3.4: сколько смотреть после открытия файла, что звук не тронут. Стоп при выборе (до ET3.4) доходил до
 * сервера и движка за доли секунды — 3 с заведомо больше.
 */
const SOUND_SETTLE_MS = 3000
/** ET3.4 (F-0042 на жесте): сколько ещё смотреть после Стопа, не заиграл ли отложенный перезапуск. */
const F0042_RELAPSE_MS = 5000
/** ET3.4 (п. 14): куда ставится курсор неиграющей вкладки. Середина 600-секундной фикстуры. */
const TAB_PLAYHEAD_SEC = 300

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))
const sameFile = (aLeft: string | null, aRight: string): boolean =>
  aLeft !== null && normalizeTabPath(aLeft) === normalizeTabPath(aRight)

/**
 * Расписание замка: ТОНАЛЬНЫЕ голоса с литеральными точками. Тональному голосу раскладка по
 * умолчанию (use-gtrack-lanes, GT-D13) даёт свою дорожку, поэтому имена видны в заголовках сразу,
 * без настройки; литеральные точки — чтобы не звать preparse-генератор и не ждать чужую работу.
 * Имена нарочно ни на что не похожи: их же ищет проверка.
 */
const scheduleXml = (aTitle: string, aVoiceNames: readonly string[]): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  const voices = aVoiceNames.map((aName, aIndex) => `  <voice>
    <id>${aIndex}</id>
    <type>0</type>
    <description>${aName}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="${seconds}" basefreq="${120 + aIndex * 30}" beatfreq="${4 + aIndex}" volume_left="0.5" volume_right="0.5"/>
      <entry duration="${seconds}" basefreq="${140 + aIndex * 30}" beatfreq="${6 + aIndex}" volume_left="0.5" volume_right="0.5"/>
    </entries>
  </voice>`).join("\n")

  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${aTitle}</title>
  <author>uitest F-0041</author>
  <schedule_description>FS2.1: фикстура замка F-0041 (${SCHEDULE_SEC} с — длиннее любого ожидания замка).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

interface StoreView {
  readonly displayFilePath: string | null
  readonly selectedPath: string | null
  readonly remoteTransportState: string
  readonly canStop: boolean
  /** ET3.4: что звучит (файл движка), «играет файл другой вкладки», позиция транспорта. */
  readonly playingFilePath: string | null
  readonly otherTabPlaying: boolean
  readonly positionSec: number
}

/** Снимок состояния стора: транспорт мерится СОСТОЯНИЕМ, а не видом кнопки (FS-D2). */
const storeView = async (aPage: Page): Promise<StoreView> =>
  await aPage.evaluate(() => {
    type Store = {
      displayFilePath: string | null
      selectedPath: string | null
      remoteTransportState: string
      canStop: boolean
      playingFilePath: string | null
      otherTabPlaying: boolean
      positionSec: number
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
      otherTabPlaying: store?.otherTabPlaying ?? false,
      positionSec: store?.positionSec ?? 0,
    }
  })

/**
 * ТЕЛО РЕДАКТОРА: заголовки дорожек вкладки «Треки». В каждом стоят имена голосов открытого
 * расписания, поэтому набор заголовков — это и есть «какой файл показан», видимое глазом.
 * Общие стопки («Волна»/«Спектр») отсеиваются: их подписи от файла не зависят.
 */
const laneTitles = async (aPage: Page): Promise<string[]> =>
  await aPage.evaluate((aPanel) =>
    // ET-D11: запрос — внутри панели дорожек, не по документу.
    [...(document.querySelector(aPanel)?.querySelectorAll<HTMLElement>(
      ".tracks-panel__gtrack-header:not(.tracks-panel__overall-header) .tracks-panel__gtrack-header-title",
    ) ?? [])]
      .map((aEl) => (aEl.textContent ?? "").trim())
      .filter((aText) => aText !== ""), TRACKS_PANEL_SELECTOR)

/**
 * Бывшая надпись «Текущий файл» = выбор пользователя (audio.selectedPath, ET3.3); её переосмысление
 * под вкладки — ET3.4. Идёт в КОНТРОЛЬНУЮ строку: вердикта о показанном файле она не выносит.
 */
const dropdownLabel = async (aPage: Page): Promise<string> => await selectedFileLabel(aPage)

const same = (aLeft: readonly string[], aRight: readonly string[]): boolean =>
  aLeft.length === aRight.length && aLeft.every((aItem, aIndex) => aItem === aRight[aIndex])

const show = (aTitles: readonly string[]): string =>
  aTitles.length === 0 ? "(нет дорожек)" : `${aTitles.length} шт.: ${aTitles.join(" | ")}`

interface Waited<T> {
  readonly value: T
  readonly ok: boolean
  /** Сколько ждали. Печатается всегда: подмена «переключилось» на «доиграло» видна только по времени. */
  readonly ms: number
}

const waitUntil = async <T>(
  aRead: () => Promise<T>,
  aOk: (aValue: T) => boolean,
  aTimeoutMs: number,
): Promise<Waited<T>> => {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await new Promise((aResolve) => setTimeout(aResolve, 200))
  }
}

const transportButton = (aPage: Page, aIcon: string) =>
  aPage.locator(`.gnaural-transport-controls button:has(i:text-is("${aIcon}"))`).first()

/** НАСТОЯЩИЙ жест владельца (ET3.3): раскрыть «+» в полосе вкладок и щёлкнуть недавний файл. */
const pickFromDropdown = pickRecentFile

// Сценарий ЗАПУСКАЕТ движок и кладёт свои фикстуры рядом с фикстурами песочницы — корпус ему
// давать нельзя (файлы остались бы в корпусе навсегда). Основную защиту держит раннер
// (corpusSafe: false), здесь — вторая, на случай запуска руками.
if (withdrawSandboxDirEnv()) {
  say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры и запускает движок")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0041-file-switch-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "f0041-source.gnaural")
const fixtureB = join(sandbox.filesDir, "f0041-target.gnaural")
await writeFile(fixtureA, scheduleXml("f0041 source", ["f0041 source ODIN", "f0041 source DVA"]), "utf8")
await writeFile(fixtureB, scheduleXml("f0041 target", ["f0041 target ALPHA", "f0041 target BETA", "f0041 target GAMMA"]), "utf8")

const browser = await chromium.launch({ headless: !headed })
const pageErrors: string[] = []

try {
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })

  info(`файл A: ${fixtureA}`)
  info(`файл B: ${fixtureB}`)
  info(`длительность обоих расписаний: ${SCHEDULE_SEC} с; потолок ожидания переключения: ${SWITCH_WAIT_MS / 1000} с`)

  // --- подготовка: оба файла попадают в список «Текущий файл» и обмеряются -----------------------
  // Предзагрузка идёт ТЕМ ЖЕ действием стора, что и диалог открытия, и только сейчас — в простое.
  // Побочно она же кладёт оба пути в недавние файлы, откуда их и берёт дропдаун.
  await preloadFixture(page, fixtureB)
  await tracksPanel(page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  const readB = await waitUntil(() => laneTitles(page), (aTitles) => aTitles.length > 0, 90_000)
  const titlesB = readB.value
  info(`дорожки файла B: ${show(titlesB)}`)

  await preloadFixture(page, fixtureA)
  const readA = await waitUntil(
    () => laneTitles(page),
    (aTitles) => aTitles.length > 0 && !same(aTitles, titlesB),
    90_000,
  )
  const titlesA = readA.value
  info(`дорожки файла A: ${show(titlesA)}`)

  // Без этой строки все проверки ниже могли бы пройти сами собой — на неразличимых файлах
  // «показан B» истинно всегда.
  check(
    "предусловие: A и B различимы НА ЭКРАНЕ (разные заголовки дорожек)",
    titlesA.length > 0 && titlesB.length > 0 && !same(titlesA, titlesB),
    `A → ${show(titlesA)} / B → ${show(titlesB)}`,
  )

  /** Поле «Позиция» строки состояния вкладки: коммит по Enter — тот же `handleSeek`, что клик по графику. */
  async function setPositionSec(aSec: number): Promise<void> {
    const input = tracksPanel(page).locator(".track-status-bar__input input").first()
    await input.click()
    await input.fill(String(aSec))
    await input.press("Enter")
  }

  /** ЯВНЫЙ сброс перед случаем: редактор снова показывает A, транспорт остановлен. */
  async function resetToA(aWhy: string): Promise<boolean> {
    // ET3.4: сперва вкладка A — во вкладке другого файла кнопка транспорта показывает «Пуск», а не «Стоп».
    if (!same(await laneTitles(page), titlesA)) {
      await pickFromDropdown(page, fixtureA)
    }
    const back = await waitUntil(() => laneTitles(page), (aTitles) => same(aTitles, titlesA), 60_000)
    check(`сброс перед случаем «${aWhy}»: редактор показывает A`, back.ok,
      `${show(back.value)} (за ${back.ms} мс)`)
    if (!back.ok) return false

    const before = await storeView(page)
    if (before.canStop) {
      await pressTransportKey("x")
      const stopped = await waitUntil(
        () => storeView(page),
        (aState) => aState.remoteTransportState === "idle" && !aState.canStop,
        60_000,
      )
      if (!stopped.ok) {
        check(`сброс перед случаем «${aWhy}»: транспорт остановлен`, false,
          `транспорт застрял в ${stopped.value.remoteTransportState} за ${stopped.ms} мс`)
        return false
      }
    }
    return true
  }

  /** Клавиша транспорта окна (Пробел, X): фокус снят с полей и кнопок — так жмёт человек, не целясь. */
  async function pressTransportKey(aKey: string): Promise<void> {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
    await page.keyboard.press(aKey)
  }

  /** Сколько строк `[ui:ws] <тип>` сервер напечатал с офсета (лог песочницы — правда о том, что ушло). */
  const serverLines = (aOffset: number, aType: string): number =>
    countLines(logTail(sandbox.serverLogPath, aOffset), `[ui:ws] ${aType}`)

  /** Вкладка полосы по пути. */
  const stripTab = async (aPath: string) =>
    (await readEditorStrip(page)).find((aTab) => normalizeTabPath(aTab.path) === normalizeTabPath(aPath))

  /** Общая часть трёх первых случаев: открыть B и рассудить по ТЕЛУ редактора и по ЗВУКУ. */
  async function switchToBAndJudge(aCase: string, aSoundState: "idle" | "paused" | "playing"): Promise<void> {
    // Предусловие: ожидаемое состояние ЛОЖНО до жеста.
    const beforeTitles = await laneTitles(page)
    check(`${aCase}: предусловие — до жеста редактор показывает A, а не B`,
      same(beforeTitles, titlesA), show(beforeTitles))

    const logAtGesture = logSize(sandbox.serverLogPath)
    await pickFromDropdown(page, fixtureB)

    const switched = await waitUntil(() => laneTitles(page), (aTitles) => same(aTitles, titlesB), SWITCH_WAIT_MS)
    const label = await dropdownLabel(page)
    info(`${aCase}: бывшая надпись «Текущий файл» (выбор, selectedPath) → «${label}»; полоса: ${await describeEditorStrip(page)}`)
    info(`${aCase}: тело редактора → ${show(switched.value)} (ждали ${switched.ms} мс из ${SWITCH_WAIT_MS} мс)`)

    // КОНТРОЛЬ неваку́умности: надпись меняется и на дефекте. Строка не про починку — она про то,
    // что замок на надписи был бы зелёным там, где владелец видит дефект.
    check(`${aCase}: КОНТРОЛЬ — надпись сменилась на B (замок на надписи зазеленел бы на дефекте)`,
      label.includes(basename(fixtureB)), `надпись «${label}»`)

    check(`${aCase}: ГЛАВНОЕ — ТЕЛО редактора показывает расписание B`,
      switched.ok, `на экране ${show(switched.value)}, ждали ${show(titlesB)}`)

    if (aSoundState !== "idle") {
      // ET-D3 (п. 2 владельца, «Звук играет дальше»): открытие файла звук НЕ ТРОГАЕТ. Отвергнутый в
      // августе исход «показать B, оставив звучать A» — теперь правило; риск «правлю один, слышу другой»
      // снимает пометка вкладки играющего файла. Ждём дольше, чем шёл бы стоп (до ET3.4 он доходил за
      // доли секунды), — и смотрим лог сервера, а не только поле клиента.
      await sleep(SOUND_SETTLE_MS)
      const after = await storeView(page)
      const stops = serverLines(logAtGesture, "audio_stop")
      const tabA = await stripTab(fixtureA)
      check(`${aCase}: ET-D3 — звук НЕ ТРОНУТ: транспорт по-прежнему «${aSoundState}», играет A, серверу стопа не ушло`,
        after.remoteTransportState === aSoundState && sameFile(after.playingFilePath, fixtureA) && stops === 0,
        `транспорт=${after.remoteTransportState}, играет=${after.playingFilePath === null ? "(ничего)" : basename(after.playingFilePath)}, строк «audio_stop» в логе сервера с жеста: ${stops} (ждали ${SOUND_SETTLE_MS} мс)`)
      check(`${aCase}: ET-D3 — вкладка A помечена играющей, активна B`,
        tabA?.playing === true && (await stripTab(fixtureB))?.active === true,
        await describeEditorStrip(page))
    }
  }

  /** Запустить движок и дождаться СОСТОЯНИЯ playing. Молчание движка — красная строка, не пропуск. */
  async function startAndWaitPlaying(aCase: string): Promise<boolean> {
    await transportButton(page, "play_arrow").click({ timeout: 15_000 })
    const playing = await waitUntil(
      () => storeView(page),
      (aState) => aState.remoteTransportState === "playing",
      90_000,
    )
    check(`${aCase}: предусловие — движок играет`, playing.ok,
      playing.ok
        ? `за ${playing.ms} мс`
        : `транспорт=${playing.value.remoteTransportState} (нет звукового устройства? смотри ${sandbox.serverLogPath})`)
    return playing.ok
  }

  /** Довести до «играет A, открыта и активна вкладка B» — исходное состояние случаев 4–7. */
  async function playAThenOpenB(aCase: string): Promise<boolean> {
    if (!(await resetToA(aCase)) || !(await startAndWaitPlaying(aCase))) return false
    await pickFromDropdown(page, fixtureB)
    const shown = await waitUntil(() => laneTitles(page), (aTitles) => same(aTitles, titlesB), SWITCH_WAIT_MS)
    const state = await storeView(page)
    check(`${aCase}: предусловие — показана B, играет A (до жеста звук на A)`,
      shown.ok && state.remoteTransportState === "playing" && sameFile(state.playingFilePath, fixtureA) && state.otherTabPlaying,
      `тело ${show(shown.value)}; транспорт=${state.remoteTransportState}, играет=${state.playingFilePath}, otherTabPlaying=${state.otherTabPlaying}`)
    return shown.ok && sameFile(state.playingFilePath, fixtureA)
  }

  /** Дождаться: играет B, пометка на B, A без пометки, тело на B. */
  async function judgeSwitchedToB(aCase: string, aLogAtGesture: number): Promise<void> {
    const onB = await waitUntil(
      () => storeView(page),
      (aState) => aState.remoteTransportState === "playing" && sameFile(aState.playingFilePath, fixtureB),
      90_000,
    )
    const tabA = await stripTab(fixtureA)
    const tabB = await stripTab(fixtureB)
    const starts = serverLines(aLogAtGesture, "audio_start")
    const stops = serverLines(aLogAtGesture, "audio_stop")
    check(`${aCase}: ГЛАВНОЕ — звук переключился на B одним жестом (сервер получил один audio_start и ни одного audio_stop)`,
      onB.ok && starts === 1 && stops === 0,
      `транспорт=${onB.value.remoteTransportState}, играет=${onB.value.playingFilePath === null ? "(ничего)" : basename(onB.value.playingFilePath)} за ${onB.ms} мс; audio_start ${starts}, audio_stop ${stops}`)
    check(`${aCase}: пометка перешла на B (A без пометки), редактор на B`,
      tabB?.playing === true && tabB.active && tabA?.playing === false && same(await laneTitles(page), titlesB),
      await describeEditorStrip(page))
  }

  // --- случай 1: КОНТРОЛЬ — простой ------------------------------------------------------------
  say("")
  say("── случай 1 (КОНТРОЛЬ): переключение в простое")
  if (await resetToA("простой")) {
    const idle = await storeView(page)
    check("случай 1: предусловие — транспорт в простое", idle.remoteTransportState === "idle",
      idle.remoteTransportState)
    await switchToBAndJudge("случай 1 (простой)", "idle")
  }

  // --- случай 2: ПАУЗА -------------------------------------------------------------------------
  // Ровно то, что видел владелец в августе: пробел ставит ПАУЗУ, и выбор файла молча отменялся (F-0041).
  say("")
  say("── случай 2: переключение из ПАУЗЫ")
  if (await resetToA("пауза") && await startAndWaitPlaying("случай 2")) {
    await transportButton(page, "pause").click({ timeout: 15_000 })
    const paused = await waitUntil(
      () => storeView(page),
      (aState) => aState.remoteTransportState === "paused",
      60_000,
    )
    check("случай 2: предусловие — транспорт в ПАУЗЕ и кнопка-тоггл держит «Стоп»",
      paused.ok && paused.value.canStop,
      `транспорт=${paused.value.remoteTransportState}, canStop=${paused.value.canStop} (за ${paused.ms} мс)`)
    if (paused.ok) {
      await switchToBAndJudge("случай 2 (пауза)", "paused")
    }
  }

  // --- случай 3: ЖИВОЕ ВОСПРОИЗВЕДЕНИЕ ---------------------------------------------------------
  say("")
  say("── случай 3: переключение во время ВОСПРОИЗВЕДЕНИЯ")
  if (await resetToA("играет") && await startAndWaitPlaying("случай 3")) {
    await switchToBAndJudge("случай 3 (играет)", "playing")
  }

  // --- случай 4: Пуск во вкладке B, пока играет A (ET-D3, п. 13) ----------------------------------
  say("")
  say("── случай 4 (ET3.4): кнопка «Пуск» во вкладке B, пока играет A — стоп A и старт B одним жестом")
  if (await playAThenOpenB("случай 4")) {
    const playButtons = await transportButton(page, "play_arrow").count()
    check("случай 4: во вкладке неиграющего файла кнопка транспорта — «Пуск», а не «Стоп»", playButtons > 0,
      `кнопок «play_arrow»: ${playButtons}`)
    const logAtGesture = logSize(sandbox.serverLogPath)
    await transportButton(page, "play_arrow").click({ timeout: 15_000 })
    await judgeSwitchedToB("случай 4", logAtGesture)
  }

  // --- случай 5: Пробел во вкладке A, пока играет B -----------------------------------------------
  say("")
  say("── случай 5 (ET3.4): Пробел во вкладке A, пока играет B — переключение обратно")
  {
    const state = await storeView(page)
    if (state.remoteTransportState === "playing" && sameFile(state.playingFilePath, fixtureB)) {
      await clickEditorTab(page, fixtureA)
      const shownA = await waitUntil(() => laneTitles(page), (aTitles) => same(aTitles, titlesA), SWITCH_WAIT_MS)
      check("случай 5: предусловие — щелчок по вкладке A показал A, звук на B не тронут",
        shownA.ok && sameFile((await storeView(page)).playingFilePath, fixtureB), show(shownA.value))
      const logAtGesture = logSize(sandbox.serverLogPath)
      await pressTransportKey("Space")
      const onA = await waitUntil(
        () => storeView(page),
        (aState) => aState.remoteTransportState === "playing" && sameFile(aState.playingFilePath, fixtureA),
        90_000,
      )
      check("случай 5: ГЛАВНОЕ — Пробел переключил звук на A (один audio_start, ни одной паузы)",
        onA.ok && serverLines(logAtGesture, "audio_start") === 1 && serverLines(logAtGesture, "audio_pause") === 0,
        `играет=${onA.value.playingFilePath} за ${onA.ms} мс; audio_start ${serverLines(logAtGesture, "audio_start")}, audio_pause ${serverLines(logAtGesture, "audio_pause")}`)
      // Контроль: в вкладке ИГРАЮЩЕГО файла Пробел — пауза, а не перезапуск.
      const logAtPause = logSize(sandbox.serverLogPath)
      await pressTransportKey("Space")
      const paused = await waitUntil(() => storeView(page), (aState) => aState.remoteTransportState === "paused", 30_000)
      check("случай 5: КОНТРОЛЬ — в вкладке играющего файла Пробел ставит паузу (audio_pause, не audio_start)",
        paused.ok && serverLines(logAtPause, "audio_pause") === 1 && serverLines(logAtPause, "audio_start") === 0,
        `транспорт=${paused.value.remoteTransportState}; audio_pause ${serverLines(logAtPause, "audio_pause")}, audio_start ${serverLines(logAtPause, "audio_start")}`)
    } else {
      check("случай 5: предусловие — после случая 4 играет B", false, `транспорт=${state.remoteTransportState}, играет=${state.playingFilePath}`)
    }
  }

  // --- случай 6: F-0042 на жесте — Пуск в B и сразу Стоп ------------------------------------------
  // Перезапуск сервера (стоп A → загрузка B → старт B) занимает сотни миллисекунд; Стоп в это окно обязан
  // его снять (путь 3 F-0042) — иначе «нажал Стоп, а через полсекунды заиграло».
  say("")
  say("── случай 6 (ET3.4, F-0042): Пробел во вкладке B и сразу X — перезапуск снят, звука нет")
  if (await playAThenOpenB("случай 6")) {
    const logAtGesture = logSize(sandbox.serverLogPath)
    await pressTransportKey("Space")
    await page.keyboard.press("x")
    const idle = await waitUntil(() => storeView(page), (aState) => aState.remoteTransportState === "idle", 60_000)
    // Окно, в котором отложенный перезапуск заиграл бы: смотрим ещё, состояние обязано остаться idle.
    const relapse = await waitUntil(
      () => storeView(page),
      (aState) => aState.remoteTransportState !== "idle",
      F0042_RELAPSE_MS,
    )
    check("случай 6: ГЛАВНОЕ — после Пуска и сразу Стопа транспорт в idle и НЕ заиграл (ни A, ни B)",
      idle.ok && !relapse.ok,
      `idle за ${idle.ms} мс; за следующие ${F0042_RELAPSE_MS} мс транспорт ${relapse.ok ? `ушёл в ${relapse.value.remoteTransportState} (${relapse.value.playingFilePath})` : "остался idle"}`)
    check("случай 6: КОНТРОЛЬ — оба жеста дошли до сервера (audio_start, затем audio_stop)",
      serverLines(logAtGesture, "audio_start") === 1 && serverLines(logAtGesture, "audio_stop") >= 1,
      `audio_start ${serverLines(logAtGesture, "audio_start")}, audio_stop ${serverLines(logAtGesture, "audio_stop")}`)
  }

  // --- случай 7: Пуск с локального плейхеда вкладки (ET-D3, п. 14) --------------------------------
  say("")
  say(`── случай 7 (ET3.4, п. 14): курсор во вкладке B на ${TAB_PLAYHEAD_SEC} с, пока играет A, затем Пуск — B стартует с курсора`)
  if (await playAThenOpenB("случай 7")) {
    const aBefore = await storeView(page)
    await setPositionSec(TAB_PLAYHEAD_SEC)
    await sleep(1000)
    const aAfter = await storeView(page)
    check("случай 7: курсор вкладки B не тронул играющий A (позиция A не прыгнула на курсор B)",
      sameFile(aAfter.playingFilePath, fixtureA) && aAfter.positionSec < TAB_PLAYHEAD_SEC / 2,
      `позиция A ${aBefore.positionSec.toFixed(1)} → ${aAfter.positionSec.toFixed(1)} с`)
    const logAtGesture = logSize(sandbox.serverLogPath)
    await transportButton(page, "play_arrow").click({ timeout: 15_000 })
    await judgeSwitchedToB("случай 7", logAtGesture)
    const landed = await waitUntil(
      () => storeView(page),
      (aState) => sameFile(aState.playingFilePath, fixtureB) && aState.positionSec >= TAB_PLAYHEAD_SEC - 1,
      30_000,
    )
    check(`случай 7: ГЛАВНОЕ — B заиграл с курсора вкладки (позиция ≥ ${TAB_PLAYHEAD_SEC - 1} с), а не с начала`,
      landed.ok,
      `позиция ${landed.value.positionSec.toFixed(1)} с за ${landed.ms} мс`)
  }

  // Хвост: не оставлять движок играть за собой.
  await pressTransportKey("x").catch(() => undefined)

  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

say("")
say(failures === 0
  ? "scenario-f0041-file-switch: ЗЕЛЁНО — открытие файла показывает его в любом состоянии транспорта, звук переключает Пуск"
  : `scenario-f0041-file-switch: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`)
process.exit(failures === 0 ? 0 : 1)
