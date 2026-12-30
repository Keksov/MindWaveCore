// FSC3.1 (план file-selection-command) — ЗАМОК находки F-0043, часть инварианта QA-I47:
// ВЫБОР ФАЙЛА ОБЯЗАН ВЫИГРЫВАТЬ ДАЖЕ ТОГДА, КОГДА СВЯЗЬ С СЕРВЕРОМ ОБОРВАНА.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПРОСТЫМИ СЛОВАМИ, ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ
//
// Играет файл A. Связь с сервером тихо умирает — не «отвалилась с сообщением», а именно ТИХО:
// браузер по-прежнему считает соединение живым, чип статуса зелёный, никаких уведомлений. В этот
// момент пользователь выбирает файл B. Правильное поведение, выбранное владельцем 2026-08-27
// (решение FSC-D9, форма «а» в полном виде), состоит из четырёх частей:
//
//   1. редактор ПЕРЕКЛЮЧАЕТСЯ на B — команда пользователя выигрывает;
//   2. пока остановка не подтверждена, пользователю ВИДНО, что на сервере ещё играет старый файл;
//   3. остановка ГАРАНТИРУЕТСЯ: клиент сам замечает, что канал мёртв, чинит его и ДОСЫЛАЕТ стоп —
//      сервер его действительно получает, движок действительно замолкает;
//   4. когда всё подтвердилось, предупреждение гаснет (оно про окно, а не навсегда).
//
// Сегодня не выполнено ничего из этого: редактор остаётся на A, никакого предупреждения нет,
// стоп не доезжает никогда, движок продолжает играть A.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// editor-tabs ET3.4 — ЗАМОК ПЕРЕПИСАН (ET-D3, ET-D25; п. 15 владельца «Снять, замки переписать», п. 23
// «Оставить доставку»). Со вкладками выбор файла звук НЕ трогает (ET-D3), поэтому части 2–4 переехали
// с выбора на ЯВНЫЙ СТОП, а части 1 добавилось «звук не тронут». Две фазы на случай:
//
//   ФАЗА А — играет A, связь тихо умерла, пользователь выбирает B (оба маршрута): тело переключается на
//            B (ГЛАВНОЕ 1); связь восстанавливается сама (зонд живости выбора, LC3.3), и после этого
//            серверу НЕ уходит ни одного audio_stop (ГЛАВНОЕ 2 — до ET3.4 здесь доезжал долг
//            остановки), движок играет A дальше (ГЛАВНОЕ 3), плашки «на сервере ещё играет» нет
//            (ГЛАВНОЕ 4 — играющий файл другой вкладки не расхождение, его показывает пометка);
//   ФАЗА Б — связь снова тихо умерла, пользователь жмёт Стоп (X во вкладке B — «Стоп из любой
//            вкладки»): пока Стоп не исполнен, ВИДНО, что на сервере ещё играет A (ГЛАВНОЕ 5); Стоп
//            доезжает после переподключения (ГЛАВНОЕ 6), движок замолкает (ГЛАВНОЕ 7), показ остаётся
//            на B (ГЛАВНОЕ 8), предупреждение гаснет (ГЛАВНОЕ 9).
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ДВА СЛУЧАЯ — ДВА МАРШРУТА ВЫБОРА ФАЙЛА (доделка FSC3.1 по требованию координатора)
//
// QA-I47 говорит: «правило одно на все пути выбора». Продуктовых маршрута ДВА, и оба ходят через
// общую точку `useAudioFileSelection`:
//
//   СЛУЧАЙ 1 «список» — кнопка «Текущий файл» → `fileSelection.selectPath` (AudioPage.vue:37);
//   СЛУЧАЙ 2 «диалог» — Меню → Файл → Открыть… → двойной щелчок по файлу в обозревателе →
//            `handleExternalFileOpen` (AudioPage.vue:598) → `fileSelection.selectExternalPath`.
//
// Без второго случая починка, положенная ТОЛЬКО в `selectPath`, прошла бы замок целиком, а у
// диалога открытия своя копия остановки уже была однажды — её сняли в FS3 именно потому, что
// копии расходятся. Поэтому маршрут через диалог здесь настоящий: настоящее меню, настоящий
// обозреватель файлов, настоящий двойной щелчок по строке. Своей копии выбора в пробе нет.
//
// ЧТО В СЛУЧАЕ 2 СДЕЛАНО НЕ ЖЕСТОМ И ПОЧЕМУ ЭТО ЧЕСТНО. Обозреватель открывается на корнях машины
// (`fileDialogInitialPath` пуст вне режима выбора аудиофайла голоса), а фикстуры лежат в
// %TEMP%\mindwave-uitest\<песочница>\files — это десяток кликов по дереву каталогов, каждый из
// которых к находке отношения не имеет. Поэтому ПЕРЕХОД В КАТАЛОГ делается настоящим действием
// продуктового стора обозревателя — `store.openDir(dir)` (stores/fs-browser.ts:363), тем же самым,
// которое зовёт двойной щелчок по папке. А САМ ВЫБОР ФАЙЛА — настоящий жест: двойной щелчок по
// строке, `activate(entry)` → `emit('open')` → `handleExternalFileOpen`. То есть под замком стоит
// ровно тот участок, где живёт правило, а не навигация по диску.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПОЧЕМУ РАЗРЫВ ИМЕННО ТАКОЙ (и почему более простой не годится)
//
// Замер FSC1.1 (агент A, подтверждён координатором лично): на «полуоткрытом» сокете —
// readyState === OPEN при мёртвом TCP — `wsService.send()` вернул `true` 19 раз из 19 за 150 с по
// каналу, куда не доехало ни байта; события `close` не было ни разу; переподключение не
// запускалось (оно живёт только в обработчике `close`); сервер не шлёт ping (idleTimeout: 0 —
// решение по F-0026); `connectionState` всё это время `connected`.
//
// Отсюда ТРЕБОВАНИЕ К СТЕНДУ (записано в verify шага FSC3.1): разрыв вида «wsService не подключён,
// socket === null» — это БОЛЕЕ МЯГКАЯ половина находки, там send() хотя бы возвращает false. Замок
// на ней стерёг бы не ту половину. Здесь связь рвётся честно: свой TCP-прокси перестаёт
// перекладывать байты, но сокеты НЕ закрывает и байты от браузера ВЫЧИТЫВАЕТ и выбрасывает, чтобы
// ядро продолжало их подтверждать (см. ws-break-stand.ts). Мертвеет ТОЛЬКО вебсокет: HTTP жив,
// потому что так и измерено в FSC1.2(в) — расписание нового файла едет по HTTP, и без этого тело
// редактора не смогло бы переключиться ни при какой починке.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ЗАМОК СТОИТ НА ТЕЛЕ РЕДАКТОРА, НАДПИСЬ — ТОЛЬКО КОНТРОЛЬ (FSC-D7, свойство дефекта из QA-I47)
//
// Надпись на кнопке «Текущий файл» читает `selectedPath` напрямую и зеленеет ДАЖЕ НА ДЕФЕКТЕ; всё
// остальное висит на `displayFilePath`, который при живой gnaural-сессии жёстко равен
// `remoteFilePath`. Замок, поставленный на надпись, зазеленел бы ровно там, где владелец видит
// дефект. Поэтому вердикт выносится по ЗАГОЛОВКАМ ДОРОЖЕК вкладки «Треки» (в них стоят имена
// голосов открытого расписания), а надпись читается отдельной строкой-КОНТРОЛЕМ.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// «КЛИЕНТУ ПОКАЗАЛИ» И «НА СЕРВЕРЕ НА САМОМ ДЕЛЕ» РАЗВЕДЕНЫ (урок QA-I48)
//
//   * что видит пользователь — ТОЛЬКО из DOM: заголовки дорожек, надпись, видимый текст страницы;
//   * что на самом деле ушло на сервер — из ЛОГА СЕРВЕРА песочницы (`[ui:ws] audio_stop`),
//     читаемого срезом по офсету;
//   * что на самом деле делает движок — из ВТОРОГО ОКНА, подключённого к серверу НАПРЯМУЮ, мимо
//     прокси: его сокет разрывом не затронут.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// МУТАЦИЯ — ЧАСТЬ ПРИЁМКИ (FSC-D7), И ОНА ВСТРОЕНА СЮДА
//
// Проверка, которая не может покраснеть, — не сторож; проверка, которая не может позеленеть, —
// тоже не сторож (её просто ослабят при починке). Ключ `--mutate=` ломает по одному кусочку и
// показывает, какая проверка это заметила. Мутации перечислены у аргумента MUTATIONS ниже.
// Прогон с мутацией НИКОГДА не считается прогоном замка: он печатает баннер и выходит с кодом 2.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// Фикстуры свои, по 600 с: любое ожидание замка кончается задолго до конца файла, поэтому
// «движок замолчал» не может оказаться «расписание доиграло» (ровно так замок F-0041 однажды был
// ЛОЖНО-ЗЕЛЁНЫМ на 60-секундной фикстуре). Все ожидания — ПО УСЛОВИЮ; потраченное время
// печатается против потолка.
//
// Нужен ЖИВОЙ движок (звуковое устройство): без него случай не состоится, и молчание движка здесь
// не выдаётся за зелёное — это отдельная красная строка.
//
// Запуск: node src/scenario-f0043-broken-link-selection.ts [--headed] [--only=list|dialog]
// (нужна свежая прод-сборка UI в MindWaveCore/server/public — сценарий её НЕ пересобирает)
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
const SERVER_PORT = Number(argOf("server-port", String(uitestPort(3385))))
const PROXY_PORT = Number(argOf("proxy-port", "3386"))

