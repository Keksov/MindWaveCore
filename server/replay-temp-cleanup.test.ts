// RTC3.2 + RTC4.1 (план replay-temp-cleanup) — ВРЕМЕННЫЙ ФАЙЛ РЕПЛЕЯ, ПОСТОЯННЫЙ СТОРОЖ.
//
// Здесь два набора, и они стерегут разное:
//   RTC3.2 — граница стартовой уборки сирот (порог суток, RTC-D4);
//   RTC4.1 — сама починка F-0044 (RTC-D5б): пользовательские жесты транспорта убирают временный
//            файл реплея, и при этом не ломают следующий законный запуск реплея.
//
// ПОЧЕМУ ЭТО ЖИВЁТ В ЮНИТАХ, А НЕ ТОЛЬКО В СЦЕНАРИИ uitest. Сценарий-замок запускают руками. Урок
// F-0012: проверка, не входящая в команду, которую человек действительно набирает, не работает
// вовсе. Этот файл подхватывается штатным `bun run test` без всяких флагов.
import { copyFile, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises"
import { existsSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import {
  createReplayAudioControl,
  REPLAY_TEMP_FILE_PREFIX,
  ORPHAN_REPLAY_TEMP_MS,
  sweepOrphanReplayTempFiles,
  type ReplayAudioControl,
} from "./replay-audio-control"
import { handleUiMessage, type UiWsContext } from "./ui-ws-handler"
// GCY3.7 (план gnauralcity, GCY-D25): ветки audio_start/audio_stop — ws-часть модуля GnauralCore, реплей
// отпускает файл по её командам транспорта. Стенд — настоящий каркас с обоими обработчиками, как в server.ts.
// С GCY4.1 поддельный движок и ws-часть — из тестового входа компонента по имени пакета
// (`@gnauralcore/server/testing`, GCY-D14), а не глубоким путём.
import {
  createGnauralWsHandler,
  createTransportCommandHub,
  makeHarness,
  restoreInstalledEngine,
  type Harness,
} from "@gnauralcore/server/testing"
import { createHostWebSocket } from "../../HostKitCore/server/start"
import { subscribeReplayToTransportCommands } from "./replay-audio-control"

// ────────────────────────────────────────────────────────────────────────────────────────────────
// RTC3.2 (RTC-D4) — СТАРТОВАЯ УБОРКА СИРОТ.
//
// Уборка ходит по НАСТОЯЩЕМУ %TEMP%, который песочница uitest делит с живым приложением владельца.
// Поэтому её граница проверяется здесь, на подложенных файлах разного возраста в СВОЁМ каталоге, а
// не наблюдением за общим %TEMP%: там ответ зависел бы от того, что в эту минуту делает кто-то
// другой.
describe("RTC3.2 (RTC-D4): стартовая уборка сирот реплея", () => {
  let sweepRoot = ""
  const HOUR_MS = 60 * 60 * 1000

  /** Кладёт файл и переводит ему mtime на aAgeMs назад. */
  const putFile = async (aName: string, aAgeMs: number, aContent = "x"): Promise<string> => {
    const path = join(sweepRoot, aName)
    await writeFile(path, aContent, "utf8")
    const when = new Date(Date.now() - aAgeMs)
    await utimes(path, when, when)
    return path
  }

  beforeEach(async () => {
    sweepRoot = await mkdtemp(join(tmpdir(), "mw-replay-temp-sweep-"))
  })

  afterEach(async () => {
    await rm(sweepRoot, { recursive: true, force: true })
  })

  test("сирота старше суток убирается, свежий файл того же вида остаётся", async () => {
    const orphan = await putFile("mindwave-gnaural-replay-11111111-1111-4111-8111-111111111111.gnaural", 25 * HOUR_MS, "старый")
    const fresh = await putFile("mindwave-gnaural-replay-22222222-2222-4222-8222-222222222222.gnaural", 0, "свежий")

    const swept = await sweepOrphanReplayTempFiles(sweepRoot, Date.now())

    expect(swept.removed).toBe(1)
    expect(swept.freedBytes).toBeGreaterThan(0)
    expect(existsSync(orphan)).toBe(false)
    // ГЛАВНОЕ: файл, который мог бы играть прямо сейчас у владельца или в параллельном прогоне, цел.
    expect(existsSync(fresh)).toBe(true)
  })

  test("чужие файлы не трогаются, даже когда они старые и лежат рядом", async () => {
    const foreignPrefix = await putFile("some-other-tool-temp.gnaural", 300 * HOUR_MS)
    const nearMiss = await putFile("mindwave-gnaural-replay-.gnaural", 300 * HOUR_MS)
    const wrongExt = await putFile("mindwave-gnaural-replay-33333333-3333-4333-8333-333333333333.txt", 300 * HOUR_MS)
    const ours = await putFile("mindwave-gnaural-replay-44444444-4444-4444-8444-444444444444.gnaural", 300 * HOUR_MS)

    const swept = await sweepOrphanReplayTempFiles(sweepRoot, Date.now())

    expect(swept.removed).toBe(1)
    expect(existsSync(ours)).toBe(false)
    expect(existsSync(foreignPrefix)).toBe(true)
    expect(existsSync(nearMiss)).toBe(true)
    expect(existsSync(wrongExt)).toBe(true)
  })

  test("порог — ровно сутки: файл чуть моложе остаётся, чуть старше уходит", async () => {
    const justUnder = await putFile("mindwave-gnaural-replay-55555555-5555-4555-8555-555555555555.gnaural", ORPHAN_REPLAY_TEMP_MS - 2 * HOUR_MS)
    const justOver = await putFile("mindwave-gnaural-replay-66666666-6666-4666-8666-666666666666.gnaural", ORPHAN_REPLAY_TEMP_MS + 2 * HOUR_MS)

    await sweepOrphanReplayTempFiles(sweepRoot, Date.now())

    expect(existsSync(justUnder)).toBe(true)
    expect(existsSync(justOver)).toBe(false)
  })

  test("отсутствующий каталог — не ошибка, а ноль убранного", async () => {
    const swept = await sweepOrphanReplayTempFiles(join(sweepRoot, "нет-такого"), Date.now())
    expect(swept).toEqual({ removed: 0, freedBytes: 0 })
  })
})

// ────────────────────────────────────────────────────────────────────────────────────────────────
// RTC4.1 (RTC-D5б) — ПОСТОЯННЫЙ СТОРОЖ ПОЧИНКИ F-0044.
//
// СТЕНД. Настоящий `handleUiMessage`, настоящая `GnauralSession`, настоящий
// `createReplayAudioControl`; с GCY3.7 — ещё настоящий каркас (`createHostWebSocket`) и ws-часть модуля
// GnauralCore (`createGnauralWsHandler`), а реплей подписан на её команды транспорта тем же
// `subscribeReplayToTransportCommands`, что и в server.ts. Подменён РОВНО ОДИН шов — `Bun.spawn`, и не своей заглушкой, а общей
// оснасткой `gnaural-fake-engine` (SRK-D4: переиспользуя стенд, переиспользуешь и его гарантии).
//
// ПОЧЕМУ ИМЕННО ОНА, А НЕ ПРОСТАЯ ЗАГЛУШКА. Своя заглушка, которая только записывает stdin и
// никогда не отвечает, СТРУКТУРНО не умеет воспроизвести половину этих случаев: запуск поверх
// играющего движка сессия делает перезапуском — шлёт `stop` и ЖДЁТ подтверждения, чтобы дослать
// `load`. На немой заглушке второй запуск не доезжает до движка никогда, и замок «следующий запуск
// реплея жив» зеленел бы или краснел по причине, к находке отношения не имеющей. Проверено
// прогоном: первая редакция этого набора падала по сроку именно там.
//
// Временный каталог здесь СВОЙ, не %TEMP%: набор не имеет права ни класть, ни удалять что-либо в
// общем каталоге, который делят живое приложение владельца и параллельные прогоны.
const ALPHA_BASE_SCHEDULE = resolve(
  import.meta.dir, "..", "..", "BodyMonitorCore", "server", "etc", "alpha-relaxation.gnaural",
)

describe("RTC4.1 (RTC-D5б): временный файл реплея и пользовательские жесты транспорта", () => {
  let workRoot = ""
  let userFile = ""
  /** Содержимое «архивной записи» — то, что реплей выливает во временный файл. */
  let archivedContent = ""

  let harness: Harness
  let control: ReplayAudioControl
  let ws: ReturnType<typeof createHostWebSocket>
  let socketErrors: string[] = []

  const socket = {
    data: { kind: "ui", clientIp: "127.0.0.1" },
    send: (aText: string): void => {
      try {
        const parsed = JSON.parse(aText) as { type?: string; message?: string }
        if (parsed.type === "audio_error" || parsed.type === "bodymonitor_error") {
          socketErrors.push(`${parsed.type}: ${parsed.message ?? ""}`)
        }
      } catch {
        socketErrors.push(`не-JSON в сокет: ${aText}`)
      }
    },
    subscribe: (): void => {},
  }

  beforeEach(async () => {
    workRoot = await mkdtemp(join(tmpdir(), "mw-replay-temp-unit-"))
    userFile = join(workRoot, "user.gnaural")
    await copyFile(ALPHA_BASE_SCHEDULE, userFile)
    archivedContent = readFileSync(ALPHA_BASE_SCHEDULE, "utf8")

    socketErrors = []
    harness = makeHarness()
    // Ворота подтверждений открыты: движок отвечает на всё сразу. Окна «движок ещё думает» — предмет
    // замков F-0042/F-0046, а не этого; здесь нужен движок, который ведёт себя как настоящий.
    harness.engine.openAckGate()

    control = createReplayAudioControl({
      getSession: () => harness.session,
      getAccessRoots: async (): Promise<readonly string[]> => [workRoot],
      tempDir: workRoot,
    })
    const transportCommands = createTransportCommandHub()
    subscribeReplayToTransportCommands({ onTransportCommand: transportCommands.subscribe }, control)
    const context = {
      audioSession: harness.session,
      archiveStore: null,
      getAudioAccessRoots: async (): Promise<readonly string[]> => [workRoot],
      replayManager: null,
      replayAudioControl: control,
      replayPublisher: null,
    } as unknown as UiWsContext
    const gnauralWs = createGnauralWsHandler({
      audioSession: harness.session,
      getAudioAccessRoots: async (): Promise<readonly string[]> => [workRoot],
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
    ws = createHostWebSocket([
      { name: "mindwave", ws: { message: (aSocket, aText) => handleUiMessage(aSocket, null as never, aText, context) } },
      { name: "gnaural", ws: gnauralWs },
    ])
  })

  afterEach(async () => {
    restoreInstalledEngine()
    await rm(workRoot, { recursive: true, force: true })
  })

  const send = (aMessage: Record<string, unknown>): Promise<void> =>
    Promise.resolve(ws.message(socket as never, JSON.stringify(aMessage)))

  const loadCount = (): number => harness.engine.commands().filter((aCommand) => aCommand === "load").length

  const replayTempFiles = async (): Promise<string[]> =>
    (await readdir(workRoot)).filter((aName) => aName.startsWith(REPLAY_TEMP_FILE_PREFIX))

  /** Ждём УСЛОВИЯ, а не времени; срок — только чтобы упасть с внятным текстом. */
  const waitUntil = async (aLabel: string, aCondition: () => Promise<boolean>, aTimeoutMs = 5000): Promise<void> => {
    const startedAtMs = Date.now()
    while (!(await aCondition())) {
      if (Date.now() - startedAtMs > aTimeoutMs) {
        throw new Error(`условие так и не наступило за ${aTimeoutMs} мс: ${aLabel}`)
      }
      await new Promise((aResolve) => { setTimeout(aResolve, 2) })
    }
  }

  /**
   * Запуск реплея ровно тем вызовом, которым его делает createLogReplayManager, — и ожидание, пока
   * запуск ДОЙДЁТ ДО ДВИЖКА. Ждать обязательно: пока запуск висит в окне двух await, работают ветки
   * отмены F-0042, и стоп, попавший туда, убрал бы файл даже на дефектном коде. Замок обязан
   * стеречь случай находки, а не соседний.
   */
  const startReplayAudioAndWaitForEngine = async (): Promise<string> => {
    const loadsBefore = loadCount()
    const namesBefore = new Set(await replayTempFiles())
    control.start(archivedContent, 0)
    await waitUntil("временный файл реплея записан", async () =>
      (await replayTempFiles()).some((aName) => !namesBefore.has(aName)))
    await waitUntil("движок получил `load` реплея", async () => loadCount() > loadsBefore)
    const fresh = (await replayTempFiles()).filter((aName) => !namesBefore.has(aName))
    return fresh[fresh.length - 1] as string
  }

  // (а) СЛУЧАЙ САМОЙ НАХОДКИ F-0044.
  test("audio_stop через настоящий каркас (ws модуля → подписка реплея) сносит временный файл играющего реплея", async () => {
    const tempName = await startReplayAudioAndWaitForEngine()
    expect(existsSync(join(workRoot, tempName))).toBe(true)

    await send({ type: "audio_stop" })

    await waitUntil("временный файл реплея снесён", async () => !existsSync(join(workRoot, tempName)))
    // Стоп при этом остаётся стопом: ветка по-прежнему останавливает сессию.
    await waitUntil("движок получил `stop`", async () => harness.engine.commands().includes("stop"))
    expect(socketErrors).toEqual([])
  })

  // (а') Остальные пять веток — правило одно на все пути смены транспорта.
  for (const stopLike of [
    { label: "audio_alpha_relaxation_stop", message: (): Record<string, unknown> => ({ type: "audio_alpha_relaxation_stop" }) },
    { label: "audio_sleep_drowse_stop", message: (): Record<string, unknown> => ({ type: "audio_sleep_drowse_stop" }) },
  ]) {
    test(`${stopLike.label} тоже сносит временный файл реплея`, async () => {
      const tempName = await startReplayAudioAndWaitForEngine()
      await send(stopLike.message())
      await waitUntil("временный файл реплея снесён", async () => !existsSync(join(workRoot, tempName)))
    })
  }

  for (const startLike of [
    { label: "audio_start (пользователь запустил свой файл)", message: (): Record<string, unknown> => ({ type: "audio_start", filePath: userFile }) },
    { label: "audio_alpha_relaxation_start", message: (): Record<string, unknown> => ({ type: "audio_alpha_relaxation_start", durationMin: 1 }) },
    { label: "audio_sleep_drowse_start", message: (): Record<string, unknown> => ({ type: "audio_sleep_drowse_start", durationMin: 1 }) },
  ]) {
    test(`${startLike.label} тоже сносит временный файл реплея`, async () => {
      // Запуск ДРУГОГО файла прекращает воспроизведение реплейного так же верно, как Стоп, —
      // инвариант владельца «убирается при прекращении ЛЮБЫМ способом».
      const tempName = await startReplayAudioAndWaitForEngine()
      await send(startLike.message())
      await waitUntil("временный файл реплея снесён", async () => !existsSync(join(workRoot, tempName)))
    })
  }

  // (б) РИСК 2 ПЛАНА. Подъём поколения из пользовательского старта попадает в охраняемую ветку
  // стопа внутри start() — и не должен убить СЛЕДУЮЩИЙ законный запуск реплея.
  test("пользовательский audio_start не убивает СЛЕДУЮЩИЙ законный запуск реплея", async () => {
    const firstTemp = await startReplayAudioAndWaitForEngine()

    await send({ type: "audio_start", filePath: userFile })
    await waitUntil("файл первого реплея снесён", async () => !existsSync(join(workRoot, firstTemp)))
    await waitUntil("движок принял пользовательский файл", async () => harness.lastFilePath() === userFile)

    // А теперь — законный следующий запуск реплея.
    const secondTemp = await startReplayAudioAndWaitForEngine()

    // Он дошёл до движка целиком: сессия объявила именно НАШ временный файл…
    await waitUntil("сессия объявила файл второго реплея", async () =>
      harness.lastFilePath() === join(workRoot, secondTemp))

    // …и его никто не отменил задним числом — файл на месте и после прокачки очередей.
    for (let index = 0; index < 50; index += 1) await Promise.resolve()
    await new Promise((aResolve) => { setTimeout(aResolve, 50) })
    expect(existsSync(join(workRoot, secondTemp))).toBe(true)
    expect(socketErrors).toEqual([])
  })

  // Отпускать нечего — и это не повод падать: обычный Стоп без всякого реплея обязан работать как
  // работал. Вызов стоит первой строкой в шести обработчиках, и его отказ был бы отказом транспорта.
  test("audio_stop без единого реплея за сессию остаётся обычным стопом", async () => {
    await send({ type: "audio_start", filePath: userFile })
    await waitUntil("движок получил `load`", async () => loadCount() > 0)

    await send({ type: "audio_stop" })

    await waitUntil("движок получил `stop`", async () => harness.engine.commands().includes("stop"))
    expect(await replayTempFiles()).toEqual([])
    expect(socketErrors).toEqual([])
  })
})

// ────────────────────────────────────────────────────────────────────────────────────────────────
// GCY3.7 (план gnauralcity, GCY-D25), замок L-W4 — ПОДПИСКА РЕПЛЕЯ НА КОМАНДЫ ТРАНСПОРТА МОДУЛЯ.
// Каждая команда (`start`, `stop`) отпускает файл реплея ровно один раз и синхронно — в тот же тик, в
// котором модуль о ней сообщил (иначе подъём поколения реплея опоздал бы за `beginStart`/`stop` ветки);
// отписка снимает подписку. Сквозной путь от ws до сноса файла — тесты RTC4.1 выше.
describe("L-W4 (GCY3.7): subscribeReplayToTransportCommands", () => {
  test("start и stop — по одному releaseTempFile, синхронно; после отписки — ни одного", () => {
    const hub = createTransportCommandHub()
    const calls: string[] = []
    const unsubscribe = subscribeReplayToTransportCommands(
      { onTransportCommand: hub.subscribe },
      { releaseTempFile: () => { calls.push("release"); return Promise.resolve() } },
    )
    hub.emit("start")
    expect(calls).toEqual(["release"])
    hub.emit("stop")
    expect(calls).toEqual(["release", "release"])
    unsubscribe()
    hub.emit("stop")
    expect(calls).toEqual(["release", "release"])
  })
})
