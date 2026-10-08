// LC1.4, ДОБОРНАЯ ПРОБА — два вопроса, которые первый прогон (probe-lc14-probe-costs.ts) оставил
// открытыми. Обе дыры нашлись ЧТЕНИЕМ КОДА уже после прогона, и обе решают судьбу кандидатов.
//
// ВОПРОС 1. ВСПЛЫВАЕТ ЛИ `bodymonitor_error` ПОЛЬЗОВАТЕЛЮ — И ГДЕ ИМЕННО.
// Первый прогон мерил окна на #/audio и #/settings и не увидел на экране ничего. Но по коду
// `bodymonitor_error` → register-ws-handlers.ts:120 (с GCY1.4 — BodyMonitorCore/ui/ws-routes.ts)
// → session.handleError → `lastError`, а
// `lastError` отрисовывается на СТРАНИЦЕ МОНИТОРИНГА красной строкой
// (BodyMonitorCore/ui/pages/MonitoringPage.vue:300 `<div v-if="chartError !== null"
// class="text-negative">`). То есть «не видно» первого прогона могло значить всего лишь «мы были не
// на той странице». Меряю на #/monitoring.
//
// ВОПРОС 2. ОЧЕРЕДЬ СЕССИИ СПЕКТРОГРАММЫ.
// `SpectrogramSession.handle()` ставит запрос в `this.queue.then(...)`
// (GnauralCore/server/spectrogram-session.ts:436-447), то есть зонд ждёт, пока доработает ТЕКУЩИЙ
// рендер ЭТОГО сокета. Первый прогон мерил зонд в тишине и получил 1-6 мс — но это отклик на
// ПУСТОЙ очереди, а часам живости важен худший случай. Здесь очередь нагружается НАСТОЯЩИМ
// рендером (spectrogram:open по реальной фикстуре), и зонд уходит СРАЗУ следом.
//
// Раннер — NODE, не bun. Запуск: node src/probe-lc14b-error-visibility-and-queue.ts [--headed]
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { startSandboxServer } from "./sandbox.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3399"))
const REPEATS = Number(argOf("repeats", "5"))
const REPLY_WINDOW_MS = 20_000
const SCHEDULE_SEC = 600

const FORBIDDEN_PATH = "C:\\lc14-nikogda-net-takogo\\zavedomo-nedopustimyj.xyz"

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
const say = (aLine: string): void => console.log(aLine)

const scheduleXml = (): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  const voices = [0, 1, 2, 3].map((aIndex) => `  <voice>
    <id>${aIndex}</id>
    <type>0</type>
    <description>LC14B GOLOS ${aIndex}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="${seconds}" basefreq="${120 + aIndex * 25}" beatfreq="${4 + aIndex}" volume_left="0.5" volume_right="0.5"/>
      <entry duration="${seconds}" basefreq="${150 + aIndex * 25}" beatfreq="${6 + aIndex}" volume_left="0.5" volume_right="0.5"/>
    </entries>
  </voice>`).join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>LC14B</title>
  <author>uitest LC1.4b</author>
  <schedule_description>LC1.4b: фикстура доборной пробы (${SCHEDULE_SEC} с, четыре голоса — рендер подольше).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

const TRACE_INIT = `(() => {
  const Base = window.WebSocket
  window.__lc14b = { inbound: [] }
  class TracedWebSocket extends Base {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', (ev) => {
        let m = null
        try { m = JSON.parse(String(ev.data)) } catch (e) { void e }
        window.__lc14b.inbound.push({
          t: performance.now(),
          type: m && typeof m.type === 'string' ? m.type : '(не разобрано)',
          requestId: m && typeof m.requestId === 'string' ? m.requestId : null,
          error: m && typeof m.error === 'string' ? m.error : null,
          message: m && typeof m.message === 'string' ? m.message : null,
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
}

const inbound = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__lc14b && window.__lc14b.inbound) || []).slice()`)) as Traced[]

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

const sendSpectrogramRaw = async (aPage: Page, aMessage: unknown): Promise<{ sent: boolean; at: number }> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return { sent: false, at: performance.now() }
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    if (!key) return { sent: false, at: performance.now() }
    const at = performance.now()
    const sent = provides[key].sendSpectrogram(${JSON.stringify(aMessage)}) === true
    return { sent: sent, at: at }
  })()`)) as { sent: boolean; at: number }

/** Оба запроса уходят ОДНИМ заходом в страницу: между ними не должно быть моста CDP. */
const sendPairBackToBack = async (aPage: Page, aHeavy: unknown, aProbe: unknown): Promise<{ heavyAt: number; probeAt: number }> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    const ws = provides[key]
    const heavyAt = performance.now()
    ws.sendSpectrogram(${JSON.stringify(aHeavy)})
    const probeAt = performance.now()
    ws.sendSpectrogram(${JSON.stringify(aProbe)})
    return { heavyAt: heavyAt, probeAt: probeAt }
  })()`)) as { heavyAt: number; probeAt: number }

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

const newLines = (aBefore: readonly string[], aAfter: readonly string[]): string[] => {
  const before = new Set(aBefore)
  return aAfter.filter((aLine) => !before.has(aLine))
}

