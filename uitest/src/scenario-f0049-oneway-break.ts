// LC3.1 (план liveness-clock) — ЗАМОК T-76 находки F-0049, граница гарантии QA-I47:
// ОКНО ОБЯЗАНО ЗАМЕТИТЬ СМЕРТЬ КАНАЛА ДАЖЕ ТОГДА, КОГДА ВХОДЯЩИЕ ПРОДОЛЖАЮТ ПРИХОДИТЬ.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПРОСТЫМИ СЛОВАМИ, ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ
//
// Играет файл A. Связь с сервером умирает ТОЛЬКО В ОДНУ СТОРОНУ: то, что окно посылает, не доезжает
// никуда, а то, что шлёт сервер, продолжает приходить как ни в чём не бывало. В этот момент
// пользователь выбирает файл B — а выбор обязан остановить старую сессию.
//
// Стоп уходит в пустоту. И окно НИКОГДА об этом не узнаёт: часы живости (`ui/services/ws.ts`,
// с GCY1.4 — `HostKitCore/ui/ws/ws.ts`; FSC3.2a) гасит ЛЮБОЕ входящее сообщение — в коде это сделано до `JSON.parse`, потому что даже
// непонятое сообщение доказывает, что байты ходят. При играющем движке входящее приходит примерно
// раз в секунду (замер LC1.1: медиана 1088 мс, p90 1093 мс, МАКСИМУМ 1098 мс) при сроке
// распознавания 4912 мс. Значит часы гаснут раньше срока ВСЕГДА, переподключения не будет никогда,
// долг остановки не доедет, и гарантия остановки QA-I47 в этом состоянии не работает вовсе.
//
// Воспроизведено живьём на шаге LC1.3 (`probe-lc13-one-way-break.ts`, отчёт repro-f0049.md §12.1):
// за 22 021 мс — в 4,5 раза дольше срока — апгрейдов /ws/ui НОЛЬ, след dropDeadSocket не появился
// ни разу, движок в конце ВСЁ ЕЩЁ ИГРАЕТ.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// editor-tabs ET3.4 — СЛЕДСТВИЯ 3–4 ПЕРЕЕХАЛИ С ВЫБОРА НА ЯВНЫЙ СТОП (ET-D3, ET-D25; п. 15 владельца
// «Снять, замки переписать», п. 23 «Оставить доставку»). Со вкладками выбор файла звук не трогает,
// поэтому долга остановки после выбора нет и быть не должно. Случай теперь в две фазы:
//   ФАЗА А — односторонний обрыв, выбор B: окно распознало смерть канала (ГЛАВНОЕ 1) и переподключилось
//            (ГЛАВНОЕ 2) — зонд живости выбора (LC3.3); звук НЕ тронут: после переподключения серверу
//            не ушло ни одного audio_stop, движок играет A (ГЛАВНОЕ 3);
//   ФАЗА Б — снова односторонний обрыв, Стоп (X во вкладке B): окно распознало смерть канала и
//            переподключилось (ГЛАВНОЕ 4), Стоп доехал (ГЛАВНОЕ 5), движок замолчал (ГЛАВНОЕ 6).
// Нумерация ниже — прежней редакции (LC3.1): её «3. долг остановки» — это теперь ГЛАВНОЕ 5.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ЗАМОК ПРОВЕРЯЕТ СЛЕДСТВИЕ, А НЕ МЕХАНИЗМ — И ЭТО ГЛАВНОЕ ЕГО СВОЙСТВО
//
// Форму починки владелец выбрал (LC-D13: новая серверная ручка `ui_echo { requestId }` →
// `ui_echo_ack { requestId }` тому же сокету). В ЭТОМ ФАЙЛЕ НЕТ НИ СЛОВА ПРО `ui_echo` — НАРОЧНО.
// Замок, привязанный к имени сообщения, зазеленел бы от любой реализации, которая шлёт эхо, даже
// если она не чинит дыру. Поэтому вердикт выносится по четырём НАБЛЮДАЕМЫМ следствиям:
//
//   1. окно распознало смерть канала;
//   2. окно переподключилось;
//   3. долг остановки доехал до сервера;
//   4. движок ДЕЙСТВИТЕЛЬНО замолчал.
//
// СРАБОТКУ ЧАСОВ НАБЛЮДАЮ ТОЛЬКО ПО СЛЕДСТВИЮ (решение LC-D11: продуктовый код инструментовать
// нельзя — инструментованный код и есть другой код). Следствий два, оба проверены в LC1.3:
//   (1) стенд считает апгрейды /ws/ui — распознав смерть, клиент закрывает сокет САМ и поднимает
//       новый, дальше работает штатная лестница 1-2-4-8-10 с;
//   (2) `console.info` из `dropDeadSocket` — этот след заведён в продукте НАРОЧНО (ws.ts:192) и
//       ловится через page.on("console").
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// «КЛИЕНТУ ПОКАЗАЛИ» И «НА СЕРВЕРЕ НА САМОМ ДЕЛЕ» РАЗВЕДЕНЫ (урок QA-I48)
//
//   * что видит пользователь — ТОЛЬКО из DOM: заголовки дорожек вкладки «Треки» (это и есть ТЕЛО
//     редактора). Надпись на кнопке «Текущий файл» читает `selectedPath` напрямую и зеленеет ДАЖЕ
//     НА ДЕФЕКТЕ (свойство дефекта из QA-I47) — поэтому она здесь только КОНТРОЛЬ;
//   * что на самом деле делает движок — из ВТОРОГО окна (свидетель), подключённого к серверу
//     НАПРЯМУЮ, мимо стенда: его сокет разрывом не затронут;
//   * что доехало до сервера — из лога песочницы, но ТОЛЬКО В ПОЛОЖИТЕЛЬНУЮ СТОРОНУ.
//
// ПОЧЕМУ ОТРИЦАТЕЛЬНЫЙ ВЫВОД НЕ СТРОИТСЯ НА ЛОГЕ (repro-f0049.md §12.3, ловушка, которая уже съела
// два прогона): `sandbox.ts` пускает сервер через `bun.exe` с pipe-stdout, а Bun буферизует свой
// stdout, когда он не терминал. В LC1.3 стоп ДОЕХАЛ (движок встал), а срез лога дал те же 0 строк.
// Поэтому «сервер ничего не получил» здесь доказывают ДРУГИЕ два свидетеля: счётчик проглоченных
// байт стенда и состояние движка глазами свидетеля. Лог печатается целиком в конце прогона — как
// третье, независимое доказательство для читателя отчёта.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ДВА МАРШРУТА ВЫБОРА (QA-I47: «правило одно на все пути выбора»)
//
//   СЛУЧАЙ 1 «список» — кнопка «Текущий файл» → `fileSelection.selectPath`;
//   СЛУЧАЙ 2 «диалог» — Меню → Файл → Открыть… → двойной щелчок по файлу → `selectExternalPath`.
//
// У каждого случая СВОЙ контекст браузера: после случая канал окна мёртв навсегда (переподключения
// на полуоткрытом сокете не бывает — измерено в FSC1.1), и переиспользование окна превратило бы
// второй случай в наблюдение за трупом.
//
// В случае 2 ПЕРЕХОД В КАТАЛОГ делается настоящим действием продуктового стора обозревателя
// (`store.openDir`) — тем же, которое зовёт двойной щелчок по папке: обозреватель открывается на
// корнях машины, и десяток кликов по дереву к находке отношения не имеет. А САМ ВЫБОР ФАЙЛА —
// настоящий жест: двойной щелчок по строке. Приём взят у T-71 без изменений.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// КОНТРОЛИ, ЗЕЛЁНЫЕ И ДО, И ПОСЛЕ ПОЧИНКИ (без них красный прогон не отличить от сломанного замка)
//
//   * ЧЕСТНОСТЬ РАЗРЫВА — счётчиками стенда, а не наблюдением: умерщвлено пар ≥1, живых (обе
//     стороны) 0, односторонних ровно 1, `bytesSwallowed` после жеста вырос, `bytesForwardedToClient`
//     за тихое окно вырос (обратный поток ЖИВ);
//   * ОБРАТНЫЙ ПОТОК ЖИВ ГЛАЗАМИ КЛИЕНТА — окно получило ≥1 входящее за тихое окно. Это ровно тот
//     поток, который и гасит часы, то есть предпосылка находки;
//   * СНИМОК ЧЕСТНОСТИ БЕРЁТСЯ НА +2000 мс ОТ ЖЕСТА — заведомо РАНЬШЕ срока 4912 мс. Значит в этот
//     момент состояние одинаково до починки и после, и контроль не может «позеленеть от починки»;
//   * ТЕЛО РЕДАКТОРА ПОКАЗЫВАЕТ B — половина гарантии, уже починенная в T-71 (расписание едет по
//     HTTP, а HTTP жив);
//   * НАДПИСЬ сменилась на B;
//   * ДЕТЕКТОР ЖИВ — в конце случая со свидетеля шлётся настоящий `audio_stop`, и он обязан быть
//     ВИДЕН в логе сервера. Заодно уборка за случаем.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ФИКСИРОВАННЫЕ ОЖИДАНИЯ НАЗВАНЫ И ОБОСНОВАНЫ ЧИСЛОМ ФАЗЫ 1 (требование LC3.1)
//
//   QUIET_MS 2500      — тихое окно перед жестом, оно же пауза «как у человека». Наибольший
//                        измеренный промежуток между входящими при играющем движке 1098 мс
//                        (LC1.1). 2500 мс — больше двух максимумов: на живом обратном потоке за
//                        это окно ОБЯЗАНО прийти хотя бы одно сообщение. Часы в этот момент ещё не
//                        заведены (после разрыва окно ничего не слало), поэтому срок 4912 мс эта
//                        пауза не тратит.
//   HONESTY_AT_MS 2000 — снимок честности после жеста, заведомо МЕНЬШЕ срока 4912 мс.
//   OBSERVE_MS 45000   — потолок наблюдения: 9,2× срока 4912 мс и вдвое больше окна рецензента
//                        (20 000 мс у F-0050). Покрывает 4912 мс распознавания + 1000 мс первой
//                        ступени лестницы (в LC1.3 апгрейд пришёл на 6051 мс) + доезд стопа +
//                        сброс буфера Bun. Петля выходит РАНЬШЕ по условию.
//   SETTLE_MS 3000     — отстой после наступления всего положительного.
//
// Фикстуры свои, по 600 с: «движок замолчал» не может оказаться «расписание доиграло» (ровно так
// замок F-0041 однажды был ЛОЖНО-ЗЕЛЁНЫМ на 60-секундной фикстуре).
//
// Нужен ЖИВОЙ движок (звуковое устройство): без него случай не состоится, и молчание движка здесь
// не выдаётся за зелёное — это отдельная красная строка.
//
// Раннер — NODE, не bun (bun виснет на chromium.launch()).
// Запуск: node src/scenario-f0049-oneway-break.ts [--headed] [--only=list|dialog] [--mutate=...]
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
const SERVER_PORT = Number(argOf("server-port", String(uitestPort(3398))))
const PROXY_PORT = Number(argOf("proxy-port", "3399"))

