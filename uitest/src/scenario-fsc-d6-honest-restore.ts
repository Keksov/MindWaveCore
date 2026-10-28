// FSC3.5 (план file-selection-command, решение FSC-D6) — ЗАМОК НА ШТАТНОЕ ВОССТАНОВЛЕНИЕ ПО СНИМКУ.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ЧЕМ ЭТОТ ЗАМОК ОТЛИЧАЕТСЯ ОТ ДВУХ ПРЕДЫДУЩИХ
//
// Замки F-0043 и F-0045 стерегут ПОЧИНЕННОЕ поведение: они были красными до починки и зелёными
// после. Этот стережёт СТАРОЕ, которое обязано было НЕ ИЗМЕНИТЬСЯ, поэтому он зелёный и до
// починки, и после. Вся его ценность в том, что он ПОКРАСНЕЕТ, если однажды кто-то напишет
// «игнорировать первый снимок».
//
// ПОЧЕМУ ЭТО САМАЯ ВЕРОЯТНАЯ ОШИБКА ПОЧИНКИ. Первый снимок от `handleUiOpen` — законный и
// ЕДИНСТВЕННЫЙ механизм синхронизации, когда пользователь ничего не выбирал: вторая вкладка,
// возврат после сна, просто открытие приложения при живой сессии. Починка F-0045 напрашивается в
// виде «не давать первому снимку менять показ» — она чинит находку и молча ломает восстановление.
// Оба замка починки такую ошибку ПРОПУСКАЮТ (это записано в их отчёте как известный пробел), и
// закрыть её должен этот замок.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ТРИ СЛУЧАЯ — по существу, а не для числа
//
//   1. ВТОРАЯ ВКЛАДКА ПРИ ЖИВОЙ СЕССИИ. Окно открылось, НИЧЕГО не выбирало. Первый снимок обязан
//      синхронизировать редактор на ИГРАЮЩИЙ файл. Здесь же виден и контроль наоборот: надпись
//      «Текущий файл» в новой вкладке пуста (выбора не было), а ТЕЛО показывает играющий файл —
//      то есть тело ведёт снимок, а не выбор.
//   2. ВОЗВРАТ К ЖИВОЙ СЕССИИ ПОСЛЕ F5 БЕЗ ЖЕСТА ВЫБОРА. Страница поднялась чистой, пользователь
//      ничего не трогал — редактор обязан сам вернуться на играющий файл.
//   3. СНИМОК ПОСЛЕ ИСПОЛНЕННОЙ КОМАНДЫ. Пользователь выбрал файл, сервер подчинился — и показ
//      обязан ДАЛЬШЕ жить по общим правилам, а не залипнуть на выборе навсегда. Проверяется так:
//      после исполненного выбора B ДРУГОЕ окно запускает A, и первое окно обязано пойти за ним.
//      Эта проверка ловит починку, которая «свежесть» никогда не снимает.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ВЕРДИКТ ПО ТЕЛУ, НАДПИСЬ — КОНТРОЛЬ (FSC-D7), как в двух предыдущих замках. Тело — заголовки
// дорожек вкладки «Треки»; надпись читает `selectedPath` и в случаях 1-2 вообще пуста, что делает
// расхождение «тело ведёт снимок, надпись ведёт выбор» видимым прямо в выводе.
//
// Фикстуры свои, по 600 с; все ожидания ПО УСЛОВИЮ, потраченное время печатается против потолка.
// Канал ЗДОРОВЫЙ: здесь нет ни прокси, ни разрыва — случай про штатную работу.
// Нужен ЖИВОЙ движок; его молчание — красная строка, а не пропуск.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// МУТАЦИЯ (FSC-D7) — ГЛАВНОЕ ДОКАЗАТЕЛЬСТВО ПОЛЕЗНОСТИ ЭТОГО ЗАМКА
//
// `--mutate=ignore-first-snapshot` подделывает РОВНО ту наивную неправильную починку, ради которой
// замок и заведён: клиент БЕЗУСЛОВНО пропускает первый `audio_status` на каждом сокете. Делается
// это без правки продукта — подменой `addEventListener` на самом WebSocket ДО того, как продукт
// повесит свой обработчик, — поэтому мутацию можно повторить одной командой в любой момент.
// Прогон с мутацией НИКОГДА не считается прогоном замка: баннер и код выхода 2.
//
// Запуск: node src/scenario-fsc-d6-honest-restore.ts [--headed] [--mutate=ignore-first-snapshot]
// (нужна свежая прод-сборка UI в MindWaveCore/server/public — сценарий её НЕ пересобирает)
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Browser, type BrowserContext, type Page } from "playwright"

