// FSC3.1 (план file-selection-command) — ОБЩИЙ СТЕНД РАЗРЫВА СВЯЗИ для замков F-0043 и F-0045.
// Продуктового кода не трогает: это TCP-прокси между браузером и сервером песочницы.
//
// ПОЧЕМУ ОТДЕЛЬНЫМ МОДУЛЕМ, А НЕ КОПИЕЙ В КАЖДОМ ЗАМКЕ. Оба замка обязаны рвать связь ОДИНАКОВО,
// иначе «красный тут и зелёный там» ничего не значит. Пробы агента A (probe-fsc1-halfopen.ts и
// probe-fsc1-window.ts) — скрипты с top-level await: импортировать их нельзя, импорт запустил бы
// пробу. Поэтому механизм вынесен сюда, а пробы остаются как есть — они уже закоммичены и на них
// ссылается ledger.
//
// ЧТО ЗДЕСЬ ВЗЯТО У АГЕНТА A БЕЗ ИЗМЕНЕНИЙ (замеры FSC1.1/FSC1.2):
//   * ЧЁРНАЯ ДЫРА: байты не перекладываются ни в одну сторону, сокеты НЕ закрываются (ни FIN, ни
//     RST), а от клиента байты ВЫЧИТЫВАЮТСЯ и выбрасываются — ядро продолжает их подтверждать, и
//     у TCP браузера нет ни одного признака беды. Это и есть «полуоткрытый сокет», на котором
//     измерено: send() возвращает true 19 из 19, close не наступает, переподключения нет.
//   * ПРИДЕРЖКА АПГРЕЙДА /ws/ui: весь HTTP идёт как обычно (страница грузится, расписание
//     приходит по /api/…), а апгрейд вебсокета не пропускается — так выглядит перезапуск сервера
//     при уже поднятой странице. Это единственный измеренный способ честно расширить окно F-0045
//     (на здоровом сервере оно ОТРИЦАТЕЛЬНОЕ, −70 мс: снимок приходит раньше, чем появляется
//     кнопка, и находка не берётся ни человеком, ни скриптом).
//
// ЧТО ЗДЕСЬ ДОБАВЛЕНО ПРОТИВ ПРОБ, И ПОЧЕМУ ЭТО НЕОБХОДИМО ЗАМКУ:
//   1. ЧЁРНАЯ ДЫРА ПОПАРНАЯ, А НЕ ГЛОБАЛЬНАЯ. В пробах флаг общий: после разрыва мертвеет и всё,
//      что подключится потом. Пробе этого хватало — она только наблюдала. Замок обязан проверить
//      ПРОДОЛЖЕНИЕ выбранной формы: клиент распознаёт смерть канала, закрывает сокет САМ, штатное
//      переподключение поднимает НОВЫЙ сокет, и отложенный стоп доезжает. С глобальным флагом
//      новый сокет умер бы вместе со старым, и замок не смог бы отличить починку от её отсутствия.
//   2. МЕРТВЕЮТ ТОЛЬКО ВЕБСОКЕТЫ, HTTP ЖИВ. Так измерено в FSC1.2(в): пока вебсокета нет, выбор
//      файла работает ПОЛНОСТЬЮ, потому что расписание едет по HTTP. Если убить и HTTP, тело
//      редактора не смогло бы переключиться на B ни при какой починке, и замок стерёг бы не то.
//   3. СЧЁТЧИКИ ЧЕСТНОСТИ ОКНА: сколько апгрейдов /ws/ui прошло через прокси и сколько пар ещё
//      живы. Ими замок ДОКАЗЫВАЕТ, что в момент жеста связь действительно была мертва, а не
//      «песочница успела переподключиться быстрее сценария» — первое, что будет атаковать
//      рецензент C(R).
import { createServer, connect, type Server, type Socket } from "node:net"
import { statSync, openSync, readSync, closeSync } from "node:fs"

/** Что делать с НОВЫМ апгрейдом на /ws/ui. На уже установленные пары не влияет. */
export type WsUpgradeMode = "pass" | "hold" | "refuse"

