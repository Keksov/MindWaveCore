// LC3.1 (план liveness-clock) — ЗАМОК T-77 находки F-0050, вторая граница гарантии QA-I47:
// ПОСЛЕ ВЫБОРА ФАЙЛА В ПОДТВЕРЖДЁННОМ ПРОСТОЕ ОКНО НЕ ИМЕЕТ ПРАВА ОСТАВАТЬСЯ СЛЕПЫМ НАВСЕГДА.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПРОСТЫМИ СЛОВАМИ, ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ
//
// Окно постояло, сервер простаивал, и окно это ВИДЕЛО — пришёл снимок `idle`. Потом связь тихо
// умерла: полуоткрытый сокет, без close-фрейма, чип связи по-прежнему зелёный. Затем на сервере
// ЧУЖОЙ маршрут запустил файл A — вторая вкладка нажала «Пуск». А в исходном окне пользователь
// выбирает файл B.
//
// При ПОДТВЕРЖДЁННОМ простое выбор файла не шлёт серверу НИЧЕГО: останавливать, по сведениям
// клиента, нечего (`stopLiveSession()` возвращает true, не тронув сокет; `noteUserSelection` при
// подтверждённом простое обнуляет свежую команду и выходит — это починка FSC3.6, вето чужого
// запуска, и трогать её нельзя). Значит часы живости не заводятся ВОВСЕ, и окно остаётся слепым
// НАВСЕГДА. Измерено рецензентом (FSC4.2, вопрос 3): стопа нет, уведомления нет, переподключения
// НЕТ за 20 000 мс при сроке распознавания 4912 мс, движок играет A на двадцатой секунде.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПОРЯДОК ШАГОВ ВЗЯТ ИЗ НАХОДКИ, И ЕГО НЕЛЬЗЯ ПЕРЕСТАВЛЯТЬ
//
//   1. окно дождалось снимка `idle` — простой ПОДТВЕРЖДЁН;
//   2. канал тихо умер — полуоткрытый сокет, разрыв ОБОЮДНЫЙ (без него окно узнало бы про чужой
//      запуск из входящего статуса и слепым бы не было — случай был бы другой);
//   3. на сервере ЧУЖОЙ маршрут запустил файл A;
//   4. в исходном окне пользователь выбирает файл B.
//
// Подтверждённость простоя проверяется НАБЛЮДАЕМО, а не чтением приватного поля:
// `remoteStateConfirmed` наружу не отдаётся (`GnauralCore/ui/stores/audio.ts:206` — обычный `let`),
// а ставится он ровно приходом `audio_status` (там же, :1163-1164). Поэтому замок трассирует
// входящие прозрачным наследником WebSocket и требует, чтобы окно УВИДЕЛО `audio_status` с `idle`
// до разрыва.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ЗАМОК ПРОВЕРЯЕТ СЛЕДСТВИЕ, А НЕ МЕХАНИЗМ
//
// Форму починки владелец выбрал (LC-D13: `ui_echo` → `ui_echo_ack`). В ЭТОМ ФАЙЛЕ НЕТ НИ СЛОВА ПРО
// `ui_echo` — нарочно: замок, привязанный к имени сообщения, зазеленел бы от любой реализации,
// которая шлёт эхо, даже если она не чинит дыру. Вердикт выносится по трём следствиям: окно
// распознало смерть канала, окно переподключилось, окно узнало правду о сервере.
//
// Сработка часов наблюдается ТОЛЬКО по следствию (LC-D11): апгрейды /ws/ui на стенде и заведённый
// в продукте НАРОЧНО `console.info` из `dropDeadSocket` (ws.ts:192).
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ЧЕГО ЭТОТ ЗАМОК НАРОЧНО НЕ ТРЕБУЕТ — И ЭТО ВАЖНЕЕ ТОГО, ЧТО ОН ТРЕБУЕТ
//
// 1. ОН НЕ ТРЕБУЕТ, ЧТОБЫ ДВИЖОК ОСТАНОВИЛСЯ. Это была бы прямая редакция вето чужого запуска
//    (T-75): выбор при подтверждённом простое НЕ взводит свежую команду именно затем, чтобы окно
//    не убивало чужой звук. Наоборот — «ЧУЖОЙ ЗВУК ЖИВ» стоит здесь КОНТРОЛЕМ, зелёным сегодня и
//    обязанным остаться зелёным после починки. Если починка заведёт вето заново — покраснеет он.
// 2. ОН НЕ ТРЕБУЕТ, ЧТОБЫ ТЕЛО РЕДАКТОРА В КОНЦЕ ПОКАЗЫВАЛО B. После переподключения приходит
//    снимок «играет A», и штатное восстановление (FSC-D6, T-73/T-75) уводит тело на A. Проверка
//    «в конце на экране B» была бы зелёной сегодня и КРАСНОЙ после починки — ловушка наоборот.
//    Поэтому «тело показало B» меряется СРАЗУ ПОСЛЕ ЖЕСТА, потолком 4000 мс (строго меньше срока
//    4912 мс), то есть в состоянии, одинаковом до и после починки.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ЧЕМ МЕРЯЕТСЯ (урок QA-I48 — «показали» и «на самом деле» врозь)
//
//   * что видит пользователь — ТОЛЬКО из DOM: заголовки дорожек вкладки «Треки» (ТЕЛО редактора).
//     Надпись на кнопке «Текущий файл» читает `selectedPath` и зеленеет ДАЖЕ НА ДЕФЕКТЕ (QA-I47) —
//     она здесь только КОНТРОЛЬ;
//   * что на самом деле делает движок — из ВТОРОГО окна (свидетель, он же запускающий), которое
//     подключено к серверу НАПРЯМУЮ, мимо стенда: его сокет разрывом не затронут;
//   * что доехало до сервера — из лога песочницы, но ТОЛЬКО В ПОЛОЖИТЕЛЬНУЮ СТОРОНУ. Отрицательный
//     вывод на срезе лога НЕ строится: `sandbox.ts` пускает сервер через `bun.exe` с pipe-stdout,
//     Bun буферизует, и ДОЕХАВШАЯ команда тоже читается как ноль (repro-f0049.md §12.3). Лог
//     печатается целиком в конце прогона — как третье, независимое доказательство.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ДВА МАРШРУТА ВЫБОРА (QA-I47: «правило одно на все пути выбора»), как в T-71: список «Текущий
// файл» и диалог открытия. У каждого случая СВОЙ контекст браузера: после случая канал окна мёртв
// навсегда, и переиспользование окна превратило бы второй случай в наблюдение за трупом.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ФИКСИРОВАННЫЕ ОЖИДАНИЯ НАЗВАНЫ И ОБОСНОВАНЫ ЧИСЛОМ ФАЗЫ 1
//
//   QUIET_MS 2500     — тихое окно ПОСЛЕ чужого запуска. Наибольший измеренный промежуток между
//                       входящими при играющем движке 1098 мс (LC1.1, медиана 1088). За 2500 мс на
//                       живом канале обязано прийти ≥2 сообщения; ноль у наблюдаемого окна при ≥1 у
//                       свидетеля — это и есть доказательство смерти обратного потока. ПОСЛЕ
//                       запуска, а не до: в простое сервер молчит до 14 107 мс (LC1.4 §15.5), и
//                       тихое окно в простое было бы истинным само собой.
//   BODY_B_MS 4000    — потолок ожидания «тело показало B». Строго меньше срока 4912 мс: меряется
//                       состояние, одинаковое до и после починки. Само ожидание — ПО УСЛОВИЮ.
//   OBSERVE_MS 45000  — потолок наблюдения после жеста: 9,2× срока 4912 мс и вдвое больше окна
//                       рецензента (20 000 мс — именно им измерена F-0050). Петля выходит РАНЬШЕ
//                       по условию.
//   SETTLE_MS 3000    — отстой после наступления всего положительного.
//
// Фикстуры свои, по 600 с: «звук пропал» не может оказаться «доиграл».
// Нужен ЖИВОЙ движок; его молчание — красная строка, а не пропуск.
//
// Раннер — NODE, не bun (bun виснет на chromium.launch()).
// Запуск: node src/scenario-f0050-idle-blind-window.ts [--headed] [--only=list|dialog] [--mutate=...]
// (нужна свежая прод-сборка UI в MindWaveCore/server/public — сценарий её НЕ пересобирает)
import { readFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { describeEditorStrip, pickRecentFile, preloadFixture, selectedFileLabel, tracksPanel, TRACKS_PANEL_SELECTOR } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { countLines, logSize, logTail, startWsBreakStand, type WsBreakStand } from "./ws-break-stand.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", String(uitestPort(3404))))
const PROXY_PORT = Number(argOf("proxy-port", "3405"))