const waitReply = async (aPage: Page, aSince: number, aMatch: (aMessage: Traced) => boolean): Promise<Traced | undefined> => {
  const deadline = Date.now() + REPLY_WINDOW_MS
  for (;;) {
    const all = await inbound(aPage)
    const reply = all.find((aMessage) => aMessage.t >= aSince && aMatch(aMessage))
    if (reply !== undefined) return reply
    if (Date.now() >= deadline) return undefined
    await sleep(20)
  }
}

if (process.env["MW_SANDBOX_DIR"] !== undefined) delete process.env["MW_SANDBOX_DIR"]

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc14b-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixture = join(sandbox.filesDir, "lc14b.gnaural")
await writeFile(fixture, scheduleXml(), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })

try {
  // ══════════════ ВОПРОС 1: видно ли bodymonitor_error на странице мониторинга ══════════════
  {
    const context = await browser.newContext({ viewport: { width: 1500, height: 950 } })
    await context.addInitScript(TRACE_INIT)
    const page = await context.newPage()
    await page.goto(`${sandbox.baseUrl}/#/monitoring`, { waitUntil: "load" })
    await sleep(3000)
    const before = await visibleLines(page)
    say("")
    say("════════ ВОПРОС 1. ВИДЕН ЛИ `bodymonitor_error` НА СТРАНИЦЕ МОНИТОРИНГА ════════")
    say(`  строк видимого текста до зонда: ${before.length}`)
    const sent = await sendAudio(page, { type: "audio_seek", positionSec: -1 })
    const reply = await waitReply(page, sent.at, (aMessage) => aMessage.type === "bodymonitor_error")
    await sleep(1500)
    const after = await visibleLines(page)
    const appeared = newLines(before, after)
    say(`  ответ: ${reply === undefined ? "(не пришёл)" : `${reply.type} message=«${reply.message}»`}`)
    say(`  НОВОЕ НА ЭКРАНЕ #/monitoring: ${appeared.length === 0 ? "ничего" : appeared.join(" | ")}`)
    // проверяем и через 10 с: гаснет ли само
    await sleep(10_000)
    const later = newLines(before, await visibleLines(page))
    say(`  ТО ЖЕ ЧЕРЕЗ 11,5 с: ${later.length === 0 ? "ничего" : later.join(" | ")}`)
    await context.close()
  }

  // ══════════════ ВОПРОС 2: очередь сессии спектрограммы ══════════════
  {
    const context = await browser.newContext({ viewport: { width: 1500, height: 950 } })
    await context.addInitScript(TRACE_INIT)
    const page = await context.newPage()
    await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
    await sleep(4000)
    say("")
    say("════════ ВОПРОС 2. ЗОНД СРАЗУ ЗА НАСТОЯЩИМ РЕНДЕРОМ (очередь сессии) ════════")
    say("  порядок: spectrogram:open по РЕАЛЬНОЙ фикстуре (четыре голоса, 600 с) → тут же зонд")

    const heavyTimes: (number | null)[] = []
    const probeTimes: (number | null)[] = []
    for (let i = 0; i < REPEATS; i += 1) {
      const heavyId = `lc14b-heavy-${i}`
      const probeId = `lc14b-probe-${i}`
      const stamps = await sendPairBackToBack(
        page,
        // разные soloVoiceIds — чтобы каждый повтор был НОВЫМ рендером, а не попаданием в кэш
        { type: "spectrogram:open", requestId: heavyId, filePath: fixture, soloVoiceIds: [i % 4] },
        { type: "spectrogram:open", requestId: probeId, filePath: FORBIDDEN_PATH },
      )
      const probeReply = await waitReply(page, stamps.probeAt, (aMessage) => aMessage.requestId === probeId)
      const heavyReply = await waitReply(page, stamps.heavyAt, (aMessage) => aMessage.requestId === heavyId)
      probeTimes.push(probeReply === undefined ? null : probeReply.t - stamps.probeAt)
      heavyTimes.push(heavyReply === undefined ? null : heavyReply.t - stamps.heavyAt)
      say(`  повтор ${i + 1}: настоящий open ответил за ${heavyReply === undefined ? "—" : Math.round(heavyReply.t - stamps.heavyAt)} мс (${heavyReply?.type}); ЗОНД за ${probeReply === undefined ? "—" : Math.round(probeReply.t - stamps.probeAt)} мс (${probeReply?.type})`)
      await sleep(1200)
    }
    const finite = (aList: readonly (number | null)[]): number[] => aList.filter((aValue): aValue is number => aValue !== null)
    const maxOf = (aList: readonly (number | null)[]): string => {
      const values = finite(aList)
      return values.length === 0 ? "—" : String(Math.round(Math.max(...values)))
    }
    say("")
    say(`  НАСТОЯЩИЙ рендер, мс: ${heavyTimes.map((aValue) => (aValue === null ? "—" : String(Math.round(aValue)))).join(" / ")}   (макс ${maxOf(heavyTimes)})`)
    say(`  ЗОНД ЗА НИМ,     мс: ${probeTimes.map((aValue) => (aValue === null ? "—" : String(Math.round(aValue)))).join(" / ")}   (макс ${maxOf(probeTimes)})`)
    say(`  срок часов живости 4912 мс — сравнивать с МАКСИМУМОМ зонда`)
    await context.close()
  }
} finally {
  say("")
  say(`[проба] песочница: ${sandbox.sandboxDir}`)
  await browser.close()
  await sandbox.stop()
}
