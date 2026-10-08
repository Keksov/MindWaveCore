// ПРОБА FSC1.1 — ПОЛУОТКРЫТЫЙ СОКЕТ. НИЧЕГО НЕ ЧИНИТ, продуктовый код не трогает.
//
// ВОПРОС (решение FSC-D5 плана file-selection-command): может ли `wsService.send()` вернуть `true`,
// когда канал уже мёртв, но close-фрейма не было? И сколько живёт такое состояние?
//
// ПОЧЕМУ ЭТО НЕСУЩЕЕ. `ui/services/ws.ts:100` (с GCY1.4 — `HostKitCore/ui/ws/ws.ts`, `send`) —
// `if (socket === null || socket.readyState !== OPEN)
// return false`. Никакой другой проверки нет: `WebSocket.send()` сам по себе про доставку не говорит
// НИЧЕГО. Значит вся конструкция починки «проверить возврат send() и по нему отказать» держится на
// одном допущении — что `readyState` уходит из OPEN, как только канал сломался. Допущение надо
// ПРОВЕРИТЬ ЗАМЕРОМ, а не вывести из соседнего факта.
//
// КАК УСТРОЕН РАЗРЫВ. Между браузером и сервером песочницы ставится свой TCP-прокси. По команде он
// перестаёт перекладывать байты В ОБЕ СТОРОНЫ, но сокеты НЕ ЗАКРЫВАЕТ (ни FIN, ни RST) — это и есть
// «чёрная дыра». Байты от браузера прокси продолжает ВЫЧИТЫВАТЬ и выбрасывать: так ядро продолжает
// подтверждать их (ACK), и у TCP браузера нет ни одного признака беды. Это ровно то, что делает
// корпоративный прокси/NAT/VPN, потерявший состояние соединения, — честный, а не выдуманный случай.
// Заодно прокси считает БАЙТЫ, которые браузер протолкнул после разрыва: «send() вернул true» и
// «сервер получил» — два разных факта, и они здесь разведены.
//
// ЧЕМ МЕРЯЕТСЯ. Настоящий `wsService` берётся ИЗ СТРАНИЦЫ: плагин Gnaural кладёт его в
// app.provide(GNAURAL_WS_KEY) (GnauralCore/ui/plugin.ts:22), а туда попадает ровно синглтон из
// ui/services/ws.ts (ui/src/boot/module-plugins.ts:15). С GCY1.4 транспорт — `HostKitCore/ui/ws/ws.ts`,
// а в провайде лежит объект с ЕГО функциями и его `connectionState` плюс пара спектрограммы
// GnauralCore. Своей копии логики в пробе нет.
// `readyState`/`bufferedAmount` берутся с НАСТОЯЩЕГО WebSocket: init-скрипт подменяет глобальный
// WebSocket прозрачным наследником, который только запоминает экземпляры и штампует события.
//
// ФАКТ ДОСТАВКИ берётся с сервера: `ui-ws-handler.ts:213` печатает `[ui:ws] <тип>` на КАЖДОЕ
// сообщение, а песочница пишет вывод сервера в <sandboxDir>/server.log. Контроль до разрыва —
// audio_pause (он в логе отдельным словом), после разрыва — audio_stop.
//
// РЕЖИМЫ:
//   --mode=blackhole    (по умолчанию) чёрная дыра, наблюдение --observe мс, --repeats повторов
//   --mode=honest       КОНТРОЛЬ СТЕНДА: честный обрыв с FIN. Здесь send() ОБЯЗАН вернуть false;
//                       если не возвращает даже тут — врёт стенд, а не продукт
//   --mode=dead-backend чёрная дыра, а СЕРВЕР УБИТ (по записанному pid, средствами песочницы):
//                       бэкенда нет вовсе, а браузер об этом не узнаёт
//
// Запуск: node src/probe-fsc1-halfopen.ts [--mode=…] [--repeats=3] [--observe=150000] [--headed]
// (нужна прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { createServer, connect, type Server, type Socket } from "node:net"
import { statSync, openSync, readSync, closeSync } from "node:fs"

