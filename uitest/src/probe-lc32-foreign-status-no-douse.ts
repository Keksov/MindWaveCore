// ПРОБА LC3.2 (план liveness-clock) — ОТРИЦАТЕЛЬНЫЙ КОНТРОЛЬ ПРАВИЛА ГАШЕНИЯ:
// ЧУЖОЙ `audio_status` ЧАСЫ НЕ ГАСИТ.
//
// ЗАЧЕМ ОНА НУЖНА ОТДЕЛЬНО ОТ LC1.2. Готовое устройство `probe-lc12-foreign-status.ts` доказало
// ДРУГОЕ и на здоровом канале: что чужие маршруты запуска кладут `audio_status` в молчащее окно за
// 4-185 мс. Часов там не было ВООБЩЕ (окно A ничего не слало), поэтому «гасит или не гасит» та проба
// ответить не могла — и не должна была. Здесь берётся её устройство (два окна, чужой запуск теми же
// маршрутами) и добавляется единственное, чего ей не хватало: В ОКНЕ A ИДУТ ЧАСЫ.
//
// ЧТО ДОКАЗЫВАЕТСЯ. Окно A на ОДНОСТОРОННЕ разорванном канале делает жест, который взводит часы
// (выбор файла в игре → долг остановки → `audio_stop`). Команда уходит в чёрную дыру. Пока часы
// тикают, ЧУЖОЕ окно B запускает воспроизведение — и в окно A сыплются чужие `audio_status`,
// потому что разрыв односторонний и направление «сервер → клиент» живо.
//
//   ДО ПОЧИНКИ (правило «гасит любое входящее») первый же чужой статус погасил бы часы, и обрыв не
//   был бы распознан НИКОГДА. Это и есть F-0049.
//   ПОСЛЕ ПОЧИНКИ (гасит только `ui_echo_ack` с нашим `requestId`) чужие статусы обязаны пройти
//   мимо, и часы обязаны дотикать до конца.
//
// ГЛАВНАЯ ПРОВЕРКА поэтому двойная и обе половины обязательны:
//   (1) чужие `audio_status` ДЕЙСТВИТЕЛЬНО пришли в окно A, пока часы шли (иначе гасить было
//       нечему, и зелень вакуумна);
//   (2) часы ВСЁ РАВНО сработали — след `dropDeadSocket` и новый апгрейд `/ws/ui`.
//
// Наблюдение только по СЛЕДСТВИЮ (LC-D11): продуктовый код ради этой пробы не инструментован.
//
// Раннер — NODE, не bun.
// Запуск: node src/probe-lc32-foreign-status-no-douse.ts [--headed]
// (нужна СВЕЖАЯ прод-сборка UI в MindWaveCore/server/public — проба её НЕ пересобирает)
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { startWsBreakStand, type WsBreakStand } from "./ws-break-stand.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3390"))
const PROXY_PORT = Number(argOf("proxy-port", "3391"))

const DEAD_CHANNEL_SILENCE_MS = 4912
/** Потолок наблюдения после жеста. С запасом на 4912 мс + лестницу переподключения. */
const OBSERVE_MS = Number(argOf("observe", "40000"))
const SCHEDULE_SEC = 600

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
  <author>uitest LC3.2</author>
  <schedule_description>LC3.2: фикстура отрицательного контроля (${SCHEDULE_SEC} с).</schedule_description>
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
  window.__lc32f = { inbound: [] }
  class TracedWebSocket extends Base {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', (ev) => {
        let type = '(не разобрано)'
        let extra = ''
        try {
          const m = JSON.parse(String(ev.data))
          if (m && typeof m.type === 'string') type = m.type
          if (m && m.type === 'audio_status') extra = String(m.transportState || '') + '/' + String(m.filePath || '(нет)')
        } catch (e) { void e }
        window.__lc32f.inbound.push({ t: Date.now(), type: type, extra: extra })
      })
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Traced {
  readonly t: number
  readonly type: string
  readonly extra: string
}

