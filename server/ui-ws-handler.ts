import type { ServerWebSocket } from "bun"
import type { LogArchiveStore } from "./log-db"
import type { LogReplayManager, ReplayPublisher } from "./log-replay"
import { prepareAlphaRelaxationSchedule } from "./alpha-relaxation-schedule"
import { prepareSleepDrowseSchedule } from "./sleep-drowse-schedule"
import { isBrowserMessage, toJson } from "./protocol"
// GCY3.5: сетевой охранник — каркаса (GCY1.7), берётся у него, а не через реэкспорт файлового браузера.
import { isLoopbackAddress } from "../../HostKitCore/server/loopback"
import type { ReplayAudioControl } from "./replay-audio-control"
import type { AppSession } from "../../BodyMonitorCore/server"
import {
  resolveAllowedAudioFilePath,
  SpectrogramAudioSource,
  SpectrogramSession,
  type GnauralSession,
  type SpectrogramSourceResolver,
  type SpectrogramWavCacheFn,
} from "../../GnauralCore/server"
import { isAudioBrowserMessage, isSpectrogramClientMessage } from "../../GnauralCore/server/protocol"
// GCY3.5 (GCY-D4): журнальный след — у компонента; глубокий путь временный (диспетчер уходит в модуль на GCY3.7).
import { uiDiagAppend } from "../../GnauralCore/server/ui-diag-log"

export interface UiSocketData {
  readonly kind: "ui"
  // AC3.2 (audio-panel-cleanup): the connecting client's address, captured at upgrade, so the
  // spectrogram-open handler can restrict whole-machine file reads to loopback callers.
  readonly clientIp: string | null
}

export interface UiWsContext {
  readonly audioSession: GnauralSession
  readonly archiveStore: LogArchiveStore
  // AC3.1 (audio-panel-cleanup): the allowed audio roots (fs-browser roots) replace the removed
  // presetsRoot as the file-access allow-list.
  readonly getAudioAccessRoots: () => Promise<readonly string[]>
  readonly replayManager: LogReplayManager
  // RTC3.1 (replay-temp-cleanup, RTC-D2), починка F-0044: аудио реплея играет из временного файла в
  // %TEMP%, и убрать его умеет только модуль, который его и создал. Поле нужно, чтобы шесть
  // пользовательских веток смены транспорта ниже могли этот файл отпустить.
  readonly replayAudioControl: ReplayAudioControl
  readonly replayPublisher: ReplayPublisher
  readonly scheduleWatcher: { watch(filePath: string): void; unwatch(filePath: string): void }
  // wave-spectrum-cache WC1.2 (WC-D4): the persistent (content-hash) disk render cache. Injected into
  // each socket's SpectrogramAudioSource so the WS spectrogram/waveform path reuses cached WAVs across
  // reloads/restarts instead of re-rendering to OS temp on every open.
  readonly spectrogramWavCache: SpectrogramWavCacheFn
  // wave-spectrum-cache WC2.3 (WC-D5/WC-D6): directory for the worker's persistent coarse-tile disk
  // cache; passed to each SpectrogramSession so re-opens serve the coarse overview from disk.
  readonly spectrogramTileCacheDir: string
  // incremental-resynth IR9.4: directory for the persistent cache of synthesized edit chunks, so an
  // undo/redo or a re-entered value reuses the synthesis instead of paying for it again.
  readonly spectrogramChunkCacheDir: string
  // voice-mute-graph-sync VM1.1: the project's voice mute state for a source (PR2.4 made mute project
  // data). Supplied by the host so GnauralCore stays unaware of projects.
  readonly projectVoiceMuteMap: (aFilePath: string) => Promise<ReadonlyMap<number, boolean>>
  /** project-temp-files PTF1.2: папка проекта под рабочие копии расписания; null — проекта ещё нет. */
  readonly projectTempDir: (aFilePath: string) => Promise<string | null>
  /** new-project NP2.5 (NP-D20): длительность для расписания БЕЗ собственного конца — значение
   *  `--fallback-duration`. Хранится сервером (умолчания клиентских Настроек, NP-D16); null — их
   *  ещё не присылали, и тогда движок откажет явной ошибкой вместо пустого wav. */
  readonly fallbackDurationSec: () => number | null
}

