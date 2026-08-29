import { ref, type Ref } from 'vue'
import type {
  BrowserMessage,
  ServerEvent,
  SpectrogramClientMessage,
  SpectrogramServerMessage,
} from '@protocol'

export type ConnectionState = 'connecting' | 'connected' | 'disconnected'
export type WsEventHandler = (event: ServerEvent) => boolean | void

const MAX_RECONNECT_MS = 10_000
const BASE_RECONNECT_MS = 1_000

// ── FSC3.2a (план file-selection-command, решение FSC-D9) — ПРИЗНАК ЖИВОСТИ КАНАЛА ─────────────
//
// ЗАЧЕМ ОН ВООБЩЕ ПОЯВИЛСЯ. Фаза 1 плана доказала замером (FSC1.1): у клиента НЕ БЫЛО НИ ОДНОГО
// способа узнать, что канал умер. `send()` вернул `true` 19 раз из 19 за 150 с по каналу, куда не
// доехало ни байта; события `close` не наступило ни разу; `scheduleReconnect` живёт только внутри
// обработчика `close`, поэтому переподключения не было бы вовсе; сервер не шлёт ping (idleTimeout:
// 0 — НАМЕРЕННОЕ решение по F-0026 «зомби idle-сокеты», трогать его нельзя); `connectionState` всё
// это время показывал `connected`. Это и есть корень F-0043: команда уходит в пустоту, и никто об
// этом не узнаёт.
//
// КАК УСТРОЕНО. Никакого своего ping: сервер на него не отвечает, а править сервер этот шаг не
// может. Вместо этого используется то, что УЖЕ ЕСТЬ: часть команд сервер гарантированно чем-нибудь
// отвечает. Отправили такую команду — включили часы. Пришло ЛЮБОЕ сообщение с сервера — часы
// сброшены (канал жив, что бы там ни было). Часы дотикали — канал объявляется мёртвым.
//
// ПОЧЕМУ СПИСОК КОМАНД ИМЕННО ТАКОЙ — ИЗМЕРЕНО, А НЕ ВЫВЕДЕНО (проба
// uitest/src/probe-fsc32a-response.ts, здоровый канал, настоящий сервер, 5 прогонов):
//   audio_stop   → ответ 3 / 5 / 6 / 7 / 10 мс   (audio_status)
//   audio_pause  → ответ 2 / 3 / 13 / 78 / 88 мс (audio_error в простое, audio_status в игре)
//   audio_resume → ответ 3 / 90 мс               (audio_error в простое)
//   audio_seek   → ответ 3 / 107 мс              (audio_status / audio_progress)
// А ВОТ ЧЕГО ЗДЕСЬ НЕТ И ПОЧЕМУ: `audio_subscribe_schedule` собственного ответа НЕ ИМЕЕТ ВОВСЕ —
// измерено 3 из 3 («ответ не пришёл за 5000 мс»), и по коду сервера (ui-ws-handler.ts:296-307) он
// действительно молча правит подписку. Включить его в список значило бы завести ложные
// срабатывания на ровном месте. Сообщения реплея и телеметрии сюда тоже не входят: их отклик я не
// мерил, а список обязан состоять только из измеренного.
//
// ── LC3.2: РОЛЬ ЭТОГО СПИСКА ИЗМЕНИЛАСЬ, А СОСТАВ — НЕТ. ЧИТАТЬ ОБЯЗАТЕЛЬНО. ───────────────────
//
// Список остался ТЕМ ЖЕ, но держится он теперь на другом. РАНЬШЕ его несущим свойством было «сервер
// на это ИЗМЕРЕННО отвечает» — часы гасило любое входящее, поэтому команда без ответа означала часы,
// которые нечем погасить. ТЕПЕРЬ гасит только `ui_echo_ack`, и гасится он НЕЗАВИСИМО от того,
// ответил ли сервер на саму команду. Свойство «отвечаема» перестало быть несущим: с ним ушла и
// причина, по которой список обязан был состоять именно из отвечаемых команд.
//
// ЧЕМ ОН ДЕРЖИТСЯ ТЕПЕРЬ: это «команды, чью доставку мы хотим проверить» — те, потеря которых
// молча расходит состояние окна с состоянием движка (остановить, поставить на паузу, продолжить,
// перемотать). Ровно из-за их потери и заведён QA-I47.
//
// ПОЧЕМУ СПИСОК ВСЁ РАВНО НЕ РАСШИРЯЕТСЯ — ДВЕ ПРИЧИНЫ, И ВТОРАЯ ГЛАВНАЯ:
//   1. LC-D7 прямо запрещает расширять его без собственного замера: `replay_*` и
//      `audio_subscribe_schedule` ходят через тот же `send()`, и их отклик не мерился ни разу;
//   2. каждое взведение часов теперь стоит ОДНОГО лишнего сообщения `ui_echo` (LC-D13 п.4). Часы на
//      КАЖДУЮ отправку — это эхо на каждую отправку, то есть трафик и срабатывания на ровном месте.
//      (Запросы спектрограммы, которых окно шлёт до 30 за 8 с, сюда НЕ попадают и попасть не могут:
//      они уходят мимо `send()` — через `sendSpectrogram`, у которого часов нет вовсе.)
//
// СОСТАВ НЕ ТРОНУТ НАРОЧНО: менять сразу и правило гашения, и список взведения — значит потерять
// возможность сказать, что именно подействовало.
const ANSWERED_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  'audio_stop',
  'audio_pause',
  'audio_resume',
  'audio_seek'
])