/**
 * МУТАЦИИ (LC-D9; проверяются на шаге LC3.4). Через запятую:
 *   alive        — не рвать связь вовсе. Ожидание: КОНТРОЛЬ ЧЕСТНОСТИ РАЗРЫВА и КОНТРОЛЬ
 *                  МЁРТВОГО ОБРАТНОГО ПОТОКА краснеют; ГЛАВНОЕ 3 зеленеет (окно и так всё видит),
 *                  ГЛАВНОЕ 1/2 остаются красными — переподключаться не от чего.
 *   no-foreign   — не делать чужого запуска. Ожидание: предусловие «чужой запуск дошёл до играет»
 *                  краснеет, а КОНТРОЛЬ МЁРТВОГО ОБРАТНОГО ПОТОКА теряет смысл и тоже краснеет
 *                  (свидетелю нечего получать) — то есть замок не зеленеет вакуумно.
 *   no-idle-wait — не дожидаться подтверждённого простоя. Ожидание: КОНТРОЛЬ ПОДТВЕРЖДЁННОГО
 *                  ПРОСТОЯ краснеет.
 *   no-detector  — не слать настоящий стоп со свидетеля. Ожидание: КОНТРОЛЬ ДЕТЕКТОРА краснеет.
 *   same-file    — выбрать ТОТ ЖЕ файл A вместо B. Ожидание: КОНТРОЛЬ НАДПИСИ краснеет.
 * Прогон с мутацией НИКОГДА не считается прогоном замка: печатает баннер и выходит с кодом 2.
 */
const MUTATIONS = new Set(
  argOf("mutate", "").split(",").map((aName) => aName.trim()).filter((aName) => aName !== ""),
)
const mutating = MUTATIONS.size > 0
const mutated = (aName: string): boolean => MUTATIONS.has(aName)

/** Какие случаи гонять: "" — оба, "list" — только список, "dialog" — только диалог. */
const ONLY = argOf("only", "")

const SCHEDULE_SEC = 600
const OBSERVE_MS = Number(argOf("observe", "45000"))
const QUIET_MS = Number(argOf("quiet", "2500"))
/** Потолок ожидания «тело показало B». ОБЯЗАН быть меньше срока 4912 мс — см. шапку. */
const BODY_B_MS = 4000
const SETTLE_MS = 3000
const POLL_MS = 200
/** Общий потолок для «дождаться, что что-то штатное случилось» (простой, чужой запуск). */
const WAIT_MS = 30_000

