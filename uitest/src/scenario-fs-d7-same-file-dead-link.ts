// FSC3.5 (план file-selection-command) — ЗАМОК НА БЕЗУСЛОВНОСТЬ ПРАВИЛА FS-D7 ПРИ ОБОРВАННОЙ СВЯЗИ.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ОТКУДА ВЗЯЛСЯ ЭТОТ ЗАМОК — ЭТО ВАЖНО ДЛЯ ДОВЕРИЯ К НЕМУ
//
// Он не был запланирован. Его нашла МУТАЦИЯ на шаге FSC3.5: я убрал объявление долга остановки при
// выборе файла (мутация M-B) и обнаружил, что от этого НЕ КРАСНЕЕТ НИ ОДНА проверка ни в одном из
// трёх замков. По уроку QA-I48 недоказуемый охранник нельзя ни оставлять как есть, ни молча
// удалять: надо найти случай, который держит только он, — и закрепить тестом. Случай нашёлся, и он
// оказался настоящей дырой в починке FSC3.3, а не украшением.
//
// ЧТО ЗА СЛУЧАЙ. Владелец 2026-08-25 (решение FS-D7) сделал правило БЕЗУСЛОВНЫМ: «выбор уже
// играющего файла ТОЖЕ останавливает сессию», дословный довод — «второе место, где остановка может
// не сработать, дороже лишней остановки». На ЖИВОМ канале это работает: `stopLiveSession()` шлёт
// стоп сразу. А на МЁРТВОМ канале было так:
//
//   1. немедленная попытка уходит в пустоту (send() врёт: вернул true, не доехало);
//   2. долг остановки не объявлялся, потому что сверка путей видела «выбран тот же файл, что и
//      играет» и решала, что противоречия нет;
//   3. снимок после переподключения приходит с ТЕМ ЖЕ файлом — свежей команде он тоже не
//      противоречит, и долг не объявлялся и там.
//
// Итог: безусловная остановка теряется МОЛЧА. Ровно тот класс дефекта, ради которого правило и
// делали безусловным. Починка — объявлять долг по одному условию «на сервере что-то играет», без
// сверки путей (stores/audio.ts, noteUserSelection).
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// editor-tabs ET3.4 — ЗАМОК ПЕРЕПИСАН НАОБОРОТ (ET-D3, ET-D25: «повторный выбор играющего файла в фазе 2
// останавливает звук, как сегодня; активацией без остановки он станет в ET3.4, T-74 переписывается там
// же»; п. 15 владельца «Снять, замки переписать»). Со вкладками выбор играющего файла — это активация его
// вкладки, и звук он НЕ трогает. Случай тот же (мёртвый канал, выбран тот же играющий файл), вердикт
// обратный: после переподключения сервер НЕ получает audio_stop (ГЛАВНОЕ 1 — ждём именно переподключения,
// иначе «стопа нет» вакуумно), движок играет дальше (ГЛАВНОЕ 2). ГЛАВНОЕ 3/4 — прежние. Ниже — история
// замка в редакции FSC3.5.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ЧТО ЗДЕСЬ ПРОВЕРЯЛОСЬ ДО ET3.4 И ЧЕМ ЭТО ОТЛИЧАЕТСЯ ОТ ЗАМКА F-0043
//
// Замок F-0043 выбирает ДРУГОЙ файл, и там главное — что показ переключился, а пользователь видит
// расхождение. Здесь файл ТОТ ЖЕ, поэтому:
//   * показ не меняется и меняться не должен — тело остаётся на A;
//   * уведомления «на сервере играет другой файл» быть НЕ ДОЛЖНО: расхождения нет, показ и сервер
//     говорят об одном файле. Это отдельная проверка, а не умолчание;
//   * а вот ОСТАНОВКА обязана доехать после переподключения — и это единственное, что тут главное.
//
// Разрыв — тот же честный полуоткрытый сокет (ws-break-stand.ts), что и в замке F-0043: мертвеет
// только вебсокет, HTTP жив. «На сервере на самом деле» берётся из ЛОГА СЕРВЕРА и из ВТОРОГО окна,
// подключённого напрямую, а не из полей клиента (урок QA-I48).
//
// МУТАЦИЯ (FSC-D7): `--mutate=path-guarded-debt` возвращает ту самую сверку путей, которая и была
// дырой, — но не правкой продукта, а тем, что жест делается по УЖЕ ИГРАЮЩЕМУ файлу при выключенном
// долге... этого из сценария не сделать, поэтому здесь мутация другая и честная: `--mutate=other-file`
// выбирает ДРУГОЙ файл вместо того же. Тогда случай перестаёт быть случаем FS-D7, и краснеет проверка
// «показ не дёрнулся» (ГЛАВНОЕ 3; с ET3.4 уведомления нет и при другом файле — ГЛАВНОЕ 4 остаётся
// зелёным). Настоящая проверка «замок ловит дыру» делается
// откатом продуктовой строки и записана в отчёте (§8).
//
// Запуск: node src/scenario-fs-d7-same-file-dead-link.ts [--headed] [--mutate=other-file]
// (нужна свежая прод-сборка UI в MindWaveCore/server/public)
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { describeEditorStrip, pickRecentFile, preloadFixture, selectedFileLabel, tracksPanel, TRACKS_PANEL_SELECTOR } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { countLines, logSize, logTail, startWsBreakStand, type WsBreakStand } from "./ws-break-stand.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", String(uitestPort(3398))))
const PROXY_PORT = Number(argOf("proxy-port", "3399"))

