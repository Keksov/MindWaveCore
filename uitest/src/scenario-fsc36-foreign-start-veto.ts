// FSC3.6 (план file-selection-command) — ЗАМОК НА ВЕТО́ ЧУЖОГО ЗАПУСКА.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ОТКУДА ЭТОТ ЗАМОК. Регрессию нашёл РЕЦЕНЗЕНТ (шаг FSC4.1, docs/qa/review-f0043.md §6.4) — её не
// ловил ни один из четырёх наших замков. Починка F-0043/F-0045 завела новый дефект:
//
//   1. `noteUserSelection` взводит «свежую команду» на КАЖДЫЙ выбор файла — в том числе когда
//      сервер ПРОСТАИВАЕТ;
//   2. снять её потом нечем: серверу не о чем отчитываться, снимок не приходит, и команда остаётся
//      взведённой НАВСЕГДА;
//   3. любой позднейший запуск ДРУГОГО файла — вторая вкладка, панель «Альфа-расслабление» —
//      выглядит для этого окна как непослушание сервера, и окно САМО шлёт `audio_stop`, убивая
//      чужой звук.
//
// Состояние «выбор сделан, а исполнять было нечего» — самое обычное состояние окна через минуту
// работы. Решение FSC-D6 прямо называет «вторую вкладку» законным случаем, но его замок стережёт
// только варианты «окно никогда ничего не выбирало» и «выбор был ИСПОЛНЕН сервером». Дыра ровно
// между ними.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ТРИ МАРШРУТА ЧУЖОГО ЗАПУСКА — И ПОЧЕМУ ИХ ИМЕННО ТРИ
//
// Рецензент честно записал, что поведение ПЛАВАЮЩЕЕ: два маршрута вето вызвали, а третий — нет, и
// механизм расхождения он не разобрал. Плавающее поведение опаснее устойчивого: владельцу оно
// видно как «иногда звук сам выключается». Поэтому здесь гоняются ВСЕ ТРИ, и каждый прогон печатает
// ПОСЛЕДОВАТЕЛЬНОСТЬ СОСТОЯНИЙ, которую увидело наблюдаемое окно, — по ней расхождение видно
// глазами, а не выводится:
//
//   1. ВТОРАЯ ВКЛАДКА — другое окно жмёт «Пуск» (сервер шёл из простоя);
//   2. ПАНЕЛЬ АЛЬФА-РАССЛАБЛЕНИЯ — `audio_alpha_relaxation_start`, ровно то сообщение, которое
//      шлёт BodyMonitorCore/ui/components/AlphaRelaxationGamePanel.vue:423; сервер сам готовит
//      расписание и запускает его своим путём;
//   3. СЫРОЙ `audio_start` ЧУЖОГО ФАЙЛА В ТО ЖЕ ОКНО — маршрут, который у рецензента вето НЕ вызвал.
//
// КОНТРОЛЬ (круг 1 рецензента): окно, которое НИЧЕГО не выбирало, чужой запуск не убивает и идёт за
// снимком. Он был зелёным и до починки — он здесь затем, чтобы отличить «замок ловит дефект» от
// «замок ругается на любой чужой запуск». С NP3.2 «ничего не выбирало» = «не делало ЖЕСТА выбора»:
// стартовый noname, который окно открывает само, жестом не считается (F-0092, разбор у контроля).
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ЧЕМ МЕРЯЕТСЯ (урок QA-I48 — «клиенту показали» и «на сервере на самом деле» врозь):
//   * послало ли окно стоп — по ЛОГУ СЕРВЕРА песочницы (`[ui:ws] audio_stop`), срезом по офсету,
//     взятому ПЕРЕД чужим запуском;
//   * жив ли чужой звук — по ВТОРОМУ окну, подключённому к серверу напрямую (свидетель);
//   * что видит пользователь — по ТЕЛУ редактора (заголовки дорожек), надпись — контролем.
//
// Фикстуры по 600 с: «звук пропал» не может оказаться «доиграл».
// Нужен ЖИВОЙ движок; его молчание — красная строка, а не пропуск.
//
// Запуск: node src/scenario-fsc36-foreign-start-veto.ts [--headed] [--only=control,tab,alpha,raw]
//
// GCY5.2 (gnauralcity, решение супервизора 6): `--only` — СПИСОК маршрутов через запятую. Маршрут `alpha` —
// ЭЭГ-панель MindWave (`audio_alpha_relaxation_*` обслуживает только хост MindWave; Gnauralcity сообщение без
// заявки отбрасывает), поэтому каталог гоняет замок двумя записями: на Gnauralcity — `control,tab,raw`, на
// MindWave — `alpha`. Неизвестное имя маршрута — отказ, а не тихий пустой прогон.
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Browser, type BrowserContext, type Page } from "playwright"