/**
 * СРОК, ПОСЛЕ КОТОРОГО МОЛЧАНИЕ СЧИТАЕТСЯ СМЕРТЬЮ КАНАЛА.
 *
 * ОБОСНОВАНИЕ ПЕРЕПИСАНО НА ШАГЕ FSC3.6: рецензент (FSC4.1, вопрос 1) разобрал прежнее и показал,
 * что оно складное, но не выдерживает проверки. Число оставлено — оно безопасно, — а объяснение
 * теперь честное. Что было неверно:
 *   1. прежний текст ссылался на комментарий `gnaural-session.ts:255`, которого НЕТ в
 *      закоммиченном дереве: он живёт только в незакоммиченной рабочей копии параллельной сессии.
 *      Ссылка была непроверяемой, и я её убрал;
 *   2. «самый долгий ИЗМЕРЕННЫЙ случай» — неправда. Первичная запись замера: «4912 мс, ДВАЖДЫ не
 *      дождались за 8000 мс». Значит 4912 — самый долгий ДОСЧИТАННЫЙ, а два наблюдения были
 *      ДЛИННЕЕ и оборваны по потолку. Порог стоит НИЖЕ двух наблюдавшихся;
 *   3. и главное — то обоснование относилось не к этим часам. Залипание `listRoots()` живёт в
 *      обработчике `audio_start`, а часы заводят ТОЛЬКО четыре команды из ANSWERED_MESSAGE_TYPES.
 *
 * ПОЧЕМУ ЧИСЛО ВСЁ РАВНО БЕЗОПАСНО ДЛЯ ЭТИХ ЧАСОВ — три проверяемых факта:
 *   * все четыре обработчика, которые заводят часы (`audio_stop/pause/resume/seek`), на сервере
 *     СИНХРОННЫ и отвечают немедленно: `stop()` при простое публикует статус, `seek()` без
 *     процесса публикует статус, `pause`/`resume` при простое дают `audio_error`;
 *   * измеренный отклик на здоровом канале — 1-107 мс, пять прогонов
 *     (uitest/src/probe-fsc32a-response.ts). До срока — три порядка;
 *   * залипший `audio_start` НЕ задерживает ответ на следующий `audio_stop`: Bun не сериализует
 *     сообщения вебсокета за ждущим обработчиком. Замерено мной отдельно, своим Bun-сервером в том
 *     же рантайме: медленный обработчик держал 3000 мс, ответ на быстрое сообщение пришёл через
 *     31 мс (рецензент независимо получил 2 мс против 3000).
 *
 * ЦЕНА ЛОЖНОГО СРАБАТЫВАНИЯ — ОДНО ЛИШНЕЕ ПЕРЕПОДКЛЮЧЕНИЕ, а не потеря данных: клиент закроет
 * живой сокет, тут же поднимет новый, снимок вернёт состояние, а долг остановки (если он был)
 * доедет. Поэтому «запас» здесь и не нужен: важна не точность порога, а то, что промах дёшев.
 *
 * Цена НЕсрабатывания названа прямо: на мёртвом канале расхождение живёт эти ~5 с — против
 * «неограниченно», как было измерено до починки (FSC1.1).
 *
 * Менять число можно, но не на глазок: нижняя граница — измеренный отклик (1-107 мс), верхняя —
 * терпимость пользователя к окну расхождения. Подгонять его под красивое нельзя.
 */
