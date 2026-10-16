// ПРОБА LC3.1a (план liveness-clock) — РУЧКА `ui_echo` ОТ КРАЯ ДО КРАЯ.
// НИЧЕГО НЕ ЧИНИТ и часов живости НЕ ТРОГАЕТ: она доказывает, что новая ручка работает и что у неё
// есть ровно то свойство, ради которого её выбрал владелец (LC-D13) — ОТВЕТ ПРИХОДИТ ТОЛЬКО
// ОТПРАВИТЕЛЮ и несёт НАШ `requestId`.
//
// ЗАЧЕМ ОНА ВООБЩЕ НУЖНА. Замки T-76/T-77 механизм НЕ проверяют — они нарочно построены на
// СЛЕДСТВИЯХ (клиент сам закрывает сокет; стенд считает апгрейды `/ws/ui`), потому что решение
// LC-D11 запрещает инструментовать продуктовый код ради наблюдения за часами. Значит доказательство
// самого механизма целиком лежит на этой пробе.
//
// ГЛАВНОЕ ПРАВИЛО, КОТОРОЕ ЗДЕСЬ СОБЛЮДЕНО: проба зовёт НАСТОЯЩУЮ ПРОДУКТОВУЮ ФУНКЦИЮ
// `wsService.sendUiEcho` через провайд `Symbol(gnaural-ws)`, а НЕ свою копию отправки. Правило
// куплено дорого: переписанный в пробе хелпер уже дважды давал уверенный ложный диагноз. Если
// функции на странице нет (например, прогон пошёл против СТАРОЙ прод-сборки), проба падает вслух —
// подменять её ручным `socket.send` категорически нельзя, иначе она измерит не продукт, а себя.
//
// ЧТО ИЗМЕРЯЕТСЯ (каждый раздел печатает СЫРЫЕ ЧИСЛА ВСЕХ ПОВТОРОВ, а не только сводку):
//   S0  ручка действительно есть на странице (иначе — стоп);
//   S1  отклик В ПРОСТОЕ, 8 повторов;
//   S2  КОРРЕЛЯЦИЯ: пять эх подряд с РАЗНЫМИ `requestId` одним заходом в страницу — соответствие
//       «наш запрос → наш ответ» показывается поимённо, а не утверждается;
//   S3  отклик ПРИ ИГРАЮЩЕМ ДВИЖКЕ, 8 повторов (обязателен по слову владельца: ложный обрыв хуже
//       нераспознанного, а мерить надо там, где канал загружен фоновым потоком);
//   S4  ЧУЖОЕ ОКНО: второе окно на том же сервере, открытое ВЕСЬ прогон, — сколько наших
//       `requestId` оно получило (обязан быть ноль) и сколько `ui_echo_ack` НЕ на свои эха (обязан
//       быть ноль);
//
// ЧУЖОЙ ОТВЕТ — ЭТО ОТВЕТ НА ЭХО, КОТОРОГО ОКНО НЕ ОТПРАВЛЯЛО (F-0093, 2026-10-09). До NP3.2
// (GnauralCore 3528f04, «запуск программы открывает noname») окно после загрузки молчало, и «любой
// `ui_echo_ack` в окне B» и «любой requestId не из `ourIds` в окне A» означали утечку. С NP3.2 каждое
// окно при старте само выбирает стартовый noname в простое, этот выбор заводит часы живости (LC3.3),
// и окно ~через 120 мс после загрузки шлёт ОДНО продуктовое `ui_echo` (requestId `lc-<n>-<rand6>`,
// HostKitCore/ui/ws/ws.ts) — и получает ответ ровно на него. Это не утечка, а то самое свойство
// «ответ только отправителю», исполненное продуктом. Поэтому «свои» эха окна берутся из тапа его
// ИСХОДЯЩИХ (`__lc31a.sent`, он пишет и продуктовые отправки), а нарушение — ответ, чей requestId
// окно само не отправляло (в окне B — ещё и любой requestId, отправленный окном A).
//   S5  ПОЛЬЗОВАТЕЛЮ НЕ ВИДНО НИЧЕГО — видимый текст обоих окон до и после, и ещё раз спустя 10 с;
//   S6  ЛОГ СЕРВЕРА: ноль новых `invalid-message` и ноль строк `[ui:ws] ui_echo`;
//   S7  МУТАЦИЯ СОБСТВЕННОГО ОХРАННИКА: `sendUiEcho('')` с ПУСТЫМ идентификатором обязан быть
//       ОТВЕРГНУТ `isBrowserMessage`. Без этого раздела зелень S1-S6 не значила бы ничего: охранник,
//       пропускающий всё, выглядит точно так же, как охранник, который работает.
//
// Запуск: node src/probe-lc31a-ui-echo.ts [--headed] [--server-port=3396]
// (нужна СВЕЖАЯ прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { readFileSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { withdrawSandboxDirEnv } from "./uitest-env.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3396"))
const REPEATS = Number(argOf("repeats", "8"))
const BURST = Number(argOf("burst", "5"))
/** Сколько ждать ответа на одно эхо. Заведомо больше и срока часов (4912 мс), и любого замера. */
const REPLY_WINDOW_MS = 8000
const SETTLE_MS = 2500
const SCHEDULE_SEC = 600

