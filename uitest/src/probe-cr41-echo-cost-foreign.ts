// ПРОБА РЕЦЕНЗЕНТА C(R), шаг LC4.1 — ЦЕНА ЭХА В БАЙТАХ И «ЗОНД НЕ ТРОГАЕТ ЧУЖУЮ ЖИВУЮ СЕССИЮ».
//
// Это НЕ замок и НЕ повтор чужой пробы. Она заведена потому, что три вопроса рецензии не закрыты
// ни одним существующим прогоном, и все три требуют ЗАМЕРА, а не чтения кода:
//
//   ВОПРОС 6 (цена эха). Отчёт починки признаёт прямо (§40.3 п.7): «цена эха в трафике не измерена
//   в байтах». Здесь она меряется: перехватывается КАЖДЫЙ кадр в обе стороны вместе с его длиной,
//   и в конце печатается доля эха в исходящем и во входящем потоке за реалистичную сессию.
//
//   ВОПРОС 2 (вето чужого запуска в новой редакции). В родительском плане окно, выбравшее файл при
//   подтверждённом простое, само слало `audio_stop` и убивало чужую живую сессию (T-75). Новая
//   форма (LC-D13) шлёт вместо команды служебное `ui_echo`. Существующие прогоны проверяют это на
//   МЁРТВОМ канале (T-77) — там зонд до сервера не доезжает вовсе, и «чужая сессия цела» истинно
//   само по себе. ЗДЕСЬ КАНАЛ ЖИВОЙ: эхо ДОЕЗЖАЕТ до сервера, пока чужое окно играет, и
//   проверяется, что от этого не происходит ничего.
//
//   ЩЕЛЬ, НАЗВАННАЯ САМОЙ ПОЧИНКОЙ (§55.3 п.1). «Сервер отвечает ТОМУ ЖЕ сокету, а не publish
//   мутацией не проверено ни разу: если бы кто-то заменил `aSocket.send` на `publish("ui")`, ни
//   один наш прогон бы не покраснел». Мутировать серверный файл нельзя (в нём незакоммиченные
//   правки параллельной сессии), поэтому свойство проверяется НАБЛЮДЕНИЕМ с двух сторон разом:
//   наше окно получает ответ на каждое своё эхо, чужое окно не получает НИ ОДНОГО.
//
// ЧТО ЗДЕСЬ СЧИТАЕТСЯ ЧЕСТНЫМ НАБЛЮДЕНИЕМ. Продуктовый код не инструментуется (LC-D11). Кадры
// считаются надстройкой над `WebSocket` в самой странице: прозрачный наследник для входящих и
// обёртка `send` для исходящих — она передаёт данные дальше без изменений и только меряет длину.
// Продуктовые ручки зовутся НАСТОЯЩИЕ, через тот же `provide`, которым пользуется само приложение
// (`Symbol(gnaural-ws)`): переписывать их в пробе значило бы мерить свою копию, а не продукт.
//
// АНТИВАКУУМ. «Ложных обрывов нет» и «чужая сессия цела» — выводы по ОТСУТСТВИЮ. Поэтому:
//   * фаза 1 обязана увидеть НЕНУЛЕВОЕ число ушедших эх и вернувшихся ответов, иначе часы не
//     заводились вовсе и вся зелень ничего не значит;
//   * фаза 3 обязана увидеть, что чужая сессия ДЕЙСТВИТЕЛЬНО играла (позиция росла), иначе
//     «не тронули» истинно само по себе;
//   * фаза 4 рвёт канал односторонне тем же стендом и требует, чтобы оба детектора сработали —
//     без неё «ноль обрывов» в фазах 1-3 не доказывает ничего.
//
// Раннер — NODE, не bun (bun виснет на chromium.launch()).
// Запуск: node src/probe-cr41-echo-cost-foreign.ts [--headed] [--pause=6000]
// (нужна СВЕЖАЯ прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { countLines, logSize, logTail, startWsBreakStand, type WsBreakStand } from "./ws-break-stand.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3402"))
const PROXY_PORT = Number(argOf("proxy-port", "3403"))

