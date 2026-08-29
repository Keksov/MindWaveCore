// ПРОБА LC3.2 (план liveness-clock) — ЛОЖНЫХ ОБРЫВОВ НА ЗДОРОВОМ КАНАЛЕ НЕТ.
//
// ЗАЧЕМ ОНА СУЩЕСТВУЕТ. Решение LC-D4: «ложный обрыв ХУЖЕ нераспознанного, и это проверяется
// ПРОГОНОМ, а не рассуждением». Механизм, рвущий связь на здоровом канале, бьёт всех, а не только
// тех, у кого сломан транспорт. Правило гашения LC3.2 сузилось до одного-единственного сообщения
// (`ui_echo_ack` с нашим `requestId`), то есть часы стало нечем гасить «попутно» — и если хоть одно
// место взведения осталось без парного эха, живая связь порвётся сама собой через 4912 мс. Это
// главная ловушка выбранной формы, названная в LC-D13 п.4 ДО починки. Здесь она проверяется.
//
// ЧТО ИМЕННО ДОКАЗЫВАЕТСЯ (и почему именно так):
//
//   ФАЗА 1 — ЗДОРОВЫЙ КАНАЛ, ИГРАЮЩИЙ ДВИЖОК, НАСТОЯЩАЯ РАБОТА, ДОЛЬШЕ 30 000 мс.
//     Прогоняются ВСЕ четыре команды, заводящие часы (`audio_stop`/`audio_pause`/`audio_resume`/
//     `audio_seek`), плюс выбор файла обоими смыслами (в игре — с долгом остановки). После КАЖДОГО
//     действия — человеческая пауза ДЛИННЕЕ срока 4912 мс: если бы часы остались без парного эха,
//     они успели бы дотикать именно в неё. Ожидание: ноль следов `dropDeadSocket`, ноль лишних
//     апгрейдов `/ws/ui`.
//
//   ФАЗА 2 — САМОПРОВЕРКА ДЕТЕКТОРА (без неё зелень фазы 1 не значит НИЧЕГО).
//     «Ноль срабатываний» — вывод по ОТСУТСТВИЮ. Отсутствие доказывает что-то только тогда, когда
//     доказано, что присутствие мы бы УВИДЕЛИ. Поэтому в конце канал рвётся односторонне ТЕМ ЖЕ
//     стендом, и те же два детектора (строка в консоли + счётчик апгрейдов) обязаны сработать за
//     ~5 с. Если фаза 2 не сработала — прогон целиком недействителен, и он это печатает.
//
// ЧЕГО ЭТА ПРОБА НЕ ДЕЛАЕТ: она не заглядывает в часы. Смотреть на них можно только по СЛЕДСТВИЮ
// (LC-D11: продуктовый код не инструментуется ради наблюдения) — след `console.info` из
// `dropDeadSocket` и апгрейды `/ws/ui`, считаемые стендом. Ровно так же устроены T-71…T-77.
//
// ГЛАВНЫЙ АНТИВАКУУМНЫЙ КОНТРОЛЬ. Прогон, в котором часы ни разу не взводились, дал бы «ноль
// обрывов» и ничего не доказал. Поэтому по ЛОГУ СЕРВЕРА считается, сколько команд из
// `ANSWERED_MESSAGE_TYPES` действительно доехало, и сколько `ui_echo_ack` действительно вернулось в
// окно. Оба числа обязаны быть больше нуля, иначе проба сама объявляет себя вакуумной.
//
// Раннер — NODE, не bun (bun виснет на chromium.launch()).
// Запуск: node src/probe-lc32-healthy-channel.ts [--headed] [--pause=6000]
// (нужна СВЕЖАЯ прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { readFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { countLines, logSize, logTail, startWsBreakStand, type WsBreakStand } from "./ws-break-stand.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3392"))
const PROXY_PORT = Number(argOf("proxy-port", "3393"))

/** Срок распознавания смерти канала в продукте (ws.ts, DEAD_CHANNEL_SILENCE_MS). НЕ меняется. */
const DEAD_CHANNEL_SILENCE_MS = 4912
/**
 * Пауза после каждого действия. ОБЯЗАНА быть больше срока 4912 мс — в этом весь смысл: часы,
 * оставшиеся без парного эха, дотикали бы именно в неё. 6000 мс = срок + 22 % запаса.
 */
const PAUSE_MS = Number(argOf("pause", "6000"))
/** Нижняя граница длительности фазы 1 по поручению координатора: «не меньше 30 000 мс». */
const MIN_PHASE1_MS = 30_000
const SCHEDULE_SEC = 600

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