/**
 * LC1.3 (план liveness-clock, решение LC-D9) — В КАКУЮ СТОРОНУ У ПАРЫ ПЕРЕСТАЛИ ХОДИТЬ БАЙТЫ.
 *
 * Было булево `dead`, и оно глушило обе стороны разом. Этого хватало замкам F-0043/F-0045: там
 * доказывается, что команда не доехала и часы живости в конце концов сработали. Находка F-0049 —
 * ПРО ДРУГОЕ: канал мёртв ТОЛЬКО в сторону «клиент → сервер», а обратный поток продолжает течь и
 * гасит часы раньше срока (`ws.ts` останавливает их на ЛЮБОЕ входящее, до JSON.parse). На обоюдном
 * разрыве эту находку воспроизвести нельзя в принципе — гасить часы там нечем.
 *
 * Поэтому вместо флага — режим с явными именами. ОБОЮДНЫЙ РЕЖИМ ОСТАЛСЯ В ТОЧНОСТИ ПРЕЖНИМ: от
 * него зависят пять принятых замков (T-71…T-75), и правка их не касается.
 *
 *   "none"             — пара исправна, байты идут в обе стороны;
 *   "both"             — чёрная дыра в обе стороны (прежний `dead`, поведение не изменилось);
 *   "client-to-server" — байты от клиента вычитываются и выбрасываются, а от сервера к клиенту
 *                        текут КАК ОБЫЧНО. Это и есть F-0049.
 *
 * Общее у обоих разрывов: сокеты НЕ закрываются (ни FIN, ни RST), байты от клиента ВЫЧИТЫВАЮТСЯ,
 * ядро продолжает их подтверждать. У TCP браузера нет ни одного признака беды.
 */
export type WsBreakMode = "none" | "both" | "client-to-server"

export interface WsBreakStand {
  readonly port: number
  readonly baseUrl: string
  /**
   * Режим для НОВЫХ апгрейдов /ws/ui. Переход в "pass" отпускает всё придержанное — именно этим
   * замок F-0045 подаёт первый снимок ПОСЛЕ жеста, а не до него.
   */
  setWsUpgradeMode(aMode: WsUpgradeMode): void
  /**
   * Полуоткрытый сокет: все УЖЕ УСТАНОВЛЕННЫЕ вебсокет-пары становятся чёрной дырой. HTTP и все
   * будущие подключения не затрагиваются. Возвращает, сколько пар умертвили (ноль означал бы, что
   * рвать было нечего, и замок обязан на этом упасть).
   */
  blackholeLiveWebSockets(): number
  /**
   * LC1.3 — ОДНОСТОРОННИЙ разрыв: у всех УЖЕ УСТАНОВЛЕННЫХ вебсокет-пар мертвеет только сторона
   * «клиент → сервер». Обратный поток (сервер → клиент) продолжает течь без изменений, поэтому
   * окно продолжает получать `audio_progress`, чужие `audio_status` и всё остальное — ровно то
   * состояние, в котором живёт F-0049. HTTP и будущие подключения не затрагиваются.
   *
   * Возвращает, сколько пар перевели в этот режим (ноль означал бы, что рвать было нечего, и
   * замок обязан на этом упасть — так же, как у обоюдного разрыва).
   */
  blackholeLiveWebSocketsClientToServer(): number
  /**
   * Сколько вебсокет-пар ещё перекладывают байты В ОБЕ СТОРОНЫ. Ноль = команда клиента уже не
   * доедет ни при каком режиме разрыва — именно в этом смысле его читают замки («в момент жеста
   * связь действительно мертва»). Односторонняя пара сюда НЕ считается: команда через неё не
   * пройдёт, хотя входящие продолжают идти.
   */
  liveWebSocketPairs(): number
  /** LC1.3: сколько пар сейчас в ОДНОСТОРОННЕМ режиме. Отличает его от обоюдного счётом, а не верой. */
  oneWayWebSocketPairs(): number
  /** Сколько апгрейдов /ws/ui прокси увидел за всё время (считая придержанные и отвергнутые). */
  wsUpgradeCount(): number
  /** Моменты (Date.now) каждого апгрейда — по ним видно лестницу переподключения 1-2-4-8-10 с. */
  wsUpgradeTimes(): readonly number[]
  /** Сколько байт браузер протолкнул в чёрную дыру (все выброшены). Доказательство «в пустоту». */
  bytesSwallowed(): number
  /**
   * LC1.3: сколько байт прокси переложил СЕРВЕР → КЛИЕНТ за всё время (по всем парам, включая
   * односторонне разорванные). Растёт после одностороннего разрыва — этим доказывается, что
   * обратный поток жив, а не «замок ничего не заметил, потому что стенд убил всё».
   */
  bytesForwardedToClient(): number
  close(): Promise<void>
}