const DEAD_CHANNEL_SILENCE_MS = 4912

const connectionState: Ref<ConnectionState> = ref('disconnected')
const eventHandlers = new Set<WsEventHandler>()
// Spectrogram messages are multicast to ALL subscribers (each SpectrogramView has
// its own composable; a stereo split has two). The single-consumer `dispatch`
// (stop-at-first-true) would otherwise deliver every spectrogram message to only
// the first-registered handler, so the second view (e.g. the right channel) would
// never receive its responses and spin forever.
const spectrogramHandlers = new Set<(message: SpectrogramServerMessage) => void>()
let socket: WebSocket | null = null
let reconnectAttempt = 0
let reconnectTimer: ReturnType<typeof setTimeout> | null = null

// FSC3.2a. ПОКОЛЕНИЕ ПОДКЛЮЧЕНИЯ, А НЕ ФЛАГ (урок QA-I48: флаг переживает ровно одну гонку).
// Нужно потому, что теперь мы закрываем сокет САМИ и тут же поднимаем следующий: события `close` и
// `open` мёртвого сокета могут догнать нас уже после того, как поднялся новый, и без сверки
// поколений старый `close` обнулил бы ЖИВОЙ сокет и запустил второе подключение параллельно.
let connectionGeneration = 0
/** Когда ушла первая НЕПОДТВЕРЖДЁННАЯ команда из списка отвечаемых; null — часы не идут. */
let unconfirmedSince: number | null = null
let deadChannelTimer: ReturnType<typeof setTimeout> | null = null
/**
 * LC3.2. `requestId` эха, ответа на которое ждут часы; null — часы не идут.
 *
 * Их РОВНО ОДИН, и это не упрощение, а следствие правила «часы считаются от ПЕРВОЙ
 * неподтверждённой команды»: пока часы идут, новое эхо не уходит (см. `startDeadChannelWatch`),
 * поэтому неподтверждённое эхо никогда не бывает двух сразу и сопоставлять их между собой нечем и
 * незачем. Отсюда и сверка — простым равенством, без очереди и без карты ожидающих.
 *
 * Идентификатор УНИКАЛЕН на каждое взведение (счётчик + случайный хвост). Это не украшение:
 * опоздавший `ui_echo_ack` от ПРЕДЫДУЩЕГО, уже погашенного цикла обязан пройти мимо, иначе он
 * погасил бы СЛЕДУЮЩИЕ часы, ничего не доказав про канал.
 */
let pendingEchoRequestId: string | null = null
let echoCounter = 0

function nextEchoRequestId(): string {
  echoCounter += 1
  return `lc-${echoCounter}-${Math.random().toString(36).slice(2, 8)}`
}

function getWsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${location.host}/ws/ui`
}

function dispatch(event: ServerEvent): void {
  for (const handler of eventHandlers) {
    if (handler(event) === true) {
      return
    }
  }
}

function registerHandler(handler: WsEventHandler): () => void {
  eventHandlers.add(handler)

  return () => {
    eventHandlers.delete(handler)
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer !== null) return
  const delay = Math.min(BASE_RECONNECT_MS * Math.pow(2, reconnectAttempt), MAX_RECONNECT_MS)
  reconnectAttempt++
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, delay)
}

/** FSC3.2a. Канал подал признак жизни (или ждать больше нечего) — часы остановлены. */
function stopDeadChannelWatch(): void {
  unconfirmedSince = null
  // LC3.2. Ожидаемое эхо забывается ВМЕСТЕ с часами: иначе его опоздавший ответ погасил бы
  // следующие часы (см. комментарий у `pendingEchoRequestId`).
  pendingEchoRequestId = null
  if (deadChannelTimer !== null) {
    clearTimeout(deadChannelTimer)
    deadChannelTimer = null
  }
}

/**
 * FSC3.2a + LC3.2. Ушла команда, доставку которой мы хотим проверить. Часы считаются от ПЕРВОЙ
 * неподтверждённой: очередь команд не продлевает срок, иначе на мёртвом канале его можно было бы
 * отодвигать бесконечно, просто продолжая нажимать кнопки.
 *
 * LC3.2 — ГЛАВНОЕ СВОЙСТВО ЭТОЙ ФУНКЦИИ: ВЗВЕДЕНИЕ ЧАСОВ И ОТПРАВКА ЭХА — ОДНО ДЕЙСТВИЕ, И РАЗНЯТЬ
 * ИХ НЕЛЬЗЯ. Ловушка названа в решении LC-D13 п.4 ДО починки: раз гасит только `ui_echo_ack`, то
 * часы, взведённые без парного эха, гасить будет НЕЧЕМ — они дотикают на СОВЕРШЕННО ЗДОРОВОМ
 * канале и порвут живую связь. По слову владельца это исход ХУЖЕ нераспознанного обрыва: он бьёт
 * всех, а не только тех, у кого сломан транспорт.
 *
 * Поэтому эхо шлётся ЗДЕСЬ, а не у вызывающего. Забыть его нельзя не потому, что кто-то помнит о
 * правиле, а потому, что другого способа взвести часы в этом модуле не существует: таймер
 * заводится только на этой строке, и до неё исполнение доходит только через `sendUiEcho` выше.
 * Это единственная защита, которая переживёт следующего правщика.
 *
 * ЕСЛИ ЭХО НЕ УШЛО — ЧАСЫ НЕ ЗАВОДЯТСЯ ВОВСЕ. `sendUiEcho` вернёт `false`, когда сокета нет или он
 * не в `OPEN` (закрывается, ещё не открыт). Заводить часы в этом случае значило бы ровно ту самую
 * ложную тревогу; а смерть такого сокета и без часов будет замечена штатно — событием `close`,
 * которое на НЕполуоткрытом сокете приходит исправно.
 */
function startDeadChannelWatch(): void {
  if (unconfirmedSince !== null) return
  const requestId = nextEchoRequestId()
  if (!sendUiEcho(requestId)) return
  pendingEchoRequestId = requestId
  unconfirmedSince = Date.now()
  deadChannelTimer = setTimeout(onDeadChannelDeadline, DEAD_CHANNEL_SILENCE_MS)
}

function onDeadChannelDeadline(): void {
  deadChannelTimer = null
  if (unconfirmedSince === null) return
  const silentFor = Date.now() - unconfirmedSince
  if (silentFor < DEAD_CHANNEL_SILENCE_MS) {
    // Таймер разбудили раньше срока (спящая вкладка, сдвиг часов) — досчитываем остаток, а не
    // объявляем смерть по недосчитанному сроку.
    deadChannelTimer = setTimeout(onDeadChannelDeadline, DEAD_CHANNEL_SILENCE_MS - silentFor)
    return
  }
  dropDeadSocket(silentFor)
}

/**
 * FSC3.2a, п.3 решения FSC-D9: РАСПОЗНАВ СМЕРТЬ, КЛИЕНТ ЗАКРЫВАЕТ СОКЕТ САМ.
 *
 * Ждать события `close` нельзя: измерено (FSC1.1), что на полуоткрытом сокете оно не наступает
 * вовсе — ни за 150 с. Поэтому состояние сервиса приводится в «нет связи» РУКАМИ, и только потом
 * зовётся `close()` — как попытка попрощаться, результат которой ни на что не влияет. Дальше
 * работает уже существующая лестница переподключения (1-2-4-8-10 с), измеренная в FSC1.2.
 */
function dropDeadSocket(aSilentForMs: number): void {
  const dead = socket
  stopDeadChannelWatch()
  if (dead === null) return
  // Поколение поднимается ДО закрытия: события мёртвого сокета, которые придут после, обязаны
  // пройти мимо (иначе они обнулят уже поднятый следующий сокет).
  connectionGeneration += 1
  socket = null
  connectionState.value = 'disconnected'
  // НАРОЧНО `info`, а не `warn`. Ворота на предупреждения консоли (VWG-D4) роняют прогон на ЛЮБОМ
  // `console.warn`, а списка исключений заводить нельзя (VWG-D6). Обрыв канала — штатно
  // обрабатываемое событие, и ронять им сценарии (в том числе замки F-0043, которые рвут канал
  // НАМЕРЕННО) было бы неверно. След при этом остаётся.
  console.info(`[ws] канал молчал ${aSilentForMs} мс при неподтверждённой команде — считаю его мёртвым, закрываю сокет и переподключаюсь (FSC3.2a)`)
  try {
    dead.close()
  } catch {
    // Прощание не обязано удаться: сокет уже мёртв, мы просто не оставляем его открытым.
  }
  scheduleReconnect()
}

function connect(): void {
  if (socket !== null) return

  connectionGeneration += 1
  const generation = connectionGeneration
  connectionState.value = 'connecting'
  const ws = new WebSocket(getWsUrl())

  ws.addEventListener('open', () => {
    if (generation !== connectionGeneration) {
      // Это подключение уже отменено (сокет объявлен мёртвым, поднят следующий) — не подменяем им
      // текущий, а закрываем за собой.
      try {
        ws.close()
      } catch {
        // ничего: этот сокет нам больше не нужен
      }
      return
    }
    socket = ws
    connectionState.value = 'connected'
    reconnectAttempt = 0
    stopDeadChannelWatch()
  })

  ws.addEventListener('close', () => {
    if (generation !== connectionGeneration) return
    socket = null
    connectionState.value = 'disconnected'
    stopDeadChannelWatch()
    scheduleReconnect()
  })

  ws.addEventListener('error', () => {
    ws.close()
  })

  ws.addEventListener('message', (ev: MessageEvent) => {
    // ── LC3.2 (план liveness-clock) — ПОЧИНКА F-0049. ЗДЕСЬ БЫЛА ДЫРА. ───────────────────────────
    //
    // БЫЛО: часы гасило ЛЮБОЕ входящее сообщение, и гасило их до `JSON.parse` — рассуждение было
    // такое, что любые пришедшие байты доказывают живость канала. Рассуждение верное ровно наполовину
    // и потому негодное: входящие байты доказывают живость направления «сервер → клиент», а часы
    // сторожат ПРОТИВОПОЛОЖНОЕ направление — дошла ли до сервера НАША команда. Односторонняя смерть
    // «клиент → сервер» именно так и не распознавалась НИКОГДА (F-0049): при играющем движке фоновый
    // `audio_progress` идёт каждые ~1088 мс (медиана замера LC1.1, худший промежуток 1098 мс) при
    // сроке 4912 мс, то есть часы физически не могли дотикать.
    //
    // СТАЛО: гасит ТОЛЬКО `ui_echo_ack` с ТЕМ `requestId`, который мы сами послали и ждём.
    //
    // ПОЧЕМУ НЕ СУЖЕНИЕ ПО СОДЕРЖИМОМУ ОБЫЧНЫХ СООБЩЕНИЙ — ЗАМЕРЕНО, А НЕ ВЫВЕДЕНО (LC1.1/LC1.2,
    // repro-f0049.md §4.1 и §7): признака «следствие нашей команды» в аудио-протоколе НЕТ ВОВСЕ. Ни
    // `runId` (он один на всю серверную аудио-сессию), ни `filePath`, ни `transportState`, ни время
    // отклика не отличают ответ на НАШУ команду от чужого статуса. Причина в сервере:
    // `publishAudioEvent` делает `server.publish("ui", …)` — один и тот же байт-в-байт текст уходит
    // всем ui-сокетам сразу, отправитель не выделен ничем. Наивная привязка «гасит `audio_status`»
    // отвергнута ПРОГОНОМ: 4 из 4 чужих маршрутов запуска (чужое окно, альфа-расслабление, запрос
    // BodyMonitor, реплей) кладут `audio_status` в молчавшее окно за 4-185 мс — ложная зелень часов,
    // та же дыра в профиль.
    //
    // `ui_echo_ack` свободен от этого по построению: сервер отвечает им ТОЛЬКО отправителю
    // (`aSocket.send`, без `publish`), и `requestId` в нём наш. Измерено на стенде (LC3.1a §13.5):
    // за прогон в чужое окно пришло 95 сообщений, `ui_echo_ack` среди них — 0.
    //
    // ЦЕНА ЭТОГО СУЖЕНИЯ И ЧЕМ ОНА ОПЛАЧЕНА: часы стало нечем гасить «попутно», поэтому каждое их
    // взведение обязано слать эхо. Это обеспечено В ОДНОМ МЕСТЕ — в `startDeadChannelWatch`, где
    // взведение и отправка эха слиты в одно действие; см. комментарий там.
    let parsed: unknown
    try {
      parsed = JSON.parse(String(ev.data))
    } catch {
      return
    }
    if (typeof parsed === 'object' && parsed !== null && 'type' in parsed) {
      const type = (parsed as { type?: unknown }).type
      if (type === 'ui_echo_ack') {
        // Сверка поколения — та же, что у `close`/`open`: ответ, догнавший нас с УЖЕ ОБЪЯВЛЕННОГО
        // мёртвым сокета, ничего не говорит о живости текущего и гасить его часы не вправе.
        if (
          generation === connectionGeneration &&
          pendingEchoRequestId !== null &&
          (parsed as { requestId?: unknown }).requestId === pendingEchoRequestId
        ) {
          stopDeadChannelWatch()
        }
        // Дальше не пускаем: потребителей у `ui_echo_ack` нет — это служебное эхо живости канала, а
        // не событие продукта.
        return
      }
      if (typeof type === 'string' && type.startsWith('spectrogram:')) {
        for (const handler of spectrogramHandlers) {
          handler(parsed as SpectrogramServerMessage)
        }
        return
      }
      dispatch(parsed as ServerEvent)
    }
  })
}

function send(msg: BrowserMessage): boolean {
  if (socket === null || socket.readyState !== WebSocket.OPEN) return false
  socket.send(JSON.stringify(msg))
  // FSC3.2a. Возврат `true` НЕ означает доставку (измерено: 19 из 19 `true` на мёртвом канале) —
  // поэтому здесь же включаются часы ожидания ответа. Только для команд, на которые сервер
  // измеренно отвечает: список и замеры — у ANSWERED_MESSAGE_TYPES выше.
  if (ANSWERED_MESSAGE_TYPES.has(msg.type)) {
    startDeadChannelWatch()
  }
  return true
}

/**
 * LC3.1a (план liveness-clock, решение LC-D13 — форма выбрана владельцем 2026-08-29).
 * ЭХО ЖИВОСТИ КАНАЛА: шлём `ui_echo { requestId }`, сервер отвечает `ui_echo_ack` с ТЕМ ЖЕ
 * `requestId` и ТОЛЬКО этому сокету (`aSocket.send`, без `publish`).
 *
 * ЗАЧЕМ. Замер (LC1.1/LC1.2) показал: корреляции «запрос-ответ» в аудио-протоколе НЕТ ВОВСЕ —
 * `audio_status` порождают шесть чужих маршрутов, и от ответа на нашу команду чужой статус
 * неотличим даже по полям. Часы живости выше гасятся сегодня ЛЮБЫМ входящим сообщением, то есть
 * их гасит и чужой поток. Ответ с НАШИМ `requestId` чужое окно породить не может — вот на нём
 * правило гашения и будет построено.
 *
 * LC3.2 — КЕМ ОНА ТЕПЕРЬ ЗОВЁТСЯ. На шаге LC3.1a ручка только существовала и никем не
 * использовалась. Теперь её основной вызывающий — `startDeadChannelWatch()`: взведение часов и
 * отправка эха слиты там в одно действие (ловушка LC-D13 п.4, разобрана в комментарии у той
 * функции). Сама по себе эта функция часов по-прежнему НЕ ЗАВОДИТ и ничего не ждёт — она только
 * шлёт. `'ui_echo'` не входит в `ANSWERED_MESSAGE_TYPES`, поэтому `send()` ниже на нём
 * `startDeadChannelWatch()` не зовёт, и рекурсии «эхо заводит часы, часы шлют эхо» не возникает.
 *
 * Идентификатор задаёт вызывающий: он же и сверяет ответ, поэтому выдумывать его здесь нельзя.
 * Ручка остаётся экспортированной для проб (`uitest/src/probe-lc31a-ui-echo.ts`). Эхо, посланное
 * СНАРУЖИ, часов не гасит: его `requestId` не совпадёт с `pendingEchoRequestId`, и обработчик
 * `message` пропустит ответ мимо — проба не может случайно подтвердить живость за продукт.
 */
function sendUiEcho(aRequestId: string): boolean {
  return send({ type: 'ui_echo', requestId: aRequestId })
}

function sendSpectrogram(msg: SpectrogramClientMessage): boolean {
  if (socket === null || socket.readyState !== WebSocket.OPEN) return false
  socket.send(JSON.stringify(msg))
  return true
}

function onSpectrogram(handler: (message: SpectrogramServerMessage) => void): () => void {
  spectrogramHandlers.add(handler)
  return () => {
    spectrogramHandlers.delete(handler)
  }
}

function init(): void {
  if (socket !== null || connectionState.value === 'connecting') return
  connect()
}

export const wsService = {
  connectionState,
  registerHandler,
  send,
  // LC3.1a: ручка эха живости канала (LC-D13). Часов не заводит — см. комментарий у sendUiEcho.
  sendUiEcho,
  sendSpectrogram,
  onSpectrogram,
  init
} as const

