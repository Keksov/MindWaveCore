// ПРОБА LC3.4 (план liveness-clock) — ТРИ ОХРАННИКА, КОТОРЫХ НЕ ДЕРЖИТ НИ ОДИН СУЩЕСТВУЮЩИЙ ЗАМОК.
//
// ЗАЧЕМ ОНА ЗАВЕДЕНА. Шаг LC3.4 мутировал семь охранников починки F-0049/F-0050 по одному. Четыре
// мутации не уронили НИЧЕГО (M1, M2, M5, M6) — а охранник, не роняющий ни одной проверки, это
// охранник недоказуемый: зелёный прогон не отличает живого сторожа от случайно зелёного теста
// (урок QA-I48, в этом семействе мутация уже дважды находила настоящие дыры). Правило шага прямое:
// либо найти случай, который держит ТОЛЬКО этот охранник, и закрепить его проверкой, либо снять
// охранник как мёртвый. Здесь закреплены ТРИ из четырёх:
//
//   M1 — сверка `requestId`: `ui_echo_ack` с ЧУЖИМ идентификатором часы гасить НЕ ВПРАВЕ;
//   M2 — сверка поколения: `ui_echo_ack` с ПРАВИЛЬНЫМ идентификатором, но пришедший на УЖЕ
//        ОБЪЯВЛЕННЫЙ МЁРТВЫМ сокет, часы текущего подключения гасить НЕ ВПРАВЕ;
//   M6 — `return` после обработки: служебное эхо НИКОГДА не доходит до продуктовых обработчиков.
//
// Четвёртый (M5, обнуление `pendingEchoRequestId` в `stopDeadChannelWatch`) сюда НЕ ВОШЁЛ, и это
// не забывчивость: у него доказано ОТСУТСТВИЕ наблюдаемого эффекта — перебор всех входов в
// docs/qa/fix-f0049.md §49.3. Проверку на него написать нельзя в принципе, поэтому он разобран
// текстом, а не замком.
//
// ── ЧЕМ ЭТА ПРОБА ОТЛИЧАЕТСЯ ОТ ОСТАЛЬНЫХ И ПОЧЕМУ ЕЙ НУЖЕН ОСОБЫЙ ПРИЁМ ──────────────────────
//
// Все три случая требуют состояния, которого НЕ СОЗДАЁТ ни один прогон: «часы идут, и В ЭТОТ МОМЕНТ
// приходит `ui_echo_ack`, который гасить НЕЛЬЗЯ». Создать его настоящим сервером невозможно, и
// причина измерена, а не предположена:
//   * на ЗДОРОВОМ канале ответ на наше эхо возвращается за 0,3-6,4 мс (сырые числа S1/S3 пробы
//     probe-lc31a-ui-echo). Часы гаснут своим же ответом раньше, чем успело бы прийти чужое;
//   * на ОДНОСТОРОННЕ МЁРТВОМ канале (там часы и живут полный срок) `ui_echo_ack` не приходит
//     ВООБЩЕ: эхо не доезжает до сервера, а ответ порождается только эхом.
// То есть окно, в которое надо попасть, на здоровом канале длится доли миллисекунды, а на мёртвом
// не существует. Ждать его от сервера — значит не проверить охранник никогда.
//
// ПРИЁМ: сообщение доставляется в НАСТОЯЩИЙ продуктовый обработчик синтетическим `MessageEvent` на
// том самом сокете, на котором обработчик и висит. Продуктовый код НЕ ТРОГАЕТСЯ (LC-D11): наблюдение
// и доставка живут в наследнике `WebSocket`, поставленном `addInitScript` ДО загрузки приложения, —
// ровно тот же приём, которым уже пользуются probe-lc31a и probe-lc33.
//
// ЧЕСТНО О ГРАНИЦЕ ЭТОГО ПРИЁМА. Синтетическое сообщение подделывает ВРЕМЯ прихода, но НЕ подделывает
// содержимое: `ui_echo_ack { requestId }` — настоящий ответ настоящего сервера, и ответы с чужими
// идентификаторами он выдаёт по первому требованию (probe-lc31a получил 22 штуки). Мы не выдумываем
// сообщение, которого сервер послать не может; мы кладём его в тот момент, до которого настоящий
// сервер на стенде дотянуться не успевает.
//
// ── АНТИВАКУУМ, БЕЗ КОТОРОГО ВСЯ ПРОБА НИЧЕГО НЕ ЗНАЧИТ ──────────────────────────────────────
//
// Два из трёх случаев доказываются ОТСУТСТВИЕМ («часы не погасли»), а вывод по отсутствию верен
// только тогда, когда доказано, что присутствие мы бы УВИДЕЛИ. Ровно так проба и провалилась бы
// молча: если бы синтетическое сообщение не доходило до продуктового обработчика, часы «не гасли бы»
// всегда — и ФАЗЫ 3 и 4 были бы зелены при полностью снятых охранниках.
//
// Поэтому ФАЗА 2 — отдельная и обязательная: тем же самым способом доставляется `ui_echo_ack` с
// ПРАВИЛЬНЫМ идентификатором на ТЕКУЩИЙ сокет, и часы ОБЯЗАНЫ погаснуть. Если ФАЗА 2 красная —
// зелень ФАЗ 3 и 4 не читается вовсе, и проба говорит об этом вслух.
//
// Раннер — NODE, не bun (bun виснет на chromium.launch()).
// Запуск: node src/probe-lc34-guards.ts [--headed] [--server-port=3398] [--proxy-port=3399]
// (нужна СВЕЖАЯ прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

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
const SERVER_PORT = Number(argOf("server-port", "3398"))
const PROXY_PORT = Number(argOf("proxy-port", "3399"))

