// LC1.3 (план liveness-clock) — ЧЕСТНОСТЬ ОДНОСТОРОННЕГО РЕЖИМА СТЕНДА + F-0049 ЖИВЬЁМ.
//
// ЧТО ЗДЕСЬ ДОКАЗЫВАЕТСЯ, ПРОСТЫМИ СЛОВАМИ. Движок играет. Связь с сервером умирает ТОЛЬКО в одну
// сторону: то, что окно посылает, не доезжает никуда, а то, что шлёт сервер, продолжает приходить.
// Окно жмёт «стоп». Стоп не доезжает — и окно НИКОГДА об этом не узнаёт, потому что часы живости
// (`ui/services/ws.ts`, с GCY1.4 — `HostKitCore/ui/ws/ws.ts`) гаснут от любого входящего, а
// входящих при играющем движке примерно раз в
// секунду (замер LC1.1: медиана 1088 мс при сроке 4912 мс).
//
// ЭТО ПРОБА, А НЕ ЗАМОК: она печатает числа и НЕ выносит вердикт «прошло/не прошло» о продукте.
// Замки T-76/T-77 строит шаг LC3.1.
//
// ДВЕ ФАЗЫ, И ВТОРАЯ ОБЯЗАТЕЛЬНА (требование координатора):
//   ФАЗА 1 — разрыв ОДНОСТОРОННИЙ. Ожидание: переподключения нет за 20+ с, следа dropDeadSocket
//            нет, стоп до сервера не доехал.
//   ФАЗА 2 — КОНТРОЛЬ, тот же прогон, тот же играющий движок, но разрыв ОБОЮДНЫЙ. Часы обязаны
//            сработать. Без этой фазы тишина фазы 1 не доказывает НИЧЕГО: её одинаково объясняют
//            «дело в односторонности» и «стенд/проба сломаны».
//
// СРАБОТКУ ЧАСОВ НАБЛЮДАЮ ТОЛЬКО ПО СЛЕДСТВИЮ (решение LC-D11: продуктовый код инструментовать
// нельзя): (1) стенд считает апгрейды /ws/ui — клиент, распознав смерть, закрывает сокет сам и
// поднимает новый; (2) `console.info` из `dropDeadSocket` — этот след заведён в продукте НАРОЧНО
// (ws.ts:188-192), и ловится через page.on("console").
//
// Раннер — NODE, не bun (bun виснет на chromium.launch()).
// Запуск: node src/probe-lc13-one-way-break.ts [--headed] [--observe=22000]
//         (нужна свежая прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type BrowserContext, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { countLines, logSize, logTail, startWsBreakStand, type WsBreakStand } from "./ws-break-stand.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3396"))
const PROXY_PORT = Number(argOf("proxy-port", "3397"))
/** Окно наблюдения после стопа. Не меньше 20 000 мс — как у рецензента в F-0050, при сроке 4912 мс. */
const OBSERVE_MS = Number(argOf("observe", "22000"))
const SCHEDULE_SEC = 600
const POLL_MS = 250

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
const say = (aLine: string): void => console.log(aLine)

const scheduleXml = (aTitle: string): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${aTitle}</title>
  <author>uitest LC1.3</author>
  <schedule_description>LC1.3: фикстура пробы одностороннего разрыва (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>LC13 GOLOS ODIN</description>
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

/**
 * Прозрачный наследник WebSocket: НИЧЕГО не меняет, только штампует входящие и исходящие. Приём
 * агента A (§2.4 отчёта). Ставится initScript-ом, то есть до того, как приложение подключится.
 */
const TRACE_INIT = `(() => {
  const Base = window.WebSocket
  window.__lc13 = { inbound: [], outbound: [] }
  class TracedWebSocket extends Base {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', (ev) => {
        let type = '(не разобрано)'
        try { const m = JSON.parse(String(ev.data)); if (m && typeof m.type === 'string') type = m.type } catch (e) { void e }
        window.__lc13.inbound.push({ t: performance.now(), type: type, bytes: String(ev.data).length })
      })
    }
    send(data) {
      let type = '(не разобрано)'
      try { const m = JSON.parse(String(data)); if (m && typeof m.type === 'string') type = m.type } catch (e) { void e }
      window.__lc13.outbound.push({ t: performance.now(), type: type, bytes: String(data).length })
      return super.send(data)
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Traced {
  readonly t: number
  readonly type: string
  readonly bytes: number
}

const inbound = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__lc13 && window.__lc13.inbound) || []).slice()`)) as Traced[]

const outbound = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__lc13 && window.__lc13.outbound) || []).slice()`)) as Traced[]

/** Отправка НАСТОЯЩИМ wsService со страницы — тем путём, на котором send() и заводит часы. */
const sendReal = async (aPage: Page, aMessage: unknown): Promise<boolean> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return false
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    if (!key) return false
    return provides[key].send(${JSON.stringify(aMessage)}) === true
  })()`)) as boolean

