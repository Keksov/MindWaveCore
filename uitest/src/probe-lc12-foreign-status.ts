// ПРОБА LC1.2 (план liveness-clock) — ОТРИЦАТЕЛЬНЫЙ КОНТРОЛЬ: ЧУЖИЕ ПОВОДЫ ДЛЯ СТАТУСА.
// НИЧЕГО НЕ ЧИНИТ, продуктовый код не трогает.
//
// ЗАЧЕМ. Замер LC1.1 показал: при играющем движке `audio_status` фоном не приходит вовсе, а на
// каждую нашу команду приходит за 1-110 мс. Отсюда напрашивается правило гашения «часы гасит
// audio_status». Решение LC-D3 отвергло эту привязку ЗАРАНЕЕ — потому что `audio_status` порождают
// ШЕСТЬ чужих маршрутов запуска, и такая привязка даст ложную зелень часов от ЧУЖОГО статуса. Здесь
// это доказывается прогоном, а не рассуждением.
//
// УСТРОЙСТВО. Два окна на одном сервере песочницы:
//   · окно A — НАШЕ. Оно НЕ ШЛЁТ НИЧЕГО из списка отвечаемых команд. Чтобы это было доказано, а не
//     обещано, проба пишет ИСХОДЯЩИЕ окна A тоже: наследник WebSocket штампует и `send`.
//   · окно B — ЧУЖОЕ. Оно и запускает воспроизведение разными маршрутами.
//
// МАРШРУТЫ (из шести известных):
//   R1 `audio_start` — настоящим жестом (кнопка воспроизведения) в чужом окне;
//   R2 `audio_alpha_relaxation_start` — альфа-расслабление;
//   R3 `bodymonitor_request_alpha_relaxation_start` — тот же запуск, но по запросу из BodyMonitor;
//   R4 РЕПЛЕЙ (`replay_start`) — шестой маршрут: сервер выливает содержимое архивной сессии во
//      временный `mindwave-gnaural-replay-<uuid>.gnaural` в %TEMP% и запускает его. Архив в свежей
//      песочнице пуст, поэтому сессия сеется заранее (`lc12-seed-replay-session.ts`, под bun).
//   R5 КОНТРОЛЬ — НАША собственная команда из окна A, в том же прогоне, чтобы сравнение «чужой
//      статус против нашего» было побайтовым, а не между разными прогонами.
//
// Запуск: node src/probe-lc12-foreign-status.ts [--observe=8000] [--headed]
// (нужна прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { spawnSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3395"))
/** Сколько наблюдать окно A после чужого запуска. */
const OBSERVE_MS = Number(argOf("observe", "8000"))
const SETTLE_MS = 2500
const SCHEDULE_SEC = 600

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const serverDir = resolve(uitestDir, "..", "server")

const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))
const round = (aValue: number): number => Math.round(aValue)

const scheduleXml = (aTag: string): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>LC1.2 ${aTag}</title>
  <author>uitest LC1.2</author>
  <schedule_description>LC1.2: фикстура ${aTag} (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>LC12 ${aTag}</description>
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

/** Пишет и ВХОДЯЩИЕ, и ИСХОДЯЩИЕ: «окно ничего не посылало» обязано быть доказано, а не обещано. */
const TRACE_INIT = `(() => {
  const native = window.WebSocket
  const store = { messages: [], sent: [], socketsCreated: 0 }
  window.__lc12 = store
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
      this.addEventListener('message', (e) => {
        var m = null
        var bad = false
        try { m = JSON.parse(String(e.data)) } catch (err) { bad = true }
        seq += 1
        store.messages.push({
          seq: seq,
          t: performance.now(),
          type: (!bad && m && typeof m.type === 'string') ? m.type : '(не json)',
          fields: (!bad && m && typeof m === 'object') ? shrink(m) : { raw: String(e.data).slice(0, 200) },
        })
      })
    }
    send(data) {
      var m = null
      try { m = JSON.parse(String(data)) } catch (err) { m = null }
      store.sent.push({
        t: performance.now(),
        type: (m && typeof m.type === 'string') ? m.type : '(не json)',
      })
      return super.send(data)
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Traced {
  readonly seq: number
  readonly t: number
  readonly type: string
  readonly fields: Record<string, unknown>
}
interface Sent {
  readonly t: number
  readonly type: string
}

const messages = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__lc12 && window.__lc12.messages) || []).slice()`)) as Traced[]
const sentMessages = async (aPage: Page): Promise<Sent[]> =>
  (await aPage.evaluate(`((window.__lc12 && window.__lc12.sent) || []).slice()`)) as Sent[]