/** Срок распознавания смерти канала в продукте (ws.ts, DEAD_CHANNEL_SILENCE_MS). НЕ меняется. */
const DEAD_CHANNEL_SILENCE_MS = 4912
/** Наблюдение после жеста. Обязано быть заметно длиннее срока: ждём либо обрыв, либо его отсутствие. */
const WATCH_MS = 9000
/** Потолок того же наблюдения на машине без свободного процессора (см. `watchForDrop`). */
const WATCH_CAP_MS = 60_000
/** Задержка между взведением часов и подачей синтетического ответа: часы уже идут, но срок далеко. */
const DELIVER_AFTER_MS = 1200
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

// ── фикстура ──────────────────────────────────────────────────────────────────────────────────
const scheduleXml = (aTitle: string): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${aTitle}</title>
  <author>uitest LC3.4</author>
  <schedule_description>LC3.4: фикстура пробы охранников часов живости (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>LC34 GOLOS ODIN</description>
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
 * Наследник WebSocket. Делает ТРИ вещи и ни одной сверх:
 *   1. штампует входящие (включая наши синтетические — их видно по полю `synthetic`);
 *   2. штампует исходящие, чтобы прочитать `requestId` УШЕДШЕГО эха. Это единственный способ
 *      узнать, какого ответа ждут часы, не заглядывая в приватную переменную модуля (LC-D11);
 *   3. держит ссылки на созданные сокеты, чтобы можно было положить сообщение В КОНКРЕТНЫЙ из них
 *      — в том числе в УЖЕ ОБЪЯВЛЕННЫЙ МЁРТВЫМ (это и есть случай M2).
 * Продуктовый код не меняется ничем: подмена стоит в окне браузера до загрузки приложения.
 */
const LC34_INIT = `(() => {
  const Base = window.WebSocket
  const store = { inbound: [], sent: [], sockets: [], socketsCreated: 0, seenByHandler: [], handlerInstalled: false }
  window.__lc34 = store
  class TracedWebSocket extends Base {
    constructor(...args) {
      super(...args)
      const index = store.socketsCreated
      store.socketsCreated += 1
      store.sockets.push(this)
      this.addEventListener('message', (ev) => {
        let msg = null
        try { msg = JSON.parse(String(ev.data)) } catch (e) { msg = null }
        store.inbound.push({
          t: Date.now(),
          socket: index,
          type: msg && typeof msg.type === 'string' ? msg.type : '(не разобрано)',
          requestId: msg && typeof msg.requestId === 'string' ? msg.requestId : null,
          busyMs: msg && msg.type === 'ui_cpu_busy' && Number.isFinite(msg.ms) ? msg.ms : 0,
          synthetic: ev.__lc34synthetic === true,
        })
      })
    }
    send(data) {
      let msg = null
      try { msg = JSON.parse(String(data)) } catch (e) { msg = null }
      store.sent.push({
        t: Date.now(),
        socket: index0(this),
        type: msg && typeof msg.type === 'string' ? msg.type : '(не разобрано)',
        requestId: msg && typeof msg.requestId === 'string' ? msg.requestId : null,
      })
      return super.send(data)
    }
  }
  const index0 = (aSocket) => store.sockets.indexOf(aSocket)
  window.WebSocket = TracedWebSocket

  // Доставка синтетического сообщения В КОНКРЕТНЫЙ сокет. Слушатель продукта висит на самом
  // объекте сокета (ws.addEventListener в connect()), поэтому dispatchEvent доходит до него так же,
  // как дошло бы сообщение из сети.
  window.__lc34deliver = (aIndex, aPayload) => {
    const socket = store.sockets[aIndex]
    if (!socket) return 'НЕТ СОКЕТА #' + aIndex + ' (создано ' + store.socketsCreated + ')'
    const ev = new MessageEvent('message', { data: JSON.stringify(aPayload) })
    ev.__lc34synthetic = true
    socket.dispatchEvent(ev)
    return 'ok'
  }
})()`

interface Inbound {
  readonly t: number
  readonly socket: number
  readonly type: string
  readonly requestId: string | null
  readonly busyMs: number
  readonly synthetic: boolean
}

interface Sent {
  readonly t: number
  readonly socket: number
  readonly type: string
  readonly requestId: string | null
}

const inbound = async (aPage: Page): Promise<Inbound[]> =>
  (await aPage.evaluate(`((window.__lc34 && window.__lc34.inbound) || []).slice()`)) as Inbound[]

const sent = async (aPage: Page): Promise<Sent[]> =>
  (await aPage.evaluate(`((window.__lc34 && window.__lc34.sent) || []).slice()`)) as Sent[]

const socketsCreated = async (aPage: Page): Promise<number> =>
  (await aPage.evaluate(`((window.__lc34 && window.__lc34.socketsCreated) || 0)`)) as number

const deliver = async (aPage: Page, aIndex: number, aPayload: unknown): Promise<string> =>
  (await aPage.evaluate(
    `window.__lc34deliver(${aIndex}, ${JSON.stringify(aPayload)})`,
  )) as string

/** Продуктовый `wsService.send` через настоящий провайд Symbol(gnaural-ws) — не копия отправки. */
const rawSend = async (aPage: Page, aMessage: unknown): Promise<string> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return 'НЕТ provides'
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    if (!key) return 'НЕТ провайда Symbol(gnaural-ws)'
    const ws = provides[key]
    if (typeof ws.send !== 'function') return 'НЕТ send в wsService'
    return ws.send(${JSON.stringify(aMessage)}) === true ? 'ok' : 'send() вернул false'
  })()`)) as string

/**
 * Ставит СВОЙ обработчик через НАСТОЯЩИЙ `wsService.registerHandler` и записывает всё, что до него
 * доходит. Всегда возвращает false — то есть в разборе событий продукта ничего не меняет: он лишь
 * встаёт последним в очередь и смотрит, что до неё долетело.
 */
const installHandler = async (aPage: Page): Promise<string> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return 'НЕТ provides'
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    if (!key) return 'НЕТ провайда Symbol(gnaural-ws)'
    const ws = provides[key]
    if (typeof ws.registerHandler !== 'function') return 'НЕТ registerHandler в wsService'
    ws.registerHandler((event) => {
      window.__lc34.seenByHandler.push({ t: Date.now(), type: event && event.type ? String(event.type) : '(без типа)' })
      return false
    })
    window.__lc34.handlerInstalled = true
    return 'ok'
  })()`)) as string