const socketWatchedPath = new Map<ServerWebSocket<UiSocketData>, string>()
const socketSpectrogram = new Map<ServerWebSocket<UiSocketData>, SpectrogramSession>()

const getSpectrogramSession = (
  aSocket: ServerWebSocket<UiSocketData>,
  aContext: UiWsContext,
): SpectrogramSession => {
  let session = socketSpectrogram.get(aSocket)
  if (session === undefined) {
    const resolveSource: SpectrogramSourceResolver = async (aRequest) => {
      const requestedPath = aRequest.filePath
      if (requestedPath === undefined || requestedPath === "") {
        throw new Error("spectrogram:open requires a filePath")
      }
      // AC3.2 (Q2=b): the spectrogram reads whole-machine files (fs-browser roots), so gate it to
      // loopback callers like the byte-serving HTTP endpoints and the fs-browser itself (FB-D2).
      if (!isLoopbackAddress(aSocket.data.clientIp)) {
        throw new Error("spectrogram access is restricted to same-machine (loopback) callers")
      }
      const resolved = resolveAllowedAudioFilePath(requestedPath, await aContext.getAudioAccessRoots())
      if (resolved === null) {
        throw new Error("audio file is not allowed or has an unsupported type")
      }
      return { filePath: resolved.filePath, fileKind: resolved.fileKind }
    }
    // wave-spectrum-cache WC1.2/WC2.3: give this socket's audio source the persistent disk render
    // cache, and the session the worker's coarse-tile cache directory.
    // IR7.2: server-side timings land in the SAME trail as the client's, so one Save reads as one
    // ordered story instead of two logs that have to be aligned by hand.
    const diag = (aLine: string): void => {
      uiDiagAppend([`${new Date().toISOString()} server | ${aLine}`])
    }
    const audioSource = new SpectrogramAudioSource({
      wavCache: aContext.spectrogramWavCache,
      // voice-mute-graph-sync VM1.1: the graphs must read the SAME mute state playback reads. Voice
      // mute is project data since PR2.4, so the file's own <voice_mute> tags are stale — and the
      // spectrogram path was the one place still trusting them.
      projectMuteMap: aContext.projectVoiceMuteMap,
      // PTF2.1 (владелец 2026-08-10): рабочая копия расписания уезжает в папку проекта, ссылки в ней
      // переписываются в абсолютные — в папке владельца рядом с .gnaural больше ничего не появляется.
      projectTempDir: aContext.projectTempDir,
      // new-project NP2.5 (NP-D20): расписание без собственного конца рендерится на длительность из
      // Настроек. Инъекция по той же причине, что и две строки выше: значение знает хост.
      fallbackDurationSec: aContext.fallbackDurationSec,
      // JF8.1: the same trail, one line per acquire — the file mtime and fingerprint a picture was
      // actually drawn from. The session's own lines say WHEN it rendered; this says FROM WHAT.
      diag,
    })
    session = new SpectrogramSession({
      resolveSource,
      audioSource,
      tileCacheDir: aContext.spectrogramTileCacheDir,
      chunkCacheDir: aContext.spectrogramChunkCacheDir,
      diag,
      // SA3.1 (F-0032): состояние подготовки звука едет ЭТОМУ сокету — оно пер-сессионное, как и
      // сама подготовка. Сокет мог закрыться раньше сессии; отказ отправки глотается — состояние
      // остаётся в следе, как раньше.
      onSoundPrep: (aMessage) => {
        try {
          aSocket.send(JSON.stringify(aMessage))
        } catch {
          // ignore: closed socket
        }
      },
    })
    socketSpectrogram.set(aSocket, session)
  }
  return session
}

export const handleUiClose = (
  aSocket: ServerWebSocket<UiSocketData>,
  aContext: UiWsContext,
): void => {
  const watchedPath = socketWatchedPath.get(aSocket)
  if (watchedPath !== undefined) {
    aContext.scheduleWatcher.unwatch(watchedPath)
    socketWatchedPath.delete(aSocket)
  }

  const spectrogram = socketSpectrogram.get(aSocket)
  if (spectrogram !== undefined) {
    socketSpectrogram.delete(aSocket)
    void spectrogram.dispose()
  }
}

const sendUiError = (aSocket: ServerWebSocket<UiSocketData>, aMessage: string): void => {
  aSocket.send(
    toJson({
      type: "bodymonitor_error",
      message: aMessage
    })
  )
}

