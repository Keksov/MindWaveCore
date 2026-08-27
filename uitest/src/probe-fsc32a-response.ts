// ПРОБА FSC3.2a — ОТКЛИК ЗДОРОВОГО КАНАЛА. НИЧЕГО НЕ ЧИНИТ, продуктовый код не трогает.
//
// ЗАЧЕМ. Шаг FSC3.2a заводит признак живости канала: «отправленная команда ждёт подтверждения
// назначенный срок, по истечении канал объявляется мёртвым». Решение FSC-D9 п.2 требует, чтобы у
// срока было ИЗМЕРЕННОЕ происхождение: нижняя граница — отклик на здоровом канале, верхняя —
// худший измеренный случай занятости сервера. Подогнанное число владелец отвергает — это его
// давнее правило. Здесь меряется нижняя граница, и меряется ДО того, как выбрана конструкция:
// от ответа зависит, на чём вообще может стоять признак живости.
//
// ЧТО ИМЕННО МЕРЯЕТСЯ (и почему именно это):
//   A. ТИШИНА В ПРОСТОЕ. Сколько сервер молчит, когда ничего не происходит. Если он умеет молчать
//      дольше срока, то правило «нет входящих — значит мёртв» ложно срабатывает на ровном месте,
//      и такую конструкцию брать нельзя.
//   B. ОТВЕТ НА КОМАНДУ В ПРОСТОЕ. Какая команда вообще что-то отвечает. По коду сервера
//      (ui-ws-handler.ts:235-307) ни одна аудио-команда прямого ответа не шлёт: ответ приходит
//      только как следствие смены состояния сессии. Проверяем это фактом, а не чтением.
//   C. ПЕРИОД `audio_progress` ВО ВРЕМЯ ИГРЫ. Это единственный СОБСТВЕННЫЙ поток сервера, который
//      идёт сам по себе. Его период — свойство продукта (движок шлёт progress шагами ~0.1..1 с,
//      комментарий gnaural-session.ts:590), а не выбранное нами число.
//   D. ПОДТВЕРЖДЕНИЕ СТОПА. Сколько проходит от `audio_stop`, посланного во время игры, до первого
//      входящего сообщения и до статуса, в котором транспорт уже не `playing`. Это и есть прямой
//      кандидат в «нижнюю границу срока».
//
// КАК МЕРЯЕТСЯ. Времена берутся ИЗНУТРИ страницы (`performance.now()`), а не секундомером снаружи
// — приём агента A. Сообщения считает прозрачный наследник глобального WebSocket: он ничего не
// меняет, только штампует входящее. Команды шлются НАСТОЯЩИМ `wsService` со страницы (его кладёт в
// app.provide плагин Gnaural), своей копии в пробе нет. Канал ЗДОРОВЫЙ: никакого прокси, браузер
// ходит к серверу песочницы напрямую.
//
// Запуск: node src/probe-fsc32a-response.ts [--repeats=3] [--headed]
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
const SERVER_PORT = Number(argOf("server-port", "3393"))
const REPEATS = Number(argOf("repeats", "3"))
/** Сколько наблюдать тишину в простое. */
const IDLE_OBSERVE_MS = Number(argOf("idle-observe", "20000"))
/** Сколько наблюдать поток progress во время игры. */
const PLAY_OBSERVE_MS = Number(argOf("play-observe", "15000"))
/** Сколько ждать ответа на команду, прежде чем записать «ответа нет». */
const REPLY_WAIT_MS = 5000
const SCHEDULE_SEC = 600

const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

const scheduleXml = (): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>FSC3.2a</title>
  <author>uitest FSC3.2a</author>
  <schedule_description>FSC3.2a: фикстура пробы отклика (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>FSC32A GOLOS ODIN</description>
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

const TRACE_INIT = `(() => {
  const native = window.WebSocket
  const store = { messages: [], socketsCreated: 0 }
  window.__fsc32a = store
  class TracedWebSocket extends native {
    constructor(url, protocols) {
      super(url, protocols)
      store.socketsCreated += 1
      this.addEventListener('message', (e) => {
        var m = null
        try { m = JSON.parse(String(e.data)) } catch (err) { m = null }
        store.messages.push({
          t: performance.now(),
          type: m && typeof m.type === 'string' ? m.type : '(не json)',
          transportState: m && typeof m.transportState === 'string' ? m.transportState : null,
        })
      })
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Traced {
  readonly t: number
  readonly type: string
  readonly transportState: string | null
}

const messages = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__fsc32a && window.__fsc32a.messages) || []).slice()`)) as Traced[]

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

