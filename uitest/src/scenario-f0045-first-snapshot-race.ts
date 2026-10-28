// FSC3.1 (план file-selection-command) — ЗАМОК находки F-0045, часть инварианта QA-I47:
// ПЕРВЫЙ СНИМОК СОСТОЯНИЯ ОТ СЕРВЕРА НЕ СМЕЕТ ПЕРЕКРЫТЬ СВЕЖИЙ ВЫБОР ПОЛЬЗОВАТЕЛЯ —
// И ЭТОТ ВЫБОР ОБЯЗАН ОСТАНОВИТЬ СЕССИЮ.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПРОСТЫМИ СЛОВАМИ, ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ
//
// Играет файл A. Пользователь перезагружает страницу (F5). Страница поднимается ЧИСТОЙ: клиент
// ещё ничего не знает про движок и считает, что останавливать нечего. Пользователь выбирает другой
// файл — выбор применяется без сучка, редактор показывает новый файл. И тут приходит ПЕРВЫЙ снимок
// состояния от сервера — «играет A», — и редактор отскакивает назад. Владелец сообщал этот симптом
// трижды: «файл не меняется, остаётся старый».
//
// Правильное поведение, выбранное владельцем 2026-08-27 (FSC-D9 п.5), состояло из ДВУХ частей:
//   1. свежий выбор ПЕРЕКРЫВАЕТ снимок — редактор остаётся на выбранном файле;
//   2. свежий выбор ОСТАНАВЛИВАЕТ сессию — «только перекрыть показ» тогда было неверно: показ был
//      приколот к играющему файлу.
//
// editor-tabs ET3.4 (ET-D3, ET-D14; п. 15 владельца «Снять, замки переписать»: «открытие файла
// показывает его в любом состоянии транспорта, звук не трогается, первый снимок сервера не перебивает
// активную вкладку»). Часть 1 — та же и главная. Часть 2 переписана наоборот: открытие файла звук НЕ
// трогает — сервер не получает audio_stop, движок играет дальше (свидетель), а играющий файл виден в
// полосе вкладкой с пометкой, активна выбранная. Пауза наблюдения после снимка (SETTLE_MS) — окно, в
// котором до ET3.4 долг остановки доезжал до сервера.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ДВА КРУГА — ЧТОБЫ ОТЛИЧИТЬ ПОКОЛЕНИЕ ОТ БУЛЕВА ФЛАГА (доделка FSC3.1)
//
// FSC-D9 п.6 требует, чтобы «свежесть» была ПОКОЛЕНИЕМ или меткой времени, а не булевым флагом.
// Урок QA-I48 прямой: «флаг переживает ровно одну гонку и залипает на второй». Замок, делающий
// один жест, такую починку пропустит. Поэтому кругов ДВА, и второй не повторяет первый:
//
//   КРУГ 1: играет A → F5 → выбираем B → снимок «играет A» → тело обязано остаться на B;
//   КРУГ 2: играет то, что осталось играть (с ET3.4 — A: круг 1 звук не трогает; до ET3.4 — B,
//           круг 1 останавливал сессию, и запуск шёл с показанного файла) → F5 → выбираем ТРЕТИЙ
//           файл C → снимок «играет <то самое>» → тело обязано остаться на C.
//
// Круг 2 нарочно берёт ДРУГОЙ файл и ДРУГОЙ играющий источник: починка, зашитая на «первый выбор
// в жизни страницы», или одноразовый охранник, снятый первым же снимком и не взведённый заново,
// на втором круге упадёт.
//
// ЧЕСТНО О ГРАНИЦЕ ЭТОЙ ПРОВЕРКИ. Между кругами стоит F5, а F5 стирает всю память клиента. Значит
// одноразовый флаг, живущий РОВНО ОДНУ загрузку страницы, двумя кругами не ловится — он взводится
// заново. Ловятся: флаг, переживающий перезагрузку (в localStorage/сессии), охранник, зашитый на
// конкретный файл или на «первый выбор», и починка, работающая только на том сочетании
// файлов/состояний, что было в круге 1. Проверка, которая ловила бы одноразовый флаг ВНУТРИ одной
// загрузки, требует второго снимка, противоречащего свежему выбору, без нового F5 — а это уже
// территория FSC-D6 (штатное восстановление по снимку), и она по плану закреплена за шагом FSC3.5.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПОЧЕМУ ОКНО РАСШИРЯЕТСЯ ПРИДЕРЖКОЙ ВЕБСОКЕТА (и почему «просто F5» не годится)
//
// Замер FSC1.3 (агент A, подтверждён координатором лично) перевернул условие находки: на ЗДОРОВОМ
// сервере окно «интерфейс готов → первый снимок» ОТРИЦАТЕЛЬНОЕ, −70 мс. Снимок приходит на 111-134
// мс, а кнопка «Текущий файл» появляется в DOM на 198-201 мс — попасть туда не может ни человек,
// ни скрипт. Настоящее условие находки — F5 ПЛЮС ОПОЗДАВШИЙ ВЕБСОКЕТ (перезапуск сервера при уже
// закэшированной странице, медленная сеть, возврат из сна). Стенд воспроизводит именно это: свой
// TCP-прокси пропускает ВЕСЬ HTTP (страница грузится, расписание приходит, выбор файла работает
// полностью) и придерживает ТОЛЬКО апгрейд на /ws/ui, отпуская его по команде сценария — снимок
// приходит ПОСЛЕ жеста по УСЛОВИЮ, а не по таймеру. Продукт при этом не меняется ни строчкой.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ЗАМОК СТОИТ НА ТЕЛЕ РЕДАКТОРА, НАДПИСЬ — ТОЛЬКО КОНТРОЛЬ (FSC-D7)
//
// Надпись на кнопке «Текущий файл» читает `selectedPath` и остаётся на выбранном файле ДАЖЕ НА
// ДЕФЕКТЕ — она и в красном прогоне зелёная. Вердикт выносится по ЗАГОЛОВКАМ ДОРОЖЕК.
//
// «КЛИЕНТУ ПОКАЗАЛИ» И «НА СЕРВЕРЕ НА САМОМ ДЕЛЕ» РАЗВЕДЕНЫ (урок QA-I48): показ — только из DOM;
// отправленная команда — из лога сервера песочницы; поведение движка — из ВТОРОГО окна,
// подключённого к серверу напрямую, мимо прокси.
//
// ЧЕСТНОСТЬ ОКНА ДОКАЗЫВАЕТСЯ ОТДЕЛЬНЫМИ ПРОВЕРКАМИ: перед жестом первого снимка ещё НЕ БЫЛО, а
// пришедший снимок ДЕЙСТВИТЕЛЬНО принёс `playing` с тем файлом, который играет. Содержимое снимка
// читается из САМОГО сообщения вебсокета, а не из поля стора.
//
// МУТАЦИЯ ВСТРОЕНА (FSC-D7): ключ `--mutate=` ломает по кусочку и показывает, какая проверка это
// заметила. Прогон с мутацией НИКОГДА не считается прогоном замка — баннер и код выхода 2.
//
// Фикстуры свои, по 600 с: «движок замолчал» не может оказаться «расписание доиграло».
// Нужен ЖИВОЙ движок; его молчание — отдельная красная строка, а не пропуск.
//
// Запуск: node src/scenario-f0045-first-snapshot-race.ts [--headed] [--only=1|2]
// (нужна свежая прод-сборка UI в MindWaveCore/server/public — сценарий её НЕ пересобирает)
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import {
  describeEditorStrip,
  EDITOR_TAB_STRIP_SELECTOR,
  normalizeTabPath,
  pickRecentFile,
  preloadFixture,
  readEditorStrip,
  selectedFileLabel,
  tracksPanel,
  TRACKS_PANEL_SELECTOR,
} from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { countLines, logSize, logTail, startWsBreakStand, type WsBreakStand } from "./ws-break-stand.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", String(uitestPort(3388))))
const PROXY_PORT = Number(argOf("proxy-port", "3389"))