/**
 * МУТАЦИИ (LC-D9: мутация каждого нового охранника обязательна; проверяется на шаге LC3.4).
 * Через запятую. Каждая ломает РОВНО ОДНО и названа тем, что ломает:
 *   alive       — не рвать связь вовсе. Ожидание (ET3.4): ГЛАВНОЕ 5/6 зеленеют (стоп доедет сразу),
 *                 ГЛАВНОЕ 1/2/3/4 краснеют (переподключаться не от чего; «стопа нет» вакуумно), а
 *                 КОНТРОЛЬ ЧЕСТНОСТИ РАЗРЫВА краснеет — рвать было нечего.
 *   both-ways   — рвать ОБОЮДНО вместо одностороннего. Ожидание: ГЛАВНОЕ 1-6 зеленеют уже сегодня
 *                 (это случай F-0043, он починен), а КОНТРОЛЬ ОБРАТНОГО ПОТОКА краснеет —
 *                 входящих не будет. Показывает, что замок стережёт ИМЕННО односторонний разрыв.
 *   no-detector — не слать настоящий стоп со свидетеля. Ожидание: КОНТРОЛЬ ДЕТЕКТОРА краснеет.
 *   same-file   — выбрать ТОТ ЖЕ файл A вместо B. Ожидание: КОНТРОЛЬ НАДПИСИ краснеет.
 * Прогон с мутацией НИКОГДА не считается прогоном замка: печатает баннер и выходит с кодом 2.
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
/** Потолок наблюдения после жеста. Обоснование — в шапке. */
const OBSERVE_MS = Number(argOf("observe", "45000"))
/** Тихое окно перед жестом (оно же человеческая пауза). Обоснование — в шапке. */
const QUIET_MS = Number(argOf("quiet", "2500"))
/** Когда снимается снимок честности после жеста. Обязан быть МЕНЬШЕ срока 4912 мс. */
const HONESTY_AT_MS = 2000
/** Сколько ещё смотрим после того, как всё положительное наступило. */
const SETTLE_MS = 3000
const POLL_MS = 200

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
//
// Имена голосов НАРОЧНО не пересекаются с именами файлов: часть проверок ищет в тексте имя ФАЙЛА,
// и совпадение подстрок дало бы ложную зелень.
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
  <schedule_description>LC3.1: фикстура замка T-76 (${SCHEDULE_SEC} с — длиннее любого ожидания замка).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

