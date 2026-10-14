import type { ServerWebSocket } from "bun"
import type { LogArchiveStore } from "./log-db"
import type { LogReplayManager, ReplayPublisher } from "./log-replay"
import { prepareAlphaRelaxationSchedule } from "./alpha-relaxation-schedule"
import { prepareSleepDrowseSchedule } from "./sleep-drowse-schedule"
import { isBrowserMessage, toJson } from "./protocol"
import type { ReplayAudioControl } from "./replay-audio-control"
import type { AppSession } from "../../BodyMonitorCore/server"
// GCY3.7 (GCY-D25): звук — только публичный API серверного модуля GnauralCore (точка входа); аудио-ветки и
// спектрограмма — его ws-часть (`GnauralCore/server/server-ws.ts`), глубоких путей в компонент здесь нет.
import type { GnauralServerApi } from "../../GnauralCore/server"
// Протокол компонента — точка входа протокола (`GnauralCore/server/protocol.ts`), как и у сборки хоста
// (`./protocol.ts`): гард нужен только для сужения типа ниже.
import { isValidAudioBrowserMessage } from "../../GnauralCore/server/protocol"
import { isValidBodyMonitorAudioModeMessage } from "../../BodyMonitorCore/server/protocol"
import type { HostSocketData } from "../../HostKitCore/server/start"

// GCY3.7: данные сокета — каркаса (`HostSocketData`: `kind` и адрес клиента; адрес нужен ws-части модуля
// GnauralCore для loopback-охранника спектрограммы). Имя оставлено, чтобы сигнатуры ниже не менялись.
export type UiSocketData = HostSocketData

export interface UiWsContext {
  // GCY3.7 (GCY-D25): ЭЭГ-режимы и архив — поверх публичного API модуля GnauralCore (`gnaural.api`): запуск
  // со штампом поколения, стоп и загруженное расписание. До GCY3.7 здесь была сама сессия (через мост).
  readonly audioSession: Pick<GnauralServerApi, "beginStart" | "start" | "stop" | "getLoadedSchedule" | "getLoadedScheduleStartedAtMs">
  readonly archiveStore: LogArchiveStore
  // AC3.1 (audio-panel-cleanup): the allowed audio roots (fs-browser roots) replace the removed
  // presetsRoot as the file-access allow-list.
  readonly getAudioAccessRoots: () => Promise<readonly string[]>
  readonly replayManager: LogReplayManager
  // RTC3.1 (replay-temp-cleanup, RTC-D2), починка F-0044: аудио реплея играет из временного файла в
  // %TEMP%, и убрать его умеет только модуль, который его и создал. Поле нужно, чтобы четыре ветки
  // ЭЭГ-режимов ниже могли этот файл отпустить (GCY3.7: ветки `audio_start`/`audio_stop` — у модуля
  // GnauralCore, реплей подписан на его команды транспорта, `subscribeReplayToTransportCommands`).
  readonly replayAudioControl: ReplayAudioControl
  readonly replayPublisher: ReplayPublisher
  // GCY3.7: поля ws-части звука (вотчер, кэши спектрограммы, секция голосов, папка проекта, длительность
  // нового проекта) уехали вместе с ней в модуль GnauralCore (`GnauralWsContext`, server-ws.ts).
}

// GCY3.7 (GCY-D25): карты сокетов (`socketWatchedPath`, `socketSpectrogram`), сессия спектрограммы
// сокета (`getSpectrogramSession`) и уборка на закрытии (`handleUiClose`) переехали в ws-часть модуля
// GnauralCore — `GnauralCore/server/server-ws.ts`, дословно; у хоста закрытия сокета больше нет.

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
): void => {
  aSocket.send(
    toJson({
      type: "bodymonitor_status",
      ...aProcessManager.getState()
    })
  )
  // GCY3.7 (GCY-D25, решение O2): `audio_status` шлёт теперь `open` модуля GnauralCore (server-ws.ts), а
  // снимки реплея — `handleUiOpenReplaySnapshots` ниже, из отдельного модуля хоста, стоящего в списке
  // каркаса ПОСЛЕ модуля GnauralCore. Каркас зовёт `open` модулей по порядку, так что клиент получает
  // прежнюю последовательность побайтно: bodymonitor_status → audio_status → снимки реплея.
}