import {
  describeEditorStrip,
  EDITOR_TAB_STRIP_SELECTOR,
  normalizeTabPath,
  readEditorStrip,
  pickRecentFile,
  preloadFixture,
  selectedFileLabel,
  tracksPanel,
  TRACKS_PANEL_SELECTOR,
} from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { startWsBreakStand, type WsBreakStand } from "./ws-break-stand.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", String(uitestPort(3396))))
/**
 * Стенд нужен ровно ради случая 2: придержать апгрейд /ws/ui, чтобы УВИДЕТЬ страницу до первого
 * снимка. Без него это состояние ненаблюдаемо — измерено (FSC1.3), что на здоровом сервере снимок
 * приходит на 111-134 мс, а кнопка появляется в DOM на 198-201 мс, то есть окно ОТРИЦАТЕЛЬНОЕ.
 * Ничего, кроме момента подключения, стенд не меняет: HTTP идёт как обычно.
 */
const PROXY_PORT = Number(argOf("proxy-port", "3397"))

/**
 * МУТАЦИИ (FSC-D7):
 *   ignore-first-snapshot — клиент БЕЗУСЛОВНО пропускает первый audio_status на каждом сокете.
 *                           Это и есть наивная неправильная починка F-0045. Ожидание: случаи 1 и 2
 *                           краснеют — редактор не узнаёт про живую сессию вообще.
 */
const MUTATIONS = new Set(
  argOf("mutate", "").split(",").map((aName) => aName.trim()).filter((aName) => aName !== ""),
)
const mutating = MUTATIONS.size > 0
const mutated = (aName: string): boolean => MUTATIONS.has(aName)

const SCHEDULE_SEC = 600
/** Потолок ожидания синхронизации. Заведомо ниже SCHEDULE_SEC: доиграть файл не успеет. */
const SYNC_WAIT_MS = Number(argOf("wait", "30000"))

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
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
  <author>uitest FSC3.5</author>
  <schedule_description>FSC3.5: фикстура замка FSC-D6 (${SCHEDULE_SEC} с — длиннее любого ожидания замка).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

/**
 * Скрипт страницы: ТРАССИРОВКА входящих сообщений плюс, по ключу, МУТАЦИЯ.
 *
 * Трассировка вешается в конструкторе через `super.addEventListener`, поэтому она видит ВСЁ, что
 * пришло по проводу, даже когда мутация не пропускает снимок к продукту. Без этого нельзя было бы
 * отличить «снимок не пришёл» от «снимок пришёл, но его выбросили» — а в мутации это ровно та
 * разница, которая доказывает, что замок красен по нужной причине.
 *
 * Мутация подделывает наивную неправильную починку и НЕ ТРОГАЕТ ПРОДУКТ: подменяется
 * `addEventListener` на самом сокете, и обработчик продукта оборачивается нашим — первый
 * `audio_status` до продукта не доходит. Это ровно то, что сделал бы автор, решивший «просто не
 * применять первый снимок».
 */
