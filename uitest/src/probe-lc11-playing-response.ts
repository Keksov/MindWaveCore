// ПРОБА LC1.1 (план liveness-clock) — ОТКЛИК СЕРВЕРА ПРИ ИГРАЮЩЕМ ДВИЖКЕ.
// НИЧЕГО НЕ ЧИНИТ, продуктовый код не трогает, файлов продукта не пишет.
//
// ЗАЧЕМ. Часы живости канала (ui/services/ws.ts, FSC3.2a; с GCY1.4 — HostKitCore/ui/ws/ws.ts)
// гасит ЛЮБОЕ входящее сообщение. При
// играющем движке идёт поток audio_progress, и часы гаснут раньше срока ВСЕГДА — это F-0049.
// Починка требует правила «гасить только следствием НАШЕЙ команды», а решение LC-D3 требует, чтобы
// «следствие нашей команды» было ИЗМЕРЕНО, а не выведено. Здесь и меряется:
//
//   Есть ли у входящего признак, по которому его можно назвать следствием нашей команды,
//   и отличим ли он от фонового потока — ПРИ ИГРАЮЩЕМ ДВИЖКЕ.
//
// Прежний замер (probe-fsc32a-response.ts) мерил В ПРОСТОЕ и к этому вопросу не относится.
//
// ЧТО МЕРЯЕТСЯ:
//   A. ПЕРЕПИСЬ ФОНА. Движок играет, окно НЕ шлёт ничего. Все типы, все поля, распределение
//      промежутков между входящими (min / медиана / max + гистограмма). Здесь же проверяется
//      заявленное в находке «audio_progress каждые 0.1-1 с, наибольший промежуток 1094-1095 мс».
//   B. ОТКЛИКИ ЧЕТЫРЁХ КОМАНД ANSWERED_MESSAGE_TYPES, не меньше 5 повторов каждая, КАЖДЫЙ повтор
//      из явно приведённого состояния (audio_pause/seek меняют состояние движка — замер «в лоб»
//      измерил бы одно нажатие и четыре холостых). Для каждого повтора пишется ВСЁ входящее в окне
//      после отправки, с dt и полями целиком.
//   C. ФОН В ПАУЗЕ. Идёт ли поток, когда движок на паузе.
//
// КАК МЕРЯЕТСЯ. Времена — изнутри страницы (performance.now()). Входящие пишет прозрачный
// наследник глобального WebSocket: он ничего не меняет, только штампует ВЕСЬ разобранный объект
// целиком (в отличие от probe-fsc32a-response.ts, который писал только type/transportState —
// здесь требуются ПОЛЯ ЦЕЛИКОМ). Команды шлёт НАСТОЯЩИЙ wsService со страницы (Symbol(gnaural-ws)
// в app.provide), своей копии сокета в пробе нет. Канал ЗДОРОВЫЙ: прокси нет.
//
// Запуск: node src/probe-lc11-playing-response.ts [--repeats=5] [--census=45000] [--headed]
// (нужна прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3394"))
/** Сколько повторов на КАЖДУЮ команду (шаг требует не меньше 5). */
const REPEATS = Number(argOf("repeats", "5"))
/** Сколько наблюдать фон при играющем движке. */
const CENSUS_MS = Number(argOf("census", "45000"))
/** Сколько наблюдать фон в ПАУЗЕ. */
const PAUSED_CENSUS_MS = Number(argOf("paused-census", "6000"))
/** Окно наблюдения после отправки команды. */
const REPLY_WINDOW_MS = Number(argOf("reply-window", "3000"))
/** Пауза между повторами, чтобы поток улёгся и повторы не наезжали друг на друга. */
const SETTLE_MS = 1200
const SCHEDULE_SEC = 600

const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))
const round = (aValue: number): number => Math.round(aValue)