/**
 * Прозрачный наследник WebSocket: НИЧЕГО не меняет, только штампует входящие. Приём агента A
 * (repro-f0049.md §2.4), ставится initScript-ом — до того, как приложение подключится. Нужен для
 * КОНТРОЛЯ «обратный поток жив глазами клиента»: стенд считает байты, а это — сообщения.
 */
const TRACE_INIT = `(() => {
  const Base = window.WebSocket
  window.__f0049 = { inbound: [] }
  class TracedWebSocket extends Base {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', (ev) => {
        let type = '(не разобрано)'
        try { const m = JSON.parse(String(ev.data)); if (m && typeof m.type === 'string') type = m.type } catch (e) { void e }
        window.__f0049.inbound.push({ t: Date.now(), type: type })
      })
    }
  }
  window.WebSocket = TracedWebSocket
})()`

interface Traced {
  readonly t: number
  readonly type: string
}

const inbound = async (aPage: Page): Promise<Traced[]> =>
  (await aPage.evaluate(`((window.__f0049 && window.__f0049.inbound) || []).slice()`)) as Traced[]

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

/** HTTP через ТОТ ЖЕ прокси, глазами страницы: жив ли он, пока вебсокет разорван. */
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
 * Перевести обозреватель файлов в нужный каталог НАСТОЯЩИМ действием его стора — тем же `openDir`,
 * который зовёт двойной щелчок по папке. Это подготовка, а не жест. Приём и его оговорки про гонку
 * обвязки взяты у T-71 без изменений.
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

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0049-oneway-${Date.now()}-${process.pid}`)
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

/**
 * Один случай целиком: свой контекст браузера, свои предусловия, свой ОДНОСТОРОННИЙ разрыв, свой
 * жест, своя петля наблюдения и свой вердикт.
 */
async function runCase(aCase: string, aRoute: "list" | "dialog", aWitness: Page): Promise<void> {
  const before = failures
  say("")
  say(`════ СЛУЧАЙ «${aCase}» ════`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Диалог открытия — ПЛАВАЮЩИЙ: тогда после выбора он закрывается сам, и его список файлов не
  // остаётся на экране. На путь выбора это не влияет — меняется только место окна.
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
    if (!playing.ok) throw new Error(`${aCase}: движок не запустился — о F-0049 этот случай не говорит ничего`)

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

    // --- РАЗРЫВ: ОДНОСТОРОННИЙ (клиент → сервер мёртв, сервер → клиент течёт) -------------------
    // Офсет лога берётся ДО разрыва: иначе проверка по логу считала бы по срезу, который сама
    // только что открыла, и была бы истинной сама собой.
    const logAtBreak = logSize(sandbox.serverLogPath)
    const upgradesAtBreak = stand.wsUpgradeCount()
    const swallowedAtBreak = stand.bytesSwallowed()
    const consoleAtBreak = consoleLines.length

    const killed = mutated("alive")
      ? 0
      : mutated("both-ways")
        ? stand.blackholeLiveWebSockets()
        : stand.blackholeLiveWebSocketsClientToServer()
    if (mutated("alive")) info(`${aCase}: МУТАЦИЯ alive — связь НЕ рвётся`)
    if (mutated("both-ways")) info(`${aCase}: МУТАЦИЯ both-ways — разрыв ОБОЮДНЫЙ вместо одностороннего`)
    const expectedOneWay = mutated("alive") || mutated("both-ways") ? -1 : 1
    check(
      `${aCase}: КОНТРОЛЬ ЧЕСТНОСТИ РАЗРЫВА 1 — умерщвлена ровно одна пара, и она ОДНОСТОРОННЯЯ (счётчики стенда, не наблюдение)`,
      killed >= 1 && stand.liveWebSocketPairs() === 0 && stand.oneWayWebSocketPairs() === expectedOneWay,
      `умерщвлено ${killed}; живых (обе стороны) ${stand.liveWebSocketPairs()}; односторонних ${stand.oneWayWebSocketPairs()} (ждали ${expectedOneWay})`,
    )

    // --- ТИХОЕ ОКНО: обратный поток обязан быть ЖИВ (это и есть предпосылка находки) ------------
    const inboundAtQuiet = (await inbound(page)).length
    const forwardedAtQuiet = stand.bytesForwardedToClient()
    await sleep(QUIET_MS)
    const inboundQuiet = (await inbound(page)).slice(inboundAtQuiet)
    const forwardedQuiet = stand.bytesForwardedToClient() - forwardedAtQuiet
    info(`${aCase}: тихое окно ${QUIET_MS} мс (обоснование — наибольший измеренный промежуток между входящими 1098 мс, LC1.1)`)
    check(
      `${aCase}: КОНТРОЛЬ ОБРАТНОГО ПОТОКА — окно ПРОДОЛЖАЕТ получать входящие, хотя канал мёртв в другую сторону`,
      inboundQuiet.length >= 1 && forwardedQuiet > 0,
      `входящих за ${QUIET_MS} мс: ${inboundQuiet.length} — ${byType(inboundQuiet)}; стенд переложил сервер → клиент ${forwardedQuiet} байт`,
    )

    // --- ЧЕСТНОСТЬ ОКНА В МОМЕНТ ЖЕСТА --------------------------------------------------------
    const logAtGesture = logSize(sandbox.serverLogPath)
    const stateAtGesture = await storeView(page)
    const upgradesAtGesture = stand.wsUpgradeCount()
    check(
      `${aCase}: ЧЕСТНОСТЬ ОКНА — за время до жеста песочница НЕ переподключилась сама (новых апгрейдов /ws/ui нет)`,
      upgradesAtGesture === upgradesAtBreak,
      `апгрейдов с момента разрыва ${upgradesAtGesture - upgradesAtBreak}`,
    )
    info(`${aCase}: состояние клиента перед жестом: transport=${stateAtGesture.remoteTransportState}, canStop=${stateAtGesture.canStop}, lastError=${stateAtGesture.lastError}`)

    // --- НАСТОЯЩИЙ ЖЕСТ ------------------------------------------------------------------------
    const target = mutated("same-file") ? fixtureA : fixtureB
    if (mutated("same-file")) info(`${aCase}: МУТАЦИЯ same-file — выбираем ТОТ ЖЕ файл A`)
    const gestureAt = Date.now()
    if (aRoute === "list") {
      await pickFromDropdown(page, target)
    } else {
      await openViaDialog(page, target, sandbox.filesDir)
    }
    info(`${aCase}: жест сделан маршрутом «${aRoute === "list" ? "меню «+» полосы вкладок (бывший список «Текущий файл»)" : "диалог открытия"}»`)

    // --- НАБЛЮДЕНИЕ: одна петля, все ожидания ПО УСЛОВИЮ, все времена записаны ------------------
    let bodyBAt: number | null = null
    let dropTraceAt: number | null = null
    let dropTraceText = ""
    let reconnectAt: number | null = null
    let stopLandedAt: number | null = null
    let engineIdleAt: number | null = null
    let allPositiveAt: number | null = null
    let lastBody: string[] = []
    let stopCount = 0

    // Снимок честности берётся ОДИН раз, на HONESTY_AT_MS — заведомо раньше срока 4912 мс.
    let honestySwallowedDelta: number | null = null
    let honestyOneWayPairs: number | null = null

    for (;;) {
      const elapsed = Date.now() - gestureAt

      if (honestySwallowedDelta === null && elapsed >= HONESTY_AT_MS) {
        honestySwallowedDelta = stand.bytesSwallowed() - swallowedAtBreak
        honestyOneWayPairs = stand.oneWayWebSocketPairs()
      }

      lastBody = await laneTitles(page)
      const tail = logTail(sandbox.serverLogPath, logAtGesture)
      stopCount = countLines(tail, "[ui:ws] audio_stop")
      const witnessView = await storeView(aWitness)

      if (bodyBAt === null && same(lastBody, titlesB)) bodyBAt = elapsed
      if (dropTraceAt === null) {
        const trace = consoleLines.slice(consoleAtBreak).find((aLine) => aLine.text.includes("[ws] канал молчал"))
        if (trace !== undefined) {
          dropTraceAt = trace.at - gestureAt
          dropTraceText = trace.text
        }
      }
      if (reconnectAt === null && stand.wsUpgradeCount() > upgradesAtGesture) reconnectAt = elapsed
      if (stopLandedAt === null && stopCount > 0) stopLandedAt = elapsed
      if (engineIdleAt === null && witnessView.remoteTransportState === "idle") engineIdleAt = elapsed

      // ET3.4: стопа после выбора не ждём — после переподключения ещё SETTLE_MS смотрим, не доедет ли он.
      const positives = bodyBAt !== null && reconnectAt !== null && dropTraceAt !== null
      if (positives && allPositiveAt === null) allPositiveAt = elapsed
      if (allPositiveAt !== null && elapsed - allPositiveAt >= SETTLE_MS) break
      if (elapsed >= OBSERVE_MS) break
      await sleep(POLL_MS)
    }

    const observedMs = Date.now() - gestureAt
    if (honestySwallowedDelta === null) {
      honestySwallowedDelta = stand.bytesSwallowed() - swallowedAtBreak
      honestyOneWayPairs = stand.oneWayWebSocketPairs()
    }
    const labelAfter = await dropdownLabel(page)
    const afterStore = await storeView(page)
    const http = await httpAlive(page)
    const inboundAll = await inbound(page)
    const at = (aMs: number | null): string => (aMs === null ? "НЕ НАСТУПИЛО" : `${aMs} мс`)

    say("")
    say(`── ${aCase}: что наблюдалось после жеста (отметки от щелчка) ──`)
    info(`наблюдали ${observedMs} мс из потолка ${OBSERVE_MS} мс (срок распознавания в продукте ${DEAD_CHANNEL_SILENCE_MS} мс)`)
    info(`тело редактора показало B: ${at(bodyBAt)}; сейчас на экране ${show(lastBody)}`)
    info(`след dropDeadSocket в консоли: ${at(dropTraceAt)}${dropTraceText === "" ? "" : ` — «${dropTraceText}»`}`)
    info(`переподключение (новый апгрейд /ws/ui через стенд): ${at(reconnectAt)}`)
    info(`сервер получил audio_stop (по логу, положительная сторона): ${at(stopLandedAt)} (строк ${stopCount})`)
    info(`движок фактически остановлен (свидетель видит idle): ${at(engineIdleAt)}`)
    info(`снимок честности на +${HONESTY_AT_MS} мс: проглочено с момента разрыва ${honestySwallowedDelta} байт; односторонних пар ${honestyOneWayPairs}`)
    info(`входящих у окна за весь случай: ${inboundAll.length} — ${byType(inboundAll)}`)
    info(`HTTP через тот же прокси: ${http}`)
    info(`бывшая надпись «Текущий файл» (выбор, selectedPath) → «${labelAfter}» (КОНТРОЛЬ); полоса: ${await describeEditorStrip(page)}`)
    info(`стор: display=${afterStore.displayFilePath}, selected=${afterStore.selectedPath}, transport=${afterStore.remoteTransportState}, lastError=${afterStore.lastError}`)
    say("")

    // ── КОНТРОЛИ (зелёные и до починки, и после) ───────────────────────────────────────────────
    check(
      `${aCase}: КОНТРОЛЬ ЧЕСТНОСТИ РАЗРЫВА 2 — команда УШЛА В ЧЁРНУЮ ДЫРУ (снимок на +${HONESTY_AT_MS} мс, то есть РАНЬШЕ срока ${DEAD_CHANNEL_SILENCE_MS} мс — состояние одинаково до и после починки)`,
      honestySwallowedDelta > 0 && honestyOneWayPairs === expectedOneWay,
      `проглочено ${honestySwallowedDelta} байт; односторонних пар ${honestyOneWayPairs} (ждали ${expectedOneWay})`,
    )
    check(
      `${aCase}: КОНТРОЛЬ HTTP — HTTP через тот же прокси жив (иначе тело редактора не смогло бы переключиться ни при какой починке)`,
      http === "HTTP 200",
      http,
    )
    check(
      `${aCase}: КОНТРОЛЬ НАДПИСИ — надпись сменилась на B (замок на надписи зазеленел бы на самом дефекте, QA-I47)`,
      labelAfter.includes(nameB),
      `надпись «${labelAfter}»`,
    )
    check(
      `${aCase}: КОНТРОЛЬ ТЕЛА — ТЕЛО редактора показывает выбранный файл B, хотя связи нет (половина гарантии, починенная в T-71)`,
      bodyBAt !== null,
      bodyBAt === null
        ? `тело осталось на ${same(lastBody, titlesA) ? "A" : "неизвестном наборе"}: ${show(lastBody)} (ждали ${observedMs} мс)`
        : `за ${bodyBAt} мс`,
    )

    // ── ГЛАВНОЕ (сегодня обязано быть КРАСНЫМ) ─────────────────────────────────────────────────
    check(
      `${aCase}: ГЛАВНОЕ 1 (F-0049) — окно РАСПОЗНАЛО смерть канала, хотя входящие продолжали приходить`,
      dropTraceAt !== null,
      dropTraceAt === null
        ? `за ${observedMs} мс след dropDeadSocket не появился ни разу (входящих за случай ${inboundAll.length} — они и гасят часы)`
        : `за ${dropTraceAt} мс: «${dropTraceText}»`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 2 (F-0049) — окно ПЕРЕПОДКЛЮЧИЛОСЬ (новый апгрейд /ws/ui через стенд)`,
      reconnectAt !== null,
      reconnectAt === null ? `за ${observedMs} мс апгрейдов не было ни одного` : `за ${reconnectAt} мс`,
    )
    const witnessA = await storeView(aWitness)
    check(
      `${aCase}: ГЛАВНОЕ 3 (ET-D3) — выбор звук НЕ ТРОНУЛ: связь восстановилась, серверу не ушло ни одного audio_stop, движок играет A`,
      reconnectAt !== null && stopLandedAt === null && engineIdleAt === null && witnessA.remoteTransportState === "playing",
      reconnectAt === null
        ? `переподключения не было за ${observedMs} мс — проверка «стопа нет» вакуумна`
        : `переподключение на ${reconnectAt} мс + ${SETTLE_MS} мс; audio_stop ${at(stopLandedAt)} (строк ${stopCount}); свидетель ${witnessA.remoteTransportState}`,
    )

    // ── ФАЗА Б: ЯВНЫЙ СТОП НА ОДНОСТОРОННЕМ ОБРЫВЕ ─────────────────────────────────────────────────
    // Стоп — неотвеченная команда: часы живости заводятся от неё, окно распознаёт смерть канала,
    // переподключается, а долг остановки доезжает (F-0043 + F-0049, теперь на явном Стопе).
    const logAtStop = logSize(sandbox.serverLogPath)
    const consoleAtStop = consoleLines.length
    // Пара фазы А стенд держит до конца (односторонне мёртвая, не закрыта) — сверяется прирост.
    const oneWayBeforeB = stand.oneWayWebSocketPairs()
    const killedB = mutated("alive")
      ? 0
      : mutated("both-ways")
        ? stand.blackholeLiveWebSockets()
        : stand.blackholeLiveWebSocketsClientToServer()
    const upgradesAtStop = stand.wsUpgradeCount()
    check(
      `${aCase}: фаза Б — второй обрыв состоялся (переподключившийся вебсокет умерщвлён ${mutated("both-ways") ? "обоюдно" : "в одну сторону"})`,
      killedB >= 1 && stand.liveWebSocketPairs() === 0 &&
        (expectedOneWay < 0 ? stand.oneWayWebSocketPairs() === expectedOneWay : stand.oneWayWebSocketPairs() - oneWayBeforeB === 1),
      `умерщвлено ${killedB}; живых ${stand.liveWebSocketPairs()}; односторонних пар ${oneWayBeforeB} → ${stand.oneWayWebSocketPairs()}`,
    )
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
    const stopAt = Date.now()
    await page.keyboard.press("x")
    let dropB: number | null = null
    let reconnectB: number | null = null
    let stopB: number | null = null
    let idleB: number | null = null
    let stopCountB = 0
    for (;;) {
      const elapsed = Date.now() - stopAt
      if (dropB === null && consoleLines.slice(consoleAtStop).some((aLine) => aLine.text.includes("[ws] канал молчал"))) dropB = elapsed
      if (reconnectB === null && stand.wsUpgradeCount() > upgradesAtStop) reconnectB = elapsed
      stopCountB = countLines(logTail(sandbox.serverLogPath, logAtStop), "[ui:ws] audio_stop")
      if (stopB === null && stopCountB > 0) stopB = elapsed
      if (idleB === null && (await storeView(aWitness)).remoteTransportState === "idle") idleB = elapsed
      if (stopB !== null && idleB !== null) break
      if (elapsed >= OBSERVE_MS) break
      await sleep(POLL_MS)
    }
    info(`${aCase}: фаза Б — след dropDeadSocket ${at(dropB)}, переподключение ${at(reconnectB)}, audio_stop ${at(stopB)} (строк ${stopCountB}), свидетель idle ${at(idleB)}`)
    check(
      `${aCase}: ГЛАВНОЕ 4 (F-0049, фаза Б) — после Стопа окно РАСПОЗНАЛО смерть канала и ПЕРЕПОДКЛЮЧИЛОСЬ`,
      dropB !== null && reconnectB !== null,
      `след ${at(dropB)}, переподключение ${at(reconnectB)}`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 5 — Стоп ДОЕХАЛ: сервер получил audio_stop (по логу сервера, а не по полю клиента)`,
      stopB !== null,
      stopB === null ? `за ${Date.now() - stopAt} мс сервер не получил ни одного audio_stop` : `на ${stopB} мс, строк ${stopCountB}`,
    )
    check(
      `${aCase}: ГЛАВНОЕ 6 — движок ДЕЙСТВИТЕЛЬНО замолчал (свидетель напрямую, не поле клиента; расписание ${SCHEDULE_SEC} с — доиграть не могло)`,
      idleB !== null,
      idleB === null ? `свидетель так и не увидел idle` : `на ${idleB} мс`,
    )

    // --- КОНТРОЛЬ ДЕТЕКТОРА и хвост случая -----------------------------------------------------
    // ГЛАВНОЕ 3 (ET3.4) выносит вердикт по ОТСУТСТВИЮ строк в логе. Отсутствие доказывает что-то только
    // тогда, когда доказано, что присутствие мы бы УВИДЕЛИ. Поэтому со свидетеля (его канал жив,
    // разрывом не затронут) шлётся настоящий audio_stop, и проверяется, что он появился в логе.
    // Заодно это и есть остановка движка перед следующим случаем.
    const logBeforeProbe = logSize(sandbox.serverLogPath)
    const probeSent = mutated("no-detector") ? false : await sendReal(aWitness, { type: "audio_stop" })
    if (mutated("no-detector")) info(`${aCase}: МУТАЦИЯ no-detector — настоящий стоп НЕ шлётся`)
    const probeSeen = await waitUntil(
      async () => countLines(logTail(sandbox.serverLogPath, logBeforeProbe), "[ui:ws] audio_stop"),
      (aCount) => aCount > 0,
      mutated("no-detector") ? 3000 : 15_000,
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
    say(`!!! МУТАЦИЯ: ${[...MUTATIONS].join(", ")} — ЭТО НЕ ПРОГОН ЗАМКА, а проверка того, что охранники ронябельны (LC-D9).`)
    say("!!! Код выхода такого прогона ВСЕГДА 2: зелёным замком его считать нельзя.")
  }
  say("")
  say(`сервер песочницы: ${sandbox.baseUrl}; браузер ходит через стенд разрыва ${stand.baseUrl}`)
  say(`песочница: ${sandbox.sandboxDir}`)
  info(`файл A (играет): ${fixtureA}`)
  info(`файл B (выбираем): ${fixtureB}`)
  info(`расписания по ${SCHEDULE_SEC} с; потолок наблюдения ${OBSERVE_MS / 1000} с при сроке ${DEAD_CHANNEL_SILENCE_MS} мс`)

  // СВИДЕТЕЛЬ: второе окно, подключённое к серверу НАПРЯМУЮ, мимо стенда разрыва. Через него и
  // только через него узнаём, что делает движок на самом деле. Один на все случаи.
  const witnessContext = await browser.newContext()
  const witness = await witnessContext.newPage()
  await witness.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const witnessUp = await waitUntil(() => storeView(witness), (aV) => aV.remoteTransportState !== NO_STORE, 60_000)
  check("свидетель (второе окно, напрямую к серверу) поднялся", witnessUp.ok, `за ${witnessUp.ms} мс, transport=${witnessUp.value.remoteTransportState}`)

  if (ONLY === "" || ONLY === "list") {
    await runCase("список «Текущий файл»", "list", witness)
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
  // ЛОГ ЦЕЛИКОМ, ПОСЛЕ ОСТАНОВКИ СЕРВЕРА — третье, независимое доказательство (repro-f0049.md
  // §12.3): срез сразу после окна врёт из-за буферизации stdout у Bun, а вот полный лог после
  // остановки сервера уже дописан целиком.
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
  say(`scenario-f0049-oneway-break: МУТАЦИЯ [${[...MUTATIONS].join(", ")}] — не прошло проверок: ${failures}. ЭТО НЕ ПРОГОН ЗАМКА.`)
  process.exit(2)
}
say(
  failures === 0
    ? "scenario-f0049-oneway-break: ЗЕЛЁНО — окно замечает смерть канала даже при живом обратном потоке (выбор и Стоп), ОБОИМИ маршрутами выбора"
    : `scenario-f0049-oneway-break: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