interface Pair {
  readonly client: Socket
  readonly upstream: Socket | null
  readonly isWebSocket: boolean
  /** LC1.3: было булево `dead`; теперь режим с явными именами (см. WsBreakMode). */
  brk: WsBreakMode
  closed: boolean
}

export function startWsBreakStand(aPort: number, aTargetPort: number): Promise<WsBreakStand> {
  let wsMode: WsUpgradeMode = "pass"
  let upgrades = 0
  let swallowed = 0
  let forwardedToClient = 0
  const upgradeTimes: number[] = []
  const pairs: Pair[] = []
  const held: { client: Socket; head: Buffer }[] = []

  /**
   * LC1.3: перевести все ЖИВЫЕ вебсокет-пары в заданный режим разрыва и вернуть их число. Тело
   * общее у обоюдного и одностороннего разрыва нарочно — так они не могут разъехаться в мелочах
   * (какие пары считаются живыми, что делать с уже разорванными), а различие остаётся ровно одно:
   * значение brk.
   */
  const breakLiveWebSockets = (aMode: Exclude<WsBreakMode, "none">): number => {
    let killed = 0
    for (const pair of pairs) {
      if (!pair.isWebSocket || pair.brk !== "none" || pair.closed) continue
      pair.brk = aMode
      killed += 1
    }
    return killed
  }

  const attach = (aClient: Socket, aHead: Buffer, aIsWebSocket: boolean): void => {
    const upstream = connect({ host: "127.0.0.1", port: aTargetPort })
    upstream.setNoDelay(true)
    const pair: Pair = { client: aClient, upstream, isWebSocket: aIsWebSocket, brk: "none", closed: false }
    pairs.push(pair)

    let ready = false
    const pending: Buffer[] = [aHead]
    upstream.on("connect", () => {
      ready = true
      for (const chunk of pending.splice(0)) upstream.write(chunk)
    })
    aClient.on("data", (aChunk: Buffer) => {
      // Направление КЛИЕНТ → СЕРВЕР мертво в ОБОИХ режимах разрыва — этим они и одинаковы.
      if (pair.brk !== "none") {
        // ВЫЧИТЫВАЕМ И ВЫБРАСЫВАЕМ: ядро продолжает подтверждать байты (ACK), у TCP браузера нет
        // ни одного признака беды. Наверх не уходит ничего.
        swallowed += aChunk.length
        return
      }
      if (ready) upstream.write(aChunk)
      else pending.push(aChunk)
    })
    upstream.on("data", (aChunk: Buffer) => {
      // А вот направление СЕРВЕР → КЛИЕНТ глушит только ОБОЮДНЫЙ разрыв. При одностороннем поток
      // течёт как обычно — и именно он гасит часы живости раньше срока (F-0049).
      if (pair.brk === "both") return
      forwardedToClient += aChunk.length
      aClient.write(aChunk)
    })
    // Закрытия НЕ пробрасываются на разорванной паре (в любом режиме): середина держит соединение
    // открытым с обеих сторон — ни клиент, ни сервер не узнают о беде.
    aClient.on("close", () => {
      pair.closed = true
      if (pair.brk === "none") upstream.destroy()
    })
    upstream.on("close", () => {
      if (pair.brk === "none") aClient.destroy()
    })
    aClient.on("error", () => undefined)
    upstream.on("error", () => undefined)
  }

  const server: Server = createServer((aClient: Socket) => {
    aClient.setNoDelay(true)
    aClient.on("error", () => undefined)
    let head = Buffer.alloc(0)
    let decided = false
    const onFirstData = (aChunk: Buffer): void => {
      if (decided) return
      head = Buffer.concat([head, aChunk])
      const end = head.indexOf("\r\n\r\n")
      if (end < 0 && head.length < 64 * 1024) return
      decided = true
      aClient.off("data", onFirstData)
      const text = head.subarray(0, Math.max(end, 0)).toString("latin1").toLowerCase()
      const isWsUpgrade = text.includes("upgrade: websocket") || text.includes("get /ws/ui")
      if (!isWsUpgrade) {
        attach(aClient, head, false)
        return
      }
      upgrades += 1
      upgradeTimes.push(Date.now())
      if (wsMode === "pass") {
        attach(aClient, head, true)
        return
      }
      if (wsMode === "refuse") {
        // Обрыв БЕЗ ответа: браузер получит error → close, и ws.ts запланирует переподключение.
        aClient.destroy()
        return
      }
      held.push({ client: aClient, head })
    }
    aClient.on("data", onFirstData)
  })

  return new Promise((aResolve, aReject) => {
    server.on("error", aReject)
    server.listen(aPort, "127.0.0.1", () => {
      aResolve({
        port: aPort,
        baseUrl: `http://127.0.0.1:${aPort}`,
        setWsUpgradeMode: (aMode: WsUpgradeMode) => {
          wsMode = aMode
          if (aMode !== "pass") return
          for (const entry of held.splice(0)) {
            if (!entry.client.destroyed) attach(entry.client, entry.head, true)
          }
        },
        // Одно тело на оба режима: рвутся они одинаково и различаются ровно значением brk.
        blackholeLiveWebSockets: () => breakLiveWebSockets("both"),
        blackholeLiveWebSocketsClientToServer: () => breakLiveWebSockets("client-to-server"),
        liveWebSocketPairs: () =>
          pairs.filter((aPair) => aPair.isWebSocket && aPair.brk === "none" && !aPair.closed).length,
        oneWayWebSocketPairs: () =>
          pairs.filter((aPair) => aPair.isWebSocket && aPair.brk === "client-to-server" && !aPair.closed).length,
        wsUpgradeCount: () => upgrades,
        wsUpgradeTimes: () => [...upgradeTimes],
        bytesSwallowed: () => swallowed,
        bytesForwardedToClient: () => forwardedToClient,
        close: async () => {
          for (const entry of held.splice(0)) entry.client.destroy()
          for (const pair of pairs) {
            pair.client.destroy()
            pair.upstream?.destroy()
          }
          await new Promise((aDone) => server.close(() => aDone(undefined)))
        },
      })
    })
  })
}

// ── лог сервера песочницы: срез по офсету, ТОЛЬКО завершённые строки ──────────────────────────
//
// Почему так, а не `tail`: файл дописывается прямо во время чтения, и обрезанный хвост теряется
// навсегда (урок T-48). Берём только то, что до последнего \n.

export function logSize(aPath: string): number {
  try {
    return statSync(aPath).size
  } catch {
    return 0
  }
}

export function logTail(aPath: string, aFrom: number): string[] {
  const size = logSize(aPath)
  if (size <= aFrom) return []
  const fd = openSync(aPath, "r")
  try {
    const buffer = Buffer.alloc(size - aFrom)
    readSync(fd, buffer, 0, buffer.length, aFrom)
    const text = buffer.toString("utf8")
    const lastNewline = text.lastIndexOf("\n")
    if (lastNewline < 0) return []
    return text.slice(0, lastNewline).split("\n").map((aLine) => aLine.replace(/\r$/u, ""))
  } finally {
    closeSync(fd)
  }
}

export const countLines = (aLines: readonly string[], aNeedle: string): number =>
  aLines.filter((aLine) => aLine.includes(aNeedle)).length
