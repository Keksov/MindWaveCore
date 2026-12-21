import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import type { Server } from "bun"
import { createSession, type AppSession } from "../../BodyMonitorCore/server"
// GCY3.6 (gnauralcity, GCY-D25, GCY-D14): аудио-часть сервера — настройки компонента и корень данных,
// стор проектов и журнал версий, рендер и кэш звука, сессия движка и её события, вотчер расписания,
// файловый браузер, журнальный след и все аудио-ручки — это серверный модуль GnauralCore. MindWave берёт
// его из точки входа компонента по имени пакета (`@gnauralcore/server` — GnauralCore/server/index.ts,
// `paths` в tsconfig.json рядом; GCY4.1, GCY-D14) и монтирует в каркас рядом со своим модулем — см.
// createGnauralServerModule и startHostServer ниже. Глубоких импортов компонента здесь нет.
import { createGnauralServerModule } from "@gnauralcore/server"
import { createLogArchiveStore } from "./log-db"
import { openGnauralSettings } from "./gnaural-settings-migration"
import { subscribeArchiveToScheduleLoads } from "./archive-audio-schedule"
import { createLogReplayManager } from "./log-replay"
import { createReplayAudioControl, subscribeReplayToTransportCommands, sweepOrphanReplayTempFiles } from "./replay-audio-control"
import { createPublishCallbacks } from "./publish"
import { isRecord } from "../../SharedPasCore/ts/json-line"
import { toJson } from "./protocol"
import { handleUiMessage, handleUiOpen, handleUiOpenReplaySnapshots, type UiSocketData, type UiWsContext } from "./ui-ws-handler"
// GCY1.7 (gnauralcity, GCY-D29, GCY-D4): каркас сервера HostKitCore — старт (Bun.serve, статика,
// upgrade /ws/ui, админ-ручки «Bun-действий», хвост 404 для /api, цепочка останова) и HTTP-утилиты.
// Этот файл остаётся точкой входа и модулем MindWave: его ручки (handleApiRequest — архив и логи), ws
// и уборка реплея отдаются каркасу списком модулей вместе с модулем GnauralCore — см. startHostServer.
import { errorResponse, jsonResponse, parseBooleanQuery, parseJsonBody } from "../../HostKitCore/server/http"
import { ensureLoopbackNoProxy } from "../../HostKitCore/server/loopback"
import { resolveServerPort } from "../../HostKitCore/server/port"
import { startHostServer, type HostServerModule } from "../../HostKitCore/server/start"
import type { AdminBunActionExtension, AdminBunActionResponse } from "../../HostKitCore/server/admin"
// GCY-D38: окружение хоста — под нейтральными именами HK_*, функцией HostKitCore (как у Gnauralcity).
import { noticeRetiredHostEnv, readHostEnv } from "../../HostKitCore/server/host-env"

// Never route same-machine loopback fetches through a local HTTP proxy (owner: "bun must not use a
// proxy in dev"). Must run before anything issues a loopback fetch.
ensureLoopbackNoProxy()

// GCY6.1 (GCY-D38): прежние имена MindWave сняты — с GCY4.4 они читались запасными, теперь не читаются
// вовсе. Заданное старое имя ничего не меняет, но даёт строку «[host-env] MW_… задана, но больше не
// читается — используйте HK_…» в консоли: привычка к старому имени не работает молча на умолчаниях.
noticeRetiredHostEnv({
  MW_RUNTIME_DIR: "HK_RUNTIME_DIR",
  MW_WRITE_FENCE: "HK_WRITE_FENCE",
  MW_DEV: "HK_DEV",
  MW_IDLE_TIMEOUT_SEC: "HK_IDLE_TIMEOUT_SEC",
})

type SocketData = UiSocketData