const seenByHandler = async (aPage: Page): Promise<{ t: number; type: string }[]> =>
  (await aPage.evaluate(`((window.__lc34 && window.__lc34.seenByHandler) || []).slice()`)) as {
    t: number
    type: string
  }[]

interface StoreView {
  readonly remoteTransportState: string
  readonly canStop: boolean
}

const NO_STORE = "(нет стора)"

const storeView = async (aPage: Page): Promise<StoreView> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    if (!store) return { remoteTransportState: ${JSON.stringify(NO_STORE)}, canStop: false }
    return { remoteTransportState: String(store.remoteTransportState), canStop: store.canStop === true }
  })()`)) as StoreView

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

// ── прогон ────────────────────────────────────────────────────────────────────────────────────

if (withdrawSandboxDirEnv()) {
  say("[проба] снимаю HK_SANDBOX_DIR: проба пишет свои фикстуры и запускает движок")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc34-guards-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "lc34-alfa.gnaural")
await writeFile(fixtureA, scheduleXml("LC34 alfa"), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []

interface ConsoleLine {
  readonly at: number
  readonly text: string
}

const consoleLines: ConsoleLine[] = []
const dropTraces = (): ConsoleLine[] => consoleLines.filter((aLine) => aLine.text.includes("[ws] канал молчал"))

/** Взвести часы настоящей командой и вернуть `requestId` ушедшего парного эха. */
async function armClock(aPage: Page, aTag: string): Promise<{ ok: boolean; requestId: string; detail: string }> {
  const sentBefore = (await sent(aPage)).length
  const result = await rawSend(aPage, { type: "audio_stop" })
  if (result !== "ok") return { ok: false, requestId: "", detail: `wsService.send: ${result}` }
  const echo = await waitUntil(
    async () => (await sent(aPage)).slice(sentBefore).filter((aItem) => aItem.type === "ui_echo"),
    (aList) => aList.length >= 1,
    5000,
    50,
  )
  if (echo.ok && echo.value[0] !== undefined && echo.value[0].requestId !== null) {
    const requestId = echo.value[0].requestId
    info(`${aTag}: audio_stop ушёл, парное эхо ui_echo requestId=${requestId} (сокет #${echo.value[0].socket})`)
    return { ok: true, requestId, detail: requestId }
  }
  // Новое эхо не ушло — по правилу «часы считаются от ПЕРВОЙ неподтверждённой» это значит, что часы
  // УЖЕ идут с прошлого взведения. Тогда ждут они ПОСЛЕДНЕЕ ушедшее эхо, и его идентификатор нам
  // так же годится. Случай называется вслух, чтобы зелень не читалась как «взвели именно сейчас».
  const previous = (await sent(aPage)).filter((aItem) => aItem.type === "ui_echo" && aItem.requestId !== null)
  const last = previous[previous.length - 1]
  if (last === undefined || last.requestId === null) {
    return { ok: false, requestId: "", detail: `парное эхо не ушло за ${echo.ms} мс и прежнего эха нет — часы НЕ взведены` }
  }
  info(`${aTag}: нового эха не ушло — часы УЖЕ шли; ждут прежнее requestId=${last.requestId} (сокет #${last.socket})`)
  return { ok: true, requestId: last.requestId, detail: `часы уже шли, ждут ${last.requestId}` }
}