/** Наибольший промежуток между соседними входящими сообщениями на отрезке [from, to]. */
function gaps(aMessages: readonly Traced[], aFrom: number, aTo: number): { count: number; maxGap: number; minGap: number; medianGap: number } {
  const inWindow = aMessages.filter((aMessage) => aMessage.t >= aFrom && aMessage.t <= aTo)
  if (inWindow.length === 0) return { count: 0, maxGap: aTo - aFrom, minGap: aTo - aFrom, medianGap: aTo - aFrom }
  const marks = [aFrom, ...inWindow.map((aMessage) => aMessage.t), aTo]
  const deltas: number[] = []
  for (let i = 1; i < marks.length; i += 1) deltas.push(marks[i]! - marks[i - 1]!)
  const sorted = [...deltas].sort((aLeft, aRight) => aLeft - aRight)
  return {
    count: inWindow.length,
    maxGap: sorted[sorted.length - 1] ?? 0,
    minGap: sorted[0] ?? 0,
    medianGap: sorted[Math.floor(sorted.length / 2)] ?? 0,
  }
}

/** Время от отметки отправки до ПЕРВОГО входящего сообщения после неё. */
function replyAfter(aMessages: readonly Traced[], aSentAt: number): { ms: number | null; type: string } {
  const next = aMessages.find((aMessage) => aMessage.t >= aSentAt)
  return next === undefined ? { ms: null, type: "(ответа нет)" } : { ms: next.t - aSentAt, type: next.type }
}

if (process.env["MW_SANDBOX_DIR"] !== undefined) delete process.env["MW_SANDBOX_DIR"]