const hostDir = import.meta.dir
const workspaceRoot = resolve(import.meta.dir, "..", "..", "..")
// ui-fuzz UF1.2 (UF-D4a): the fuzz harness runs a second server instance whose var/ (settings DB,
// journals, session state) must not collide with the owner's; unset in normal operation.
// GCY-D38: HK_RUNTIME_DIR (until GCY4.4 — MW_RUNTIME_DIR, retired at GCY6.1).
const runtimeDir = readHostEnv("HK_RUNTIME_DIR") ?? hostDir
// Дев-режим (владелец 2026-08-20): `bun run dev` выставляет HK_DEV=1 (до GCY4.4 — MW_DEV=1, снято в
// GCY6.1) ПЕРЕД стартом процесса
// (server/package.json — тем же приёмом, каким `bun run test` выставляет NO_PROXY, F-0012). Прод
// его не несёт: AppCore и песочница uitest запускают `bun run server.ts` напрямую. Признак нужен
// диагностическим следам — правило «в DEV след включён всегда, что бы ни стояло в ручном
// выключателе» (см. JOURNAL_SRV_DIAG_ENABLED — с GCY3.6 в GnauralCore/server/server-module.ts, признак
// уходит туда параметром `dev` — и AGENTS.md).
const IS_DEV = readHostEnv("HK_DEV") === "1"
const publicDir = join(hostDir, "public")
const uiDir = resolve(hostDir, "..", "ui")
const processManager: AppSession = createSession("bodymonitor", workspaceRoot)
const archiveStore = createLogArchiveStore(runtimeDir)
// GCY3.4 (gnauralcity, GCY-D24): the component's own settings — the user-data root and the new-project
// defaults — live in `<runtimeDir>/var/gnaural-settings.json` (GnauralCore/server/gnaural-settings.ts),
// no longer in the log database's `app_settings`. On the first start without that file they are copied
// once from the database (its rows are kept) — openGnauralSettings migrates BEFORE handing the store
// out, so nothing below can read the settings ahead of the migration. A broken file throws here.
const gnauralSettings = openGnauralSettings(runtimeDir, archiveStore)

// GCY3.5 (gnauralcity, GCY-D27): имя корня данных — параметр хоста. MindWave остаётся на
// %LOCALAPPDATA%\KKSoundCore без миграции — это ровно тот литерал, что стоял в project-store до переезда.
const USER_DATA_ROOT_NAME = "KKSoundCore"

// ui-fuzz UF1.2 (UF-D4d), QF3 (F-0071): заборчик записи песочницы — что именно он огораживает, описано
// у его потребителей в модуле GnauralCore (server-module.ts) и в write-fence.ts; unset in normal operation.
// GCY-D38: HK_WRITE_FENCE (до GCY4.4 — MW_WRITE_FENCE, снято в GCY6.1).
const writeFenceRoot = readHostEnv("HK_WRITE_FENCE") ?? ""

// GCY3.6: Bun-сервер каркаса — объявлен ДО модуля GnauralCore, потому что функция публикации модуля
// (ниже) замыкается на него; присваивается вызовом startHostServer внизу, а публикует модуль только
// после старта (события сессии и вотчера).
let server: Server<SocketData>

// GCY3.6 (gnauralcity, GCY-D25): серверный модуль аудио-компонента. Хост даёт ему каталог рантайма и
// каталог диагностики (GCY-D26: свой server/var — тот же путь, что до переезда, где след ждут читатели
// uitest, `uiDiagTrail` в uitest/src/sandbox.ts; НЕ runtimeDir, иначе песочница увела бы след в свой
// каталог), имя корня данных (GCY-D27), заборчик, признак DEV, публикацию в тему "ui" и хранилище
// настроек, УЖЕ перенесённое из базы журнала (GCY-D24, openGnauralSettings выше), — модуль читает корень
// данных при создании (каталог кэша), поэтому перенос обязан случиться раньше.
const gnaural = createGnauralServerModule({
  runtimeDir,
  diagnosticsDir: join(import.meta.dir, "var"),
  userDataRootName: USER_DATA_ROOT_NAME,
  writeFenceRoot,
  dev: IS_DEV,
  publish: (aText) => {
    server.publish("ui", aText)
  },
  settings: gnauralSettings,
})

