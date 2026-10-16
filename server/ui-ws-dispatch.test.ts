// ЗАМОК GCY3.7 (план gnauralcity, GCY-D25, GCY-D12), L-W5: РАЗРЕЗ ws-ДИСПЕТЧЕРА НЕ ИЗМЕНИЛ ОТВЕТОВ.
//
// После GCY3.7 сообщение канала `/ws/ui` проходит каркас HostKitCore (`createHostWebSocket`): годные
// аудио-команды и спектрограмму заявляет модуль GnauralCore, всё прочее получает модуль хоста MindWave без
// заявки. Здесь — то, что видит клиент и лог песочницы uitest, через НАСТОЯЩИЙ каркас с обоими настоящими
// обработчиками (как в server.ts):
//   * битый JSON, неизвестный тип, негодная аудио-команда — прежние байты ответа хоста и одна строка
//     `invalid-json`/`invalid-message` (T-83, S7) — модуль GnauralCore их не съел;
//   * годная аудио-команда — ровно ОДНА строка `[ui:ws] <type>` (от модуля) и ни одного ответа хоста: по
//     числу таких строк сценарии uitest (T-71…T-79) судят, дошла ли команда;
//   * ЭЭГ-режим — ветка хоста: одна строка лога, файл реплея отпущен, стоп — через публичный API;
//   * открытие сокета (решение O2) — прежний порядок побайтно: bodymonitor_status → audio_status → снимки
//     реплея; и сборка модулей в server.ts — именно [MindWave, GnauralCore, снимки реплея], третий — без
//     `dispose` и без HTTP (цепочка останова остаётся [MindWave, GnauralCore]).

import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { handleUiMessage, handleUiOpen, handleUiOpenReplaySnapshots, type UiWsContext } from "./ui-ws-handler"
// ws-часть модуля GnauralCore и тип сессии — из тестового входа компонента по имени пакета
// (`@gnauralcore/server/testing`, GCY4.1, GCY-D14).
import { createGnauralWsHandler, type GnauralSession } from "@gnauralcore/server/testing"
import { createHostWebSocket, type HostServerModule, type HostSocket } from "../../HostKitCore/server/start"

interface Stand {
  readonly trace: string[]
  readonly sent: string[]
  readonly socket: HostSocket
  readonly ws: ReturnType<typeof createHostWebSocket>
  readonly modules: readonly HostServerModule[]
}

const STATUS = { type: "audio_status", transportState: "idle", renderState: "idle" }
const SNAPSHOT = { type: "replay_started", sessionId: 3, sessionName: "s3", kind: "monitor", devices: [], speed: 1 }

const stand = (): Stand => {
  const trace: string[] = []
  const sent: string[] = []
  const socket = {
    data: { kind: "ui", clientIp: "127.0.0.1" },
    send: (aText: string) => { sent.push(aText) },
    subscribe: () => undefined,
  } as unknown as HostSocket
  const session = {
    getStatus: () => STATUS,
    beginStart: () => 1,
    start: async () => { trace.push("session.start") },
    stop: () => trace.push("session.stop"),
    pause: () => trace.push("session.pause"),
    resume: () => trace.push("session.resume"),
    seek: () => trace.push("session.seek"),
    setVolume: () => trace.push("session.setVolume"),
  } as unknown as GnauralSession
  const context = {
    audioSession: {
      beginStart: () => 1,
      start: async () => { trace.push("api.start") },
      stop: () => trace.push("api.stop"),
      getLoadedSchedule: () => null,
      getLoadedScheduleStartedAtMs: () => null,
    },
    archiveStore: { noteBrowserMessage: () => trace.push("archive.note") },
    getAudioAccessRoots: async () => [],
    replayManager: { isActive: () => false, getSnapshotEvents: () => [SNAPSHOT] },
    replayAudioControl: { releaseTempFile: () => { trace.push("replay.releaseTempFile"); return Promise.resolve() } },
    replayPublisher: { publish: () => undefined },
  } as unknown as UiWsContext
  const processManager = { getState: () => ({ state: "idle", sessionState: "idle" }) } as never
  const gnauralWs = createGnauralWsHandler({
    audioSession: session,
    getAudioAccessRoots: async () => [],
    scheduleWatcher: { watch: () => undefined, unwatch: () => undefined },
    spectrogramWavCache: null as never,
    spectrogramTileCacheDir: "",
    spectrogramChunkCacheDir: "",
    projectVoiceMuteMap: async () => new Map(),
    projectTempDir: async () => null,
    fallbackDurationSec: () => null,
    emitTransportCommand: (aCommand) => trace.push(`emit ${aCommand}`),
  })
  // Как в server.ts: модуль MindWave (без заявки), модуль GnauralCore, модуль снимков реплея (только open).
  const modules: HostServerModule[] = [
    {
      name: "mindwave",
      ws: {
        open: (aSocket) => handleUiOpen(aSocket, processManager),
        message: (aSocket, aText) => handleUiMessage(aSocket, processManager, aText, context),
      },
    },
    { name: "gnaural", ws: gnauralWs },
    { name: "mindwave-replay-open", ws: { open: (aSocket) => handleUiOpenReplaySnapshots(aSocket, context) } },
  ]
  return { trace, sent, socket, ws: createHostWebSocket(modules), modules }
}

