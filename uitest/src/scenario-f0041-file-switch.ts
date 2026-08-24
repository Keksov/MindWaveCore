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
// ЧТО ЕЩЁ ОБЯЗАН ДЕРЖАТЬ ЗАМОК (FS-D5, решение владельца). Правильный исход — «выбор файла
// ОСТАНАВЛИВАЕТ сессию и переключает». Отвергнутый исход (2) — «переключить показ, оставив звук
// старого файла» — тоже сделал бы зелёной проверку «тело показывает B». Поэтому после каждого
// переключения из живой/приостановленной сессии отдельно проверяется, что транспорт пришёл в idle:
// иначе замок принял бы за починку ровно то, что владелец запретил.
//
// ПОЧЕМУ ФИКСТУРЫ ДЛИННЫЕ — И ЭТО НЕ УКРАШЕНИЕ. У дефекта есть путь к ложной зелени: расписание
// может просто ДОИГРАТЬ до конца, движок выйдет сам, транспорт станет idle — и редактор
// переключится без всякой починки. На первом прогоне этого замка с 60-секундной фикстурой случай
// «играет» именно так и «прошёл» (в логе сервера при этом НЕТ audio_stop — останавливать было
// некому). Поэтому оба расписания здесь свои и длятся SCHEDULE_SEC = 600 с: любое ожидание замка
// (не больше 60 с) кончается задолго до конца файла, и «зелено» может означать только переключение,
// а не доигрывание. Времена всех ожиданий печатаются — чтобы подмена была видна, а не подразумевалась.
//
// ТРИ СЛУЧАЯ: простой (КОНТРОЛЬ — переключение и сегодня работает, починка не смеет его сломать),
// ПАУЗА и ЖИВОЕ ВОСПРОИЗВЕДЕНИЕ. Перед каждым состояние сбрасывается ЯВНО (транспорт остановлен,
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

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3382)

/** Длительность обоих расписаний. Заведомо больше любого ожидания замка — см. шапку. */
const SCHEDULE_SEC = 600
/** Потолок ожидания переключения. Держится ЗАВЕДОМО ниже SCHEDULE_SEC: доиграть файл не успеет. */
const SWITCH_WAIT_MS = 60_000

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}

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
}

/** Снимок состояния стора: транспорт мерится СОСТОЯНИЕМ, а не видом кнопки (FS-D2). */
const storeView = async (aPage: Page): Promise<StoreView> =>
  await aPage.evaluate(() => {
    type Store = {
      displayFilePath: string | null
      selectedPath: string | null
      remoteTransportState: string
      canStop: boolean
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
    }
  })

/**
 * ТЕЛО РЕДАКТОРА: заголовки дорожек вкладки «Треки». В каждом стоят имена голосов открытого
 * расписания, поэтому набор заголовков — это и есть «какой файл показан», видимое глазом.
 * Общие стопки («Волна»/«Спектр») отсеиваются: их подписи от файла не зависят.
 */
const laneTitles = async (aPage: Page): Promise<string[]> =>
  await aPage.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(
      ".tracks-panel__gtrack-header:not(.tracks-panel__overall-header) .tracks-panel__gtrack-header-title",
    )]
      .map((aEl) => (aEl.textContent ?? "").trim())
      .filter((aText) => aText !== ""))

/** Надпись на кнопке «Текущий файл» — ТОЛЬКО для контрольной строки, вердикта она не выносит. */
const dropdownLabel = async (aPage: Page): Promise<string> =>
  (await aPage.locator(".audio-page__file-dropdown").first().innerText()).replace(/\s+/gu, " ").trim()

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

/** НАСТОЯЩИЙ жест владельца: раскрыть список «Текущий файл» и щёлкнуть по строке файла. */
async function pickFromDropdown(aPage: Page, aPath: string): Promise<void> {
  await aPage.locator(".audio-page__file-dropdown").first().click({ timeout: 15_000 })
  const list = aPage.locator(".audio-page__recent-list")
  await list.waitFor({ timeout: 15_000 })
  await list.locator(".q-item").filter({ hasText: aPath }).first().click({ timeout: 15_000 })
}

