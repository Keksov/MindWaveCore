// gnauralcity GCY3.1 (GCY-D23): ПРОТОКОЛ ХОСТА MindWave. До GCY3.1 этот файл реэкспортировал общий
// `SharedPasCore/ts/protocol.ts`; разрез по владельцам развёл его содержимое:
//   * аудио, расписание, редактор, проекты, журнал правок, файловый браузер, спектрограмма —
//     GnauralCore (`GnauralCore/ui/protocol/`; с GCY4.1 и браузер, и сервер берут его по имени
//     пакета — `@gnauralcore/ui/protocol`, GCY-D14);
//   * BodyMonitor — BodyMonitorCore (`BodyMonitorCore/ui/protocol.ts`, `…/server/protocol.ts`);
//   * эхо живости канала `ui_echo`/`ui_echo_ack` — оболочка, HostKitCore (`HostKitCore/server/ui-echo.ts`);
//   * события датчиков, форма графика, разбор JSON-строк — общее, `SharedPasCore/ts/`.
// Здесь остаётся то, чем пользуется только MindWave: реплей и архив сеансов, — и СБОРКА: объединения
// `BrowserMessage`/`ServerEvent` хоста из частей модулей и `isBrowserMessage` из гардов владельцев.
// Блоки перенесены без изменения кода; новые — объединения реплея, сборка и гард реплея (ветки
// `replay_*` прежнего `isBrowserMessage`). Что сборный гард отвечает ровно то же, что прежний, запирает
// `browser-message-guards.test.ts` (фикстура снята с прежнего кода до разреза).
//
// Берут его сервер MindWave (`./protocol`) и интерфейс MindWave (`../../server/protocol` и т. п.).
// Модули его не импортируют (GCY-D1): им хватает своих частей.

import {
  isValidAudioBrowserMessage,
  type AudioBrowserMessage,
  type AudioServerEvent,
  type GnauralScheduleData,
} from "@gnauralcore/ui/protocol"
import {
  isValidBodyMonitorBrowserMessage,
  type BodyMonitorBrowserMessage,
  type BodyMonitorServerEvent,
} from "../../BodyMonitorCore/server/protocol"
import { isUiEchoRequest, type UiEchoAck, type UiEchoRequest } from "../../HostKitCore/server/ui-echo"
import { isNumber, isRecord } from "../../SharedPasCore/ts/json-line"
import type { LogChartDataSnapshot } from "../../SharedPasCore/ts/sensor-events"

export const REPLAY_SPEED_OPTIONS = [1, 2, 4, 10] as const
export type ReplaySpeed = (typeof REPLAY_SPEED_OPTIONS)[number]

export interface ReplayStartRequest {
  readonly type: "replay_start"
  readonly sessionId: number
  readonly timestampMs?: number
}

export interface ReplayStopRequest {
  readonly type: "replay_stop"
}

export interface ReplayPauseRequest {
  readonly type: "replay_pause"
}

export interface ReplaySeekRequest {
  readonly type: "replay_seek"
  readonly timestampMs: number
}

export interface ReplaySetSpeedRequest {
  readonly type: "replay_set_speed"
  readonly speed: ReplaySpeed
}

export type ReplayBrowserMessage =
  | ReplayStartRequest
  | ReplayStopRequest
  | ReplayPauseRequest
  | ReplaySeekRequest
  | ReplaySetSpeedRequest

export type LogSessionKind = "scan" | "monitor"

export type LogSessionStatus = "active" | "completed" | "failed" | "interrupted"

export interface LogDeviceSummary {
  readonly capability: string
  readonly label: string
}

export interface ArchivedLogSummary {
  readonly id: number
  readonly kind: LogSessionKind
  readonly createdAt: string
  readonly startedAt: string
  readonly endedAt?: string
  readonly defaultName: string
  readonly customName?: string
  readonly effectiveName: string
  readonly isFavorite: boolean
  readonly status: LogSessionStatus
  readonly sourceRunId?: string
  readonly commandLine?: string
  readonly eventCount: number
  readonly exitCode?: number
  readonly deviceSummary: readonly LogDeviceSummary[]
  readonly audioSchedule?: GnauralScheduleData
  readonly audioScheduleStartedAtMs?: number
  readonly tags: readonly string[]
}

export interface ArchivedLogDetail extends ArchivedLogSummary {}

