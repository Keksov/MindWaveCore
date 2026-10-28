// ПРОБА FSC1.2 + FSC1.3 — окно разрыва, судьба движка и F-0045 ЖИВЬЁМ ПО DOM.
// НИЧЕГО НЕ ЧИНИТ, продуктовый код не трогает.
//
// РЕЖИМЫ:
//   --mode=engine-survives  FSC1.2 п.1. Играет файл A, UI-сокет ЗАКРЫВАЕТСЯ (вкладку закрыли).
//       Продолжает ли Gnaural.exe звучать? Признаков два, и берутся оба: (1) второй сокет получает
//       от handleUiOpen снимок `playing` со СТАРЫМ filePath и позиция в нём РАСТЁТ; (2) процесс
//       Gnaural.exe с ЗАПИСАННЫМ pid и временем запуска жив. Ничего по имени не убивается.
//   --mode=reconnect        FSC1.2 п.2. Реальная длительность окна разрыва при ЖИВОМ сервере:
//       (а) честный close (сервер моргнул) — сколько до восстановления и сколько попыток;
//       (б) F5 — от начала загрузки страницы до `open` и отдельно до первого `audio_status`.
//   --mode=f0045            FSC1.3. F-0045 в браузере, вердикт по ТЕЛУ редактора (FSC-D7).
//
// ГЛАВНОЕ ЧИСЛО FSC1.3 — ширина окна «UI готов → первый снимок». Она меряется в режиме reconnect
// на ЗДОРОВОМ сервере (никаких помех) и говорит, попадает ли туда живой человеческий жест.
//
// ЧЕСТНОЕ РАСШИРЕНИЕ ОКНА. Если здоровое окно окажется в единицы-десятки миллисекунд, живьём
// F-0045 достижима только там, где первый снимок ОПАЗДЫВАЕТ. Такое бывает: страница уже поднялась
// (файлы отдал кэш браузера или сервер по HTTP), а вебсокет ещё не подключился — сервер
// перезапускается, канал заблокирован, переподключение сидит в задержке 1-2-4-8-10 с. Стенд
// воспроизводит именно это: свой TCP-прокси пропускает ВЕСЬ HTTP (страница грузится, расписание
// по /api/audio/schedule приходит, выбор файла работает полностью) и придерживает ТОЛЬКО
// апгрейд на /ws/ui. Ни одна строчка продукта при этом не меняется.
//
// ВЕРДИКТ ПО ТЕЛУ, А НЕ ПО НАДПИСИ (QA-I47, FSC-D7): надпись на кнопке «Текущий файл» читает
// selectedPath и зеленеет ДАЖЕ НА ДЕФЕКТЕ. Смотрим заголовки дорожек; надпись снимается КОНТРОЛЕМ,
// и их РАСХОЖДЕНИЕ и есть находка.
//
// СБРОС ЯВНО ПЕРЕД КАЖДОЙ ПРОВЕРКОЙ: проверка после действия ничего не стоит, если ожидаемое было
// истинным и до него. Различимость A и B проверяется ДО первого переключения.
//
// Фикстуры свои, по 600 с — чтобы «переключилось» не оказалось «доиграло» (урок ложно-зелёного
// замка F-0041).
//
// Запуск: node src/probe-fsc1-window.ts --mode=… [--repeats=3] [--headed]
// (нужна прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { execFileSync } from "node:child_process"
import { createServer, connect, type Server, type Socket } from "node:net"
import { writeFile } from "node:fs/promises"
import { statSync, openSync, readSync, closeSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type BrowserContext, type Page } from "playwright"

import {
  describeEditorStrip,
  EDITOR_TAB_STRIP_SELECTOR,
  pickRecentFile,
  selectedFileLabel,
  tracksPanel,
  TRACKS_PANEL_SELECTOR,
} from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const MODE = argOf("mode", "reconnect")
const REPEATS = Number(argOf("repeats", "3"))
const SERVER_PORT = Number(argOf("server-port", "3395"))
const PROXY_PORT = Number(argOf("proxy-port", "3396"))
/** Насколько придерживается вебсокет в режиме f0045 — «сервер ещё не ответил». */
const WS_HOLD_MS = Number(argOf("hold", "12000"))
const SCHEDULE_SEC = 600

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