/**
 * МУТАЦИИ (FSC-D7). Через запятую. Каждая ломает РОВНО ОДНО и названа тем, что ломает:
 *   alive      — не рвать связь вовсе (сурогат «канал жив»). Ожидание (ET3.4): проверки разрыва и
 *                честности окна краснеют, ГЛАВНОЕ 2 вакуумно (переподключения нет) — краснеет.
 *   notice     — подставить уведомление про старый файл после Стопа и погасить после подтверждения
 *                (сурогат части «пользователю видно»). Ожидание: ГЛАВНОЕ 5/9 зеленеют.
 *   no-sentinel— не класть заглушку перед жестом. Ожидание: КОНТРОЛЬ КАНАЛА краснеет.
 *   no-detector— не слать настоящий стоп в конце. Ожидание: КОНТРОЛЬ ДЕТЕКТОРА краснеет.
 *   same-file  — выбрать ТОТ ЖЕ файл A вместо B. Ожидание: КОНТРОЛЬ надписи краснеет.
 */
const MUTATIONS = new Set(
  argOf("mutate", "").split(",").map((aName) => aName.trim()).filter((aName) => aName !== ""),
)
const mutating = MUTATIONS.size > 0
const mutated = (aName: string): boolean => MUTATIONS.has(aName)

/** Какие случаи гонять: "" — оба, "list" — только список, "dialog" — только диалог. */
const ONLY = argOf("only", "")