/** Прогон одного сообщения с перехватом лога (`console.log`/`console.warn`) в ту же ленту. */
const run = async (aStand: Stand, aText: string): Promise<void> => {
  const realLog = console.log
  const realWarn = console.warn
  console.log = (...aArgs: unknown[]) => { aStand.trace.push(`log ${aArgs.join(" ")}`) }
  console.warn = (...aArgs: unknown[]) => { aStand.trace.push(`warn ${aArgs.join(" ")}`) }
  try {
    await aStand.ws.message(aStand.socket as never, aText)
  } finally {
    console.log = realLog
    console.warn = realWarn
  }
}

const UNKNOWN = JSON.stringify({ type: "bodymonitor_error", message: "Unknown browser message type" })

describe("L-W5: ответы через каркас с обоими модулями — прежние", () => {
  test("битый JSON — хост: invalid-json и прежний bodymonitor_error", async () => {
    const s = stand()
    await run(s, "{\"type\":\"audio_stop\"")
    expect(s.trace).toEqual(["warn [ui:ws] invalid-json"])
    expect(s.sent).toEqual([JSON.stringify({ type: "bodymonitor_error", message: "Invalid JSON request" })])
  })

  test("неизвестное и негодное (в том числе негодные audio_* и spectrogram:*) — хост: одна строка invalid-message", async () => {
    for (const value of [
      { type: "nope" },
      { type: "ui_echo", requestId: "" },
      { type: "audio_start", filePath: "" },
      { type: "audio_seek", positionSec: -1 },
      { type: "spectrogram:open", filePath: "x" },
      { type: "audio_alpha_relaxation_start", durationMin: 0 },
      { type: "bodymonitor_request_alpha_relaxation_start", durationMin: 1 },
    ]) {
      const s = stand()
      await run(s, JSON.stringify(value))
      expect([value.type, s.trace]).toEqual([value.type, ["warn [ui:ws] invalid-message"]])
      expect([value.type, s.sent]).toEqual([value.type, [UNKNOWN]])
    }
  })

  test("годная аудио-команда — модуль: одна строка [ui:ws], команда транспорта, сессия; хост молчит", async () => {
    const s = stand()
    await run(s, JSON.stringify({ type: "audio_stop" }))
    expect(s.trace).toEqual(["log [ui:ws] audio_stop", "emit stop", "session.stop"])
    expect(s.sent).toEqual([])
  })

  test("ЭЭГ-режим — хост: одна строка [ui:ws], файл реплея отпущен, стоп через API модуля", async () => {
    const s = stand()
    await run(s, JSON.stringify({ type: "audio_alpha_relaxation_stop" }))
    expect(s.trace).toEqual(["log [ui:ws] audio_alpha_relaxation_stop", "replay.releaseTempFile", "api.stop"])
    expect(s.sent).toEqual([])
  })

  test("open (O2): bodymonitor_status → audio_status → снимок реплея, побайтно как до GCY3.7", () => {
    const s = stand()
    s.ws.open?.(s.socket as never)
    expect(s.sent).toEqual([
      JSON.stringify({ type: "bodymonitor_status", state: "idle", sessionState: "idle" }),
      JSON.stringify(STATUS),
      JSON.stringify(SNAPSHOT),
    ])
  })

  test("server.ts: модули каркаса — [MindWave, GnauralCore, снимки реплея]; у третьего только ws.open", () => {
    const source = readFileSync(join(import.meta.dir, "server.ts"), "utf8").replace(/\r\n/gu, "\n")
    expect(source).toContain("modules: [mindWaveServerModule, gnaural, mindWaveReplayOpenModule],")
    const literal = /const mindWaveReplayOpenModule: HostServerModule = \{\n([\s\S]*?)\n\}\n/u.exec(source)
    expect(literal).not.toBeNull()
    const body = literal![1]!
    expect(body).toContain("ws: {")
    expect(body).toContain("handleUiOpenReplaySnapshots(aSocket, uiWsContext())")
    for (const forbidden of ["dispose", "fetch", "message", "close", "claims"]) {
      expect([forbidden, body.includes(forbidden)]).toEqual([forbidden, false])
    }
    // И у модуля MindWave ws без заявки и без закрытия — всё незаявленное достаётся ему.
    const mindwave = /const mindWaveServerModule: HostServerModule = \{\n([\s\S]*?)\n\}\n/u.exec(source)
    expect(mindwave).not.toBeNull()
    expect(mindwave![1]!.includes("claims")).toBe(false)
    expect(mindwave![1]!.includes("close(")).toBe(false)
    expect(mindwave![1]!).toContain("dispose: disposeReplayTemp,")
  })
})