const nowInPage = async (aPage: Page): Promise<number> => (await aPage.evaluate(`performance.now()`)) as number

const rawSend = async (aPage: Page, aMessage: unknown): Promise<boolean> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return false
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    if (!key) return false
    return provides[key].send(${JSON.stringify(aMessage)}) === true
  })()`)) as boolean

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

const fieldsOf = (aMessage: Traced): string =>
  Object.entries(aMessage.fields)
    .filter(([aKey]) => aKey !== "type")
    .map(([aKey, aValue]) => `${aKey}=${typeof aValue === "number" ? Math.round(aValue * 1000) / 1000 : String(aValue)}`)
    .join(" ")

interface RouteResult {
  readonly route: string
  readonly ok: boolean
  readonly note: string
  readonly inbound: readonly { readonly dt: number; readonly type: string; readonly fields: string }[]
  readonly outbound: readonly { readonly dt: number; readonly type: string }[]
  readonly firstStatusMs: number | null
  readonly firstStatusFields: string
}

const results: RouteResult[] = []

/** Наблюдение окна A вокруг действия, которое делает КТО-ТО ДРУГОЙ. */
async function observeInA(
  aPageA: Page,
  aRoute: string,
  aTrigger: () => Promise<{ ok: boolean; note: string }>,
): Promise<RouteResult> {
  const from = await nowInPage(aPageA)
  const trigger = await aTrigger()
  await sleep(OBSERVE_MS)
  const to = await nowInPage(aPageA)
  const inbound = (await messages(aPageA))
    .filter((aMessage) => aMessage.t >= from && aMessage.t <= to)
    .map((aMessage) => ({ dt: round(aMessage.t - from), type: aMessage.type, fields: fieldsOf(aMessage) }))
  const outbound = (await sentMessages(aPageA))
    .filter((aMessage) => aMessage.t >= from && aMessage.t <= to)
    .map((aMessage) => ({ dt: round(aMessage.t - from), type: aMessage.type }))
  const firstStatus = inbound.find((aRow) => aRow.type === "audio_status")
  const result: RouteResult = {
    route: aRoute,
    ok: trigger.ok,
    note: trigger.note,
    inbound,
    outbound,
    firstStatusMs: firstStatus === undefined ? null : firstStatus.dt,
    firstStatusFields: firstStatus === undefined ? "(нет)" : firstStatus.fields,
  }
  results.push(result)
  say(`── ${aRoute}: ${trigger.ok ? "запуск состоялся" : "НЕ СОСТОЯЛСЯ"} — ${trigger.note}`)
  info(`окно A ОТПРАВИЛО за окно наблюдения: ${outbound.length === 0 ? "НИЧЕГО" : outbound.map((aRow) => `+${aRow.dt}:${aRow.type}`).join(", ")}`)
  info(`окно A ПОЛУЧИЛО ${inbound.length} сообщений:`)
  for (const row of inbound.slice(0, 14)) info(`    +${row.dt} мс ${row.type} ${row.fields}`)
  if (inbound.length > 14) info(`    … ещё ${inbound.length - 14}`)
  return result
}

if (process.env["MW_SANDBOX_DIR"] !== undefined) delete process.env["MW_SANDBOX_DIR"]

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc12-foreign-${Date.now()}-${process.pid}`)
const filesDir = join(sandboxDir, "files")
const runtimeDir = join(sandboxDir, "runtime")
await mkdir(filesDir, { recursive: true })
await mkdir(runtimeDir, { recursive: true })
const fixtureA = join(filesDir, "lc12-a.gnaural")
const fixtureB = join(filesDir, "lc12-b.gnaural")
await writeFile(fixtureA, scheduleXml("A"), "utf8")
await writeFile(fixtureB, scheduleXml("B"), "utf8")

