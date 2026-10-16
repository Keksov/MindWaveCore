// F-0042, ПУТЬ 5 (SSW0): стоп, пришедший ДО вызова audioSession.start(), обязан отменить запуск.
//
// Почему замок живёт ЗДЕСЬ, а не в GnauralCore. Дыра открывается в MindWaveCore: обработчик
// сообщения делает один-два `await` (prepareAlpha/SleepSchedule, getAudioAccessRoots, Bun.write)
// ДО того, как позовёт session.start(). Отмена «поколением» внутри GnauralSession берёт снимок в
// момент вызова start() — то есть уже ПОСЛЕ окна, когда stop() поколение поднял. Замок в
// GnauralCore этот путь не увидит никогда: он начинается с session.start().
//
// Поэтому здесь идёт настоящий handleUiMessage и настоящий createGnauralSession. Подменён РОВНО
// ОДИН кирпич — Bun.spawn: вместо Gnaural.exe отдаётся заглушка процесса, которая записывает всё,
// что ей пишут в stdin. Ширину окна на живой машине мерил агент E: 0.14..0.66 мс тёплое,
// 2.1..4.0 мс холодное, и до 5000..8000 мс, если подключена НЕДОСТУПНАЯ сетевая буква диска
// (listRoots делает stat по всем 26 буквам и платит за самую медленную SMB-таймаутом).
//
// GCY3.7 (план gnauralcity, GCY-D25): ветка `audio_start` переехала в ws-часть серверного модуля
// GnauralCore (`GnauralCore/server/server-ws.ts`), ЭЭГ-режимы остались у хоста. Замок поэтому идёт через
// НАСТОЯЩИЙ каркас (`createHostWebSocket`, HostKitCore) с теми же двумя обработчиками, что и в сервере:
// модулем хоста без заявки (`handleUiMessage`) и ws-частью модуля с заявкой (`createGnauralWsHandler`),
// и реплей подписан на команды транспорта тем же `subscribeReplayToTransportCommands`, что и в server.ts.
// Окно каждого входа — там, где его код: `audio_start` — в модуле, ЭЭГ — в хосте; стережёт замок оба,
// плюс то, что каркас не вставил своего `await` перед модулем. Входы `bodymonitor_request_*` удалены в
// GCY3.7 вместе с мёртвой веткой (GCY-D35).
//
// SSW-D5: два факта проверяются РАЗДЕЛЬНО —
//   (а) что реально ушло ДВИЖКУ  — по строкам, записанным в stdin заглушки;
//   (б) что опубликовано КЛИЕНТУ — по потоку onEvent.
// Статусы сессии как «реальность» не годятся: до починки клиенту публиковался idle, а движок при
// этом получал load и уезжал в playing.
import { copyFile, mkdtemp, rm } from "node:fs/promises"
import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import { handleUiMessage, type UiWsContext } from "./ui-ws-handler"
import { createReplayAudioControl, subscribeReplayToTransportCommands } from "./replay-audio-control"
// GCY3.7: ws-часть модуля собирается здесь отдельно — поднимать весь модуль в наборе хоста значило бы
// трогать общий каталог диагностики и файловый браузер. С GCY4.1 сессия и ws-часть — из тестового входа
// компонента по имени пакета (`@gnauralcore/server/testing`, GCY-D14), а не глубоким путём.
import {
  createGnauralSession,
  createGnauralWsHandler,
  createTransportCommandHub,
  type GnauralSession,
} from "@gnauralcore/server/testing"
import { createHostWebSocket } from "../../HostKitCore/server/start"

const ALPHA_BASE_SCHEDULE = resolve(
  import.meta.dir, "..", "..", "BodyMonitorCore", "server", "etc", "alpha-relaxation.gnaural",
)
const SLEEP_BASE_SCHEDULE = resolve(
  import.meta.dir, "..", "..", "BodyMonitorCore", "server", "etc", "sleep-drowse.gnaural",
)

interface EngineCommand {
  readonly cmd: string
  readonly file?: string
}