// GCY3.6 (GCY-D25, GCY-D24): архив сеансов записывает загруженное расписание — подписка на событие
// модуля (до GCY3.6 — первые строки обработчика событий сессии здесь же); archive-audio-schedule.ts.
subscribeArchiveToScheduleLoads(gnaural.api, archiveStore)

const MAX_RESTART_ATTEMPTS = 5
const BASE_RESTART_DELAY_MS = 1000
const RETENTION_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000
// 0 = таймаут отключён, и это не «на всякий случай», а починка F-0026 (IW2.1, docs/idle-write-loss).
// Bun 1.3.13: пока у клиента живо ws-соединение (канал «ui» ниже — сервер сам шлёт в него кадры
// каждые ~15 с), по истечении КОНЕЧНОГО idleTimeout простаивающие HTTP-сокеты того же клиента не
// закрываются (netstat: ESTABLISHED с обеих сторон, FIN не отправлен), но сервер перестаёт по ним
// отвечать. Браузер переиспользует их из пула — и запись правки виснет навсегда. Поэтому 255 (как у
// fs-сервера, у которого ws нет и сокеты закрываются честно) не чинит, а лишь сдвигает порог.
// Возврат конечного значения — только через повторение опыта: браузер + ws + пауза + netstat, см.
// uitest/src/probe-f0026-drag-write.ts --fresh --idle=140 --table и замок T-42.
// JLR2.3 (JLR-D9, docs/journal-lag-repro): env-ручка ТОЛЬКО для песочницы стенда F-0024 — вернуть
// конфигурацию 12 августа (HK_IDLE_TIMEOUT_SEC=120; до GCY4.4 — MW_IDLE_TIMEOUT_SEC, снято в GCY6.1), при
// которой зомби-сокеты воспроизводимы по построению. Боевой запуск не меняется ни на байт: переменной нет —
// 0, как и было. Форму этой строки разбирает по исходнику замок T-42 (uitest/src/server-idle-setting.ts).
const SERVER_IDLE_TIMEOUT_SEC = Number(readHostEnv("HK_IDLE_TIMEOUT_SEC") ?? 0)
const isUiOnlyMode = Bun.argv.includes("--ui-only") || Bun.env.MW_UI_ONLY === "1" || Bun.env.MW_UI_ONLY?.toLowerCase() === "true"

let restartAttempt = 0
let restartTimer: ReturnType<typeof setTimeout> | null = null

// GCY1.7: jsonResponse/errorResponse/parseJsonBody переехали в HostKitCore/server/http.ts (импорт
// вверху — под теми же именами); GCY3.6 — туда же parseBooleanQuery (её зовёт и модуль GnauralCore).

const parseOptionalNumber = (aValue: string | null): number | undefined => {
  if (aValue === null || aValue === "") {
    return undefined
  }

  const parsed = Number(aValue)
  if (!Number.isFinite(parsed)) {
    throw new Error("Invalid numeric query value")
  }

  return parsed
}

const parseSessionId = (aValue: string | undefined): number | null => {
  if (aValue === undefined) {
    return null
  }

  const parsed = Number(aValue)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return null
  }

  return parsed
}

// GCY1.7: админ-ручки «Bun-действий» (статус, build-ui, restart-bun, POST со списком) переехали в
// каркас — HostKitCore/server/admin.ts. Здесь осталось действие MindWave — перезапуск BodyMonitor.exe;
// каркас получает его расширением (restartExeBunAction ниже) и исполняет в прежнем порядке:
// build-ui → restart-exe → restart-bun.
const executeRestartExeAction = async (): Promise<AdminBunActionResponse> => {
  if (replayManager.isActive()) {
    const stopped = await replayManager.stopReplay(server)
    if (!stopped) {
      throw new Error("Replay is active but could not be stopped before restarting BodyMonitor.exe")
    }
  }

  resetRestartState()
  await processManager.stop()
  await ensureBodyMonitorRunning(server)

  return {
    action: "restart_exe",
    status: "completed",
  }
}