const inbound = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__lc32f && window.__lc32f.inbound) || []).slice()`)) as Traced[]

const byType = (aMessages: readonly Traced[]): string => {
  const counts = new Map<string, number>()
  for (const message of aMessages) counts.set(message.type, (counts.get(message.type) ?? 0) + 1)
  const parts = [...counts.entries()].sort((aLeft, aRight) => aRight[1] - aLeft[1]).map(([aType, aCount]) => `${aType}×${aCount}`)
  return parts.length === 0 ? "(ничего)" : parts.join(", ")
}

const storeView = async (aPage: Page): Promise<{ readonly state: string; readonly positionSec: number }> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    if (!store) return { state: '(нет стора)', positionSec: -1 }
    return { state: String(store.remoteTransportState), positionSec: Number(store.positionSec) }
  })()`)) as { readonly state: string; readonly positionSec: number }

/** Настоящий wsService со страницы — то же, что зовёт продукт. Здесь им пользуется ЧУЖОЕ окно B. */
const rawSend = async (aPage: Page, aMessage: unknown): Promise<boolean> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return false
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    return key ? provides[key].send(${JSON.stringify(aMessage)}) === true : false
  })()`)) as boolean

async function waitUntil<T>(
  aRead: () => Promise<T>,
  aOk: (aValue: T) => boolean,
  aTimeoutMs: number,
  aPollMs = 200,
): Promise<{ readonly value: T; readonly ok: boolean; readonly ms: number }> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await sleep(aPollMs)
  }
}

const transportButton = (aPage: Page, aIcon: string) =>
  aPage.locator(`.gnaural-transport-controls button:has(i:text-is("${aIcon}"))`).first()

async function pickFromDropdown(aPage: Page, aPath: string): Promise<void> {
  await aPage.locator(".audio-page__file-dropdown").first().click({ timeout: 15_000 })
  const list = aPage.locator(".audio-page__recent-list")
  await list.waitFor({ timeout: 15_000 })
  await list.locator(".q-item").filter({ hasText: aPath }).first().click({ timeout: 15_000 })
}

// ── прогон ────────────────────────────────────────────────────────────────────────────────────

if (process.env["MW_SANDBOX_DIR"] !== undefined) {
  say("[проба] снимаю MW_SANDBOX_DIR")
  delete process.env["MW_SANDBOX_DIR"]
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc32-foreign-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "lc32f-alfa.gnaural")
const fixtureB = join(sandbox.filesDir, "lc32f-beta.gnaural")
await writeFile(fixtureA, scheduleXml("LC32F alfa", ["LC32F GOLOS ODIN-AAA", "LC32F GOLOS DVA-AAA"]), "utf8")
await writeFile(fixtureB, scheduleXml("LC32F beta", ["LC32F GOLOS RAZ-BBB", "LC32F GOLOS DVA-BBB"]), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []
const consoleLines: { readonly at: number; readonly text: string }[] = []
const dropTraces = (): { readonly at: number; readonly text: string }[] =>
  consoleLines.filter((aLine) => aLine.text.includes("[ws] канал молчал"))

try {
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}`)
  info(`окно A (НАШЕ) — через стенд разрыва ${stand.baseUrl}`)
  info(`окно B (ЧУЖОЕ) — НАПРЯМУЮ к серверу, его канал разрывом не затронут`)
  info(`срок часов ${DEAD_CHANNEL_SILENCE_MS} мс; потолок наблюдения ${OBSERVE_MS} мс`)

  // ── окно B — ЧУЖОЕ, напрямую ────────────────────────────────────────────────────────────────
  const contextB = await browser.newContext()
  const pageB = await contextB.newPage()
  await pageB.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const upB = await waitUntil(() => storeView(pageB), (aV) => aV.state !== "(нет стора)", 60_000)
  check("чужое окно B поднялось (напрямую к серверу)", upB.ok, `за ${upB.ms} мс, транспорт=${upB.value.state}`)

  // ── окно A — НАШЕ, через стенд ──────────────────────────────────────────────────────────────
  const contextA = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await contextA.addInitScript(TRACE_INIT)
  const pageA = await contextA.newPage()
  pageA.on("console", (aMessage) => consoleLines.push({ at: Date.now(), text: aMessage.text() }))
  pageA.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await pageA.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(pageA, fixtureB)
  await pageA.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  await preloadFixture(pageA, fixtureA)

  // ── окно A играет ───────────────────────────────────────────────────────────────────────────
  await transportButton(pageA, "play_arrow").click({ timeout: 30_000 })
  const playing = await waitUntil(() => storeView(pageA), (aV) => aV.state === "playing", 90_000)
  check("предусловие — движок играет по команде окна A", playing.ok, `транспорт=${playing.value.state} (за ${playing.ms} мс)`)
  if (!playing.ok) throw new Error("движок не запустился — проба недействительна")

  // ── РАЗРЫВ ОДНОСТОРОННИЙ ────────────────────────────────────────────────────────────────────
  const upgradesAtBreak = stand.wsUpgradeCount()
  const dropsAtBreak = dropTraces().length
  const killed = stand.blackholeLiveWebSocketsClientToServer()
  check(
    "КОНТРОЛЬ ЧЕСТНОСТИ РАЗРЫВА — умерщвлена ровно одна пара, и она ОДНОСТОРОННЯЯ (счётчики стенда)",
    killed >= 1 && stand.liveWebSocketPairs() === 0 && stand.oneWayWebSocketPairs() === 1,
    `умерщвлено ${killed}; живых ${stand.liveWebSocketPairs()}; односторонних ${stand.oneWayWebSocketPairs()}`,
  )

  // ── ЖЕСТ ОКНА A: взводит часы (выбор файла в игре → долг остановки → audio_stop) ─────────────
  const inboundAtGesture = (await inbound(pageA)).length
  const gestureAt = Date.now()
  await pickFromDropdown(pageA, fixtureB)
  info(`жест окна A сделан (выбор файла B в игре) — команда ушла в чёрную дыру, часы пошли`)

  // ── ЧУЖОЙ ЗАПУСК, ПОКА ЧАСЫ ИДУТ, заведомо внутри срока 4912 мс ─────────────────────────────────
  // GCY3.7 (GCY-D25, GCY-D35): второй маршрут, R3 `bodymonitor_request_alpha_relaxation_start`, снят вместе
  // с мёртвой веткой сервера и её типом — клиента у него не было, теперь это неизвестный тип. Пауза 800 мс
  // перед ним оставлена, чтобы наблюдение начиналось с той же задержки, что и раньше.
  await sleep(400)
  const r2 = await rawSend(pageB, { type: "audio_alpha_relaxation_start", durationMin: 1 })
  info(`R2 audio_alpha_relaxation_start из ЧУЖОГО окна B на +${Date.now() - gestureAt} мс: send()=${String(r2)}`)
  await sleep(800)

  // ── НАБЛЮДЕНИЕ ──────────────────────────────────────────────────────────────────────────────
  let dropAt: number | null = null
  let dropText = ""
  let reconnectAt: number | null = null
  let foreignStatusesDuringWatch = 0
  for (;;) {
    const elapsed = Date.now() - gestureAt
    if (dropAt === null) {
      const trace = dropTraces()[dropsAtBreak]
      if (trace !== undefined) {
        dropAt = trace.at - gestureAt
        dropText = trace.text
        // Чужие статусы считаем СТРОГО за время, пока часы шли — от жеста до срабатывания.
        const seen = (await inbound(pageA)).slice(inboundAtGesture)
        foreignStatusesDuringWatch = seen.filter((aM) => aM.type === "audio_status" && aM.t <= trace.at).length
      }
    }
    if (reconnectAt === null && stand.wsUpgradeCount() > upgradesAtBreak) reconnectAt = elapsed
    if (dropAt !== null && reconnectAt !== null) break
    if (elapsed >= OBSERVE_MS) break
    await sleep(150)
  }

  const observedMs = Date.now() - gestureAt
  const seenAll = (await inbound(pageA)).slice(inboundAtGesture)
  const statuses = seenAll.filter((aM) => aM.type === "audio_status")
  // LC4.1 — ПОЧИНКА ЛГУЩЕЙ ДИАГНОСТИКИ (находка рецензента, §7.2 review-f0049.md).
  //
  // Счётчик выше заполняется ТОЛЬКО внутри ветки «часы сработали». Значит на СЛОМАННОЙ починке
  // (часы погашены чужим статусом — ровно то, что проба и стережёт) он оставался нулём, и проба
  // печатала «чужих статусов 0», хотя их пришло семь. Красный вердикт при этом был верен, но падал
  // не тот пункт: вместо «ГЛАВНОЕ 2 — статус погасил часы» краснел антивакуум «статусы не пришли»,
  // то есть проба обвиняла стенд вместо продукта. Диагностика, которая врёт ровно в тот момент,
  // ради которого проба написана, дороже отсутствующей: по ней пойдут искать не там.
  if (dropAt === null) {
    foreignStatusesDuringWatch = statuses.length
  }
  const at = (aMs: number | null): string => (aMs === null ? "НЕ НАСТУПИЛО" : `${aMs} мс`)

  say("")
  say("── что наблюдалось в окне A после жеста ──")
  info(`наблюдали ${observedMs} мс`)
  info(`след dropDeadSocket: ${at(dropAt)}${dropText === "" ? "" : ` — «${dropText}»`}`)
  info(`переподключение (апгрейд /ws/ui): ${at(reconnectAt)}`)
  info(`входящих в окно A после жеста: ${seenAll.length} — ${byType(seenAll)}`)
  info(`из них audio_status: ${statuses.length}${statuses.length === 0 ? "" : ` — ${statuses.map((aM) => aM.extra).join(" | ")}`}`)
  info(`audio_status, пришедших ПОКА ЧАСЫ ШЛИ: ${foreignStatusesDuringWatch}`)
  say("")

  // ── ГЛАВНОЕ, обе половины обязательны ───────────────────────────────────────────────────────
  check(
    "ГЛАВНОЕ 1 (антивакуум) — чужие audio_status ДЕЙСТВИТЕЛЬНО пришли в окно A, ПОКА ЧАСЫ ШЛИ (иначе гасить было нечему и зелень пустая)",
    foreignStatusesDuringWatch > 0,
    `${foreignStatusesDuringWatch} шт. за ${dropAt === null ? observedMs : dropAt} мс`,
  )
  check(
    "ГЛАВНОЕ 2 — ЧУЖОЙ СТАТУС ЧАСЫ НЕ ПОГАСИЛ: они дотикали и объявили канал мёртвым",
    dropAt !== null,
    dropAt === null ? `за ${observedMs} мс следа нет — часы погашены чужим статусом (F-0049 ЖИВА)` : `за ${dropAt} мс: «${dropText}»`,
  )
  check(
    "ГЛАВНОЕ 3 — окно переподключилось (новый апгрейд /ws/ui)",
    reconnectAt !== null,
    at(reconnectAt),
  )

  await contextA.close().catch(() => undefined)
  await contextB.close().catch(() => undefined)
  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await stand.close()
  await sandbox.stop()
}

say("")
if (failedNames.length > 0) {
  say("── какие именно проверки НЕ ПРОШЛИ ──")
  for (const name of failedNames) say(`  · ${name}`)
  say("")
}
say(
  failures === 0
    ? "probe-lc32-foreign-status-no-douse: ЗЕЛЁНО — чужой audio_status часы НЕ гасит, обрыв распознан"
    : `probe-lc32-foreign-status-no-douse: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
