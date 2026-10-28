// ПРОБА LC3.3 (план liveness-clock) — ВЫБОР ФАЙЛА В ПОДТВЕРЖДЁННОМ ПРОСТОЕ НА ЗДОРОВОМ КАНАЛЕ НЕ
// РВЁТ СВЯЗЬ И НИЧЕГО НЕ ШЛЁТ ДВИЖКУ.
//
// ЗАЧЕМ ОНА СУЩЕСТВУЕТ ОТДЕЛЬНО ОТ probe-lc32-healthy-channel.ts. Та проба закрывает главный риск
// плана (LC-D4, «ложный обрыв хуже нераспознанного») для путей, которые были ДО шага LC3.3: часы
// там взводят четыре команды `ANSWERED_MESSAGE_TYPES`, а её единственный выбор файла делается В
// ИГРЕ — то есть часы к тому моменту УЖЕ взведены ушедшим `audio_stop`, и мой новый путь она не
// проходит ВООБЩЕ. Шаг LC3.3 завёл ровно один новый случай: часы взводятся, когда серверу не ушло
// НИ ОДНОЙ команды. Он и меряется здесь.
//
// ПОЧЕМУ ЭТОТ СЛУЧАЙ ОПАСЕН ИМЕННО В ПРОСТОЕ. В простое сервер молчит подолгу — измерено 14 107 мс
// без единого сообщения (LC1.4 §15.5). До LC3.2 часы гасило любое входящее, и такое молчание было
// бы смертельно; теперь гасит ТОЛЬКО парный `ui_echo_ack`. Если бы эхо на новом пути почему-нибудь
// не уходило или не возвращалось, часы дотикали бы 4912 мс на СОВЕРШЕННО ЗДОРОВОМ канале — и
// починка F-0050 своими руками сделала бы то, что владелец назвал исходом ХУЖЕ находки. Проверяется
// прогоном, а не рассуждением (LC-D4).
//
// ЧТО ИМЕННО ДОКАЗЫВАЕТСЯ:
//
//   ФАЗА 1 — ЗДОРОВЫЙ КАНАЛ, ПОДТВЕРЖДЁННЫЙ ПРОСТОЙ, ОБА МАРШРУТА ВЫБОРА.
//     Окно дожидается снимка `audio_status` с `idle` (именно он ставит приватный
//     `remoteStateConfirmed` — то самое условие, при котором выбор файла НЕ шлёт серверу ничего).
//     Дальше — выбор файла списком «Текущий файл» и выбор файла диалогом открытия, и после КАЖДОГО
//     пауза ДЛИННЕЕ срока 4912 мс. Ожидание: ноль следов `dropDeadSocket`, ноль лишних апгрейдов
//     `/ws/ui`, ноль команд движку в логе сервера.
//
//   ФАЗА 2 — САМОПРОВЕРКА ДЕТЕКТОРА (без неё зелень фазы 1 не значит НИЧЕГО).
//     «Ноль срабатываний» — вывод по ОТСУТСТВИЮ, и он доказывает что-то только тогда, когда
//     доказано, что присутствие мы бы УВИДЕЛИ. Поэтому в конце канал рвётся односторонне тем же
//     стендом, делается ТОТ ЖЕ жест выбора в простое — и те же два детектора обязаны сработать.
//
// АНТИВАКУУМ — САМОЕ ВАЖНОЕ ЗДЕСЬ. Прогон, в котором часы после выбора НЕ ВЗВОДИЛИСЬ, тоже дал бы
// «ноль обрывов» — и был бы зелёным при полностью НЕПОЧИНЕННОЙ F-0050. Поэтому считается, сколько
// `ui_echo_ack` пришло в окно ВПЛОТНУЮ ЗА КАЖДЫМ ЖЕСТОМ выбора: ноль означает, что часы не
// заводились, и проба объявляет себя вакуумной. Это наблюдение по проводу, а не инструментовка
// продукта (LC-D11) — тот же приём, что у АНТИВАКУУМА 3 пробы LC3.2.
//
// ЧТО ДВИЖКУ НЕ УШЛО НИЧЕГО — по логу песочницы, прочитанному ЦЕЛИКОМ после прогона (не срезом:
// `sandbox.ts` пускает сервер через `bun.exe` с pipe-stdout, Bun буферизует, и на срезе ДОЕХАВШАЯ
// команда тоже читается как ноль — repro-f0049.md §12.3). Сама ручка `ui_echo` в лог НЕ ПИШЕТСЯ
// намеренно (ui-ws-handler.ts, ветка стоит ДО `console.log`), поэтому любая строка `[ui:ws] audio_*`
// в логе — это продуктовая команда, и её там быть не должно.
//
// Раннер — NODE, не bun (bun виснет на chromium.launch()).
// Запуск: node src/probe-lc33-idle-selection-healthy.ts [--headed] [--pause=8000]
// (нужна СВЕЖАЯ прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { readFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { startWsBreakStand, type WsBreakStand } from "./ws-break-stand.ts"
import { withdrawSandboxDirEnv } from "./uitest-env.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3396"))
const PROXY_PORT = Number(argOf("proxy-port", "3397"))