// ── ЗАСЕВ АРХИВНОЙ СЕССИИ ДЛЯ РЕПЛЕЯ (под bun: bun:sqlite) ───────────────────────────────────────
let replaySessionId: number | null = null
let replaySeedNote = ""
{
  const seeded = spawnSync(
    join(serverDir, "bun.exe"),
    ["run", join(uitestDir, "src", "lc12-seed-replay-session.ts"), runtimeDir, fixtureB],
    { encoding: "utf8" },
  )
  const line = (seeded.stdout ?? "").split(/\r?\n/).find((aLine) => aLine.startsWith("SESSION_ID="))
  if (seeded.status === 0 && line !== undefined) {
    replaySessionId = Number(line.slice("SESSION_ID=".length))
    replaySeedNote = (seeded.stderr ?? "").trim()
  } else {
    replaySeedNote = `засев не удался: status=${seeded.status} stderr=${(seeded.stderr ?? "").trim()}`
  }
}

const tempBefore = new Set(readdirSync(tmpdir()).filter((aName) => aName.startsWith("mindwave-gnaural-replay-")))

const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const browser: Browser = await chromium.launch({ headless: !headed })
const contextA = await browser.newContext({ viewport: { width: 1300, height: 850 } })
const contextB = await browser.newContext({ viewport: { width: 1300, height: 850 } })
await contextA.addInitScript(TRACE_INIT)
await contextB.addInitScript(TRACE_INIT)
const pageA = await contextA.newPage()
const pageB = await contextB.newPage()