// ── фикстуры (свои, 600 с) ────────────────────────────────────────────────────────────────────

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
  <author>uitest FSC1</author>
  <schedule_description>FSC1: фикстура пробы (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

// ── прокси с придержкой ТОЛЬКО вебсокета ─────────────────────────────────────────────────────

type WsMode = "pass" | "hold" | "refuse"

interface HoldingProxy {
  readonly port: number
  setWsMode(aMode: WsMode): void
  /** Сколько апгрейдов на /ws/ui прокси увидел (считаются попытки переподключения). */
  wsAttempts(): number
  /** Моменты (Date.now) каждой попытки апгрейда — по ним видна лестница задержек 1-2-4-8-10 с. */
  wsAttemptTimes(): number[]
  /**
   * ЧЁРНАЯ ДЫРА на УЖЕ УСТАНОВЛЕННЫХ соединениях: байты не перекладываются ни в одну сторону,
   * сокеты НЕ закрываются (ни FIN, ни RST), от клиента байты вычитываются и выбрасываются — чтобы
   * ядро продолжало их подтверждать. Ровно то состояние, что измерено в FSC1.1.
   */
  blackholeEstablished(): void
  /** Сколько байт браузер протолкнул в чёрную дыру. */
  bytesIntoBlackhole(): number
  finAll(): void
  close(): Promise<void>
}

function startHoldingProxy(aPort: number, aTargetPort: number): Promise<HoldingProxy> {
  let wsMode: WsMode = "pass"
  let attempts = 0
  let blackholed = false
  let blackholeBytes = 0
  const attemptTimes: number[] = []
  const held: { client: Socket; buffered: Buffer[] }[] = []
  const live: { client: Socket; upstream: Socket }[] = []

  const attach = (aClient: Socket, aBuffered: readonly Buffer[]): void => {
    const upstream = connect({ host: "127.0.0.1", port: aTargetPort })
    upstream.setNoDelay(true)
    live.push({ client: aClient, upstream })
    let ready = false
    const pending: Buffer[] = [...aBuffered]
    upstream.on("connect", () => {
      ready = true
      for (const chunk of pending.splice(0)) upstream.write(chunk)
    })
    aClient.on("data", (aChunk: Buffer) => {
      if (blackholed) {
        blackholeBytes += aChunk.length
        return
      }
      if (ready) upstream.write(aChunk)
      else pending.push(aChunk)
    })
    upstream.on("data", (aChunk: Buffer) => {
      if (blackholed) return
      aClient.write(aChunk)
    })
    aClient.on("close", () => {
      if (!blackholed) upstream.destroy()
    })
    upstream.on("close", () => {
      if (!blackholed) aClient.destroy()
    })
    upstream.on("error", () => undefined)
  }

  const server: Server = createServer((aClient: Socket) => {
    aClient.setNoDelay(true)
    aClient.on("error", () => undefined)
    let head = Buffer.alloc(0)
    let decided = false
    const onFirstData = (aChunk: Buffer): void => {
      if (decided) return
      head = Buffer.concat([head, aChunk])
      const end = head.indexOf("\r\n\r\n")
      if (end < 0 && head.length < 64 * 1024) return
      decided = true
      aClient.off("data", onFirstData)
      const text = head.subarray(0, Math.max(end, 0)).toString("latin1").toLowerCase()
      const isWsUpgrade = text.includes("upgrade: websocket") || text.includes("get /ws/ui")
      if (!isWsUpgrade) {
        attach(aClient, [head])
        return
      }
      attempts += 1
      attemptTimes.push(Date.now())
      if (wsMode === "pass") {
        attach(aClient, [head])
        return
      }
      if (wsMode === "refuse") {
        // Обрыв БЕЗ ответа: браузер получит error → close, и ws.ts запланирует переподключение.
        aClient.destroy()
        return
      }
      held.push({ client: aClient, buffered: [head] })
    }
    aClient.on("data", onFirstData)
  })

  return new Promise((aResolve, aReject) => {
    server.on("error", aReject)
    server.listen(aPort, "127.0.0.1", () => {
      aResolve({
        port: aPort,
        setWsMode: (aMode: WsMode) => {
          wsMode = aMode
          if (aMode === "pass") {
            for (const entry of held.splice(0)) {
              if (!entry.client.destroyed) attach(entry.client, entry.buffered)
            }
          }
        },
        wsAttempts: () => attempts,
        wsAttemptTimes: () => [...attemptTimes],
        blackholeEstablished: () => {
          blackholed = true
        },
        bytesIntoBlackhole: () => blackholeBytes,
        finAll: () => {
          for (const pair of live) {
            pair.client.end()
            pair.upstream.end()
          }
        },
        close: async () => {
          for (const entry of held.splice(0)) entry.client.destroy()
          for (const pair of live) {
            pair.client.destroy()
            pair.upstream.destroy()
          }
          await new Promise((aDone) => server.close(() => aDone(undefined)))
        },
      })
    })
  })
}

// ── лог сервера срезом по офсету ──────────────────────────────────────────────────────────────

const logSize = (aPath: string): number => {
  try {
    return statSync(aPath).size
  } catch {
    return 0
  }
}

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

// ── процессы движка: ТОЛЬКО наблюдение, ничего не убиваем ─────────────────────────────────────

interface EngineProcess {
  readonly pid: number
  readonly startedAt: string
}

function listGnauralProcesses(): EngineProcess[] {
  try {
    const out = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Process -Filter \"Name='Gnaural.exe'\" | Select-Object ProcessId,@{n='Started';e={$_.CreationDate.ToString('o')}} | ConvertTo-Json -Compress",
      ],
      { encoding: "utf8", timeout: 20_000 },
    ).trim()
    if (out === "") return []
    const parsed = JSON.parse(out) as unknown
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    return rows.map((aRow) => {
      const row = aRow as { ProcessId: number; Started: string }
      return { pid: row.ProcessId, startedAt: row.Started }
    })
  } catch {
    return []
  }
}

// ── страница ──────────────────────────────────────────────────────────────────────────────────