/** Длительность всех расписаний. Заведомо больше любого ожидания замка — см. шапку. */
const SCHEDULE_SEC = 600
/** Потолок наблюдения после жеста. Держится ЗАВЕДОМО ниже SCHEDULE_SEC. */
const OBSERVE_MS = Number(argOf("observe", "60000"))
/** Сколько ещё смотреть после того, как всё положительное наступило (гаснет ли предупреждение). */
const SETTLE_MS = 4000
const POLL_MS = 150
/** Пауза перед жестом: так делает человек, а не скрипт. Печатается. */
const HUMAN_PAUSE_MS = Number(argOf("gesture-delay", "1500"))

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

// ── фикстуры ──────────────────────────────────────────────────────────────────────────────────
//
// Имена голосов НАРОЧНО не пересекаются с именами файлов: часть проверок ищет в видимом тексте
// страницы имя ФАЙЛА, и совпадение подстрок дало бы ложную зелень.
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
  <schedule_description>FSC3.1: фикстура замка F-0043 (${SCHEDULE_SEC} с — длиннее любого ожидания замка).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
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

/**
 * ТЕЛО РЕДАКТОРА: заголовки дорожек вкладки «Треки». В них стоят имена голосов ОТКРЫТОГО
 * расписания, поэтому набор заголовков — это и есть «какой файл показан», видимое глазом.
 * Ничто здесь не читает selectedPath.
 */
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

/**
 * ВИДИМЫЙ ТЕКСТ СТРАНИЦЫ, строками. Отсюда узнаём, ВИДИТ ли пользователь предупреждение, — не
 * привязываясь к тому, каким виджетом починка его нарисует (баннер, уведомление, строка статуса).
 * `innerText` отдаёт текст КАК ОТРИСОВАНО, то есть скрытое (display:none) в него не попадает.
 *
 * ЧТО ИСКЛЮЧЕНО И ПОЧЕМУ. Выпадающие меню (`.q-menu`, `.q-tooltip`) и ПАНЕЛЬ ОБОЗРЕВАТЕЛЯ ФАЙЛОВ
 * (`.file-open-panel`) содержат ИМЕНА ОБОИХ файлов просто потому, что это списки файлов. Не
 * исключить их — и проверка «появилась новая строка со старым файлом» зазеленела бы от самого
 * списка, а не от уведомления. Это ровно тот класс ложной зелени, из-за которого замок F-0042
 * однажды приняли.
 */