const sandboxDir = join(tmpdir(), "mindwave-uitest", `fsc32a-response-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixture = join(sandbox.filesDir, "fsc32a.gnaural")
await writeFile(fixture, scheduleXml(), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })

interface RunResult {
  readonly idleCount: number
  readonly idleMaxGap: number
  readonly idleReplies: { command: string; ms: number | null; type: string }[]
  readonly playCount: number
  readonly playMinGap: number
  readonly playMedianGap: number
  readonly playMaxGap: number
  readonly stopFirstInboundMs: number | null
  readonly stopFirstInboundType: string
  readonly stopLeftPlayingMs: number | null
  /**
   * Сколько вебсокетов страница создала за повтор. На здоровом канале обязан быть РОВНО ОДИН:
   * второй означал бы, что признак живости (FSC3.2a) сработал ложно и порвал живую связь — это
   * было бы хуже исходного дефекта. Прямая проверка требования 4 приёмки шага.
   */
  readonly socketsCreated: number
}
const results: RunResult[] = []

try {
  say(`песочница: ${sandbox.sandboxDir}`)
  say(`фикстура: ${fixture} (${SCHEDULE_SEC} с)`)
  say(`канал ЗДОРОВЫЙ: браузер ходит к серверу напрямую, прокси нет`)
  say("")

  for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
    say(`════ повтор ${repeat} ════`)
    const context = await browser.newContext({ viewport: { width: 1500, height: 900 } })
    await context.addInitScript(TRACE_INIT)
    const page = await context.newPage()
    try {
      await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
      await preloadFixture(page, fixture)
      await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
      await waitUntil(async () => await storeState(page), (aState) => aState === "idle", 60_000)

      // ── A. ТИШИНА В ПРОСТОЕ ────────────────────────────────────────────────────────────────
      const idleFrom = (await page.evaluate(`performance.now()`)) as number
      await sleep(IDLE_OBSERVE_MS)
      const idleTo = (await page.evaluate(`performance.now()`)) as number
      const idleMessages = await messages(page)
      const idleGaps = gaps(idleMessages, idleFrom, idleTo)
      info(`A. ПРОСТОЙ, ${Math.round(idleTo - idleFrom)} мс наблюдения: входящих ${idleGaps.count}, наибольшая тишина ${Math.round(idleGaps.maxGap)} мс`)
      const idleTypes = [...new Set(idleMessages.filter((aM) => aM.t >= idleFrom).map((aM) => aM.type))]
      info(`   типы входящих в простое: ${idleTypes.length === 0 ? "(ничего)" : idleTypes.join(", ")}`)

      // ── B. ОТВЕТ НА КОМАНДУ В ПРОСТОЕ ──────────────────────────────────────────────────────
      const idleReplies: { command: string; ms: number | null; type: string }[] = []
      for (const command of [
        { type: "audio_stop" },
        { type: "audio_pause" },
        { type: "audio_resume" },
        { type: "audio_seek", positionSec: 1 },
        { type: "audio_subscribe_schedule", filePath: fixture },
      ]) {
        const stamp = await sendAndStamp(page, command)
        await sleep(REPLY_WAIT_MS)
        const reply = replyAfter(await messages(page), stamp.at)
        idleReplies.push({ command: command.type, ms: reply.ms === null ? null : Math.round(reply.ms), type: reply.type })
        info(`B. в простое «${command.type}»: send()=${stamp.sent}, ответ ${reply.ms === null ? `НЕ ПРИШЁЛ за ${REPLY_WAIT_MS} мс` : `через ${Math.round(reply.ms)} мс (${reply.type})`}`)
      }

      // ── C. ПЕРИОД progress ВО ВРЕМЯ ИГРЫ ───────────────────────────────────────────────────
      await page.locator(`.gnaural-transport-controls button:has(i:text-is("play_arrow"))`).first().click({ timeout: 30_000 })
      const playing = await waitUntil(async () => await storeState(page), (aState) => aState === "playing", 90_000)
      if (!playing.ok) throw new Error("движок не запустился — повтор не говорит ничего")
      await sleep(1500)
      const playFrom = (await page.evaluate(`performance.now()`)) as number
      await sleep(PLAY_OBSERVE_MS)
      const playTo = (await page.evaluate(`performance.now()`)) as number
      const playMessages = await messages(page)
      const playGaps = gaps(playMessages, playFrom, playTo)
      const progressOnly = playMessages.filter((aM) => aM.t >= playFrom && aM.t <= playTo && aM.type === "audio_progress")
      info(`C. ИГРА, ${Math.round(playTo - playFrom)} мс: входящих ${playGaps.count} (из них audio_progress ${progressOnly.length})`)
      info(`   промежутки между входящими: мин ${Math.round(playGaps.minGap)} / медиана ${Math.round(playGaps.medianGap)} / МАКС ${Math.round(playGaps.maxGap)} мс`)

      // ── D. ПОДТВЕРЖДЕНИЕ СТОПА ─────────────────────────────────────────────────────────────
      const stopStamp = await sendAndStamp(page, { type: "audio_stop" })
      await waitUntil(async () => await storeState(page), (aState) => aState === "idle", 30_000, 25)
      await sleep(500)
      const afterStop = await messages(page)
      const firstInbound = replyAfter(afterStop, stopStamp.at)
      const leftPlaying = afterStop.find((aM) => aM.t >= stopStamp.at && aM.type === "audio_status" && aM.transportState !== "playing")
      info(`D. СТОП во время игры: send()=${stopStamp.sent}; первое входящее через ${firstInbound.ms === null ? "НЕ ПРИШЛО" : `${Math.round(firstInbound.ms)} мс (${firstInbound.type})`}`)
      info(`   первый статус НЕ playing через ${leftPlaying === undefined ? "НЕ ПРИШЁЛ" : `${Math.round(leftPlaying.t - stopStamp.at)} мс (${leftPlaying.transportState})`}`)

      const socketsCreated = (await page.evaluate(`(window.__fsc32a && window.__fsc32a.socketsCreated) || 0`)) as number
      info(`E. вебсокетов создано за повтор: ${socketsCreated} (на здоровом канале обязан быть 1 — ложное срабатывание признака живости дало бы больше)`)

      results.push({
        socketsCreated,
        idleCount: idleGaps.count,
        idleMaxGap: Math.round(idleGaps.maxGap),
        idleReplies,
        playCount: playGaps.count,
        playMinGap: Math.round(playGaps.minGap),
        playMedianGap: Math.round(playGaps.medianGap),
        playMaxGap: Math.round(playGaps.maxGap),
        stopFirstInboundMs: firstInbound.ms === null ? null : Math.round(firstInbound.ms),
        stopFirstInboundType: firstInbound.type,
        stopLeftPlayingMs: leftPlaying === undefined ? null : Math.round(leftPlaying.t - stopStamp.at),
      })
      say("")
    } finally {
      await context.close().catch(() => undefined)
    }
  }

  say("══ СВОДКА ══")
  say(`A. наибольшая ТИШИНА в простое: ${results.map((aR) => aR.idleMaxGap).join(" / ")} мс (входящих ${results.map((aR) => aR.idleCount).join(" / ")})`)
  say(`E. вебсокетов создано за повтор: ${results.map((aR) => aR.socketsCreated).join(" / ")} (здоровый канал: обязан быть 1)`)
  for (const command of ["audio_stop", "audio_pause", "audio_resume", "audio_seek", "audio_subscribe_schedule"]) {
    const cells = results.map((aR) => {
      const found = aR.idleReplies.find((aReply) => aReply.command === command)
      return found === undefined ? "?" : found.ms === null ? "нет" : `${found.ms}(${found.type})`
    })
    say(`B. ответ в простое на ${command}: ${cells.join(" / ")}`)
  }
  say(`C. промежутки во время игры, МАКС: ${results.map((aR) => aR.playMaxGap).join(" / ")} мс (медиана ${results.map((aR) => aR.playMedianGap).join(" / ")} мс)`)
  say(`D. стоп → первое входящее: ${results.map((aR) => aR.stopFirstInboundMs ?? "нет").join(" / ")} мс`)
  say(`D. стоп → первый статус не-playing: ${results.map((aR) => aR.stopLeftPlayingMs ?? "нет").join(" / ")} мс`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

process.exit(0)