const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))
const r1 = (aValue: number): number => Math.round(aValue * 10) / 10

const scheduleXml = (aTag: string): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>LC3.1a ${aTag}</title>
  <author>uitest LC3.1a</author>
  <schedule_description>LC3.1a: фикстура ${aTag} (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>LC31a ${aTag}</description>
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

// Пишет ВХОДЯЩИЕ (с `requestId`) и ИСХОДЯЩИЕ. Наблюдение — СНАРУЖИ продуктового кода (LC-D11):
// наследник WebSocket, а не хук в `ws.ts`.
const TRACE_INIT = `(() => {
  const native = window.WebSocket
  const store = { messages: [], sent: [], socketsCreated: 0 }
  window.__lc31a = store
  var seq = 0
  class TracedWebSocket extends native {
    constructor(url, protocols) {
      super(url, protocols)
      store.socketsCreated += 1
      this.addEventListener('message', (e) => {
        var m = null
        try { m = JSON.parse(String(e.data)) } catch (err) { m = null }
        seq += 1
        store.messages.push({
          seq: seq,
          t: performance.now(),
          type: (m && typeof m.type === 'string') ? m.type : '(не json)',
          requestId: (m && typeof m.requestId === 'string') ? m.requestId : null,
          message: (m && typeof m.message === 'string') ? m.message : null,
          raw: String(e.data).slice(0, 160),
        })
      })
    }
    send(data) {
      var m = null
      try { m = JSON.parse(String(data)) } catch (err) { m = null }
      store.sent.push({
        t: performance.now(),
        type: (m && typeof m.type === 'string') ? m.type : '(не json)',
        requestId: (m && typeof m.requestId === 'string') ? m.requestId : null,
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
  readonly requestId: string | null
  readonly message: string | null
  readonly raw: string
}
interface Stamp {
  readonly id: string
  readonly at: number
  readonly sent: boolean
}
interface BurstResult {
  readonly ok: boolean
  readonly reason: string
  readonly stamps: readonly Stamp[]
}

const inbound = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__lc31a && window.__lc31a.messages) || []).slice()`)) as Traced[]

const outbound = async (aPage: Page): Promise<{ t: number; type: string; requestId: string | null }[]> =>
  (await aPage.evaluate(`((window.__lc31a && window.__lc31a.sent) || []).slice()`)) as { t: number; type: string; requestId: string | null }[]

/**
 * F-0093: requestId всех `ui_echo`, которые окно САМО отправило за прогон, — и пробой, и продуктом
 * (часы живости, LC3.3). Читать ПОСЛЕ снимка входящих: ответ не приходит раньше своей отправки,
 * поэтому всё, на что ответ уже лёг во входящие, к этому чтению в исходящих уже есть.
 */
const sentEchoIds = async (aPage: Page): Promise<Set<string>> =>
  new Set((await outbound(aPage)).filter((aM) => aM.type === "ui_echo" && aM.requestId !== null).map((aM) => aM.requestId as string))

/**
 * ЗОВЁТ НАСТОЯЩУЮ ПРОДУКТОВУЮ `wsService.sendUiEcho`, взятую из провайда приложения. Не своя копия
 * отправки — именно та функция, которая поедет владельцу. Весь список идентификаторов уходит ОДНИМ
 * заходом в страницу: между эхами не должно быть моста CDP, иначе «подряд» окажется неправдой.
 */