import { chromium, type Browser, type Page } from "playwright"

import { startSandboxServer } from "./sandbox.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const MODE = argOf("mode", "blackhole")
const REPEATS = Number(argOf("repeats", "3"))
const OBSERVE_MS = Number(argOf("observe", "150000"))
const SERVER_PORT = Number(argOf("server-port", "3391"))
const PROXY_PORT_BASE = Number(argOf("proxy-port", "3392"))

const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

// ── прокси ────────────────────────────────────────────────────────────────────────────────────

interface FrameCounts {
  text: number
  binary: number
  close: number
  ping: number
  pong: number
  continuation: number
  other: number
}

interface ProxyStats {
  /** Байты, которые браузер протолкнул в сокет ПОСЛЕ включения чёрной дыры (и которые выброшены). */
  bytesFromClientAfterBreak: number
  bytesFromClientTotal: number
  /** Опкоды кадров сервер→клиент за прогон: ping здесь и есть ответ «пингует ли сервер». */
  serverFrames: FrameCounts
  /** Кадры сервер→клиент ПОСЛЕ разрыва: сервер продолжает слать в пустоту (или молчит). */
  serverFramesAfterBreak: FrameCounts
  connections: number
}

interface ControlledProxy {
  readonly port: number
  readonly stats: ProxyStats
  blackhole(): void
  /** Честный обрыв: FIN клиенту и наверх. Контроль стенда. */
  finAll(): void
  close(): Promise<void>
}

const emptyFrames = (): FrameCounts => ({ text: 0, binary: 0, close: 0, ping: 0, pong: 0, continuation: 0, other: 0 })

const frameName = (aOpcode: number): keyof FrameCounts => {
  if (aOpcode === 0x0) return "continuation"
  if (aOpcode === 0x1) return "text"
  if (aOpcode === 0x2) return "binary"
  if (aOpcode === 0x8) return "close"
  if (aOpcode === 0x9) return "ping"
  if (aOpcode === 0xa) return "pong"
  return "other"
}

/**
 * Разбор потока сервер→клиент: сначала HTTP-ответ, после `\r\n\r\n` — кадры WebSocket. Кадры от
 * сервера НЕ маскируются, поэтому длина читается прямо. Нужен ровно для одного вопроса: шлёт ли
 * сервер ping'и (Bun с idleTimeout: 0 — решение по F-0026), то есть есть ли у клиента ХОТЬ ОДИН
 * источник знания о смерти канала.
 */
class ServerFrameScanner {
  buffer = Buffer.alloc(0)
  upgraded = false
  isWebSocket = false

  feed(aChunk: Buffer, aSink: (aKind: keyof FrameCounts) => void): void {
    this.buffer = this.buffer.length === 0 ? aChunk : Buffer.concat([this.buffer, aChunk])
    if (!this.upgraded) {
      const headEnd = this.buffer.indexOf("\r\n\r\n")
      if (headEnd < 0) {
        if (this.buffer.length > 64 * 1024) this.buffer = Buffer.alloc(0)
        return
      }
      const head = this.buffer.subarray(0, headEnd).toString("latin1")
      this.upgraded = true
      this.isWebSocket = head.startsWith("HTTP/1.1 101")
      if (!this.isWebSocket) {
        this.buffer = Buffer.alloc(0)
        return
      }
      this.buffer = this.buffer.subarray(headEnd + 4)
    }
    if (!this.isWebSocket) {
      this.buffer = Buffer.alloc(0)
      return
    }
    for (;;) {
      if (this.buffer.length < 2) return
      const opcode = this.buffer[0]! & 0x0f
      const masked = (this.buffer[1]! & 0x80) !== 0
      let length = this.buffer[1]! & 0x7f
      let offset = 2
      if (length === 126) {
        if (this.buffer.length < 4) return
        length = this.buffer.readUInt16BE(2)
        offset = 4
      } else if (length === 127) {
        if (this.buffer.length < 10) return
        length = Number(this.buffer.readBigUInt64BE(2))
        offset = 10
      }
      if (masked) offset += 4
      if (this.buffer.length < offset + length) return
      aSink(frameName(opcode))
      this.buffer = this.buffer.subarray(offset + length)
    }
  }
}

