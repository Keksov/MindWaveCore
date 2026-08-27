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
  /** Сколько вебсокет-пар ещё перекладывают байты. Ноль = канал действительно мёртв. */
  liveWebSocketPairs(): number
  /** Сколько апгрейдов /ws/ui прокси увидел за всё время (считая придержанные и отвергнутые). */
  wsUpgradeCount(): number
  /** Моменты (Date.now) каждого апгрейда — по ним видно лестницу переподключения 1-2-4-8-10 с. */
  wsUpgradeTimes(): readonly number[]
  /** Сколько байт браузер протолкнул в чёрную дыру (все выброшены). Доказательство «в пустоту». */
  bytesSwallowed(): number
  close(): Promise<void>
}

interface Pair {
  readonly client: Socket
  readonly upstream: Socket | null
  readonly isWebSocket: boolean
  dead: boolean
  closed: boolean
}

export function startWsBreakStand(aPort: number, aTargetPort: number): Promise<WsBreakStand> {
  let wsMode: WsUpgradeMode = "pass"
  let upgrades = 0
  let swallowed = 0
  const upgradeTimes: number[] = []
  const pairs: Pair[] = []
  const held: { client: Socket; head: Buffer }[] = []

  const attach = (aClient: Socket, aHead: Buffer, aIsWebSocket: boolean): void => {
    const upstream = connect({ host: "127.0.0.1", port: aTargetPort })
    upstream.setNoDelay(true)
    const pair: Pair = { client: aClient, upstream, isWebSocket: aIsWebSocket, dead: false, closed: false }
    pairs.push(pair)

    let ready = false
    const pending: Buffer[] = [aHead]
    upstream.on("connect", () => {
      ready = true
      for (const chunk of pending.splice(0)) upstream.write(chunk)
    })
    aClient.on("data", (aChunk: Buffer) => {
      if (pair.dead) {
        // ВЫЧИТЫВАЕМ И ВЫБРАСЫВАЕМ: ядро продолжает подтверждать байты (ACK), у TCP браузера нет
        // ни одного признака беды. Наверх не уходит ничего.
        swallowed += aChunk.length
        return
      }
      if (ready) upstream.write(aChunk)
      else pending.push(aChunk)
    })
    upstream.on("data", (aChunk: Buffer) => {
      if (pair.dead) return
      aClient.write(aChunk)
    })
    // Закрытия НЕ пробрасываются на мёртвой паре: середина держит соединение открытым с обеих
    // сторон — ни клиент, ни сервер не узнают о беде.
    aClient.on("close", () => {
      pair.closed = true
      if (!pair.dead) upstream.destroy()
    })
    upstream.on("close", () => {
      if (!pair.dead) aClient.destroy()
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
        blackholeLiveWebSockets: () => {
          let killed = 0
          for (const pair of pairs) {
            if (!pair.isWebSocket || pair.dead || pair.closed) continue
            pair.dead = true
            killed += 1
          }
          return killed
        },
        liveWebSocketPairs: () =>
          pairs.filter((aPair) => aPair.isWebSocket && !aPair.dead && !aPair.closed).length,
        wsUpgradeCount: () => upgrades,
        wsUpgradeTimes: () => [...upgradeTimes],
        bytesSwallowed: () => swallowed,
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