/** Расширение «Bun-действий» каркаса: `restartExe` в теле POST и ручка `restart-exe` (коды и тексты прежние). */
const restartExeBunAction: AdminBunActionExtension = {
  bodyKey: "restartExe",
  route: "restart-exe",
  run: executeRestartExeAction,
  fallbackError: "BodyMonitor.exe restart failed",
  errorStatus: (aMessage) => (aMessage.includes("Replay is active") ? 409 : 500),
}

const runRetentionCleanup = (): void => {
  try {
    archiveStore.cleanupRetention()
  } catch (error) {
    const message = error instanceof Error ? error.message : "Retention cleanup failed"
    console.error(`[server] ${message}`)
  }
}

const resetRestartState = (): void => {
  restartAttempt = 0
  if (restartTimer !== null) {
    clearTimeout(restartTimer)
    restartTimer = null
  }
}

const publishServerError = (aServer: Server<SocketData>, aMessage: string): void => {
  aServer.publish("ui", toJson({ type: "bodymonitor_error", message: aMessage }))
}

const createServerCallbacks = (aServer: Server<SocketData>) => {
  return createPublishCallbacks(aServer, {
    onEvent(aEvent) {
      archiveStore.captureServerEvent(aEvent)
    },
    onExit(_aRunId, aExitCode) {
      if (processManager.getState().state === "stopping") {
        resetRestartState()
        return
      }

      if (aExitCode === 0) {
        resetRestartState()
        return
      }

      if (restartTimer !== null) {
        return
      }

      if (restartAttempt >= MAX_RESTART_ATTEMPTS) {
        const terminalMessage = `BodyMonitor restart failed after ${MAX_RESTART_ATTEMPTS} attempts`
        console.error(`[server] ${terminalMessage}`)
        publishServerError(aServer, terminalMessage)
        return
      }

      const attempt = restartAttempt + 1
      const delayMs = BASE_RESTART_DELAY_MS * Math.pow(2, attempt - 1)
      restartAttempt = attempt

      const restartMessage = `BodyMonitor exited unexpectedly (code=${aExitCode}). Restart attempt ${attempt}/${MAX_RESTART_ATTEMPTS} in ${delayMs}ms`
      console.warn(`[server] ${restartMessage}`)
      publishServerError(aServer, restartMessage)

      restartTimer = setTimeout(() => {
        restartTimer = null
        void ensureBodyMonitorRunning(aServer)
      }, delayMs)
    },
    onStdioReady() {
      resetRestartState()
    },
  })
}

const ensureBodyMonitorRunning = async (aServer: Server<SocketData>): Promise<void> => {
  if (isUiOnlyMode) {
    return
  }

  if (processManager.getState().state !== "idle") {
    return
  }

  try {
    await processManager.startServer(createServerCallbacks(aServer))
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to auto-launch BodyMonitor server"
    console.error(`[server] ${message}`)

    if (restartTimer === null && restartAttempt < MAX_RESTART_ATTEMPTS) {
      const attempt = restartAttempt + 1
      const delayMs = BASE_RESTART_DELAY_MS * Math.pow(2, attempt - 1)
      restartAttempt = attempt
      publishServerError(aServer, `BodyMonitor start failed. Retry ${attempt}/${MAX_RESTART_ATTEMPTS} in ${delayMs}ms`)

      restartTimer = setTimeout(() => {
        restartTimer = null
        void ensureBodyMonitorRunning(aServer)
      }, delayMs)
    }
  }
}