const MUTATIONS = new Set(
  argOf("mutate", "").split(",").map((aName) => aName.trim()).filter((aName) => aName !== ""),
)
const mutating = MUTATIONS.size > 0
const mutated = (aName: string): boolean => MUTATIONS.has(aName)

const SCHEDULE_SEC = 600
const OBSERVE_MS = Number(argOf("observe", "60000"))
const SETTLE_MS = 3000
const POLL_MS = 150
const HUMAN_PAUSE_MS = Number(argOf("gesture-delay", "1500"))

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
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
  <author>uitest FSC3.5</author>
  <schedule_description>FSC3.5: фикстура замка FS-D7 (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

interface StoreView {
  readonly displayFilePath: string | null
  readonly selectedPath: string | null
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
    if (!store) return { displayFilePath: null, selectedPath: null, remoteTransportState: ${JSON.stringify(NO_STORE)}, canStop: false, positionSec: -1 }
    return {
      displayFilePath: store.displayFilePath ?? null,
      selectedPath: store.selectedPath ?? null,
      remoteTransportState: String(store.remoteTransportState),
      canStop: store.canStop === true,
      positionSec: Number(store.positionSec),
    }
  })()`)) as StoreView

const laneTitles = async (aPage: Page): Promise<string[]> =>
  (await aPage.evaluate(
    // ET-D11: запрос — внутри панели дорожек, не по документу.
    `[...(document.querySelector(${JSON.stringify(TRACKS_PANEL_SELECTOR)})?.querySelectorAll('.tracks-panel__gtrack-header:not(.tracks-panel__overall-header) .tracks-panel__gtrack-header-title') ?? [])].map((e) => (e.textContent||'').trim()).filter((t) => t !== '')`,
  )) as string[]

/**
 * Бывшая надпись «Текущий файл» = выбор пользователя (audio.selectedPath, ET3.3); её переосмысление
 * под вкладки — ET3.4.
 */
const dropdownLabel = async (aPage: Page): Promise<string> => await selectedFileLabel(aPage)

/** Видимый текст страницы; списки файлов исключены — они содержат оба имени (как в замке F-0043). */
const visibleLines = async (aPage: Page): Promise<string[]> =>
  (await aPage.evaluate(`(() => {
    const overlay = new Set()
    // ET3.3: полоса вкладок тоже исключена — в ней стоят имена файлов (как в списках); не исключить
    // её — проверка «новой строки с именем файла быть не должно» теряла бы смысл от самой вкладки.
    for (const el of document.querySelectorAll('.q-menu, .q-tooltip, .file-open-panel, [data-editor-tab-strip]')) {
      for (const line of String(el.innerText || '').split('\\n')) overlay.add(line.trim())
    }
    return String(document.body.innerText || '')
      .split('\\n')
      .map((s) => s.trim())
      .filter((s) => s !== '' && !overlay.has(s))
  })()`)) as string[]

const same = (aLeft: readonly string[], aRight: readonly string[]): boolean =>
  aLeft.length === aRight.length && aLeft.every((aItem, aIndex) => aItem === aRight[aIndex])

const show = (aTitles: readonly string[]): string =>
  aTitles.length === 0 ? "(нет дорожек)" : `${aTitles.length} шт.: ${aTitles.join(" | ")}`

async function waitUntil<T>(
  aRead: () => Promise<T>,
  aOk: (aValue: T) => boolean,
  aTimeoutMs: number,
  aPollMs = 200,
): Promise<{ value: T; ok: boolean; ms: number }> {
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

const sandboxDir = join(tmpdir(), "mindwave-uitest", `fsd7-same-file-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "fsc-alfa.gnaural")
const fixtureB = join(sandbox.filesDir, "fsc-beta.gnaural")
await writeFile(fixtureA, scheduleXml("FSC alfa", ["FSC GOLOS ODIN-AAA", "FSC GOLOS DVA-AAA"]), "utf8")
await writeFile(fixtureB, scheduleXml("FSC beta", ["FSC GOLOS RAZ-BBB", "FSC GOLOS DVA-BBB", "FSC GOLOS TRI-BBB"]), "utf8")