const TRACE_INIT = `(() => {
  const native = window.WebSocket
  const store = { sockets: [], events: [], messages: [], uiReadyAt: null, bodyReadyAt: null }
  window.__fsc = store
  class TracedWebSocket extends native {
    constructor(url, protocols) {
      super(url, protocols)
      const index = store.sockets.length
      store.sockets.push(this)
      const stamp = (kind) => store.events.push({ t: performance.now(), index: index, kind: kind })
      stamp('new')
      this.addEventListener('open', () => stamp('open'))
      this.addEventListener('close', () => stamp('close'))
      this.addEventListener('error', () => stamp('error'))
      this.addEventListener('message', (e) => {
        if (store.messages.length >= 400) return
        var type = '?'
        try { type = JSON.parse(String(e.data)).type } catch (err) { type = '(не json)' }
        store.messages.push({ t: performance.now(), index: index, type: type })
      })
    }
  }
  window.WebSocket = TracedWebSocket
  // Когда интерфейс становится годным для ЖЕСТА: в DOM появилась полоса вкладок (ET3.3; прежде —
  // кнопка «Текущий файл»). Дорожки ищутся внутри панели дорожек (ET-D11).
  const look = () => {
    if (store.uiReadyAt === null && document.querySelector('${EDITOR_TAB_STRIP_SELECTOR}') !== null) {
      store.uiReadyAt = performance.now()
    }
    if (store.bodyReadyAt === null && document.querySelector('${TRACKS_PANEL_SELECTOR} .tracks-panel__gtrack-header') !== null) {
      store.bodyReadyAt = performance.now()
    }
  }
  const observe = () => {
    look()
    new MutationObserver(look).observe(document.documentElement, { subtree: true, childList: true })
  }
  if (document.documentElement) observe()
  else document.addEventListener('DOMContentLoaded', observe)
})()`

interface Timings {
  readonly uiReadyAt: number | null
  readonly bodyReadyAt: number | null
  readonly events: readonly { t: number; index: number; kind: string }[]
  readonly messages: readonly { t: number; index: number; type: string }[]
}

const readTimings = async (aPage: Page): Promise<Timings> =>
  (await aPage.evaluate(`(() => {
    const s = window.__fsc || {}
    return { uiReadyAt: s.uiReadyAt ?? null, bodyReadyAt: s.bodyReadyAt ?? null, events: (s.events||[]).slice(), messages: (s.messages||[]).slice() }
  })()`)) as Timings

interface StoreView {
  readonly displayFilePath: string | null
  readonly selectedPath: string | null
  readonly activeFilePath: string | null
  readonly remoteTransportState: string
  readonly canStop: boolean
  readonly positionSec: number
  readonly lastError: string | null
}

const storeView = async (aPage: Page): Promise<StoreView> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const store = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
      ? root.__vue_app__.config.globalProperties.$pinia._s.get('audio') : undefined
    if (!store) return { displayFilePath: null, selectedPath: null, activeFilePath: null, remoteTransportState: '(нет стора)', canStop: false, positionSec: -1, lastError: null }
    return {
      displayFilePath: store.displayFilePath ?? null,
      selectedPath: store.selectedPath ?? null,
      activeFilePath: store.activeFilePath ?? null,
      remoteTransportState: String(store.remoteTransportState),
      canStop: store.canStop === true,
      positionSec: Number(store.positionSec),
      lastError: store.lastError ?? null,
    }
  })()`)) as StoreView

/** ТЕЛО РЕДАКТОРА: заголовки дорожек. Ничто здесь не читает selectedPath. */
const laneTitles = async (aPage: Page): Promise<string[]> =>
  // ET-D11: запрос — внутри панели дорожек, не по документу.
  (await aPage.evaluate(`[...(document.querySelector(${JSON.stringify(TRACKS_PANEL_SELECTOR)})?.querySelectorAll('.tracks-panel__gtrack-header:not(.tracks-panel__overall-header) .tracks-panel__gtrack-header-title') ?? [])].map((e) => (e.textContent||'').trim()).filter((t) => t !== '')`)) as string[]

/**
 * Бывшая надпись «Текущий файл» = выбор пользователя (audio.selectedPath, ET3.3); её переосмысление
 * под вкладки — ET3.4. Только КОНТРОЛЬ, вердикта о показанном файле не выносит.
 */
const dropdownLabel = async (aPage: Page): Promise<string> => await selectedFileLabel(aPage)

const same = (aLeft: readonly string[], aRight: readonly string[]): boolean =>
  aLeft.length === aRight.length && aLeft.every((aItem, aIndex) => aItem === aRight[aIndex])

const show = (aTitles: readonly string[]): string =>
  aTitles.length === 0 ? "(нет дорожек)" : `${aTitles.length} шт.: ${aTitles.join(" | ")}`

async function waitUntil<T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aTimeoutMs: number, aPollMs = 100): Promise<{ value: T; ok: boolean; ms: number }> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await sleep(aPollMs)
  }
}

/** НАСТОЯЩИЙ жест владельца (ET3.3): раскрыть «+» в полосе вкладок и щёлкнуть недавний файл. */
const pickFromDropdown = pickRecentFile

const transportButton = (aPage: Page, aIcon: string) =>
  aPage.locator(`.gnaural-transport-controls button:has(i:text-is("${aIcon}"))`).first()

/** Предзагрузка фикстуры ТЕМ ЖЕ действием стора, что и диалог открытия (как в app-driver). */
async function preload(aPage: Page, aPath: string): Promise<void> {
  const result = await aPage.evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const get = () => {
      const root = document.querySelector('#q-app')
      const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
      return pinia ? pinia._s.get('audio') : undefined
    }
    let store
    const deadline = Date.now() + 20000
    while (!store && Date.now() < deadline) { store = get(); if (!store) await sleep(200) }
    if (!store) return 'нет стора'
    store.selectExternalPath(${JSON.stringify(aPath)}, 'gnaural')
    const d2 = Date.now() + 20000
    while (Date.now() < d2) { if (store.displayFilePath === ${JSON.stringify(aPath)}) return 'ok'; await sleep(150) }
    return 'таймаут: displayFilePath=' + store.displayFilePath
  })()`)
  if (result !== "ok") throw new Error(`предзагрузка ${aPath} не удалась: ${String(result)}`)
}