const transportState = async (aPage: Page): Promise<string> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    return store ? String(store.remoteTransportState) : '(нет стора)'
  })()`)) as string

const connectionState = async (aPage: Page): Promise<string> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return '(нет provides)'
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    if (!key) return '(нет wsService)'
    return String(provides[key].connectionState.value)
  })()`)) as string

/** HTTP через ТОТ ЖЕ прокси, глазами страницы: жив ли он, пока вебсокет разорван. */
const httpAlive = async (aPage: Page): Promise<string> =>
  (await aPage.evaluate(`(async () => {
    try {
      const r = await fetch(location.origin + '/', { cache: 'no-store' })
      return 'HTTP ' + r.status
    } catch (e) { return 'ОШИБКА ' + String(e) }
  })()`)) as string

async function waitUntil<T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aTimeoutMs: number, aPollMs = 200): Promise<{ value: T; ok: boolean; ms: number }> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await sleep(aPollMs)
  }
}

const byType = (aMessages: readonly Traced[]): string => {
  const counts = new Map<string, number>()
  for (const message of aMessages) counts.set(message.type, (counts.get(message.type) ?? 0) + 1)
  const parts = [...counts.entries()].sort((aLeft, aRight) => aRight[1] - aLeft[1]).map(([aType, aCount]) => `${aType}×${aCount}`)
  return parts.length === 0 ? "(ничего)" : parts.join(", ")
}