export interface ArchivedLogEventRecord {
  readonly id: number
  readonly sessionId: number
  readonly seqNo: number
  readonly createdAt: string
  readonly eventType: BodyMonitorServerEvent["type"]
  readonly payload: BodyMonitorServerEvent
  readonly rawLine?: string
}

export interface ArchivedLogListResult {
  readonly items: readonly ArchivedLogSummary[]
  readonly page: number
  readonly pageSize: number
  readonly total: number
}

export interface LogSettings {
  readonly retentionDays: number
}

export interface ArchivedLogChartData extends LogChartDataSnapshot {
  readonly sessionId: number
  readonly sessionName: string
}

export interface ReplayStartedEvent {
  readonly type: "replay_started"
  readonly sessionId: number
  readonly sessionName: string
  readonly kind: LogSessionKind
  readonly devices: readonly LogDeviceSummary[]
  readonly speed: ReplaySpeed
  readonly startedAtMs?: number
  readonly audioSchedule?: GnauralScheduleData
  readonly audioScheduleStartedAtMs?: number
  readonly cursorTimestampMs?: number
}

export interface ReplayProgressEvent {
  readonly type: "replay_progress"
  readonly sessionId: number
  readonly speed: ReplaySpeed
  readonly cursorTimestampMs?: number
}

export interface ReplayStoppedEvent {
  readonly type: "replay_stopped"
  readonly sessionId: number
}

export interface ReplayPausedEvent {
  readonly type: "replay_paused"
  readonly sessionId: number
  readonly cursorTimestampMs?: number
}

export interface ReplayFinishedEvent {
  readonly type: "replay_finished"
  readonly sessionId: number
}

export type ReplayServerEvent =
  | ReplayStartedEvent
  | ReplayProgressEvent
  | ReplayStoppedEvent
  | ReplayPausedEvent
  | ReplayFinishedEvent

// Объединения хоста — те же множества членов, что у прежнего общего протокола: реплей прежде входил
// в `BodyMonitorBrowserMessage`/`BodyMonitorServerEvent`, теперь он отдельная часть хоста.
export type BrowserMessage = BodyMonitorBrowserMessage | ReplayBrowserMessage | AudioBrowserMessage | UiEchoRequest

export type ServerEvent = BodyMonitorServerEvent | ReplayServerEvent | AudioServerEvent | UiEchoAck

/**
 * Реплей-часть прежнего общего `isBrowserMessage`: его ветки `replay_*` без изменения, `false` на всё
 * прочее.
 */
export const isValidReplayBrowserMessage = (value: unknown): value is ReplayBrowserMessage => {
  if (!isRecord(value)) {
    return false
  }

  if (value.type === "replay_pause") {
    return true
  }

  if (value.type === "replay_seek") {
    return isNumber(value.timestampMs)
  }

  if (value.type === "replay_start") {
    return typeof value.sessionId === "number"
      && Number.isInteger(value.sessionId)
      && value.sessionId > 0
      && (value.timestampMs === undefined || isNumber(value.timestampMs))
  }

  if (value.type === "replay_stop") {
    return true
  }

  if (value.type === "replay_set_speed") {
    return typeof value.speed === "number" && REPLAY_SPEED_OPTIONS.includes(value.speed as ReplaySpeed)
  }

  return false
}

/**
 * Входящее сообщение браузера — сборка из гардов владельцев. Типы их подсемей не пересекаются, и
 * каждый гард на чужой тип отвечает `false`, поэтому «или» по ним даёт ровно вердикт прежнего общего
 * гарда — проверено на корпусе в `browser-message-guards.test.ts`. Эхо (`ui_echo` с непустым
 * `requestId`) отвечает каркас HostKitCore до раздачи модулям, но тип остаётся членом объединения —
 * правило у них одно, `isUiEchoRequest`. Почему эхо — отдельный член, а не часть аудио или
 * BodyMonitor, и почему пустой `requestId` — не эхо (LC3.1a, LC-D13): шапка
 * `HostKitCore/server/ui-echo.ts` и часы живости в `HostKitCore/ui/ws/ws.ts`.
 */
export const isBrowserMessage = (value: unknown): value is BrowserMessage => {
  return isUiEchoRequest(value)
    || isValidAudioBrowserMessage(value)
    || isValidReplayBrowserMessage(value)
    || isValidBodyMonitorBrowserMessage(value)
}

export const toJson = (event: ServerEvent): string => {
  return JSON.stringify(event)
}