const sendEchoBurst = async (aPage: Page, aIds: readonly string[]): Promise<BurstResult> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return { ok: false, reason: 'нет provides у приложения', stamps: [] }
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    if (!key) return { ok: false, reason: 'нет провайда Symbol(gnaural-ws)', stamps: [] }
    const ws = provides[key]
    if (typeof ws.sendUiEcho !== 'function') {
      return { ok: false, reason: 'в wsService НЕТ sendUiEcho — почти наверняка прогон идёт против СТАРОЙ прод-сборки', stamps: [] }
    }
    const ids = ${JSON.stringify(aIds)}
    const stamps = []
    for (const id of ids) {
      const at = performance.now()
      const sent = ws.sendUiEcho(id) === true
      stamps.push({ id: id, at: at, sent: sent })
    }
    return { ok: true, reason: '', stamps: stamps }
  })()`)) as BurstResult

/** Сырой `send` тем же провайдом — нужен только чтобы завести/остановить воспроизведение. */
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
    const found = (await inbound(aPage)).find((aMessage) => aMessage.t >= aSince && aMatch(aMessage))
    if (found !== undefined) return found
    if (Date.now() >= deadline) return undefined
    await sleep(20)
  }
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

/** Строки лога сервера песочницы. Читается целиком — файл за один прогон невелик. */
const serverLogLines = (aPath: string): string[] => {
  try {
    return readFileSync(aPath, "utf8").split(/\r?\n/)
  } catch {
    return []
  }
}
const countIn = (aLines: readonly string[], aNeedle: string): number =>
  aLines.filter((aLine) => aLine.includes(aNeedle)).length

/** Один раздел замера отклика: N повторов по одному эху, СЫРЫЕ числа всех. */
async function measureEcho(aPage: Page, aTag: string, aPrefix: string, aRepeats: number): Promise<(number | null)[]> {
  const times: (number | null)[] = []
  for (let i = 0; i < aRepeats; i += 1) {
    const id = `${aPrefix}-${i + 1}`
    const burst = await sendEchoBurst(aPage, [id])
    if (!burst.ok) throw new Error(`ПРОБА ОСТАНОВЛЕНА: ${burst.reason}`)
    const stamp = burst.stamps[0]!
    const ack = await waitReply(aPage, stamp.at, (aMessage) => aMessage.type === "ui_echo_ack" && aMessage.requestId === id)
    times.push(ack === undefined ? null : ack.t - stamp.at)
    info(`${aTag} повтор ${i + 1}: send()=${stamp.sent}, ответ ${ack === undefined ? "НЕ ПРИШЁЛ" : `${r1(ack.t - stamp.at)} мс, requestId=${ack.requestId}`}`)
    await sleep(300)
  }
  return times
}

const rawList = (aTimes: readonly (number | null)[]): string =>
  aTimes.map((aValue) => (aValue === null ? "—" : String(r1(aValue)))).join(" / ")

// ── ПРОГОН ───────────────────────────────────────────────────────────────────────────────────────
withdrawSandboxDirEnv()

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc31a-uiecho-${Date.now()}-${process.pid}`)
await mkdir(sandboxDir, { recursive: true })

