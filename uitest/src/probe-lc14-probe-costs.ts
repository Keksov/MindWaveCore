// LC1.4 (план liveness-clock) — ПЕРЕПИСЬ ЗОНДОВ С ЦЕНОЙ КАЖДОГО. Материал к PAUSE владельца.
//
// ЗАЧЕМ. Находка F-0050: когда пользователь выбирает файл при ПОДТВЕРЖДЁННОМ простое, клиент не
// шлёт серверу ничего — по его сведениям останавливать нечего. Часы живости при этом не заводятся
// вовсе, и окно слепо навсегда. Вопрос владельцу: ЧЕМ их заводить. Эта проба ничего не выбирает —
// она меряет формы и их цену.
//
// ДВЕ МЕРКИ НА КАЖДОГО КАНДИДАТА:
//   (1) отвечает ли сервер и за сколько — в ПРОСТОЕ и при ИГРАЮЩЕМ движке;
//   (2) что зонд сделает с ЧУЖОЙ РАБОТАЮЩЕЙ сессией, если наши сведения о простое протухли.
// Вторая мерка — не перестраховка, а условие задачи: предпосылка F-0050 в том, что сведения о
// простое НЕВЕРНЫ, значит зонд по определению уходит в состояние, о котором мы ошибаемся.
//
// ТРИ ОКНА, все по здоровому каналу (разрыв здесь не нужен):
//   W1 «наше»          #/audio    — из него уходят зонды;
//   W2 «чужое/свидетель» #/audio  — ВЛАДЕЕТ воспроизведением; по нему видно, что зонд сделал;
//   W3 «без спектрограммы» #/settings — никогда не открывало спектрограмму: на нём меряется цена
//                                  создания пер-сокетной сессии с нуля, и оно же — МОЛЧАЩЕЕ окно
//                                  (на #/audio окно молчащим не бывает: оно само шлёт spectrogram:*).
//
// Раннер — NODE, не bun. Запуск: node src/probe-lc14-probe-costs.ts [--headed]
//         (нужна свежая прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type BrowserContext, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { logSize, logTail } from "./ws-break-stand.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3398"))
const REPEATS = Number(argOf("repeats", "5"))
/** Сколько ждать ответа на один зонд. Заведомо больше срока часов 4912 мс. */
const REPLY_WINDOW_MS = Number(argOf("reply-window", "6000"))
/** Окно кандидата «взводить часы без команды»: серверу нечего сказать — сколько именно он молчит. */
const SILENCE_WINDOW_MS = Number(argOf("silence", "45000"))
const SCHEDULE_SEC = 600

/** Путь с НЕПОДДЕРЖИВАЕМЫМ расширением: getAudioFileKind вернёт null ДО любого обращения к диску. */
const FORBIDDEN_PATH = "C:\\lc14-nikogda-net-takogo\\zavedomo-nedopustimyj.xyz"

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
const say = (aLine: string): void => console.log(aLine)

const scheduleXml = (aTitle: string, aVoice: string): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${aTitle}</title>
  <author>uitest LC1.4</author>
  <schedule_description>LC1.4: фикстура переписи зондов (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>${aVoice}</description>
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

/** Прозрачный наследник WebSocket: ничего не меняет, штампует входящие ЦЕЛИКОМ по нужным полям. */
const TRACE_INIT = `(() => {
  const Base = window.WebSocket
  window.__lc14 = { inbound: [] }
  class TracedWebSocket extends Base {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', (ev) => {
        let m = null
        try { m = JSON.parse(String(ev.data)) } catch (e) { void e }
        window.__lc14.inbound.push({
          t: performance.now(),
          type: m && typeof m.type === 'string' ? m.type : '(не разобрано)',
          requestId: m && typeof m.requestId === 'string' ? m.requestId : null,
          error: m && typeof m.error === 'string' ? m.error : null,
          message: m && typeof m.message === 'string' ? m.message : null,
          transportState: m && typeof m.transportState === 'string' ? m.transportState : null,
          positionSec: m && typeof m.positionSec === 'number' ? m.positionSec : null,
        })
      })
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Traced {
  readonly t: number
  readonly type: string
  readonly requestId: string | null
  readonly error: string | null
  readonly message: string | null
  readonly transportState: string | null
  readonly positionSec: number | null
}

const inbound = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__lc14 && window.__lc14.inbound) || []).slice()`)) as Traced[]