// ── фикстура ──────────────────────────────────────────────────────────────────────────────────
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
  <author>uitest LC3.2</author>
  <schedule_description>LC3.2: фикстура пробы «ложных обрывов нет» (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

/** Прозрачный наследник WebSocket: только штампует входящие, ничего не меняет (приём агента A). */
const TRACE_INIT = `(() => {
  const Base = window.WebSocket
  window.__lc32 = { inbound: [] }
  class TracedWebSocket extends Base {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', (ev) => {
        let type = '(не разобрано)'
        try { const m = JSON.parse(String(ev.data)); if (m && typeof m.type === 'string') type = m.type } catch (e) { void e }
        window.__lc32.inbound.push({ t: Date.now(), type: type })
      })
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Traced {
  readonly t: number
  readonly type: string
}

const inbound = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__lc32 && window.__lc32.inbound) || []).slice()`)) as Traced[]

const byType = (aMessages: readonly Traced[]): string => {
  const counts = new Map<string, number>()
  for (const message of aMessages) counts.set(message.type, (counts.get(message.type) ?? 0) + 1)
  const parts = [...counts.entries()].sort((aLeft, aRight) => aRight[1] - aLeft[1]).map(([aType, aCount]) => `${aType}×${aCount}`)
  return parts.length === 0 ? "(ничего)" : parts.join(", ")
}

interface StoreView {
  readonly remoteTransportState: string
  readonly canStop: boolean
  readonly canPause: boolean
  readonly canResume: boolean
  readonly positionSec: number
  readonly lastError: string | null
}

const NO_STORE = "(нет стора)"

const storeView = async (aPage: Page): Promise<StoreView> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    if (!store) return { remoteTransportState: ${JSON.stringify(NO_STORE)}, canStop: false, canPause: false, canResume: false, positionSec: -1, lastError: null }
    return {
      remoteTransportState: String(store.remoteTransportState),
      canStop: store.canStop === true,
      canPause: store.canPause === true,
      canResume: store.canResume === true,
      positionSec: Number(store.positionSec),
      lastError: store.lastError ?? null,
    }
  })()`)) as StoreView

/** Настоящий wsService со страницы — та же продуктовая функция, что зовут кнопки. */
const sendReal = async (aPage: Page, aMessage: unknown): Promise<boolean> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return false
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    return key ? provides[key].send(${JSON.stringify(aMessage)}) === true : false
  })()`)) as boolean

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

const transportButton = (aPage: Page, aIcon: string) =>
  aPage.locator(`.gnaural-transport-controls button:has(i:text-is("${aIcon}"))`).first()

/** НАСТОЯЩИЙ жест: раскрыть список «Текущий файл» и щёлкнуть по строке файла. */
async function pickFromDropdown(aPage: Page, aPath: string): Promise<void> {
  await aPage.locator(".audio-page__file-dropdown").first().click({ timeout: 15_000 })
  const list = aPage.locator(".audio-page__recent-list")
  await list.waitFor({ timeout: 15_000 })
  await list.locator(".q-item").filter({ hasText: aPath }).first().click({ timeout: 15_000 })
}

// ── прогон ────────────────────────────────────────────────────────────────────────────────────