/** Срок распознавания смерти канала в продукте (ws.ts, DEAD_CHANNEL_SILENCE_MS). Только для печати. */
const DEAD_CHANNEL_SILENCE_MS = 4912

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

// ── фикстуры ──────────────────────────────────────────────────────────────────────────────────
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
  <author>uitest LC3.1</author>
  <schedule_description>LC3.1: фикстура замка T-77 (${SCHEDULE_SEC} с — длиннее любого ожидания замка).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

/**
 * Прозрачный наследник WebSocket: НИЧЕГО не меняет, только штампует входящие и отдельно —
 * статусы. Статусы нужны, чтобы проверить ПОДТВЕРЖДЁННОСТЬ ПРОСТОЯ наблюдаемо: приватное поле
 * `remoteStateConfirmed` наружу не отдаётся, а ставит его ровно приход `audio_status`.
 */
const TRACE_INIT = `(() => {
  const Base = window.WebSocket
  window.__f0050 = { inbound: [], statuses: [] }
  class TracedWebSocket extends Base {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', (ev) => {
        let msg = null
        try { msg = JSON.parse(String(ev.data)) } catch (e) { msg = null }
        const type = msg && typeof msg.type === 'string' ? msg.type : '(не разобрано)'
        window.__f0050.inbound.push({ t: Date.now(), type: type })
        if (msg && msg.type === 'audio_status') {
          window.__f0050.statuses.push({
            t: Date.now(),
            state: String(msg.transportState),
            file: typeof msg.filePath === 'string' ? msg.filePath.split(/[\\\\/]/).pop() : null,
          })
        }
      })
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Traced {
  readonly t: number
  readonly type: string
}

interface TracedStatus {
  readonly t: number
  readonly state: string
  readonly file: string | null
}

const inbound = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__f0050 && window.__f0050.inbound) || []).slice()`)) as Traced[]

const statuses = async (aPage: Page): Promise<TracedStatus[]> =>
  (await aPage.evaluate(`((window.__f0050 && window.__f0050.statuses) || []).slice()`)) as TracedStatus[]

const byType = (aMessages: readonly Traced[]): string => {
  const counts = new Map<string, number>()
  for (const message of aMessages) counts.set(message.type, (counts.get(message.type) ?? 0) + 1)
  const parts = [...counts.entries()].sort((aLeft, aRight) => aRight[1] - aLeft[1]).map(([aType, aCount]) => `${aType}×${aCount}`)
  return parts.length === 0 ? "(ничего)" : parts.join(", ")
}

// ── чтение страницы ───────────────────────────────────────────────────────────────────────────

interface StoreView {
  readonly displayFilePath: string | null
  readonly selectedPath: string | null
  readonly activeFilePath: string | null
  readonly remoteTransportState: string
  readonly canStop: boolean
  readonly positionSec: number
  readonly lastError: string | null
}

const NO_STORE = "(нет стора)"

const storeView = async (aPage: Page): Promise<StoreView> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    if (!store) return { displayFilePath: null, selectedPath: null, activeFilePath: null, remoteTransportState: ${JSON.stringify(NO_STORE)}, canStop: false, positionSec: -1, lastError: null }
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

/** ТЕЛО РЕДАКТОРА: заголовки дорожек вкладки «Треки». Ничто здесь не читает selectedPath. */
const laneTitles = async (aPage: Page): Promise<string[]> =>
  (await aPage.evaluate(
    // ET-D11: запрос — внутри панели дорожек, не по документу.
    `[...(document.querySelector(${JSON.stringify(TRACKS_PANEL_SELECTOR)})?.querySelectorAll('.tracks-panel__gtrack-header:not(.tracks-panel__overall-header) .tracks-panel__gtrack-header-title') ?? [])].map((e) => (e.textContent||'').trim()).filter((t) => t !== '')`,
  )) as string[]

/**
 * Бывшая надпись «Текущий файл» = выбор пользователя (audio.selectedPath, ET3.3); её переосмысление
 * под вкладки — ET3.4. ТОЛЬКО контроль, вердикта о показанном файле не выносит.
 */
const dropdownLabel = async (aPage: Page): Promise<string> => await selectedFileLabel(aPage)

const httpAlive = async (aPage: Page): Promise<string> =>
  (await aPage.evaluate(`(async () => {
    try {
      const r = await fetch(location.origin + '/', { cache: 'no-store' })
      return 'HTTP ' + r.status
    } catch (e) { return 'ОШИБКА ' + String(e) }
  })()`)) as string