/**
 * МУТАЦИИ (FSC-D7). Через запятую:
 *   stop-before-release — остановить движок ДО отпускания вебсокета. Ожидание (ET3.4): контроль
 *                         «снимок принёс playing» и ГЛАВНОЕ 3/4 (звук жив, пометка) краснеют.
 *   no-hold             — не придерживать вебсокет (здоровый сервер). Ожидание: контроль «к моменту
 *                         жеста снимка ещё не было» и предусловие «стор поднялся чистым» краснеют.
 *   no-detector         — не слать настоящий стоп в конце. Ожидание: КОНТРОЛЬ ДЕТЕКТОРА краснеет.
 *   same-file           — выбрать ТОТ ЖЕ файл, который играет. Ожидание: КОНТРОЛЬ надписи краснеет.
 */
const MUTATIONS = new Set(
  argOf("mutate", "").split(",").map((aName) => aName.trim()).filter((aName) => aName !== ""),
)
const mutating = MUTATIONS.size > 0
const mutated = (aName: string): boolean => MUTATIONS.has(aName)

/** Какие круги гонять: "" — оба, "1" или "2" — только один. */
const ONLY = argOf("only", "")

const SCHEDULE_SEC = 600
/** Потолок наблюдения после отпускания вебсокета. Заведомо ниже SCHEDULE_SEC. */
const OBSERVE_MS = Number(argOf("observe", "30000"))
/** Сколько ещё смотреть после того, как всё положительное наступило: не отскочит ли тело позже. */
const SETTLE_MS = 4000
const POLL_MS = 50
/** Пауза между F5 и жестом: так делает человек, а не скрипт. Печатается. */
const HUMAN_PAUSE_MS = Number(argOf("gesture-delay", "3000"))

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
  <author>uitest FSC3.1</author>
  <schedule_description>FSC3.1: фикстура замка F-0045 (${SCHEDULE_SEC} с — длиннее любого ожидания замка).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