/** GCY3.7 (O2): снимки идущего реплея на открытии сокета — после `audio_status` модуля GnauralCore. */
export const handleUiOpenReplaySnapshots = (
  aSocket: ServerWebSocket<UiSocketData>,
  aContext: UiWsContext
): void => {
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

  // GCY3.7 (GCY-D25): годные `spectrogram:*` заявляет модуль GnauralCore — сюда они не доходят (ветка
  // переехала в его ws-часть, server-ws.ts). Негодные (например, без `requestId`) не заявляет никто, и их,
  // как раньше, отсекает `isBrowserMessage` ниже.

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

  // GCY3.7 (GCY-D25): годные аудио-команды компонента заявляет модуль GnauralCore — каркас отдаёт их ему,
  // сюда они не доходят, и строку `[ui:ws]` для них печатает он (ровно одну, до действия). Оставшийся
  // `return` — только сужение типа, как у `ui_echo` выше; под каркасом он недостижим.
  if (isValidAudioBrowserMessage(parsed)) {
    return
  }

  console.log(`[ui:ws] ${parsed.type}`)

  // ЭЭГ-РЕЖИМЫ СО ЗВУКОМ (GCY-D25: ветки и код MindWave поверх публичного API модуля GnauralCore; их
  // типы с GCY3.7 — протокол BodyMonitorCore). До GCY3.7 они стояли в общем аудио-блоке вместе с
  // аудио-ветками компонента — те же строки, тот же try/catch с ответом `audio_error`.
  if (isValidBodyMonitorAudioModeMessage(parsed)) {
    try {
      // RTC3.1 (RTC-D2), починка F-0044 — ПОЛЬЗОВАТЕЛЬСКИЕ ВЕТКИ СМЕНЫ ТРАНСПОРТА ОТПУСКАЮТ ВРЕМЕННЫЙ
      // ФАЙЛ РЕПЛЕЯ. Ниже `releaseTempFile()` стоит ПЕРВОЙ строкой в каждой из четырёх веток ЭЭГ-режимов;
      // ещё две — `audio_start`/`audio_stop` — с GCY3.7 у модуля GnauralCore, и файл там отпускает
      // подписка реплея на его команды транспорта (`subscribeReplayToTransportCommands`,
      // replay-audio-control.ts) — в том же месте ветки, синхронно, до действия.
      //
      // ПОЧЕМУ ВО ВСЕХ ШЕСТИ, А НЕ ТОЛЬКО В audio_stop. Инвариант, принятый владельцем вместе с
      // вердиктом по F-0044: файл убирается, когда воспроизведение прекращено ЛЮБЫМ способом. Запуск
      // другого файла прекращает воспроизведение реплейного так же верно, как Стоп.
      //
      // ПОЧЕМУ ЯВНЫМИ ВЫЗОВАМИ, А НЕ ПОДПИСКОЙ НА audio_status. Статусы приходят асинхронно и уже
      // после смены поколения — событийный снос пришлось бы отдельно оборонять от гонки «поздний
      // статус старого поколения сносит файл нового реплея». Однострочные вызовы доказываются чтением.
      //
      // ПОЧЕМУ ЭТО НЕ УБИВАЕТ СЛЕДУЮЩИЙ ЗАПУСК РЕПЛЕЯ (риск 2 плана): releaseTempFile() поднимает
      // поколение реплея, а законный следующий запуск снимает свой токен ВНУТРИ start(), то есть
      // уже после подъёма. Заперто юнитом replay-temp-cleanup.test.ts.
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
    } catch (error) {
      const message = error instanceof Error ? error.message : "Audio command failed"
      sendAudioError(aSocket, message)
    }

    return
  }

  // GCY3.7 (GCY-D25, GCY-D35): мёртвые ветки `bodymonitor_request_*` (клиента не было ни в одном репо)
  // удалены вместе с их типами в протоколе BodyMonitorCore — такое сообщение теперь отсекает
  // `isBrowserMessage` выше (`invalid-message`).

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