/** Настоящий wsService со страницы (плагин кладёт синглтон из ws.ts в app.provide). */
const sendReal = async (aPage: Page, aMessage: unknown): Promise<boolean> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return false
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    return key ? provides[key].send(${JSON.stringify(aMessage)}) === true : false
  })()`)) as boolean

const same = (aLeft: readonly string[], aRight: readonly string[]): boolean =>
  aLeft.length === aRight.length && aLeft.every((aItem, aIndex) => aItem === aRight[aIndex])

const show = (aTitles: readonly string[]): string =>
  aTitles.length === 0 ? "(нет дорожек)" : `${aTitles.length} шт.: ${aTitles.join(" | ")}`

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

const transportButton = (aPage: Page, aIcon: string) =>
  aPage.locator(`.gnaural-transport-controls button:has(i:text-is("${aIcon}"))`).first()

// ET3.3: жест выбора файла — «+» в полосе вкладок → недавний файл (прежний список «Текущий файл»).
const pickFromDropdown = pickRecentFile

/** Приём T-71: переход в каталог — настоящим действием продуктового стора обозревателя. */
async function fsBrowserGoTo(aPage: Page, aDir: string): Promise<string> {
  return (await aPage.evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const target = ${JSON.stringify(aDir.toLowerCase())}
    const get = () => {
      const root = document.querySelector('#q-app')
      const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
      return pinia ? pinia._s.get('fs-browser') : undefined
    }
    let store
    const deadline = Date.now() + 30000
    while (!store && Date.now() < deadline) { store = get(); if (!store) await sleep(150) }
    if (!store) return 'нет стора fs-browser'
    while (Date.now() < deadline && store.available !== true) await sleep(150)
    if (store.available !== true) return 'обозреватель недоступен (store.available=false)'
    let lastReturn = '(не звали)'
    while (Date.now() < deadline) {
      if (String(store.currentPath || '').toLowerCase() === target) return 'ok'
      while (Date.now() < deadline && store.loading === true) await sleep(100)
      lastReturn = String(await store.openDir(${JSON.stringify(aDir)}))
      if (String(store.currentPath || '').toLowerCase() === target) return 'ok'
      await sleep(250)
    }
    return 'не дошли: currentPath=' + String(store.currentPath) + '; последний openDir вернул ' + lastReturn + '; error=' + String(store.error)
  })()`)) as string
}

async function openViaDialog(aPage: Page, aPath: string, aFilesDir: string): Promise<void> {
  await aPage.locator(".audio-page__menu-file").first().click({ timeout: 15_000 })
  await aPage.locator('.app-menu-list .q-item:has(i:text-is("insert_drive_file"))').first().click({ timeout: 15_000 })
  await aPage.locator('.app-menu-list .q-item:has(i:text-is("folder_open"))').first().click({ timeout: 15_000 })
  const panel = aPage.locator(".file-open-panel")
  await panel.waitFor({ timeout: 25_000 })
  const navigated = await fsBrowserGoTo(aPage, aFilesDir)
  if (navigated !== "ok") throw new Error(`обозреватель не перешёл в ${aFilesDir}: ${navigated}`)
  const row = panel.locator(`.fs-entry-list__row-name:text-is("${basename(aPath)}")`).first()
  await row.waitFor({ timeout: 25_000 })
  await row.dblclick({ timeout: 15_000 })
}

// ── прогон ────────────────────────────────────────────────────────────────────────────────────