/** Срок распознавания смерти канала в продукте (ws.ts, DEAD_CHANNEL_SILENCE_MS). НЕ меняется. */
const DEAD_CHANNEL_SILENCE_MS = 4912
/**
 * Пауза после каждого выбора. ОБЯЗАНА быть больше срока 4912 мс — в этом весь смысл: часы,
 * оставшиеся без парного эха, дотикали бы именно в неё. 8000 мс = срок + 63 % запаса.
 */
const PAUSE_MS = Number(argOf("pause", "8000"))
const SCHEDULE_SEC = 600
const WAIT_MS = 30_000

let failures = 0
const failedNames: string[] = []
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) {
    failures += 1
    failedNames.push(aName)
  }
}
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

// ── фикстуры ──────────────────────────────────────────────────────────────────────────────────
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
  <author>uitest LC3.3</author>
  <schedule_description>LC3.3: фикстура пробы «выбор в простое не рвёт здоровый канал» (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

/** Прозрачный наследник WebSocket: только штампует входящие, ничего не меняет. */
const TRACE_INIT = `(() => {
  const Base = window.WebSocket
  window.__lc33 = { inbound: [], statuses: [] }
  class TracedWebSocket extends Base {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', (ev) => {
        let msg = null
        try { msg = JSON.parse(String(ev.data)) } catch (e) { msg = null }
        const type = msg && typeof msg.type === 'string' ? msg.type : '(не разобрано)'
        window.__lc33.inbound.push({ t: Date.now(), type: type })
        if (msg && msg.type === 'audio_status') {
          window.__lc33.statuses.push({ t: Date.now(), state: String(msg.transportState) })
        }
      })
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Traced {
  readonly t: number
  readonly type: string
}

interface TracedStatus {
  readonly t: number
  readonly state: string
}

const inbound = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__lc33 && window.__lc33.inbound) || []).slice()`)) as Traced[]

const statuses = async (aPage: Page): Promise<TracedStatus[]> =>
  (await aPage.evaluate(`((window.__lc33 && window.__lc33.statuses) || []).slice()`)) as TracedStatus[]

const byType = (aMessages: readonly Traced[]): string => {
  const counts = new Map<string, number>()
  for (const message of aMessages) counts.set(message.type, (counts.get(message.type) ?? 0) + 1)
  const parts = [...counts.entries()].sort((aLeft, aRight) => aRight[1] - aLeft[1]).map(([aType, aCount]) => `${aType}×${aCount}`)
  return parts.length === 0 ? "(ничего)" : parts.join(", ")
}

interface StoreView {
  readonly remoteTransportState: string
  readonly selectedPath: string | null
  readonly canStop: boolean
  readonly lastError: string | null
}

const NO_STORE = "(нет стора)"

