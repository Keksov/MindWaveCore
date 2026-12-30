// GCY3.3 (gnauralcity, GCY-D34): ЖУРНАЛЬНЫЙ СЛЕД ui-diag.log ГЛАЗАМИ uitest — ОДНО МЕСТО, ГДЕ ОН
// ЛЕЖИТ, И ОТКАЗ ВМЕСТО ПУСТОТЫ.
//
// ЗАЧЕМ. Двадцать два файла uitest читали серверный след каждый по своему пути и каждый молча:
// `readFile(…).catch(() => "")`, `if (!existsSync(…)) return`. Нет файла — пустой след, и проверка,
// построенная на следе, проходила сама собой: «сторож не сработал», «тишина — значит, рендер
// закончился», «ложного полного нет». Переезд лога (GCY3.5: каталог диагностики станет параметром)
// сделал бы это молчание постоянным. И проверка «файл существует» его бы не поймала: прежний файл
// владельца так и остался бы лежать на старом месте, а читатели видели бы чужой, замерший след.
//
// ПОЭТОМУ ДВЕ ВЕЩИ.
//  1. Путь знает ОДИН объект — `uiDiagTrail` из sandbox.ts, рядом с `serverDir`; читатели берут
//     его оттуда и своих путей не строят. Переезд лога меняет путь в одной строке (GCY3.5 его не
//     сдвинул: каталог диагностики — параметр хоста, MindWave передаёт свой server/var, GCY-D26).
//     С GCY5.1 (GCY-D31) эта строка — `uiDiagPath` в hosts.ts, от каталога сервера хоста из реестра;
//     `uiDiagTrail` — след хоста процесса, раннер берёт след каждого теста по его хосту.
//  2. Песочница при КАЖДОМ старте доказывает проводку (`proveWired`): шлёт своему серверу
//     строку-метку через POST /api/ui-diag и ждёт её в этом файле. Не дождалась — песочница не
//     поднимается: сервер пишет след не туда, где его читают. После этого файл обязан существовать,
//     и все чтения — строгие: нет файла — отказ с объяснением, а не пустая строка.
// Терпимое чтение одно — отметка ДО действий (`size`): до первой записи файла может не быть вовсе
// (владелец чистит его руками), и это законный ноль.
//
// Метка — одна строка в общем `server/var/ui-diag.log` на старт песочницы (песочница и так делит его с
// владельцем, см. AGENTS.md). Её префикс не совпадает ни с одним образцом, по которым сценарии
// разбирают след (`server |`, `[journal]`, `TRIPWIRE`, `drag BEGIN`, `wav `, `chunk ` …).
//
// Модуль ЧИСТЫЙ (node:fs, node:crypto и fetch) и sandbox.ts не импортирует: его гоняет юнит
// `MindWaveCore/server/uitest-ui-diag-trail.test.ts` под bun, а sandbox.ts тянет за собой ворота
// консоли с playwright. Раннер uitest — node со strip-types: ни enum, ни parameter properties.
import { randomUUID } from "node:crypto"
import { open, stat } from "node:fs/promises"
import type { FileHandle } from "node:fs/promises"

export interface UiDiagTrail {
  /** Где лежит след. Единственное место, где uitest его знает. */
  readonly path: string
  /** Есть ли файл сейчас. */
  exists(): Promise<boolean>
  /** Отметка ДО действий: размер в байтах; файла ещё нет — 0 (его создаст первая запись). */
  size(): Promise<number>
  /** След целиком. Нет файла — отказ. */
  read(): Promise<Buffer>
  /** След целиком текстом. Нет файла — отказ. */
  readText(): Promise<string>
  /**
   * Срез от отметки `size()`. Файл короче отметки (его усекли или начали заново) — срез с начала,
   * как это делали все прежние читатели. Нет файла — отказ.
   */
  since(aOffset: number): Promise<Buffer>
  /**
   * Доказать, что сервер по адресу aBaseUrl пишет след именно в этот файл: строка-метка уходит через
   * POST /api/ui-diag и обязана появиться в файле за aTimeoutMs. Иначе — отказ.
   */
  proveWired(aBaseUrl: string, aTimeoutMs?: number): Promise<void>
}

/** Префикс строки-метки проводки (см. шапку: не совпадает с образцами сценариев). */
export const UI_DIAG_WIRING_MARK = "#uitest-trail-wiring"

const DEFAULT_WIRING_TIMEOUT_MS = 10_000
const WIRING_POLL_MS = 50

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

const isMissingFile = (aError: unknown): boolean =>
  typeof aError === "object" && aError !== null && (aError as { code?: unknown }).code === "ENOENT"