/** Заглушка процесса: всё, что ей пишут в stdin, оседает в aSink. Больше она ничего не делает. */
const createStubProcess = (aSink: string[], aExitedNever: Promise<number>): unknown => {
  const decoder = new TextDecoder()
  const closedStream = (): ReadableStream<Uint8Array> =>
    new ReadableStream({ start: (aController) => { aController.close() } })

  return {
    exitCode: null,
    pid: 424242,
    stdin: {
      write: (aBytes: Uint8Array): number => {
        aSink.push(decoder.decode(aBytes).trim())
        return aBytes.length
      },
      end: (): void => {},
      flush: (): void => {},
    },
    stdout: closedStream(),
    stderr: closedStream(),
    exited: aExitedNever,
    kill: (): void => {},
  }
}

interface Harness {
  readonly session: GnauralSession
  /** GCY3.7: ws-обработчик каркаса с модулем хоста и ws-частью модуля GnauralCore — как в server.ts. */
  readonly ws: ReturnType<typeof createHostWebSocket>
  readonly socket: unknown
  /** (а) что ушло движку */
  readonly engineCommands: () => readonly EngineCommand[]
  /** (б) что опубликовано клиенту: только смены транспорта */
  readonly publishedStates: () => readonly string[]
  /** ошибки, доехавшие до сокета — зелень «файл не разрешён» ловится именно тут */
  readonly socketErrors: () => readonly string[]
  readonly spawnCount: () => number
}

let tempRoot = ""
let canaryFile = ""
let racedFile = ""
let realSpawn: typeof Bun.spawn
let stdinLines: string[] = []
let spawnCalls = 0

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), "mw-audio-start-cancel-"))
  canaryFile = join(tempRoot, "canary.gnaural")
  racedFile = join(tempRoot, "raced.gnaural")
  await copyFile(ALPHA_BASE_SCHEDULE, canaryFile)
  await copyFile(SLEEP_BASE_SCHEDULE, racedFile)

  stdinLines = []
  spawnCalls = 0
  realSpawn = Bun.spawn
  ;(Bun as unknown as { spawn: unknown }).spawn = ((): unknown => {
    spawnCalls += 1
    return createStubProcess(stdinLines, new Promise<number>(() => {}))
  }) as unknown
})

afterEach(async () => {
  ;(Bun as unknown as { spawn: unknown }).spawn = realSpawn
  await rm(tempRoot, { recursive: true, force: true })
})

const createHarness = (): Harness => {
  const published: string[] = []
  const errors: string[] = []

  const session = createGnauralSession(process.cwd(), {
    onEvent: (aEvent) => {
      if (aEvent.type === "audio_status") {
        published.push(aEvent.transportState)
        return
      }
      if (aEvent.type === "audio_error") {
        errors.push(aEvent.message)
      }
    },
  })

  const socket = {
    data: { kind: "ui", clientIp: "127.0.0.1" },
    send: (aText: string): void => {
      try {
        const parsed = JSON.parse(aText) as { type?: string; message?: string }
        if (parsed.type === "audio_error" || parsed.type === "bodymonitor_error") {
          errors.push(`${parsed.type}: ${parsed.message ?? ""}`)
        }
      } catch {
        errors.push(`не-JSON в сокет: ${aText}`)
      }
    },
    subscribe: (): void => {},
  }

  // Настоящий getAudioAccessRoots ходит в listRoots() (26 stat по буквам дисков) — здесь он
  // подменён детерминированным списком: тест про окно отмены, а не про перебор дисков.
  const getAudioAccessRoots = async (): Promise<readonly string[]> => [tempRoot]
  // RTC3.1 (replay-temp-cleanup, F-0044): шесть пользовательских веток транспорта отпускают
  // временный файл реплея, поэтому в стенде обязан лежать НАСТОЯЩИЙ модуль — иначе стенд
  // проверял бы отмену запуска на обработчике, который падает на первой же строке. Каталог свой,
  // не %TEMP%: этому набору реплей не нужен, и класть что-либо в общий %TEMP% ему незачем.
  // GCY3.7: ветки audio_start/audio_stop отпускают его через подписку на команды транспорта модуля.
  const replayAudioControl = createReplayAudioControl({
    getSession: () => session,
    getAccessRoots: getAudioAccessRoots,
    tempDir: tempRoot,
  })
  const transportCommands = createTransportCommandHub()
  subscribeReplayToTransportCommands({ onTransportCommand: transportCommands.subscribe }, replayAudioControl)

  const context = {
    audioSession: session,
    archiveStore: null,
    getAudioAccessRoots,
    replayManager: null,
    replayAudioControl,
    replayPublisher: null,
  } as unknown as UiWsContext

  const gnauralWs = createGnauralWsHandler({
    audioSession: session,
    getAudioAccessRoots,
    scheduleWatcher: { watch: (): void => {}, unwatch: (): void => {} },
    spectrogramWavCache: null as never,
    spectrogramTileCacheDir: "",
    spectrogramChunkCacheDir: "",
    projectVoiceMuteMap: async (): Promise<ReadonlyMap<number, boolean>> => new Map(),
    projectTempDir: async (): Promise<string | null> => null,
    fallbackDurationSec: () => null,
    emitTransportCommand: transportCommands.emit,
  })

  // Порядок и форма — как в server.ts: модуль хоста без заявки, затем ws-часть модуля GnauralCore.
  const ws = createHostWebSocket([
    { name: "mindwave", ws: { message: (aSocket, aText) => handleUiMessage(aSocket, null as never, aText, context) } },
    { name: "gnaural", ws: gnauralWs },
  ])

  return {
    session,
    ws,
    socket,
    engineCommands: () => stdinLines.map((aLine): EngineCommand => {
      try {
        return JSON.parse(aLine) as EngineCommand
      } catch {
        return { cmd: `не-JSON: ${aLine}` }
      }
    }),
    publishedStates: () => [...published],
    socketErrors: () => [...errors],
    spawnCount: () => spawnCalls,
  }
}