const storeView = async (aPage: Page): Promise<StoreView> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    if (!store) return { remoteTransportState: ${JSON.stringify(NO_STORE)}, selectedPath: null, canStop: false, lastError: null }
    return {
      remoteTransportState: String(store.remoteTransportState),
      selectedPath: store.selectedPath ?? null,
      canStop: store.canStop === true,
      lastError: store.lastError ?? null,
    }
  })()`)) as StoreView

const laneTitles = async (aPage: Page): Promise<string[]> =>
  (await aPage.evaluate(
    `[...document.querySelectorAll('.tracks-panel__gtrack-header:not(.tracks-panel__overall-header) .tracks-panel__gtrack-header-title')].map((e) => (e.textContent||'').trim()).filter((t) => t !== '')`,
  )) as string[]

interface Waited<T> {
  readonly value: T
  readonly ok: boolean
  readonly ms: number
}

async function waitUntil<T>(
  aRead: () => Promise<T>,
  aOk: (aValue: T) => boolean,
  aTimeoutMs: number,
  aPollMs = 200,
): Promise<Waited<T>> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await sleep(aPollMs)
  }
}

const same = (aLeft: readonly string[], aRight: readonly string[]): boolean =>
  aLeft.length === aRight.length && aLeft.every((aItem, aIndex) => aItem === aRight[aIndex])

const show = (aTitles: readonly string[]): string =>
  aTitles.length === 0 ? "(нет дорожек)" : `${aTitles.length} шт.: ${aTitles.join(" | ")}`

/** НАСТОЯЩИЙ жест: раскрыть список «Текущий файл» и щёлкнуть по строке файла. */
async function pickFromDropdown(aPage: Page, aPath: string): Promise<void> {
  await aPage.locator(".audio-page__file-dropdown").first().click({ timeout: 15_000 })
  const list = aPage.locator(".audio-page__recent-list")
  await list.waitFor({ timeout: 15_000 })
  await list.locator(".q-item").filter({ hasText: aPath }).first().click({ timeout: 15_000 })
}

/** Приём T-71: переход в каталог — настоящим действием продуктового стора обозревателя. */
async function fsBrowserGoTo(aPage: Page, aDir: string): Promise<string> {
  return (await aPage.evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const target = ${JSON.stringify(aDir.toLowerCase())}
    const get = () => {
      const root = document.querySelector('#q-app')
      const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
      return pinia ? pinia._s.get('fs-browser') : undefined
    }
    let store
    const deadline = Date.now() + 30000
    while (!store && Date.now() < deadline) { store = get(); if (!store) await sleep(150) }
    if (!store) return 'нет стора fs-browser'
    while (Date.now() < deadline && store.available !== true) await sleep(150)
    if (store.available !== true) return 'обозреватель недоступен (store.available=false)'
    let lastReturn = '(не звали)'
    while (Date.now() < deadline) {
      if (String(store.currentPath || '').toLowerCase() === target) return 'ok'
      while (Date.now() < deadline && store.loading === true) await sleep(100)
      lastReturn = String(await store.openDir(${JSON.stringify(aDir)}))
      if (String(store.currentPath || '').toLowerCase() === target) return 'ok'
      await sleep(250)
    }
    return 'не дошли: currentPath=' + String(store.currentPath) + '; последний openDir вернул ' + lastReturn + '; error=' + String(store.error)
  })()`)) as string
}

async function openViaDialog(aPage: Page, aPath: string, aFilesDir: string): Promise<void> {
  await aPage.locator(".audio-page__menu-file").first().click({ timeout: 15_000 })
  await aPage.locator('.app-menu-list .q-item:has(i:text-is("insert_drive_file"))').first().click({ timeout: 15_000 })
  await aPage.locator('.app-menu-list .q-item:has(i:text-is("folder_open"))').first().click({ timeout: 15_000 })
  const panel = aPage.locator(".file-open-panel")
  await panel.waitFor({ timeout: 25_000 })
  const navigated = await fsBrowserGoTo(aPage, aFilesDir)
  if (navigated !== "ok") throw new Error(`обозреватель не перешёл в ${aFilesDir}: ${navigated}`)
  const row = panel.locator(`.fs-entry-list__row-name:text-is("${basename(aPath)}")`).first()
  await row.waitFor({ timeout: 25_000 })
  await row.dblclick({ timeout: 15_000 })
}

// ── прогон ────────────────────────────────────────────────────────────────────────────────────

if (withdrawSandboxDirEnv()) {
  say("[проба] снимаю HK_SANDBOX_DIR: проба пишет свои фикстуры и запускает движок")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc33-idle-sel-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "lc33-alfa.gnaural")