if (process.env["MW_SANDBOX_DIR"] !== undefined) {
  say("[проба] снимаю MW_SANDBOX_DIR: проба пишет свою фикстуру и запускает движок")
  delete process.env["MW_SANDBOX_DIR"]
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc13-oneway-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixture = join(sandbox.filesDir, "lc13.gnaural")
await writeFile(fixture, scheduleXml("LC13"), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)

interface ConsoleLine {
  readonly at: number
  readonly type: string
  readonly text: string
}

/**
 * Одна фаза целиком. `aBreak` — чем рвём: односторонне или обоюдно. Возвращать нечего: всё, что
 * фаза узнала, она печатает сама.
 */
async function runPhase(aName: string, aBreak: "one-way" | "both", aStartEngine: boolean): Promise<void> {
  say("")
  say(`════════ ФАЗА «${aName}» (разрыв ${aBreak === "one-way" ? "ОДНОСТОРОННИЙ" : "ОБОЮДНЫЙ"}) ════════`)

  const context: BrowserContext = await browser.newContext({ viewport: { width: 1600, height: 950 } })
  await context.addInitScript(TRACE_INIT)
  const page = await context.newPage()
  const consoleLines: ConsoleLine[] = []
  page.on("console", (aMessage) => consoleLines.push({ at: Date.now(), type: aMessage.type(), text: aMessage.text() }))
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))

  try {
    await page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })
    await preloadFixture(page, fixture)
    await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })

    if (aStartEngine) {
      await page.locator(`.gnaural-transport-controls button:has(i:text-is("play_arrow"))`).first().click({ timeout: 30_000 })
    }
    const playing = await waitUntil(() => transportState(page), (aValue) => aValue === "playing", 90_000)
    say(`  · движок играет: ${playing.ok ? `да, за ${playing.ms} мс` : `НЕТ (транспорт=${playing.value}) — смотри ${sandbox.serverLogPath}`}`)
    if (!playing.ok) throw new Error(`${aName}: движок не играет — фаза о F-0049 не говорит ничего`)

    // Дать фоновому потоку разойтись, чтобы «входящие продолжают приходить» мерилось на потоке,
    // а не на всплеске первых секунд.
    await sleep(3000)

    // ── РАЗРЫВ. Офсет лога — ДО него: срез, открытый самой проверкой, был бы истинным сам собой.
    const logAtBreak = logSize(sandbox.serverLogPath)
    const upgradesAtBreak = stand.wsUpgradeCount()
    const swallowedAtBreak = stand.bytesSwallowed()
    const forwardedAtBreak = stand.bytesForwardedToClient()
    const inboundAtBreak = (await inbound(page)).length
    const consoleAtBreak = consoleLines.length

    const killed = aBreak === "one-way" ? stand.blackholeLiveWebSocketsClientToServer() : stand.blackholeLiveWebSockets()
    const breakAt = Date.now()
    say(`  · разрыв: умерщвлено пар ${killed}; живых (обе стороны) ${stand.liveWebSocketPairs()}; односторонних ${stand.oneWayWebSocketPairs()}`)
    if (killed < 1) throw new Error(`${aName}: рвать было нечего — стенд не увидел ни одной живой вебсокет-пары`)

    // ── КОМАНДА. Настоящим wsService: именно этот путь заводит часы (ANSWERED_MESSAGE_TYPES).
    const sentOk = await sendReal(page, { type: "audio_stop" })
    const sentAt = Date.now()
    say(`  · послан audio_stop настоящим wsService; send() вернул ${sentOk} (на мёртвом канале он и обязан врать)`)

    // ── ОКНО НАБЛЮДЕНИЯ ──────────────────────────────────────────────────────────────────────
    let firstUpgradeAt: number | null = null
    let firstDropTraceAt: number | null = null
    let firstDropTraceText = ""
    for (;;) {
      const elapsed = Date.now() - sentAt
      if (firstUpgradeAt === null && stand.wsUpgradeCount() > upgradesAtBreak) firstUpgradeAt = elapsed
      if (firstDropTraceAt === null) {
        const trace = consoleLines.slice(consoleAtBreak).find((aLine) => aLine.text.includes("[ws] канал молчал"))
        if (trace !== undefined) {
          firstDropTraceAt = trace.at - sentAt
          firstDropTraceText = trace.text
        }
      }
      if (elapsed >= OBSERVE_MS) break
      await sleep(POLL_MS)
    }
    const observedMs = Date.now() - sentAt

    const tail = logTail(sandbox.serverLogPath, logAtBreak)
    const stopsInLog = countLines(tail, "[ui:ws] audio_stop")
    const anyUiWsInLog = tail.filter((aLine) => aLine.includes("[ui:ws] ")).length
    const inboundAll = await inbound(page)
    const inboundAfterBreak = inboundAll.slice(inboundAtBreak)
    const outboundAll = await outbound(page)
    const swallowedDelta = stand.bytesSwallowed() - swallowedAtBreak
    const forwardedDelta = stand.bytesForwardedToClient() - forwardedAtBreak
    const http = await httpAlive(page)
    const conn = await connectionState(page)
    const transport = await transportState(page)

    say("")
    say(`  ЧЕСТНОСТЬ РЕЖИМА (окно ${observedMs} мс от отправки стопа, разрыв за ${sentAt - breakAt} мс до него):`)
    say(`    1) байт проглочено (клиент → сервер, все выброшены): ${swallowedDelta}`)
    say(`    2) строк «[ui:ws] audio_stop» в логе сервера за окно: ${stopsInLog}   (любых «[ui:ws] »: ${anyUiWsInLog})`)
    say(`    3) входящих в окне (глазами клиентского ws.ts): ${inboundAfterBreak.length} — ${byType(inboundAfterBreak)}`)
    say(`       байт переложено сервер → клиент за окно (стенд): ${forwardedDelta}`)
    say(`    4) HTTP через тот же прокси: ${http}`)
    say("")
    say(`  СРАБОТАЛИ ЛИ ЧАСЫ (только по следствию, LC-D11):`)
    say(`    апгрейдов /ws/ui за окно: ${stand.wsUpgradeCount() - upgradesAtBreak}` + (firstUpgradeAt === null ? " — переподключения НЕТ" : `; первый через ${firstUpgradeAt} мс`))
    say(`    след dropDeadSocket в консоли: ${firstDropTraceAt === null ? "НЕ ПОЯВИЛСЯ ни разу" : `через ${firstDropTraceAt} мс`}`)
    if (firstDropTraceText !== "") say(`      «${firstDropTraceText}»`)
    say(`    connectionState клиента в конце окна: ${conn}; транспорт по стору: ${transport}`)
    say(`    исходящих у окна за весь прогон: ${outboundAll.length} — ${byType(outboundAll)}`)
    if (pageErrors.length > 0) say(`    ОШИБКИ СТРАНИЦЫ: ${pageErrors.join(" | ")}`)
  } finally {
    await context.close()
  }
}

try {
  await runPhase("F-0049 живьём", "one-way", true)
  // Движок после фазы 1 продолжает играть: стоп до сервера не доехал. Это и есть предусловие
  // контроля — второе окно застаёт ту же живую сессию.
  await runPhase("КОНТРОЛЬ", "both", false)
} finally {
  say("")
  say(`[проба] апгрейдов /ws/ui за весь прогон: ${stand.wsUpgradeCount()}; моменты: ${stand.wsUpgradeTimes().map((aTime, aIndex, aAll) => (aIndex === 0 ? "0" : String(aTime - aAll[0]!))).join(", ")} мс от первого`)
  say(`[проба] всего проглочено ${stand.bytesSwallowed()} байт; переложено серверу→клиенту ${stand.bytesForwardedToClient()} байт`)
  say(`[проба] песочница: ${sandbox.sandboxDir}`)
  await stand.close()
  await browser.close()
  await sandbox.stop()
}