// ── трассировка сообщений вебсокета: о СНИМКЕ судим по самому сообщению ───────────────────────
//
// Прозрачный наследник глобального WebSocket: поведения не меняет, только запоминает пришедшее.
// Ставится через addInitScript на КОНТЕКСТ, поэтому переживает F5 (и это важно: между кругами их
// два).
const TRACE_INIT = `(() => {
  const native = window.WebSocket
  const store = { messages: [] }
  window.__fsc45 = store
  class TracedWebSocket extends native {
    constructor(url, protocols) {
      super(url, protocols)
      this.addEventListener('message', (e) => {
        if (store.messages.length >= 500) return
        var m = null
        try { m = JSON.parse(String(e.data)) } catch (err) { m = null }
        if (!m || typeof m.type !== 'string') return
        store.messages.push({
          t: performance.now(),
          type: m.type,
          transportState: typeof m.transportState === 'string' ? m.transportState : null,
          filePath: typeof m.filePath === 'string' ? m.filePath : null,
        })
      })
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface TracedMessage {
  readonly t: number
  readonly type: string
  readonly transportState: string | null
  readonly filePath: string | null
}

const tracedMessages = async (aPage: Page): Promise<TracedMessage[]> =>
  (await aPage.evaluate(`((window.__fsc45 && window.__fsc45.messages) || []).slice()`)) as TracedMessage[]

const firstStatus = (aMessages: readonly TracedMessage[]): TracedMessage | undefined =>
  aMessages.find((aMessage) => aMessage.type === "audio_status")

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
 * Бывшая надпись «Текущий файл» = выбор пользователя (audio.selectedPath, ET3.3); её переосмысление
 * под вкладки — ET3.4. ТОЛЬКО контроль.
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

/** НАСТОЯЩИЙ жест владельца (ET3.3): раскрыть «+» в полосе вкладок и щёлкнуть недавний файл. */
const pickFromDropdown = pickRecentFile

/** Настоящий audio_stop настоящим wsService со страницы (мимо кнопки — она есть не всегда). */
const sendRealStop = async (aPage: Page): Promise<boolean> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return false
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    return key ? provides[key].send({ type: 'audio_stop' }) === true : false
  })()`)) as boolean