const fixtureB = join(sandbox.filesDir, "lc33-beta.gnaural")
await writeFile(fixtureA, scheduleXml("LC33 alfa", ["LC33 GOLOS ODIN-AAA", "LC33 GOLOS DVA-AAA"]), "utf8")
await writeFile(fixtureB, scheduleXml("LC33 beta", ["LC33 GOLOS RAZ-BBB", "LC33 GOLOS DVA-BBB", "LC33 GOLOS TRI-BBB"]), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []

interface ConsoleLine {
  readonly at: number
  readonly text: string
}

const consoleLines: ConsoleLine[] = []
const dropTraces = (): ConsoleLine[] => consoleLines.filter((aLine) => aLine.text.includes("[ws] канал молчал"))

interface GestureResult {
  readonly drops: number
  readonly upgrades: number
  readonly acks: number
}

let phase1Drops = 0
let phase1Upgrades = 0
let phase1Acks = 0

try {
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}; браузер ходит через стенд ${stand.baseUrl}`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`пауза после каждого выбора ${PAUSE_MS} мс при сроке часов ${DEAD_CHANNEL_SILENCE_MS} мс`)
  info(`файл A: ${fixtureA}`)
  info(`файл B: ${fixtureB}`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(TRACE_INIT)
  const page = await context.newPage()
  page.on("console", (aMessage) => consoleLines.push({ at: Date.now(), text: aMessage.text() }))
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))

  await page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })
  // Оба файла — в недавние, чтобы работали ОБА маршрута выбора. preloadFixture зовёт стор НАПРЯМУЮ,
  // мимо продуктовой точки выбора: это подготовка, а не жест.
  await preloadFixture(page, fixtureB)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  await preloadFixture(page, fixtureA)
  const titlesA = (await waitUntil(() => laneTitles(page), (aT) => aT.length === 2, 90_000)).value
  const up = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState !== NO_STORE, 60_000)
  check("окно поднялось и стор доступен", up.ok, `за ${up.ms} мс, транспорт=${up.value.remoteTransportState}`)
  info(`дорожки A: ${show(titlesA)}`)

  // ── ПРЕДУСЛОВИЕ: ПОДТВЕРЖДЁННЫЙ ПРОСТОЙ ─────────────────────────────────────────────────────
  // Проверяется НАБЛЮДАЕМО, а не чтением приватного поля: `remoteStateConfirmed` наружу не
  // отдаётся, а ставит его ровно приход `audio_status`.
  const idleSeen = await waitUntil(
    () => statuses(page),
    (aList) => aList.some((aStatus) => aStatus.state === "idle"),
    WAIT_MS,
    100,
  )
  const storeIdle = await storeView(page)
  check(
    "ПРЕДУСЛОВИЕ — простой ПОДТВЕРЖДЁН: окно УВИДЕЛО снимок audio_status с idle (это и есть условие, при котором выбор файла НЕ шлёт серверу ничего)",
    idleSeen.ok && storeIdle.remoteTransportState === "idle" && !storeIdle.canStop,
    `статусов ${idleSeen.value.length} (за ${idleSeen.ms} мс); стор: transport=${storeIdle.remoteTransportState}, canStop=${storeIdle.canStop}`,
  )

  // ── ФАЗА 1 — ОБА МАРШРУТА ВЫБОРА В ПРОСТОЕ, ПАУЗА ДЛИННЕЕ СРОКА ─────────────────────────────
  say("")
  say("════ ФАЗА 1 — здоровый канал, подтверждённый простой, оба маршрута выбора ════")

  async function selectAndWait(aName: string, aAct: () => Promise<void>): Promise<GestureResult> {
    const dropsBefore = dropTraces().length
    const upgradesBefore = stand.wsUpgradeCount()
    const acksBefore = (await inbound(page)).filter((aMessage) => aMessage.type === "ui_echo_ack").length
    await aAct()
    await sleep(PAUSE_MS)
    const all = await inbound(page)
    const result: GestureResult = {
      drops: dropTraces().length - dropsBefore,
      upgrades: stand.wsUpgradeCount() - upgradesBefore,
      acks: all.filter((aMessage) => aMessage.type === "ui_echo_ack").length - acksBefore,
    }
    const view = await storeView(page)
    info(
      `${aName}: пауза ${PAUSE_MS} мс (> срока ${DEAD_CHANNEL_SILENCE_MS} мс) — обрывов ${result.drops}, ` +
        `новых апгрейдов ${result.upgrades}, ui_echo_ack за жест ${result.acks}; ` +
        `транспорт=${view.remoteTransportState}, выбран=${view.selectedPath === null ? "(нет)" : basename(view.selectedPath)}`,
    )
    check(
      `${aName}: АНТИВАКУУМ — часы ПОСЛЕ ЖЕСТА ДЕЙСТВИТЕЛЬНО ВЗВОДИЛИСЬ (в окно пришёл ui_echo_ack; ноль означал бы, что F-0050 не починена вовсе и «нет обрыва» ничего не доказывает)`,
      result.acks >= 1,
      `ui_echo_ack за жест ${result.acks}`,
    )
    check(
      `${aName}: ГЛАВНОЕ (LC-D4) — НИ ОДНОГО ложного обрыва и НИ ОДНОГО лишнего апгрейда на здоровом канале`,
      result.drops === 0 && result.upgrades === 0,
      `обрывов ${result.drops}, апгрейдов ${result.upgrades}` +
        (result.drops === 0 ? "" : ` — ${dropTraces().slice(dropsBefore).map((aLine) => aLine.text).join(" | ")}`),
    )
    return result
  }

  const listResult = await selectAndWait("МАРШРУТ 1 — список «Текущий файл» (выбран B)", async () => {
    await pickFromDropdown(page, fixtureB)
    await waitUntil(() => laneTitles(page), (aT) => aT.length === 3, WAIT_MS, 100)
  })

  // Между маршрутами возвращаем показ на A, снова продуктовым путём: второй жест обязан быть
  // НАСТОЯЩЕЙ сменой, а не выбором уже показанного.
  const backResult = await selectAndWait("МАРШРУТ 1 (повтор) — список «Текущий файл» (обратно на A)", async () => {
    await pickFromDropdown(page, fixtureA)
    await waitUntil(() => laneTitles(page), (aT) => same(aT, titlesA), WAIT_MS, 100)
  })

  const dialogResult = await selectAndWait("МАРШРУТ 2 — диалог открытия (выбран B)", async () => {
    await openViaDialog(page, fixtureB, sandbox.filesDir)
    await waitUntil(() => laneTitles(page), (aT) => aT.length === 3, WAIT_MS, 100)
  })

  phase1Drops = listResult.drops + backResult.drops + dialogResult.drops
  phase1Upgrades = listResult.upgrades + backResult.upgrades + dialogResult.upgrades
  phase1Acks = listResult.acks + backResult.acks + dialogResult.acks

  const inboundAll = await inbound(page)
  const statusesAll = await statuses(page)
  say("")
  say("── ФАЗА 1: что наблюдалось ──")
  info(`жестов выбора в подтверждённом простое: 3 (список, список обратно, диалог), после каждого пауза ${PAUSE_MS} мс`)
  info(`следов dropDeadSocket: ${phase1Drops}`)
  info(`новых апгрейдов /ws/ui: ${phase1Upgrades}`)
  info(`ui_echo_ack пришло за жесты: ${phase1Acks}`)
  info(`входящих за фазу 1 всего: ${inboundAll.length} — ${byType(inboundAll)}`)
  info(`снимков audio_status за фазу 1: ${statusesAll.length} (в простое сервер молчит подолгу — измерено 14 107 мс, LC1.4)`)

  check(
    "ГЛАВНОЕ 1 (LC-D4) — НИ ОДНОГО ложного обрыва за всю фазу 1",
    phase1Drops === 0,
    phase1Drops === 0 ? "следов dropDeadSocket: 0" : dropTraces().map((aLine) => aLine.text).join(" | "),
  )
  check(
    "ГЛАВНОЕ 2 (LC-D4) — НИ ОДНОГО лишнего апгрейда /ws/ui за всю фазу 1",
    phase1Upgrades === 0,
    `новых апгрейдов ${phase1Upgrades}`,
  )
  check(
    "ГЛАВНОЕ 3 (F-0050) — часы взводились КАЖДЫМ жестом выбора: ui_echo_ack пришли на все три",
    listResult.acks >= 1 && backResult.acks >= 1 && dialogResult.acks >= 1,
    `список ${listResult.acks}, список-обратно ${backResult.acks}, диалог ${dialogResult.acks}`,
  )
  check(
    "ГЛАВНОЕ 4 — на странице нет ошибки: зонд живости не показывается пользователю",
    (await storeView(page)).lastError === null,
    `lastError=${String((await storeView(page)).lastError)}`,
  )

  // ── ФАЗА 2 — САМОПРОВЕРКА ДЕТЕКТОРА ─────────────────────────────────────────────────────────
  say("")
  say("════ ФАЗА 2 — самопроверка детектора (без неё «ноль обрывов» ничего не значит) ════")
  const dropsAtBreak = dropTraces().length
  const upgradesAtBreak = stand.wsUpgradeCount()
  const killed = stand.blackholeLiveWebSocketsClientToServer()
  check(
    "фаза 2: канал разорван ОДНОСТОРОННЕ (счётчики стенда, не наблюдение)",
    killed >= 1 && stand.oneWayWebSocketPairs() === 1,
    `умерщвлено ${killed}; односторонних пар ${stand.oneWayWebSocketPairs()}`,
  )

  const breakAt = Date.now()
  await sleep(1000)
  await pickFromDropdown(page, fixtureA)
  const detected = await waitUntil(
    async () => ({ drops: dropTraces().length - dropsAtBreak, ups: stand.wsUpgradeCount() - upgradesAtBreak }),
    (aV) => aV.drops > 0 && aV.ups > 0,
    30_000,
  )
  const trace = dropTraces()[dropsAtBreak]
  check(
    "ФАЗА 2 — ТЕ ЖЕ ДВА ДЕТЕКТОРА СРАБОТАЛИ на настоящем обрыве после ТОГО ЖЕ жеста выбора в простое (значит их молчание в фазе 1 — факт, а не слепота)",
    detected.ok,
    detected.ok
      ? `за ${Date.now() - breakAt} мс от разрыва; обрывов ${detected.value.drops}, апгрейдов ${detected.value.ups}; «${trace === undefined ? "" : trace.text}»`
      : `за ${detected.ms} мс детекторы не сработали: обрывов ${detected.value.drops}, апгрейдов ${detected.value.ups}`,
  )

  await context.close().catch(() => undefined)
  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await stand.close()
  await sandbox.stop()
  try {
    const full = readFileSync(sandbox.serverLogPath, "utf8").split("\n").filter((aLine) => aLine.includes("[ui:ws] "))
    // editor-tabs ET1.1 (ET-D23): подписка на внешние правки — пара audio_subscribe_schedule /
    // audio_unsubscribe_schedule (смена файла отписывает прежний путь). Обе — подписка сокета, не команда
    // движку; до ET1.1 отписки не было, и фильтр знал только подписку (F-0110).
    const audio = full.filter((aLine) => aLine.includes("[ui:ws] audio_") && !/audio_(un)?subscribe_schedule/.test(aLine))
    say("")
    say(`── лог песочницы ЦЕЛИКОМ после прогона: строки «[ui:ws] », всего ${full.length} ──`)
    for (const [index, line] of full.entries()) say(`  ${String(index + 1).padStart(3, " ")} ${line.trim()}`)
    say("")
    say("── ЧТО УШЛО ДВИЖКУ (весь лог, не срез) ──")
    say(
      `  команд движку (audio_* кроме подписки и отписки на расписание): ${audio.length}` +
        (audio.length === 0
          ? " — НИ ОДНОЙ, и это главное: выбор файла в подтверждённом простое движка не касается (LC-D13)"
          : ` — ${audio.map((aLine) => aLine.trim()).join(" | ")}`),
    )
    if (audio.length > 0) {
      failures += 1
      failedNames.push("ДВИЖКУ ЧТО-ТО УШЛО ПРИ ВЫБОРЕ В ПРОСТОЕ")
      say("  НЕ ПРОШЛО  ДВИЖКУ ЧТО-ТО УШЛО ПРИ ВЫБОРЕ В ПРОСТОЕ — это редакция вето чужого запуска (T-75)")
    }
  } catch (aError) {
    say(`[проба] лог прочитать не удалось: ${String(aError)}`)
  }
}

say("")
if (failedNames.length > 0) {
  say("── какие именно проверки НЕ ПРОШЛИ ──")
  for (const name of failedNames) say(`  · ${name}`)
  say("")
}
say(
  failures === 0
    ? "probe-lc33-idle-selection-healthy: ЗЕЛЁНО — выбор файла в подтверждённом простое заводит часы (эхо возвращается), не рвёт здоровый канал и не шлёт движку НИЧЕГО"
    : `probe-lc33-idle-selection-healthy: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