// RTC2.1 (replay-temp-cleanup, RTC-D1): аудио реплея — временный файл, его поколение и вся логика
// F-0042 (путь 5) — переехало в replay-audio-control.ts ДОСЛОВНО. Здесь остался только вызов
// фабрики: пока код лежал литералом внутри createLogReplayManager, маршрут реплея нельзя было
// накрыть замком, не подняв весь сервер (это и записано в находке F-0044).
// GCY3.6, GCY3.7: звук и корни доступа — публичный API модуля GnauralCore (до GCY3.7 сессия шла мостом).
const replayAudioControl = createReplayAudioControl({
  getSession: () => gnaural.api,
  getAccessRoots: gnaural.api.getAccessRoots,
  tempDir: tmpdir(),
})

// GCY3.7 (GCY-D25): ПЕРЕВОРОТ `releaseTempFile` (F-0044). Ветки `audio_start`/`audio_stop` — у модуля
// GnauralCore; он сообщает о команде транспорта синхронно, первой строкой ветки, а реплей отпускает свой
// временный файл здесь — подпиской (replay-audio-control.ts). Подписка — до старта сервера, то есть до
// первого ws-сообщения.
subscribeReplayToTransportCommands(gnaural.api, replayAudioControl)

// RTC3.2 (replay-temp-cleanup, RTC-D4): стартовая уборка СИРОТ реплея. Единственное, что убирает
// мусор, уже накопленный на машине, и единственное, что закрывает нештатное завершение (kill), до
// которого снос на закрытии приложения не дотягивается.
//
// Нарочно узкая: только НАША форма имени и только старше суток. %TEMP% у песочницы uitest —
// настоящий, общий с живым приложением владельца; безусловная уборка при старте песочничного
// сервера снесла бы файл реплея, играющего в эту минуту у кого-то другого.
void sweepOrphanReplayTempFiles(tmpdir(), Date.now())
  .then((aSwept) => {
    if (aSwept.removed > 0) {
      console.log(`[replay-temp] collected ${aSwept.removed} orphan replay temp file(s), freed ${Math.round(aSwept.freedBytes / 1024)} KiB`)
    }
  })
  .catch(() => undefined)

const replayManager = createLogReplayManager({
  archiveStore,
  processManager,
  async restoreLiveProcess(aPublisher) {
    await ensureBodyMonitorRunning(aPublisher as Server<SocketData>)
  },
  audioControl: replayAudioControl,
})

// GCY3.6 (GCY-D25, решение T1): уборка ХОСТА при останове. Звук, вотчер и файловый браузер гасит
// dispose модуля GnauralCore (disposeAudioSession там); здесь осталось то, что знает только MindWave.
// RTC3.2 (replay-temp-cleanup, RTC-D3), починка F-0044: временный файл реплея не переживает
// штатное закрытие приложения. Промис возвращается цепочке останова и ею дожидается: сразу за уборкой
// идёт process.exit(), и брошенный без ожидания unlink мог бы не успеть выполниться — а третий
// шаг репро находки как раз «закрыть приложение».
// Модуль MindWave стоит в списке каркаса ПЕРВЫМ, а цепочка (HostKitCore/server/shutdown.ts) ждёт модули
// по очереди: поколение реплея поднимается ДО того, как гаснет движок, — как и до GCY3.6, когда обе
// уборки шли в одной функции и releaseTempFile стоял в ней первой строкой.
const disposeReplayTemp = (): Promise<void> => replayAudioControl.releaseTempFile()

// GCY1.7: выход после уборки (бывший exitAfterAudioDispose), POST /api/admin/bun-actions и подписка
// на SIGINT/SIGTERM/beforeExit — в каркасе (HostKitCore/server/shutdown.ts, admin.ts). Цепочка
// останова зовёт dispose модулей по порядку: MindWave (disposeReplayTemp), затем GnauralCore.