// Сценарий ЗАПУСКАЕТ движок и кладёт свои фикстуры рядом с фикстурами песочницы — корпус ему
// давать нельзя (файлы остались бы в корпусе навсегда). Основную защиту держит раннер
// (corpusSafe: false), здесь — вторая, на случай запуска руками.
if (process.env["MW_SANDBOX_DIR"] !== undefined) {
  say("[сценарий] снимаю MW_SANDBOX_DIR: сценарий пишет свои фикстуры и запускает движок")
  delete process.env["MW_SANDBOX_DIR"]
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
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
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

  /** ЯВНЫЙ сброс перед случаем: транспорт остановлен, редактор снова показывает A. */
  async function resetToA(aWhy: string): Promise<boolean> {
    const before = await storeView(page)
    if (before.canStop) {
      await transportButton(page, "stop").click({ timeout: 15_000 }).catch(() => undefined)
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

    if (!same(await laneTitles(page), titlesA)) {
      await pickFromDropdown(page, fixtureA)
    }
    const back = await waitUntil(() => laneTitles(page), (aTitles) => same(aTitles, titlesA), 60_000)
    check(`сброс перед случаем «${aWhy}»: редактор показывает A`, back.ok,
      `${show(back.value)} (за ${back.ms} мс)`)
    return back.ok
  }

  /** Общая часть всех трёх случаев: щёлкнуть B в списке и рассудить по ТЕЛУ редактора. */
  async function switchToBAndJudge(aCase: string, aMustStopSession: boolean): Promise<void> {
    // Предусловие: ожидаемое состояние ЛОЖНО до жеста.
    const beforeTitles = await laneTitles(page)
    check(`${aCase}: предусловие — до жеста редактор показывает A, а не B`,
      same(beforeTitles, titlesA), show(beforeTitles))

    await pickFromDropdown(page, fixtureB)

    const switched = await waitUntil(() => laneTitles(page), (aTitles) => same(aTitles, titlesB), SWITCH_WAIT_MS)
    const label = await dropdownLabel(page)
    const state = await storeView(page)
    info(`${aCase}: надпись на кнопке «Текущий файл» → «${label}»`)
    info(`${aCase}: тело редактора → ${show(switched.value)} (ждали ${switched.ms} мс из ${SWITCH_WAIT_MS} мс)`)
    info(`${aCase}: displayFilePath=${state.displayFilePath}`)
    info(`${aCase}: selectedPath=${state.selectedPath}, транспорт=${state.remoteTransportState}`)

    // КОНТРОЛЬ неваку́умности: надпись меняется и на дефекте. Строка не про починку — она про то,
    // что замок на надписи был бы зелёным там, где владелец видит дефект.
    check(`${aCase}: КОНТРОЛЬ — надпись сменилась на B (замок на надписи зазеленел бы на дефекте)`,
      label.includes(basename(fixtureB)), `надпись «${label}»`)

    check(`${aCase}: ГЛАВНОЕ — ТЕЛО редактора показывает расписание B`,
      switched.ok, `на экране ${show(switched.value)}, ждали ${show(titlesB)}`)

    if (aMustStopSession) {
      // FS-D5: исход (1). Без этой строки зелёным сошёл бы и отвергнутый исход (2) — «показать B,
      // оставив звучать A».
      const after = await waitUntil(
        () => storeView(page),
        (aState) => aState.remoteTransportState === "idle" && !aState.canStop,
        SWITCH_WAIT_MS,
      )
      check(`${aCase}: FS-D5 — переключение ОСТАНОВИЛО сессию (звук и картинка не разъехались)`,
        after.ok,
        `транспорт=${after.value.remoteTransportState}, canStop=${after.value.canStop} (за ${after.ms} мс)`)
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

  // --- случай 1: КОНТРОЛЬ — простой ------------------------------------------------------------
  // Сегодня работает; починка обязана его сохранить (без этой строки «остановить сессию» можно
  // было бы понять как «сначала запусти»).
  say("")
  say("── случай 1 (КОНТРОЛЬ): переключение в простое")
  if (await resetToA("простой")) {
    const idle = await storeView(page)
    check("случай 1: предусловие — транспорт в простое", idle.remoteTransportState === "idle",
      idle.remoteTransportState)
    await switchToBAndJudge("случай 1 (простой)", false)
  }

  // --- случай 2: ПАУЗА -------------------------------------------------------------------------
  // Ровно то, что видел владелец: пробел ставит ПАУЗУ, кнопка-тоггл показывает «Стоп», и выбор
  // файла молча отменяется.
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
      await switchToBAndJudge("случай 2 (пауза)", true)
    }
  }

  // --- случай 3: ЖИВОЕ ВОСПРОИЗВЕДЕНИЕ ---------------------------------------------------------
  say("")
  say("── случай 3: переключение во время ВОСПРОИЗВЕДЕНИЯ")
  if (await resetToA("играет") && await startAndWaitPlaying("случай 3")) {
    await switchToBAndJudge("случай 3 (играет)", true)
  }

  // Хвост: не оставлять движок играть за собой.
  await transportButton(page, "stop").click({ timeout: 5000 }).catch(() => undefined)

  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

say("")
say(failures === 0
  ? "scenario-f0041-file-switch: ЗЕЛЁНО — выбор файла переключает редактор в любом состоянии транспорта"
  : `scenario-f0041-file-switch: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`)
process.exit(failures === 0 ? 0 : 1)
