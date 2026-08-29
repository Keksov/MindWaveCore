// ПРОБА LC3.2 (план liveness-clock) — СРОК НЕЛЬЗЯ ОТОДВИНУТЬ, НАЖИМАЯ КНОПКИ.
//
// ЗАЧЕМ. Часы живости считаются от ПЕРВОЙ неподтверждённой команды: очередь команд срок НЕ
// продлевает. Свойство не новое (оно из FSC3.2a), но правило гашения LC3.2 переписало обе ручки
// часов, и свойство обязано было ПЕРЕЖИТЬ правку. Цена его потери названа в самом коде: на мёртвом
// канале срок можно было бы отодвигать бесконечно, просто продолжая нажимать кнопки, — то есть
// обрыв не распознавался бы ровно у того пользователя, который активно работает.
//
// ПОЧЕМУ ЭТО НЕ САМООЧЕВИДНО ПОСЛЕ LC3.2. Теперь каждое взведение часов шлёт `ui_echo`. Если бы
// охранник «часы уже идут» стоял ПОСЛЕ отправки эха, каждая новая команда слала бы новое эхо и
// заводила бы новый отсчёт — срок поехал бы вперёд. Охранник стоит ПЕРЕД отправкой, и здесь это
// проверяется прогоном, а не чтением.
//
// УСТРОЙСТВО. Канал рвётся ОДНОСТОРОННЕ (клиент → сервер мёртв). Окно взводит часы, а затем КАЖДУЮ
// СЕКУНДУ шлёт ещё одну команду из `ANSWERED_MESSAGE_TYPES` — восемь раз подряд, то есть заведомо
// дольше срока 4912 мс. Все они уходят в чёрную дыру.
//
//   ЕСЛИ СВОЙСТВО ПОТЕРЯНО — обрыв не наступит вовсе (или наступит много позже последней команды).
//   ЕСЛИ СВОЙСТВО ЦЕЛО — обрыв наступит через ~4912 мс от ПЕРВОЙ команды, невзирая на остальные.
//
// Наблюдение только по следствию (LC-D11).
//
// Раннер — NODE, не bun.
// Запуск: node src/probe-lc32-deadline-not-postponed.ts [--headed]
// (нужна СВЕЖАЯ прод-сборка UI в MindWaveCore/server/public)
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
const SERVER_PORT = Number(argOf("server-port", "3388"))
const PROXY_PORT = Number(argOf("proxy-port", "3389"))

const DEAD_CHANNEL_SILENCE_MS = 4912
/** Сколько ещё команд шлём после первой и с каким шагом. 8 × 1000 мс = 8000 мс > срока. */
const EXTRA_COMMANDS = Number(argOf("extra", "8"))
const COMMAND_STEP_MS = Number(argOf("step", "1000"))
const OBSERVE_MS = 40_000
const SCHEDULE_SEC = 600
/**
 * Допуск на «сработало вовремя». Часы меряются `setTimeout` и `Date.now()`, поэтому точного
 * равенства не бывает; в замерах T-76 намолчало 4916-4924 мс при сроке 4912 мс. Беру 1500 мс —
 * это заведомо меньше ОДНОГО шага между командами (1000 мс) плюс запас, поэтому отличить
 * «от первой» от «от любой следующей» допуск не мешает.
 */
const TOLERANCE_MS = 1500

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