const handleApiRequest = async (aRequest: Request): Promise<Response | null> => {
  const url = new URL(aRequest.url)
  const segments = url.pathname.split("/").filter(Boolean)

  if (segments[0] !== "api") {
    return null
  }

  if (segments.length === 2 && segments[1] === "logs") {
    if (aRequest.method !== "GET") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const favorite = parseBooleanQuery(url.searchParams.get("favorite"))
      const q = url.searchParams.get("q") ?? undefined
      const tag = url.searchParams.get("tag") ?? undefined
      const page = parseOptionalNumber(url.searchParams.get("page"))
      const pageSize = parseOptionalNumber(url.searchParams.get("pageSize"))

      return jsonResponse(archiveStore.listSessions({ favorite, q, tag, page, pageSize }))
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid logs query"
      return errorResponse(400, message)
    }
  }

  if (segments.length === 2 && segments[1] === "log-settings") {
    if (aRequest.method === "GET") {
      return jsonResponse(archiveStore.getSettings())
    }

    if (aRequest.method !== "PATCH") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || typeof body.retentionDays !== "number") {
        return errorResponse(400, "retentionDays must be provided as a number")
      }

      return jsonResponse(archiveStore.updateSettings({ retentionDays: body.retentionDays }))
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid log settings payload"
      return errorResponse(400, message)
    }
  }

  // GCY1.7: /api/admin/bun-actions[/build-ui|restart-exe|restart-bun] отвечает каркас
  // (HostKitCore/server/admin.ts) раньше этого обработчика; restart-exe — расширение MindWave
  // (restartExeBunAction выше).
  // GCY3.6 (GCY-D25): /api/audio/*, /api/project-settings, /api/new-project-defaults, /api/projects*,
  // /api/fs/info, /api/ui-diag — ручки модуля GnauralCore (server-routes.ts), он стоит в списке каркаса
  // ВТОРЫМ; пути не пересекаются с логами ниже, так что порядок модулей ответов не меняет.

  if (segments.length >= 3 && segments[1] === "logs") {
    const sessionId = parseSessionId(segments[2])
    if (sessionId === null) {
      return errorResponse(400, "Invalid log session id")
    }

    if (segments.length === 3) {
      if (aRequest.method === "GET") {
        const session = archiveStore.getSession(sessionId)
        return session === null ? errorResponse(404, "Archived log not found") : jsonResponse(session)
      }

      if (aRequest.method === "PATCH") {
        try {
          const body = await parseJsonBody(aRequest)
          if (!isRecord(body)) {
            return errorResponse(400, "Invalid log update payload")
          }

          const customName = body.customName
          const isFavorite = body.isFavorite
          const tags = body.tags
          if (
            customName !== undefined &&
            customName !== null &&
            typeof customName !== "string"
          ) {
            return errorResponse(400, "customName must be a string or null")
          }

          if (isFavorite !== undefined && typeof isFavorite !== "boolean") {
            return errorResponse(400, "isFavorite must be a boolean")
          }

          if (
            tags !== undefined &&
            tags !== null &&
            (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string"))
          ) {
            return errorResponse(400, "tags must be an array of strings or null")
          }

          const normalizedCustomName = customName === undefined || customName === null
            ? customName
            : customName
          const normalizedIsFavorite = isFavorite === undefined ? undefined : isFavorite
          const normalizedTags = Array.isArray(tags)
            ? [...tags]
            : tags === null
              ? null
              : undefined

          const updated = archiveStore.updateSessionMeta(sessionId, {
            customName: normalizedCustomName,
            isFavorite: normalizedIsFavorite,
            tags: normalizedTags,
          })

          return updated === null ? errorResponse(404, "Archived log not found") : jsonResponse(updated)
        } catch (error) {
          const message = error instanceof Error ? error.message : "Invalid log update payload"
          return errorResponse(400, message)
        }
      }

      if (aRequest.method === "DELETE") {
        const result = archiveStore.deleteSession(sessionId)
        if (result.ok) {
          return new Response(null, { status: 204 })
        }

        if (result.reason === "active") {
          return errorResponse(409, "Active archived logs cannot be deleted")
        }

        return errorResponse(404, "Archived log not found")
      }

      return errorResponse(405, "Method not allowed")
    }

    if (segments.length === 4 && segments[3] === "events") {
      if (aRequest.method !== "GET") {
        return errorResponse(405, "Method not allowed")
      }

      try {
        const cursor = parseOptionalNumber(url.searchParams.get("cursor")) ?? 0
        const limit = parseOptionalNumber(url.searchParams.get("limit")) ?? 500
        const events = archiveStore.listSessionEvents(sessionId, cursor, limit)
        const nextCursor = events.length > 0 ? events[events.length - 1].seqNo : cursor

        return jsonResponse({
          items: events,
          nextCursor,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : "Invalid events query"
        return errorResponse(400, message)
      }
    }

    if (segments.length === 4 && segments[3] === "chart") {
      if (aRequest.method !== "GET") {
        return errorResponse(405, "Method not allowed")
      }

      const chartData = archiveStore.getSessionChartData(sessionId)
      return chartData === null
        ? errorResponse(404, "Archived log not found")
        : jsonResponse(chartData)
    }
  }

  // GCY3.6 (GCY-D25, решение T1): не ручка хоста — null. Хвост «404 API route not found» стоит у
  // каркаса (HostKitCore/server/start.ts) после ВСЕХ модулей: этот модуль идёт в списке первым, и его
  // хвост съел бы ручки модуля GnauralCore.
  return null
}

// GCY1.7: порт (бывший getPort: --port=N → PORT → умолчание) и статика из publicDir — в каркасе
// (HostKitCore/server/port.ts, static.ts). Умолчание MindWave — 3300, им каркас и зовётся внизу.
const DEFAULT_SERVER_PORT = 3300

// GCY3.6 (GCY-D25): контекст ws-диспетчера хоста — той же формы, что и раньше, и, как раньше, собирается
// на КАЖДЫЙ вызов: replayPublisher — это `server`, который присваивается только после старта каркаса,
// а объект, собранный заранее, держал бы его undefined навсегда. Звук — публичный API модуля GnauralCore
// (GCY3.7: временный мост удалён — аудио-ветки и спектрограмма ws теперь у модуля, server-ws.ts).
const uiWsContext = (): UiWsContext => ({
  audioSession: gnaural.api,
  archiveStore,
  getAudioAccessRoots: gnaural.api.getAccessRoots,
  replayManager,
  replayAudioControl,
  replayPublisher: server,
})

// GCY1.7 (gnauralcity, GCY-D29), GCY3.6, GCY3.7: модуль MindWave для каркаса сервера — его HTTP-ручки (логи
// и архив сеансов), ws и уборка реплея. ws у него БЕЗ заявки: каркас отдаёт ему всё, что не заявил модуль
// GnauralCore (его заявка — годные аудио-команды и спектрограмма), — ЭЭГ-режимы, реплей, BodyMonitor и
// ответы на негодное (`invalid-json`, `invalid-message`). На открытии — `bodymonitor_status`; закрытия нет.
// /api/fs/info, loopback-охранник аудио и аудио-ручки — у модуля GnauralCore; не /api — null, и каркас
// отдаёт статику.
const mindWaveServerModule: HostServerModule = {
  name: "mindwave",
  async fetch(aRequest) {
    return handleApiRequest(aRequest)
  },
  ws: {
    open(aSocket) {
      handleUiOpen(aSocket, processManager)
    },
    async message(aSocket, text) {
      await handleUiMessage(aSocket, processManager, text, uiWsContext())
    },
  },
  dispose: disposeReplayTemp,
}

// GCY3.7 (решение O2, GCY-D12): снимки идущего реплея на открытии сокета. Отдельный модуль хоста — только
// `open`, без HTTP, ws-сообщений и `dispose`: он стоит в списке каркаса ПОСЛЕ модуля GnauralCore, чтобы
// клиент получал прежнюю последовательность побайтно — bodymonitor_status (MindWave) → audio_status
// (GnauralCore) → снимки реплея (этот). `dispose` у него нет, поэтому цепочка останова остаётся
// [MindWave, GnauralCore].
const mindWaveReplayOpenModule: HostServerModule = {
  name: "mindwave-replay-open",
  ws: {
    open(aSocket) {
      handleUiOpenReplaySnapshots(aSocket, uiWsContext())
    },
  },
}

// GCY1.7 (gnauralcity, GCY-D29): сервер поднимает каркас HostKitCore (HostKitCore/server/start.ts) —
// Bun.serve на 127.0.0.1 (AR1.1, AR-D1: bind loopback-only; NOTE: this removes LAN access to the UI,
// reversing AC-D6), upgrade /ws/ui с подпиской на тему "ui", админ-ручки «Bun-действий», статика из
// publicDir и цепочка останова (SIGINT/SIGTERM/beforeExit → dispose модулей → exit), всё это —
// синхронно, как прежний Bun.serve + registerShutdownHandlers. Порядок fetch: /ws/ui →
// /api/admin/bun-actions* (каркас) → модуль MindWave (логи, архив) → модуль GnauralCore (аудио, проекты,
// fs/info, ui-diag) → хвост 404 для /api (каркас, с GCY3.6) → статика. Возвращает тот же Bun.Server, что
// и раньше отдавал Bun.serve: в него публикуют события (модуль GnauralCore, replayPublisher, BodyMonitor).
// GCY3.6 (T1): MindWave — ПЕРВЫМ. Его ручки с ручками компонента не пересекаются, а цепочка останова идёт
// по этому списку: сначала уборка реплея (поколение реплея), потом dispose компонента (движок, вотчер,
// файловый браузер) — тот же порядок, что был внутри прежнего disposeAudioSession.
// GCY3.7: ws — по заявкам каркаса; третий модуль (снимки реплея на открытии, O2) — без dispose и без HTTP.
server = startHostServer({
  port: resolveServerPort(DEFAULT_SERVER_PORT),
  idleTimeout: SERVER_IDLE_TIMEOUT_SEC,
  publicDir,
  // LRL-D11 (light-routes-load): сюда же, где след компонента, пишет ловушка стоянки цикла событий каркаса.
  diagnosticsDir: join(import.meta.dir, "var"),
  admin: {
    uiDir,
    restart: { cwd: hostDir, entry: "server.ts" },
    extensions: [restartExeBunAction],
  },
  modules: [mindWaveServerModule, gnaural, mindWaveReplayOpenModule],
}).server

console.log(`[server] listening on http://localhost:${server.port}`)
console.log(`[server] file-browse (loopback-only): ${gnaural.fsBrowserUrl}`)
console.log(`[server] static files: ${publicDir}`)
console.log(`[server] endpoints: /ws/ui, /api/logs, /api/log-settings, /api/audio/file, /api/audio/schedule, /api/audio/schedule/voice-state, /api/audio/voice-mute, /api/audio/editor, /api/audio/editor/save, /api/audio/editor/validate, /api/project-settings, /api/projects, /api/projects/{open,create-default,reset-default,info,section,undo-log,undo-log/{append,refs,clear,branches,delete-branch},relink,copy,rename}`)
if (isUiOnlyMode) {
  console.log("[server] UI-only mode: BodyMonitor.exe autostart disabled")
}

try {
  const finalizedCount = archiveStore.finalizeInterruptedSessions()
  if (finalizedCount > 0) {
    console.log(`[server] finalized ${finalizedCount} interrupted archived session(s)`)
  }
} catch (error) {
  const message = error instanceof Error ? error.message : "Failed to finalize interrupted sessions"
  console.error(`[server] ${message}`)
}

runRetentionCleanup()
setInterval(() => {
  runRetentionCleanup()
}, RETENTION_CLEANUP_INTERVAL_MS)

// GCY3.6: фоновые задачи компонента после старта сервера — чистка кэша тайлов и чанков спектрограммы
// по бюджету (WC3.1) и проверка воркера спектра (WP2.2); обе без ожидания, как и прежде.
gnaural.startBackgroundTasks()

void ensureBodyMonitorRunning(server)