if (withdrawSandboxDirEnv()) {
  say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры и запускает движок")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0050-idle-blind-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "lc31-alfa.gnaural")
const fixtureB = join(sandbox.filesDir, "lc31-beta.gnaural")
await writeFile(fixtureA, scheduleXml("LC31 alfa", ["LC31 GOLOS ODIN-AAA", "LC31 GOLOS DVA-AAA"]), "utf8")
await writeFile(fixtureB, scheduleXml("LC31 beta", ["LC31 GOLOS RAZ-BBB", "LC31 GOLOS DVA-BBB", "LC31 GOLOS TRI-BBB"]), "utf8")

const nameB = basename(fixtureB)

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []
const caseFailures = new Map<string, number>()

interface ConsoleLine {
  readonly at: number
  readonly text: string
}

// ── ЗАПУСКАЮЩЕЕ окно, оно же СВИДЕТЕЛЬ: подключено НАПРЯМУЮ к серверу, мимо стенда разрыва ─────
const starterContext = await browser.newContext({ viewport: { width: 1400, height: 900 } })
await starterContext.addInitScript(TRACE_INIT)
const starter = await starterContext.newPage()
starter.on("pageerror", (aError) => pageErrors.push(`[свидетель] ${String(aError)}`))

/**
 * Один случай целиком: свой контекст наблюдаемого окна, свой подтверждённый простой, свой ОБОЮДНЫЙ
 * разрыв, свой ЧУЖОЙ запуск, свой жест, своя петля наблюдения и свой вердикт.
 */
async function runCase(aCase: string, aRoute: "list" | "dialog", aTitlesA: string[], aTitlesB: string[]): Promise<void> {
  const before = failures
  say("")
  say(`════ СЛУЧАЙ «${aCase}» ════`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}fs-browser-win-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}fs-browser-float`, JSON.stringify({ x: 900, y: 60, w: 720, h: 820 }))
  }, viewKeyPrefix())
  await context.addInitScript(TRACE_INIT)
  const page = await context.newPage()
  const consoleLines: ConsoleLine[] = []
  page.on("console", (aMessage) => consoleLines.push({ at: Date.now(), text: aMessage.text() }))
  page.on("pageerror", (aError) => pageErrors.push(`[${aCase}] ${String(aError)}`))

  try {
    await page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })

    // --- подготовка: оба файла в недавних и РАЗЛИЧИМЫ на экране ---------------------------------
    // preloadFixture зовёт store.selectExternalPath НАПРЯМУЮ, мимо правила: это подготовка, а не
    // жест. Жест — ниже, через продуктовую точку выбора. Последним грузится A, чтобы жест «выбрать
    // B» был настоящей сменой, а не выбором уже показанного.
    await preloadFixture(page, fixtureB)
    await tracksPanel(page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
    await waitUntil(() => laneTitles(page), (aT) => same(aT, aTitlesB), 90_000)
    await preloadFixture(page, fixtureA)
    const bodyBefore = (await waitUntil(() => laneTitles(page), (aT) => same(aT, aTitlesA), 90_000)).value
    check(`${aCase}: предусловие (СБРОС) — тело редактора показывает A, а не B`, same(bodyBefore, aTitlesA), show(bodyBefore))

    // --- ШАГ 1: ПОДТВЕРЖДЁННЫЙ ПРОСТОЙ ---------------------------------------------------------
    // Сервер простаивает, и наблюдаемое окно это ВИДЕЛО. Проверяется НАБЛЮДАЕМО: пришёл
    // audio_status с idle (именно он ставит приватный remoteStateConfirmed).
    // Порядок как в T-75: сначала возврат сервера в простой, и только потом всё остальное.
    if (!mutated("no-idle-wait")) {
      await sendReal(starter, { type: "audio_stop" })
    } else {
      info(`${aCase}: МУТАЦИЯ no-idle-wait — подтверждённого простоя НЕ дожидаемся`)
    }
    const idleSeen = await waitUntil(
      () => statuses(page),
      (aList) => aList.some((aStatus) => aStatus.state === "idle"),
      mutated("no-idle-wait") ? 1 : WAIT_MS,
      100,
    )
    const storeIdle = await storeView(page)
    check(
      `${aCase}: КОНТРОЛЬ ПОДТВЕРЖДЁННОГО ПРОСТОЯ — окно УВИДЕЛО снимок audio_status с idle (это и есть предпосылка F-0050)`,
      idleSeen.ok && storeIdle.remoteTransportState === "idle",
      `статусов получено ${idleSeen.value.length} (за ${idleSeen.ms} мс); стор: transport=${storeIdle.remoteTransportState}, canStop=${storeIdle.canStop}`,
    )

    // --- ШАГ 2: КАНАЛ ТИХО УМЕР (ОБОЮДНЫЙ полуоткрытый сокет) ----------------------------------
    const logAtBreak = logSize(sandbox.serverLogPath)
    const upgradesAtBreak = stand.wsUpgradeCount()
    const swallowedAtBreak = stand.bytesSwallowed()
    const consoleAtBreak = consoleLines.length
    const inboundAtBreak = (await inbound(page)).length

    const killed = mutated("alive") ? 0 : stand.blackholeLiveWebSockets()
    if (mutated("alive")) info(`${aCase}: МУТАЦИЯ alive — связь НЕ рвётся`)
    check(
      `${aCase}: КОНТРОЛЬ ЧЕСТНОСТИ РАЗРЫВА — умерщвлена пара, разрыв именно ОБОЮДНЫЙ (счётчики стенда, не наблюдение)`,
      killed >= 1 && stand.liveWebSocketPairs() === 0 && stand.oneWayWebSocketPairs() === 0,
      `умерщвлено ${killed}; живых (обе стороны) ${stand.liveWebSocketPairs()}; односторонних ${stand.oneWayWebSocketPairs()} (у обоюдного обязан быть 0)`,
    )

    // --- ШАГ 3: ЧУЖОЙ ЗАПУСК ФАЙЛА A (вторая вкладка жмёт «Пуск») ------------------------------
    if (!mutated("no-foreign")) {
      await transportButton(starter, "play_arrow").click({ timeout: 30_000 })
    } else {
      info(`${aCase}: МУТАЦИЯ no-foreign — чужого запуска НЕ делаем`)
    }
    const foreignPlaying = await waitUntil(
      () => storeView(starter),
      (aV) => aV.remoteTransportState === "playing" && aV.activeFilePath === fixtureA,
      mutated("no-foreign") ? 1 : WAIT_MS,
    )
    check(
      `${aCase}: предусловие — ЧУЖОЙ запуск ДЕЙСТВИТЕЛЬНО дошёл до «играет» (по свидетелю, его канал здоров)`,
      foreignPlaying.ok,
      foreignPlaying.ok
        ? `за ${foreignPlaying.ms} мс, файл=${foreignPlaying.value.activeFilePath === null ? "(нет)" : basename(foreignPlaying.value.activeFilePath)}`
        : `транспорт=${foreignPlaying.value.remoteTransportState} (нет звукового устройства? смотри ${sandbox.serverLogPath})`,
    )

    // --- ТИХОЕ ОКНО: обратный поток обязан быть МЁРТВ у наблюдаемого и ЖИВ у свидетеля ----------
    // ПОСЛЕ чужого запуска, а не до: в простое сервер молчит до 14 107 мс (LC1.4), и тихое окно в
    // простое было бы истинным само собой — ровно тот класс проверок, что проходят сами по себе.
    const inboundAtQuiet = (await inbound(page)).length
    const starterInboundAtQuiet = (await inbound(starter)).length
    const forwardedAtQuiet = stand.bytesForwardedToClient()
    await sleep(QUIET_MS)
    const inboundQuiet = (await inbound(page)).slice(inboundAtQuiet)
    const starterInboundQuiet = (await inbound(starter)).slice(starterInboundAtQuiet)
    const forwardedQuiet = stand.bytesForwardedToClient() - forwardedAtQuiet
    info(`${aCase}: тихое окно ${QUIET_MS} мс (обоснование — наибольший измеренный промежуток между входящими при игре 1098 мс, LC1.1)`)
    info(`${aCase}: стенд переложил сервер → клиент за тихое окно ${forwardedQuiet} байт (счётчик общий с HTTP, поэтому он здесь СПРАВОЧНЫЙ; вердикт — по сообщениям окна)`)
    check(
      `${aCase}: КОНТРОЛЬ МЁРТВОГО ОБРАТНОГО ПОТОКА — наблюдаемое окно не получило НИЧЕГО, тогда как свидетель за тот же период получил (значит канал мёртв, а сервер говорил)`,
      inboundQuiet.length === 0 && starterInboundQuiet.length >= 1,
      `наблюдаемое окно: ${inboundQuiet.length} — ${byType(inboundQuiet)}; свидетель: ${starterInboundQuiet.length} — ${byType(starterInboundQuiet)}`,
    )

    // --- ЧЕСТНОСТЬ ОКНА В МОМЕНТ ЖЕСТА --------------------------------------------------------
    const logAtGesture = logSize(sandbox.serverLogPath)
    const stateAtGesture = await storeView(page)
    const upgradesAtGesture = stand.wsUpgradeCount()
    check(
      `${aCase}: ЧЕСТНОСТЬ ОКНА — до жеста песочница НЕ переподключилась сама (новых апгрейдов /ws/ui нет)`,
      upgradesAtGesture === upgradesAtBreak,
      `апгрейдов с момента разрыва ${upgradesAtGesture - upgradesAtBreak}`,
    )
    info(`${aCase}: наблюдаемое окно перед жестом ВЕРИТ, что: transport=${stateAtGesture.remoteTransportState}, canStop=${stateAtGesture.canStop} (а на сервере уже играет A — знание протухло вместе с каналом)`)
    info(`${aCase}: строк «[ui:ws] » в срезе лога от разрыва до жеста: ${logTail(sandbox.serverLogPath, logAtBreak).filter((aLine) => aLine.includes("[ui:ws] ")).length} (справочно: срез лога отстаёт, см. §12.3 repro-f0049.md)`)

    // --- ШАГ 4: НАСТОЯЩИЙ ЖЕСТ -----------------------------------------------------------------
    const target = mutated("same-file") ? fixtureA : fixtureB
    if (mutated("same-file")) info(`${aCase}: МУТАЦИЯ same-file — выбираем ТОТ ЖЕ файл A`)
    const gestureAt = Date.now()
    if (aRoute === "list") {
      await pickFromDropdown(page, target)
    } else {
      await openViaDialog(page, target, sandbox.filesDir)
    }
    info(`${aCase}: жест сделан маршрутом «${aRoute === "list" ? "меню «+» полосы вкладок (бывший список «Текущий файл»)" : "диалог открытия"}»`)

    // --- КОНТРОЛЬ «ТЕЛО ПОКАЗАЛО B» — ТОЛЬКО в окне, ЗАВЕДОМО меньшем срока 4912 мс -------------
    // Позже смотреть нельзя: после починки придёт снимок «играет A», и штатное восстановление
    // (FSC-D6) уведёт тело на A — проверка была бы зелёной сегодня и красной после починки.
    const bodyB = await waitUntil(() => laneTitles(page), (aT) => same(aT, aTitlesB), BODY_B_MS, 100)
    check(
      `${aCase}: КОНТРОЛЬ ТЕЛА — ТЕЛО редактора показало выбранный файл B за ${BODY_B_MS} мс, то есть РАНЬШЕ срока ${DEAD_CHANNEL_SILENCE_MS} мс (состояние одинаково до и после починки)`,
      bodyB.ok,
      bodyB.ok ? `за ${bodyB.ms} мс` : `тело: ${show(bodyB.value)} (ждали ${bodyB.ms} мс)`,
    )

    // --- НАБЛЮДЕНИЕ: одна петля, все ожидания ПО УСЛОВИЮ ----------------------------------------
    let dropTraceAt: number | null = null
    let dropTraceText = ""
    let reconnectAt: number | null = null
    let truthAt: number | null = null
    let foreignKilledAt: number | null = null
    let allPositiveAt: number | null = null
    let lastBody: string[] = []
    let lastObserved: StoreView | null = null

    for (;;) {
      const elapsed = Date.now() - gestureAt

      lastBody = await laneTitles(page)
      lastObserved = await storeView(page)
      const witnessView = await storeView(starter)

      if (dropTraceAt === null) {
        const trace = consoleLines.slice(consoleAtBreak).find((aLine) => aLine.text.includes("[ws] канал молчал"))
        if (trace !== undefined) {
          dropTraceAt = trace.at - gestureAt
          dropTraceText = trace.text
        }
      }
      if (reconnectAt === null && stand.wsUpgradeCount() > upgradesAtGesture) reconnectAt = elapsed
      if (truthAt === null && lastObserved.remoteTransportState === "playing" && lastObserved.activeFilePath === fixtureA) {
        truthAt = elapsed
      }
      // СТРАЖ ВЕТО T-75: чужой звук не имеет права умереть НИ В ОДИН момент окна.
      if (foreignKilledAt === null && witnessView.remoteTransportState !== "playing") foreignKilledAt = elapsed

      const positives = dropTraceAt !== null && reconnectAt !== null && truthAt !== null
      if (positives && allPositiveAt === null) allPositiveAt = elapsed
      if (allPositiveAt !== null && elapsed - allPositiveAt >= SETTLE_MS) break
      if (elapsed >= OBSERVE_MS) break
      await sleep(POLL_MS)
    }

    const observedMs = Date.now() - gestureAt
    const labelAfter = await dropdownLabel(page)
    const http = await httpAlive(page)
    const inboundAll = await inbound(page)
    const swallowedDelta = stand.bytesSwallowed() - swallowedAtBreak
    const witnessEnd = await storeView(starter)
    const stopsInLog = countLines(logTail(sandbox.serverLogPath, logAtGesture), "[ui:ws] audio_stop")
    const at = (aMs: number | null): string => (aMs === null ? "НЕ НАСТУПИЛО" : `${aMs} мс`)

    say("")
    say(`── ${aCase}: что наблюдалось после жеста (отметки от щелчка) ──`)
    info(`наблюдали ${observedMs} мс из потолка ${OBSERVE_MS} мс (срок распознавания в продукте ${DEAD_CHANNEL_SILENCE_MS} мс; рецензент мерил 20 000 мс)`)
    info(`след dropDeadSocket в консоли: ${at(dropTraceAt)}${dropTraceText === "" ? "" : ` — «${dropTraceText}»`}`)
    info(`переподключение (новый апгрейд /ws/ui через стенд): ${at(reconnectAt)}`)
    info(`окно узнало ПРАВДУ (в его сторе playing + файл A): ${at(truthAt)}`)
    info(`чужой звук умирал за окно: ${at(foreignKilledAt)} (обязано быть «НЕ НАСТУПИЛО» — страж вето T-75)`)
    // ТОЧНАЯ ФОРМУЛИРОВКА, а не «окно не шлёт ничего»: байты в чёрную дыру УХОДЯТ (подписка на
    // расписание нового файла и запросы спектрограммы). Существенно другое — среди них НЕТ ни
    // одной из четырёх команд ANSWERED_MESSAGE_TYPES, и это доказывается не разбором исходящих, а
    // самим результатом: будь там такая команда, часы завелись бы и след dropDeadSocket появился
    // бы через 4912 мс. Он не появился.
    info(`проглочено байт клиент → сервер за весь случай: ${swallowedDelta} — байты уходят (подписка/спектрограмма), но НИ ОДНА отправка не заводит часы: это и есть F-0050`)
    info(`входящих у наблюдаемого окна ПОСЛЕ разрыва: ${inboundAll.length - inboundAtBreak} (всего за случай ${inboundAll.length} — ${byType(inboundAll)})`)
    info(`audio_stop в срезе лога от жеста: ${stopsInLog} (справочно, срез отстаёт)`)
    info(`тело наблюдаемого окна сейчас: ${show(lastBody)}`)
    info(`стор наблюдаемого окна: transport=${lastObserved?.remoteTransportState}, active=${lastObserved?.activeFilePath === null || lastObserved === null ? "(нет)" : basename(String(lastObserved.activeFilePath))}, selected=${lastObserved?.selectedPath === null || lastObserved === null ? "(нет)" : basename(String(lastObserved.selectedPath))}`)
    info(`движок по свидетелю: transport=${witnessEnd.remoteTransportState}, файл=${witnessEnd.activeFilePath === null ? "(нет)" : basename(witnessEnd.activeFilePath)}, позиция=${witnessEnd.positionSec} с`)
    info(`HTTP через тот же прокси: ${http}`)
    info(`бывшая надпись «Текущий файл» (выбор, selectedPath) → «${labelAfter}» (КОНТРОЛЬ); полоса: ${await describeEditorStrip(page)}`)
    say("")

    // ── КОНТРОЛИ (зелёные и до починки, и после) ───────────────────────────────────────────────
    check(
      `${aCase}: КОНТРОЛЬ HTTP — HTTP через тот же прокси жив`,
      http === "HTTP 200",
      http,
    )
    check(
      `${aCase}: КОНТРОЛЬ НАДПИСИ — надпись сменилась на B (замок на надписи зазеленел бы на самом дефекте, QA-I47)`,
      labelAfter.includes(nameB),
      `надпись «${labelAfter}»`,
    )
    check(
      `${aCase}: КОНТРОЛЬ ВЕТО (страж T-75) — ЧУЖОЙ ЗВУК ЖИВ: движок ни разу за окно не переставал играть A`,
      foreignKilledAt === null && witnessEnd.remoteTransportState === "playing",
      foreignKilledAt === null
        ? `движок играет, позиция ${witnessEnd.positionSec} с (расписание ${SCHEDULE_SEC} с — доиграть не могло)`
        : `звук пропал на ${foreignKilledAt} мс — это РЕДАКЦИЯ ВЕТО ЧУЖОГО ЗАПУСКА, починка нарушила T-75`,
    )

    // ── ГЛАВНОЕ (сегодня обязано быть КРАСНЫМ) ─────────────────────────────────────────────────
    check(
      `${aCase}: ГЛАВНОЕ 1 (F-0050) — окно РАСПОЗНАЛО смерть канала после выбора файла в подтверждённом простое`,
      dropTraceAt !== null,
      dropTraceAt === null
        ? `за ${observedMs} мс след dropDeadSocket не появился ни разу — часы не заводились ВОВСЕ (в чёрную дыру ушло ${swallowedDelta} байт, но ни одной команды из ANSWERED_MESSAGE_TYPES среди них нет)`
        : `за ${dropTraceAt} мс: «${dropTraceText}»`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 2 (F-0050) — окно ПЕРЕПОДКЛЮЧИЛОСЬ (новый апгрейд /ws/ui через стенд)`,
      reconnectAt !== null,
      reconnectAt === null ? `за ${observedMs} мс апгрейдов не было ни одного` : `за ${reconnectAt} мс`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 3 (F-0050) — окно БОЛЬШЕ НЕ СЛЕПОЕ: узнало, что на сервере ИГРАЕТ A`,
      truthAt !== null,
      truthAt === null
        ? `за ${observedMs} мс стор окна так и говорит transport=${lastObserved?.remoteTransportState}, active=${lastObserved?.activeFilePath === null || lastObserved === null ? "(нет)" : basename(String(lastObserved.activeFilePath))} — знание протухло вместе с каналом`
        : `за ${truthAt} мс`,
    )

    // --- КОНТРОЛЬ ДЕТЕКТОРА и хвост случая -----------------------------------------------------
    const logBeforeProbe = logSize(sandbox.serverLogPath)
    const probeSent = mutated("no-detector") ? false : await sendReal(starter, { type: "audio_stop" })
    if (mutated("no-detector")) info(`${aCase}: МУТАЦИЯ no-detector — настоящий стоп НЕ шлётся`)
    const probeSeen = await waitUntil(
      async () => countLines(logTail(sandbox.serverLogPath, logBeforeProbe), "[ui:ws] audio_stop"),
      (aCount) => aCount > 0,
      mutated("no-detector") ? 3000 : 15_000,
      100,
    )
    check(
      `${aCase}: КОНТРОЛЬ ДЕТЕКТОРА — настоящий audio_stop ВИДЕН в логе сервера (значит выводы по логу — про продукт, а не про слепой детектор)`,
      probeSent === true && probeSeen.ok,
      `send()=${String(probeSent)}, строк в логе ${probeSeen.value} (за ${probeSeen.ms} мс)`,
    )
  } finally {
    await context.close().catch(() => undefined)
    caseFailures.set(aCase, failures - before)
  }
}

try {
  if (mutating) {
    say("")
    say(`!!! МУТАЦИЯ: ${[...MUTATIONS].join(", ")} — ЭТО НЕ ПРОГОН ЗАМКА, а проверка того, что охранники ронябельны (LC-D9).`)
    say("!!! Код выхода такого прогона ВСЕГДА 2: зелёным замком его считать нельзя.")
  }
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}; наблюдаемое окно ходит через стенд разрыва ${stand.baseUrl}`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`файл A (запускает ЧУЖОЙ маршрут): ${fixtureA}`)
  info(`файл B (выбираем в слепом окне): ${fixtureB}`)
  info(`расписания по ${SCHEDULE_SEC} с; потолок наблюдения ${OBSERVE_MS / 1000} с при сроке ${DEAD_CHANNEL_SILENCE_MS} мс`)

  await starter.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const starterUp = await waitUntil(() => storeView(starter), (aV) => aV.remoteTransportState !== NO_STORE, 60_000)
  check("свидетель (он же запускающее окно, напрямую к серверу) поднялся", starterUp.ok, `за ${starterUp.ms} мс, transport=${starterUp.value.remoteTransportState}`)

  // Обмеряем A и B на СВИДЕТЕЛЕ: он же будет запускать A. Заодно получаем эталонные наборы
  // заголовков, по которым наблюдаемое окно сверяет своё тело.
  await preloadFixture(starter, fixtureB)
  await tracksPanel(starter).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  const titlesB = (await waitUntil(() => laneTitles(starter), (aT) => aT.length > 0, 90_000)).value
  await preloadFixture(starter, fixtureA)
  const titlesA = (await waitUntil(() => laneTitles(starter), (aT) => aT.length > 0 && !same(aT, titlesB), 90_000)).value
  info(`дорожки A: ${show(titlesA)}`)
  info(`дорожки B: ${show(titlesB)}`)
  check("предусловие: A и B различимы НА ЭКРАНЕ (разные заголовки дорожек)", !same(titlesA, titlesB), `A → ${titlesA.length} шт., B → ${titlesB.length} шт.`)

  if (ONLY === "" || ONLY === "list") {
    await runCase("список «Текущий файл»", "list", titlesA, titlesB)
    const quiet = await waitUntil(() => storeView(starter), (aV) => aV.remoteTransportState === "idle", 30_000)
    if (ONLY === "") {
      check("между случаями движок остановлен (иначе следующий случай не состоится)", quiet.ok,
        `transport=${quiet.value.remoteTransportState} (за ${quiet.ms} мс)`)
    }
  }
  if (ONLY === "" || ONLY === "dialog") {
    await runCase("диалог открытия", "dialog", titlesA, titlesB)
    await waitUntil(() => storeView(starter), (aV) => aV.remoteTransportState === "idle", 30_000)
  }

  await starterContext.close().catch(() => undefined)

  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await stand.close()
  // ЛОГ ЦЕЛИКОМ, ПОСЛЕ ОСТАНОВКИ СЕРВЕРА — третье, независимое доказательство (repro-f0049.md
  // §12.3): срез сразу после окна врёт из-за буферизации stdout у Bun.
  await sandbox.stop()
  try {
    const full = readFileSync(sandbox.serverLogPath, "utf8").split("\n").filter((aLine) => aLine.includes("[ui:ws] "))
    say("")
    say(`── лог песочницы ЦЕЛИКОМ после прогона: строки «[ui:ws] », всего ${full.length} ──`)
    for (const [index, line] of full.entries()) say(`  ${String(index + 1).padStart(3, " ")} ${line.trim()}`)
  } catch (aError) {
    say(`[сценарий] лог прочитать не удалось: ${String(aError)}`)
  }
}

say("")
say("── разбивка по случаям ──")
for (const [name, count] of caseFailures) {
  say(`  ${name}: ${count === 0 ? "все проверки прошли" : `НЕ ПРОШЛО ПРОВЕРОК: ${count}`}`)
}
if (failedNames.length > 0) {
  say("")
  say("── какие именно проверки НЕ ПРОШЛИ ──")
  for (const name of failedNames) say(`  · ${name}`)
}
say("")
if (mutating) {
  say(`scenario-f0050-idle-blind-window: МУТАЦИЯ [${[...MUTATIONS].join(", ")}] — не прошло проверок: ${failures}. ЭТО НЕ ПРОГОН ЗАМКА.`)
  process.exit(2)
}
say(
  failures === 0
    ? "scenario-f0050-idle-blind-window: ЗЕЛЁНО — окно не остаётся слепым после выбора файла в подтверждённом простое, ОБОИМИ маршрутами выбора"
    : `scenario-f0050-idle-blind-window: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