import {
  describeEditorStrip,
  EDITOR_TAB_STRIP_SELECTOR,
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

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", String(uitestPort(3401))))
const ROUTES = ["control", "tab", "alpha", "raw"] as const
const ONLY = new Set(argOf("only", "").split(",").map((aName) => aName.trim()).filter((aName) => aName !== ""))
const unknownRoutes = [...ONLY].filter((aName) => !(ROUTES as readonly string[]).includes(aName))
if (unknownRoutes.length > 0) {
  console.error(`--only: неизвестные маршруты ${unknownRoutes.join(", ")} (есть: ${ROUTES.join(", ")})`)
  process.exit(2)
}
/** Гоняется ли маршрут: без `--only` — все, с ним — перечисленные. */
const runsRoute = (aRoute: (typeof ROUTES)[number]): boolean => ONLY.size === 0 || ONLY.has(aRoute)
const SCHEDULE_SEC = 600
/** Сколько ждём чужого «играет» и сколько наблюдаем, не прилетит ли вето. */
const WAIT_MS = Number(argOf("wait", "30000"))
/** Сколько ещё смотрим ПОСЛЕ того, как чужой запуск дошёл до «играет»: вето приходило на ~430 мс. */
const VETO_WATCH_MS = Number(argOf("veto-watch", "5000"))

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

const scheduleXml = (aTitle: string, aVoiceNames: readonly string[]): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  const voices = aVoiceNames
    .map((aName, aIndex) => `  <voice>
    <id>${aIndex}</id>
    <type>0</type>
    <description>${aName}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="${seconds}" basefreq="${120 + aIndex * 30}" beatfreq="${4 + aIndex}" volume_left="0.5" volume_right="0.5"/>
      <entry duration="${seconds}" basefreq="${140 + aIndex * 30}" beatfreq="${6 + aIndex}" volume_left="0.5" volume_right="0.5"/>
    </entries>
  </voice>`)
    .join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${aTitle}</title>
  <author>uitest FSC3.6</author>
  <schedule_description>FSC3.6: фикстура замка вето (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

/** Трассировка входящих статусов: по ней виден МЕХАНИЗМ плавающего поведения. */
const TRACE_INIT = `(() => {
  const native = window.WebSocket
  const store = { statuses: [] }
  window.__fsc36 = store
  class Traced extends native {
    constructor(url, protocols) {
      super(url, protocols)
      super.addEventListener('message', function (event) {
        var m = null
        try { m = JSON.parse(String(event.data)) } catch (err) { m = null }
        if (m && m.type === 'audio_status') {
          store.statuses.push({
            t: Math.round(performance.now()),
            state: String(m.transportState),
            file: typeof m.filePath === 'string' ? m.filePath.split(/[\\\\/]/).pop() : null,
          })
        }
      })
    }
  }
  window.WebSocket = Traced
})()`

interface TracedStatus {
  readonly t: number
  readonly state: string
  readonly file: string | null
}

const statuses = async (aPage: Page): Promise<TracedStatus[]> =>
  (await aPage.evaluate(`((window.__fsc36 && window.__fsc36.statuses) || []).slice()`)) as TracedStatus[]

interface StoreView {
  readonly displayFilePath: string | null
  readonly selectedPath: string | null
  readonly activeFilePath: string | null
  readonly remoteTransportState: string
  readonly canStop: boolean
  readonly positionSec: number
}

const NO_STORE = "(нет стора)"

const storeView = async (aPage: Page): Promise<StoreView> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    if (!store) return { displayFilePath: null, selectedPath: null, activeFilePath: null, remoteTransportState: ${JSON.stringify(NO_STORE)}, canStop: false, positionSec: -1 }
    return {
      displayFilePath: store.displayFilePath ?? null,
      selectedPath: store.selectedPath ?? null,
      activeFilePath: store.activeFilePath ?? null,
      remoteTransportState: String(store.remoteTransportState),
      canStop: store.canStop === true,
      positionSec: Number(store.positionSec),
    }
  })()`)) as StoreView

/**
 * F-0092 (NP3.2): что окно знает о СВОЁМ выборе помимо `selectedPath` — список недавних (из него
 * жест `pickFromDropdown` берёт файл) и чем кончилась стартовая попытка открыть noname
 * (`startup-project.state`: idle → opening → opened | skipped | failed).
 */
interface SelectionView {
  readonly recentFiles: readonly string[]
  readonly startupState: string
}

const selectionView = async (aPage: Page): Promise<SelectionView> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const audio = pinia ? pinia._s.get('audio') : undefined
    const startup = pinia ? pinia._s.get('startup-project') : undefined
    return {
      recentFiles: audio && Array.isArray(audio.recentFiles) ? audio.recentFiles.slice() : [],
      startupState: startup ? String(startup.state) : ${JSON.stringify(NO_STORE)},
    }
  })()`)) as SelectionView