try {
  say(`песочница: ${sandbox.sandboxDir}`)
  say(`фикстура A (наше окно): ${fixtureA}`)
  say(`фикстура B (чужое окно): ${fixtureB}`)
  say(`засев реплея: ${replaySessionId === null ? "НЕ УДАЛСЯ" : `сессия ${replaySessionId}`} — ${replaySeedNote}`)
  say(`окно наблюдения после чужого запуска: ${OBSERVE_MS} мс`)
  say("")

  for (const [page, fixture, name] of [[pageA, fixtureA, "A"], [pageB, fixtureB, "B"]] as const) {
    await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
    await preloadFixture(page, fixture)
    await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
    const idle = await waitUntil(async () => await storeState(page), (aState) => aState === "idle", 60_000)
    say(`окно ${name} готово, состояние ${idle.value}`)
  }
  // Даём осесть всему, что окна шлют при открытии (подписки на расписание, запросы спектрограммы).
  await sleep(SETTLE_MS)
  say("")

  const stopFromB = async (aMessage: unknown): Promise<void> => {
    await rawSend(pageB, aMessage)
    await waitUntil(async () => await storeState(pageB), (aState) => aState === "idle", 20_000)
    await sleep(SETTLE_MS)
  }

  // ── R1. audio_start настоящим жестом в ЧУЖОМ окне ───────────────────────────────────────────
  await observeInA(pageA, "R1 audio_start из чужого окна (кнопка воспроизведения)", async () => {
    await pageB.locator(`.gnaural-transport-controls button:has(i:text-is("play_arrow"))`).first().click({ timeout: 30_000 })
    const playing = await waitUntil(async () => await storeState(pageB), (aState) => aState === "playing", 60_000)
    return { ok: playing.ok, note: `окно B: ${playing.value} за ${playing.ms} мс` }
  })
  await stopFromB({ type: "audio_stop" })

  // ── R2. Альфа-расслабление ───────────────────────────────────────────────────────────────────
  await observeInA(pageA, "R2 audio_alpha_relaxation_start из чужого окна", async () => {
    const sent = await rawSend(pageB, { type: "audio_alpha_relaxation_start", durationMin: 1 })
    const playing = await waitUntil(async () => await storeState(pageB), (aState) => aState === "playing", 60_000)
    return { ok: sent && playing.ok, note: `send()=${sent}, окно B: ${playing.value} за ${playing.ms} мс` }
  })
  await stopFromB({ type: "audio_alpha_relaxation_stop" })

  // ── R3. Тот же запуск, но по запросу BodyMonitor ──────────────────────────────────────────────
  await observeInA(pageA, "R3 bodymonitor_request_alpha_relaxation_start из чужого окна", async () => {
    const sent = await rawSend(pageB, { type: "bodymonitor_request_alpha_relaxation_start", durationMin: 1 })
    const playing = await waitUntil(async () => await storeState(pageB), (aState) => aState === "playing", 60_000)
    return { ok: sent && playing.ok, note: `send()=${sent}, окно B: ${playing.value} за ${playing.ms} мс` }
  })
  await stopFromB({ type: "bodymonitor_request_alpha_relaxation_stop" })

  // ── R4. РЕПЛЕЙ — шестой маршрут ──────────────────────────────────────────────────────────────
  if (replaySessionId === null) {
    say(`── R4 РЕПЛЕЙ: НЕ ПРОГНАН — засев архивной сессии не удался (${replaySeedNote})`)
    results.push({ route: "R4 replay_start", ok: false, note: `засев не удался: ${replaySeedNote}`, inbound: [], outbound: [], firstStatusMs: null, firstStatusFields: "(нет)" })
  } else {
    await observeInA(pageA, `R4 replay_start (сессия ${replaySessionId}) из чужого окна`, async () => {
      const sent = await rawSend(pageB, { type: "replay_start", sessionId: replaySessionId })
      // Срок короткий НАРОЧНО: если аудио реплея не поднялось, ждать минуту бессмысленно, а первый
      // прогон именно так и потерял 60 с (события сессии лежали в одной миллисекунде, реплей
      // закончился за 11 мс).
      const playing = await waitUntil(async () => await storeState(pageB), (aState) => aState === "playing", 20_000)
      return { ok: sent && playing.ok, note: `send()=${sent}, окно B: ${playing.value} за ${playing.ms} мс` }
    })
    await rawSend(pageB, { type: "replay_stop" })
    await sleep(SETTLE_MS)
    await stopFromB({ type: "audio_stop" })
  }

  // ── R5. КОНТРОЛЬ: НАША собственная команда из окна A, в том же прогоне ────────────────────────
  await pageA.locator(`.gnaural-transport-controls button:has(i:text-is("play_arrow"))`).first().click({ timeout: 30_000 })
  const playingA = await waitUntil(async () => await storeState(pageA), (aState) => aState === "playing", 60_000)
  say(`── подготовка R5: окно A запустило СВОЁ воспроизведение, состояние ${playingA.value}`)
  await sleep(SETTLE_MS)
  await observeInA(pageA, "R5 КОНТРОЛЬ — audio_pause из НАШЕГО окна A", async () => {
    const sent = await rawSend(pageA, { type: "audio_pause" })
    return { ok: sent, note: `send()=${sent}` }
  })
  await rawSend(pageA, { type: "audio_stop" })
  await sleep(SETTLE_MS)

  const socketsA = (await pageA.evaluate(`(window.__lc12 && window.__lc12.socketsCreated) || 0`)) as number

  // ── СВОДКА ───────────────────────────────────────────────────────────────────────────────────
  say("")
  say("══ СВОДКА LC1.2 ══")
  for (const result of results) {
    const types = [...new Set(result.inbound.map((aRow) => aRow.type))]
    say(`${result.route}: ${result.ok ? "OK" : "НЕ СОСТОЯЛСЯ"}; окно A отправило ${result.outbound.length === 0 ? "НИЧЕГО" : result.outbound.map((aRow) => aRow.type).join("+")}; получило типы [${types.join(", ")}]`)
    say(`   первый audio_status: ${result.firstStatusMs === null ? "НЕ ПРИШЁЛ" : `+${result.firstStatusMs} мс`} | поля: ${result.firstStatusFields}`)
  }
  say(`вебсокетов в окне A за прогон: ${socketsA}`)

  const tempAfter = readdirSync(tmpdir()).filter((aName) => aName.startsWith("mindwave-gnaural-replay-"))
  const leftovers = tempAfter.filter((aName) => !tempBefore.has(aName))
  say(`временных файлов реплея в %TEMP% ПОСЛЕ прогона (новых): ${leftovers.length === 0 ? "нет" : leftovers.join(", ")}`)
} finally {
  await contextA.close().catch(() => undefined)
  await contextB.close().catch(() => undefined)
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  say(`песочница осталась на диске: ${sandbox.sandboxDir}`)
}

process.exit(0)