// ── прогон ────────────────────────────────────────────────────────────────────────────────────

const sandboxDir = join(tmpdir(), "mindwave-uitest", `fsc1-window-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "fsc1-alpha.gnaural")
const fixtureB = join(sandbox.filesDir, "fsc1-beta.gnaural")
await writeFile(fixtureA, scheduleXml("FSC1 ALPHA", ["FSC1 ALPHA ODIN", "FSC1 ALPHA DVA"]), "utf8")
await writeFile(fixtureB, scheduleXml("FSC1 BETA", ["FSC1 BETA RAZ", "FSC1 BETA DVA", "FSC1 BETA TRI"]), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
let proxy: HoldingProxy | null = null

try {
  say(`РЕЖИМ: ${MODE}; повторов ${REPEATS}`)
  say(`песочница: ${sandbox.sandboxDir}`)
  say(`файл A: ${fixtureA}`)
  say(`файл B: ${fixtureB}`)
  say("")

  // ═══ FSC1.2 п.1 — движок переживает закрытие UI-сокета ═══════════════════════════════════════
  if (MODE === "engine-survives") {
    const before = listGnauralProcesses()
    info(`Gnaural.exe до старта: ${before.length === 0 ? "нет" : before.map((aP) => `pid ${aP.pid} (${aP.startedAt})`).join(", ")}`)

    const context: BrowserContext = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
    await context.addInitScript(TRACE_INIT)
    const page = await context.newPage()
    await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
    await preload(page, fixtureA)
    await tracksPanel(page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
    const titlesA = (await waitUntil(() => laneTitles(page), (aT) => aT.length > 0, 90_000)).value
    info(`дорожки A: ${show(titlesA)}`)

    await transportButton(page, "play_arrow").click({ timeout: 30_000 })
    const playing = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", 90_000)
    check("предусловие: движок дошёл до playing", playing.ok, `за ${playing.ms} мс, состояние ${playing.value.remoteTransportState}`)
    if (!playing.ok) throw new Error("движок не запустился — о FSC1.2 этот прогон не говорит ничего")

    // Новых процессов Gnaural.exe бывает ДВА: короткоживущий `--dump-schedule` (сервер им разбирает
    // расписание) и собственно проигрыватель. Поэтому «наш» — не «единственный новый», а тот из
    // новых, что ещё жив к моменту, когда транспорт уже в playing. Ничего по имени не убивается —
    // только наблюдение; список нужен ровно чтобы записать pid и время запуска.
    const beforePids = new Set(before.map((aP) => aP.pid))
    const settled = await waitUntil(
      async () => listGnauralProcesses().filter((aP) => !beforePids.has(aP.pid)),
      (aList) => aList.length >= 1,
      15_000,
      300,
    )
    const ours = settled.value
    check("новый Gnaural.exe появился и записан", ours.length >= 1, ours.map((aP) => `pid ${aP.pid} (${aP.startedAt})`).join(", ") || "не найден")
    info(`новых процессов Gnaural.exe: ${ours.length} — ${ours.map((aP) => `pid ${aP.pid}`).join(", ")} (короткоживущий --dump-schedule среди них ожидаем)`)

    const posBefore = (await storeView(page)).positionSec
    info(`позиция до закрытия сокета: ${posBefore} с`)

    // ЗАКРЫВАЕМ UI-СОКЕТ, как это делает закрытие вкладки.
    const logAt = logSize(sandbox.serverLogPath)
    await context.close()
    info("вкладка (весь контекст браузера) закрыта — UI-сокет закрыт")
    await sleep(6000)

    // Второй сокет: снимок от handleUiOpen — это и есть ответ сервера про живую сессию.
    const context2 = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
    await context2.addInitScript(TRACE_INIT)
    const page2 = await context2.newPage()
    await page2.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
    const snap = await waitUntil(() => storeView(page2), (aV) => aV.remoteTransportState !== "(нет стора)", 30_000)
    info(`снимок второго сокета: transport=${snap.value.remoteTransportState}, activeFilePath=${snap.value.activeFilePath}, позиция=${snap.value.positionSec} с`)
    check(
      "ПРИЗНАК 1: сервер отдаёт новому сокету playing со СТАРЫМ файлом",
      snap.value.remoteTransportState === "playing" && snap.value.activeFilePath === fixtureA,
      `transport=${snap.value.remoteTransportState}, file=${snap.value.activeFilePath}`,
    )
    const grow = await waitUntil(() => storeView(page2), (aV) => aV.positionSec > snap.value.positionSec + 1.0, 20_000)
    check("ПРИЗНАК 1б: позиция РАСТЁТ (движок действительно играет)", grow.ok, `${snap.value.positionSec} → ${grow.value.positionSec} с за ${grow.ms} мс`)

    const alive = listGnauralProcesses()
    const survivors = ours.filter((aP) => alive.some((aQ) => aQ.pid === aP.pid && aQ.startedAt === aP.startedAt))
    check(
      "ПРИЗНАК 2: процесс движка (записанный pid + время запуска) ЖИВ после закрытия вкладки",
      survivors.length >= 1,
      `записаны ${ours.map((aP) => aP.pid).join(", ")}; живы из них: ${survivors.map((aP) => `${aP.pid} (${aP.startedAt})`).join(", ") || "ни одного"}`,
    )

    const tail = logTail(sandbox.serverLogPath, logAt)
    info(`строк лога сервера после закрытия вкладки: ${tail.length}; audio_stop среди них: ${tail.filter((aL) => aL.includes("[ui:ws] audio_stop")).length}`)
    await context2.close()
  }

  // ═══ FSC1.2 п.2 — реальное окно разрыва ══════════════════════════════════════════════════════
  if (MODE === "reconnect") {
    proxy = await startHoldingProxy(PROXY_PORT, SERVER_PORT)
    const base = `http://127.0.0.1:${PROXY_PORT}`

    // (б) F5 на ЗДОРОВОМ сервере — главное число FSC1.3.
    say("── (б) F5 при здоровом сервере: от начала загрузки до open и до первого audio_status")
    for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
      const context = await browser.newContext()
      await context.addInitScript(TRACE_INIT)
      const page = await context.newPage()
      await page.goto(`${base}/#/audio`, { waitUntil: "load" })
      await sleep(2500)
      await page.reload({ waitUntil: "load" })
      await waitUntil(async () => (await readTimings(page)).messages.some((aM) => aM.type === "audio_status"), (aOk) => aOk, 30_000, 50)
      await waitUntil(async () => (await readTimings(page)).uiReadyAt !== null, (aOk) => aOk, 30_000, 50)
      const timings = await readTimings(page)
      const open = timings.events.find((aE) => aE.kind === "open")
      const status = timings.messages.find((aM) => aM.type === "audio_status")
      const uiReady = timings.uiReadyAt
      const bodyReady = timings.bodyReadyAt
      info(
        `повтор ${repeat}: ws.open ${open === undefined ? "нет" : `${open.t.toFixed(0)} мс`}; ` +
          `первый audio_status ${status === undefined ? "нет" : `${status.t.toFixed(0)} мс`}; ` +
          `полоса вкладок в DOM: ${uiReady === null ? "нет" : `${uiReady.toFixed(0)} мс`}; ` +
          `дорожки в DOM ${bodyReady === null ? "нет" : `${bodyReady.toFixed(0)} мс`}`,
      )
      if (status !== undefined && uiReady !== null) {
        info(`  → ОКНО «UI готов → первый снимок» = ${(status.t - uiReady).toFixed(0)} мс (отрицательное = снимок пришёл РАНЬШЕ, чем интерфейс)`)
      }
      await context.close()
    }

    // (а) честный close при живом сервере: сколько до восстановления и сколько попыток.
    say("")
    say("── (а) честный обрыв (сервер моргнул): до восстановления сокета и до первого снимка")
    for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
      const context = await browser.newContext()
      await context.addInitScript(TRACE_INIT)
      const page = await context.newPage()
      await page.goto(`${base}/#/audio`, { waitUntil: "load" })
      await waitUntil(async () => (await readTimings(page)).events.some((aE) => aE.kind === "open"), (aOk) => aOk, 30_000, 50)
      await sleep(2000)
      const attemptsBefore = proxy.wsAttempts()
      const breakAt = Date.now()
      const beforeCount = (await readTimings(page)).messages.length
      proxy.finAll()
      const restored = await waitUntil(
        async () => await readTimings(page),
        (aT) => aT.events.filter((aE) => aE.kind === "open").length >= 2,
        60_000,
        25,
      )
      const wallToOpen = Date.now() - breakAt
      const afterStatus = await waitUntil(
        async () => await readTimings(page),
        (aT) => aT.messages.slice(beforeCount).some((aM) => aM.type === "audio_status"),
        60_000,
        25,
      )
      const wallToStatus = Date.now() - breakAt
      info(
        `повтор ${repeat}: до восстановленного open ${wallToOpen} мс (${restored.ok ? "восстановился" : "НЕ восстановился"}); ` +
          `до первого снимка после обрыва ${afterStatus.ok ? `${wallToStatus} мс` : "не пришёл"}; ` +
          `попыток апгрейда через прокси ${proxy.wsAttempts() - attemptsBefore}`,
      )
      await context.close()
    }
  }

  // ═══ FSC1.2 п.2в — ЛЕСТНИЦА ПЕРЕПОДКЛЮЧЕНИЯ: настоящее человеческое окно ═════════════════════
  // Сервер ЖИВ по HTTP (страница грузится, расписание отдаётся), а апгрейд на /ws/ui отвергается —
  // так выглядит перезапуск сервера при уже закэшированных файлах страницы. Смотрим ДВЕ вещи:
  // как ложатся задержки 1-2-4-8-10 с на самом деле, и что всё это время видит пользователь.
  if (MODE === "backoff") {
    proxy = await startHoldingProxy(PROXY_PORT, SERVER_PORT)
    const base = `http://127.0.0.1:${PROXY_PORT}`
    const observeMs = Number(argOf("observe", "40000"))
    for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
      proxy.setWsMode("refuse")
      const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
      await context.addInitScript(TRACE_INIT)
      const page = await context.newPage()
      const attemptsBefore = proxy.wsAttemptTimes().length
      const startedAt = Date.now()
      await page.goto(`${base}/#/audio`, { waitUntil: "load" })
      await page.locator(EDITOR_TAB_STRIP_SELECTOR).first().waitFor({ timeout: 60_000 })
      const uiAt = Date.now() - startedAt
      const during = await storeView(page)
      // Работает ли выбор файла, пока вебсокета нет: расписание идёт по HTTP, не по сокету.
      await preload(page, fixtureA)
      const bodyOk = await waitUntil(() => laneTitles(page), (aT) => aT.length > 0, 60_000)
      const pickedAt = Date.now() - startedAt
      await sleep(Math.max(0, observeMs - (Date.now() - startedAt)))
      const times = proxy.wsAttemptTimes().slice(attemptsBefore)
      const ladder = times.map((aT, aI) => (aI === 0 ? `${aT - startedAt}` : `+${aT - times[aI - 1]!}`)).join(" / ")
      info(
        `повтор ${repeat}: за ${observeMs} мс попыток апгрейда ${times.length}; лестница (мс от старта / шаг): ${ladder}`,
      )
      info(
        `  интерфейс годен для жеста на ${uiAt} мс; стор в этот момент: transport=${during.remoteTransportState}, canStop=${during.canStop};` +
          ` выбор файла по HTTP сработал на ${pickedAt} мс (${bodyOk.ok ? `тело = ${show(bodyOk.value)}` : "тела нет"})`,
      )
      proxy.setWsMode("pass")
      const gotStatus = await waitUntil(
        async () => await readTimings(page),
        (aT) => aT.messages.some((aM) => aM.type === "audio_status"),
        30_000,
        25,
      )
      info(`  после отпускания вебсокета первый audio_status пришёл за ${gotStatus.ms} мс`)
      await context.close()
    }
  }

  // ═══ F-0043 ЖИВЬЁМ ПО DOM НА ПОЛУОТКРЫТОМ СОКЕТЕ ═════════════════════════════════════════════
  // Дожим к FSC1.1: там мерился транспорт (возврат send() и доставка), здесь — что видит человек.
  // Отличие от случая «socket === null», на котором мерили в SSW3.1: тут send() возвращает true,
  // поэтому setClientError НЕ зовётся вовсе — отказа не «немой», его НЕТ. Проверяется замером.
  // Живость движка читается ВТОРЫМ окном, подключённым к серверу НАПРЯМУЮ, мимо прокси.
  if (MODE === "f0043") {
    proxy = await startHoldingProxy(PROXY_PORT, SERVER_PORT)
    const base = `http://127.0.0.1:${PROXY_PORT}`
    const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
    await context.addInitScript(TRACE_INIT)
    const page = await context.newPage()
    await page.goto(`${base}/#/audio`, { waitUntil: "load" })

    await preload(page, fixtureB)
    await tracksPanel(page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
    const titlesB = (await waitUntil(() => laneTitles(page), (aT) => aT.length > 0, 90_000)).value
    await preload(page, fixtureA)
    const titlesA = (await waitUntil(() => laneTitles(page), (aT) => aT.length > 0 && !same(aT, titlesB), 90_000)).value
    check("предусловие: тела A и B различимы", !same(titlesA, titlesB), `A = ${show(titlesA)}; B = ${show(titlesB)}`)

    await transportButton(page, "play_arrow").click({ timeout: 30_000 })
    const playing = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", 90_000)
    check("предусловие: играет A", playing.ok, `за ${playing.ms} мс, transport=${playing.value.remoteTransportState}`)
    if (!playing.ok) throw new Error("движок не запустился — о F-0043 этот прогон не говорит ничего")
    const bodyBefore = await laneTitles(page)
    check("предусловие (СБРОС): тело редактора показывает A", same(bodyBefore, titlesA), show(bodyBefore))

    // СБРОС ОЖИДАЕМОГО: гасим ошибку явно, иначе «ошибки нет» ничего не значило бы.
    await page.evaluate(`(() => {
      const root = document.querySelector('#q-app')
      const s = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
        ? root.__vue_app__.config.globalProperties.$pinia._s.get('audio') : undefined
      if (s) s.setClientError('ЗАГЛУШКА ПЕРЕД ЗАМЕРОМ')
    })()`)
    const seeded = await storeView(page)
    check("СБРОС: перед разрывом в lastError лежит заглушка", seeded.lastError === "ЗАГЛУШКА ПЕРЕД ЗАМЕРОМ", String(seeded.lastError))

    const logAt = logSize(sandbox.serverLogPath)
    proxy.blackholeEstablished()
    info("ОБРЫВ: полуоткрытый сокет — байты не идут, сокеты НЕ закрыты (как в FSC1.1)")
    await sleep(1500)
    const afterBreak = await storeView(page)
    const conn = await page.evaluate(`(() => {
      const root = document.querySelector('#q-app')
      const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
      if (!provides) return '(нет)'
      const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
      return key ? String(provides[key].connectionState.value) : '(нет)'
    })()`)
    check("на полуоткрытом сокете интерфейс всё ещё считает связь живой", conn === "connected", `connectionState=${String(conn)}`)
    info(`состояние до жеста: transport=${afterBreak.remoteTransportState}, canStop=${afterBreak.canStop}, lastError=${afterBreak.lastError}`)

    // НАСТОЯЩИЙ ЖЕСТ: выбрать B из списка «Текущий файл».
    await pickFromDropdown(page, fixtureB)
    await sleep(2500)
    const afterPick = await storeView(page)
    const bodyAfter = await laneTitles(page)
    const labelAfter = await dropdownLabel(page)
    const tail = logTail(sandbox.serverLogPath, logAt)

    say("")
    info(`ПОСЛЕ выбора B: тело = ${show(bodyAfter)}`)
    info(`ПОСЛЕ выбора B: display=${afterPick.displayFilePath}`)
    info(`ПОСЛЕ выбора B: selected=${afterPick.selectedPath}`)
    info(`ПОСЛЕ выбора B: transport=${afterPick.remoteTransportState}, canStop=${afterPick.canStop}, lastError=${afterPick.lastError}`)
    info(`ПОСЛЕ выбора B: бывшая надпись «Текущий файл» (выбор, selectedPath) = ${labelAfter} (КОНТРОЛЬ); ${await describeEditorStrip(page)}`)
    info(`протолкнуто в чёрную дыру: ${proxy.bytesIntoBlackhole()} байт; audio_stop в логе сервера: ${tail.filter((aL) => aL.includes("[ui:ws] audio_stop")).length}`)
    say("")

    check(
      "ГЛАВНОЕ (FSC-D7): тело редактора показывает ВЫБРАННЫЙ файл B",
      same(bodyAfter, titlesB),
      same(bodyAfter, titlesA) ? "тело ОСТАЛОСЬ на A — F-0043 ВОСПРОИЗВЕДЕНА ПО DOM" : show(bodyAfter),
    )
    check("КОНТРОЛЬ: надпись и тело показывают ОДИН файл", labelAfter.includes("beta") === same(bodyAfter, titlesB), `надпись «${labelAfter}», тело ${same(bodyAfter, titlesA) ? "A" : "B"}`)
    check("сервер получил audio_stop", tail.filter((aL) => aL.includes("[ui:ws] audio_stop")).length > 0, `строк с audio_stop: ${tail.filter((aL) => aL.includes("[ui:ws] audio_stop")).length}`)
    check(
      "отказ отправки виден пользователю (lastError не пуст)",
      afterPick.lastError !== null,
      `lastError=${afterPick.lastError} — заглушка была стёрта clearLocalError, а новой ошибки не появилось`,
    )

    // Живость движка — ВТОРЫМ окном, НАПРЯМУЮ к серверу (мимо прокси).
    const direct = await browser.newContext()
    const page2 = await direct.newPage()
    await page2.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
    const live1 = await waitUntil(() => storeView(page2), (aV) => aV.remoteTransportState !== "(нет стора)", 30_000)
    const live2 = await waitUntil(() => storeView(page2), (aV) => aV.positionSec > live1.value.positionSec + 1.0, 20_000)
    check(
      "движок ВСЁ ЕЩЁ играет файл A (второе окно, напрямую к серверу)",
      live1.value.remoteTransportState === "playing" && live1.value.activeFilePath === fixtureA && live2.ok,
      `transport=${live1.value.remoteTransportState}, file=${live1.value.activeFilePath}, позиция ${live1.value.positionSec} → ${live2.value.positionSec} с`,
    )
    await direct.close()
    await context.close()
  }

  // ═══ FSC1.3 — F-0045 живьём, по DOM ══════════════════════════════════════════════════════════
  if (MODE === "f0045") {
    proxy = await startHoldingProxy(PROXY_PORT, SERVER_PORT)
    const base = `http://127.0.0.1:${PROXY_PORT}`
    const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
    await context.addInitScript(TRACE_INIT)
    const page = await context.newPage()
    const pageErrors: string[] = []
    page.on("pageerror", (aError) => pageErrors.push(String(aError)))
    await page.goto(`${base}/#/audio`, { waitUntil: "load" })

    // Оба файла в списке недавних + подписи РАЗЛИЧИМЫ (проверяется ДО первого переключения).
    await preload(page, fixtureB)
    await tracksPanel(page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
    const titlesB = (await waitUntil(() => laneTitles(page), (aT) => aT.length > 0, 90_000)).value
    await preload(page, fixtureA)
    const readA = await waitUntil(() => laneTitles(page), (aT) => aT.length > 0 && !same(aT, titlesB), 90_000)
    const titlesA = readA.value
    check("предусловие: тела A и B различимы", !same(titlesA, titlesB), `A = ${show(titlesA)}; B = ${show(titlesB)}`)

    // Играет A.
    await transportButton(page, "play_arrow").click({ timeout: 30_000 })
    const playing = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", 90_000)
    check("предусловие: играет A", playing.ok && playing.value.displayFilePath === fixtureA, `за ${playing.ms} мс, transport=${playing.value.remoteTransportState}, display=${playing.value.displayFilePath}`)
    const bodyBefore = await laneTitles(page)
    check("предусловие (СБРОС): тело редактора показывает A", same(bodyBefore, titlesA), show(bodyBefore))
    if (!playing.ok) throw new Error("движок не запустился — о F-0045 этот прогон не говорит ничего")

    // F5 — и вебсокет ПРИДЕРЖИВАЕТСЯ: страница поднимается, снимок опаздывает.
    // --no-hold = ОТРИЦАТЕЛЬНЫЙ КОНТРОЛЬ: здоровый сервер, никаких помех. Если и там отскакивает —
    // значит помеха ни при чём; если не отскакивает — значит окно на здоровом сервере закрыто.
    const holdWs = !process.argv.includes("--no-hold")
    if (holdWs) {
      proxy.setWsMode("hold")
      info(`вебсокет придержан на ${WS_HOLD_MS} мс (HTTP идёт как обычно) — «сервер ещё не ответил»`)
    } else {
      info("ОТРИЦАТЕЛЬНЫЙ КОНТРОЛЬ: вебсокет НЕ придерживается, сервер полностью здоров")
    }
    const reloadAt = Date.now()
    await page.reload({ waitUntil: "load" })
    await page.locator(EDITOR_TAB_STRIP_SELECTOR).first().waitFor({ timeout: 60_000 })
    const cleanState = await storeView(page)
    check(
      "после F5 стор поднялся ЧИСТЫМ (idle, canStop=false) — останавливать, по его сведениям, нечего",
      cleanState.remoteTransportState === "idle" && !cleanState.canStop,
      `transport=${cleanState.remoteTransportState}, canStop=${cleanState.canStop}, display=${cleanState.displayFilePath}`,
    )

    // ЧЕЛОВЕЧЕСКАЯ ПАУЗА ПЕРЕД ЖЕСТОМ. Без неё проба доказывала бы только, что окно берётся
    // скриптом. Пауза ставится НАРОЧНО и печатается: «жест сделан через N мс после F5».
    const gestureDelayMs = Number(argOf("gesture-delay", "0"))
    if (gestureDelayMs > 0) {
      info(`жду ${gestureDelayMs} мс перед жестом — так делает человек, а не скрипт`)
      await sleep(gestureDelayMs)
    }

    // НАСТОЯЩИЙ ЖЕСТ: выбрать B из списка «Текущий файл».
    const pickAt = Date.now()
    await pickFromDropdown(page, fixtureB)
    const switched = await waitUntil(() => laneTitles(page), (aT) => same(aT, titlesB), 30_000)
    check(
      "выбор B применился ЧИСТО: тело редактора показывает B",
      switched.ok,
      `за ${switched.ms} мс; тело = ${show(switched.value)}`,
    )
    const labelB = await dropdownLabel(page)
    info(`жест сделан на ${pickAt - reloadAt} мс после F5; бывшая надпись «Текущий файл» (выбор, selectedPath) = ${labelB}`)
    const beforeSnapshot = await storeView(page)
    info(`до снимка: display=${beforeSnapshot.displayFilePath}, selected=${beforeSnapshot.selectedPath}, transport=${beforeSnapshot.remoteTransportState}`)

    // Отпускаем вебсокет — приходит первый снимок от handleUiOpen (playing + файл A).
    proxy.setWsMode("pass")
    info("вебсокет отпущен: сейчас придёт первый audio_status от handleUiOpen")
    const snapshotArrived = await waitUntil(
      async () => await readTimings(page),
      (aT) => aT.messages.some((aM) => aM.type === "audio_status"),
      30_000,
      25,
    )
    check("первый снимок пришёл", snapshotArrived.ok, `за ${snapshotArrived.ms} мс после отпускания`)

    const bounced = await waitUntil(() => laneTitles(page), (aT) => same(aT, titlesA), 20_000)
    const afterStore = await storeView(page)
    const labelAfter = await dropdownLabel(page)
    const bodyAfter = await laneTitles(page)

    say("")
    info(`ПОСЛЕ снимка: тело = ${show(bodyAfter)}`)
    info(`ПОСЛЕ снимка: display=${afterStore.displayFilePath}, selected=${afterStore.selectedPath}, transport=${afterStore.remoteTransportState}, canStop=${afterStore.canStop}`)
    info(`ПОСЛЕ снимка: бывшая надпись «Текущий файл» (выбор, selectedPath) = ${labelAfter}; ${await describeEditorStrip(page)} (КОНТРОЛЬ — она читает selectedPath и зеленеет даже на дефекте)`)
    say("")
    check(
      "ГЛАВНОЕ (FSC-D7): тело редактора ОСТАЛОСЬ на B — свежий выбор не перекрыт первым снимком",
      !same(bodyAfter, titlesA),
      bounced.ok ? `тело ОТСКОЧИЛО на A за ${bounced.ms} мс после снимка — F-0045 ВОСПРОИЗВЕДЕНА ПО DOM` : `тело = ${show(bodyAfter)}`,
    )
    check(
      "КОНТРОЛЬ: надпись и тело показывают ОДИН файл",
      labelAfter.includes("beta") === !same(bodyAfter, titlesA),
      `надпись «${labelAfter}», тело ${same(bodyAfter, titlesA) ? "A" : "B"}`,
    )
    if (pageErrors.length > 0) info(`ошибки страницы: ${pageErrors.slice(0, 5).join(" | ")}`)
    await context.close()
  }

  say("")
  say(failures === 0 ? "ИТОГО: все проверки зелёные." : `ИТОГО: не прошло проверок ${failures}.`)
} finally {
  await browser.close().catch(() => undefined)
  if (proxy !== null) await proxy.close()
  await sandbox.stop()
}

process.exit(0)