const visibleLines = async (aPage: Page): Promise<string[]> =>
  (await aPage.evaluate(`(() => {
    const overlay = new Set()
    // ET3.3: полоса вкладок тоже исключена — в ней стоят имена ОБОИХ файлов (вкладки A и B), как и в
    // списках; не исключить её — проверка «появилась новая строка со старым файлом» могла бы
    // зазеленеть от самой вкладки. Прежняя кнопка «Текущий файл» несла только имя выбранного B.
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

interface Waited<T> {
  readonly value: T
  readonly ok: boolean
  /** Сколько ждали. Печатается всегда — иначе «дождались» не отличить от «доиграло». */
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

/** МАРШРУТ 1 — НАСТОЯЩИЙ жест (ET3.3): раскрыть «+» в полосе вкладок и щёлкнуть недавний файл. */
const pickFromDropdown = pickRecentFile

/**
 * Перевести обозреватель файлов в нужный каталог НАСТОЯЩИМ действием его стора — тем же
 * `openDir`, который зовёт двойной щелчок по папке. Это подготовка, а не жест: сам выбор файла
 * ниже делается настоящим двойным щелчком по строке.
 */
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

    // ЖДЁМ УСЛОВИЯ, А НЕ ОДНОГО ВЫЗОВА. Панель на монтировании зовёт свой init(), а тот — свой
    // openDir (FB5.3 восстанавливает последний каталог). Наш вызов и её вызов делят один счётчик
    // openToken: чей начался раньше, того и вытеснят — openDir честно вернёт false с error=null.
    // Это гонка ОБВЯЗКИ, не продукта, поэтому лечится повтором до нужного каталога, а не правкой
    // продукта. Так и попались: один прогон прошёл, следующий упал на ровном месте.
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

/**
 * МАРШРУТ 2 — НАСТОЯЩИЙ жест владельца: Меню → Файл → Открыть…, затем двойной щелчок по строке
 * файла в обозревателе. Ведёт в handleExternalFileOpen → fileSelection.selectExternalPath.
 */
async function openViaDialog(aPage: Page, aPath: string, aFilesDir: string): Promise<void> {
  await aPage.locator(".audio-page__menu-file").first().click({ timeout: 15_000 })
  // Контейнер «Файл» — по иконке: подписи зависят от языка, иконки нет.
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

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0043-broken-link-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const fixtureA = join(sandbox.filesDir, "fsc-alfa.gnaural")
const fixtureB = join(sandbox.filesDir, "fsc-beta.gnaural")
await writeFile(fixtureA, scheduleXml("FSC alfa", ["FSC GOLOS ODIN-AAA", "FSC GOLOS DVA-AAA"]), "utf8")
await writeFile(fixtureB, scheduleXml("FSC beta", ["FSC GOLOS RAZ-BBB", "FSC GOLOS DVA-BBB", "FSC GOLOS TRI-BBB"]), "utf8")

const nameA = basename(fixtureA)
const nameB = basename(fixtureB)

const browser: Browser = await chromium.launch({ headless: !headed })
const stand: WsBreakStand = await startWsBreakStand(PROXY_PORT, SERVER_PORT)
const pageErrors: string[] = []
const caseFailures = new Map<string, number>()

/**
 * Один случай целиком: свой контекст браузера, свои предусловия, свой разрыв, свой жест, своя
 * петля наблюдения и свой вердикт. Контекст на случай СВОЙ нарочно: после первого случая канал
 * первого окна мёртв навсегда (переподключения на полуоткрытом сокете не бывает — измерено), и
 * переиспользование окна превратило бы второй случай в наблюдение за трупом.
 */
async function runCase(aCase: string, aRoute: "list" | "dialog", aWitness: Page): Promise<void> {
  const before = failures
  say("")
  say(`════ СЛУЧАЙ «${aCase}» ════`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Диалог открытия — ПЛАВАЮЩИЙ: тогда после выбора он закрывается сам (FileOpenDialog.vue:53), и
  // его список файлов не остаётся на экране. На путь выбора это не влияет — меняется только место
  // окна. Тот же приём в scenario-pcm-voice-file-ref.
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}fs-browser-win-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}fs-browser-float`, JSON.stringify({ x: 900, y: 60, w: 720, h: 820 }))
  }, viewKeyPrefix())
  const page = await context.newPage()
  page.on("pageerror", (aError) => pageErrors.push(`[${aCase}] ${String(aError)}`))

  try {
    await page.goto(`${stand.baseUrl}/#/audio`, { waitUntil: "load" })

    // --- подготовка: оба файла обмеряны и РАЗЛИЧИМЫ (проверяется ДО первого переключения) ------
    // preloadFixture зовёт store.selectExternalPath НАПРЯМУЮ, мимо правила: это подготовка в
    // простое, а не жест. Жест — ниже, и он идёт через продуктовую точку выбора.
    await preloadFixture(page, fixtureB)
    await tracksPanel(page).locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
    const titlesB = (await waitUntil(() => laneTitles(page), (aT) => aT.length > 0, 90_000)).value
    await preloadFixture(page, fixtureA)
    const titlesA = (await waitUntil(() => laneTitles(page), (aT) => aT.length > 0 && !same(aT, titlesB), 90_000)).value
    info(`дорожки A: ${show(titlesA)}`)
    info(`дорожки B: ${show(titlesB)}`)
    check(
      `${aCase}: предусловие — A и B различимы НА ЭКРАНЕ (разные заголовки дорожек)`,
      titlesA.length > 0 && titlesB.length > 0 && !same(titlesA, titlesB),
      `A → ${show(titlesA)} / B → ${show(titlesB)}`,
    )

    // --- играет A ------------------------------------------------------------------------------
    await transportButton(page, "play_arrow").click({ timeout: 30_000 })
    const playing = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing", 90_000)
    check(
      `${aCase}: предусловие — движок играет файл A`,
      playing.ok,
      playing.ok
        ? `за ${playing.ms} мс`
        : `транспорт=${playing.value.remoteTransportState} (нет звукового устройства? смотри ${sandbox.serverLogPath})`,
    )
    if (!playing.ok) throw new Error(`${aCase}: движок не запустился — о F-0043 этот случай не говорит ничего`)

    const live1 = await waitUntil(
      () => storeView(aWitness),
      (aV) => aV.remoteTransportState === "playing" && aV.activeFilePath === fixtureA,
      60_000,
    )
    const live2 = await waitUntil(() => storeView(aWitness), (aV) => aV.positionSec > live1.value.positionSec + 1.0, 30_000)
    check(
      `${aCase}: предусловие — свидетель подтверждает, что движок ДЕЙСТВИТЕЛЬНО играет A (позиция растёт)`,
      live1.ok && live2.ok,
      `позиция ${live1.value.positionSec} → ${live2.value.positionSec} с (за ${live2.ms} мс)`,
    )

    const bodyBefore = await laneTitles(page)
    check(`${aCase}: предусловие (СБРОС) — тело редактора показывает A, а не B`, same(bodyBefore, titlesA), show(bodyBefore))

    // ════ ФАЗА А: ВЫБОР ФАЙЛА НА МЁРТВОЙ СВЯЗИ — показ переключается, звук НЕ ТРОНУТ (ET-D3) ════════
    //
    // --- РАЗРЫВ: полуоткрытый сокет ------------------------------------------------------------
    // Офсет лога берётся ДО разрыва: иначе проверка «сервер ничего не получил» считала бы по срезу,
    // который сама только что открыла, и была бы истинной сама собой.
    const logAtBreak = logSize(sandbox.serverLogPath)
    const upgradesAtBreak = stand.wsUpgradeCount()
    const killed = mutated("alive") ? 0 : stand.blackholeLiveWebSockets()
    if (mutated("alive")) info(`${aCase}: МУТАЦИЯ alive — связь НЕ рвётся`)
    check(
      `${aCase}: разрыв состоялся — живой вебсокет умерщвлён (сокеты НЕ закрыты, HTTP жив)`,
      killed >= 1 && stand.liveWebSocketPairs() === 0,
      `умерщвлено пар: ${killed}; живых вебсокет-пар осталось: ${stand.liveWebSocketPairs()}`,
    )

    // СБРОС ОЖИДАЕМОГО ДЛЯ ПРОВЕРКИ «ВИДНО». Кладём в поле сообщения заглушку и убеждаемся, что
    // она ДОШЛА ДО ЭКРАНА. Это КОНТРОЛЬ КАНАЛА: он доказывает, что сканер видимого текста вообще
    // способен увидеть сообщение, и что «после жеста ничего не появилось» — утверждение о
    // продукте, а не о слепом сканере.
    const SENTINEL = "FSC3.1 ZAGLUSHKA PERED ZHESTOM"
    const seedSentinel = async (): Promise<void> => {
      if (mutated("no-sentinel")) return
      await page.evaluate(`(() => {
        const root = document.querySelector('#q-app')
        const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
        const store = pinia ? pinia._s.get('audio') : undefined
        if (store) store.setClientError(${JSON.stringify(SENTINEL)})
      })()`)
    }
    if (mutated("no-sentinel")) info(`${aCase}: МУТАЦИЯ no-sentinel — заглушка НЕ кладётся`)
    await seedSentinel()
    const seeded = await waitUntil(
      async () => {
        const lines = await visibleLines(page)
        // Сообщение сервера, принятое до разрыва и разобранное после, стирает заглушку: на медленной машине так и было.
        if (!lines.some((aLine) => aLine.includes(SENTINEL))) await seedSentinel()
        return lines
      },
      (aLines) => aLines.some((aLine) => aLine.includes(SENTINEL)),
      mutated("no-sentinel") ? 3000 : 10_000,
      100,
    )
    check(
      `${aCase}: КОНТРОЛЬ КАНАЛА — сообщение из стора ДОХОДИТ ДО ЭКРАНА (заглушка видна)`,
      seeded.ok,
      seeded.ok ? `за ${seeded.ms} мс` : "заглушки нет в видимом тексте — сканер слеп, выводы о «видно» недействительны",
    )

    await sleep(HUMAN_PAUSE_MS)
    info(`${aCase}: пауза перед жестом ${HUMAN_PAUSE_MS} мс — так делает человек, а не скрипт`)

    // --- ЧЕСТНОСТЬ ОКНА В МОМЕНТ ЖЕСТА --------------------------------------------------------
    const stopsBeforeGesture = countLines(logTail(sandbox.serverLogPath, logAtBreak), "[ui:ws] audio_stop")
    const logAtGesture = logSize(sandbox.serverLogPath)
    const upgradesAtGesture = stand.wsUpgradeCount()
    check(
      `${aCase}: ЧЕСТНОСТЬ ОКНА — в момент жеста связь ДЕЙСТВИТЕЛЬНО мертва (живых вебсокет-пар 0, новых апгрейдов нет)`,
      stand.liveWebSocketPairs() === 0 && upgradesAtGesture === upgradesAtBreak,
      `живых пар ${stand.liveWebSocketPairs()}, апгрейдов /ws/ui с момента разрыва ${upgradesAtGesture - upgradesAtBreak}`,
    )
    check(
      `${aCase}: ЧЕСТНОСТЬ ОКНА — сервер не получил ни одного audio_stop до жеста`,
      stopsBeforeGesture === 0,
      `строк «[ui:ws] audio_stop»: ${stopsBeforeGesture}`,
    )

    const beforeSet = new Set(await visibleLines(page))

    // --- НАСТОЯЩИЙ ЖЕСТ ВЫБОРА ----------------------------------------------------------------
    const target = mutated("same-file") ? fixtureA : fixtureB
    if (mutated("same-file")) info(`${aCase}: МУТАЦИЯ same-file — выбираем ТОТ ЖЕ файл A`)
    const gestureAt = Date.now()
    if (aRoute === "list") {
      await pickFromDropdown(page, target)
    } else {
      await openViaDialog(page, target, sandbox.filesDir)
    }
    info(`${aCase}: жест сделан маршрутом «${aRoute === "list" ? "меню «+» полосы вкладок (бывший список «Текущий файл»)" : "диалог открытия"}»`)

    // --- НАБЛЮДЕНИЕ А: показ на B; ждём ПЕРЕПОДКЛЮЧЕНИЯ и ещё SETTLE_MS — окно, в котором до ET3.4
    // долг остановки, объявленный выбором, доезжал до сервера. Без переподключения проверка «стопа нет»
    // была бы вакуумной: по мёртвому каналу не доезжает ничего.
    let bodyBAt: number | null = null
    let reconnectAt: number | null = null
    let selectionNoticeAt: number | null = null
    let selectionNoticeText: string | null = null
    let lastBody: string[] = []
    for (;;) {
      const elapsed = Date.now() - gestureAt
      lastBody = await laneTitles(page)
      if (bodyBAt === null && same(lastBody, titlesB)) bodyBAt = elapsed
      if (reconnectAt === null && stand.wsUpgradeCount() > upgradesAtGesture) reconnectAt = elapsed
      const newALines = (await visibleLines(page)).filter((aLine) => !beforeSet.has(aLine) && aLine.includes(nameA))
      if (selectionNoticeAt === null && newALines.length > 0) {
        selectionNoticeAt = elapsed
        selectionNoticeText = newALines[0] ?? null
      }
      if (bodyBAt !== null && reconnectAt !== null && elapsed - reconnectAt >= SETTLE_MS) break
      if (elapsed >= OBSERVE_MS) break
      await sleep(POLL_MS)
    }
    const stopsAfterSelection = countLines(logTail(sandbox.serverLogPath, logAtGesture), "[ui:ws] audio_stop")
    const witnessA1 = await storeView(aWitness)
    await sleep(1500)
    const witnessA2 = await storeView(aWitness)
    const labelAfter = await dropdownLabel(page)
    const at = (aMs: number | null): string => (aMs === null ? "НЕ НАСТУПИЛО" : `${aMs} мс`)

    say("")
    say(`── ${aCase}: фаза А — что наблюдалось после выбора (отметки от щелчка) ──`)
    info(`тело редактора показало B: ${at(bodyBAt)}; сейчас на экране ${show(lastBody)}`)
    info(`переподключение (новый апгрейд /ws/ui через стенд): ${at(reconnectAt)}`)
    info(`строк «audio_stop» на сервере с жеста выбора: ${stopsAfterSelection}`)
    info(`свидетель: ${witnessA2.remoteTransportState}, файл ${witnessA2.activeFilePath === null ? "(нет)" : basename(witnessA2.activeFilePath)}, позиция ${witnessA1.positionSec} → ${witnessA2.positionSec} с`)
    info(`бывшая надпись «Текущий файл» (выбор, selectedPath) → «${labelAfter}» (КОНТРОЛЬ); полоса: ${await describeEditorStrip(page)}`)
    say("")

    check(
      `${aCase}: КОНТРОЛЬ — надпись сменилась на B (замок на надписи зазеленел бы на самом дефекте)`,
      labelAfter.includes(nameB),
      `надпись «${labelAfter}»`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 1 (FSC-D9 п.1) — ТЕЛО редактора показывает выбранный файл B, хотя связи нет`,
      bodyBAt !== null,
      bodyBAt === null
        ? `тело осталось на ${same(lastBody, titlesA) ? "A" : "неизвестном наборе"}: ${show(lastBody)} (ждали до ${OBSERVE_MS} мс)`
        : `за ${bodyBAt} мс`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 2 (ET-D3) — выбор звук НЕ ТРОНУЛ: связь восстановилась, а серверу не ушло ни одного audio_stop`,
      reconnectAt !== null && stopsAfterSelection === 0,
      reconnectAt === null
        ? `переподключения не было за ${OBSERVE_MS} мс — проверка «стопа нет» вакуумна`
        : `переподключение на ${reconnectAt} мс + ${SETTLE_MS} мс наблюдения; строк «audio_stop»: ${stopsAfterSelection}`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 3 (ET-D3) — движок играет A ДАЛЬШЕ (свидетель напрямую: playing, позиция растёт)`,
      witnessA2.remoteTransportState === "playing" && witnessA2.activeFilePath === fixtureA && witnessA2.positionSec > witnessA1.positionSec,
      `${witnessA2.remoteTransportState}, ${witnessA2.activeFilePath === null ? "(нет)" : basename(witnessA2.activeFilePath)}, позиция ${witnessA1.positionSec} → ${witnessA2.positionSec} с`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 4 — плашки «на сервере ещё играет» после выбора НЕТ (играющий файл другой вкладки — не расхождение)`,
      selectionNoticeAt === null,
      selectionNoticeAt === null ? "новых видимых строк со старым файлом нет" : `«${selectionNoticeText}» на ${selectionNoticeAt} мс`,
    )

    // ════ ФАЗА Б: ЯВНЫЙ СТОП НА МЁРТВОЙ СВЯЗИ — доезжает после переподключения (F-0043, ET-D25) ═════
    //
    // Гарантия доставки (владелец п. 23, «Оставить доставку») переехала с выбора файла на явный Стоп.
    // Стоп — клавиша X во вкладке B: «Стоп из любой вкладки» (ET-D3), играющая — A.
    const logAtBreak2 = logSize(sandbox.serverLogPath)
    const killed2 = mutated("alive") ? 0 : stand.blackholeLiveWebSockets()
    check(
      `${aCase}: фаза Б — второй разрыв состоялся (переподключившийся вебсокет умерщвлён)`,
      killed2 >= 1 && stand.liveWebSocketPairs() === 0,
      `умерщвлено пар: ${killed2}; живых вебсокет-пар: ${stand.liveWebSocketPairs()}`,
    )
    await sleep(HUMAN_PAUSE_MS)
    const upgradesAtStop = stand.wsUpgradeCount()
    const stopsBeforeStop = countLines(logTail(sandbox.serverLogPath, logAtBreak2), "[ui:ws] audio_stop")
    check(
      `${aCase}: фаза Б, ЧЕСТНОСТЬ ОКНА — в момент Стопа связь мертва, и стопа сервер ещё не получал`,
      stand.liveWebSocketPairs() === 0 && stopsBeforeStop === 0,
      `живых пар ${stand.liveWebSocketPairs()}; строк «audio_stop» с разрыва: ${stopsBeforeStop}`,
    )
    const beforeStopSet = new Set(await visibleLines(page))
    const logAtStop = logSize(sandbox.serverLogPath)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
    const stopAt = Date.now()
    await page.keyboard.press("x")

    const FAKE_NOTICE = `MUTACIA: na servere eshchyo igraet ${nameA}`
    let noticeAt: number | null = null
    let noticeText: string | null = null
    let noticeGoneAt: number | null = null
    let stopLandedAt: number | null = null
    let engineIdleAt: number | null = null
    let reconnect2At: number | null = null
    let allPositiveAt: number | null = null
    let stopCount = 0

    for (;;) {
      const elapsed = Date.now() - stopAt

      // МУТАЦИЯ notice: сурогат части «пользователю видно». Кладётся КАЖДЫЙ опрос, пока стоп не
      // подтверждён: приходящие статусы playing зовут clearLocalError и иначе стёрли бы её.
      if (mutated("notice")) {
        await page.evaluate(`(() => {
          const root = document.querySelector('#q-app')
          const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
          const store = pinia ? pinia._s.get('audio') : undefined
          const want = ${stopLandedAt === null ? JSON.stringify(FAKE_NOTICE) : "null"}
          if (store && store.lastError !== want) store.setClientError(want)
        })()`)
      }

      lastBody = await laneTitles(page)
      const newALines = (await visibleLines(page)).filter((aLine) => !beforeStopSet.has(aLine) && aLine.includes(nameA))
      stopCount = countLines(logTail(sandbox.serverLogPath, logAtStop), "[ui:ws] audio_stop")
      const witnessView = await storeView(aWitness)

      if (noticeAt === null && newALines.length > 0) {
        noticeAt = elapsed
        noticeText = newALines[0] ?? null
      }
      if (noticeAt !== null && noticeGoneAt === null && newALines.length === 0) noticeGoneAt = elapsed
      if (stopLandedAt === null && stopCount > 0) stopLandedAt = elapsed
      if (engineIdleAt === null && witnessView.remoteTransportState === "idle") engineIdleAt = elapsed
      if (reconnect2At === null && stand.wsUpgradeCount() > upgradesAtStop) reconnect2At = elapsed

      const positives = stopLandedAt !== null && engineIdleAt !== null
      if (positives && allPositiveAt === null) allPositiveAt = elapsed
      const settled = allPositiveAt !== null && elapsed - allPositiveAt >= SETTLE_MS
      if (settled && (noticeAt === null || noticeGoneAt !== null)) break
      if (elapsed >= OBSERVE_MS) break
      await sleep(POLL_MS)
    }

    const observedMs = Date.now() - stopAt
    const afterStore = await storeView(page)

    say("")
    say(`── ${aCase}: фаза Б — что наблюдалось после Стопа (отметки от нажатия X) ──`)
    info(`наблюдали ${observedMs} мс из потолка ${OBSERVE_MS} мс`)
    info(`уведомление про старый файл «${nameA}» появилось: ${at(noticeAt)}${noticeText === null ? "" : ` — «${noticeText}»`}`)
    info(`уведомление погасло: ${at(noticeGoneAt)}`)
    info(`сервер получил audio_stop: ${at(stopLandedAt)} (всего строк ${stopCount})`)
    info(`движок фактически остановлен (свидетель видит idle): ${at(engineIdleAt)}`)
    info(`переподключение после Стопа: ${at(reconnect2At)}`)
    info(`браузер протолкнул в чёрную дыру ${stand.bytesSwallowed()} байт (нарастающим итогом за прогон)`)
    info(`стор: display=${afterStore.displayFilePath}, selected=${afterStore.selectedPath}, transport=${afterStore.remoteTransportState}, lastError=${afterStore.lastError}; ${await describeEditorStrip(page)}`)
    say("")

    check(
      `${aCase}: ГЛАВНОЕ 5 (FSC-D9 п.4) — пока Стоп не исполнен, пользователю ВИДНО, что на сервере ещё играет старый файл`,
      noticeAt !== null,
      noticeAt === null
        ? `за ${observedMs} мс на экране не появилось ни одной новой видимой строки со словом «${nameA}»`
        : `«${noticeText}» на ${noticeAt} мс`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 6 (FSC-D9 п.3) — Стоп ДОЕХАЛ, сервер получил audio_stop (по логу сервера, а не по полю клиента)`,
      stopLandedAt !== null,
      stopLandedAt === null
        ? `за ${observedMs} мс сервер не получил ни одного audio_stop; переподключение ${reconnect2At === null ? "не произошло" : `было на ${reconnect2At} мс`}`
        : `на ${stopLandedAt} мс, строк ${stopCount}`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 7 — движок ДЕЙСТВИТЕЛЬНО замолчал (свидетель напрямую, не поле клиента)`,
      engineIdleAt !== null,
      engineIdleAt === null
        ? `за ${observedMs} мс свидетель так и не увидел idle (расписание длится ${SCHEDULE_SEC} с, доиграть оно не могло)`
        : `на ${engineIdleAt} мс`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 8 — показ устоял ДО КОНЦА: после восстановления связи и снимков тело всё ещё показывает B`,
      same(lastBody, titlesB),
      show(lastBody),
    )
    check(
      `${aCase}: ГЛАВНОЕ 9 — предупреждение погасло, когда остановка подтвердилась (оно про окно, а не навсегда)`,
      noticeAt !== null && noticeGoneAt !== null,
      noticeAt === null
        ? "гасить нечего: предупреждение так и не появилось (см. ГЛАВНОЕ 5)"
        : `появилось ${at(noticeAt)}, погасло ${at(noticeGoneAt)}, стоп подтверждён ${at(stopLandedAt)}`,
    )

    // --- КОНТРОЛЬ ДЕТЕКТОРА и хвост случая -----------------------------------------------------
    // Три проверки выше выносят вердикт по ОТСУТСТВИЮ строк «[ui:ws] audio_stop». Отсутствие
    // доказывает что-то только тогда, когда доказано, что присутствие мы бы УВИДЕЛИ. Поэтому со
    // свидетеля (его канал жив, разрывом не затронут) настоящим wsService со страницы шлётся
    // настоящий audio_stop, и проверяется, что он появился в логе. Заодно это и есть остановка
    // движка за собой перед следующим случаем. Отправка идёт МИМО кнопки транспорта нарочно: в
    // ЗЕЛЁНОМ прогоне движок уже остановлен, кнопки «Стоп» нет, и контроль перестал бы работать
    // именно тогда, когда он нужнее всего.
    const logBeforeProbe = logSize(sandbox.serverLogPath)
    const probeSent = mutated("no-detector")
      ? false
      : await aWitness.evaluate(`(() => {
          const root = document.querySelector('#q-app')
          const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
          if (!provides) return false
          const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
          return key ? provides[key].send({ type: 'audio_stop' }) === true : false
        })()`)
    if (mutated("no-detector")) info(`${aCase}: МУТАЦИЯ no-detector — настоящий стоп НЕ шлётся`)
    const probeSeen = await waitUntil(
      async () => countLines(logTail(sandbox.serverLogPath, logBeforeProbe), "[ui:ws] audio_stop"),
      (aCount) => aCount > 0,
      mutated("no-detector") ? 3000 : 10_000,
      100,
    )
    check(
      `${aCase}: КОНТРОЛЬ ДЕТЕКТОРА — настоящий audio_stop ВИДЕН в логе сервера (значит «сервер ничего не получил» — про продукт, а не про слепой детектор)`,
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
    say(`!!! МУТАЦИЯ: ${[...MUTATIONS].join(", ")} — ЭТО НЕ ПРОГОН ЗАМКА, а проверка того, что охранники ронябельны (FSC-D7).`)
    say("!!! Код выхода такого прогона ВСЕГДА 2: зелёным замком его считать нельзя.")
  }
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}; браузер ходит через стенд разрыва ${stand.baseUrl}`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`файл A (играет): ${fixtureA}`)
  info(`файл B (выбираем): ${fixtureB}`)
  info(`расписания по ${SCHEDULE_SEC} с; потолок наблюдения ${OBSERVE_MS / 1000} с`)

  // СВИДЕТЕЛЬ: второе окно, подключённое к серверу НАПРЯМУЮ, мимо стенда разрыва. Через него и
  // только через него узнаём, что делает движок на самом деле. Один на все случаи.
  const witnessContext = await browser.newContext()
  const witness = await witnessContext.newPage()
  await witness.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const witnessUp = await waitUntil(() => storeView(witness), (aV) => aV.remoteTransportState !== NO_STORE, 60_000)
  check("свидетель (второе окно, напрямую к серверу) поднялся", witnessUp.ok, `за ${witnessUp.ms} мс, transport=${witnessUp.value.remoteTransportState}`)

  if (ONLY === "" || ONLY === "list") {
    await runCase("список «Текущий файл»", "list", witness)
    // Перед следующим случаем движок обязан молчать: иначе предзагрузка второго случая упрётся в
    // приколотый displayFilePath живой сессии. Ждём ПО УСЛОВИЮ, а не по времени.
    const quiet = await waitUntil(() => storeView(witness), (aV) => aV.remoteTransportState === "idle", 30_000)
    if (ONLY === "") {
      check("между случаями движок остановлен (иначе следующий случай не состоится)", quiet.ok,
        `transport=${quiet.value.remoteTransportState} (за ${quiet.ms} мс)`)
    }
  }
  if (ONLY === "" || ONLY === "dialog") {
    await runCase("диалог открытия", "dialog", witness)
    await waitUntil(() => storeView(witness), (aV) => aV.remoteTransportState === "idle", 30_000)
  }

  await witnessContext.close().catch(() => undefined)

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
  say(`scenario-f0043-broken-link-selection: МУТАЦИЯ [${[...MUTATIONS].join(", ")}] — не прошло проверок: ${failures}. ЭТО НЕ ПРОГОН ЗАМКА.`)
  process.exit(2)
}
say(
  failures === 0
    ? "scenario-f0043-broken-link-selection: ЗЕЛЁНО — при оборванной связи выбор файла показывает его и звук не трогает, Стоп доезжает — ОБОИМИ маршрутами"
    : `scenario-f0043-broken-link-selection: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