const nameA = basename(fixtureA)
const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []

try {
  if (mutating) {
    say("")
    say(`!!! МУТАЦИЯ: ${[...MUTATIONS].join(", ")} — ЭТО НЕ ПРОГОН ЗАМКА (FSC-D7). Код выхода всегда 2.`)
  }
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}; браузер ходит через стенд разрыва ${stand.baseUrl}`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`файл A (играет И выбирается повторно): ${fixtureA}`)
  info(`расписание ${SCHEDULE_SEC} с; потолок наблюдения ${OBSERVE_MS / 1000} с`)

  // СВИДЕТЕЛЬ: второе окно, НАПРЯМУЮ к серверу, мимо стенда.
  const witnessContext = await browser.newContext()
  const witness = await witnessContext.newPage()
  await witness.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const witnessUp = await waitUntil(() => storeView(witness), (aV) => aV.remoteTransportState !== NO_STORE, 60_000)
  check("свидетель (второе окно, напрямую к серверу) поднялся", witnessUp.ok, `за ${witnessUp.ms} мс`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const page = await context.newPage()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })

  // Оба файла в списке недавних (B нужен только мутации), тела различимы.
  await preloadFixture(page, fixtureB)
  await tracksPanel(page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  const titlesB = (await waitUntil(() => laneTitles(page), (aT) => aT.length > 0, 90_000)).value
  await preloadFixture(page, fixtureA)
  const titlesA = (await waitUntil(() => laneTitles(page), (aT) => aT.length > 0 && !same(aT, titlesB), 90_000)).value
  check("предусловие: A и B различимы НА ЭКРАНЕ", !same(titlesA, titlesB), `A → ${titlesA.length} шт., B → ${titlesB.length} шт.`)

  await transportButton(page, "play_arrow").click({ timeout: 30_000 })
  const playing = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", 90_000)
  check(
    "предусловие: движок играет файл A",
    playing.ok,
    playing.ok ? `за ${playing.ms} мс` : `транспорт=${playing.value.remoteTransportState} (нет звукового устройства? смотри ${sandbox.serverLogPath})`,
  )
  if (!playing.ok) throw new Error("движок не запустился — прогон не говорит ничего")

  const live1 = await waitUntil(() => storeView(witness), (aV) => aV.remoteTransportState === "playing", 60_000)
  const live2 = await waitUntil(() => storeView(witness), (aV) => aV.positionSec > live1.value.positionSec + 1.0, 30_000)
  check(
    "предусловие: свидетель подтверждает — движок ДЕЙСТВИТЕЛЬНО играет (позиция растёт)",
    live1.ok && live2.ok,
    `позиция ${live1.value.positionSec} → ${live2.value.positionSec} с (за ${live2.ms} мс)`,
  )

  const bodyBefore = await laneTitles(page)
  check("предусловие (СБРОС): тело редактора показывает A", same(bodyBefore, titlesA), show(bodyBefore))

  // --- РАЗРЫВ -----------------------------------------------------------------------------------
  const logAtBreak = logSize(sandbox.serverLogPath)
  const upgradesAtBreak = stand.wsUpgradeCount()
  const killed = stand.blackholeLiveWebSockets()
  check(
    "разрыв состоялся: живой вебсокет умерщвлён (сокеты НЕ закрыты, HTTP жив)",
    killed >= 1 && stand.liveWebSocketPairs() === 0,
    `умерщвлено пар: ${killed}; живых осталось: ${stand.liveWebSocketPairs()}`,
  )

  await sleep(HUMAN_PAUSE_MS)
  info(`пауза перед жестом ${HUMAN_PAUSE_MS} мс — так делает человек, а не скрипт`)

  const stopsBeforeGesture = countLines(logTail(sandbox.serverLogPath, logAtBreak), "[ui:ws] audio_stop")
  const logAtGesture = logSize(sandbox.serverLogPath)
  check(
    "ЧЕСТНОСТЬ ОКНА: в момент жеста связь мертва и сервер не получил ни одного audio_stop",
    stand.liveWebSocketPairs() === 0 && stand.wsUpgradeCount() === upgradesAtBreak && stopsBeforeGesture === 0,
    `живых пар ${stand.liveWebSocketPairs()}, апгрейдов ${stand.wsUpgradeCount() - upgradesAtBreak}, audio_stop ${stopsBeforeGesture}`,
  )

  const beforeLines = await visibleLines(page)
  const beforeSet = new Set(beforeLines)

  // --- ЖЕСТ: выбираем ТОТ ЖЕ САМЫЙ играющий файл ------------------------------------------------
  const target = mutated("other-file") ? fixtureB : fixtureA
  if (mutated("other-file")) info("МУТАЦИЯ other-file — выбираем ДРУГОЙ файл, случай перестаёт быть случаем FS-D7")
  const gestureAt = Date.now()
  await pickFromDropdown(page, target)
  info(`жест: выбран ${basename(target)}${target === fixtureA ? " — ТОТ ЖЕ, что играет" : ""}`)

  // --- НАБЛЮДЕНИЕ -------------------------------------------------------------------------------
  let stopLandedAt: number | null = null
  let engineIdleAt: number | null = null
  let reconnectAt: number | null = null
  let noticeAt: number | null = null
  let allPositiveAt: number | null = null
  let lastBody: string[] = []
  let stopCount = 0

  for (;;) {
    const elapsed = Date.now() - gestureAt
    lastBody = await laneTitles(page)
    const lines = await visibleLines(page)
    const newALines = lines.filter((aLine) => !beforeSet.has(aLine) && aLine.includes(nameA))
    stopCount = countLines(logTail(sandbox.serverLogPath, logAtGesture), "[ui:ws] audio_stop")
    const witnessView = await storeView(witness)

    if (noticeAt === null && newALines.length > 0) noticeAt = elapsed
    if (stopLandedAt === null && stopCount > 0) stopLandedAt = elapsed
    if (engineIdleAt === null && witnessView.remoteTransportState === "idle") engineIdleAt = elapsed
    if (reconnectAt === null && stand.wsUpgradeCount() > upgradesAtBreak) reconnectAt = elapsed

    // ET3.4: положительное — переподключение; дальше SETTLE_MS смотрим, не доедет ли стоп.
    const positives = reconnectAt !== null
    if (positives && allPositiveAt === null) allPositiveAt = elapsed
    if (allPositiveAt !== null && elapsed - allPositiveAt >= SETTLE_MS) break
    if (elapsed >= OBSERVE_MS) break
    await sleep(POLL_MS)
  }

  const observedMs = Date.now() - gestureAt
  const labelAfter = await dropdownLabel(page)
  const afterStore = await storeView(page)
  const at = (aMs: number | null): string => (aMs === null ? "НЕ НАСТУПИЛО" : `${aMs} мс`)

  say("")
  say("── что наблюдалось после жеста ──")
  info(`наблюдали ${observedMs} мс из потолка ${OBSERVE_MS} мс`)
  info(`сервер получил audio_stop: ${at(stopLandedAt)} (строк ${stopCount})`)
  info(`движок фактически остановлен (свидетель): ${at(engineIdleAt)}`)
  info(`переподключение (новый апгрейд /ws/ui): ${at(reconnectAt)}`)
  info(`новая видимая строка с именем «${nameA}»: ${at(noticeAt)}`)
  info(`тело редактора: ${show(lastBody)}`)
  info(`бывшая надпись «Текущий файл» (выбор, selectedPath) → «${labelAfter}» (КОНТРОЛЬ); полоса: ${await describeEditorStrip(page)}`)
  info(`стор: display=${afterStore.displayFilePath}, transport=${afterStore.remoteTransportState}`)
  say("")

  check(
    "КОНТРОЛЬ — бывшая надпись «Текущий файл» (выбор, selectedPath) показывает выбранный файл",
    labelAfter.includes(basename(target)),
    `надпись «${labelAfter}»`,
  )
  check(
    "ГЛАВНОЕ 1 (ET-D3) — выбор ТОГО ЖЕ играющего файла звук НЕ ТРОНУЛ: связь восстановилась, а сервер не получил audio_stop",
    reconnectAt !== null && stopLandedAt === null,
    reconnectAt === null
      ? `переподключения не было за ${observedMs} мс — проверка «стопа нет» вакуумна`
      : stopLandedAt === null
        ? `переподключение на ${reconnectAt} мс + ${SETTLE_MS} мс наблюдения; строк «audio_stop» нет`
        : `стоп пришёл на ${stopLandedAt} мс, строк ${stopCount}`,
  )
  const witnessLater = await storeView(witness)
  await sleep(1500)
  const witnessLatest = await storeView(witness)
  check(
    "ГЛАВНОЕ 2 (ET-D3) — движок играет ДАЛЬШЕ (свидетель напрямую: playing, позиция растёт)",
    engineIdleAt === null && witnessLatest.remoteTransportState === "playing" && witnessLatest.positionSec > witnessLater.positionSec,
    `idle ${at(engineIdleAt)}; свидетель ${witnessLatest.remoteTransportState}, позиция ${witnessLater.positionSec} → ${witnessLatest.positionSec} с`,
  )
  check(
    "ГЛАВНОЕ 3 — показ не дёрнулся: тело осталось на A (выбран тот же файл, менять нечего)",
    same(lastBody, titlesA),
    show(lastBody),
  )
  check(
    "ГЛАВНОЕ 4 — уведомления о расхождении НЕ появилось (расхождения нет: и показ, и сервер про один файл)",
    noticeAt === null,
    noticeAt === null ? "" : `появилось на ${noticeAt} мс — уведомление там, где расходиться нечему`,
  )

  // Хвост + контроль детектора.
  const logBeforeProbe = logSize(sandbox.serverLogPath)
  const probeSent = await witness.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return false
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    return key ? provides[key].send({ type: 'audio_stop' }) === true : false
  })()`)
  const probeSeen = await waitUntil(
    async () => countLines(logTail(sandbox.serverLogPath, logBeforeProbe), "[ui:ws] audio_stop"),
    (aCount) => aCount > 0,
    10_000,
    100,
  )
  check(
    "КОНТРОЛЬ ДЕТЕКТОРА: настоящий audio_stop ВИДЕН в логе сервера",
    probeSent === true && probeSeen.ok,
    `send()=${String(probeSent)}, строк ${probeSeen.value} (за ${probeSeen.ms} мс)`,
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
if (mutating) {
  say(`scenario-fs-d7-same-file-dead-link: МУТАЦИЯ [${[...MUTATIONS].join(", ")}] — не прошло проверок: ${failures}. ЭТО НЕ ПРОГОН ЗАМКА.`)
  process.exit(2)
}
say(
  failures === 0
    ? "scenario-fs-d7-same-file-dead-link: ЗЕЛЁНО — выбор того же играющего файла на мёртвой связи звук не трогает"
    : `scenario-fs-d7-same-file-dead-link: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