export function createUiDiagTrail(aPath: string): UiDiagTrail {
  const missing = (): Error =>
    new Error(
      `ui-diag.log не найден: ${aPath}. Песочница на старте проверяет, что её сервер пишет след именно ` +
        "сюда; файла нет после этого — значит, его удалили посреди прогона или след пишется в другое " +
        "место (лог переехал? GCY-D34). Это отказ, а не пустой след.",
    )

  /** Байты от aOffset до конца; файла нет — null (решает вызывающий). */
  const readFromIfPresent = async (aOffset: number): Promise<Buffer | null> => {
    let handle: FileHandle
    try {
      handle = await open(aPath, "r")
    } catch (error) {
      if (isMissingFile(error)) return null
      throw error
    }
    try {
      const { size } = await handle.stat()
      const from = aOffset <= size ? aOffset : 0
      const buffer = Buffer.alloc(size - from)
      let filled = 0
      while (filled < buffer.length) {
        const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, from + filled)
        if (bytesRead === 0) break
        filled += bytesRead
      }
      return buffer.subarray(0, filled)
    } finally {
      await handle.close()
    }
  }

  const readFrom = async (aOffset: number): Promise<Buffer> => {
    const buffer = await readFromIfPresent(aOffset)
    if (buffer === null) throw missing()
    return buffer
  }

  const size = async (): Promise<number> => {
    try {
      return (await stat(aPath)).size
    } catch (error) {
      if (isMissingFile(error)) return 0
      throw error
    }
  }

  const exists = async (): Promise<boolean> => {
    try {
      await stat(aPath)
      return true
    } catch (error) {
      if (isMissingFile(error)) return false
      throw error
    }
  }

  const proveWired = async (aBaseUrl: string, aTimeoutMs = DEFAULT_WIRING_TIMEOUT_MS): Promise<void> => {
    const nonce = randomUUID()
    const from = await size()
    let response: Response
    try {
      response = await fetch(`${aBaseUrl}/api/ui-diag`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lines: [`${UI_DIAG_WIRING_MARK} ${nonce}`] }),
      })
    } catch (error) {
      throw new Error(`след: POST ${aBaseUrl}/api/ui-diag не прошёл (${String(error)}) — проводку не проверить (GCY-D34)`)
    }
    await response.arrayBuffer().catch(() => undefined)
    if (!response.ok) {
      throw new Error(
        `след: POST ${aBaseUrl}/api/ui-diag → ${response.status}: сервер песочницы не принимает строки ` +
          "следа, читателям ui-diag.log читать нечего (GCY-D34)",
      )
    }
    const deadline = Date.now() + aTimeoutMs
    for (;;) {
      // Файла может ещё не быть: запись идёт после ответа ручки (ui-diag-log.ts, цепочка записей).
      const tail = await readFromIfPresent(from)
      if (tail !== null && tail.includes(nonce)) return
      if (Date.now() >= deadline) break
      await sleep(WIRING_POLL_MS)
    }
    throw new Error(
      `след не там, где его читают: сервер ${aBaseUrl} принял строку-метку, но за ${aTimeoutMs} мс она ` +
        `не появилась в ${aPath}. Сервер пишет ui-diag.log в другой файл — путь в uitest устарел ` +
        "(лог переехал?), и читатели следа видели бы чужой или пустой файл (GCY-D34).",
    )
  }

  return {
    path: aPath,
    exists,
    size,
    read: async () => await readFrom(0),
    readText: async () => (await readFrom(0)).toString("utf8"),
    since: async (aOffset) => await readFrom(aOffset),
    proveWired,
  }
}

/** Опрос следа по ходу сценария: каждый `take()` — только строки, завершённые после прошлого. */
export interface UiDiagCursor {
  /**
   * Завершённые строки, дописанные после прошлого вызова (первый вызов — все). Строка без `\n` на
   * конце ещё дописывается — она придёт следующим вызовом целиком, а не обрезком (T-48). Файл стал
   * короче отметки (его усекли или начали заново) — чтение с начала. Нет файла — отказ.
   */
  take(): Promise<string[]>
}

/**
 * F-0102: курсор по БАЙТОВОЙ отметке. Прежний опрос (`readText()` + `split` + счёт строк) на каждом
 * тике читал след целиком, а строки, которые сценарий оставлял себе, — срезы V8 — держали в памяти
 * весь текст тика: на логе 22 МБ +44 МБ кучи на каждую удержанную строку, процесс сценария до 1,1 ГБ
 * и падение 0xC0000409 у машины с исчерпанным commit. Здесь каждый тик читает только новые байты, и
 * удержанная строка держит лишь их.
 */
export function createUiDiagCursor(aTrail: UiDiagTrail): UiDiagCursor {
  let mark = 0
  const NEWLINE = 0x0a
  return {
    take: async () => {
      if ((await aTrail.size()) < mark) mark = 0
      const fresh = await aTrail.since(mark)
      const end = fresh.lastIndexOf(NEWLINE) + 1
      if (end === 0) return []
      mark += end
      const lines = fresh.subarray(0, end).toString("utf8").split("\n")
      lines.pop() // пустой хвост после завершающего \n
      return lines
    },
  }
}

/**
 * Идёт ли рендер по следу: скармливать каждую порцию НОВЫХ строк. Рендер пишет строку в начале и в конце, а между ними
 * молчит — на медленной машине дольше, чем сценарии ждут тишины, и правка приходилась на ещё не нарисованный файл (LMX7.6).
 */
export function createRenderWatch(): (aLines: readonly string[]) => boolean {
  const live = new Set<string>()
  return (aLines) => {
    for (const line of aLines) {
      const started = /server \| render процесс pid=(\d+)/u.exec(line)?.[1]
      const ended = /server \| render (?:завершён|ОБОРВАН|ОСТАНОВЛЕН).* pid=(\d+)/u.exec(line)?.[1]
      if (started !== undefined) live.add(started)
      if (ended !== undefined) live.delete(ended)
    }
    return live.size > 0
  }
}