function startProxy(aPort: number, aTargetPort: number): Promise<ControlledProxy> {
  let blackholed = false
  const stats: ProxyStats = {
    bytesFromClientAfterBreak: 0,
    bytesFromClientTotal: 0,
    serverFrames: emptyFrames(),
    serverFramesAfterBreak: emptyFrames(),
    connections: 0,
  }
  const pairs: { client: Socket; upstream: Socket }[] = []

  const server: Server = createServer((aClient: Socket) => {
    stats.connections += 1
    aClient.setNoDelay(true)
    const upstream = connect({ host: "127.0.0.1", port: aTargetPort })
    upstream.setNoDelay(true)
    const scanner = new ServerFrameScanner()
    const pending: Buffer[] = []
    let upstreamReady = false
    pairs.push({ client: aClient, upstream })

    upstream.on("connect", () => {
      upstreamReady = true
      for (const chunk of pending.splice(0)) upstream.write(chunk)
    })
    aClient.on("data", (aChunk: Buffer) => {
      stats.bytesFromClientTotal += aChunk.length
      if (blackholed) {
        // ВЫЧИТЫВАЕМ И ВЫБРАСЫВАЕМ: ядро продолжает подтверждать байты, у TCP браузера нет ни
        // одного признака беды. Наверх не уходит ничего.
        stats.bytesFromClientAfterBreak += aChunk.length
        return
      }
      if (upstreamReady) upstream.write(aChunk)
      else pending.push(aChunk)
    })
    upstream.on("data", (aChunk: Buffer) => {
      scanner.feed(aChunk, (aKind) => {
        stats.serverFrames[aKind] += 1
        if (blackholed) stats.serverFramesAfterBreak[aKind] += 1
      })
      if (blackholed) return
      aClient.write(aChunk)
    })
    // Закрытия НЕ пробрасываются, пока стоит чёрная дыра: середина держит соединение открытым.
    aClient.on("close", () => {
      if (!blackholed) upstream.destroy()
    })
    upstream.on("close", () => {
      if (!blackholed) aClient.destroy()
    })
    aClient.on("error", () => undefined)
    upstream.on("error", () => undefined)
  })

  return new Promise((aResolve, aReject) => {
    server.on("error", aReject)
    server.listen(aPort, "127.0.0.1", () => {
      aResolve({
        port: aPort,
        stats,
        blackhole: () => {
          blackholed = true
        },
        finAll: () => {
          for (const pair of pairs) {
            pair.client.end()
            pair.upstream.end()
          }
        },
        close: async () => {
          for (const pair of pairs) {
            pair.client.destroy()
            pair.upstream.destroy()
          }
          await new Promise((aDone) => server.close(() => aDone(undefined)))
        },
      })
    })
  })
}

// ── чтение серверного лога срезом по офсету ──────────────────────────────────────────────────

const logSize = (aPath: string): number => {
  try {
    return statSync(aPath).size
  } catch {
    return 0
  }
}

/** Хвост лога от офсета, ТОЛЬКО завершённые строки (обрезанная дозапись иначе теряется навсегда). */
function logTail(aPath: string, aFrom: number): string[] {
  const size = logSize(aPath)
  if (size <= aFrom) return []
  const fd = openSync(aPath, "r")
  try {
    const buffer = Buffer.alloc(size - aFrom)
    readSync(fd, buffer, 0, buffer.length, aFrom)
    const text = buffer.toString("utf8")
    const lastNewline = text.lastIndexOf("\n")
    if (lastNewline < 0) return []
    return text.slice(0, lastNewline).split("\n").map((aLine) => aLine.replace(/\r$/u, ""))
  } finally {
    closeSync(fd)
  }
}