const scheduleXml = (aTitle: string): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${aTitle}</title>
  <author>uitest LC3.2</author>
  <schedule_description>LC3.2: фикстура пробы «срок не отодвигается» (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>LC32D GOLOS ODIN</description>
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

const storeView = async (aPage: Page): Promise<{ readonly state: string; readonly positionSec: number }> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    if (!store) return { state: '(нет стора)', positionSec: -1 }
    return { state: String(store.remoteTransportState), positionSec: Number(store.positionSec) }
  })()`)) as { readonly state: string; readonly positionSec: number }

/** Настоящий wsService со страницы — та же функция, что зовут кнопки транспорта. */
const sendReal = async (aPage: Page, aMessage: unknown): Promise<boolean> =>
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

// ── прогон ────────────────────────────────────────────────────────────────────────────────────

if (process.env["MW_SANDBOX_DIR"] !== undefined) {
  say("[проба] снимаю MW_SANDBOX_DIR")
  delete process.env["MW_SANDBOX_DIR"]
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lc32-deadline-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixture = join(sandbox.filesDir, "lc32d-alfa.gnaural")
await writeFile(fixture, scheduleXml("LC32D alfa"), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []
const consoleLines: { readonly at: number; readonly text: string }[] = []
const dropTraces = (): { readonly at: number; readonly text: string }[] =>
  consoleLines.filter((aLine) => aLine.text.includes("[ws] канал молчал"))

try {
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}; окно ходит через стенд ${stand.baseUrl}`)
  info(`срок часов ${DEAD_CHANNEL_SILENCE_MS} мс; после первой команды шлём ещё ${EXTRA_COMMANDS} штук с шагом ${COMMAND_STEP_MS} мс`)
  info(`то есть поток команд длится ${EXTRA_COMMANDS * COMMAND_STEP_MS} мс — заведомо дольше срока`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const page = await context.newPage()
  page.on("console", (aMessage) => consoleLines.push({ at: Date.now(), text: aMessage.text() }))
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })

  await transportButton(page, "play_arrow").click({ timeout: 30_000 })
  const playing = await waitUntil(() => storeView(page), (aV) => aV.state === "playing", 90_000)
  check("предусловие — движок играет", playing.ok, `транспорт=${playing.value.state} (за ${playing.ms} мс)`)
  if (!playing.ok) throw new Error("движок не запустился — проба недействительна")

  const upgradesAtBreak = stand.wsUpgradeCount()
  const dropsAtBreak = dropTraces().length
  const killed = stand.blackholeLiveWebSocketsClientToServer()
  check(
    "КОНТРОЛЬ ЧЕСТНОСТИ РАЗРЫВА — умерщвлена одна пара, разрыв ОДНОСТОРОННИЙ",
    killed >= 1 && stand.oneWayWebSocketPairs() === 1,
    `умерщвлено ${killed}; односторонних ${stand.oneWayWebSocketPairs()}`,
  )

  // ── ПЕРВАЯ КОМАНДА — от неё и должен считаться срок ─────────────────────────────────────────
  const firstAt = Date.now()
  const firstSent = await sendReal(page, { type: "audio_pause" })
  check("первая команда ушла (audio_pause) — часы пошли", firstSent, `send()=${String(firstSent)}`)
  info(`первая команда в ${new Date(firstAt).toISOString().slice(11, 23)}`)

  // ── ПОТОК ЕЩЁ КОМАНД: «нажимаем кнопки» дольше срока ────────────────────────────────────────
  const sentAtOffsets: number[] = []
  for (let i = 0; i < EXTRA_COMMANDS; i += 1) {
    await sleep(COMMAND_STEP_MS)
    const type = i % 2 === 0 ? "audio_resume" : "audio_pause"
    await sendReal(page, { type })
    sentAtOffsets.push(Date.now() - firstAt)
  }
  info(`ещё ${EXTRA_COMMANDS} команд ушли на отметках (мс от первой): ${sentAtOffsets.join(", ")}`)
  info(`последняя команда — на ${sentAtOffsets[sentAtOffsets.length - 1]} мс от первой`)

  // ── КОГДА СРАБОТАЛИ ЧАСЫ ────────────────────────────────────────────────────────────────────
  const detected = await waitUntil(
    async () => dropTraces().length - dropsAtBreak,
    (aCount) => aCount > 0,
    OBSERVE_MS,
    100,
  )
  const trace = dropTraces()[dropsAtBreak]
  const dropOffset = trace === undefined ? null : trace.at - firstAt
  const reconnected = await waitUntil(
    async () => stand.wsUpgradeCount() - upgradesAtBreak,
    (aCount) => aCount > 0,
    20_000,
    100,
  )

  say("")
  say("── что наблюдалось ──")
  info(`след dropDeadSocket: ${dropOffset === null ? "НЕ НАСТУПИЛ" : `${dropOffset} мс от ПЕРВОЙ команды`}`)
  if (trace !== undefined) info(`текст следа: «${trace.text}»`)
  info(`переподключение: ${reconnected.ok ? `есть (${reconnected.value} апгрейд)` : "НЕТ"}`)
  info(`последняя команда была на ${sentAtOffsets[sentAtOffsets.length - 1]} мс — если бы срок считался от НЕЁ, обрыв пришёлся бы на ~${(sentAtOffsets[sentAtOffsets.length - 1] ?? 0) + DEAD_CHANNEL_SILENCE_MS} мс`)
  say("")

  check(
    "ГЛАВНОЕ 1 — обрыв ВООБЩЕ наступил, несмотря на непрерывный поток команд",
    detected.ok,
    detected.ok ? `за ${dropOffset} мс` : `за ${OBSERVE_MS} мс следа нет — срок отодвигался командами (свойство ПОТЕРЯНО)`,
  )
  check(
    `ГЛАВНОЕ 2 — срок отсчитан от ПЕРВОЙ команды: обрыв на ~${DEAD_CHANNEL_SILENCE_MS} мс (допуск ${TOLERANCE_MS} мс), а НЕ от последней`,
    dropOffset !== null && Math.abs(dropOffset - DEAD_CHANNEL_SILENCE_MS) <= TOLERANCE_MS,
    dropOffset === null
      ? "обрыва не было"
      : `обрыв на ${dropOffset} мс; отклонение от срока ${dropOffset - DEAD_CHANNEL_SILENCE_MS} мс; от последней команды было бы ~${(sentAtOffsets[sentAtOffsets.length - 1] ?? 0) + DEAD_CHANNEL_SILENCE_MS} мс`,
  )
  check("ГЛАВНОЕ 3 — окно переподключилось", reconnected.ok, `апгрейдов ${reconnected.value}`)

  await context.close().catch(() => undefined)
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
    ? "probe-lc32-deadline-not-postponed: ЗЕЛЁНО — срок считается от ПЕРВОЙ неподтверждённой команды, кнопками его не отодвинуть"
    : `probe-lc32-deadline-not-postponed: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
