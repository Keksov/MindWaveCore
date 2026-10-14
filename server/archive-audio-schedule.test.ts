// ЗАМОК GCY3.6 (план gnauralcity, L4; GCY-D25, GCY-D24): АРХИВ СЕАНСОВ ЗАПИСЫВАЕТ ЗАГРУЖЕННОЕ РАСПИСАНИЕ.
//
// До GCY3.6 запись в архив стояла первыми строками обработчика событий сессии в `server.ts`, и ни один
// замок её не держал (сидер `uitest/src/lc12-seed-replay-session.ts` пишет в базу напрямую). С GCY3.6
// сессия — в модуле GnauralCore, а запись — подписка хоста на `onScheduleLoaded` (archive-audio-schedule.ts).
// Новая проводка — новое место, где звено может выпасть молча: replay архивного сеанса потом играет звук
// из содержимого, записанного здесь (`log-replay.ts`), и без него просто молчит.
//
// Что запирается:
//   * подписчик пишет расписание и время загрузки (без времени — null) СРАЗУ, синхронно с событием;
//   * идёт сеанс (архив вернул id) — дописывается содержимое файла, у PCM-голосов в <description> путь к
//     wav, разрешённый движком; сеанса нет (null) — содержимое не пишется;
//   * отписка работает;
//   * `server.ts` действительно подписывает архив на модуль (проводку не позвать из набора: модуль
//     поднимается при импорте `server.ts` вместе с Bun.serve, — поэтому сверка по исходнику).

import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { AudioScheduleLoadedEvent, GnauralScheduleData } from "../../GnauralCore/server/protocol"
import { noteLoadedScheduleInArchive, rewriteGnauralXml, subscribeArchiveToScheduleLoads, type ArchiveScheduleSink } from "./archive-audio-schedule"

const dir = mkdtempSync(join(tmpdir(), "gcy36-archive-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const XML = "<?xml version=\"1.0\"?><gnaural><title>A</title>"
  + "<voice><id>1</id><type>2</type><description>beep.wav</description></voice>"
  + "<voice><id>2</id><type>0</type><description>tone</description></voice></gnaural>"
const SCHEDULE_FILE = join(dir, "a.gnaural")
writeFileSync(SCHEDULE_FILE, XML)

const schedule = {
  voices: [
    { typeIndex: 2, audioFilePath: "C:\\abs\\beep.wav" },
    { typeIndex: 0, audioFilePath: "" },
  ],
} as unknown as GnauralScheduleData

const event = (aLoadedAtMs: number | undefined): AudioScheduleLoadedEvent => ({
  type: "audio_schedule_loaded",
  filePath: SCHEDULE_FILE,
  schedule,
  ...(aLoadedAtMs === undefined ? {} : { loadedAtMs: aLoadedAtMs }),
})

interface SinkLog {
  readonly loaded: [GnauralScheduleData, number | null][]
  readonly content: [number, string][]
}

const sink = (aSessionId: number | null): { sink: ArchiveScheduleSink; log: SinkLog } => {
  const log: SinkLog = { loaded: [], content: [] }
  return {
    log,
    sink: {
      noteAudioScheduleLoaded: (aSchedule, aStartedAtMs) => {
        log.loaded.push([aSchedule, aStartedAtMs ?? null])
        return aSessionId
      },
      noteAudioScheduleContent: (aId, aContent) => {
        log.content.push([aId, aContent])
      },
    } as ArchiveScheduleSink,
  }
}

const waitFor = async (aCondition: () => boolean, aWhat: string): Promise<void> => {
  const deadline = Date.now() + 5000
  while (!aCondition()) {
    if (Date.now() > deadline) throw new Error(`не дождались: ${aWhat}`)
    await new Promise((aResolve) => setTimeout(aResolve, 5))
  }
}

describe("L4: подписка архива на загрузку расписания", () => {
  test("идёт сеанс: расписание и время — сразу; содержимое с путём PCM-голоса — следом", async () => {
    const { sink: archive, log } = sink(42)
    noteLoadedScheduleInArchive(archive, event(1234))
    // Синхронно: строка сеанса получает расписание ДО любого await.
    expect(log.loaded).toEqual([[schedule, 1234]])
    await waitFor(() => log.content.length === 1, "содержимое расписания записано в архив")
    const [id, content] = log.content[0]!
    expect(id).toBe(42)
    expect(content).toContain("<description>C:\\abs\\beep.wav</description>")
    expect(content).toContain("<description>tone</description>")
    expect(content).not.toContain("<description>beep.wav</description>")
  })

  test("нет сеанса (архив вернул null): содержимое не пишется; нет времени загрузки — null", async () => {
    const quiet = sink(null)
    const busy = sink(7)
    noteLoadedScheduleInArchive(quiet.sink, event(undefined))
    noteLoadedScheduleInArchive(busy.sink, event(5))
    expect(quiet.log.loaded).toEqual([[schedule, null]])
    // Барьер — то же чтение файла у соседа, запущенного позже: дождались его — чтение первого тоже прошло.
    await waitFor(() => busy.log.content.length === 1, "соседняя запись содержимого")
    expect(quiet.log.content).toEqual([])
  })

  test("подписка через API модуля: слушатель — тот же путь записи; отписка снимает его", () => {
    const listeners = new Set<(aEvent: AudioScheduleLoadedEvent) => void>()
    const api = {
      onScheduleLoaded: (aListener: (aEvent: AudioScheduleLoadedEvent) => void) => {
        listeners.add(aListener)
        return () => {
          listeners.delete(aListener)
        }
      },
    }
    const { sink: archive, log } = sink(null)
    const unsubscribe = subscribeArchiveToScheduleLoads(api, archive)
    expect(listeners.size).toBe(1)
    for (const listener of listeners) listener(event(99))
    expect(log.loaded).toEqual([[schedule, 99]])
    unsubscribe()
    expect(listeners.size).toBe(0)
  })

  test("rewriteGnauralXml: битый XML и не-gnaural возвращаются как есть", () => {
    expect(rewriteGnauralXml("<not-closed", schedule)).toBe("<not-closed")
    expect(rewriteGnauralXml("<other/>", schedule)).toBe("<other/>")
  })

  test("server.ts подписывает архив на модуль GnauralCore (проводка, сверка по исходнику)", () => {
    const server = readFileSync(join(import.meta.dir, "server.ts"), "utf8")
    expect(server).toContain("subscribeArchiveToScheduleLoads(gnaural.api, archiveStore)")
    expect(server).toContain("import { subscribeArchiveToScheduleLoads } from \"./archive-audio-schedule\"")
  })
})