const countLines = (aLines: readonly string[], aNeedle: string): number =>
  aLines.filter((aLine) => aLine.includes(aNeedle)).length

// ── страница ──────────────────────────────────────────────────────────────────────────────────

const TRACE_INIT = `(() => {
  const native = window.WebSocket
  const store = { sockets: [], events: [] }
  window.__fsc = store
  class TracedWebSocket extends native {
    constructor(url, protocols) {
      super(url, protocols)
      const index = store.sockets.length
      store.sockets.push(this)
      const stamp = (kind) => store.events.push({ at: Date.now(), index: index, kind: kind, readyState: this.readyState })
      stamp('new')
      this.addEventListener('open', () => stamp('open'))
      this.addEventListener('close', (e) => store.events.push({ at: Date.now(), index: index, kind: 'close', readyState: this.readyState, code: e.code, wasClean: e.wasClean }))
      this.addEventListener('error', () => stamp('error'))
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface TraceEvent {
  at: number
  index: number
  kind: string
  readyState: number
  code?: number
}

interface Probe {
  readonly sendReturned: boolean | null
  readonly readyState: number | null
  readonly bufferedAmount: number | null
  readonly connectionState: string
  readonly socketCount: number
  readonly events: readonly TraceEvent[]
}

/** Настоящий wsService со страницы: app.provide(GNAURAL_WS_KEY, wsService) — синглтон из ws.ts. */
const PAGE_HELPERS = `
  const wsOf = () => {
    const root = document.querySelector('#q-app')
    const app = root && root.__vue_app__
    const provides = app && app._context && app._context.provides
    if (!provides) return null
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    return key ? provides[key] : null
  }
  const lastSocket = () => {
    const list = (window.__fsc && window.__fsc.sockets) || []
    return list.length === 0 ? null : list[list.length - 1]
  }
  const snapshot = (sent) => {
    const ws = wsOf()
    const sock = lastSocket()
    return {
      sendReturned: sent,
      readyState: sock ? sock.readyState : null,
      bufferedAmount: sock ? sock.bufferedAmount : null,
      connectionState: ws ? String(ws.connectionState.value) : '(нет сервиса)',
      socketCount: ((window.__fsc && window.__fsc.sockets) || []).length,
      events: ((window.__fsc && window.__fsc.events) || []).slice(),
    }
  }