if (process.env["MW_SANDBOX_DIR"] !== undefined) {
  say("[проба] снимаю MW_SANDBOX_DIR: проба пишет свои фикстуры и запускает движок")
  delete process.env["MW_SANDBOX_DIR"]
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc32-healthy-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "lc32-alfa.gnaural")
const fixtureB = join(sandbox.filesDir, "lc32-beta.gnaural")
await writeFile(fixtureA, scheduleXml("LC32 alfa", ["LC32 GOLOS ODIN-AAA", "LC32 GOLOS DVA-AAA"]), "utf8")
await writeFile(fixtureB, scheduleXml("LC32 beta", ["LC32 GOLOS RAZ-BBB", "LC32 GOLOS DVA-BBB"]), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []

interface ConsoleLine {
  readonly at: number
  readonly text: string
}

const consoleLines: ConsoleLine[] = []
const dropTraces = (): ConsoleLine[] => consoleLines.filter((aLine) => aLine.text.includes("[ws] канал молчал"))

/** Одно действие + человеческая пауза ДЛИННЕЕ срока часов. Печатает, что видел после паузы. */
async function actAndWait(aName: string, aAct: () => Promise<void>, aPage: Page): Promise<void> {
  const dropsBefore = dropTraces().length
  const upgradesBefore = stand.wsUpgradeCount()
  await aAct()
  await sleep(PAUSE_MS)
  const view = await storeView(aPage)
  const drops = dropTraces().length - dropsBefore
  const upgrades = stand.wsUpgradeCount() - upgradesBefore
  info(
    `${aName}: пауза ${PAUSE_MS} мс (> срока ${DEAD_CHANNEL_SILENCE_MS} мс) — ` +
      `обрывов ${drops}, новых апгрейдов ${upgrades}; транспорт=${view.remoteTransportState}, позиция=${Math.round(view.positionSec * 10) / 10} с`,
  )
  if (drops > 0 || upgrades > 0) {
    check(`ЛОЖНЫЙ ОБРЫВ ПОСЛЕ ДЕЙСТВИЯ «${aName}» (здоровый канал!)`, false, `обрывов ${drops}, апгрейдов ${upgrades}`)
  }
}

let phase1Ms = 0
let phase1Upgrades = 0
let phase1Drops = 0
let armedCommands = 0
let acksSeen = 0

try {
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}; браузер ходит через стенд ${stand.baseUrl}`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`пауза после каждого действия ${PAUSE_MS} мс при сроке часов ${DEAD_CHANNEL_SILENCE_MS} мс`)
  info(`нижняя граница фазы 1 — ${MIN_PHASE1_MS} мс`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(TRACE_INIT)
  const page = await context.newPage()
  page.on("console", (aMessage) => consoleLines.push({ at: Date.now(), text: aMessage.text() }))
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))

  await page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixtureB)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  await preloadFixture(page, fixtureA)
  const up = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState !== NO_STORE, 60_000)
  check("окно поднялось и стор доступен", up.ok, `за ${up.ms} мс, транспорт=${up.value.remoteTransportState}`)

  // ── ФАЗА 1 — ЗДОРОВЫЙ КАНАЛ, НАСТОЯЩАЯ РАБОТА ────────────────────────────────────────────────
  say("")
  say("════ ФАЗА 1 — здоровый канал, играющий движок, настоящая работа ════")
  const logAtPhase1 = logSize(sandbox.serverLogPath)
  const upgradesAtPhase1 = stand.wsUpgradeCount()
  const dropsAtPhase1 = dropTraces().length
  const phase1StartedAt = Date.now()

  // 1. ПУСК
  await actAndWait("пуск (play_arrow)", async () => {
    await transportButton(page, "play_arrow").click({ timeout: 30_000 })
    const playing = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", 90_000)
    check("предусловие — движок ДЕЙСТВИТЕЛЬНО играет (иначе вся проба вакуумна)", playing.ok,
      `транспорт=${playing.value.remoteTransportState} (за ${playing.ms} мс)`)
    if (!playing.ok) throw new Error("движок не запустился — нет звукового устройства? проба недействительна")
  }, page)

  const grew = await waitUntil(() => storeView(page), (aV) => aV.positionSec > 1.0, 30_000)
  check("предусловие — позиция РАСТЁТ, то есть фоновый поток audio_progress идёт", grew.ok,
    `позиция ${Math.round(grew.value.positionSec * 10) / 10} с (за ${grew.ms} мс)`)

  // 2. ПЕРЕМОТКА (audio_seek) — через настоящую продуктовую функцию wsService.send
  await actAndWait("перемотка (audio_seek 42 с)", async () => {
    const sent = await sendReal(page, { type: "audio_seek", positionSec: 42 })
    check("audio_seek ушёл через настоящий wsService.send", sent, `send()=${String(sent)}`)
  }, page)

  // 3. ПАУЗА
  await actAndWait("пауза (кнопка pause)", async () => {
    await transportButton(page, "pause").click({ timeout: 30_000 })
    await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "paused", 30_000)
  }, page)

  // 4. ПРОДОЛЖИТЬ
  await actAndWait("продолжить (кнопка play_circle)", async () => {
    await transportButton(page, "play_circle").click({ timeout: 30_000 })
    await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", 30_000)
  }, page)

  // 5. ВЫБОР ФАЙЛА В ИГРЕ — долг остановки, тот самый жест замка T-76 (шлёт audio_stop)
  await actAndWait("выбор файла B в ИГРЕ (долг остановки → audio_stop)", async () => {
    await pickFromDropdown(page, fixtureB)
  }, page)

  // 6. ПУСК B
  await actAndWait("пуск файла B", async () => {
    await transportButton(page, "play_arrow").click({ timeout: 30_000 })
    await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", 90_000)
  }, page)

  // 7. ЕЩЁ ПЕРЕМОТКА
  await actAndWait("перемотка (audio_seek 90 с)", async () => {
    await sendReal(page, { type: "audio_seek", positionSec: 90 })
  }, page)

  // 8. СТОП
  await actAndWait("стоп (кнопка stop)", async () => {
    await transportButton(page, "stop").click({ timeout: 30_000 })
    await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "idle", 30_000)
  }, page)

  // 9. ПРОСТОЙ — часы в простое тоже не должны срабатывать
  await actAndWait("простой (ничего не делаем)", async () => undefined, page)

  phase1Ms = Date.now() - phase1StartedAt
  phase1Upgrades = stand.wsUpgradeCount() - upgradesAtPhase1
  phase1Drops = dropTraces().length - dropsAtPhase1

  const tail = logTail(sandbox.serverLogPath, logAtPhase1)
  armedCommands =
    countLines(tail, "[ui:ws] audio_stop") +
    countLines(tail, "[ui:ws] audio_pause") +
    countLines(tail, "[ui:ws] audio_resume") +
    countLines(tail, "[ui:ws] audio_seek")
  const inboundAll = await inbound(page)
  acksSeen = inboundAll.filter((aMessage) => aMessage.type === "ui_echo_ack").length

  say("")
  say("── ФАЗА 1: что наблюдалось ──")
  info(`длительность ${phase1Ms} мс (нижняя граница ${MIN_PHASE1_MS} мс; срок часов ${DEAD_CHANNEL_SILENCE_MS} мс — то есть ${Math.round((phase1Ms / DEAD_CHANNEL_SILENCE_MS) * 10) / 10}× срока)`)
  info(`следов dropDeadSocket: ${phase1Drops}`)
  info(`новых апгрейдов /ws/ui: ${phase1Upgrades}`)
  info(`команд из ANSWERED_MESSAGE_TYPES доехало до сервера: ${armedCommands} (по логу песочницы)`)
  info(`ui_echo_ack пришло в окно: ${acksSeen}`)
  info(`входящих за фазу 1 всего: ${inboundAll.length} — ${byType(inboundAll)}`)

  // ── АНТИВАКУУМНЫЕ КОНТРОЛИ ───────────────────────────────────────────────────────────────────
  check(
    `АНТИВАКУУМ 1 — фаза 1 действительно длилась дольше ${MIN_PHASE1_MS} мс`,
    phase1Ms >= MIN_PHASE1_MS,
    `${phase1Ms} мс`,
  )
  check(
    "АНТИВАКУУМ 2 — часы РЕАЛЬНО взводились: команды из ANSWERED_MESSAGE_TYPES доехали до сервера",
    armedCommands > 0,
    `${armedCommands} команд`,
  )
  check(
    "АНТИВАКУУМ 3 — эхо РЕАЛЬНО возвращалось: ui_echo_ack пришли в окно (иначе часы гасило бы нечем и обрыв был бы)",
    acksSeen > 0,
    `${acksSeen} ответов`,
  )
  check(
    "АНТИВАКУУМ 4 — фоновый поток шёл (audio_progress приходили), то есть канал был нагружен",
    inboundAll.some((aMessage) => aMessage.type === "audio_progress"),
    byType(inboundAll),
  )

  // ── ГЛАВНОЕ ──────────────────────────────────────────────────────────────────────────────────
  check(
    "ГЛАВНОЕ 1 (LC-D4) — НИ ОДНОГО ложного обрыва на здоровом канале за всю фазу 1",
    phase1Drops === 0,
    phase1Drops === 0 ? "следов dropDeadSocket: 0" : dropTraces().map((aLine) => aLine.text).join(" | "),
  )
  check(
    "ГЛАВНОЕ 2 (LC-D4) — НИ ОДНОГО лишнего апгрейда /ws/ui за всю фазу 1",
    phase1Upgrades === 0,
    `новых апгрейдов ${phase1Upgrades}`,
  )

  // ── ФАЗА 2 — САМОПРОВЕРКА ДЕТЕКТОРА ──────────────────────────────────────────────────────────
  say("")
  say("════ ФАЗА 2 — самопроверка детектора (без неё «ноль обрывов» ничего не значит) ════")
  await transportButton(page, "play_arrow").click({ timeout: 30_000 })
  const playingAgain = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", 90_000)
  check("фаза 2: движок снова играет", playingAgain.ok, `транспорт=${playingAgain.value.remoteTransportState}`)

  const dropsAtBreak = dropTraces().length
  const upgradesAtBreak = stand.wsUpgradeCount()
  const killed = stand.blackholeLiveWebSocketsClientToServer()
  check("фаза 2: канал разорван ОДНОСТОРОННЕ (счётчики стенда)", killed >= 1 && stand.oneWayWebSocketPairs() === 1,
    `умерщвлено ${killed}; односторонних пар ${stand.oneWayWebSocketPairs()}`)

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
    "ФАЗА 2 — ТЕ ЖЕ ДВА ДЕТЕКТОРА СРАБОТАЛИ на настоящем обрыве (значит их молчание в фазе 1 — факт, а не слепота)",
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
    say("")
    say(`── лог песочницы ЦЕЛИКОМ после прогона: строки «[ui:ws] », всего ${full.length} ──`)
    for (const [index, line] of full.entries()) say(`  ${String(index + 1).padStart(3, " ")} ${line.trim()}`)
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
    ? `probe-lc32-healthy-channel: ЗЕЛЁНО — за ${phase1Ms} мс настоящей работы на здоровом канале ложных обрывов НЕТ (0), а те же детекторы на настоящем обрыве сработали`
    : `probe-lc32-healthy-channel: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