/** Дождаться следа обрыва (или убедиться, что его нет) за отведённое время. */
/**
 * Ждёт обрыва `WATCH_MS` плюс всё время без свободного процессора, о котором сервер сказал окну с `aArmedAt`: часы
 * продукта на столько же продлевают свой срок (LAD-D1). Без этой добавки на занятой машине наблюдение кончается раньше
 * срока — «обрыва нет» ничего не значило бы ни в фазе 2, ни в фазе 4.
 */
async function watchForDrop(
  aPage: Page,
  aFromCount: number,
  aArmedAt: number,
): Promise<{ dropped: boolean; ms: number; text: string }> {
  const startedAt = Date.now()
  let busyMs = 0
  while (dropTraces().length <= aFromCount) {
    busyMs = (await inbound(aPage))
      .filter((aItem) => aItem.t >= aArmedAt)
      .reduce((aSum, aItem) => aSum + aItem.busyMs, 0)
    if (Date.now() - startedAt >= Math.min(WATCH_MS + busyMs, WATCH_CAP_MS)) break
    await sleep(100)
  }
  if (busyMs > 0) info(`процессор был занят ${busyMs} мс с взведения часов — наблюдение продлено на столько же`)
  const trace = dropTraces()[aFromCount]
  return {
    dropped: trace !== undefined,
    ms: Date.now() - startedAt,
    text: trace === undefined ? "" : trace.text,
  }
}