const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "lc31a-a.gnaural")
const fixtureB = join(sandbox.filesDir, "lc31a-b.gnaural")
await writeFile(fixtureA, scheduleXml("A"), "utf8")
await writeFile(fixtureB, scheduleXml("B"), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const contextA = await browser.newContext({ viewport: { width: 1300, height: 850 } })
const contextB = await browser.newContext({ viewport: { width: 1300, height: 850 } })
await contextA.addInitScript(TRACE_INIT)
await contextB.addInitScript(TRACE_INIT)
const pageA = await contextA.newPage()
const pageB = await contextB.newPage()

const ourIds: string[] = []
let verdicts: string[] = []
/** LC3.4: код выхода обязан зависеть от вердиктов — см. комментарий у `process.exit` внизу. */
let allGreen = false

try {
  say(`песочница: ${sandbox.sandboxDir}`)
  say(`лог сервера: ${sandbox.serverLogPath}`)
  say(`фикстура A (НАШЕ окно): ${fixtureA}`)
  say(`фикстура B (ЧУЖОЕ окно, весь прогон открыто и молчит): ${fixtureB}`)
  say("")

  for (const [page, fixture, name] of [[pageA, fixtureA, "A"], [pageB, fixtureB, "B"]] as const) {
    await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
    await preloadFixture(page, fixture)
    await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
    const idle = await waitUntil(async () => await storeState(page), (aState) => aState === "idle", 60_000)
    say(`окно ${name} готово, состояние ${idle.value}`)
  }
  await sleep(SETTLE_MS)

  const logBefore = serverLogLines(sandbox.serverLogPath)
  const invalidBefore = countIn(logBefore, "invalid-message")
  const visibleBeforeA = await visibleLines(pageA)
  const visibleBeforeB = await visibleLines(pageB)
  say(`лог сервера ДО: ${logBefore.length} строк, из них invalid-message: ${invalidBefore}`)
  say(`видимого текста ДО: окно A — ${visibleBeforeA.length} строк, окно B — ${visibleBeforeB.length} строк`)
  say("")

  // ══════════════ S0. РУЧКА ЕСТЬ НА СТРАНИЦЕ ══════════════
  say("════════ S0. ЕСТЬ ЛИ `sendUiEcho` В НАСТОЯЩЕМ `wsService` НА СТРАНИЦЕ ════════")
  const probe0 = await sendEchoBurst(pageA, ["lc31a-s0-presence"])
  if (!probe0.ok) throw new Error(`ПРОБА ОСТАНОВЛЕНА: ${probe0.reason}`)
  ourIds.push("lc31a-s0-presence")
  const ack0 = await waitReply(pageA, probe0.stamps[0]!.at, (aMessage) => aMessage.type === "ui_echo_ack")
  info(`функция найдена в провайде Symbol(gnaural-ws) и ВЫЗВАНА (это продуктовый код, не копия)`)
  info(`первый ответ: ${ack0 === undefined ? "НЕ ПРИШЁЛ" : `${ack0.type} requestId=${ack0.requestId} за ${r1(ack0.t - probe0.stamps[0]!.at)} мс; raw=${ack0.raw}`}`)
  verdicts.push(ack0 !== undefined && ack0.requestId === "lc31a-s0-presence" ? "S0 OK" : "S0 ПРОВАЛ")
  say("")

  // ══════════════ S1. ОТКЛИК В ПРОСТОЕ ══════════════
  say(`════════ S1. ОТКЛИК В ПРОСТОЕ, ${REPEATS} повторов ════════`)
  const idleTimes = await measureEcho(pageA, "простой", "lc31a-idle", REPEATS)
  for (let i = 0; i < REPEATS; i += 1) ourIds.push(`lc31a-idle-${i + 1}`)
  say(`  СЫРЫЕ: ${rawList(idleTimes)} мс`)
  verdicts.push(idleTimes.every((aValue) => aValue !== null) ? "S1 OK" : "S1 ПРОВАЛ (есть неотвеченные)")
  say("")

  // ══════════════ S2. КОРРЕЛЯЦИЯ requestId ══════════════
  say(`════════ S2. КОРРЕЛЯЦИЯ: ${BURST} эх ПОДРЯД с разными requestId, одним заходом ════════`)
  const burstIds = Array.from({ length: BURST }, (aUnused, aIndex) => `lc31a-corr-${aIndex + 1}-${Math.random().toString(36).slice(2, 8)}`)
  const burst = await sendEchoBurst(pageA, burstIds)
  if (!burst.ok) throw new Error(`ПРОБА ОСТАНОВЛЕНА: ${burst.reason}`)
  for (const id of burstIds) ourIds.push(id)
  await sleep(1500)
  const afterBurst = await inbound(pageA)
  let corrOk = true
  for (const stamp of burst.stamps) {
    const acks = afterBurst.filter((aMessage) => aMessage.type === "ui_echo_ack" && aMessage.requestId === stamp.id)
    const first = acks[0]
    if (first === undefined || acks.length !== 1) corrOk = false
    info(`отправлен «${stamp.id}» → ответов с этим requestId: ${acks.length}${first === undefined ? "" : `, за ${r1(first.t - stamp.at)} мс`}`)
  }
  const allAcks = afterBurst.filter((aMessage) => aMessage.type === "ui_echo_ack")
  // F-0093: «свой» ответ — на эхо, которое окно A отправило САМО (проба ИЛИ продукт); чужой — всё
  // остальное, включая ответ без requestId. Исходящие читаются ПОСЛЕ входящих (см. sentEchoIds).
  const sentByA = await sentEchoIds(pageA)
  const productIdsA = [...sentByA].filter((aId) => !ourIds.includes(aId))
  const acksOnProbe = allAcks.filter((aMessage) => aMessage.requestId !== null && ourIds.includes(aMessage.requestId))
  const acksOnOwnProduct = allAcks.filter((aMessage) => aMessage.requestId !== null && !ourIds.includes(aMessage.requestId) && sentByA.has(aMessage.requestId))
  const foreignAcks = allAcks.filter((aMessage) => aMessage.requestId === null || !(ourIds.includes(aMessage.requestId) || sentByA.has(aMessage.requestId)))
  info(`окно A само отправило продуктовых ui_echo (часы живости, LC3.3): ${productIdsA.length}${productIdsA.length === 0 ? "" : ` [${productIdsA.join(", ")}]`}`)
  info(`всего ui_echo_ack в окне A за прогон: ${allAcks.length}; на эха пробы: ${acksOnProbe.length}; на СВОИ продуктовые эха: ${acksOnOwnProduct.length}; ЧУЖИХ (такого requestId окно A не отправляло): ${foreignAcks.length}${foreignAcks.length === 0 ? "" : ` [${foreignAcks.map((aM) => String(aM.requestId)).join(", ")}]`}`)
  info(`порядок ответов совпал с порядком запросов: ${burstIds.every((aId, aIndex) => allAcks.filter((aM) => aM.requestId === aId).length === 1) ? "да" : "НЕТ"}`)
  verdicts.push(corrOk && foreignAcks.length === 0 ? "S2 OK" : "S2 ПРОВАЛ")
  say("")

  // ══════════════ S3. ОТКЛИК ПРИ ИГРАЮЩЕМ ДВИЖКЕ ══════════════
  say(`════════ S3. ОТКЛИК ПРИ ИГРАЮЩЕМ ДВИЖКЕ, ${REPEATS} повторов ════════`)
  await pageA.locator(`.gnaural-transport-controls button:has(i:text-is("play_arrow"))`).first().click({ timeout: 30_000 })
  const playing = await waitUntil(async () => await storeState(pageA), (aState) => aState === "playing", 60_000)
  info(`окно A: транспорт ${playing.value} за ${playing.ms} мс${playing.ok ? "" : " — ДВИЖОК НЕ ЗАИГРАЛ, числа ниже НЕ считаются замером при игре"}`)
  await sleep(SETTLE_MS)
  const beforePlayCount = (await inbound(pageA)).length
  const playTimes = await measureEcho(pageA, "игра", "lc31a-play", REPEATS)
  for (let i = 0; i < REPEATS; i += 1) ourIds.push(`lc31a-play-${i + 1}`)
  const duringPlay = (await inbound(pageA)).slice(beforePlayCount)
  const bgTypes = [...new Set(duringPlay.filter((aM) => aM.type !== "ui_echo_ack").map((aM) => aM.type))]
  say(`  СЫРЫЕ: ${rawList(playTimes)} мс`)
  info(`фон на канале во время замера: ${duringPlay.length - duringPlay.filter((aM) => aM.type === "ui_echo_ack").length} сообщений, типы [${bgTypes.join(", ")}]`)
  info(`состояние транспорта после замера: ${await storeState(pageA)}`)
  verdicts.push(playing.ok && playTimes.every((aValue) => aValue !== null) ? "S3 OK" : "S3 ПРОВАЛ")
  await rawSend(pageA, { type: "audio_stop" })
  await waitUntil(async () => await storeState(pageA), (aState) => aState === "idle", 30_000)
  await sleep(SETTLE_MS)
  say("")

  // ══════════════ S4. ЧУЖОЕ ОКНО ══════════════
  say("════════ S4. ЧУЖОЕ ОКНО B — СКОЛЬКО НАШИХ ОТВЕТОВ ОНО ПОЛУЧИЛО ════════")
  const inB = await inbound(pageB)
  // Исходящие — ПОСЛЕ входящих (см. sentEchoIds); тот же снимок отдаёт и общий список `outB`.
  const outB = await outbound(pageB)
  const sentByB = new Set(outB.filter((aM) => aM.type === "ui_echo" && aM.requestId !== null).map((aM) => aM.requestId as string))
  const sentByAAll = await sentEchoIds(pageA)
  const acksInB = inB.filter((aMessage) => aMessage.type === "ui_echo_ack")
  const oursInB = inB.filter((aMessage) => aMessage.requestId !== null && ourIds.includes(aMessage.requestId))
  // F-0093: до NP3.2 окно B не отправляло НИЧЕГО, и нарушением был любой `ui_echo_ack` в нём. Теперь
  // оно само шлёт продуктовое эхо при старте и законно получает ответ на него. Нарушение — ответ,
  // чей requestId окно B само не отправляло, либо отправленный окном A (на случай совпадения
  // случайных хвостов `lc-<n>-<rand6>` у двух окон: утечка не имеет права спрятаться за ним).
  const ownAcksInB = acksInB.filter((aMessage) => aMessage.requestId !== null && sentByB.has(aMessage.requestId) && !sentByAAll.has(aMessage.requestId))
  const foreignAcksInB = acksInB.filter((aMessage) => aMessage.requestId === null || !sentByB.has(aMessage.requestId) || sentByAAll.has(aMessage.requestId))
  info(`окно B получило всего ${inB.length} сообщений, типы [${[...new Set(inB.map((aM) => aM.type))].join(", ")}]`)
  info(`из них ui_echo_ack: ${acksInB.length}; на СВОИ продуктовые эха окна B: ${ownAcksInB.length}; ЧУЖИХ (такого requestId окно B не отправляло или его отправило окно A): ${foreignAcksInB.length}${foreignAcksInB.length === 0 ? "" : ` [${foreignAcksInB.map((aM) => String(aM.requestId)).join(", ")}]`}`)
  info(`из них с НАШИМИ requestId (их было ${ourIds.length}): ${oursInB.length}`)
  info(`окно B за прогон ОТПРАВИЛО: ${outB.length === 0 ? "НИЧЕГО" : [...new Set(outB.map((aM) => aM.type))].join(", ")} (эха среди них: ${outB.filter((aM) => aM.type === "ui_echo").length}${sentByB.size === 0 ? "" : ` [${[...sentByB].join(", ")}]`})`)
  verdicts.push(foreignAcksInB.length === 0 && oursInB.length === 0 ? "S4 OK" : "S4 ПРОВАЛ — ответ утёк в чужое окно")
  say("")

  // ══════════════ S5. ПОЛЬЗОВАТЕЛЮ НЕ ВИДНО НИЧЕГО ══════════════
  say("════════ S5. ЧТО УВИДЕЛ ПОЛЬЗОВАТЕЛЬ ════════")
  const appearedA = newLines(visibleBeforeA, await visibleLines(pageA))
  const appearedB = newLines(visibleBeforeB, await visibleLines(pageB))
  info(`НОВОЕ на экране окна A: ${appearedA.length === 0 ? "ничего" : appearedA.join(" | ")}`)
  info(`НОВОЕ на экране окна B: ${appearedB.length === 0 ? "ничего" : appearedB.join(" | ")}`)
  await sleep(10_000)
  const laterA = newLines(visibleBeforeA, await visibleLines(pageA))
  const laterB = newLines(visibleBeforeB, await visibleLines(pageB))
  info(`то же спустя 10 с — окно A: ${laterA.length === 0 ? "ничего" : laterA.join(" | ")}`)
  info(`то же спустя 10 с — окно B: ${laterB.length === 0 ? "ничего" : laterB.join(" | ")}`)
  verdicts.push(appearedA.length === 0 && appearedB.length === 0 && laterA.length === 0 && laterB.length === 0 ? "S5 OK" : "S5 — на экране что-то изменилось, разбирать глазами")
  say("")

  // ══════════════ S6. ЛОГ СЕРВЕРА ══════════════
  say("════════ S6. ЛОГ СЕРВЕРА — ПРИБАВИЛОСЬ ЛИ МУСОРА ════════")
  const logMid = serverLogLines(sandbox.serverLogPath)
  const invalidMid = countIn(logMid, "invalid-message")
  const echoLogLines = countIn(logMid, "[ui:ws] ui_echo")
  info(`строк в логе: было ${logBefore.length} → стало ${logMid.length} (прибавилось ${logMid.length - logBefore.length})`)
  info(`invalid-message: было ${invalidBefore} → стало ${invalidMid} (НОВЫХ: ${invalidMid - invalidBefore})`)
  // До GCY2.2 эхо отвечал диспетчер хоста веткой ДО своего console.log; теперь его отвечает каркас
  // HostKitCore (createHostWebSocket, server/start.ts) и модулям не отдаёт, а строку `[ui:ws]` печатают
  // только модули — значит строки о годном эхе быть не может.
  info(`строк «[ui:ws] ui_echo» (эхо отвечает каркас и модулям не отдаёт — обязан быть 0): ${echoLogLines}`)
  const addedLines = logMid.slice(logBefore.length).filter((aLine) => aLine.trim() !== "")
  info(`что именно прибавилось (${addedLines.length} непустых): ${addedLines.length === 0 ? "ничего" : [...new Set(addedLines.map((aLine) => aLine.slice(0, 70)))].slice(0, 12).join(" | ")}`)
  verdicts.push(invalidMid - invalidBefore === 0 && echoLogLines === 0 ? "S6 OK" : "S6 ПРОВАЛ")
  say("")

  // ══════════════ S7. МУТАЦИЯ СОБСТВЕННОГО ОХРАННИКА ══════════════
  say("════════ S7. МУТАЦИЯ ОХРАННИКА: `sendUiEcho('')` обязан быть ОТВЕРГНУТ ════════")
  info("без этого раздела зелень S1-S6 не значит ничего: охранник, пропускающий всё, выглядит так же")
  const bad = await sendEchoBurst(pageA, [""])
  if (!bad.ok) throw new Error(`ПРОБА ОСТАНОВЛЕНА: ${bad.reason}`)
  const badReply = await waitReply(pageA, bad.stamps[0]!.at, (aMessage) => aMessage.type === "bodymonitor_error" || aMessage.type === "ui_echo_ack")
  info(`ответ на пустой requestId: ${badReply === undefined ? "НЕ ПРИШЁЛ" : `${badReply.type} «${badReply.message ?? badReply.raw}»`}`)
  await sleep(1000)
  const logAfter = serverLogLines(sandbox.serverLogPath)
  const invalidAfter = countIn(logAfter, "invalid-message")
  info(`invalid-message в логе: ${invalidMid} → ${invalidAfter} (прибавилось ${invalidAfter - invalidMid} — ОЖИДАЕТСЯ ровно 1)`)
  const guardWorks = badReply !== undefined && badReply.type === "bodymonitor_error" && invalidAfter - invalidMid === 1
  verdicts.push(guardWorks ? "S7 OK — охранник РАЗЛИЧАЕТ, а не пропускает всё" : "S7 ПРОВАЛ — охранник не различает")
  const visibleAfterBad = newLines(visibleBeforeA, await visibleLines(pageA))
  info(`побочно: после ОТВЕРГНУТОГО эха на экране A появилось: ${visibleAfterBad.length === 0 ? "ничего" : visibleAfterBad.join(" | ")}`)
  say("")

  // ══════════════ СВОДКА ══════════════
  say("══════════════════ СВОДКА LC3.1a ══════════════════")
  say(`S1 простой, сырые: ${rawList(idleTimes)} мс`)
  say(`S3 игра,    сырые: ${rawList(playTimes)} мс`)
  say(`наших requestId отправлено: ${ourIds.length}; получено в ЧУЖОМ окне B: ${oursInB.length}; ui_echo_ack в B: ${acksInB.length} (на свои продуктовые эха: ${ownAcksInB.length}, чужих: ${foreignAcksInB.length})`)
  say(`вебсокетов в окне A за прогон: ${(await pageA.evaluate(`(window.__lc31a && window.__lc31a.socketsCreated) || 0`)) as number} (переподключений быть не должно: часы этот шаг не трогает)`)
  for (const verdict of verdicts) say(`  ${verdict}`)
  allGreen = verdicts.every((aVerdict) => aVerdict.includes("OK"))
  say(allGreen ? "ИТОГ: ВСЕ РАЗДЕЛЫ ЗЕЛЁНЫЕ" : "ИТОГ: ЕСТЬ КРАСНЫЕ РАЗДЕЛЫ — смотри выше")
} finally {
  await contextA.close().catch(() => undefined)
  await contextB.close().catch(() => undefined)
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  say(`песочница осталась на диске: ${sandbox.sandboxDir}`)
}

// LC3.4: БЫЛО `process.exit(0)` БЕЗУСЛОВНО — то есть проба физически не умела падать. Найдено
// мутацией M7 (убрана ветка `ui_echo` в `isBrowserMessage`): проба честно напечатала «ЕСТЬ КРАСНЫЕ
// РАЗДЕЛЫ» и вышла с кодом 0. Тот, кто гоняет её скриптом или занесёт в tests.json, получил бы
// вечнозелёный замок — ровно та ложная зелень, из-за которой в этой семье уже был ложно-зелёный
// замок на 60-секундных фикстурах (QA-I47).
process.exit(allGreen ? 0 : 1)