/** Срок распознавания смерти канала в продукте (ws.ts, DEAD_CHANNEL_SILENCE_MS). НЕ меняется. */
const DEAD_CHANNEL_SILENCE_MS = 4912
/** Пауза после каждого действия фазы 1. Больше срока: часы без парного эха дотикали бы в неё. */
const PAUSE_MS = Number(argOf("pause", "6000"))
const SCHEDULE_SEC = 600
const WAIT_MS = 30_000
/** Сколько эх шлём в фазе 3 подряд, пока чужое окно играет. */
const FOREIGN_ECHO_COUNT = 30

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
  <author>uitest CR4.1</author>
  <schedule_description>CR4.1: фикстура рецензентской пробы (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

// ── СЧЁТЧИК КАДРОВ В ОБЕ СТОРОНЫ ──────────────────────────────────────────────────────────────
//
// Входящие — прозрачный наследник (приём агента A, ничего не меняет). Исходящие — обёртка над
// `send`, которая ПЕРЕДАЁТ АРГУМЕНТ ДАЛЬШЕ БЕЗ ИЗМЕНЕНИЙ и только меряет его длину. Длина берётся
// в БАЙТАХ (TextEncoder), а не в символах: полезная нагрузка вся ASCII, но полагаться на это
// нельзя — имена файлов бывают кириллическими.
const TRACE_INIT = `(() => {
  const Base = window.WebSocket
  const enc = new TextEncoder()
  const sizeOf = (d) => {
    try {
      if (typeof d === 'string') return enc.encode(d).length
      if (d && typeof d.byteLength === 'number') return d.byteLength
      if (d && typeof d.size === 'number') return d.size
    } catch (e) { void e }
    return 0
  }
  window.__cr41 = { inbound: [], outbound: [] }
  class TracedWebSocket extends Base {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', (ev) => {
        let type = '(не разобрано)'
        try { const m = JSON.parse(String(ev.data)); if (m && typeof m.type === 'string') type = m.type } catch (e) { void e }
        window.__cr41.inbound.push({ t: Date.now(), type: type, bytes: sizeOf(ev.data) })
      })
    }
    send(data) {
      let type = '(не разобрано)'
      try { const m = JSON.parse(String(data)); if (m && typeof m.type === 'string') type = m.type } catch (e) { void e }
      window.__cr41.outbound.push({ t: Date.now(), type: type, bytes: sizeOf(data) })
      return super.send(data)
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Frame {
  readonly t: number
  readonly type: string
  readonly bytes: number
}

const inbound = async (aPage: Page): Promise<Frame[]> =>
  (await aPage.evaluate(`((window.__cr41 && window.__cr41.inbound) || []).slice()`)) as Frame[]

const outbound = async (aPage: Page): Promise<Frame[]> =>
  (await aPage.evaluate(`((window.__cr41 && window.__cr41.outbound) || []).slice()`)) as Frame[]

const byType = (aFrames: readonly Frame[]): string => {
  const counts = new Map<string, { n: number; bytes: number }>()
  for (const frame of aFrames) {
    const cur = counts.get(frame.type) ?? { n: 0, bytes: 0 }
    counts.set(frame.type, { n: cur.n + 1, bytes: cur.bytes + frame.bytes })
  }
  const parts = [...counts.entries()]
    .sort((aLeft, aRight) => aRight[1].n - aLeft[1].n)
    .map(([aType, aStat]) => `${aType}×${aStat.n} (${aStat.bytes} Б)`)
  return parts.length === 0 ? "(ничего)" : parts.join(", ")
}

const totalBytes = (aFrames: readonly Frame[]): number => aFrames.reduce((aSum, aFrame) => aSum + aFrame.bytes, 0)
const ofType = (aFrames: readonly Frame[], aType: string): Frame[] => aFrames.filter((aFrame) => aFrame.type === aType)

interface StoreView {
  readonly remoteTransportState: string
  readonly selectedPath: string | null
  readonly positionSec: number
  readonly canStop: boolean
  readonly lastError: string | null
}

const NO_STORE = "(нет стора)"

const storeView = async (aPage: Page): Promise<StoreView> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    if (!store) return { remoteTransportState: ${JSON.stringify(NO_STORE)}, selectedPath: null, positionSec: -1, canStop: false, lastError: null }
    return {
      remoteTransportState: String(store.remoteTransportState),
      selectedPath: store.selectedPath ?? null,
      positionSec: Number(store.positionSec ?? -1),
      canStop: store.canStop === true,
      lastError: store.lastError ?? null,
    }
  })()`)) as StoreView