const scheduleXml = (): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>LC1.1</title>
  <author>uitest LC1.1</author>
  <schedule_description>LC1.1: фикстура замера отклика при играющем движке (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>LC11 GOLOS ODIN</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="${seconds}" basefreq="120" beatfreq="4" volume_left="0.5" volume_right="0.5"/>
      <entry duration="${seconds}" basefreq="140" beatfreq="6" volume_left="0.5" volume_right="0.5"/>
    </entries>
  </voice>
</gnaural>
`
}

// Наследник WebSocket пишет ВЕСЬ объект. Крупные поля (schedule) режутся до имени, иначе один
// audio_schedule_loaded весит сотни килобайт и переезд через CDP становится дороже самого замера;
// сам факт прихода такого сообщения и его остальные поля при этом сохраняются полностью.
const TRACE_INIT = `(() => {
  const native = window.WebSocket
  const store = { messages: [], socketsCreated: 0 }
  window.__lc11 = store
  var seq = 0
  const shrink = (obj) => {
    const out = {}
    for (const k of Object.keys(obj)) {
      const v = obj[k]
      if (v !== null && typeof v === 'object') {
        out[k] = '(объект ' + (Array.isArray(v) ? 'массив[' + v.length + ']' : Object.keys(v).length + ' полей') + ')'
      } else {
        out[k] = v
      }
    }
    return out
  }
  class TracedWebSocket extends native {
    constructor(url, protocols) {
      super(url, protocols)
      store.socketsCreated += 1
      const socketIndex = store.socketsCreated
      this.addEventListener('message', (e) => {
        var m = null
        var bad = false
        try { m = JSON.parse(String(e.data)) } catch (err) { bad = true }
        seq += 1
        store.messages.push({
          seq: seq,
          socket: socketIndex,
          t: performance.now(),
          bytes: String(e.data).length,
          type: (!bad && m && typeof m.type === 'string') ? m.type : '(не json)',
          fields: (!bad && m && typeof m === 'object') ? shrink(m) : { raw: String(e.data).slice(0, 200) },
        })
      })
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Traced {
  readonly seq: number
  readonly socket: number
  readonly t: number
  readonly bytes: number
  readonly type: string
  readonly fields: Record<string, unknown>
}

const messages = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__lc11 && window.__lc11.messages) || []).slice()`)) as Traced[]

const nowInPage = async (aPage: Page): Promise<number> => (await aPage.evaluate(`performance.now()`)) as number

/** Отправка НАСТОЯЩИМ wsService со страницы + отметка времени ИЗНУТРИ страницы. */
const sendAndStamp = async (aPage: Page, aMessage: unknown): Promise<{ sent: boolean; at: number }> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return { sent: false, at: performance.now() }
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    if (!key) return { sent: false, at: performance.now() }
    const at = performance.now()
    const sent = provides[key].send(${JSON.stringify(aMessage)}) === true
    return { sent: sent, at: at }
  })()`)) as { sent: boolean; at: number }

const storeState = async (aPage: Page): Promise<string> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    return store ? String(store.remoteTransportState) : '(нет стора)'
  })()`)) as string

async function waitUntil<T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aTimeoutMs: number, aPollMs = 100): Promise<{ value: T; ok: boolean; ms: number }> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await sleep(aPollMs)
  }
}

interface GapStats {
  readonly count: number
  readonly min: number
  readonly median: number
  readonly max: number
  readonly p90: number
  /** Гистограмма промежутков по корзинам, мс. */
  readonly histogram: readonly { readonly bucket: string; readonly n: number }[]
}

const BUCKETS: readonly { readonly upTo: number; readonly label: string }[] = [
  { upTo: 50, label: "0-50" },
  { upTo: 100, label: "50-100" },
  { upTo: 200, label: "100-200" },
  { upTo: 500, label: "200-500" },
  { upTo: 1000, label: "500-1000" },
  { upTo: 1500, label: "1000-1500" },
  { upTo: 2000, label: "1500-2000" },
  { upTo: 5000, label: "2000-5000" },
  { upTo: Infinity, label: ">5000" },
]

/**
 * Промежутки МЕЖДУ СОСЕДНИМИ входящими на отрезке. Края отрезка НЕ включаются в промежутки:
 * иначе первый и последний интервал измеряли бы момент начала наблюдения, а не поток.
 */
function gapStats(aMessages: readonly Traced[], aFrom: number, aTo: number): GapStats {
  const inWindow = aMessages.filter((aMessage) => aMessage.t >= aFrom && aMessage.t <= aTo)
  const deltas: number[] = []
  for (let i = 1; i < inWindow.length; i += 1) deltas.push(inWindow[i]!.t - inWindow[i - 1]!.t)
  if (deltas.length === 0) {
    return { count: inWindow.length, min: 0, median: 0, max: 0, p90: 0, histogram: [] }
  }
  const sorted = [...deltas].sort((aLeft, aRight) => aLeft - aRight)
  const histogram = BUCKETS.map((aBucket, aIndex) => {
    const from = aIndex === 0 ? 0 : BUCKETS[aIndex - 1]!.upTo
    return { bucket: aBucket.label, n: sorted.filter((aD) => aD > from && aD <= aBucket.upTo).length }
  }).filter((aRow) => aRow.n > 0)
  return {
    count: inWindow.length,
    min: sorted[0]!,
    median: sorted[Math.floor(sorted.length / 2)]!,
    p90: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))]!,
    max: sorted[sorted.length - 1]!,
    histogram,
  }
}

const fieldsOf = (aMessage: Traced): string =>
  Object.entries(aMessage.fields)
    .filter(([aKey]) => aKey !== "type")
    .map(([aKey, aValue]) => `${aKey}=${typeof aValue === "number" ? Math.round(aValue * 1000) / 1000 : String(aValue)}`)
    .join(" ")

interface Reply {
  readonly command: string
  readonly repeat: number
  readonly stateBefore: string
  readonly sent: boolean
  /** Всё входящее в окне после отправки. */
  readonly window: readonly { readonly dt: number; readonly type: string; readonly fields: string }[]
  readonly firstAnyMs: number | null
  readonly firstAnyType: string
  readonly firstNonProgressMs: number | null
  readonly firstNonProgressType: string
  readonly firstStatusMs: number | null
  readonly firstStatusFields: string
  readonly stateAfter: string
}

async function measure(
  aPage: Page,
  aCommand: { readonly type: string } & Record<string, unknown>,
  aRepeat: number,
): Promise<Reply> {
  const stateBefore = await storeState(aPage)
  const stamp = await sendAndStamp(aPage, aCommand)
  await sleep(REPLY_WINDOW_MS)
  const all = await messages(aPage)
  const window = all
    .filter((aMessage) => aMessage.t >= stamp.at && aMessage.t <= stamp.at + REPLY_WINDOW_MS)
    .map((aMessage) => ({ dt: round(aMessage.t - stamp.at), type: aMessage.type, fields: fieldsOf(aMessage) }))
  const firstAny = window[0]
  const firstNonProgress = window.find((aRow) => aRow.type !== "audio_progress")
  const firstStatus = window.find((aRow) => aRow.type === "audio_status")
  const stateAfter = await storeState(aPage)
  return {
    command: aCommand.type,
    repeat: aRepeat,
    stateBefore,
    sent: stamp.sent,
    window,
    firstAnyMs: firstAny === undefined ? null : firstAny.dt,
    firstAnyType: firstAny === undefined ? "(нет)" : firstAny.type,
    firstNonProgressMs: firstNonProgress === undefined ? null : firstNonProgress.dt,
    firstNonProgressType: firstNonProgress === undefined ? "(нет)" : firstNonProgress.type,
    firstStatusMs: firstStatus === undefined ? null : firstStatus.dt,
    firstStatusFields: firstStatus === undefined ? "(нет)" : firstStatus.fields,
    stateAfter,
  }
}

const printReply = (aReply: Reply): void => {
  info(
    `${aReply.command} #${aReply.repeat}: из «${aReply.stateBefore}» → «${aReply.stateAfter}», send()=${aReply.sent}; ` +
      `первое ЛЮБОЕ ${aReply.firstAnyMs === null ? "НЕ ПРИШЛО" : `${aReply.firstAnyMs} мс (${aReply.firstAnyType})`}; ` +
      `первое НЕ progress ${aReply.firstNonProgressMs === null ? "НЕ ПРИШЛО" : `${aReply.firstNonProgressMs} мс (${aReply.firstNonProgressType})`}`,
  )
  for (const row of aReply.window.slice(0, 12)) {
    info(`    +${row.dt} мс ${row.type} ${row.fields}`)
  }
  if (aReply.window.length > 12) info(`    … ещё ${aReply.window.length - 12} входящих в окне`)
}