const send = (aHarness: Harness, aMessage: Record<string, unknown>): Promise<void> =>
  Promise.resolve(aHarness.ws.message(aHarness.socket as never, JSON.stringify(aMessage)))

/** Прокачка микрозадач: очередь записи в stdin — цепочка промисов без единого таймера. */
const drainMicrotasks = async (aRounds = 50): Promise<void> => {
  for (let index = 0; index < aRounds; index += 1) {
    await Promise.resolve()
  }
}

/**
 * Ждём УСЛОВИЯ, а не времени. Срок здесь — не барьер, а способ упасть с внятным текстом:
 * фиксированная пауза в роли барьера уже родила в этом контуре ложную находку.
 */
const waitUntil = async (aLabel: string, aCondition: () => boolean, aTimeoutMs = 3000): Promise<void> => {
  const startedAtMs = Date.now()
  while (!aCondition()) {
    if (Date.now() - startedAtMs > aTimeoutMs) {
      throw new Error(`условие так и не наступило за ${aTimeoutMs} мс: ${aLabel}`)
    }
    await new Promise((aResolve) => { setTimeout(aResolve, 1) })
  }
}

interface EntryPoint {
  readonly label: string
  /** Ленивое: пути к файлам рождаются в beforeEach, а список входов строится раньше — при регистрации. */
  readonly start: () => Record<string, unknown>
  readonly stop: Record<string, unknown>
  /** Файл, который движок обязан получить в `load`, когда запуск НЕ отменяли. */
  readonly expectedLoadFile: () => string
}

const entryPoints = (): readonly EntryPoint[] => [
  {
    label: "audio_start (обычная кнопка «Пуск»)",
    start: () => ({ type: "audio_start", filePath: racedFile }),
    stop: { type: "audio_stop" },
    expectedLoadFile: () => resolve(racedFile),
  },
  {
    label: "audio_alpha_relaxation_start",
    start: () => ({ type: "audio_alpha_relaxation_start", durationMin: 1 }),
    stop: { type: "audio_alpha_relaxation_stop" },
    expectedLoadFile: () => ALPHA_BASE_SCHEDULE,
  },
  {
    label: "audio_sleep_drowse_start",
    start: () => ({ type: "audio_sleep_drowse_start", durationMin: 1 }),
    stop: { type: "audio_sleep_drowse_stop" },
    expectedLoadFile: () => SLEEP_BASE_SCHEDULE,
  },
  // GCY3.7 (GCY-D25, GCY-D35): входы `bodymonitor_request_alpha_relaxation_*`/`_sleep_drowse_*` ушли
  // вместе с мёртвой веткой хоста и её типами — клиента у них не было ни в одном репо.
]