/** Пути из стора и с диска могут расходиться разделителями и регистром буквы диска (Windows). */
const samePath = (aLeft: string | null, aRight: string | null): boolean =>
  aLeft !== null && aRight !== null &&
  aLeft.replace(/\\/g, "/").toLowerCase() === aRight.replace(/\\/g, "/").toLowerCase()

const laneTitles = async (aPage: Page): Promise<string[]> =>
  (await aPage.evaluate(
    // ET-D11: запрос — внутри панели дорожек, не по документу.
    `[...(document.querySelector(${JSON.stringify(TRACKS_PANEL_SELECTOR)})?.querySelectorAll('.tracks-panel__gtrack-header:not(.tracks-panel__overall-header) .tracks-panel__gtrack-header-title') ?? [])].map((e) => (e.textContent||'').trim()).filter((t) => t !== '')`,
  )) as string[]

/**
 * Бывшая надпись «Текущий файл» = выбор пользователя (audio.selectedPath, ET3.3); её переосмысление
 * под вкладки — ET3.4. Здесь только контрольная строка вывода.
 */
const dropdownLabel = async (aPage: Page): Promise<string> => await selectedFileLabel(aPage)

/** Настоящий wsService со страницы (плагин кладёт синглтон из ws.ts в app.provide). */
const sendReal = async (aPage: Page, aMessage: unknown): Promise<boolean> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return false
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    return key ? provides[key].send(${JSON.stringify(aMessage)}) === true : false
  })()`)) as boolean

const same = (aLeft: readonly string[], aRight: readonly string[]): boolean =>
  aLeft.length === aRight.length && aLeft.every((aItem, aIndex) => aItem === aRight[aIndex])

const show = (aTitles: readonly string[]): string =>
  aTitles.length === 0 ? "(нет дорожек)" : `${aTitles.length} шт.: ${aTitles.join(" | ")}`

async function waitUntil<T>(
  aRead: () => Promise<T>,
  aOk: (aValue: T) => boolean,
  aTimeoutMs: number,
  aPollMs = 150,
): Promise<{ value: T; ok: boolean; ms: number }> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await sleep(aPollMs)
  }
}

const transportButton = (aPage: Page, aIcon: string) =>
  aPage.locator(`.gnaural-transport-controls button:has(i:text-is("${aIcon}"))`).first()

// ET3.3: жест выбора файла — «+» в полосе вкладок → недавний файл (прежний список «Текущий файл»).
const pickFromDropdown = pickRecentFile

if (withdrawSandboxDirEnv()) {
  say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры и запускает движок")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `fsc36-veto-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "fsc-alfa.gnaural")
const fixtureB = join(sandbox.filesDir, "fsc-beta.gnaural")
await writeFile(fixtureA, scheduleXml("FSC alfa", ["FSC GOLOS ODIN-AAA", "FSC GOLOS DVA-AAA"]), "utf8")
await writeFile(fixtureB, scheduleXml("FSC beta", ["FSC GOLOS RAZ-BBB", "FSC GOLOS DVA-BBB", "FSC GOLOS TRI-BBB"]), "utf8")
// F-0092 (NP3.2, GnauralCore 3528f04): стартовый проект этой песочницы. Каждое новое окно при
// старте само открывает его, если выбор пуст и движок не занят; лежит он в
// `<userDataRoot>/documents/noname.gnaural` (NP-D1), а `userDataRoot` песочницы по умолчанию —
// `<sandbox>/localappdata/<корень данных хоста>` (LOCALAPPDATA подменён в sandbox.ts).
const startupNonamePath = join(sandbox.dataRootDir, "documents", "noname.gnaural")

const browser: Browser = await chromium.launch({ headless: !headed })
const pageErrors: string[] = []
const caseFailures = new Map<string, number>()