let phase2Ok = false

try {
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}; браузер ходит через стенд ${stand.baseUrl}`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`срок часов ${DEAD_CHANNEL_SILENCE_MS} мс; наблюдение после каждого случая ${WATCH_MS} мс`)
  info(`файл: ${fixtureA}`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(LC34_INIT)
  const page = await context.newPage()
  page.on("console", (aMessage) => consoleLines.push({ at: Date.now(), text: aMessage.text() }))
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))

  await page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixtureA)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  const up = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState !== NO_STORE, 60_000)
  check("окно поднялось и стор доступен", up.ok, `за ${up.ms} мс, транспорт=${up.value.remoteTransportState}`)

  // ══════ ФАЗА 1 — M6: СЛУЖЕБНОЕ ЭХО НЕ ДОХОДИТ ДО ПРОДУКТОВЫХ ОБРАБОТЧИКОВ ══════════════════
  say("")
  say("════ ФАЗА 1 (охранник M6) — `ui_echo_ack` НЕ доходит до продуктовых обработчиков ════")
  info("ставлю СВОЙ обработчик через настоящий wsService.registerHandler; он всегда возвращает false")
  info("и потому в разборе событий продукта ничего не меняет — только смотрит, что до очереди долетело")

  const installed = await installHandler(page)
  check("свой обработчик поставлен НАСТОЯЩИМ registerHandler", installed === "ok", installed)

  // ВАЖНО ПРО УСТРОЙСТВО АНТИВАКУУМА ЗДЕСЬ. `dispatch` — очередь с остановкой на первом, кто вернул
  // `true`. Мой обработчик встаёт ПОСЛЕДНИМ, поэтому обычные продуктовые события (`audio_status` и
  // прочие) до него не доходят НИКОГДА — их разбирает и «съедает» первый же продуктовый обработчик.
  // Значит «мой обработчик ничего не увидел» само по себе не доказывает НИЧЕГО, и мерить надо иначе:
  // подать событие, которого не разбирает НИ ОДИН продуктовый обработчик. Такое до очереди
  // доходит — и до меня тоже. Это и есть контрольный маркер.
  const socket0 = (await socketsCreated(page)) - 1
  const seenBefore = (await seenByHandler(page)).length
  const inboundBefore = (await inbound(page)).length

  const markerDelivered = await deliver(page, socket0, { type: "lc34_marker_ne_produkt" })
  await sleep(500)
  const seenMarker = (await seenByHandler(page)).slice(seenBefore)
  check(
    "АНТИВАКУУМ ФАЗЫ 1 — мой обработчик ДЕЙСТВИТЕЛЬНО подключён к разбору: контрольный маркер (тип, которого не разбирает ни один продуктовый обработчик) до него ДОШЁЛ",
    markerDelivered === "ok" && seenMarker.some((aItem) => aItem.type === "lc34_marker_ne_produkt"),
    `доставка «${markerDelivered}»; у обработчика: ${seenMarker.map((aItem) => aItem.type).join(", ") || "(ничего)"}`,
  )

  // Теперь — ТЕМ ЖЕ способом и на ТОТ ЖЕ сокет — служебное эхо. Идентификатор нарочно чужой: гасить
  // им ничего не надо, проверяется только маршрут. Плюс настоящий `ui_echo_ack` от сервера: команда
  // на здоровом канале заводит часы и шлёт парное эхо, ответ на которое придёт по проводу.
  const ackDelivered = await deliver(page, socket0, { type: "ui_echo_ack", requestId: "lc34-marker-ack-chuzhoy" })
  const healthySend = await rawSend(page, { type: "audio_stop" })
  check("предусловие фазы 1 — команда ушла настоящим wsService.send на ЗДОРОВОМ канале", healthySend === "ok", healthySend)
  await sleep(2500)

  const seenPhase1 = (await seenByHandler(page)).slice(seenBefore)
  const inboundPhase1 = (await inbound(page)).slice(inboundBefore)
  const acksOnWire = inboundPhase1.filter((aItem) => aItem.type === "ui_echo_ack" && !aItem.synthetic)
  const acksSynthetic = inboundPhase1.filter((aItem) => aItem.type === "ui_echo_ack" && aItem.synthetic)
  const acksInHandler = seenPhase1.filter((aItem) => aItem.type === "ui_echo_ack")

  info(`по проводу пришло сообщений: ${inboundPhase1.length}; ui_echo_ack настоящих ${acksOnWire.length}, синтетических ${acksSynthetic.length}`)
  info(`до моего обработчика дошло событий: ${seenPhase1.length} — ${seenPhase1.map((aItem) => aItem.type).join(", ") || "(ничего)"}`)

  check(
    "АНТИВАКУУМ ФАЗЫ 1 — `ui_echo_ack` в сокет ДЕЙСТВИТЕЛЬНО поступали: и настоящий от сервера, и синтетический тем же путём, что и дошедший маркер",
    acksOnWire.length >= 1 && ackDelivered === "ok" && acksSynthetic.length >= 1,
    `настоящих ${acksOnWire.length}, синтетических ${acksSynthetic.length} (доставка «${ackDelivered}»)`,
  )
  check(
    "ГЛАВНОЕ M6 — `ui_echo_ack` НЕ ДОШЁЛ до продуктовых обработчиков, хотя маркер тем же путём дошёл: служебное эхо живости — не событие продукта",
    acksInHandler.length === 0,
    `ui_echo_ack у обработчика ${acksInHandler.length} (в сокет их поступило ${acksOnWire.length + acksSynthetic.length})`,
  )

  // ══════ ФАЗА 2 — АНТИВАКУУМ ДОСТАВКИ. БЕЗ НЕЁ ФАЗЫ 3 И 4 НЕ ЧИТАЮТСЯ ═══════════════════════
  say("")
  say("════ ФАЗА 2 (АНТИВАКУУМ ДОСТАВКИ) — синтетический ответ с ПРАВИЛЬНЫМ id часы ГАСИТ ════")
  info("здесь доказывается, что приём вообще доходит до продуктового обработчика:")
  info("тем же способом кладём ПРАВИЛЬНЫЙ ответ на ТЕКУЩИЙ сокет — часы обязаны погаснуть")

  const killed = stand.blackholeLiveWebSocketsClientToServer()
  check(
    "предусловие — канал разорван ОДНОСТОРОННЕ (счётчики стенда, не наблюдение)",
    killed >= 1 && stand.oneWayWebSocketPairs() === 1,
    `умерщвлено ${killed}; односторонних пар ${stand.oneWayWebSocketPairs()}`,
  )

  const socketsAtPhase2 = await socketsCreated(page)
  const currentSocket = socketsAtPhase2 - 1
  info(`сокетов создано ${socketsAtPhase2}; текущий — #${currentSocket}`)

  const armedAt2 = Date.now()
  const arm2 = await armClock(page, "ФАЗА 2")
  check("ФАЗА 2 — часы взведены настоящей командой (парное эхо ушло)", arm2.ok, arm2.detail)

  const drops2Before = dropTraces().length
  await sleep(DELIVER_AFTER_MS)
  const delivered2 = await deliver(page, currentSocket, { type: "ui_echo_ack", requestId: arm2.requestId })
  info(`положил в сокет #${currentSocket} ответ с ПРАВИЛЬНЫМ requestId=${arm2.requestId}: ${delivered2}`)
  const watch2 = await watchForDrop(page, drops2Before, armedAt2)

  const synth2 = (await inbound(page)).filter((aItem) => aItem.synthetic && aItem.requestId === arm2.requestId)
  check(
    "ФАЗА 2 — синтетический ответ ДЕЙСТВИТЕЛЬНО доставлен в слушатели сокета (виден трассировщиком того же сокета)",
    delivered2 === "ok" && synth2.length >= 1 && synth2[0]?.socket === currentSocket,
    `доставка «${delivered2}»; записей трассировщика ${synth2.length}, сокет #${synth2[0]?.socket ?? "—"}`,
  )
  phase2Ok = !watch2.dropped
  check(
    "ГЛАВНОЕ АНТИВАКУУМА — часы ПОГАСЛИ нашим ответом: за срок+ обрыва НЕ наступило, значит приём доходит до продукта",
    phase2Ok,
    watch2.dropped
      ? `обрыв ВСЁ РАВНО наступил за ${watch2.ms} мс: «${watch2.text}» — приём НЕ гасит часы, зелень фаз 3-4 читать НЕЛЬЗЯ`
      : `за ${watch2.ms} мс (срок ${DEAD_CHANNEL_SILENCE_MS} мс) обрывов 0`,
  )

  // ══════ ФАЗА 3 — M1: ЧУЖОЙ requestId ЧАСЫ ГАСИТЬ НЕ ВПРАВЕ ════════════════════════════════
  say("")
  say("════ ФАЗА 3 (охранник M1) — ответ с ЧУЖИМ requestId часы НЕ гасит ════")
  if (!phase2Ok) say("  ! ВНИМАНИЕ: фаза 2 красная — результат этой фазы недоказателен")

  const armedAt3 = Date.now()
  const arm3 = await armClock(page, "ФАЗА 3")
  check("ФАЗА 3 — часы взведены заново (парное эхо ушло)", arm3.ok, arm3.detail)
  const foreignId = `${arm3.requestId}-CHUZHOY-LC34`
  const drops3Before = dropTraces().length
  const armedAt = Date.now()
  await sleep(DELIVER_AFTER_MS)
  const delivered3 = await deliver(page, currentSocket, { type: "ui_echo_ack", requestId: foreignId })
  info(`положил в сокет #${currentSocket} ответ с ЧУЖИМ requestId=${foreignId} (часы ждут ${arm3.requestId})`)
  info(`подан через ${Date.now() - armedAt} мс после взведения — часы заведомо ещё идут`)
  const watch3 = await watchForDrop(page, drops3Before, armedAt3)

  check(
    "ФАЗА 3 — чужой ответ ДЕЙСТВИТЕЛЬНО доставлен (иначе «часы не погасли» доказывало бы только недоставку)",
    delivered3 === "ok" &&
      (await inbound(page)).some((aItem) => aItem.synthetic && aItem.requestId === foreignId),
    `доставка «${delivered3}»`,
  )
  check(
    "ГЛАВНОЕ M1 — ЧУЖОЙ ответ часы НЕ ПОГАСИЛ: они дотикали и объявили канал мёртвым",
    watch3.dropped,
    watch3.dropped
      ? `обрыв за ${watch3.ms} мс: «${watch3.text}»`
      : `за ${watch3.ms} мс обрыва НЕ НАСТУПИЛО — чужой ответ погасил часы, окно ослепло навсегда (это F-0049 в профиль)`,
  )

  // ══════ ФАЗА 4 — M2: ПРАВИЛЬНЫЙ id, НО СО СТАРОГО СОКЕТА ══════════════════════════════════
  say("")
  say("════ ФАЗА 4 (охранник M2) — ПРАВИЛЬНЫЙ id, но пришедший на УЖЕ МЁРТВЫЙ сокет ════")
  if (!phase2Ok) say("  ! ВНИМАНИЕ: фаза 2 красная — результат этой фазы недоказателен")

  const reconnected = await waitUntil(() => socketsCreated(page), (aCount) => aCount > socketsAtPhase2, 30_000)
  check(
    "предусловие фазы 4 — окно переподключилось, значит появился НОВЫЙ сокет, а прежний объявлен мёртвым",
    reconnected.ok,
    `сокетов было ${socketsAtPhase2}, стало ${reconnected.value}`,
  )
  const staleSocket = currentSocket
  const freshSocket = reconnected.value - 1
  info(`старый (объявленный мёртвым) сокет — #${staleSocket}; новый — #${freshSocket}`)

  // Дать новой паре доехать до состояния «установленный вебсокет»: объект WebSocket в окне
  // появляется РАНЬШЕ, чем прокси видит апгрейд, и рвать было бы нечего.
  await sleep(2500)
  const killed4 = stand.blackholeLiveWebSocketsClientToServer()
  check(
    "предусловие фазы 4 — НОВАЯ пара тоже разорвана односторонне (иначе часы погасит настоящий ответ)",
    killed4 >= 1,
    `умерщвлено ${killed4}; односторонних пар ${stand.oneWayWebSocketPairs()}`,
  )

  const armedAt4 = Date.now()
  const arm4 = await armClock(page, "ФАЗА 4")
  check("ФАЗА 4 — часы взведены на НОВОМ подключении (парное эхо ушло)", arm4.ok, arm4.detail)
  const drops4Before = dropTraces().length
  await sleep(DELIVER_AFTER_MS)
  const delivered4 = await deliver(page, staleSocket, { type: "ui_echo_ack", requestId: arm4.requestId })
  info(`положил в СТАРЫЙ сокет #${staleSocket} ответ с ПРАВИЛЬНЫМ requestId=${arm4.requestId} — тем самым, которого ждут часы`)
  const watch4 = await watchForDrop(page, drops4Before, armedAt4)

  const synth4 = (await inbound(page)).filter(
    (aItem) => aItem.synthetic && aItem.requestId === arm4.requestId && aItem.socket === staleSocket,
  )
  check(
    "ФАЗА 4 — ответ ДЕЙСТВИТЕЛЬНО доставлен в слушатели СТАРОГО сокета (значит продуктовый обработчик того сокета его увидел)",
    delivered4 === "ok" && synth4.length >= 1,
    `доставка «${delivered4}»; записей трассировщика на сокете #${staleSocket}: ${synth4.length}`,
  )
  check(
    "ГЛАВНОЕ M2 — ответ со СТАРОГО сокета часы ТЕКУЩЕГО подключения НЕ ПОГАСИЛ: они дотикали",
    watch4.dropped,
    watch4.dropped
      ? `обрыв за ${watch4.ms} мс: «${watch4.text}»`
      : `за ${watch4.ms} мс обрыва НЕ НАСТУПИЛО — ответ мёртвого сокета погасил часы живого, а про живость он не говорит НИЧЕГО`,
  )

  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))

  // ── сводка по проводу ──
  const all = await inbound(page)
  const counts = new Map<string, number>()
  for (const item of all) counts.set(item.type, (counts.get(item.type) ?? 0) + 1)
  say("")
  say("── ЧТО ПРИШЛО В ОКНО ЗА ВЕСЬ ПРОГОН ──")
  info(
    [...counts.entries()]
      .sort((aLeft, aRight) => aRight[1] - aLeft[1])
      .map(([aType, aCount]) => `${aType}×${aCount}`)
      .join(", "),
  )
  info(
    `из них синтетических (положенных пробой): ${all.filter((aItem) => aItem.synthetic).length} — ` +
      `2 в фазе 1 (контрольный маркер и служебное эхо) и по одному в фазах 2, 3 и 4`,
  )
  info(`следов dropDeadSocket за прогон: ${dropTraces().length}`)
} finally {
  await browser.close().catch(() => undefined)
  await stand.close()
  await sandbox.stop()
}

say("")
if (failures === 0) {
  say("probe-lc34-guards: ЗЕЛЁНО — все три охранника (M1 сверка id, M2 сверка поколения, M6 изоляция служебного эха) ДЕРЖАТ")
} else {
  say(`probe-lc34-guards: КРАСНО — не прошло ${failures}`)
  for (const name of failedNames) info(name)
  if (!phase2Ok) say("ВНИМАНИЕ: красная ФАЗА 2 (антивакуум доставки) обесценивает фазы 3 и 4 — чинить надо её первой")
}
process.exit(failures === 0 ? 0 : 1)