describe("F-0042 путь 5: стоп в окне ПЕРЕД start()", () => {
  test("исходные файлы расписаний на месте (иначе весь набор зеленел бы вхолостую)", () => {
    expect(existsSync(ALPHA_BASE_SCHEDULE)).toBe(true)
    expect(existsSync(SLEEP_BASE_SCHEDULE)).toBe(true)
    expect(existsSync(canaryFile)).toBe(true)
    expect(existsSync(racedFile)).toBe(true)
  })

  for (const entryPoint of entryPoints()) {
    // ПОЛОЖИТЕЛЬНЫЙ КОНТРОЛЬ. Он и есть доказательство, что ожидаемое состояние ЛОЖНО до гонки:
    // тот же вход, тот же файл, те же корни, та же заглушка — и движок получает `load`, а клиент
    // видит `loading`. Без него «движку ничего не ушло» могло бы означать что угодно: файла нет,
    // корень не разрешился, заглушка мертва, обработчик вообще не дошёл до аудио-ветки.
    test(`контроль: ${entryPoint.label} БЕЗ гонки доводит запуск до движка`, async () => {
      const harness = createHarness()

      await send(harness, entryPoint.start())
      await waitUntil("движок получил `load`", () =>
        harness.engineCommands().some((aCommand) => aCommand.cmd === "load"))

      expect(harness.spawnCount()).toBe(1)
      expect(harness.engineCommands()[0]).toEqual({ cmd: "load", file: entryPoint.expectedLoadFile() })
      expect(harness.publishedStates()).toContain("loading")
      expect(harness.socketErrors()).toEqual([])

      // и стоп, пришедший ПОСЛЕ окна, доезжает до движка — это ветка, которая работала всегда
      await send(harness, entryPoint.stop)
      await waitUntil("движок получил `stop`", () =>
        harness.engineCommands().some((aCommand) => aCommand.cmd === "stop"))
    })

    // ЗАМОК.
    test(`${entryPoint.label}: стоп в том же тике отменяет запуск целиком`, async () => {
      const harness = createHarness()

      // Bun не ждёт возврата промиса из websocket.message: второе сообщение обрабатывается, пока
      // первое висит на await. Моделируем ровно это — пуск НЕ await-им, стоп шлём в том же тике.
      const startPromise = send(harness, entryPoint.start())
      const stopPromise = send(harness, entryPoint.stop)

      // Барьер — завершение самих обработчиков, а не выдуманная пауза. К моменту, когда промис
      // пуска разрешился, старая (дырявая) сборка уже поставила `load` в очередь записи; прокачка
      // микрозадач её дописывает.
      await Promise.allSettled([startPromise, stopPromise])
      await drainMicrotasks()

      const engineAfterRace = harness.engineCommands()
      const publishedAfterRace = harness.publishedStates()

      // (а) движку не ушло НИЧЕГО
      expect(engineAfterRace).toEqual([])
      // (б) клиенту не объявляли ни загрузку, ни воспроизведение
      expect(publishedAfterRace).not.toContain("loading")
      expect(publishedAfterRace).not.toContain("playing")
      expect(harness.session.getStatus().transportState).toBe("idle")
      // зелень не может быть куплена отказом: «файл не разрешён», «нет процесса» и т.п. — ошибка
      expect(harness.socketErrors()).toEqual([])

      // ВТОРОЙ БАРЬЕР, тоже по условию. Отменённый запуск мог бы дописать `load` позже — поэтому
      // после гонки посылаем заведомо исправный пуск другого файла («канарейку») и ждём, пока до
      // движка дойдёт хоть что-нибудь. Очередь записи в stdin — FIFO, так что проглоченный `load`
      // не может опоздать за канарейкой. Если ПЕРВОЕ, что движок увидел за всю жизнь сессии, —
      // это канарейка, значит отменённый запуск не дошёл до него ни раньше, ни позже.
      void send(harness, { type: "audio_start", filePath: canaryFile })
      await waitUntil("движок получил хоть одну команду после гонки", () =>
        harness.engineCommands().length > 0)

      expect(harness.engineCommands()[0]).toEqual({ cmd: "load", file: resolve(canaryFile) })
    })

    // Отменённый запуск не должен и ПОРОЖДАТЬ движок: живой Gnaural.exe без единой команды — это
    // тот самый «сам ушёл в loading и дальше в playing», который видел владелец.
    test(`${entryPoint.label}: отменённый запуск не поднимает Gnaural.exe`, async () => {
      const harness = createHarness()

      const startPromise = send(harness, entryPoint.start())
      const stopPromise = send(harness, entryPoint.stop)
      await Promise.allSettled([startPromise, stopPromise])
      await drainMicrotasks()

      expect(harness.spawnCount()).toBe(0)
    })
  }
})
