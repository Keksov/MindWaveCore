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
  if (deadChannelTimer !== null) {
    clearTimeout(deadChannelTimer)
    deadChannelTimer = null
  }
}

/**
 * FSC3.2a. Ушла команда, на которую сервер ИЗМЕРЕННО отвечает. Часы считаются от ПЕРВОЙ
 * неподтверждённой: очередь команд не продлевает срок, иначе на мёртвом канале его можно было бы
 * отодвигать бесконечно, просто продолжая нажимать кнопки.
 */
function startDeadChannelWatch(): void {
  if (unconfirmedSince !== null) return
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
    // FSC3.2a: ЛЮБОЕ входящее сообщение — доказательство, что канал жив. Разбирать его для этого не
    // нужно, поэтому часы останавливаются до JSON.parse: даже сообщение, которое мы не понимаем,
    // означает, что байты ходят.
    if (generation === connectionGeneration) {
      stopDeadChannelWatch()
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(String(ev.data))
    } catch {
      return
    }
    if (typeof parsed === 'object' && parsed !== null && 'type' in parsed) {
      const type = (parsed as { type?: unknown }).type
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
 * НА ЭТОМ ШАГЕ РУЧКА ТОЛЬКО СУЩЕСТВУЕТ. Часов она НЕ ЗАВОДИТ: `'ui_echo'` не входит в
 * `ANSWERED_MESSAGE_TYPES`, поэтому `send()` ниже на нём `startDeadChannelWatch()` не зовёт. Ответ
 * никем не потребляется. Поведение для пользователя не меняется ничем. Правило гашения — LC3.2,
 * взведение часов выбором файла — LC3.3.
 *
 * ЛОВУШКА, НАЗВАННАЯ ДО ПОЧИНКИ (LC-D13 п.4): как только гасить часы будет только `ui_echo_ack`,
 * КАЖДОЕ взведение часов обязано сопровождаться отправкой эха — иначе часы, заведённые командой из
 * `ANSWERED_MESSAGE_TYPES`, гасить будет нечем, и мы своими руками сделаем ложный обрыв на здоровом
 * канале (по слову владельца — исход хуже нераспознанного обрыва).
 *
 * Идентификатор задаёт вызывающий: он же и сверяет ответ, поэтому выдумывать его здесь нельзя.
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