const pageInit = (aDropFirstStatus: boolean): string => `(() => {
  const native = window.WebSocket
  const store = { messages: [] }
  window.__fscD6 = store
  const drop = ${aDropFirstStatus ? "true" : "false"}
  class TracedWebSocket extends native {
    constructor(url, protocols) {
      super(url, protocols)
      this.__droppedFirstStatus = false
      super.addEventListener('message', function (event) {
        var parsed = null
        try { parsed = JSON.parse(String(event.data)) } catch (err) { parsed = null }
        store.messages.push({
          t: performance.now(),
          type: parsed && typeof parsed.type === 'string' ? parsed.type : '(не json)',
        })
      })
    }
    addEventListener(type, listener, options) {
      if (!drop || type !== 'message' || typeof listener !== 'function') {
        return super.addEventListener(type, listener, options)
      }
      const socket = this
      return super.addEventListener(type, function (event) {
        if (!socket.__droppedFirstStatus) {
          var parsed = null
          try { parsed = JSON.parse(String(event.data)) } catch (err) { parsed = null }
          if (parsed && parsed.type === 'audio_status') {
            socket.__droppedFirstStatus = true
            return
          }
        }
        return listener.call(this, event)
      }, options)
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface TracedMessage {
  readonly t: number
  readonly type: string
}

const tracedMessages = async (aPage: Page): Promise<TracedMessage[]> =>
  (await aPage.evaluate(`((window.__fscD6 && window.__fscD6.messages) || []).slice()`)) as TracedMessage[]

const sawStatus = (aMessages: readonly TracedMessage[]): boolean =>
  aMessages.some((aMessage) => aMessage.type === "audio_status")

// ── чтение страницы ───────────────────────────────────────────────────────────────────────────

interface StoreView {
  readonly displayFilePath: string | null
  readonly selectedPath: string | null
  readonly activeFilePath: string | null
  readonly remoteTransportState: string
  readonly canStop: boolean
  readonly positionSec: number
}

const NO_STORE = "(нет стора)"

const storeView = async (aPage: Page): Promise<StoreView> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    if (!store) return { displayFilePath: null, selectedPath: null, activeFilePath: null, remoteTransportState: ${JSON.stringify(NO_STORE)}, canStop: false, positionSec: -1 }
    return {
      displayFilePath: store.displayFilePath ?? null,
      selectedPath: store.selectedPath ?? null,
      activeFilePath: store.activeFilePath ?? null,
      remoteTransportState: String(store.remoteTransportState),
      canStop: store.canStop === true,
      positionSec: Number(store.positionSec),
    }
  })()`)) as StoreView

/** ТЕЛО РЕДАКТОРА: заголовки дорожек. Ничто здесь не читает selectedPath. */
const laneTitles = async (aPage: Page): Promise<string[]> =>
  (await aPage.evaluate(
    // ET-D11: запрос — внутри панели дорожек, не по документу.
    `[...(document.querySelector(${JSON.stringify(TRACKS_PANEL_SELECTOR)})?.querySelectorAll('.tracks-panel__gtrack-header:not(.tracks-panel__overall-header) .tracks-panel__gtrack-header-title') ?? [])].map((e) => (e.textContent||'').trim()).filter((t) => t !== '')`,
  )) as string[]

/**
 * ET3.3: бывшая надпись «Текущий файл» = ВЫБОР ПОЛЬЗОВАТЕЛЯ (audio.selectedPath, «файл не выбран», когда
 * выбора нет), а НЕ «что активно в полосе»: в новой вкладке окна, где играет A, временная вкладка A в
 * полосе АКТИВНА, но выбором не является. Контрольные проверки ниже («надпись НЕ показывает играющий
 * файл», «надпись ведёт выбор») выносят вердикт именно об ЭТОМ — прежний смысл сохранён; их
 * переосмысление под вкладки — шаг ET3.4.
 */
const dropdownLabel = async (aPage: Page): Promise<string> => await selectedFileLabel(aPage)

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
  aPollMs = 150,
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