/** НАСТОЯЩАЯ продуктовая ручка — та же, что зовёт само приложение (`useWsService()`). */
const wsHandle = (aExpr: string): string => `(() => {
  const root = document.querySelector('#q-app')
  const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
  if (!provides) return 'нет provides'
  const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
  if (!key) return 'нет ключа gnaural-ws'
  const ws = provides[key]
  return ${aExpr}
})()`

const transportButton = (aPage: Page, aIcon: string) =>
  aPage.locator(`.gnaural-transport-controls button:has(i:text-is("${aIcon}"))`).first()

async function pickFromDropdown(aPage: Page, aPath: string): Promise<void> {
  await aPage.locator(".audio-page__file-dropdown").first().click({ timeout: 15_000 })
  const list = aPage.locator(".audio-page__recent-list")
  await list.waitFor({ timeout: 15_000 })
  await list.locator(".q-item").filter({ hasText: aPath }).first().click({ timeout: 15_000 })
}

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

if (process.env["MW_SANDBOX_DIR"] !== undefined) {
  say("[проба] снимаю MW_SANDBOX_DIR: проба пишет свои фикстуры и запускает движок")
  delete process.env["MW_SANDBOX_DIR"]
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `cr41-echo-cost-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "cr41-alfa.gnaural")
const fixtureB = join(sandbox.filesDir, "cr41-beta.gnaural")
const fixtureF = join(sandbox.filesDir, "cr41-chuzhoy.gnaural")
await writeFile(fixtureA, scheduleXml("CR41 alfa", ["CR41 GOLOS ODIN-AAA", "CR41 GOLOS DVA-AAA"]), "utf8")
await writeFile(fixtureB, scheduleXml("CR41 beta", ["CR41 GOLOS RAZ-BBB", "CR41 GOLOS DVA-BBB", "CR41 GOLOS TRI-BBB"]), "utf8")
await writeFile(fixtureF, scheduleXml("CR41 chuzhoy", ["CR41 CHUZHOY ODIN", "CR41 CHUZHOY DVA"]), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []

interface ConsoleLine {
  readonly at: number
  readonly text: string
}
const consoleLines: ConsoleLine[] = []
const dropTraces = (): ConsoleLine[] => consoleLines.filter((aLine) => aLine.text.includes("[ws] канал молчал"))

try {
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}; НАШЕ окно ходит через стенд ${stand.baseUrl}`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`срок распознавания в продукте ${DEAD_CHANNEL_SILENCE_MS} мс; пауза после действия ${PAUSE_MS} мс`)

  // НАШЕ окно — через стенд (чтобы в фазе 4 его можно было разорвать), фикстура A предзагружена.
  const context = await browser.newContext()
  await context.addInitScript(TRACE_INIT)
  const page = await context.newPage()
  page.on("console", (aMessage) => consoleLines.push({ at: Date.now(), text: aMessage.text() }))
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })
  // Оба файла — в «недавние», чтобы работал маршрут списка. preloadFixture зовёт стор напрямую:
  // это подготовка, а не жест (тот же приём, что у probe-lc33).
  await preloadFixture(page, fixtureB)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  await preloadFixture(page, fixtureA)
  const up = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState !== NO_STORE, 60_000)
  check("наше окно поднялось (через стенд)", up.ok, `за ${up.ms} мс, transport=${up.value.remoteTransportState}`)

  const idle = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "idle", WAIT_MS)
  check("предусловие — сервер подтвердил ПРОСТОЙ (это и есть состояние F-0050)", idle.ok, `за ${idle.ms} мс`)

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // ФАЗА 1 — ЦЕНА ЭХА НА РЕАЛИСТИЧНОЙ СЕССИИ (ВОПРОС 6) + ЛОЖНЫХ ОБРЫВОВ НЕТ (ВОПРОС 4)
  // ════════════════════════════════════════════════════════════════════════════════════════════
  say("")
  say("── ФАЗА 1: цена эха на реалистичной сессии, канал ЗДОРОВЫЙ ──")
  const phase1StartedAt = Date.now()
  const outAtPhase1 = (await outbound(page)).length
  const inAtPhase1 = (await inbound(page)).length
  const upgradesAtPhase1 = stand.wsUpgradeCount()
  const dropsAtPhase1 = dropTraces().length

  const step = async (aName: string, aDo: () => Promise<void>): Promise<void> => {
    const before = Date.now()
    await aDo()
    await sleep(PAUSE_MS)
    const drops = dropTraces().length - dropsAtPhase1
    const ups = stand.wsUpgradeCount() - upgradesAtPhase1
    info(`${aName}: ${Date.now() - before} мс (пауза ${PAUSE_MS} мс > срока); обрывов накопительно ${drops}, лишних апгрейдов ${ups}`)
  }

  await step("1. выбор файла A в ПОДТВЕРЖДЁННОМ ПРОСТОЕ (новый путь LC3.3)", async () => {
    await pickFromDropdown(page, fixtureA)
  })
  await step("2. пуск", async () => {
    await transportButton(page, "play_arrow").click({ timeout: 30_000 })
    await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", WAIT_MS)
  })
  await step("3. перемотка", async () => {
    await page.evaluate(wsHandle(`String(ws.send({ type: 'audio_seek', positionSec: 42 }))`))
  })
  await step("4. пауза", async () => {
    await transportButton(page, "pause").click({ timeout: 30_000 })
    await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "paused", WAIT_MS)
  })
  await step("5. продолжить (кнопка play_circle)", async () => {
    await transportButton(page, "play_circle").click({ timeout: 30_000 })
    await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", WAIT_MS)
  })
  await step("6. выбор файла B В ИГРЕ (долг остановки → audio_stop)", async () => {
    await pickFromDropdown(page, fixtureB)
  })
  await step("7. пуск B", async () => {
    await transportButton(page, "play_arrow").click({ timeout: 30_000 })
    await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", WAIT_MS)
  })
  await step("8. стоп", async () => {
    await transportButton(page, "stop").click({ timeout: 30_000 })
    await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "idle", WAIT_MS)
  })
  await step("9. выбор файла A в ПОДТВЕРЖДЁННОМ ПРОСТОЕ (повторно)", async () => {
    await pickFromDropdown(page, fixtureA)
  })

  const phase1Ms = Date.now() - phase1StartedAt
  const out1 = (await outbound(page)).slice(outAtPhase1)
  const in1 = (await inbound(page)).slice(inAtPhase1)
  const echoOut = ofType(out1, "ui_echo")
  const echoIn = ofType(in1, "ui_echo_ack")

  say("")
  say(`── ФАЗА 1: что намеряно за ${phase1Ms} мс (${(phase1Ms / DEAD_CHANNEL_SILENCE_MS).toFixed(1)}× срока) ──`)
  info(`ИСХОДЯЩИЕ: ${out1.length} кадров, ${totalBytes(out1)} байт — ${byType(out1)}`)
  info(`ВХОДЯЩИЕ:  ${in1.length} кадров, ${totalBytes(in1)} байт — ${byType(in1)}`)
  info(`ЭХО: ушло ${echoOut.length} (${totalBytes(echoOut)} Б), вернулось ${echoIn.length} (${totalBytes(echoIn)} Б)`)
  const outShare = out1.length === 0 ? 0 : (100 * echoOut.length) / out1.length
  const outByteShare = totalBytes(out1) === 0 ? 0 : (100 * totalBytes(echoOut)) / totalBytes(out1)
  const inByteShare = totalBytes(in1) === 0 ? 0 : (100 * totalBytes(echoIn)) / totalBytes(in1)
  info(`ДОЛЯ ЭХА: исходящих кадров ${outShare.toFixed(1)} %, исходящих байт ${outByteShare.toFixed(2)} %, входящих байт ${inByteShare.toFixed(3)} %`)
  info(`средний размер одного ui_echo ${echoOut.length === 0 ? 0 : Math.round(totalBytes(echoOut) / echoOut.length)} Б, одного ui_echo_ack ${echoIn.length === 0 ? 0 : Math.round(totalBytes(echoIn) / echoIn.length)} Б`)

  // ── ВРЕМЯ ОБОРОТА ЭХА ПОД НАСТОЯЩИМ ФОНОМ (ВОПРОС 5: ЧЕМ ДЕРЖИТСЯ СРОК 4912 мс) ─────────────
  // Эха неподтверждённого никогда не бывает двух сразу (охранник «часы уже идут»), поэтому пары
  // сопоставляются по порядку — это не догадка, а следствие устройства. Если длин не поровну,
  // сопоставляем по меньшей и говорим об этом.
  const pairs = Math.min(echoOut.length, echoIn.length)
  const rtts: number[] = []
  for (let i = 0; i < pairs; i += 1) rtts.push((echoIn[i]?.t ?? 0) - (echoOut[i]?.t ?? 0))
  const sorted = [...rtts].sort((aLeft, aRight) => aLeft - aRight)
  const worstRtt = sorted.length === 0 ? -1 : (sorted[sorted.length - 1] ?? -1)
  const medRtt = sorted.length === 0 ? -1 : (sorted[Math.floor(sorted.length / 2)] ?? -1)
  info(`ОБОРОТ ЭХА (мс, по парам в порядке): ${rtts.join(" / ")}`)
  info(`оборот эха: медиана ${medRtt} мс, ХУДШИЙ ${worstRtt} мс — против срока ${DEAD_CHANNEL_SILENCE_MS} мс это запас ${worstRtt <= 0 ? "> 4912×" : `${Math.round(DEAD_CHANNEL_SILENCE_MS / Math.max(worstRtt, 1))}×`}`)
  info(`фон, за которым эхо стояло в очереди: входящих ${in1.length}, из них spectrogram:* ${in1.filter((aF) => aF.type.startsWith("spectrogram:")).length}, суммарно ${totalBytes(in1)} байт`)

  check(
    "АНТИВАКУУМ 1 — часы В ЭТОМ ПРОГОНЕ ДЕЙСТВИТЕЛЬНО ЗАВОДИЛИСЬ (эхо ушло и ответ вернулся)",
    echoOut.length > 0 && echoIn.length > 0,
    `ушло ${echoOut.length}, вернулось ${echoIn.length}`,
  )
  check(
    "ГЛАВНОЕ 1 (вопрос 4) — на ЗДОРОВОМ канале за всю сессию НИ ОДНОГО ложного обрыва",
    dropTraces().length - dropsAtPhase1 === 0,
    `следов dropDeadSocket ${dropTraces().length - dropsAtPhase1} за ${phase1Ms} мс`,
  )
  check(
    "ГЛАВНОЕ 2 (вопрос 4) — ни одного лишнего апгрейда /ws/ui (связь не рвалась и не поднималась заново)",
    stand.wsUpgradeCount() - upgradesAtPhase1 === 0,
    `новых апгрейдов ${stand.wsUpgradeCount() - upgradesAtPhase1}`,
  )
  check(
    "ГЛАВНОЕ 3 (вопрос 6) — на каждое ушедшее эхо вернулся ровно один ответ (потерь нет)",
    echoOut.length === echoIn.length,
    `ушло ${echoOut.length}, вернулось ${echoIn.length}`,
  )

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // ФАЗА 2 — ХУДШИЙ СЛУЧАЙ ЦЕНЫ: ЖЕСТЫ ПОДРЯД, БЕЗ ПАУЗ
  // ════════════════════════════════════════════════════════════════════════════════════════════
  say("")
  say("── ФАЗА 2: десять выборов файла ПОДРЯД без пауз — худший случай цены ──")
  const outAtPhase2 = (await outbound(page)).length
  const inAtPhase2 = (await inbound(page)).length
  const phase2StartedAt = Date.now()
  for (let i = 0; i < 10; i += 1) {
    await pickFromDropdown(page, i % 2 === 0 ? fixtureB : fixtureA)
  }
  await sleep(PAUSE_MS)
  const phase2Ms = Date.now() - phase2StartedAt
  const out2 = (await outbound(page)).slice(outAtPhase2)
  const in2 = (await inbound(page)).slice(inAtPhase2)
  const echoOut2 = ofType(out2, "ui_echo")
  const echoIn2 = ofType(in2, "ui_echo_ack")
  info(`за ${phase2Ms} мс: исходящих ${out2.length} (${totalBytes(out2)} Б) — ${byType(out2)}`)
  info(`эхо ушло ${echoOut2.length} (${totalBytes(echoOut2)} Б), ответов ${echoIn2.length}`)
  check(
    "ФАЗА 2 — десять жестов подряд стоят НЕ БОЛЬШЕ десяти эх (охранник «часы уже идут» работает)",
    echoOut2.length <= 10,
    `эх ${echoOut2.length} на 10 жестов`,
  )
  check(
    "ФАЗА 2 — и при этом канал НЕ порвался ни разу",
    dropTraces().length - dropsAtPhase1 === 0 && stand.wsUpgradeCount() - upgradesAtPhase1 === 0,
    `обрывов ${dropTraces().length - dropsAtPhase1}, апгрейдов ${stand.wsUpgradeCount() - upgradesAtPhase1}`,
  )

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // ФАЗА 3 — ЗОНД НЕ ТРОГАЕТ ЧУЖУЮ ЖИВУЮ СЕССИЮ (ВОПРОС 2) И ОТВЕТ ИДЁТ ТОЛЬКО ОТПРАВИТЕЛЮ
  // ════════════════════════════════════════════════════════════════════════════════════════════
  say("")
  say("── ФАЗА 3: чужое окно ИГРАЕТ, наше окно шлёт эхо по ЖИВОМУ каналу ──")
  // Стоп перед фазой: наше окно не должно ничего играть, иначе «чужая сессия» будет нашей.
  await page.evaluate(wsHandle(`String(ws.send({ type: 'audio_stop' }))`))
  await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "idle", WAIT_MS)
  await sleep(500)

  // ЧУЖОЕ окно — НАПРЯМУЮ к серверу, мимо стенда: его канал наш разрыв не затронет, и оно
  // считает свои входящие своим счётчиком.
  const foreignContext = await browser.newContext()
  await foreignContext.addInitScript(TRACE_INIT)
  const foreign = await foreignContext.newPage()
  await foreign.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(foreign, fixtureF)
  await foreign.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  const foreignUp = await waitUntil(() => storeView(foreign), (aV) => aV.remoteTransportState !== NO_STORE, 60_000)
  check("чужое окно поднялось (напрямую к серверу)", foreignUp.ok, `за ${foreignUp.ms} мс`)
  await transportButton(foreign, "play_arrow").click({ timeout: 30_000 })
  const foreignPlaying = await waitUntil(() => storeView(foreign), (aV) => aV.remoteTransportState === "playing", WAIT_MS)
  check("ЧУЖАЯ СЕССИЯ ЖИВА — чужое окно играет свой файл", foreignPlaying.ok, `за ${foreignPlaying.ms} мс`)

  const posBefore = await waitUntil(() => storeView(foreign), (aV) => aV.positionSec > 1.0, WAIT_MS)
  check(
    "АНТИВАКУУМ 2 — чужая сессия ДЕЙСТВИТЕЛЬНО играет (позиция растёт), иначе «не тронули» истинно само по себе",
    posBefore.ok,
    `позиция ${posBefore.value.positionSec} с`,
  )

  const logBeforeEchoes = logSize(sandbox.serverLogPath)
  const foreignInBefore = (await inbound(foreign)).length
  const ourInBefore = (await inbound(page)).length
  const foreignPos1 = (await storeView(foreign)).positionSec

  // Шлём ЭХО НАСТОЯЩЕЙ ПРОДУКТОВОЙ РУЧКОЙ (`wsService.sendUiEcho`), по одному, с нашими id.
  const echoIds: string[] = []
  for (let i = 0; i < FOREIGN_ECHO_COUNT; i += 1) {
    const id = `cr41-${i}-${Math.random().toString(36).slice(2, 8)}`
    echoIds.push(id)
    const sent = await page.evaluate(wsHandle(`String(ws.sendUiEcho(${JSON.stringify(id)}))`))
    if (sent !== "true") info(`эхо ${id}: sendUiEcho вернул «${String(sent)}»`)
    await sleep(60)
  }
  // Плюс ПЯТЬ вызовов НАСТОЯЩЕЙ ручки выбора файла — `watchChannelLiveness()`, той самой, которую
  // зовёт `selectWith`. У неё нет параметров, поэтому подсунуть ей что-то нельзя.
  for (let i = 0; i < 5; i += 1) {
    await page.evaluate(wsHandle(`(ws.watchChannelLiveness(), 'ok')`))
    await sleep(120)
  }
  await sleep(1500)

  const logAfterEchoes = logTail(sandbox.serverLogPath, logBeforeEchoes)
  const engineCommands =
    countLines(logAfterEchoes, "[ui:ws] audio_") + countLines(logAfterEchoes, "[ui:ws] bodymonitor_request_")
  const foreignIn = (await inbound(foreign)).slice(foreignInBefore)
  const ourIn = (await inbound(page)).slice(ourInBefore)
  const ourAcks = ofType(ourIn, "ui_echo_ack")
  const foreignAcks = ofType(foreignIn, "ui_echo_ack")
  const foreignAfter = await storeView(foreign)

  say("")
  info(`послано эх настоящей ручкой: ${FOREIGN_ECHO_COUNT} + 5 вызовов watchChannelLiveness()`)
  info(`наше окно получило ui_echo_ack: ${ourAcks.length}`)
  info(`ЧУЖОЕ окно получило ui_echo_ack: ${foreignAcks.length} (всего входящих у него ${foreignIn.length} — ${byType(foreignIn)})`)
  info(`лог сервера за это окно: строк [ui:ws] всего ${logAfterEchoes.filter((aLine) => aLine.includes("[ui:ws] ")).length}, из них команд движку ${engineCommands}`)
  info(`чужая сессия: transport=${foreignAfter.remoteTransportState}, позиция ${foreignPos1} → ${foreignAfter.positionSec} с`)

  check(
    "ГЛАВНОЕ 4 (вопрос 2) — чужая живая сессия НЕ ТРОНУТА: играет и позиция выросла",
    foreignAfter.remoteTransportState === "playing" && foreignAfter.positionSec > foreignPos1,
    `transport=${foreignAfter.remoteTransportState}, ${foreignPos1} → ${foreignAfter.positionSec} с`,
  )
  check(
    "ГЛАВНОЕ 5 (вопрос 2) — эхо НЕ ПОРОДИЛО НИ ОДНОЙ команды движку в логе сервера",
    engineCommands === 0,
    `команд движку ${engineCommands}`,
  )
  check(
    "ГЛАВНОЕ 6 — на каждое эхо пришёл ответ НАМ (иначе часы бы дотикали)",
    ourAcks.length >= FOREIGN_ECHO_COUNT,
    `ответов ${ourAcks.length} при ${FOREIGN_ECHO_COUNT} посланных эхах (+ до 5 от watchChannelLiveness)`,
  )
  check(
    "ГЛАВНОЕ 7 (щель §55.3 п.1) — ЧУЖОЕ окно не получило НИ ОДНОГО ui_echo_ack: сервер отвечает aSocket.send, а не publish",
    foreignAcks.length === 0,
    `у чужого окна ui_echo_ack ${foreignAcks.length} из ${foreignIn.length} входящих`,
  )
  check(
    "АНТИВАКУУМ 3 — чужое окно В ЭТО ЖЕ ВРЕМЯ получало другие сообщения (его канал жив, счётчик не мёртв)",
    foreignIn.length > 0,
    `входящих у чужого окна ${foreignIn.length}`,
  )

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // ФАЗА 4 — САМОПРОВЕРКА ДЕТЕКТОРОВ (без неё зелень фаз 1-3 не значит ничего)
  // ════════════════════════════════════════════════════════════════════════════════════════════
  say("")
  say("── ФАЗА 4: односторонний разрыв НАШЕГО канала — детекторы обязаны сработать ──")
  const dropsBeforeBreak = dropTraces().length
  const upgradesBeforeBreak = stand.wsUpgradeCount()
  const killed = stand.blackholeLiveWebSocketsClientToServer()
  check(
    "ФАЗА 4: разрыв честен по счётчикам — умерщвлена ≥1 пара, живых (обе стороны) 0, односторонних 1",
    killed >= 1 && stand.liveWebSocketPairs() === 0 && stand.oneWayWebSocketPairs() === 1,
    `умерщвлено ${killed}, живых ${stand.liveWebSocketPairs()}, односторонних ${stand.oneWayWebSocketPairs()}`,
  )
  await pickFromDropdown(page, fixtureB)
  const fired = await waitUntil(
    async () => ({ drops: dropTraces().length - dropsBeforeBreak, ups: stand.wsUpgradeCount() - upgradesBeforeBreak }),
    (aV) => aV.drops > 0 && aV.ups > 0,
    20_000,
    200,
  )
  const trace = dropTraces().slice(dropsBeforeBreak)[0]
  check(
    "ФАЗА 4 (антивакуум всей пробы) — ОБА детектора сработали на разорванном канале",
    fired.ok,
    `за ${fired.ms} мс: обрывов ${fired.value.drops}, апгрейдов ${fired.value.ups}${trace === undefined ? "" : `; «${trace.text}»`}`,
  )

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))

  await foreignContext.close().catch(() => undefined)
  await context.close().catch(() => undefined)
} finally {
  await stand.close().catch(() => undefined)
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}

say("")
if (failures === 0) {
  say("probe-cr41-echo-cost-foreign: ЗЕЛЁНО")
} else {
  say("── какие именно проверки НЕ ПРОШЛИ ──")
  for (const name of failedNames) say(`  · ${name}`)
  say(`probe-cr41-echo-cost-foreign: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`)
}
// Код возврата обязан зависеть от вердиктов (урок LC3.4: probe-lc31a не умела падать вовсе).
process.exit(failures === 0 ? 0 : 1)