`

async function readProbe(aPage: Page): Promise<Probe> {
  return (await aPage.evaluate(`(() => { ${PAGE_HELPERS} return snapshot(null) })()`)) as Probe
}

/** Шлём НАСТОЯЩИМ wsService.send и тут же снимаем состояние настоящего сокета. */
async function sendAndRead(aPage: Page, aType: string): Promise<Probe> {
  return (await aPage.evaluate(
    `(() => { ${PAGE_HELPERS}
      const ws = wsOf()
      const sent = ws ? ws.send({ type: ${JSON.stringify(aType)} }) : null
      return snapshot(sent)
    })()`,
  )) as Probe
}

const stateName = (aReadyState: number | null): string =>
  aReadyState === 0
    ? "CONNECTING"
    : aReadyState === 1
      ? "OPEN"
      : aReadyState === 2
        ? "CLOSING"
        : aReadyState === 3
          ? "CLOSED"
          : "(нет сокета)"

async function waitConnected(aPage: Page, aTimeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const probe = await readProbe(aPage)
    if (probe.connectionState === "connected" && probe.readyState === 1) return true
    if (Date.now() > deadline) return false
    await sleep(200)
  }
}

// ── прогон ────────────────────────────────────────────────────────────────────────────────────

interface RunResult {
  readonly repeat: number
  readonly sendTrueAtMs: number[]
  readonly sendFalseAtMs: number[]
  readonly openHeldMs: number
  readonly closeSeenAtMs: number | null
  readonly reconnectSeen: boolean
  readonly reconnectedAtMs: number | null
  readonly serverGotBefore: number
  readonly serverGotAfter: number
  readonly bytesPushedAfterBreak: number
  readonly serverPingsAfterBreak: number
}

/** Отметки опроса: густо в начале, дальше редеет. Для честного обрыва хватает первых секунд. */
const marksFor = (aMode: string, aObserveMs: number): number[] => {
  const dense = aMode === "honest"
    ? [0, 50, 100, 200, 350, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 7000, 10000, 15000, 20000, 30000]
    : [0, 100, 250, 500, 1000, 2000, 3000, 5000, 8000, 12000, 20000, 30000, 45000, 60000, 80000, 100000, 120000, 140000]
  const marks = dense.filter((aMark) => aMark < aObserveMs)
  marks.push(aObserveMs)
  return marks
}

const sandbox = await startSandboxServer({ port: SERVER_PORT })
const browser: Browser = await chromium.launch({ headless: !headed })
const results: RunResult[] = []
let sandboxStopped = false

try {
  say(`РЕЖИМ: ${MODE}; повторов ${REPEATS}; наблюдение ${OBSERVE_MS} мс`)
  say(`песочница: ${sandbox.sandboxDir}`)
  say(`лог сервера: ${sandbox.serverLogPath}`)
  say("")

  for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
    const proxyPort = PROXY_PORT_BASE + repeat
    const proxy = await startProxy(proxyPort, SERVER_PORT)
    const context = await browser.newContext()
    await context.addInitScript(TRACE_INIT)
    const page = await context.newPage()
    say(`── повтор ${repeat}: браузер → прокси :${proxyPort} → сервер :${SERVER_PORT}`)

    try {
      await page.goto(`http://127.0.0.1:${proxyPort}/#/audio`, { waitUntil: "load" })
      const connected = await waitConnected(page, 30_000)
      if (!connected) {
        const probe = await readProbe(page)
        info(`НЕ ПОДКЛЮЧИЛОСЬ: connectionState=${probe.connectionState}, readyState=${stateName(probe.readyState)}`)
        continue
      }
      info("сокет установлен, состояние connected")

      // КОНТРОЛЬ ЖИВОГО КАНАЛА: сообщение ДО разрыва обязано доехать до сервера и попасть в лог.
      const logBefore = logSize(sandbox.serverLogPath)
      const control = await sendAndRead(page, "audio_pause")
      await sleep(1000)
      const controlLines = logTail(sandbox.serverLogPath, logBefore)
      const serverGotBefore = countLines(controlLines, "[ui:ws] audio_pause")
      info(`контроль до разрыва: send()=${control.sendReturned}, сервер записал «[ui:ws] audio_pause» ${serverGotBefore} раз`)

      const logAtBreak = logSize(sandbox.serverLogPath)
      if (MODE === "honest") {
        proxy.finAll()
        info("ОБРЫВ: честный FIN в обе стороны (контроль стенда)")
      } else {
        proxy.blackhole()
        info("ОБРЫВ: чёрная дыра — байты не идут ни в одну сторону, сокеты НЕ закрыты")
        if (MODE === "dead-backend") {
          await sandbox.stop()
          sandboxStopped = true
          info("бэкенд УБИТ средствами песочницы (taskkill по записанному pid, всё дерево)")
        }
      }

      const breakAt = Date.now()
      const sendTrueAtMs: number[] = []
      const sendFalseAtMs: number[] = []
      let closeSeenAtMs: number | null = null
      let lastOpenAtMs = 0
      let reconnectSeen = false
      let reconnectedAtMs: number | null = null

      for (const mark of marksFor(MODE, OBSERVE_MS)) {
        const waitFor = breakAt + mark - Date.now()
        if (waitFor > 0) await sleep(waitFor)
        const probe = await sendAndRead(page, "audio_stop")
        const elapsed = Date.now() - breakAt
        if (probe.sendReturned === true) {
          sendTrueAtMs.push(elapsed)
          if (probe.readyState === 1) lastOpenAtMs = elapsed
        } else {
          sendFalseAtMs.push(elapsed)
        }
        if (closeSeenAtMs === null) {
          const closeEvent = probe.events.find((aEvent) => aEvent.kind === "close")
          if (closeEvent !== undefined) closeSeenAtMs = closeEvent.at - breakAt
        }
        if (probe.socketCount > 1) {
          reconnectSeen = true
          if (reconnectedAtMs === null && probe.connectionState === "connected") reconnectedAtMs = elapsed
        }
        info(
          `t=${String(elapsed).padStart(6)} мс  send()=${String(probe.sendReturned).padStart(5)}  readyState=${stateName(probe.readyState).padEnd(10)}` +
            `  buffered=${probe.bufferedAmount}  connectionState=${probe.connectionState}  сокетов=${probe.socketCount}`,
        )
      }

      await sleep(1500)
      const serverGotAfter = sandboxStopped
        ? -1
        : countLines(logTail(sandbox.serverLogPath, logAtBreak), "[ui:ws] audio_stop")

      results.push({
        repeat,
        sendTrueAtMs,
        sendFalseAtMs,
        openHeldMs: lastOpenAtMs,
        closeSeenAtMs,
        reconnectSeen,
        reconnectedAtMs,
        serverGotBefore,
        serverGotAfter,
        bytesPushedAfterBreak: proxy.stats.bytesFromClientAfterBreak,
        serverPingsAfterBreak: proxy.stats.serverFramesAfterBreak.ping,
      })

      say("")
      info(`ИТОГ повтора ${repeat}:`)
      info(`  send() вернул true на отметках, мс: ${sendTrueAtMs.join(", ") || "(ни разу)"}`)
      info(`  send() вернул false на отметках, мс: ${sendFalseAtMs.join(", ") || "(ни разу)"}`)
      info(`  сервер получил audio_stop после разрыва: ${serverGotAfter} (попыток ${sendTrueAtMs.length + sendFalseAtMs.length})`)
      info(`  браузер протолкнул в сокет после разрыва: ${proxy.stats.bytesFromClientAfterBreak} байт (все выброшены прокси)`)
      info(`  событие close на сокете: ${closeSeenAtMs === null ? "НЕ НАСТУПИЛО" : `${closeSeenAtMs} мс`}`)
      info(`  переподключение (второй сокет): ${reconnectSeen ? `было${reconnectedAtMs === null ? "" : `, connected на ${reconnectedAtMs} мс`}` : "НЕ БЫЛО"}`)
      info(`  кадры сервер→клиент за прогон: ${JSON.stringify(proxy.stats.serverFrames)}`)
      info(`  из них после разрыва: ${JSON.stringify(proxy.stats.serverFramesAfterBreak)}`)
      say("")
    } finally {
      await context.close().catch(() => undefined)
      await proxy.close()
    }
  }

  say("══ СВОДКА ══")
  for (const result of results) {
    say(
      `повтор ${result.repeat}: OPEN держался ≥${result.openHeldMs} мс; send()=true ${result.sendTrueAtMs.length} раз, ` +
        `=false ${result.sendFalseAtMs.length} раз; сервер получил ${result.serverGotAfter}; ` +
        `протолкнуто ${result.bytesPushedAfterBreak} байт; ` +
        `close ${result.closeSeenAtMs === null ? "не наступил" : `на ${result.closeSeenAtMs} мс`}; ` +
        `переподключение ${result.reconnectSeen ? `было (${result.reconnectedAtMs} мс)` : "не было"}; ` +
        `ping от сервера после разрыва ${result.serverPingsAfterBreak}`,
    )
  }
} finally {
  await browser.close().catch(() => undefined)
  if (!sandboxStopped) await sandbox.stop()
}

process.exit(0)