if (withdrawSandboxDirEnv()) {
  say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры и запускает движок")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `fscd6-restore-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "fsc-alfa.gnaural")
const fixtureB = join(sandbox.filesDir, "fsc-beta.gnaural")
await writeFile(fixtureA, scheduleXml("FSC alfa", ["FSC GOLOS ODIN-AAA", "FSC GOLOS DVA-AAA"]), "utf8")
await writeFile(fixtureB, scheduleXml("FSC beta", ["FSC GOLOS RAZ-BBB", "FSC GOLOS DVA-BBB", "FSC GOLOS TRI-BBB"]), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []
const caseFailures = new Map<string, number>()

const newWindow = async (): Promise<{ context: BrowserContext; page: Page }> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(pageInit(mutated("ignore-first-snapshot")))
  const page = await context.newPage()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  return { context, page }
}

try {
  if (mutating) {
    say("")
    say(`!!! МУТАЦИЯ: ${[...MUTATIONS].join(", ")} — ЭТО НЕ ПРОГОН ЗАМКА, а проверка того, что замок ронябелен (FSC-D7).`)
    say("!!! Код выхода такого прогона ВСЕГДА 2: зелёным замком его считать нельзя.")
  }
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl} (канал здоровый, прокси нет)`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`файл A: ${fixtureA}`)
  info(`файл B: ${fixtureB}`)
  info(`расписания по ${SCHEDULE_SEC} с; потолок ожидания синхронизации ${SYNC_WAIT_MS / 1000} с`)

  // ── ОКНО 1: играет A. Ходит через стенд — он понадобится в случае 2. ───────────────────────
  const first = await newWindow()
  await first.page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(first.page, fixtureB)
  await tracksPanel(first.page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  const titlesB = (await waitUntil(() => laneTitles(first.page), (aT) => aT.length > 0, 90_000)).value
  await preloadFixture(first.page, fixtureA)
  const titlesA = (await waitUntil(() => laneTitles(first.page), (aT) => aT.length > 0 && !same(aT, titlesB), 90_000)).value
  info(`дорожки A: ${show(titlesA)}`)
  info(`дорожки B: ${show(titlesB)}`)
  check(
    "предусловие: A и B различимы НА ЭКРАНЕ (разные заголовки дорожек)",
    titlesA.length > 0 && titlesB.length > 0 && !same(titlesA, titlesB),
    `A → ${titlesA.length} шт. / B → ${titlesB.length} шт.`,
  )

  await transportButton(first.page, "play_arrow").click({ timeout: 30_000 })
  const playing = await waitUntil(() => storeView(first.page), (aV) => aV.remoteTransportState === "playing", 90_000)
  check(
    "предусловие: движок играет файл A",
    playing.ok,
    playing.ok ? `за ${playing.ms} мс` : `транспорт=${playing.value.remoteTransportState} (нет звукового устройства? смотри ${sandbox.serverLogPath})`,
  )
  if (!playing.ok) throw new Error("движок не запустился — о FSC-D6 этот прогон не говорит ничего")

  // ── СЛУЧАЙ 1: ВТОРАЯ ВКЛАДКА ПРИ ЖИВОЙ СЕССИИ ─────────────────────────────────────────────
  say("")
  say("════ СЛУЧАЙ 1: вторая вкладка при живой сессии ════")
  {
    const before = failures
    const second = await newWindow()
    await second.page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
    await second.page.locator(EDITOR_TAB_STRIP_SELECTOR).first().waitFor({ timeout: 60_000 })

    // ПРЕДУСЛОВИЕ (СБРОС): в этой вкладке НИЧЕГО не выбирали. Без этой строки «тело показывает A»
    // не значило бы ничего: оно могло бы показывать A просто потому, что A выбран.
    const fresh = await storeView(second.page)
    check(
      "случай 1: предусловие (СБРОС) — во второй вкладке выбора НЕ БЫЛО (selectedPath пуст)",
      fresh.selectedPath === null,
      `selectedPath=${fresh.selectedPath}`,
    )

    const synced = await waitUntil(() => laneTitles(second.page), (aT) => same(aT, titlesA), SYNC_WAIT_MS)
    const label = await dropdownLabel(second.page)
    const view = await storeView(second.page)
    info(`случай 1: тело второй вкладки → ${show(synced.value)} (ждали ${synced.ms} мс из ${SYNC_WAIT_MS} мс)`)
    info(`случай 1: бывшая надпись «Текущий файл» (выбор, selectedPath) → «${label}» (КОНТРОЛЬ); полоса: ${await describeEditorStrip(second.page)}`)
    info(`случай 1: стор → display=${view.displayFilePath}, transport=${view.remoteTransportState}, canStop=${view.canStop}`)

    check(
      "случай 1: КОНТРОЛЬ — надпись НЕ показывает играющий файл (выбора в этой вкладке не было)",
      !label.includes(basename(fixtureA)),
      `надпись «${label}» — тело ведёт снимок, надпись ведёт выбор`,
    )
    check(
      "случай 1: ГЛАВНОЕ — ТЕЛО редактора синхронизировалось на ИГРАЮЩИЙ файл A по первому снимку",
      synced.ok,
      synced.ok ? `за ${synced.ms} мс` : `на экране ${show(synced.value)}, ждали ${show(titlesA)}`,
    )
    check(
      "случай 1: транспорт во второй вкладке тоже знает про живую сессию",
      view.remoteTransportState === "playing" && view.canStop,
      `transport=${view.remoteTransportState}, canStop=${view.canStop}`,
    )
    await second.context.close().catch(() => undefined)
    caseFailures.set("вторая вкладка", failures - before)
  }

  // ── СЛУЧАЙ 2: F5 БЕЗ ЖЕСТА ВЫБОРА ─────────────────────────────────────────────────────────
  say("")
  say("════ СЛУЧАЙ 2: возврат к живой сессии после F5, без единого жеста ════")
  {
    const before = failures
    // Придерживаем апгрейд /ws/ui, чтобы состояние «страница поднялась, снимка ещё нет» стало
    // НАБЛЮДАЕМЫМ. На здоровом сервере оно измеренно недостижимо: снимок приходит РАНЬШЕ, чем в DOM
    // появляется кнопка (окно −70 мс, FSC1.3). Придержка не меняет механизма — только момент.
    stand.setWsUpgradeMode("hold")
    await first.page.reload({ waitUntil: "load" })
    await first.page.locator(EDITOR_TAB_STRIP_SELECTOR).first().waitFor({ timeout: 60_000 })

    // ПРЕДУСЛОВИЕ (СБРОС): страница поднялась ЧИСТОЙ — ни выбора, ни снимка, ни тела. Теперь это
    // видно по-настоящему, а не подразумевается.
    const clean = await storeView(first.page)
    const bodyRightAfterReload = await laneTitles(first.page)
    const messagesBefore = await tracedMessages(first.page)
    check(
      "случай 2: предусловие (СБРОС) — после F5 нет ни выбора, ни снимка, и тело ещё НЕ показывает A",
      clean.selectedPath === null && !same(bodyRightAfterReload, titlesA) && !sawStatus(messagesBefore),
      `selectedPath=${clean.selectedPath}, тело=${show(bodyRightAfterReload)}, снимков получено ${messagesBefore.filter((aM) => aM.type === "audio_status").length}`,
    )

    // Отпускаем сокет: вот теперь придёт первый снимок, и только он может синхронизировать показ.
    stand.setWsUpgradeMode("pass")
    const snapshotArrived = await waitUntil(async () => await tracedMessages(first.page), (aM) => sawStatus(aM), SYNC_WAIT_MS, 50)
    check(
      "случай 2: первый снимок ДЕЙСТВИТЕЛЬНО пришёл (иначе синхронизировать было бы нечем)",
      snapshotArrived.ok,
      `за ${snapshotArrived.ms} мс`,
    )

    const restored = await waitUntil(() => laneTitles(first.page), (aT) => same(aT, titlesA), SYNC_WAIT_MS)
    const label = await dropdownLabel(first.page)
    const view = await storeView(first.page)
    info(`случай 2: тело после F5 → ${show(restored.value)} (ждали ${restored.ms} мс из ${SYNC_WAIT_MS} мс)`)
    info(`случай 2: бывшая надпись «Текущий файл» (выбор, selectedPath) → «${label}» (КОНТРОЛЬ); полоса: ${await describeEditorStrip(first.page)}`)

    // editor-tabs ET3.3 (ET-D20, слово владельца п. 20 «Открыть и активировать играющий»): после F5 при
    // живой сессии пользователя вкладка играющего файла открывается и становится активной — ВЫБОРОМ, но
    // без жеста: восстановление вкладок усыновляет её тихо (adoptPlayingTab). Прежний контроль «надпись
    // НЕ показывает играющий файл» запрещал как раз это. Его смысл — «жеста не было» — держится теперь
    // так: вкладка играющего активна, а долга остановки НЕТ (жест выбора объявил бы его, FS-D7) — звук цел.
    const stripAfterF5 = await readEditorStrip(first.page)
    const stopDebt = await first.page.evaluate(() => {
      const root = document.querySelector("#q-app") as
        | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, { remoteStopDebt?: unknown }> } } } } }
        | null
      return root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.remoteStopDebt ?? null
    })
    check(
      "случай 2: КОНТРОЛЬ (ET-D20) — вкладка играющего A открыта и активна, долга остановки нет (жеста выбора не было)",
      stripAfterF5.some((aTab) => aTab.active && normalizeTabPath(aTab.path) === normalizeTabPath(fixtureA)) && stopDebt === null,
      `надпись (выбор) «${label}»; ${await describeEditorStrip(first.page)}; долг ${JSON.stringify(stopDebt)}`,
    )
    check(
      "случай 2: ГЛАВНОЕ — редактор САМ вернулся на играющий файл A по первому снимку",
      restored.ok,
      restored.ok ? `за ${restored.ms} мс` : `на экране ${show(restored.value)}, ждали ${show(titlesA)}`,
    )
    check(
      "случай 2: транспорт восстановлен вместе с показом",
      view.remoteTransportState === "playing" && view.canStop,
      `transport=${view.remoteTransportState}, canStop=${view.canStop}`,
    )
    caseFailures.set("F5 без жеста", failures - before)
  }

  // ── СЛУЧАЙ 3: СНИМОК ПОСЛЕ ИСПОЛНЕННОЙ КОМАНДЫ ────────────────────────────────────────────
  // Показ не должен залипнуть на выборе навсегда: как только сервер подчинился, редактор снова
  // живёт по общим правилам. Проверяем чужим запуском из ДРУГОГО окна.
  say("")
  say("════ СЛУЧАЙ 3: снимок ПОСЛЕ исполненной команды — показ не залипает на выборе ════")
  {
    const before = failures
    // Свежая команда: выбираем B. Сервер обязан остановиться, и команда станет исполненной.
    await pickFromDropdown(first.page, fixtureB)
    const switched = await waitUntil(() => laneTitles(first.page), (aT) => same(aT, titlesB), SYNC_WAIT_MS)
    const stopped = await waitUntil(() => storeView(first.page), (aV) => aV.remoteTransportState === "idle", SYNC_WAIT_MS)
    check(
      "случай 3: предусловие — свежий выбор B применился и сервер подчинился (сессия остановлена)",
      switched.ok && stopped.ok,
      `тело=${show(switched.value)} за ${switched.ms} мс; транспорт=${stopped.value.remoteTransportState} за ${stopped.ms} мс`,
    )

    // ДРУГОЕ окно запускает A. Первое окно ничего не выбирало с тех пор, как его команда
    // исполнилась, — значит обязано пойти за снимком.
    const other = await newWindow()
    await other.page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
    await other.page.locator(EDITOR_TAB_STRIP_SELECTOR).first().waitFor({ timeout: 60_000 })
    await preloadFixture(other.page, fixtureA)
    await transportButton(other.page, "play_arrow").click({ timeout: 30_000 })
    const otherPlaying = await waitUntil(() => storeView(other.page), (aV) => aV.remoteTransportState === "playing", 90_000)
    check(
      "случай 3: предусловие — другое окно ДЕЙСТВИТЕЛЬНО запустило A",
      otherPlaying.ok && otherPlaying.value.activeFilePath === fixtureA,
      `transport=${otherPlaying.value.remoteTransportState}, файл=${otherPlaying.value.activeFilePath === null ? "(нет)" : basename(otherPlaying.value.activeFilePath)}`,
    )

    const followed = await waitUntil(() => laneTitles(first.page), (aT) => same(aT, titlesA), SYNC_WAIT_MS)
    const label = await dropdownLabel(first.page)
    const view = await storeView(first.page)
    info(`случай 3: тело первого окна → ${show(followed.value)} (ждали ${followed.ms} мс из ${SYNC_WAIT_MS} мс)`)
    info(`случай 3: бывшая надпись «Текущий файл» первого окна (выбор, selectedPath) → «${label}» (КОНТРОЛЬ — там всё ещё B); полоса: ${await describeEditorStrip(first.page)}`)
    info(`случай 3: стор первого окна → display=${view.displayFilePath}, transport=${view.remoteTransportState}`)

    check(
      "случай 3: КОНТРОЛЬ — надпись осталась на B (её ведёт выбор, а он не менялся)",
      label.includes(basename(fixtureB)),
      `надпись «${label}»`,
    )
    check(
      "случай 3: ГЛАВНОЕ — ТЕЛО пошло за снимком на A, показ не залип на исполненном выборе",
      followed.ok,
      followed.ok ? `за ${followed.ms} мс` : `на экране ${show(followed.value)}, ждали ${show(titlesA)}`,
    )
    await other.context.close().catch(() => undefined)
    caseFailures.set("снимок после исполненной команды", failures - before)
  }

  await first.context.close().catch(() => undefined)

  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await stand.close()
  await sandbox.stop()
}

say("")
say("── разбивка по случаям ──")
for (const [name, count] of caseFailures) {
  say(`  ${name}: ${count === 0 ? "все проверки прошли" : `НЕ ПРОШЛО ПРОВЕРОК: ${count}`}`)
}
say("")
if (mutating) {
  say(`scenario-fsc-d6-honest-restore: МУТАЦИЯ [${[...MUTATIONS].join(", ")}] — не прошло проверок: ${failures}. ЭТО НЕ ПРОГОН ЗАМКА.`)
  process.exit(2)
}
say(
  failures === 0
    ? "scenario-fsc-d6-honest-restore: ЗЕЛЁНО — штатное восстановление по снимку работает, показ не залипает"
    : `scenario-fsc-d6-honest-restore: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