const newWindow = async (): Promise<{ context: BrowserContext; page: Page }> => {
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 } })
  await context.addInitScript(TRACE_INIT)
  const page = await context.newPage()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.locator(EDITOR_TAB_STRIP_SELECTOR).first().waitFor({ timeout: 60_000 })
  return { context, page }
}

try {
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl} (канал здоровый, прокси нет)`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`файл A: ${fixtureA}`)
  info(`файл B: ${fixtureB}`)
  info(`стартовый noname песочницы (NP3.2): ${startupNonamePath}`)

  // ── ЗАПУСКАЮЩЕЕ окно: оно же свидетель для «что на самом деле делает движок» ───────────────
  const starter = await newWindow()
  await preloadFixture(starter.page, fixtureB)
  await tracksPanel(starter.page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  const titlesB = (await waitUntil(() => laneTitles(starter.page), (aT) => aT.length > 0, 90_000)).value
  await preloadFixture(starter.page, fixtureA)
  const titlesA = (await waitUntil(() => laneTitles(starter.page), (aT) => aT.length > 0 && !same(aT, titlesB), 90_000)).value
  info(`дорожки A: ${show(titlesA)}`)
  info(`дорожки B: ${show(titlesB)}`)
  check("предусловие: A и B различимы НА ЭКРАНЕ", !same(titlesA, titlesB), `A → ${titlesA.length} шт., B → ${titlesB.length} шт.`)

  // ── НАБЛЮДАЕМОЕ окно: пока БЕЗ единого ЖЕСТА выбора (нужно контрольному случаю; стартовый
  //    noname NP3.2 жестом не является — см. F-0092 у контроля) ─────────────────────────────────
  const observed = await newWindow()

  /** Вернуть сервер в простой и дождаться, пока наблюдаемое окно это УВИДИТ (подтверждённый простой). */
  async function resetToIdle(): Promise<boolean> {
    await sendReal(starter.page, { type: "audio_stop" })
    const quiet = await waitUntil(() => storeView(observed.page), (aV) => aV.remoteTransportState === "idle", WAIT_MS)
    return quiet.ok
  }

  /**
   * Общая часть всех случаев: сервер простаивает, наблюдаемое окно (возможно) уже сделало выбор —
   * и происходит ЧУЖОЙ запуск. Меряем, не прилетит ли от наблюдаемого окна `audio_stop`.
   */
  async function foreignStart(
    aCase: string,
    aArm: () => Promise<void>,
    aStart: () => Promise<void>,
    aExpectFile: string | null,
  ): Promise<void> {
    const before = failures
    say("")
    say(`════ ${aCase} ════`)

    // ПОРЯДОК ЗДЕСЬ КРИТИЧЕН, и я на этом уже попался. Возврат сервера в простой САМ рождает статус
    // `idle`, а он снимает свежесть выбора. Поэтому выбор делается ПОСЛЕ сброса и последним — ровно
    // как у человека: «сервер молчит, я выбрал файл, потом кто-то другой запустил своё». Если
    // сбросить ПОСЛЕ выбора, замок зеленеет вакуумно: сверять будет уже нечего.
    const idleSeen = await resetToIdle()
    check(`${aCase}: предусловие — сервер простаивает, и наблюдаемое окно это ВИДЕЛО`, idleSeen, "")
    await aArm()
    const stateBefore = await storeView(observed.page)
    info(`${aCase}: наблюдаемое окно перед чужим запуском: selected=${stateBefore.selectedPath === null ? "(нет выбора)" : basename(stateBefore.selectedPath)}, transport=${stateBefore.remoteTransportState}`)

    const statusesBefore = (await statuses(observed.page)).length
    const logAtStart = logSize(sandbox.serverLogPath)
    // ET3.4: какая вкладка активна у наблюдаемого окна ДО чужого запуска (null — ни одной).
    const activeBefore = (await readEditorStrip(observed.page)).find((aTab) => aTab.active)?.path ?? null
    await aStart()

    // Ждём, пока чужой запуск ДЕЙСТВИТЕЛЬНО дойдёт до «играет» — по свидетелю (запускающему окну).
    const foreignPlaying = await waitUntil(
      () => storeView(starter.page),
      (aV) => aV.remoteTransportState === "playing",
      WAIT_MS,
    )
    check(
      `${aCase}: предусловие — чужой запуск ДЕЙСТВИТЕЛЬНО дошёл до «играет»`,
      foreignPlaying.ok,
      foreignPlaying.ok
        ? `за ${foreignPlaying.ms} мс, файл=${foreignPlaying.value.activeFilePath === null ? "(нет)" : basename(foreignPlaying.value.activeFilePath)}`
        : `транспорт=${foreignPlaying.value.remoteTransportState} — до «играет» не дошло (это и есть убитый чужой звук)`,
    )

    // Смотрим ещё VETO_WATCH_MS: вето у рецензента прилетало на ~430 мс.
    await sleep(VETO_WATCH_MS)
    const stopsAfter = countLines(logTail(sandbox.serverLogPath, logAtStart), "[ui:ws] audio_stop")
    const engineAfter = await storeView(starter.page)
    const bodyObserved = await laneTitles(observed.page)
    const seq = (await statuses(observed.page)).slice(statusesBefore)
    const labelObserved = await dropdownLabel(observed.page)

    info(`${aCase}: ПОСЛЕДОВАТЕЛЬНОСТЬ СТАТУСОВ у наблюдаемого окна: ${seq.length === 0 ? "(ничего)" : seq.map((aS) => `${aS.state}${aS.file === null ? "" : `(${aS.file})`}@${aS.t}`).join(" → ")}`)
    info(`${aCase}: audio_stop в логе сервера после чужого запуска: ${stopsAfter}`)
    info(`${aCase}: движок сейчас: transport=${engineAfter.remoteTransportState}, файл=${engineAfter.activeFilePath === null ? "(нет)" : basename(engineAfter.activeFilePath)}, позиция=${engineAfter.positionSec} с`)
    info(`${aCase}: тело наблюдаемого окна: ${show(bodyObserved)}`)
    info(`${aCase}: бывшая надпись «Текущий файл» наблюдаемого окна (выбор, selectedPath): «${labelObserved}» (КОНТРОЛЬ); полоса: ${await describeEditorStrip(observed.page)}`)

    check(
      `${aCase}: ГЛАВНОЕ 1 — наблюдаемое окно НЕ послало стоп (чужой запуск не ветировано)`,
      stopsAfter === 0,
      stopsAfter === 0 ? "" : `в логе ${stopsAfter} строк «[ui:ws] audio_stop» после чужого запуска`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 2 — чужой звук ЖИВ (движок играет, расписание ${SCHEDULE_SEC} с — доиграть не могло)`,
      engineAfter.remoteTransportState === "playing",
      `transport=${engineAfter.remoteTransportState}`,
    )
    if (aExpectFile !== null) {
      // editor-tabs ET3.4 (ET-D3; п. 15 владельца — «первый снимок сервера не перебивает активную
      // вкладку»): до ET3.4 тело шло за снимком на чужой файл всегда. Теперь чужой файл виден в полосе
      // вкладкой с пометкой, а активная вкладка (выбор или стартовый noname) остаётся; тело идёт за
      // снимком, только если вкладок не было вовсе (FSC-D6 — вторая вкладка браузера, свежее окно).
      const strip = await readEditorStrip(observed.page)
      const foreignTab = strip.find((aTab) => samePath(aTab.path, aExpectFile))
      const activeAfter = strip.find((aTab) => aTab.active)?.path ?? null
      const kept = activeBefore === null
        ? same(bodyObserved, titlesA)
        : activeAfter !== null && samePath(activeAfter, activeBefore) && !same(bodyObserved, titlesA)
      check(
        `${aCase}: ГЛАВНОЕ 3 (ET-D3) — чужой файл виден в полосе вкладкой с пометкой, ${activeBefore === null ? "а тело (вкладок не было) показывает его" : "а активная вкладка осталась прежней"}`,
        foreignTab?.playing === true && kept,
        `активна до: ${activeBefore === null ? "(нет)" : basename(activeBefore)}; ${await describeEditorStrip(observed.page)}; тело ${show(bodyObserved)}`,
      )
    }
    caseFailures.set(aCase, failures - before)
  }

  // ── КОНТРОЛЬ: наблюдаемое окно НИЧЕГО не выбирало ─────────────────────────────────────────
  // F-0092 (NP3.2, GnauralCore 3528f04): «ничего не выбирало» значит «не делало ЖЕСТА выбора».
  // До NP3.2 это было то же, что `selectedPath === null`; теперь окно при старте САМО открывает
  // стартовый noname песочницы, если выбор пуст и движок не занят, — и `selectedPath` указывает на
  // него, хотя жеста не было. Поэтому допускается ровно два значения: пусто (стартовая попытка
  // пропущена или не удалась) или ровно стартовый noname ЭТОЙ песочницы; всё прочее — красное.
  // Сперва ждём, пока стартовая попытка завершится (`startup-project.state` вышел из idle/opening):
  // иначе noname мог бы лечь в выбор уже ПОСЛЕ проверки — посреди контрольного чужого запуска.
  if (runsRoute("control")) {
    const startup = await waitUntil(
      () => selectionView(observed.page),
      (aV) => aV.startupState === "opened" || aV.startupState === "skipped" || aV.startupState === "failed",
      WAIT_MS,
    )
    const fresh = await storeView(observed.page)
    check(
      "КОНТРОЛЬ: предусловие — наблюдаемое окно не делало ЖЕСТА выбора (пусто или только стартовый noname, NP3.2)",
      startup.ok && (fresh.selectedPath === null || samePath(fresh.selectedPath, startupNonamePath)),
      `selectedPath=${fresh.selectedPath}, стартовая попытка=${startup.value.startupState}${startup.ok ? ` (за ${startup.ms} мс)` : " — НЕ ЗАВЕРШИЛАСЬ"}`,
    )
    await foreignStart(
      "КОНТРОЛЬ (окно ничего не выбирало)",
      async () => undefined,
      async () => {
        await transportButton(starter.page, "play_arrow").click({ timeout: 30_000 })
      },
      fixtureA,
    )
  }

  /** Взвести «свежую команду»: настоящий выбор файла при ПРОСТАИВАЮЩЕМ сервере. */
  async function armSelection(): Promise<void> {
    // F-0092 (NP3.2): жесту `pickFromDropdown` нужно, чтобы B БЫЛ В СПИСКЕ НЕДАВНИХ наблюдаемого
    // окна, — это и спрашиваем. Прежнее условие `selectedPath === null` было его заменителем, пока
    // окно стартовало с пустым выбором; со стартовым noname выбор не пуст, B не подгружался, и жест
    // ждал пункта, которого нет (TimeoutError в pickFromDropdown).
    const recent = (await selectionView(observed.page)).recentFiles
    if (!recent.some((aPath) => samePath(aPath, fixtureB))) {
      // Первый раз: положить B в недавние (тот же продуктовый путь, что и диалог открытия).
      info(`B нет в недавних наблюдаемого окна (там: ${recent.length === 0 ? "пусто" : recent.map((aPath) => basename(aPath)).join(", ")}) — подгружаю его`)
      await preloadFixture(observed.page, fixtureB)
      await tracksPanel(observed.page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
    }
    await pickFromDropdown(observed.page, fixtureB)
    await waitUntil(() => laneTitles(observed.page), (aT) => same(aT, titlesB), WAIT_MS)
  }

  if (runsRoute("tab")) {
    await foreignStart(
      "МАРШРУТ 1 — вторая вкладка жмёт «Пуск»",
      armSelection,
      async () => {
        await transportButton(starter.page, "play_arrow").click({ timeout: 30_000 })
      },
      fixtureA,
    )
  }

  if (runsRoute("alpha")) {
    await foreignStart(
      "МАРШРУТ 2 — панель «Альфа-расслабление» (настоящее сообщение продукта)",
      armSelection,
      async () => {
        const sent = await sendReal(observed.page, { type: "audio_alpha_relaxation_start", durationMin: 10 })
        info(`отправлено audio_alpha_relaxation_start из наблюдаемого окна: send()=${String(sent)}`)
      },
      null,
    )
  }

  if (runsRoute("raw")) {
    await foreignStart(
      "МАРШРУТ 3 — сырой audio_start чужого файла в ТО ЖЕ окно",
      armSelection,
      async () => {
        const sent = await sendReal(observed.page, { type: "audio_start", filePath: fixtureA })
        info(`отправлено audio_start(${basename(fixtureA)}) из наблюдаемого окна: send()=${String(sent)}`)
      },
      fixtureA,
    )
  }

  // Хвост: не оставлять движок играть.
  await sendReal(starter.page, { type: "audio_stop" })
  await observed.context.close().catch(() => undefined)
  await starter.context.close().catch(() => undefined)

  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

say("")
say("── разбивка по случаям ──")
for (const [name, count] of caseFailures) {
  say(`  ${name}: ${count === 0 ? "все проверки прошли" : `НЕ ПРОШЛО ПРОВЕРОК: ${count}`}`)
}
say("")
say(
  failures === 0
    ? "scenario-fsc36-foreign-start-veto: ЗЕЛЁНО — окно не ветирует чужой запуск ни одним из трёх маршрутов"
    : `scenario-fsc36-foreign-start-veto: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