const sendAudioError = (aSocket: ServerWebSocket<UiSocketData>, aMessage: string): void => {
  aSocket.send(
    toJson({
      type: "audio_error",
      message: aMessage,
    })
  )
}

// F-0042, ПУТЬ 5 (SSW0). Токен поколения снимается ПЕРВОЙ строкой — до `await` за расписанием и за
// корнями доступа. Раньше снимок брала сама start(), то есть уже ПОСЛЕ этих двух await: стоп,
// попавший в окно, поколение поднимал, но сверять было не с чем, и запуск доезжал до движка.
// Это ЕДИНСТВЕННОЕ место, где токен снимается для альфа-релаксации — по тому же принципу, что и
// sendStartCommand в GnauralSession: одна точка, чтобы штамп нельзя было забыть.
// УСЛОВИЕ: функцию зовут СИНХРОННО из обработчика сообщения. Появится `await` перед этим вызовом —
// окно откроется снова, и замок audio-start-cancel.test.ts покраснеет.
const startAlphaRelaxationAudio = async (aContext: UiWsContext, aDurationMin: number): Promise<void> => {
  const startToken = aContext.audioSession.beginStart()
  const schedule = await prepareAlphaRelaxationSchedule(aDurationMin)
  await aContext.audioSession.start(
    schedule.filePath,
    [...(await aContext.getAudioAccessRoots()), schedule.rootPath],
    startToken,
  )
}

// F-0042, ПУТЬ 5: то же самое и по той же причине, что и в startAlphaRelaxationAudio выше.
const startSleepDrowseAudio = async (aContext: UiWsContext, aDurationMin: number): Promise<void> => {
  const startToken = aContext.audioSession.beginStart()
  const schedule = await prepareSleepDrowseSchedule(aDurationMin)
  await aContext.audioSession.start(
    schedule.filePath,
    [...(await aContext.getAudioAccessRoots()), schedule.rootPath],
    startToken,
  )
}

export const handleUiOpen = (
  aSocket: ServerWebSocket<UiSocketData>,
  aProcessManager: AppSession,
  aContext: UiWsContext
): void => {
  aSocket.send(
    toJson({
      type: "bodymonitor_status",
      ...aProcessManager.getState()
    })
  )
  aSocket.send(
    toJson(aContext.audioSession.getStatus())
  )

  const replaySnapshots = aContext.replayManager.getSnapshotEvents()
  for (const replaySnapshot of replaySnapshots) {
    aSocket.send(toJson(replaySnapshot))
  }
}