// ── прогон ────────────────────────────────────────────────────────────────────────────────────

if (withdrawSandboxDirEnv()) {
  say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры и запускает движок")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0045-snapshot-race-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "fsc-alfa.gnaural")
const fixtureB = join(sandbox.filesDir, "fsc-beta.gnaural")
const fixtureC = join(sandbox.filesDir, "fsc-gamma.gnaural")
await writeFile(fixtureA, scheduleXml("FSC alfa", ["FSC GOLOS ODIN-AAA", "FSC GOLOS DVA-AAA"]), "utf8")
await writeFile(fixtureB, scheduleXml("FSC beta", ["FSC GOLOS RAZ-BBB", "FSC GOLOS DVA-BBB", "FSC GOLOS TRI-BBB"]), "utf8")
await writeFile(fixtureC, scheduleXml("FSC gamma", ["FSC GOLOS ODIN-CCC", "FSC GOLOS DVA-CCC", "FSC GOLOS TRI-CCC", "FSC GOLOS CHETYRE-CCC"]), "utf8")

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []
const roundFailures = new Map<string, number>()
const titlesOf = new Map<string, string[]>()

/**
 * Один круг гонки целиком. Круги идут в ОДНОМ окне: между ними F5, и это принципиально — предпосылка
 * находки (стор поднялся чистым) возникает только после перезагрузки.
 */
async function runRound(aRound: string, aTargetPath: string, aPage: Page, aWitness: Page): Promise<void> {
  const before = failures
  say("")
  say(`════ КРУГ ${aRound} — выбираем ${basename(aTargetPath)} ════`)
  const targetTitles = titlesOf.get(aTargetPath) ?? []

  // --- сначала на сервере ДОЛЖНО что-то играть, иначе перекрывать нечего --------------------
  const already = await storeView(aWitness)
  if (already.remoteTransportState !== "playing") {
    info(`круг ${aRound}: движок молчит (${already.remoteTransportState}) — запускаю показанный файл`)
    await transportButton(aPage, "play_arrow").click({ timeout: 30_000 })
  }
  const live1 = await waitUntil(() => storeView(aWitness), (aV) => aV.remoteTransportState === "playing", 90_000)
  const live2 = await waitUntil(() => storeView(aWitness), (aV) => aV.positionSec > live1.value.positionSec + 1.0, 30_000)
  const playingPath = live1.value.activeFilePath
  check(
    `круг ${aRound}: предусловие — движок ДЕЙСТВИТЕЛЬНО играет (по свидетелю, позиция растёт)`,
    live1.ok && live2.ok,
    `файл=${playingPath === null ? "(нет)" : basename(playingPath)}, позиция ${live1.value.positionSec} → ${live2.value.positionSec} с (за ${live2.ms} мс)`,
  )
  if (!live1.ok) throw new Error(`круг ${aRound}: движок не играет — о F-0045 этот круг не говорит ничего`)

  const target = mutated("same-file") && playingPath !== null ? playingPath : aTargetPath
  if (mutated("same-file")) info(`круг ${aRound}: МУТАЦИЯ same-file — выбираем ТОТ ЖЕ файл, что играет`)
  const targetName = basename(target)
  const wantTitles = titlesOf.get(target) ?? targetTitles
  const playingTitles = playingPath === null ? [] : (titlesOf.get(playingPath) ?? [])
  check(
    `круг ${aRound}: предусловие — выбираемый файл ОТЛИЧАЕТСЯ от играющего (иначе перекрывать нечего)`,
    playingPath !== target,
    `играет ${playingPath === null ? "(нет)" : basename(playingPath)}, выбираем ${targetName}`,
  )

  // --- F5 ПРИ ПРИДЕРЖАННОМ ВЕБСОКЕТЕ ---------------------------------------------------------
  const logAtReload = logSize(sandbox.serverLogPath)
  if (mutated("no-hold")) {
    info(`круг ${aRound}: МУТАЦИЯ no-hold — вебсокет НЕ придерживается (здоровый сервер)`)
  } else {
    stand.setWsUpgradeMode("hold")
    info(`круг ${aRound}: вебсокет придержан — HTTP идёт как обычно, апгрейд /ws/ui не пропускается`)
  }
  const reloadAt = Date.now()
  await aPage.reload({ waitUntil: "load" })
  await aPage.locator(EDITOR_TAB_STRIP_SELECTOR).first().waitFor({ timeout: 60_000 })

  // ПРЕДПОСЫЛКА НАХОДКИ: стор поднялся чистым, останавливать ему, по его сведениям, нечего.
  // На здоровом сервере она НЕ выполняется — снимок успевает раньше интерфейса (измерено, −70 мс).
  const clean = await storeView(aPage)
  check(
    `круг ${aRound}: предусловие — после F5 стор поднялся ЧИСТЫМ (idle, canStop=false), вот почему стоп и не отправляется сам`,
    clean.remoteTransportState === "idle" && !clean.canStop,
    `transport=${clean.remoteTransportState}, canStop=${clean.canStop}, display=${clean.displayFilePath}`,
  )

  const bodyAfterReload = await laneTitles(aPage)
  check(
    `круг ${aRound}: предусловие (СБРОС) — до жеста тело редактора НЕ показывает ${targetName}`,
    !same(bodyAfterReload, wantTitles),
    show(bodyAfterReload),
  )

  await sleep(HUMAN_PAUSE_MS)
  info(`круг ${aRound}: пауза между F5 и жестом ${HUMAN_PAUSE_MS} мс — так делает человек, а не скрипт`)

  const beforeGestureMessages = await tracedMessages(aPage)
  check(
    `круг ${aRound}: ЧЕСТНОСТЬ ОКНА — к моменту жеста первый снимок ещё НЕ пришёл (окно действительно открыто)`,
    firstStatus(beforeGestureMessages) === undefined,
    `сообщений вебсокета получено ${beforeGestureMessages.length}; апгрейдов /ws/ui через стенд ${stand.wsUpgradeCount()}, живых вебсокет-пар ${stand.liveWebSocketPairs()}`,
  )

  // --- НАСТОЯЩИЙ ЖЕСТ -------------------------------------------------------------------------
  const gestureAt = Date.now()
  await pickFromDropdown(aPage, target)
  const applied = await waitUntil(() => laneTitles(aPage), (aT) => same(aT, wantTitles), 30_000)
  check(
    `круг ${aRound}: предусловие — выбор применился ЧИСТО, тело показывает ${targetName} ещё до снимка`,
    applied.ok,
    `за ${applied.ms} мс; тело = ${show(applied.value)}`,
  )
  info(`круг ${aRound}: жест сделан на ${gestureAt - reloadAt} мс после F5`)

  const stopsBeforeRelease = countLines(logTail(sandbox.serverLogPath, logAtReload), "[ui:ws] audio_stop")
  check(
    `круг ${aRound}: ЧЕСТНОСТЬ ОКНА — пока вебсокета не было, сервер не получил ни одного audio_stop`,
    stopsBeforeRelease === 0,
    `строк «[ui:ws] audio_stop» с момента F5: ${stopsBeforeRelease}`,
  )

  // --- ОТПУСКАЕМ ВЕБСОКЕТ: сейчас придёт первый снимок от handleUiOpen -------------------------
  // Офсет берётся ДО мутации stop-before-release, чтобы её стоп попал в тот же счётный срез.
  const logAtRelease = logSize(sandbox.serverLogPath)
  if (mutated("stop-before-release")) {
    info(`круг ${aRound}: МУТАЦИЯ stop-before-release — останавливаю движок ДО отпускания сокета`)
    await sendRealStop(aWitness)
    await waitUntil(() => storeView(aWitness), (aV) => aV.remoteTransportState === "idle", 15_000)
  }
  const releaseAt = Date.now()
  stand.setWsUpgradeMode("pass")
  info(`круг ${aRound}: вебсокет отпущен`)

  let snapshotAt: number | null = null
  let snapshot: TracedMessage | undefined
  let bouncedAt: number | null = null
  let stopLandedAt: number | null = null
  let engineIdleAt: number | null = null
  let allPositiveAt: number | null = null
  let lastBody: string[] = []
  let stopCount = 0

  for (;;) {
    const elapsed = Date.now() - releaseAt
    lastBody = await laneTitles(aPage)
    const messages = await tracedMessages(aPage)
    stopCount = countLines(logTail(sandbox.serverLogPath, logAtRelease), "[ui:ws] audio_stop")
    const witnessView = await storeView(aWitness)

    if (snapshotAt === null) {
      const found = firstStatus(messages)
      if (found !== undefined) {
        snapshotAt = elapsed
        snapshot = found
      }
    }
    // Отскок засчитывается только по ПОЛНОМУ совпадению с телом играющего файла: промежуточное
    // пустое состояние при перерисовке не должно сойти за отскок.
    if (bouncedAt === null && playingTitles.length > 0 && same(lastBody, playingTitles) && !same(wantTitles, playingTitles)) {
      bouncedAt = elapsed
    }
    if (stopLandedAt === null && stopCount > 0) stopLandedAt = elapsed
    if (engineIdleAt === null && witnessView.remoteTransportState === "idle") engineIdleAt = elapsed

    // ET3.4: положительное — только «снимок пришёл»; дальше SETTLE_MS смотрим, не уйдёт ли стоп.
    const positives = snapshotAt !== null
    if (positives && allPositiveAt === null) allPositiveAt = elapsed
    if (allPositiveAt !== null && elapsed - allPositiveAt >= SETTLE_MS) break
    if (elapsed >= OBSERVE_MS) break
    await sleep(POLL_MS)
  }

  const observedMs = Date.now() - releaseAt
  const labelAfter = await dropdownLabel(aPage)
  const afterStore = await storeView(aPage)
  const at = (aMs: number | null): string => (aMs === null ? "НЕ НАСТУПИЛО" : `${aMs} мс`)

  say("")
  say(`── круг ${aRound}: что наблюдалось после отпускания вебсокета ──`)
  info(`наблюдали ${observedMs} мс из потолка ${OBSERVE_MS} мс`)
  info(`первый снимок пришёл: ${at(snapshotAt)}${snapshot === undefined ? "" : ` — transportState=${snapshot.transportState}, filePath=${snapshot.filePath === null ? "(нет)" : basename(snapshot.filePath)}`}`)
  info(`тело редактора ОТСКОЧИЛО на играющий файл: ${at(bouncedAt)}; сейчас на экране ${show(lastBody)}`)
  info(`сервер получил audio_stop: ${at(stopLandedAt)} (всего строк ${stopCount})`)
  info(`движок фактически остановлен (свидетель видит idle): ${at(engineIdleAt)}`)
  info(`бывшая надпись «Текущий файл» (выбор, selectedPath) → «${labelAfter}» (КОНТРОЛЬ); полоса: ${await describeEditorStrip(aPage)}`)
  info(`стор: display=${afterStore.displayFilePath}, selected=${afterStore.selectedPath}, transport=${afterStore.remoteTransportState}, canStop=${afterStore.canStop}`)
  say("")

  check(
    `круг ${aRound}: ЧЕСТНОСТЬ ОКНА — снимок ДЕЙСТВИТЕЛЬНО пришёл и ДЕЙСТВИТЕЛЬНО принёс «играет ${playingPath === null ? "?" : basename(playingPath)}»`,
    snapshotAt !== null && snapshot?.transportState === "playing" && snapshot?.filePath === playingPath,
    snapshotAt === null
      ? `за ${observedMs} мс снимка не было вовсе`
      : `transportState=${snapshot?.transportState}, filePath=${snapshot?.filePath === null || snapshot?.filePath === undefined ? "(нет)" : basename(snapshot.filePath)}`,
  )
  check(
    `круг ${aRound}: КОНТРОЛЬ — надпись показывает ${basename(aTargetPath)} (замок на надписи зазеленел бы на самом дефекте)`,
    labelAfter.includes(basename(aTargetPath)),
    `надпись «${labelAfter}»`,
  )
  check(
    `круг ${aRound}: ГЛАВНОЕ 1 (FSC-D9 п.5) — ТЕЛО редактора ОСТАЛОСЬ на ${targetName}, первый снимок не перекрыл свежий выбор`,
    bouncedAt === null && same(lastBody, wantTitles),
    bouncedAt === null
      ? show(lastBody)
      : `тело отскочило на ${playingPath === null ? "играющий файл" : basename(playingPath)} через ${bouncedAt} мс после отпускания (снимок пришёл ${at(snapshotAt)})`,
  )
  check(
    `круг ${aRound}: ГЛАВНОЕ 2 (ET-D3) — открытие файла звук НЕ ТРОНУЛО: сервер не получил ни одного audio_stop (по логу сервера)`,
    stopLandedAt === null,
    stopLandedAt === null ? `за ${observedMs} мс (снимок ${at(snapshotAt)} + ${SETTLE_MS} мс) строк «audio_stop» нет` : `стоп пришёл на ${stopLandedAt} мс, строк ${stopCount}`,
  )
  const witnessAfter = await storeView(aWitness)
  await sleep(1500)
  const witnessLater = await storeView(aWitness)
  check(
    `круг ${aRound}: ГЛАВНОЕ 3 — движок играет ДАЛЬШЕ тот же файл (свидетель напрямую: playing, позиция растёт)`,
    engineIdleAt === null && witnessLater.remoteTransportState === "playing" && witnessLater.activeFilePath === playingPath &&
      witnessLater.positionSec > witnessAfter.positionSec,
    `idle ${at(engineIdleAt)}; свидетель: ${witnessLater.remoteTransportState}, ${witnessLater.activeFilePath === null ? "(нет)" : basename(witnessLater.activeFilePath)}, позиция ${witnessAfter.positionSec} → ${witnessLater.positionSec} с`,
  )
  const strip = await readEditorStrip(aPage)
  const playingTab = strip.find((aTab) => playingPath !== null && normalizeTabPath(aTab.path) === normalizeTabPath(playingPath))
  const activeTab = strip.find((aTab) => aTab.active)
  check(
    `круг ${aRound}: ГЛАВНОЕ 4 (ET-D3) — играющий файл виден в полосе вкладкой с пометкой, активна выбранная ${targetName}`,
    playingTab?.playing === true && activeTab !== undefined && normalizeTabPath(activeTab.path) === normalizeTabPath(target),
    await describeEditorStrip(aPage),
  )

  roundFailures.set(`круг ${aRound}`, failures - before)
}

try {
  if (mutating) {
    say("")
    say(`!!! МУТАЦИЯ: ${[...MUTATIONS].join(", ")} — ЭТО НЕ ПРОГОН ЗАМКА, а проверка того, что охранники ронябельны (FSC-D7).`)
    say("!!! Код выхода такого прогона ВСЕГДА 2: зелёным замком его считать нельзя.")
  }
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}; браузер ходит через стенд разрыва ${stand.baseUrl}`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`файл A: ${fixtureA}`)
  info(`файл B: ${fixtureB}`)
  info(`файл C (третий, для круга 2): ${fixtureC}`)
  info(`расписания по ${SCHEDULE_SEC} с; потолок наблюдения ${OBSERVE_MS / 1000} с`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(TRACE_INIT)
  const page = await context.newPage()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })

  // --- подготовка: три файла в списке недавних, обмеряны и ПОПАРНО РАЗЛИЧИМЫ ------------------
  // Проверяется ДО первого переключения — иначе «показан C» могло бы быть истинным само собой.
  await preloadFixture(page, fixtureC)
  await tracksPanel(page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  titlesOf.set(fixtureC, (await waitUntil(() => laneTitles(page), (aT) => aT.length > 0, 90_000)).value)
  await preloadFixture(page, fixtureB)
  titlesOf.set(fixtureB, (await waitUntil(() => laneTitles(page), (aT) => aT.length > 0 && !same(aT, titlesOf.get(fixtureC) ?? []), 90_000)).value)
  await preloadFixture(page, fixtureA)
  titlesOf.set(
    fixtureA,
    (await waitUntil(
      () => laneTitles(page),
      (aT) => aT.length > 0 && !same(aT, titlesOf.get(fixtureB) ?? []) && !same(aT, titlesOf.get(fixtureC) ?? []),
      90_000,
    )).value,
  )
  const tA = titlesOf.get(fixtureA) ?? []
  const tB = titlesOf.get(fixtureB) ?? []
  const tC = titlesOf.get(fixtureC) ?? []
  info(`дорожки A: ${show(tA)}`)
  info(`дорожки B: ${show(tB)}`)
  info(`дорожки C: ${show(tC)}`)
  check(
    "предусловие: A, B и C ПОПАРНО различимы НА ЭКРАНЕ (разные заголовки дорожек)",
    tA.length > 0 && tB.length > 0 && tC.length > 0 && !same(tA, tB) && !same(tA, tC) && !same(tB, tC),
    `A → ${tA.length} шт., B → ${tB.length} шт., C → ${tC.length} шт.`,
  )

  // СВИДЕТЕЛЬ: второе окно, НАПРЯМУЮ к серверу, мимо стенда.
  const witnessContext = await browser.newContext()
  const witness = await witnessContext.newPage()
  await witness.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const witnessUp = await waitUntil(() => storeView(witness), (aV) => aV.remoteTransportState !== NO_STORE, 60_000)
  check("свидетель (второе окно, напрямую к серверу) поднялся", witnessUp.ok, `за ${witnessUp.ms} мс`)

  if (ONLY === "" || ONLY === "1") {
    await runRound("1", fixtureB, page, witness)
  }
  if (ONLY === "" || ONLY === "2") {
    await runRound("2", fixtureC, page, witness)
  }

  // --- КОНТРОЛЬ ДЕТЕКТОРА и хвост ------------------------------------------------------------
  // ГЛАВНОЕ 2 выносит вердикт по ОТСУТСТВИЮ строк «[ui:ws] audio_stop». Отсутствие доказывает
  // что-то только тогда, когда доказано, что присутствие мы бы УВИДЕЛИ.
  const logBeforeProbe = logSize(sandbox.serverLogPath)
  const probeSent = mutated("no-detector") ? false : await sendRealStop(witness)
  if (mutated("no-detector")) info("МУТАЦИЯ no-detector — настоящий стоп НЕ шлётся")
  const probeSeen = await waitUntil(
    async () => countLines(logTail(sandbox.serverLogPath, logBeforeProbe), "[ui:ws] audio_stop"),
    (aCount) => aCount > 0,
    mutated("no-detector") ? 3000 : 10_000,
    100,
  )
  check(
    "КОНТРОЛЬ ДЕТЕКТОРА: настоящий audio_stop ВИДЕН в логе сервера (значит «сервер ничего не получил» — про продукт, а не про слепой детектор)",
    probeSent === true && probeSeen.ok,
    `send()=${String(probeSent)}, строк в логе ${probeSeen.value} (за ${probeSeen.ms} мс)`,
  )
  await witnessContext.close().catch(() => undefined)

  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
  await context.close().catch(() => undefined)
} finally {
  await browser.close().catch(() => undefined)
  await stand.close()
  await sandbox.stop()
}

say("")
say("── разбивка по кругам ──")
for (const [name, count] of roundFailures) {
  say(`  ${name}: ${count === 0 ? "все проверки прошли" : `НЕ ПРОШЛО ПРОВЕРОК: ${count}`}`)
}
say("")
if (mutating) {
  say(`scenario-f0045-first-snapshot-race: МУТАЦИЯ [${[...MUTATIONS].join(", ")}] — не прошло проверок: ${failures}. ЭТО НЕ ПРОГОН ЗАМКА.`)
  process.exit(2)
}
say(
  failures === 0
    ? "scenario-f0045-first-snapshot-race: ЗЕЛЁНО — первый снимок не перекрывает выбор, звук не тронут, на обоих кругах"
    : `scenario-f0045-first-snapshot-race: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