const nowInPage = async (aPage: Page): Promise<number> => (await aPage.evaluate(`performance.now()`)) as number

/** Аудио-зонд НАСТОЯЩИМ wsService (send) — тем путём, на котором заводятся часы. */
const sendAudio = async (aPage: Page, aMessage: unknown): Promise<{ sent: boolean; at: number }> =>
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

/** Зонд спектрограммы НАСТОЯЩИМ wsService (sendSpectrogram) — соседний протокол, тот же сокет. */
const sendSpectrogram = async (aPage: Page, aRequestId: string, aFilePath: string): Promise<{ sent: boolean; at: number }> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return { sent: false, at: performance.now() }
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    if (!key) return { sent: false, at: performance.now() }
    const at = performance.now()
    const sent = provides[key].sendSpectrogram({
      type: 'spectrogram:open',
      requestId: ${JSON.stringify(aRequestId)},
      filePath: ${JSON.stringify(aFilePath)},
    }) === true
    return { sent: sent, at: at }
  })()`)) as { sent: boolean; at: number }

const transportState = async (aPage: Page): Promise<string> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    return store ? String(store.remoteTransportState) : '(нет стора)'
  })()`)) as string

const positionSec = async (aPage: Page): Promise<number> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    return store ? Number(store.positionSec) : -1
  })()`)) as number

/**
 * ВИДИМЫЙ ТЕКСТ СТРАНИЦЫ, строками. Меню, подсказки и панель обозревателя исключены: они содержат
 * имена файлов просто потому, что это списки, и «новая строка» зазеленела бы от самого списка
 * (приём из scenario-f0043).
 */
const visibleLines = async (aPage: Page): Promise<string[]> =>
  (await aPage.evaluate(`(() => {
    const overlay = new Set()
    for (const el of document.querySelectorAll('.q-menu, .q-tooltip, .file-open-panel')) {
      for (const line of String(el.innerText || '').split('\\n')) overlay.add(line.trim())
    }
    return String(document.body.innerText || '')
      .split('\\n')
      .map((s) => s.trim())
      .filter((s) => s !== '' && !overlay.has(s))
  })()`)) as string[]

/** Строки, которых на экране НЕ БЫЛО до зонда. Это и есть «что увидел пользователь». */
const newLines = (aBefore: readonly string[], aAfter: readonly string[]): string[] => {
  const before = new Set(aBefore)
  return aAfter.filter((aLine) => !before.has(aLine))
}

async function waitUntil<T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aTimeoutMs: number, aPollMs = 150): Promise<{ value: T; ok: boolean; ms: number }> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await sleep(aPollMs)
  }
}

const fmt = (aList: readonly (number | null)[]): string =>
  aList.map((aValue) => (aValue === null ? "—" : String(Math.round(aValue)))).join(" / ")

const describe = (aMessage: Traced | undefined): string => {
  if (aMessage === undefined) return "(ответа нет)"
  const parts = [aMessage.type]
  if (aMessage.requestId !== null) parts.push(`requestId=${aMessage.requestId}`)
  if (aMessage.transportState !== null) parts.push(`transportState=${aMessage.transportState}`)
  if (aMessage.error !== null) parts.push(`error=«${aMessage.error}»`)
  if (aMessage.message !== null) parts.push(`message=«${aMessage.message}»`)
  return parts.join(" ")
}

/**
 * Один повтор зонда: отправить, дождаться ответа, вернуть первое подходящее входящее и задержку.
 * `aMatch` — что считать ОТВЕТОМ. Для спектрограммы это точное совпадение requestId (корреляция
 * есть по устройству); для аудио — первое входящее нужного типа, за неимением лучшего (§4.1).
 */
async function probeOnce(
  aPage: Page,
  aSend: () => Promise<{ sent: boolean; at: number }>,
  aMatch: (aMessage: Traced) => boolean,
): Promise<{ sent: boolean; ms: number | null; reply: Traced | undefined; all: Traced[] }> {
  const seen = (await inbound(aPage)).length
  const sent = await aSend()
  const deadline = Date.now() + REPLY_WINDOW_MS
  for (;;) {
    const all = (await inbound(aPage)).slice(seen)
    const reply = all.find((aMessage) => aMessage.t >= sent.at && aMatch(aMessage))
    if (reply !== undefined) return { sent: sent.sent, ms: reply.t - sent.at, reply, all }
    if (Date.now() >= deadline) return { sent: sent.sent, ms: null, reply: undefined, all }
    await sleep(25)
  }
}

if (process.env["MW_SANDBOX_DIR"] !== undefined) {
  say("[проба] снимаю MW_SANDBOX_DIR: проба пишет свою фикстуру и запускает движок")
  delete process.env["MW_SANDBOX_DIR"]
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc14-costs-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureOurs = join(sandbox.filesDir, "lc14-nashe.gnaural")
const fixtureForeign = join(sandbox.filesDir, "lc14-chuzhoe.gnaural")
await writeFile(fixtureOurs, scheduleXml("LC14 nashe", "LC14 GOLOS NASH"), "utf8")
await writeFile(fixtureForeign, scheduleXml("LC14 chuzhoe", "LC14 GOLOS CHUZHOJ"), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const contexts: BrowserContext[] = []

const openWindow = async (aHash: string): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 } })
  contexts.push(context)
  await context.addInitScript(TRACE_INIT)
  const page = await context.newPage()
  page.on("pageerror", (aError) => say(`  !! ошибка страницы: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/${aHash}`, { waitUntil: "load" })
  return page
}

let spectrogramProbeSeq = 0
const nextSpectrogramId = (): string => {
  spectrogramProbeSeq += 1
  return `lc14-probe-${spectrogramProbeSeq}`
}

try {
  const w1 = await openWindow("#/audio")
  const w2 = await openWindow("#/audio")
  const w3 = await openWindow("#/settings")
  await preloadFixture(w1, fixtureOurs)
  await preloadFixture(w2, fixtureForeign)
  await w1.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  await w2.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  say(`[проба] три окна открыты; W3 — ${await w3.title()} (#/settings, спектрограммы там нет)`)
  await sleep(2000)

  // ══════════════════════════════════════════════════════════════════════════════════════════
  say("")
  say("════════ РАЗДЕЛ 1. ПРОСТОЙ: отклик каждого зонда (5 повторов) ════════")
  say(`  транспорт перед разделом: W1=${await transportState(w1)}, W2=${await transportState(w2)}`)

  const idleResults: string[] = []

  for (const probe of [
    { name: "audio_pause", message: { type: "audio_pause" }, match: (aM: Traced) => aM.type === "audio_error" || aM.type === "audio_status" },
    { name: "audio_stop", message: { type: "audio_stop" }, match: (aM: Traced) => aM.type === "audio_error" || aM.type === "audio_status" },
    { name: "audio_seek(-1)", message: { type: "audio_seek", positionSec: -1 }, match: (aM: Traced) => aM.type !== "bodymonitor_stdio_ack" },
    { name: "audio_set_volume(2,2)", message: { type: "audio_set_volume", left: 2, right: 2 }, match: (aM: Traced) => aM.type !== "bodymonitor_stdio_ack" },
  ]) {
    const times: (number | null)[] = []
    let firstReply: Traced | undefined
    let seenInW2 = 0
    const w2Before = (await inbound(w2)).length
    const visibleBefore1 = await visibleLines(w1)
    const visibleBefore2 = await visibleLines(w2)
    for (let i = 0; i < REPEATS; i += 1) {
      const result = await probeOnce(w1, () => sendAudio(w1, probe.message), probe.match)
      times.push(result.ms)
      if (firstReply === undefined) firstReply = result.reply
      await sleep(400)
    }
    const w2After = (await inbound(w2)).slice(w2Before)
    seenInW2 = w2After.filter((aM) => aM.type === "audio_error" || aM.type === "bodymonitor_error").length
    const seenLines1 = newLines(visibleBefore1, await visibleLines(w1))
    const seenLines2 = newLines(visibleBefore2, await visibleLines(w2))
    say("")
    say(`  ── ${probe.name} в ПРОСТОЕ ──`)
    say(`     задержки, мс: ${fmt(times)}`)
    say(`     ответ: ${describe(firstReply)}`)
    say(`     в ЧУЖОМ окне W2 ошибок за те же повторы: ${seenInW2} (типы: ${[...new Set(w2After.map((aM) => aM.type))].join(", ") || "нет"})`)
    say(`     НОВОЕ НА ЭКРАНЕ W1: ${seenLines1.length === 0 ? "ничего" : seenLines1.join(" | ")}`)
    say(`     НОВОЕ НА ЭКРАНЕ W2: ${seenLines2.length === 0 ? "ничего" : seenLines2.join(" | ")}`)
    idleResults.push(`${probe.name}: ${fmt(times)} мс, ${describe(firstReply)}`)
  }

  // спектрограмма в простое, из W1 (у него сессия уже есть — панель работала)
  {
    const times: (number | null)[] = []
    let firstReply: Traced | undefined
    const w2Before = (await inbound(w2)).length
    const visibleBefore1 = await visibleLines(w1)
    const logAt = logSize(sandbox.serverLogPath)
    for (let i = 0; i < REPEATS; i += 1) {
      const id = nextSpectrogramId()
      const result = await probeOnce(w1, () => sendSpectrogram(w1, id, FORBIDDEN_PATH), (aM) => aM.requestId === id)
      times.push(result.ms)
      if (firstReply === undefined) firstReply = result.reply
      await sleep(400)
    }
    const w2After = (await inbound(w2)).slice(w2Before)
    const strayInW2 = w2After.filter((aM) => aM.requestId !== null && aM.requestId.startsWith("lc14-probe-")).length
    const seenLines1 = newLines(visibleBefore1, await visibleLines(w1))
    const logNew = logTail(sandbox.serverLogPath, logAt)
    say("")
    say(`  ── spectrogram:open(недопустимый путь) в ПРОСТОЕ, окно W1 (сессия уже есть) ──`)
    say(`     задержки, мс: ${fmt(times)}`)
    say(`     ответ: ${describe(firstReply)}`)
    say(`     наших requestId, залетевших в ЧУЖОЕ окно W2: ${strayInW2}`)
    say(`     НОВОЕ НА ЭКРАНЕ W1: ${seenLines1.length === 0 ? "ничего" : seenLines1.join(" | ")}`)
    say(`     новых строк в логе сервера за раздел: ${logNew.length} — ${logNew.slice(0, 6).join(" ; ") || "нет"}`)
    idleResults.push(`spectrogram:open(bad): ${fmt(times)} мс`)
  }

  // спектрограмма из W3 — сессии на этом сокете НЕТ, она создастся первым запросом
  {
    const times: (number | null)[] = []
    let firstReply: Traced | undefined
    const logAt = logSize(sandbox.serverLogPath)
    const visibleBefore3 = await visibleLines(w3)
    for (let i = 0; i < REPEATS; i += 1) {
      const id = nextSpectrogramId()
      const result = await probeOnce(w3, () => sendSpectrogram(w3, id, FORBIDDEN_PATH), (aM) => aM.requestId === id)
      times.push(result.ms)
      if (firstReply === undefined) firstReply = result.reply
      await sleep(400)
    }
    const logNew = logTail(sandbox.serverLogPath, logAt)
    const seenLines3 = newLines(visibleBefore3, await visibleLines(w3))
    say("")
    say(`  ── spectrogram:open(недопустимый путь) из W3, где сессии спектрограммы НЕ БЫЛО ──`)
    say(`     задержки, мс (ПЕРВАЯ — с созданием сессии): ${fmt(times)}`)
    say(`     ответ: ${describe(firstReply)}`)
    say(`     НОВОЕ НА ЭКРАНЕ W3: ${seenLines3.length === 0 ? "ничего" : seenLines3.join(" | ")}`)
    say(`     новых строк в логе сервера: ${logNew.length} — ${logNew.slice(0, 6).join(" ; ") || "нет"}`)
  }

  // ══════════════════════════════════════════════════════════════════════════════════════════
  say("")
  say(`════════ РАЗДЕЛ 2. «ВЗВОДИТЬ ЧАСЫ БЕЗ КОМАНДЫ»: сколько сервер молчит (${SILENCE_WINDOW_MS} мс) ════════`)
  {
    const startedAt = await nowInPage(w3)
    const before = (await inbound(w3)).length
    await sleep(SILENCE_WINDOW_MS)
    const after = (await inbound(w3)).slice(before)
    const marks = [startedAt, ...after.map((aM) => aM.t)]
    const gaps: number[] = []
    for (let i = 1; i < marks.length; i += 1) gaps.push(marks[i]! - marks[i - 1]!)
    say(`  окно W3 (#/settings) НЕ послало ничего; входящих за окно: ${after.length}`)
    say(`  типы: ${[...new Set(after.map((aM) => aM.type))].join(", ") || "нет"}`)
    say(`  промежутки от начала наблюдения, мс: ${fmt(gaps)}`)
    say(`  срок часов живости 4912 мс — сравнивать с этими промежутками`)
  }

  // ══════════════════════════════════════════════════════════════════════════════════════════
  say("")
  say("════════ РАЗДЕЛ 3. ИГРАЮЩИЙ ДВИЖОК: чужая сессия, запущенная из W2 ════════")
  await w2.locator(`.gnaural-transport-controls button:has(i:text-is("play_arrow"))`).first().click({ timeout: 30_000 })
  const started = await waitUntil(() => transportState(w2), (aValue) => aValue === "playing", 90_000)
  say(`  W2 запустило воспроизведение: ${started.ok ? `за ${started.ms} мс` : `НЕ УДАЛОСЬ (${started.value})`}`)
  if (!started.ok) throw new Error("движок не заиграл — о цене зондов для чужой сессии этот раздел не скажет ничего")
  await sleep(2500)

  // 3a. БЕЗВРЕДНЫЕ КАНДИДАТЫ при играющем движке
  for (const probe of [
    { name: "audio_seek(-1)", message: { type: "audio_seek", positionSec: -1 }, match: (aM: Traced) => aM.type !== "bodymonitor_stdio_ack" && aM.type !== "audio_progress" },
    { name: "audio_set_volume(2,2)", message: { type: "audio_set_volume", left: 2, right: 2 }, match: (aM: Traced) => aM.type !== "bodymonitor_stdio_ack" && aM.type !== "audio_progress" },
  ]) {
    const times: (number | null)[] = []
    let firstReply: Traced | undefined
    const posBefore = await positionSec(w2)
    const stateBefore = await transportState(w2)
    const w2Before = (await inbound(w2)).length
    const visibleBefore1 = await visibleLines(w1)
    const visibleBefore2 = await visibleLines(w2)
    for (let i = 0; i < REPEATS; i += 1) {
      const result = await probeOnce(w1, () => sendAudio(w1, probe.message), probe.match)
      times.push(result.ms)
      if (firstReply === undefined) firstReply = result.reply
      await sleep(400)
    }
    const w2After = (await inbound(w2)).slice(w2Before)
    const posAfter = await positionSec(w2)
    const stateAfter = await transportState(w2)
    const seenLines1 = newLines(visibleBefore1, await visibleLines(w1))
    const seenLines2 = newLines(visibleBefore2, await visibleLines(w2))
    say("")
    say(`  ── ${probe.name} ПРИ ИГРАЮЩЕМ ДВИЖКЕ ──`)
    say(`     задержки, мс: ${fmt(times)}`)
    say(`     ответ: ${describe(firstReply)}`)
    say(`     ЦЕНА ДЛЯ ЧУЖОЙ СЕССИИ: транспорт ${stateBefore} → ${stateAfter}; позиция ${posBefore.toFixed(3)} → ${posAfter.toFixed(3)} с`)
    say(`     ошибок в ЧУЖОМ окне W2 за повторы: ${w2After.filter((aM) => aM.type === "audio_error" || aM.type === "bodymonitor_error").length}`)
    say(`     НОВОЕ НА ЭКРАНЕ W1: ${seenLines1.length === 0 ? "ничего" : seenLines1.join(" | ")}`)
    say(`     НОВОЕ НА ЭКРАНЕ W2: ${seenLines2.length === 0 ? "ничего" : seenLines2.join(" | ")}`)
  }

  // 3b. СПЕКТРОГРАММА при играющем движке
  {
    const times: (number | null)[] = []
    let firstReply: Traced | undefined
    const posBefore = await positionSec(w2)
    const stateBefore = await transportState(w2)
    const visibleBefore1 = await visibleLines(w1)
    const logAt = logSize(sandbox.serverLogPath)
    for (let i = 0; i < REPEATS; i += 1) {
      const id = nextSpectrogramId()
      const result = await probeOnce(w1, () => sendSpectrogram(w1, id, FORBIDDEN_PATH), (aM) => aM.requestId === id)
      times.push(result.ms)
      if (firstReply === undefined) firstReply = result.reply
      await sleep(400)
    }
    const posAfter = await positionSec(w2)
    const stateAfter = await transportState(w2)
    const seenLines1 = newLines(visibleBefore1, await visibleLines(w1))
    const logNew = logTail(sandbox.serverLogPath, logAt)
    say("")
    say(`  ── spectrogram:open(недопустимый путь) ПРИ ИГРАЮЩЕМ ДВИЖКЕ ──`)
    say(`     задержки, мс: ${fmt(times)}`)
    say(`     ответ: ${describe(firstReply)}`)
    say(`     ЦЕНА ДЛЯ ЧУЖОЙ СЕССИИ: транспорт ${stateBefore} → ${stateAfter}; позиция ${posBefore.toFixed(3)} → ${posAfter.toFixed(3)} с`)
    say(`     НОВОЕ НА ЭКРАНЕ W1: ${seenLines1.length === 0 ? "ничего" : seenLines1.join(" | ")}`)
    say(`     новых строк в логе сервера: ${logNew.length} — ${logNew.slice(0, 8).join(" ; ") || "нет"}`)
  }

  // ══════════════════════════════════════════════════════════════════════════════════════════
  say("")
  say("════════ РАЗДЕЛ 4. ЦЕНА ГРОМКИХ ЗОНДОВ ДЛЯ ЧУЖОЙ ЖИВОЙ СЕССИИ ════════")

  // 4a. audio_pause на живую чужую сессию
  {
    const stateBefore = await transportState(w2)
    const visibleBefore1 = await visibleLines(w1)
    const visibleBefore2 = await visibleLines(w2)
    const result = await probeOnce(w1, () => sendAudio(w1, { type: "audio_pause" }), (aM) => aM.type === "audio_status" || aM.type === "audio_error")
    const paused = await waitUntil(() => transportState(w2), (aValue) => aValue === "paused", 10_000)
    const seenLines1 = newLines(visibleBefore1, await visibleLines(w1))
    const seenLines2 = newLines(visibleBefore2, await visibleLines(w2))
    say("")
    say(`  ── audio_pause из НАШЕГО окна в ЧУЖУЮ живую сессию ──`)
    say(`     ответ нам за ${result.ms === null ? "—" : Math.round(result.ms)} мс: ${describe(result.reply)}`)
    say(`     ЦЕНА: транспорт чужого окна ${stateBefore} → ${paused.value} (за ${paused.ms} мс)`)
    say(`     НОВОЕ НА ЭКРАНЕ W1: ${seenLines1.length === 0 ? "ничего" : seenLines1.join(" | ")}`)
    say(`     НОВОЕ НА ЭКРАНЕ W2 (чужое окно): ${seenLines2.length === 0 ? "ничего" : seenLines2.join(" | ")}`)
    // вернуть чужую сессию в игру, чтобы следующий зонд мерился на ЖИВОЙ, а не на паузе
    await sendAudio(w1, { type: "audio_resume" })
    const resumed = await waitUntil(() => transportState(w2), (aValue) => aValue === "playing", 15_000)
    say(`     (восстановление: audio_resume вернул чужую сессию в playing за ${resumed.ms} мс — ${resumed.ok ? "да" : `НЕТ, ${resumed.value}`})`)
  }

  // 4b. audio_stop на живую чужую сессию
  {
    await sleep(1500)
    const stateBefore = await transportState(w2)
    const posBefore = await positionSec(w2)
    const visibleBefore2 = await visibleLines(w2)
    const result = await probeOnce(w1, () => sendAudio(w1, { type: "audio_stop" }), (aM) => aM.type === "audio_status" || aM.type === "audio_error")
    const stopped = await waitUntil(() => transportState(w2), (aValue) => aValue === "idle", 15_000)
    const seenLines2 = newLines(visibleBefore2, await visibleLines(w2))
    say("")
    say(`  ── audio_stop из НАШЕГО окна в ЧУЖУЮ живую сессию ──`)
    say(`     ответ нам за ${result.ms === null ? "—" : Math.round(result.ms)} мс: ${describe(result.reply)}`)
    say(`     ЦЕНА: транспорт чужого окна ${stateBefore} → ${stopped.value} (за ${stopped.ms} мс); позиция была ${posBefore.toFixed(3)} с`)
    say(`     НОВОЕ НА ЭКРАНЕ W2 (чужое окно): ${seenLines2.length === 0 ? "ничего" : seenLines2.join(" | ")}`)
  }

  say("")
  say("════════ СВОДКА ПО ПРОСТОЮ ════════")
  for (const line of idleResults) say(`  ${line}`)
} finally {
  say("")
  say(`[проба] песочница: ${sandbox.sandboxDir}`)
  for (const context of contexts) await context.close()
  await browser.close()
  await sandbox.stop()
}