const playButton = `.gnaural-transport-controls button:has(i:text-is("play_arrow"))`

if (process.env["MW_SANDBOX_DIR"] !== undefined) delete process.env["MW_SANDBOX_DIR"]

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc11-playing-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixture = join(sandbox.filesDir, "lc11.gnaural")
await writeFile(fixture, scheduleXml(), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const context = await browser.newContext({ viewport: { width: 1500, height: 900 } })
await context.addInitScript(TRACE_INIT)
const page = await context.newPage()

const replies: Reply[] = []

try {
  say(`песочница: ${sandbox.sandboxDir}`)
  say(`фикстура: ${fixture} (${SCHEDULE_SEC} с)`)
  say(`канал ЗДОРОВЫЙ: браузер ходит к серверу напрямую, прокси нет`)
  say(`повторов на команду: ${REPEATS}; окно наблюдения после команды: ${REPLY_WINDOW_MS} мс`)
  say("")

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  const idle = await waitUntil(async () => await storeState(page), (aState) => aState === "idle", 60_000)
  if (!idle.ok) throw new Error(`сервер не пришёл в idle: ${idle.value}`)

  const startPlaying = async (aWhy: string): Promise<void> => {
    await page.locator(playButton).first().click({ timeout: 30_000 })
    const playing = await waitUntil(async () => await storeState(page), (aState) => aState === "playing", 90_000)
    if (!playing.ok) throw new Error(`движок не запустился (${aWhy}) — состояние ${playing.value}`)
  }

  // ── A. ПЕРЕПИСЬ ФОНА ПРИ ИГРАЮЩЕМ ДВИЖКЕ ────────────────────────────────────────────────────
  await startPlaying("перепись фона")
  await sleep(2000)
  say(`══ A. ПЕРЕПИСЬ ФОНА, движок играет, окно НЕ шлёт ничего, ${CENSUS_MS} мс ══`)
  const censusFrom = await nowInPage(page)
  await sleep(CENSUS_MS)
  const censusTo = await nowInPage(page)
  const censusAll = await messages(page)
  const census = censusAll.filter((aMessage) => aMessage.t >= censusFrom && aMessage.t <= censusTo)
  const censusGaps = gapStats(censusAll, censusFrom, censusTo)
  const byType = new Map<string, number>()
  for (const message of census) byType.set(message.type, (byType.get(message.type) ?? 0) + 1)
  info(`наблюдение ${round(censusTo - censusFrom)} мс, входящих ${census.length}`)
  for (const [type, n] of [...byType.entries()].sort((aL, aR) => aR[1] - aL[1])) {
    const sample = census.find((aMessage) => aMessage.type === type)
    info(`тип ${type}: ${n} шт; пример полей: ${sample === undefined ? "-" : fieldsOf(sample)}`)
  }
  info(`промежутки между СОСЕДНИМИ входящими: мин ${round(censusGaps.min)} / медиана ${round(censusGaps.median)} / p90 ${round(censusGaps.p90)} / МАКС ${round(censusGaps.max)} мс`)
  info(`гистограмма: ${censusGaps.histogram.map((aRow) => `${aRow.bucket}: ${aRow.n}`).join(" | ")}`)
  const statusInCensus = census.filter((aMessage) => aMessage.type === "audio_status")
  info(`audio_status БЕЗ наших команд за перепись: ${statusInCensus.length} шт${statusInCensus.length > 0 ? ` (${statusInCensus.map((aM) => fieldsOf(aM)).join(" ; ")})` : ""}`)
  say("")

  // ── B1. audio_seek — из playing, состояние не меняется ───────────────────────────────────────
  say(`══ B1. audio_seek × ${REPEATS}, каждый из состояния playing ══`)
  for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
    const positionSec = 10 + repeat * 7
    const reply = await measure(page, { type: "audio_seek", positionSec }, repeat)
    info(`(запрошенная позиция ${positionSec} с)`)
    printReply(reply)
    replies.push(reply)
    await sleep(SETTLE_MS)
  }
  say("")

  // ── B2. audio_pause / audio_resume — попарно, каждая из своего состояния ─────────────────────
  say(`══ B2. audio_pause (из playing) и audio_resume (из paused) × ${REPEATS} ══`)
  for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
    const pauseReply = await measure(page, { type: "audio_pause" }, repeat)
    printReply(pauseReply)
    replies.push(pauseReply)

    if (repeat === 1) {
      // ── C. ФОН В ПАУЗЕ: идёт ли поток, когда движок стоит ──────────────────────────────────
      const pausedFrom = await nowInPage(page)
      await sleep(PAUSED_CENSUS_MS)
      const pausedTo = await nowInPage(page)
      const pausedAll = await messages(page)
      const paused = pausedAll.filter((aMessage) => aMessage.t >= pausedFrom && aMessage.t <= pausedTo)
      const pausedTypes = new Map<string, number>()
      for (const message of paused) pausedTypes.set(message.type, (pausedTypes.get(message.type) ?? 0) + 1)
      say(`══ C. ФОН В ПАУЗЕ, ${round(pausedTo - pausedFrom)} мс: входящих ${paused.length} ══`)
      info(pausedTypes.size === 0 ? "  типов нет — в паузе сервер молчит" : [...pausedTypes.entries()].map(([aT, aN]) => `${aT}: ${aN}`).join(" | "))
    }

    await sleep(SETTLE_MS)
    const resumeReply = await measure(page, { type: "audio_resume" }, repeat)
    printReply(resumeReply)
    replies.push(resumeReply)
    await sleep(SETTLE_MS)
  }
  say("")

  // ── B3. audio_stop — из playing, с перезапуском между повторами ──────────────────────────────
  say(`══ B3. audio_stop × ${REPEATS}, каждый из состояния playing (между повторами — перезапуск) ══`)
  for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
    const playingNow = await waitUntil(async () => await storeState(page), (aState) => aState === "playing", 5000)
    if (!playingNow.ok) await startPlaying(`перед audio_stop #${repeat}`)
    await sleep(SETTLE_MS)
    const reply = await measure(page, { type: "audio_stop" }, repeat)
    printReply(reply)
    replies.push(reply)
    if (repeat < REPEATS) {
      await waitUntil(async () => await storeState(page), (aState) => aState === "idle", 20_000)
      await startPlaying(`перезапуск после audio_stop #${repeat}`)
    }
  }
  say("")

  const socketsCreated = (await page.evaluate(`(window.__lc11 && window.__lc11.socketsCreated) || 0`)) as number

  // ── СВОДКА ───────────────────────────────────────────────────────────────────────────────────
  say("══ СВОДКА LC1.1 ══")
  say(`A. фон при игре: входящих ${census.length} за ${round(censusTo - censusFrom)} мс; типы ${[...byType.keys()].join(", ")}`)
  say(`A. промежутки: мин ${round(censusGaps.min)} / медиана ${round(censusGaps.median)} / p90 ${round(censusGaps.p90)} / МАКС ${round(censusGaps.max)} мс`)
  say(`A. гистограмма: ${censusGaps.histogram.map((aRow) => `${aRow.bucket}: ${aRow.n}`).join(" | ")}`)
  say(`A. audio_status без наших команд: ${statusInCensus.length}`)
  for (const command of ["audio_seek", "audio_pause", "audio_resume", "audio_stop"]) {
    const rows = replies.filter((aReply) => aReply.command === command)
    say(`B. ${command}: состояния ${rows.map((aR) => `${aR.stateBefore}→${aR.stateAfter}`).join(" / ")}`)
    say(`B. ${command}: первое ЛЮБОЕ входящее ${rows.map((aR) => (aR.firstAnyMs === null ? "нет" : `${aR.firstAnyMs}(${aR.firstAnyType})`)).join(" / ")} мс`)
    say(`B. ${command}: первое НЕ audio_progress ${rows.map((aR) => (aR.firstNonProgressMs === null ? "нет" : `${aR.firstNonProgressMs}(${aR.firstNonProgressType})`)).join(" / ")} мс`)
    say(`B. ${command}: первый audio_status ${rows.map((aR) => (aR.firstStatusMs === null ? "нет" : String(aR.firstStatusMs))).join(" / ")} мс`)
  }
  say(`E. вебсокетов создано за прогон: ${socketsCreated} (на здоровом канале обязан быть 1 — ложное срабатывание часов дало бы больше)`)
} finally {
  await context.close().catch(() => undefined)
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  say(`песочница осталась на диске: ${sandbox.sandboxDir}`)
}

process.exit(0)