export const handleUiMessage = async (
  aSocket: ServerWebSocket<UiSocketData>,
  aProcessManager: AppSession,
  aMessage: string,
  aContext: UiWsContext
): Promise<void> => {
  let parsed: unknown
  try {
    parsed = JSON.parse(aMessage)
  } catch {
    console.warn("[ui:ws] invalid-json")
    sendUiError(aSocket, "Invalid JSON request")
    return
  }

  if (isSpectrogramClientMessage(parsed)) {
    const session = getSpectrogramSession(aSocket, aContext)
    const response = await session.handle(parsed)
    // Spectrogram messages are their own (additive) protocol, outside ServerEvent.
    aSocket.send(JSON.stringify(response))
    return
  }

  if (!isBrowserMessage(parsed)) {
    console.warn("[ui:ws] invalid-message")
    sendUiError(aSocket, "Unknown browser message type")
    return
  }

  // LC3.1a → gnauralcity GCY2.2 (GCY-D23): ЭХО ЖИВОСТИ (`ui_echo` с непустым `requestId`) отвечает
  // теперь каркас HostKitCore — `createHostWebSocket` (`HostKitCore/server/start.ts`) по правилу и с
  // ответом из `HostKitCore/server/ui-echo.ts`, тому же сокету и до раздачи модулям. Годное эхо сюда
  // не доходит, и ответа здесь больше нет. Причины, по которым эхо обязано было уходить ДО строк ниже,
  // остались в силе и соблюдены тем, что оно до них не доезжает: (1) `replayManager.isActive()`
  // останавливает идущий реплей на неузнанном сообщении; (2) `archiveStore.noteBrowserMessage` — эху
  // не место в архивной БД; (3) лог (LC-D11). `ui_echo` с пустым `requestId` по-прежнему отсекает
  // `isBrowserMessage` выше — `invalid-message` (T-83, S7).
  // Оставшийся `return` — только сужение типа (`UiEchoRequest` — член `BrowserMessage`, а строки ниже
  // ждут сообщений BodyMonitor и аудио); под каркасом он недостижим.
  if (parsed.type === "ui_echo") {
    return
  }

  console.log(`[ui:ws] ${parsed.type}`)

  if (isAudioBrowserMessage(parsed)) {
    try {
      // RTC3.1 (RTC-D2), починка F-0044 — ШЕСТЬ ПОЛЬЗОВАТЕЛЬСКИХ ВЕТОК СМЕНЫ ТРАНСПОРТА ОТПУСКАЮТ
      // ВРЕМЕННЫЙ ФАЙЛ РЕПЛЕЯ. Ниже `releaseTempFile()` стоит ПЕРВОЙ строкой в каждой из них:
      // audio_stop, audio_start, audio_alpha_relaxation_start/stop, audio_sleep_drowse_start/stop.
      //
      // ПОЧЕМУ ВО ВСЕХ ШЕСТИ, А НЕ ТОЛЬКО В audio_stop. Инвариант, принятый владельцем вместе с
      // вердиктом по F-0044: файл убирается, когда воспроизведение прекращено ЛЮБЫМ способом. Запуск
      // другого файла прекращает воспроизведение реплейного так же верно, как Стоп.
      //
      // ПОЧЕМУ ЯВНЫМИ ВЫЗОВАМИ, А НЕ ПОДПИСКОЙ НА audio_status. Статусы приходят асинхронно и уже
      // после смены поколения — событийный снос пришлось бы отдельно оборонять от гонки «поздний
      // статус старого поколения сносит файл нового реплея». Шесть однострочных вызовов
      // доказываются чтением.
      //
      // ПОЧЕМУ ЭТО НЕ УБИВАЕТ СЛЕДУЮЩИЙ ЗАПУСК РЕПЛЕЯ (риск 2 плана): releaseTempFile() поднимает
      // поколение реплея, а законный следующий запуск снимает свой токен ВНУТРИ start(), то есть
      // уже после подъёма. Заперто юнитом replay-temp-cleanup.test.ts.
      if (parsed.type === "audio_start") {
        void aContext.replayAudioControl.releaseTempFile()
        // F-0042, ПУТЬ 5: снимок поколения — СИНХРОННО, до единственного здесь `await` за корнями
        // доступа. Он и есть окно: getAudioAccessRoots() зовёт listRoots(), а тот делает stat по
        // всем 26 буквам дисков и платит за самую медленную — одна подключённая недоступная
        // сетевая буква растягивает окно с долей миллисекунды до секунд (SMB-таймаут).
        const startToken = aContext.audioSession.beginStart()
        await aContext.audioSession.start(
          parsed.filePath,
          await aContext.getAudioAccessRoots(),
          startToken,
        )
        return
      }

      if (parsed.type === "audio_stop") {
        void aContext.replayAudioControl.releaseTempFile()
        aContext.audioSession.stop()
        return
      }

      if (parsed.type === "audio_pause") {
        aContext.audioSession.pause()
        return
      }

      if (parsed.type === "audio_resume") {
        aContext.audioSession.resume()
        return
      }

      if (parsed.type === "audio_seek") {
        aContext.audioSession.seek(parsed.positionSec)
        return
      }

      if (parsed.type === "audio_set_volume") {
        aContext.audioSession.setVolume(parsed.left, parsed.right)
        return
      }

      if (parsed.type === "audio_alpha_relaxation_start") {
        void aContext.replayAudioControl.releaseTempFile()
        await startAlphaRelaxationAudio(aContext, parsed.durationMin)
        return
      }

      if (parsed.type === "audio_alpha_relaxation_stop") {
        void aContext.replayAudioControl.releaseTempFile()
        aContext.audioSession.stop()
        return
      }

      if (parsed.type === "audio_sleep_drowse_start") {
        void aContext.replayAudioControl.releaseTempFile()
        await startSleepDrowseAudio(aContext, parsed.durationMin)
        return
      }

      if (parsed.type === "audio_sleep_drowse_stop") {
        void aContext.replayAudioControl.releaseTempFile()
        aContext.audioSession.stop()
        return
      }

      if (parsed.type === "audio_subscribe_schedule") {
        const previousPath = socketWatchedPath.get(aSocket)
        if (previousPath !== undefined) {
          aContext.scheduleWatcher.unwatch(previousPath)
          socketWatchedPath.delete(aSocket)
        }
        if (parsed.filePath !== null) {
          aContext.scheduleWatcher.watch(parsed.filePath)
          socketWatchedPath.set(aSocket, parsed.filePath)
        }
        return
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Audio command failed"
      sendAudioError(aSocket, message)
    }

    return
  }

  if (parsed.type === "bodymonitor_request_alpha_relaxation_start") {
    try {
      await startAlphaRelaxationAudio(aContext, parsed.durationMin)
    } catch (error) {
      const message = error instanceof Error ? error.message : "Alpha relaxation audio start failed"
      sendUiError(aSocket, message)
    }
    return
  }

  if (parsed.type === "bodymonitor_request_alpha_relaxation_stop") {
    aContext.audioSession.stop()
    return
  }

  if (parsed.type === "bodymonitor_request_sleep_drowse_start") {
    try {
      await startSleepDrowseAudio(aContext, parsed.durationMin)
    } catch (error) {
      const message = error instanceof Error ? error.message : "Sleep drowse audio start failed"
      sendUiError(aSocket, message)
    }
    return
  }

  if (parsed.type === "bodymonitor_request_sleep_drowse_stop") {
    aContext.audioSession.stop()
    return
  }

  if (parsed.type === "replay_start") {
    const result = await aContext.replayManager.startReplay(aContext.replayPublisher, parsed.sessionId, parsed.timestampMs)
    if (!result.ok) {
      sendUiError(aSocket, result.error ?? "Replay start failed")
    }
    return
  }

  if (parsed.type === "replay_stop") {
    const stopped = await aContext.replayManager.stopReplay(aContext.replayPublisher)
    if (!stopped) {
      sendUiError(aSocket, "Replay is not active")
    }
    return
  }

  if (parsed.type === "replay_pause") {
    if (!aContext.replayManager.pauseReplay(aContext.replayPublisher)) {
      sendUiError(aSocket, "Replay cannot be paused")
    }
    return
  }

  if (parsed.type === "replay_seek") {
    if (!await aContext.replayManager.seekReplay(aContext.replayPublisher, parsed.timestampMs)) {
      sendUiError(aSocket, "Replay seek failed")
    }
    return
  }

  if (parsed.type === "replay_set_speed") {
    if (!aContext.replayManager.setReplaySpeed(aContext.replayPublisher, parsed.speed)) {
      sendUiError(aSocket, "Replay is not active")
    }
    return
  }

  if (aContext.replayManager.isActive()) {
    const stopped = await aContext.replayManager.stopReplay(aContext.replayPublisher)
    if (!stopped) {
      sendUiError(aSocket, "Replay is active but could not be stopped")
      return
    }
  }

  aContext.archiveStore.noteBrowserMessage(
    parsed,
    aProcessManager.getState(),
    aContext.audioSession.getLoadedSchedule(),
    aContext.audioSession.getLoadedScheduleStartedAtMs(),
  )

  if (parsed.type === "bodymonitor_server_list_devices") {
    aProcessManager.sendServerListDevices()
    return
  }

  if (parsed.type === "bodymonitor_server_ping_device") {
    const result = await aProcessManager.pingDevice(parsed.mac)
    aContext.replayPublisher.publish("ui", toJson(result))
    return
  }

  if (parsed.type === "bodymonitor_server_diagnose_eeg") {
    const result = await aProcessManager.diagnoseEeg(parsed.mac)
    aContext.replayPublisher.publish("ui", toJson(result))
    return
  }

  if (parsed.type === "bodymonitor_stdio_configure") {
    aProcessManager.sendStdioConfigure(parsed.params)
    return
  }

  if (parsed.type === "bodymonitor_stdio_start") {
    aProcessManager.sendStdioStart()
    return
  }

  if (parsed.type === "bodymonitor_stdio_stop") {
    aProcessManager.sendStdioStop()
    return
  }

  if (parsed.type === "bodymonitor_stdio_setparam") {
    aProcessManager.sendStdioSetParam(parsed.key, parsed.value)
    return
  }

  if (parsed.type === "bodymonitor_stdio_quit") {
    aProcessManager.sendStdioQuit()
    return
  }
}

