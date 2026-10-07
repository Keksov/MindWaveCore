import { mkdir, rename, stat, unlink } from "node:fs/promises"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { tmpdir } from "node:os"
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path"
import type { Server, Subprocess } from "bun"
import { XMLParser, XMLBuilder } from "fast-xml-parser"
import { createSession, type AppSession } from "../../BodyMonitorCore/server"
import {
  buildInlineContentDisposition,
  createGnauralEditorStore,
  createGnauralSession,
  getAudioFileKind,
  isGnauralEditorStoreError,
  resolveGnauralExecutablePath,
  resolveAllowedAudioFilePath,
  type GnauralSession,
  type SpectrogramWavCacheFn,
} from "../../GnauralCore/server"
import { AudioCacheManifest, pruneDirectoryToBudget } from "./audio-cache-manifest"
import { getAudioOutputCachePath, gnauralContentFingerprint } from "./audio-cache-key"
import { createFsProviderRegistry } from "./fs-browser-provider"
import { createLocalFsProvider } from "./fs-browser-local"
import { startFsBrowserServer, isLoopbackAddress, ensureLoopbackNoProxy, type FsBrowserServer } from "./fs-browser-server"
import { createLogArchiveStore } from "./log-db"
import { applyVoiceStateToDump, parseVoiceStates, publishLoadedScheduleOnce, resolveVoiceMuteTargets, voiceMuteItemsByIndex, voiceMuteMapFrom, type ProjectVoiceState } from "./project-voice-state"
import { createLogReplayManager } from "./log-replay"
import { createReplayAudioControl, sweepOrphanReplayTempFiles } from "./replay-audio-control"
import { copyProjectsTree, createProjectStore, defaultUserDataRoot, isProjectStoreError, projectIdentityKey, resolveProjectLogDir, type ProjectsMigrationSummary } from "./project-store"
// new-project NP2.5 (NP-D16): проверка формы умолчаний нового проекта — та же, что у стора проектов.
import { checkNewProjectDefaults, type NewProjectDefaults } from "./noname-template"
import { createVersionLogStore, isVersionLogError, type VersionLogCommitInput, type VersionLogGcPolicy, type VersionLogRefsPatch } from "./version-log-store"
import { armEventLoopLagProbe, perfLog, perfNow } from "./undo-log-perf-log"
import { clearScheduleShadow, readScheduleShadow, writeScheduleShadow } from "./schedule-shadow"
import { uiDiagAppend, uiDiagReset } from "./ui-diag-log"
import { createPublishCallbacks } from "./publish"
import { userDataRootFenceProblem } from "./write-fence"
import type { AudioFileKind, AudioServerEvent, AudioVoiceMuteItem, AudioVoiceMuteResponse, GnauralScheduleData, ProjectListResponse, ProjectSectionResponse, ProjectSettingsResponse, ProjectShadowPutResponse, ProjectShadowResponse, ProjectUndoLogAppendResponse, ProjectUndoLogBranchesResponse, ProjectUndoLogChainResponse, ProjectUndoLogDeleteBranchResponse, ProjectUndoLogRefsResponse } from "./protocol"
import { isRecord, toJson } from "./protocol"
import { handleUiClose, handleUiMessage, handleUiOpen, type UiSocketData } from "./ui-ws-handler"
import { createScheduleWatcher } from "../../GnauralCore/server/schedule-watcher"
import { applyVoiceMuteMap } from "../../GnauralCore/server/gnaural-solo-render"
// new-project NP2.5 (NP-D20): форма флага `--fallback-duration` и правило, по которому его значение
// попадает в ключ кэша. ОДНО определение на оба репозитория — HTTP-путь рендера здесь и WS-путь
// спектрограммы в GnauralCore обязаны ключевать полномиксовый single-loop рендер одинаково, иначе
// их общая запись кэша расколется надвое.
import { endRuleDiscriminator, fallbackDurationArgs, fallbackDurationDiscriminator } from "../../GnauralCore/server/gnaural-fallback-duration"
import { writeScheduleWorkCopy } from "../../GnauralCore/server/gnaural-schedule-refs"
import { sweepStaleRenderTemps } from "../../GnauralCore/server/stale-render-temps"
import { checkSpectrogramWorkerHealth } from "../../GnauralCore/server/spectrogram-bridge"

// Never route same-machine loopback fetches through a local HTTP proxy (owner: "bun must not use a
// proxy in dev"). Must run before anything issues a loopback fetch.
ensureLoopbackNoProxy()

// undo-log perf investigation (2026-07-22): catch the process's event loop being blocked by
// something other than the undo-log code itself (see undo-log-perf-log.ts).
armEventLoopLagProbe()

type SocketData = UiSocketData

const hostDir = import.meta.dir
const workspaceRoot = resolve(import.meta.dir, "..", "..", "..")
// ui-fuzz UF1.2 (UF-D4a): the fuzz harness runs a second server instance whose var/ (settings DB,
// journals, session state) must not collide with the owner's; unset in normal operation.
const runtimeDir = Bun.env.MW_RUNTIME_DIR?.trim() || hostDir
// Дев-режим (владелец 2026-08-20): `bun run dev` выставляет MW_DEV=1 ПЕРЕД стартом процесса
// (server/package.json — тем же приёмом, каким `bun run test` выставляет NO_PROXY, F-0012). Прод
// его не несёт: AppCore и песочница uitest запускают `bun run server.ts` напрямую. Признак нужен
// диагностическим следам — правило «в DEV след включён всегда, что бы ни стояло в ручном
// выключателе» (см. JOURNAL_SRV_DIAG_ENABLED ниже и AGENTS.md).
const IS_DEV = Bun.env.MW_DEV === "1"
const publicDir = join(hostDir, "public")
const uiDir = resolve(hostDir, "..", "ui")
const { gnauralCwd, gnauralExePath } = resolveGnauralExecutablePath()
const processManager: AppSession = createSession("bodymonitor", workspaceRoot)
const archiveStore = createLogArchiveStore(runtimeDir)
const gnauralEditorStore = createGnauralEditorStore(runtimeDir)

// project-store PR1.4 (PR-D5/D6): per-file "Project" folders under the user-data root; the root is
// re-resolved on every operation so a settings change needs no restart.
const resolveEffectiveUserDataRoot = (): string => {
  const configured = archiveStore.getProjectSettings().userDataRoot
  return configured !== "" ? configured : defaultUserDataRoot()
}

// --- new-project NP2.5 (NP-D20): умолчания нового проекта на сервере -----------------------------
//
// Допущение NP-D20: сервер ХРАНИТ умолчания, присланные клиентом (NP-D16), — не чтобы иметь своё
// мнение о новом проекте, а чтобы было чем подставить `--fallback-duration` в рендер расписания,
// у которого нет собственного конца. Живое воспроизведение такого расписания идёт до остановки, а
// `-o` без флага отказывает с явной ошибкой (NP-D19); длительность берётся из Настроек «Новый
// проект», и другого места, где она на сервере известна, нет.
//
// Хранилище — строка в `app_settings` рядом с `user_data_root` (log-db), а не поле в памяти:
// рендер бывает раньше первого сообщения клиента (AppCore поднимает сервер, окно ещё грузится), и
// значение обязано переживать перезапуск процесса.
//
// Спрашивается на КАЖДЫЙ вызов, как и корень данных выше: SQLite тут — один prepared-запрос по
// ключу, а отдельный кэш в памяти был бы вторым источником правды, который обязан помнить про
// каждую ручку записи. Ровно то расхождение, из-за которого NP-D16 и написано.
const fallbackDurationSec = (): number | null => archiveStore.getNewProjectDefaults()?.durationSec ?? null

/** NP-D19: хвост argv для ЛЮБОГО вызова `-o`. Пуст, когда умолчания не присланы. Подставляется во
 *  все вызовы без разбора: расписание С длительностью движок игнорирует флаг байт в байт — именно
 *  затем, чтобы серверу не приходилось знать ответ ДО запуска движка. */
const renderFallbackDurationArgs = (): readonly string[] => fallbackDurationArgs(fallbackDurationSec())

/** NP-D20: запомнить присланные клиентом умолчания. ОДНА запись на все ручки, которые их приносят
 *  (`PUT /api/new-project-defaults`, `create-default`, `reset-default`), — вторая копия этой строки
 *  и была бы тем местом, где хранимое разъедется с тем, из чего собран noname. Возвращает результат
 *  проверки формы: ручке хранения он нужен для 400, а create/reset отвечают своим отказом из стора. */
const rememberNewProjectDefaults = (aValue: unknown): ReturnType<typeof checkNewProjectDefaults> => {
  const checked = checkNewProjectDefaults(aValue)
  if (checked.ok) {
    archiveStore.updateNewProjectDefaults(checked.defaults)
  }

  return checked
}
// undo-versioned-log VL3.1: the per-project append-only commit log (VL-D1/VL-D4). ONE instance
// per process — project-store shares it for the export/import bundle (VL4.4), the routes below
// use it directly; duplicating it would split the per-dir caches and write queues.
const versionLogStore = createVersionLogStore()

// ui-fuzz UF1.2 (UF-D4d): with MW_WRITE_FENCE set, source-file access (editor load/save,
// voice-state patches — the write-through path) is confined to that root, so a fuzz run cannot
// rewrite real .gnaural files; unset in normal operation. QF3 (F-0071): the same root fences the
// other writes into the owner's file space — the project copy and rename (projectStore below) and
// the file browser's «Создать папку» (localFsProvider) and the user-data root that PATCH
// /api/project-settings may switch to — see write-fence.ts.
const writeFenceRoot = Bun.env.MW_WRITE_FENCE?.trim() ?? ""

const projectStore = createProjectStore({ resolveUserDataRoot: resolveEffectiveUserDataRoot, versionLog: versionLogStore, writeFenceRoot })

// JF4.2 (JF-D23): one project, one undo log. These routes used to take a `log` name and answer from
// a second directory (`track-drafts/<name>/`) — the per-track editor's drafts, gone with phase D.
const resolveUndoLogDir = async (aProjectId: string): Promise<string | null> => {
  const info = await projectStore.getProject(aProjectId)
  if (info === null) return null
  return resolveProjectLogDir(info.dir)
}

// wave-spectrum-cache WC1.5 (WC-D6, owner req 2026-07-19): all cache artifacts live under the common
// cache root %LOCALAPPDATA%\KKSoundCore\cache (honouring a user_data_root override) instead of the
// repo's server/tmp. Resolved once at startup — a root change takes effect on the next restart.
const cacheRoot = join(resolveEffectiveUserDataRoot(), "cache")
const audioConversionCacheDir = join(cacheRoot, "audio-conversion")
const audioRenderCacheDir = join(cacheRoot, "audio-render")
// wave-spectrum-cache WC2.3 (WC-D5/WC-D6): the worker's persistent coarse-tile disk cache lives here.
const spectrogramTileCacheDir = join(cacheRoot, "spectrogram-overview")
// incremental-resynth IR9.4: synthesized edit chunks, reusable across sessions (an undo, a redo, or
// re-entering a value that was tried before). Identity is content, so a hit is exact.
const spectrogramChunkCacheDir = join(cacheRoot, "spectrogram-chunks")
// GT6.1 (owner req. 13, GT-D11): provenance manifest for the audio output cache (render + convert).
// wave-spectrum-cache WC3.1: the spectrogram-overview tile cache is included so its size is reported
// and it is removable via the Settings cache UI (its .tileblob files appear as "orphans" — no
// per-source provenance, since the FPC worker writes them directly).
const audioCacheManifest = new AudioCacheManifest(
  join(cacheRoot, "audio-cache-manifest.json"),
  [audioRenderCacheDir, audioConversionCacheDir, spectrogramTileCacheDir, spectrogramChunkCacheDir],
)
// wave-spectrum-cache WC3.1: automatic size cap on the tile cache (separate from the audio-render
// cache so pruning never evicts a WAV the player still needs). Oldest .tileblob files are dropped
// first; a wrong eviction only costs one recompute. Pruned at startup and on a light interval.
// Поднят с 512 МБ до 1 ГБ по слову владельца (2026-08-18): на его дорожке каталог стоял ровно на
// пределе — 516 МБ при бюджете 512 МБ, 1403 файла, — то есть чистка по старшинству шла непрерывно и
// вымывала тайлы между сессиями быстрее, чем ими успевали воспользоваться. Один тайл общего вида на
// 25-минутном файле весит ~0.5 МБ, и наборов у него несколько (масштаб, число бинов, набор соло).
const SPECTROGRAM_TILE_CACHE_MAX_BYTES = 1024 * 1024 * 1024
const SPECTROGRAM_TILE_CACHE_PRUNE_INTERVAL_MS = 10 * 60 * 1000
// incremental-resynth IR9.4: synthesized edit chunks. A chunk is a WAV of the edited stretch, so
// these are much larger than tiles (a 400 s stereo stretch is ~70 MB) but far fewer — one per
// distinct (content, window). Kept on its own budget for the same reason the tile cache has one:
// pruning here must never evict a WAV the player still needs.
const SPECTROGRAM_CHUNK_CACHE_MAX_BYTES = 1024 * 1024 * 1024
const pruneSpectrogramTileCache = async (): Promise<void> => {
  const { removed, freedBytes } = await pruneDirectoryToBudget(spectrogramTileCacheDir, SPECTROGRAM_TILE_CACHE_MAX_BYTES)
  if (removed > 0) {
    console.log(`[spectrogram-cache] pruned ${removed} tile(s), freed ${Math.round(freedBytes / 1024)} KiB`)
  }
  const chunks = await pruneDirectoryToBudget(spectrogramChunkCacheDir, SPECTROGRAM_CHUNK_CACHE_MAX_BYTES)
  if (chunks.removed > 0) {
    console.log(`[spectrogram-cache] pruned ${chunks.removed} chunk(s), freed ${Math.round(chunks.freedBytes / 1024 / 1024)} MiB`)
  }
}

// audio-panel-cleanup AC3.1/AC-D2: audio file access is gated on the fs-browser roots (the local
// provider's roots = the whole machine) instead of the removed presetsRoot. The byte/analysis-serving
// endpoints are additionally restricted to loopback (AC3.2/Q2=b), so this does NOT widen LAN exposure.
const localFsProvider = createLocalFsProvider({ writeFenceRoot })
// The fence (writeFenceRoot, declared next to projectStore above) as the audio access roots.
const getAudioAccessRoots = async (): Promise<readonly string[]> =>
  writeFenceRoot !== ""
    ? [writeFenceRoot]
    : (await localFsProvider.listRoots()).map((aRoot) => aRoot.path)
let gnauralSession: GnauralSession

const MAX_RESTART_ATTEMPTS = 5
const BASE_RESTART_DELAY_MS = 1000
const RETENTION_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000
const ADMIN_COMMAND_OUTPUT_LIMIT = 4000
const BUN_RESTART_DELAY_SEC = 2
// 0 = таймаут отключён, и это не «на всякий случай», а починка F-0026 (IW2.1, docs/idle-write-loss).
// Bun 1.3.13: пока у клиента живо ws-соединение (канал «ui» ниже — сервер сам шлёт в него кадры
// каждые ~15 с), по истечении КОНЕЧНОГО idleTimeout простаивающие HTTP-сокеты того же клиента не
// закрываются (netstat: ESTABLISHED с обеих сторон, FIN не отправлен), но сервер перестаёт по ним
// отвечать. Браузер переиспользует их из пула — и запись правки виснет навсегда. Поэтому 255 (как у
// fs-сервера, у которого ws нет и сокеты закрываются честно) не чинит, а лишь сдвигает порог.
// Возврат конечного значения — только через повторение опыта: браузер + ws + пауза + netstat, см.
// uitest/src/probe-f0026-drag-write.ts --fresh --idle=140 --table и замок T-42.
// JLR2.3 (JLR-D9, docs/journal-lag-repro): env-ручка ТОЛЬКО для песочницы стенда F-0024 — вернуть
// конфигурацию 12 августа (MW_IDLE_TIMEOUT_SEC=120), при которой зомби-сокеты воспроизводимы по
// построению. Боевой запуск не меняется ни на байт: переменной нет — 0, как и было.
const SERVER_IDLE_TIMEOUT_SEC = Number(Bun.env.MW_IDLE_TIMEOUT_SEC ?? 0)
const isUiOnlyMode = Bun.argv.includes("--ui-only") || Bun.env.MW_UI_ONLY === "1" || Bun.env.MW_UI_ONLY?.toLowerCase() === "true"

let restartAttempt = 0
let restartTimer: ReturnType<typeof setTimeout> | null = null
let audioSessionDisposePromise: Promise<void> | null = null

const jsonResponse = (aData: unknown, aStatus = 200): Response => {
  return new Response(JSON.stringify(aData), {
    status: aStatus,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  })
}

const errorResponse = (aStatus: number, aMessage: string): Response => {
  return jsonResponse({ error: aMessage }, aStatus)
}

const parseBooleanQuery = (aValue: string | null): boolean | undefined => {
  if (aValue === null || aValue === "") {
    return undefined
  }

  if (aValue === "1" || aValue.toLowerCase() === "true") {
    return true
  }

  if (aValue === "0" || aValue.toLowerCase() === "false") {
    return false
  }

  throw new Error("favorite must be true/false or 1/0")
}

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

const parseJsonBody = async (aRequest: Request): Promise<unknown> => {
  try {
    return await aRequest.json()
  } catch (error) {
    throw new Error("Invalid JSON body", {
      cause: error instanceof Error ? error : undefined,
    })
  }
}

const ensureDirectory = async (aPath: string): Promise<boolean> => {
  try {
    return (await stat(aPath)).isDirectory()
  } catch {
    return false
  }
}

const ensureFile = async (aPath: string): Promise<boolean> => {
  try {
    return (await stat(aPath)).isFile()
  } catch {
    return false
  }
}

const getAudioFileMimeType = (aFileKind: AudioFileKind): string => {
  switch (aFileKind) {
    case "wav":
      return "audio/wav"
    case "flac":
      return "audio/flac"
    case "gnaural":
      return "application/xml; charset=utf-8"
  }
}

type LocalAudioFileKind = Exclude<AudioFileKind, "gnaural">

const isLocalAudioFileKind = (aFileKind: AudioFileKind): aFileKind is LocalAudioFileKind => {
  return aFileKind === "wav" || aFileKind === "flac"
}

const parseRequestedAudioFormat = (aValue: string | null): LocalAudioFileKind | null => {
  if (aValue === null || aValue === "") {
    return null
  }

  const normalizedValue = aValue.toLowerCase()
  if (normalizedValue === "wav" || normalizedValue === "flac") {
    return normalizedValue
  }

  throw new Error("format must be wav or flac")
}

const getOutputAudioFileName = (
  aSourceFilePath: string,
  aFileKind: LocalAudioFileKind,
): string => {
  return `${basename(aSourceFilePath, extname(aSourceFilePath))}.${aFileKind}`
}


// project-temp-files PTF1.2 (владелец 2026-08-10): рабочие копии расписания живут в папке проекта.
// Хост знает про проекты, GnauralCore — нет, поэтому резолвер инъектируется туда так же, как
// projectVoiceMuteMap. null = проекта ещё нет: копия ляжет рядом с исходником, как раньше (PTF-D1).
const projectTempDir = (aSourceFilePath: string): Promise<string | null> =>
  projectStore.resolveTempDir(aSourceFilePath)

// project-store PR2.4 (owner req 9): voice colour/hidden/mute is project data. Renders must honour
// the project's voiceState section — the file's own tags are stale after migration.
//
// voice-state-in-dump VSD2.1 (F-0037, QA-I44, VSD-D6): THE reader of the section on this side, and
// the only one. Both the schedule dump the UI reads and the renders that produce the sound take
// their voice state from here, so «дамп и рендер читают секцию одинаково» is a property of the code
// rather than a promise two implementations make to each other. The rules themselves live in
// project-voice-state.ts (pure, unit-tested); this function is only the IO.
const projectVoiceStateMap = async (aSourceFilePath: string): Promise<Map<number, ProjectVoiceState>> => {
  try {
    const info = await projectStore.openProject(aSourceFilePath)
    return parseVoiceStates(await projectStore.getSection(info.id, "voiceState"))
  } catch {
    // no project / unreadable section -> no overrides
    return new Map<number, ProjectVoiceState>()
  }
}

/** The mute projection of the same section — what the renders key on (see voiceMuteMapFrom). */
const projectVoiceMuteMap = async (aSourceFilePath: string): Promise<Map<number, boolean>> =>
  voiceMuteMapFrom(await projectVoiceStateMap(aSourceFilePath))

// Part of the render cache key: a different project mute set is a different render.
const voiceMuteFingerprint = (aMuteMap: ReadonlyMap<number, boolean>): string => {
  if (aMuteMap.size === 0) {
    return ""
  }

  const parts = [...aMuteMap.entries()]
    .sort((aLeft, aRight) => aLeft[0] - aRight[0])
    .map(([voiceId, muted]) => `${voiceId}=${muted ? 1 : 0}`)
  return `muted:${parts.join(",")}`
}

// Render a .gnaural to WAV for spectrogram display, forcing a SINGLE loop. Gnaural has no loop
// override flag, so we render a temp copy with <loops>1</loops>. This keeps files like
// "1 s x 4900 loops" (AndromedaHell) from producing an ~868 MB WAV the browser cannot decode.
const GNAURAL_LOOPS_TAG = /<loops>\s*\d+\s*<\/loops>/i
// F-0033 (RS2.1, владелец 2026-08-19): ЕДИНЫЙ ПРОПУСК на синтез WAV.
//
// Измерено пробником probe-render-concurrency: два процесса Gnaural.exe жили одно и то же окно
// (14.8-21.9 с) и синтезировали ОДИНАКОВОЕ содержимое во временные файлы одного кэша — 25-минутная
// дорожка (~264 МБ) дважды, и один результат выброшен переименованием поверх. Защиты от
// одновременности не было ни в одном из двух мест, которые сюда рендерят.
//
// Ключ — ИТОГОВЫЙ ПУТЬ КЭША (RS-D1): его оба места вычисляют одинаково, и именно он означает «это
// тот же самый звук». Ключи вызывающих по форме разные, и совпадение пришлось бы доказывать.
//
// Обещание кладётся в карту ДО первого await (RS-D3) — ровно на этом дефект и держался: пришедший
// вторым видел пусто, потому что первый ещё не дошёл до записи.
const rendersInFlight = new Map<string, Promise<string>>()
const renderOnceInto = async (aCachePath: string, aProduce: () => Promise<void>): Promise<string> => {
  const running = rendersInFlight.get(aCachePath)
  if (running !== undefined) {
    // Второй желающий ЖДЁТ первого, а не запускает свой Gnaural. Отказ первого станет и его отказом:
    // причина у них общая (нет exe, битое расписание), и повторять её вторым процессом незачем.
    return await running
  }
  const pending = (async (): Promise<string> => {
    await aProduce()
    return aCachePath
  })()
  rendersInFlight.set(aCachePath, pending)
  try {
    return await pending
  } finally {
    rendersInFlight.delete(aCachePath)
  }
}

const renderGnauralSpectrogramWav = async (aSourceFilePath: string): Promise<string> => {
  const muteMap = await projectVoiceMuteMap(aSourceFilePath)
  const muteFingerprint = voiceMuteFingerprint(muteMap)
  // wave-spectrum-cache WC1.1 (WC-D2): key the render on the .gnaural CONTENT (read once, reused for
  // the single-loop transform below) so a touch / no-op re-save reuses the cached WAV. The project
  // voice-mute set is external to the file and stays in the discriminator.
  // incremental-resynth IR1.1 (IR-D2): fingerprint the EFFECTIVE input (project mutes applied) and
  // only its audible scope, so an edit to a voice this render cannot hear reuses the cached WAV.
  const original = await Bun.file(aSourceFilePath).text()
  const effectiveXml = applyVoiceMuteMap(original, muteMap)
  const sourceFingerprint = gnauralContentFingerprint(effectiveXml)
  // new-project NP2.5 (NP-D20): у расписания БЕЗ собственного конца звук определяет ещё и
  // длительность из Настроек — она обязана быть в ключе, иначе смена Настроек отдала бы прежний
  // wav. У всех остальных кусок ПУСТ, и дискриминатор остаётся прежним байт в байт: класть
  // длительность в ключ всегда значило бы обнулять весь дисковый кэш при каждой правке Настроек.
  // Порядок кусков — тот же, что у спектрограммы (GnauralCore), чтобы полный микс без мьюта и соло
  // по-прежнему делил ОДНУ запись кэша между проигрывателем и графиком.
  const discriminator = [
    "single-loop",
    muteFingerprint,
    fallbackDurationDiscriminator(effectiveXml, fallbackDurationSec()),
  ].filter((aPart) => aPart !== "").join("|")
  const cachePath = await getAudioOutputCachePath(aSourceFilePath, "wav", audioRenderCacheDir, discriminator, sourceFingerprint)
  if (await ensureFile(cachePath)) {
    return cachePath
  }

  await mkdir(audioRenderCacheDir, { recursive: true })
  // F-0033: тот же единый пропуск, что и у пути спектра. Эти два места СПЕЦИАЛЬНО делят
  // пространство ключей (см. WC1.3 ниже), поэтому дублировать могут не только два спектра, но и
  // спектр с проигрывателем — защита в одном месте оставила бы дыру.
  return await renderOnceInto(cachePath, async () => {
    const singleLoopContent = applyVoiceMuteMap(original.replace(GNAURAL_LOOPS_TAG, "<loops>1</loops>"), muteMap)
    // PTF2.1 (владелец 2026-08-10): копия уезжает в папку проекта, а ссылки в ней переписываются в
    // абсолютные. Ограничение GT10.11 (требование № 59) при этом не нарушено: Gnaural резолвит
    // preparse-генераторы и wav PCM-голосов относительно папки расписания, но абсолютный путь берёт
    // как есть — измерено по GnauralSchedule.pas и подтверждено сравнением звука.
    const tempGnauralPath = await writeScheduleWorkCopy(aSourceFilePath, singleLoopContent, "sl", projectTempDir)
    const tempWavPath = join(audioRenderCacheDir, `.sl-${process.pid}-${randomUUID()}.wav`)

    let exitCode: number
    let stderrText: string
    try {
      // NP2.5 (NP-D19): флаг дописывается ПОСЛЕ пути вывода — там его ждёт разбор командной строки
      // движка. Отказ расписания без длительности без флага доезжает до клиента текстом самого
      // движка: ниже бросается `stderrText.trim()`, а wav в этом случае не создаётся вовсе.
      const child = Bun.spawn([gnauralExePath, tempGnauralPath, "-o", tempWavPath, ...renderFallbackDurationArgs()], {
        cwd: gnauralCwd,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      })
      ;[stderrText, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited])
    } finally {
      await unlink(tempGnauralPath).catch(() => undefined)
    }

    if (exitCode !== 0 || !(await ensureFile(tempWavPath))) {
      await unlink(tempWavPath).catch(() => undefined)
      throw new Error(stderrText.trim() || `Gnaural single-loop render failed with exit code ${exitCode}`)
    }

    try {
      await rename(tempWavPath, cachePath)
    } catch (error) {
      if (!(await ensureFile(cachePath))) {
        const message = error instanceof Error ? error.message : "Failed to finalize the single-loop render"
        throw new Error(message)
      }
      await unlink(tempWavPath).catch(() => undefined)
    }
    await audioCacheManifest.record(cachePath, aSourceFilePath, "wav", discriminator) // GT6.1
  })
}

// wave-spectrum-cache WC1.2 (WC-D2/WC-D4): the persistent render cache handed to the WS spectrogram
// path (SpectrogramAudioSource) so it stops re-rendering a throwaway WAV to OS temp on every open.
// MindWaveCore owns the cache dir + content-hash key + manifest + read-only lifetime; GnauralCore
// owns the transform (single-loop + solo), supplied as the `render` closure and only run on a miss.
// The key layout matches renderGnauralSpectrogramWav, so an unchanged full-mix schedule shares one
// WAV with the HTTP audio player/export.
const spectrogramWavCache: SpectrogramWavCacheFn = async ({ sourcePath, fingerprint, discriminator, render }) => {
  const cachePath = await getAudioOutputCachePath(sourcePath, "wav", audioRenderCacheDir, discriminator, fingerprint)
  if (await ensureFile(cachePath)) {
    return cachePath
  }

  await mkdir(audioRenderCacheDir, { recursive: true })
  // F-0033: под единым пропуском — пришедший вторым за ЭТИМ ЖЕ звуком дождётся первого вместо того,
  // чтобы запустить второй Gnaural на те же 264 МБ.
  return await renderOnceInto(cachePath, async () => {
    const tempWavPath = join(audioRenderCacheDir, `.sp-${process.pid}-${randomUUID()}.wav`)
    try {
      await render(tempWavPath)
    } catch (error) {
      await unlink(tempWavPath).catch(() => undefined)
      throw error
    }
    if (!(await ensureFile(tempWavPath))) {
      throw new Error("spectrogram render produced no output WAV")
    }

    try {
      await rename(tempWavPath, cachePath)
    } catch (error) {
      if (!(await ensureFile(cachePath))) {
        await unlink(tempWavPath).catch(() => undefined)
        throw error instanceof Error ? error : new Error("Failed to finalize the spectrogram render")
      }
      await unlink(tempWavPath).catch(() => undefined)
    }
    await audioCacheManifest.record(cachePath, sourcePath, "wav", discriminator)
  })
}

const createCachedAudioOutput = async (
  aSourceFilePath: string,
  aTargetFileKind: LocalAudioFileKind,
  aCacheDir: string,
  aCommandArgs: readonly string[],
  aSpawnFailureMessage: string,
  aReadFailureMessage: string,
  aMissingOutputMessage: string,
  aOptions?: {
    readonly discriminator?: string
    // project-store PR2.4: transformed .gnaural content to render INSTEAD of the source file. It
    // is staged next to the source (Gnaural resolves preparse/pcm relative to the schedule dir,
    // GT10.11) and substituted for the source path in the command args.
    readonly stagedGnauralContent?: string | null
    // new-project NP2.5 (NP-D20): хвост argv ПОСЛЕ пути вывода — сегодня это `--fallback-duration
    // <сек>`. Отдельным полем, а не внутри aCommandArgs: там путь исходника подменяется рабочей
    // копией по совпадению строки, и флаг в том же списке попал бы под ту же замену.
    readonly extraArgs?: readonly string[]
  },
): Promise<string> => {
  await mkdir(aCacheDir, { recursive: true })

  const targetFilePath = await getAudioOutputCachePath(aSourceFilePath, aTargetFileKind, aCacheDir, aOptions?.discriminator ?? "")
  if (await ensureFile(targetFilePath)) {
    return targetFilePath
  }

  const targetExt = extname(targetFilePath)
  const tempFilePath = join(
    dirname(targetFilePath),
    `${basename(targetFilePath, targetExt)}.${process.pid}.${randomUUID()}.tmp${targetExt}`,
  )

  const stagedContent = aOptions?.stagedGnauralContent ?? null
  const stagedInputPath = stagedContent === null
    ? null
    : await writeScheduleWorkCopy(aSourceFilePath, stagedContent, "pm", projectTempDir) // PTF2.1
  const effectiveArgs = stagedInputPath === null
    ? aCommandArgs
    : aCommandArgs.map((aArg) => (aArg === aSourceFilePath ? stagedInputPath : aArg))

  let child: Subprocess<"ignore", "pipe", "pipe">
  try {
    child = Bun.spawn([
      gnauralExePath,
      ...effectiveArgs,
      tempFilePath,
      ...(aOptions?.extraArgs ?? []),
    ], {
      cwd: gnauralCwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
  } catch (error) {
    if (stagedInputPath !== null) {
      await unlink(stagedInputPath).catch(() => undefined)
    }
    const message = error instanceof Error ? error.message : aSpawnFailureMessage
    throw new Error(message)
  }

  let stdoutText: string
  let stderrText: string
  let exitCode: number

  try {
    [stdoutText, stderrText, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
  } catch (error) {
    await unlink(tempFilePath).catch(() => undefined)
    const message = error instanceof Error ? error.message : aReadFailureMessage
    throw new Error(message)
  } finally {
    if (stagedInputPath !== null) {
      await unlink(stagedInputPath).catch(() => undefined)
    }
  }

  if (exitCode !== 0) {
    await unlink(tempFilePath).catch(() => undefined)
    throw new Error(stderrText.trim() || stdoutText.trim() || `Audio conversion failed with exit code ${exitCode}`)
  }

  if (!(await ensureFile(tempFilePath))) {
    throw new Error(aMissingOutputMessage)
  }

  try {
    await rename(tempFilePath, targetFilePath)
  } catch (error) {
    if (!(await ensureFile(targetFilePath))) {
      const message = error instanceof Error ? error.message : "Failed to finalize converted audio output"
      throw new Error(message)
    }
  } finally {
    await unlink(tempFilePath).catch(() => undefined)
  }

  // GT6.1: record provenance — 'convert' for the conversion cache, else a gnaural 'render'.
  await audioCacheManifest.record(
    targetFilePath,
    aSourceFilePath,
    aTargetFileKind,
    aCacheDir === audioConversionCacheDir ? "convert" : "render",
  )
  return targetFilePath
}

const convertAudioFile = async (
  aSourceFilePath: string,
  aTargetFileKind: LocalAudioFileKind,
): Promise<string> => {
  return createCachedAudioOutput(
    aSourceFilePath,
    aTargetFileKind,
    audioConversionCacheDir,
    ["--convert-audio", aSourceFilePath],
    "Failed to spawn Gnaural audio conversion process",
    "Failed to read Gnaural audio conversion output",
    "Converted audio output file was not created",
  )
}

const renderGnauralAudioFile = async (
  aSourceFilePath: string,
  aTargetFileKind: LocalAudioFileKind,
): Promise<string> => {
  // project-store PR2.4: honour the project's mute overrides in the full render too.
  const muteMap = await projectVoiceMuteMap(aSourceFilePath)
  // NP2.5: текст расписания нужен теперь ВСЕГДА, а не только при наложении мьюта, — по нему
  // считается, есть ли у расписания собственный конец (правило ключа кэша ниже). Это один короткий
  // XML против рендера, ради которого сюда пришли.
  const sourceXml = await Bun.file(aSourceFilePath).text()
  const effectiveXml = muteMap.size === 0 ? sourceXml : applyVoiceMuteMap(sourceXml, muteMap)
  const stagedGnauralContent = muteMap.size === 0 ? null : effectiveXml

  return createCachedAudioOutput(
    aSourceFilePath,
    aTargetFileKind,
    audioRenderCacheDir,
    [aSourceFilePath, "-o"],
    "Failed to spawn Gnaural audio render process",
    "Failed to read Gnaural audio render output",
    "Rendered audio output file was not created",
    {
      // NP-D20: то же правило ключа, что у single-loop выше, — длительность в дискриминаторе ровно
      // у расписания без собственного конца; у всех прочих дискриминатор прежний байт в байт.
      discriminator: [
        voiceMuteFingerprint(muteMap),
        fallbackDurationDiscriminator(effectiveXml, fallbackDurationSec()),
        // NP-D40 (NP7.12): ключ этого кэша — size+mtime, отпечатка у него нет, и кусок правила конца
        // расписания (самый длинный голос) нужен ему явно; пуст у всех незатронутых расписаний.
        endRuleDiscriminator(effectiveXml),
      ].filter((aPart) => aPart !== "").join("|"),
      stagedGnauralContent,
      extraArgs: renderFallbackDurationArgs(),
    },
  )
}

const createAudioFileResponse = async (
  aFilePath: string,
  aFileKind: AudioFileKind,
  aRequestedFormat: LocalAudioFileKind | null,
  aSingleLoop = false,
): Promise<Response> => {
  if (aRequestedFormat === null || aRequestedFormat === aFileKind) {
    return new Response(Bun.file(aFilePath), {
      headers: {
        "content-type": getAudioFileMimeType(aFileKind),
        "content-disposition": buildInlineContentDisposition(basename(aFilePath)),
        "cache-control": "no-store"
      }
    })
  }

  if (!isLocalAudioFileKind(aFileKind)) {
    // GT2.6 fix: the spectrogram fetch caps the render to one loop (small WAV that decodes);
    // the export/download path renders every loop as before.
    const renderedFilePath = aRequestedFormat === "wav" && aSingleLoop
      ? await renderGnauralSpectrogramWav(aFilePath)
      : await renderGnauralAudioFile(aFilePath, aRequestedFormat)
    return new Response(Bun.file(renderedFilePath), {
      headers: {
        "content-type": getAudioFileMimeType(aRequestedFormat),
        "content-disposition": buildInlineContentDisposition(getOutputAudioFileName(aFilePath, aRequestedFormat)),
        "cache-control": "no-store"
      }
    })
  }

  const transcodedFilePath = await convertAudioFile(aFilePath, aRequestedFormat)
  return new Response(Bun.file(transcodedFilePath), {
    headers: {
      "content-type": getAudioFileMimeType(aRequestedFormat),
      "content-disposition": buildInlineContentDisposition(getOutputAudioFileName(aFilePath, aRequestedFormat)),
      "cache-control": "no-store"
    }
  })
}

type JsonParseResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false }

const tryParseJsonText = (aText: string): JsonParseResult => {
  try {
    return {
      ok: true,
      value: JSON.parse(aText) as unknown,
    }
  } catch {
    return { ok: false }
  }
}

const parseGnauralScheduleDump = (aText: string): JsonParseResult => {
  const trimmed = aText.trim()
  if (trimmed === "") {
    return { ok: false }
  }

  const directResult = tryParseJsonText(trimmed)
  if (directResult.ok) {
    return directResult
  }

  const objectIndex = trimmed.indexOf("{")
  const arrayIndex = trimmed.indexOf("[")
  const jsonStartIndex = objectIndex === -1
    ? arrayIndex
    : arrayIndex === -1
      ? objectIndex
      : Math.min(objectIndex, arrayIndex)

  if (jsonStartIndex < 0) {
    return { ok: false }
  }

  const candidate = trimmed.slice(jsonStartIndex).trim()
  const candidateResult = tryParseJsonText(candidate)
  if (candidateResult.ok) {
    if (jsonStartIndex > 0) {
      console.warn("[server] Ignoring non-JSON schedule dump prefix emitted by Gnaural")
    }

    return candidateResult
  }

  const closingMarker = candidate.startsWith("{")
    ? "}"
    : candidate.startsWith("[")
      ? "]"
      : ""

  if (closingMarker === "") {
    return { ok: false }
  }

  const closingMarkerIndex = candidate.lastIndexOf(closingMarker)
  if (closingMarkerIndex < 0) {
    return { ok: false }
  }

  const boundedCandidate = candidate.slice(0, closingMarkerIndex + 1)
  const boundedResult = tryParseJsonText(boundedCandidate)
  if (boundedResult.ok) {
    console.warn("[server] Ignoring non-JSON schedule dump output emitted by Gnaural")
    return boundedResult
  }

  return { ok: false }
}

/**
 * VSD2.1 (F-0037, QA-I44, слово владельца «На сервере, в дампе»): THE schedule dump the UI reads,
 * and the place the project's voiceState is overlaid onto it. Before this, the dump carried the
 * file's own — stale by construction (PR2.4) — `voice_mute` / `mindwave_hidden` / `mindwave_color`,
 * so a muted voice went on sounding muted while the toggle said otherwise: any schedule reload wiped
 * the optimistic in-memory overlay that was the only thing making the state visible.
 *
 * `aVoiceStateSourcePath` names WHOSE project owns the voice state. It differs from `aFilePath` for
 * exactly one caller — validateGnauralCandidate hands Gnaural a throwaway probe copy, and keying the
 * section on that path would find-or-CREATE a project folder per keystroke. The candidate is the
 * real file's content, so the real file's project is the right owner.
 */
const dumpGnauralSchedule = async (aFilePath: string, aVoiceStateSourcePath: string = aFilePath): Promise<Response> => {
  let child: Subprocess<"ignore", "pipe", "pipe">

  try {
    child = Bun.spawn([
      gnauralExePath,
      "--dump-schedule",
      aFilePath,
    ], {
      cwd: gnauralCwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to spawn Gnaural schedule dump process"
    return errorResponse(500, message)
  }

  let stdoutText: string
  let stderrText: string
  let exitCode: number

  try {
    [stdoutText, stderrText, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : "Failed to read Gnaural schedule dump output"
    return errorResponse(500, message)
  }

  if (exitCode !== 0) {
    const errorMessage = stderrText.trim() || `Gnaural schedule dump failed with exit code ${exitCode}`
    return errorResponse(500, errorMessage)
  }

  if (stdoutText.trim() === "") {
    return errorResponse(500, "Gnaural schedule dump returned empty output")
  }

  const parsedDump = parseGnauralScheduleDump(stdoutText)
  if (!parsedDump.ok) {
    const stderrMessage = stderrText.trim()
    const stdoutPreview = stdoutText.trim().split(/\r?\n/u, 1)[0] ?? ""
    const diagnostic = stderrMessage || stdoutPreview

    return errorResponse(
      500,
      diagnostic === ""
        ? "Gnaural schedule dump returned invalid JSON output"
        : `Gnaural schedule dump returned invalid JSON output: ${diagnostic}`,
    )
  }

  return jsonResponse(applyVoiceStateToDump(parsedDump.value, await projectVoiceStateMap(aVoiceStateSourcePath)))
}

/**
 * track-editor TE5.1 (TE-D12): validate a CANDIDATE document by handing it to Gnaural.exe, without
 * touching the real file. The probe is written NEXT TO the original (same directory) because a
 * .gnaural may reference resources relative to itself, and it is removed whatever happens.
 *
 * A parse failure here is the USER's XML being wrong, so it answers 400 with Gnaural's own diagnostic
 * — unlike the read path above, where a failed dump means the stored file or the exe is broken (500).
 * On success the parsed schedule comes back: one round-trip validates the text and yields the voice.
 */
/**
 * track-editor TE5.5 (owner 2026-07-31: «Добавь --validate-strict в gnaural»): the STRICT pass, run by
 * Gnaural itself. It reports what the lenient parser swallows — a stale <entrycount>, a non-numeric
 * attribute, a value out of the editor's range — as issues naming the voice and the entry INDEX. Lines
 * are the caller's business: the editor has the text and maps index to line.
 *
 * No schedule is loaded and no generator is run, so this is cheap enough to call while the user types.
 */
const runGnauralStrictValidation = async (aFilePath: string): Promise<{
  readonly ok: boolean
  readonly issues: readonly unknown[]
  readonly error?: string
}> => {
  let child: Subprocess<"ignore", "pipe", "pipe">
  try {
    child = Bun.spawn([gnauralExePath, "--validate-strict", aFilePath], {
      cwd: gnauralCwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
  } catch (error) {
    return { ok: false, issues: [], error: error instanceof Error ? error.message : "Failed to spawn Gnaural" }
  }

  const [stdoutText, stderrText, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])

  // Malformed XML: Gnaural's own message, with line and position — the client maps it to its block.
  if (exitCode !== 0) {
    return { ok: false, issues: [], error: stderrText.trim() || `Gnaural strict validation failed (${exitCode})` }
  }

  try {
    const parsed = JSON.parse(stdoutText) as { ok?: unknown; issues?: unknown }
    const issues = Array.isArray(parsed.issues) ? parsed.issues : []
    return { ok: parsed.ok === true, issues }
  } catch {
    return { ok: false, issues: [], error: "Gnaural strict validation returned invalid JSON" }
  }
}

const validateGnauralCandidate = async (
  aFilePath: string,
  aContent: string,
  aWithSchedule: boolean,
): Promise<Response> => {
  const probePath = join(dirname(aFilePath), `.${basename(aFilePath)}.probe-${randomUUID()}.gnaural`)
  // Gnaural reports the path as a file:/// URL with forward slashes — both spellings get rewritten.
  const probeUrl = `file:///${probePath.split("\\").join("/")}`
  try {
    await Bun.write(probePath, aContent)

    // TE5.5: the strict pass FIRST — it is the cheaper of the two (no schedule, no generators) and it
    // is the one the editor asks for while typing. `withSchedule` separates the two uses: linting wants
    // issues only, accepting the text also wants the parsed voice.
    const strict = await runGnauralStrictValidation(probePath)
    if (strict.error !== undefined) {
      const text = strict.error.split(probePath).join(basename(aFilePath)).split(probeUrl).join(basename(aFilePath))
      return errorResponse(400, text.trim() === "" ? "Gnaural rejected the edited XML" : text)
    }
    if (!aWithSchedule || strict.issues.length > 0) {
      return jsonResponse({ issues: strict.issues })
    }

    // Волю проекта берём у НАСТОЯЩЕГО файла, а не у одноразовой копии-пробы: у копии проекта нет, и
    // ключ по её пути завёл бы новую папку проекта на каждую проверку набранного текста.
    const dumped = await dumpGnauralSchedule(probePath, aFilePath)
    if (dumped.status === 200) return jsonResponse({ issues: [], schedule: await dumped.json() })
    // Unwrap the read path's error envelope so the client shows Gnaural's own words, not a 500 body.
    const body = await dumped.json().catch(() => null) as { error?: unknown } | null
    const raw = typeof body?.error === "string" ? body.error : ""
    // Gnaural names the file it choked on, which here is our throwaway probe. The user pasted XML for
    // THEIR file, so say so — a dotfile with a uuid in it is noise they cannot act on.
    const message = raw.split(probePath).join(basename(aFilePath)).split(probeUrl).join(basename(aFilePath))
    return errorResponse(400, message.trim() === "" ? "Gnaural rejected the edited XML" : message)
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to validate the edited XML"
    return errorResponse(500, message)
  } finally {
    await unlink(probePath).catch(() => {
      // Ignore probe cleanup failures — a stray dotfile is better than a failed validation.
    })
  }
}

const mapGnauralEditorError = (aError: unknown): Response => {
  if (isGnauralEditorStoreError(aError)) {
    return errorResponse(aError.status, aError.message)
  }

  if (aError instanceof Error && aError.message === "Invalid JSON body") {
    return errorResponse(400, aError.message)
  }

  const message = aError instanceof Error ? aError.message : "Audio editor request failed"
  return errorResponse(500, message)
}

const mapProjectStoreError = (aError: unknown): Response => {
  if (isProjectStoreError(aError)) {
    return errorResponse(aError.status, aError.message)
  }

  if (isVersionLogError(aError)) {
    return errorResponse(aError.status, aError.message)
  }

  if (aError instanceof Error && aError.message === "Invalid JSON body") {
    return errorResponse(400, aError.message)
  }

  const message = aError instanceof Error ? aError.message : "Project request failed"
  return errorResponse(500, message)
}

const trimCommandOutput = (aValue: string): string => {
  const normalized = aValue.trim()
  if (normalized.length <= ADMIN_COMMAND_OUTPUT_LIMIT) {
    return normalized
  }

  return normalized.slice(normalized.length - ADMIN_COMMAND_OUTPUT_LIMIT)
}

const collectCommandOutput = (aStdout: string, aStderr: string): string => {
  return trimCommandOutput([aStdout, aStderr].filter((value) => value.trim() !== "").join("\n"))
}

type AdminBunActionName = "build_ui" | "restart_exe" | "restart_bun"
type AdminBunActionState = "completed" | "scheduled"

interface AdminBunActionResponse {
  readonly action: AdminBunActionName
  readonly status: AdminBunActionState
}

interface AdminBunActionStatusResponse {
  readonly canRestartBun: boolean
  readonly restartBunReason: string | null
  readonly isWatchMode: boolean
}

interface AudioScheduleVoicePatchInput {
  readonly voiceId: number
  readonly hidden?: boolean
  readonly muted?: boolean
  readonly color?: string
}

interface AudioScheduleVoiceBatchPatchResponse {
  readonly filePath: string
  readonly modifiedAtMs: number
  readonly savedAt: string
  readonly changed: boolean
  readonly items: readonly {
    readonly voiceId: number
    readonly voiceIndex: number
    readonly changed: boolean
  }[]
}

const isBunWatchMode = (): boolean => {
  return process.execArgv.includes("--watch")
}

const getRestartBunBlockedReason = (): string | null => {
  return isBunWatchMode()
    ? "Restart bun is disabled while the server is running with --watch"
    : null
}

const getAdminBunActionStatus = (): AdminBunActionStatusResponse => {
  const restartBunReason = getRestartBunBlockedReason()

  return {
    canRestartBun: restartBunReason === null,
    restartBunReason,
    isWatchMode: isBunWatchMode(),
  }
}

const parseAudioScheduleVoicePatch = (value: unknown): AudioScheduleVoicePatchInput | null => {
  if (!isRecord(value) || typeof value.voiceId !== "number" || !Number.isInteger(value.voiceId)) {
    return null
  }

  if (value.hidden !== undefined && typeof value.hidden !== "boolean") {
    return null
  }

  if (value.muted !== undefined && typeof value.muted !== "boolean") {
    return null
  }

  if (value.color !== undefined && typeof value.color !== "string") {
    return null
  }

  if (value.hidden === undefined && value.muted === undefined && value.color === undefined) {
    return null
  }

  return {
    voiceId: value.voiceId,
    hidden: value.hidden,
    muted: value.muted,
    color: value.color,
  }
}

const applyLiveVoiceMuteUpdates = (
  aFilePath: string,
  aPatches: readonly AudioScheduleVoicePatchInput[],
  aItems: readonly { readonly voiceIndex: number }[],
): void => {
  const audioStatus = gnauralSession.getStatus()
  if (audioStatus.transportState === "idle" || audioStatus.filePath !== aFilePath) {
    return
  }

  for (const [index, patch] of aPatches.entries()) {
    if (patch.muted === undefined) {
      continue
    }

    const item = aItems[index]
    if (item === undefined) {
      continue
    }

    gnauralSession.setVoiceMute(item.voiceIndex, patch.muted)
  }
}

const runBunCommand = async (aArgs: readonly string[], aCwd: string): Promise<{
  readonly exitCode: number | null
  readonly output: string
}> => {
  return await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, aArgs, {
      cwd: aCwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })

    let stdout = ""
    let stderr = ""

    child.stdout?.setEncoding("utf8")
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk
    })

    child.stderr?.setEncoding("utf8")
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk
    })

    child.once("error", (error) => {
      rejectPromise(error)
    })

    child.once("close", (code) => {
      resolvePromise({
        exitCode: code,
        output: collectCommandOutput(stdout, stderr),
      })
    })
  })
}

const executeBuildUiAction = async (): Promise<AdminBunActionResponse> => {
  const buildResult = await runBunCommand(["run", "build"], uiDir)
  if (buildResult.exitCode !== 0) {
    throw new Error(
      buildResult.output === ""
        ? `UI build failed with exit code ${buildResult.exitCode ?? -1}`
        : buildResult.output,
    )
  }

  return {
    action: "build_ui",
    status: "completed",
  }
}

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

const scheduleDetachedServerRestart = (): void => {
  const bunExecutablePath = process.execPath

  if (process.platform === "win32") {
    const child = spawn("cmd.exe", [
      "/d",
      "/s",
      "/c",
      `timeout /t ${BUN_RESTART_DELAY_SEC} /nobreak >nul && "${bunExecutablePath}" run server.ts`,
    ], {
      cwd: hostDir,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    })
    child.unref()
  } else {
    const escapedExecutablePath = bunExecutablePath.replace(/'/gu, `'\\''`)
    const child = spawn("sh", [
      "-lc",
      `sleep ${BUN_RESTART_DELAY_SEC} && exec '${escapedExecutablePath}' run server.ts`,
    ], {
      cwd: hostDir,
      detached: true,
      stdio: "ignore",
    })
    child.unref()
  }

  setTimeout(() => {
    exitAfterAudioDispose(0)
  }, 50)
}

const executeRestartBunAction = (): AdminBunActionResponse => {
  const blockedReason = getRestartBunBlockedReason()
  if (blockedReason !== null) {
    throw new Error(blockedReason)
  }

  scheduleDetachedServerRestart()

  return {
    action: "restart_bun",
    status: "scheduled",
  }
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
const replayAudioControl = createReplayAudioControl({
  getSession: () => gnauralSession,
  getAccessRoots: getAudioAccessRoots,
  tempDir: tmpdir(),
})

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

let server: Server<SocketData>

const publishAudioEvent = (aEvent: AudioServerEvent): void => {
  server.publish("ui", toJson(aEvent))
}

// JF7.5 (owner 2026-08-02): the journal's SERVER-side trail, written into the same
// var/ui-diag.log the client posts to, so an edit can be followed from the gesture to the file on
// disk in ONE time-ordered file. Pure instrumentation; never throws into a request.
// OFF since the owner accepted the fix chain live (2026-08-03). Flip together with its client twin
// JOURNAL_DIAG_ENABLED (GnauralCore/ui/composables/journal-diag.ts) — one trail, two halves.
// ON again 2026-08-04 (JF8.1): the graphs redraw twice after a point move; the server half of that
// question is the file watcher answering our own write-through save.
// OFF the same day — owner accepted JF8.2…JF8.4 live. The watcher line did its job: it showed that
// the second reload is our own write coming back, and that it bumps no reload key.
// ON again 2026-08-05 (QA finding F-0003): a voice was written to disk holding TWO concatenated
// states of itself. The client half names the gesture; this half says which of those writes actually
// reached the file and what the undo-log served back when the journal was rewound.
// OFF again 2026-08-05 (JPI5.1) вместе с клиентской половиной — правило «инструментовку не оставлять
// включённой» (AGENTS.md). Обратный флип — одна строка здесь и одна в journal-diag.ts.
// ON again 2026-08-05 (JPI7.1): два новых симптома — после перезапуска последнее действие показано
// отменённым, и откат к исходному состоянию восстановил не всё. Серверная половина нужна, чтобы
// видеть, каким на самом деле пришёл ref head и что журнал отдал при переоткрытии.
// OFF again 2026-08-05 (JPI7.2) вместе с клиентской половиной — владелец принял обе починки живьём.
// ON again 2026-08-19 (JLR1.1, docs/journal-lag-repro): воспроизведение F-0024. В августовском следе
// запрос, дошедший до сервера и зависший, был неотличим от не ушедшего с клиента — строка писалась
// только ПОСЛЕ успешного append. Теперь у append есть строка на входе («append IN») и длительность на
// выходе (JLR-D2). Клиентская половина оставлена включённой бессрочно словом владельца 2026-08-13;
// эту половину выключит его же слово на JLR4.2.
//
// 2026-08-20, владелец (на вопрос, не пора ли выключить эту половину): «Серверный лог почисть, но не
// выключай логирование, работы ещё много. Более того, в режиме DEV его нужно всегда включать
// автоматически.» Отсюда ДВЕ части, и разделять их важно:
//  * ручной выключатель ниже — прод (AppCore) и песочница uitest; сейчас ВКЛЮЧЁН, работа по журналу
//    продолжается, и выключит его слово владельца, как было заведено;
//  * в дев-режиме след включён БЕЗУСЛОВНО. Это не удобство, а страховка: за август эту пару флагов
//    флипали восемь раз, и следующий, кто выключит ручной выключатель после своего разбора, больше
//    не погасит след тому, кто в этот момент разрабатывает.
// Правило зеркалится клиентской половиной (JOURNAL_DIAG_ENABLED через import.meta.env.DEV) — след
// бесполезен половинами; оно же записано в AGENTS.md.
const JOURNAL_SRV_DIAG_MANUAL = true
const JOURNAL_SRV_DIAG_ENABLED = IS_DEV || JOURNAL_SRV_DIAG_MANUAL

const journalSrvDiag = (aWhat: string, aFields: Record<string, string | number | boolean>): void => {
  if (!JOURNAL_SRV_DIAG_ENABLED) return
  const parts = Object.entries(aFields).map(([k, v]) => `${k}=${String(v)}`).join(" ")
  uiDiagAppend([`        srv [journal-srv] ${aWhat} ${parts}`])
}

const scheduleWatcher = createScheduleWatcher((filePath) => {
  // JF8.1: with write-through (JF-D2) this watcher fires on OUR OWN save, ~300 ms after the write,
  // and the client answers it with a SECOND schedule reload. That second wave is a prime suspect for
  // «сначала фрагмент, потом песочные часы и весь график целиком», so the trail has to say when the
  // watcher spoke and what the file looked like at that moment.
  void stat(filePath)
    .then((info) => journalSrvDiag("schedule watcher -> audio_schedule_changed", {
      file: basename(filePath),
      mtime: info.mtimeMs,
      bytes: info.size,
    }))
    .catch(() => undefined)
  publishAudioEvent({ type: "audio_schedule_changed", filePath })
})

let sessionWatchedPath: string | null = null

// new-project NP2.3 (NP-D5): «это тот же файл?» для держателей старого пути. Сессия движка,
// вотчер расписания и стор проектов получают путь из РАЗНЫХ рук (resolveAllowedAudioFilePath,
// `loaded.file` от движка, тело запроса), и регистр у них расходится штатно. Сравнение идёт той же
// свёрткой, какой стор считает идентичность проекта (PR-D2), — своего второго правила тут заводить
// нельзя. Пустой/отсутствующий путь (сессия ничего не играет) — не совпадение.
const isSameProjectPath = (aCandidate: string | undefined | null, aPath: string): boolean => {
  if (typeof aCandidate !== "string" || aCandidate.trim() === "") {
    return false
  }

  return projectIdentityKey(aCandidate) === projectIdentityKey(aPath)
}

const disposeAudioSession = async (): Promise<void> => {
  if (audioSessionDisposePromise !== null) {
    return audioSessionDisposePromise
  }

  // RTC3.2 (replay-temp-cleanup, RTC-D3), починка F-0044: временный файл реплея не переживает
  // штатное закрытие приложения. Промис берётся ЗДЕСЬ, а дожидается ниже: сразу за этой функцией
  // идёт process.exit(), и брошенный без ожидания unlink мог бы не успеть выполниться — а третий
  // шаг репро находки как раз «закрыть приложение».
  const replayTempReleased = replayAudioControl.releaseTempFile()

  audioSessionDisposePromise = gnauralSession.dispose().catch((error) => {
    const message = error instanceof Error ? error.message : "Failed to dispose audio session"
    console.error(`[server] ${message}`)
  })

  scheduleWatcher.dispose()
  fsBrowserServer.stop() // FB-D2: tear down the loopback file-browse server on shutdown.

  await audioSessionDisposePromise
  await replayTempReleased
}

const exitAfterAudioDispose = (aExitCode: number): void => {
  void disposeAudioSession().finally(() => {
    process.exit(aExitCode)
  })
}

const executeAdminBunActions = async (aRequest: Request): Promise<Response> => {
  try {
    const body = await parseJsonBody(aRequest)
    if (!isRecord(body)) {
      return errorResponse(400, "Invalid admin action payload")
    }

    const buildUi = body.buildUi === true
    const restartBun = body.restartBun === true
    const restartExe = body.restartExe === true

    if (!buildUi && !restartBun && !restartExe) {
      return errorResponse(400, "At least one admin action must be selected")
    }

    const completed: string[] = []
    const scheduled: string[] = []

    if (buildUi) {
      completed.push((await executeBuildUiAction()).action)
    }

    if (restartExe) {
      completed.push((await executeRestartExeAction()).action)
    }

    if (restartBun) {
      scheduled.push(executeRestartBunAction().action)
    }

    return jsonResponse({
      completed,
      scheduled,
    }, restartBun ? 202 : 200)
  } catch (error) {
    const message = error instanceof Error ? error.message : "Admin action failed"
    return errorResponse(500, message)
  }
}

const registerShutdownHandlers = (): void => {
  process.once("SIGINT", () => {
    exitAfterAudioDispose(0)
  })

  process.once("SIGTERM", () => {
    exitAfterAudioDispose(0)
  })

  process.once("beforeExit", () => {
    void disposeAudioSession()
  })
}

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

  // project-store PR2.4 (owner req 9): live in-memory mute for the running engine. Persistence
  // lives in the project's voiceState section; this endpoint only touches the active session.
  if (segments.length === 3 && segments[1] === "audio" && segments[2] === "voice-mute") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || typeof body.path !== "string" || !Array.isArray(body.items)) {
        return errorResponse(400, "path and items must be provided")
      }

      const items: AudioVoiceMuteItem[] = []
      for (const raw of body.items) {
        if (
          !isRecord(raw) ||
          typeof raw.voiceIndex !== "number" ||
          !Number.isInteger(raw.voiceIndex) ||
          raw.voiceIndex < 0 ||
          typeof raw.muted !== "boolean"
        ) {
          return errorResponse(400, "items must be {voiceIndex: int >= 0, muted: boolean}")
        }

        // new-project NP2.7 (NP-D24): `voiceId` НЕОБЯЗАТЕЛЕН — старый клиент шлёт только индекс, — но
        // если пришёл, то обязан быть настоящим адресом: мусор здесь молча увёл бы mute на чужой
        // голос, то есть ровно в ту находку, ради которой поле и заведено.
        if (raw.voiceId === undefined) {
          items.push({ voiceIndex: raw.voiceIndex, muted: raw.muted })
          continue
        }
        if (typeof raw.voiceId !== "number" || !Number.isInteger(raw.voiceId) || raw.voiceId < 0) {
          return errorResponse(400, "voiceId must be an int >= 0 when present")
        }

        items.push({ voiceIndex: raw.voiceIndex, voiceId: raw.voiceId, muted: raw.muted })
      }

      const audioStatus = gnauralSession.getStatus()
      let applied = 0
      if (audioStatus.transportState !== "idle" && audioStatus.filePath === body.path) {
        // new-project NP2.7 (NP-D24): адрес считается по составу голосов, который ЗАГРУЗИЛ движок, а
        // не по дампу файла, с которого считал клиент, — правило и его четыре случая живут в
        // project-voice-state (resolveVoiceMuteTargets) и заперты там юнитами; здесь остаётся
        // ввод-вывод. `applied` считает ФАКТИЧЕСКИ применённое: элемент про голос, которого в
        // играющем составе нет, отброшен и в счёт не идёт.
        const loadedVoices = gnauralSession.getLoadedSchedule()?.voices ?? null
        for (const target of resolveVoiceMuteTargets(items, loadedVoices)) {
          gnauralSession.setVoiceMute(target.voiceIndex, target.muted)
          applied += 1
        }
      }

      const payload: AudioVoiceMuteResponse = { applied }
      return jsonResponse(payload)
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid voice-mute payload"
      return errorResponse(400, message)
    }
  }

  // project-store PR3.1 (PR-D6): the user-data root setting behind the editor settings UI.
  if (segments.length === 2 && segments[1] === "project-settings") {
    if (aRequest.method === "GET") {
      const payload: ProjectSettingsResponse = {
        ...archiveStore.getProjectSettings(),
        effectiveUserDataRoot: resolveEffectiveUserDataRoot(),
      }
      return jsonResponse(payload)
    }

    if (aRequest.method !== "PATCH") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || typeof body.userDataRoot !== "string") {
        return errorResponse(400, "userDataRoot must be provided as a string")
      }

      const userDataRoot = body.userDataRoot.trim()
      if (userDataRoot !== "" && !(await ensureDirectory(userDataRoot))) {
        return errorResponse(400, "userDataRoot must point to an existing directory")
      }

      // QF3 (F-0071, замечание 2 критика): в песочнице корень данных не уводится за забор — иначе
      // перенос дерева проектов ниже, noname, папки проектов и журнал пишут в любую папку машины.
      const fenceProblem = userDataRootFenceProblem(writeFenceRoot, userDataRoot)
      if (fenceProblem !== null) {
        return errorResponse(403, fenceProblem)
      }

      // PR3.2: optionally copy the projects tree from the previous root before switching. The old
      // root is never deleted (manual fallback stays available).
      let migrated: ProjectsMigrationSummary | undefined
      if (body.migrate === true) {
        const previousRoot = resolveEffectiveUserDataRoot()
        const nextRoot = userDataRoot !== "" ? userDataRoot : defaultUserDataRoot()
        migrated = await copyProjectsTree(previousRoot, nextRoot)
      }

      archiveStore.updateProjectSettings({ userDataRoot })
      const payload: ProjectSettingsResponse = {
        ...archiveStore.getProjectSettings(),
        effectiveUserDataRoot: resolveEffectiveUserDataRoot(),
        ...(migrated !== undefined ? { migrated } : {}),
      }
      return jsonResponse(payload)
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid project settings payload"
      return errorResponse(400, message)
    }
  }

  // new-project NP2.5 (NP-D20, допущение к решению): ручка ПРИЁМА умолчаний нового проекта.
  //
  // Умолчания принадлежат клиентским Настройкам (NP-D16) — сервер их не придумывает и не правит, он
  // их ЗАПОМИНАЕТ, чтобы было чем подставить `--fallback-duration` в рендер расписания без
  // собственного конца. Клиент шлёт их при старте и при каждой смене Настроек; ту же форму и ту же
  // запись используют `create-default`/`reset-default`, так что «сервер видел умолчания» наступает
  // уже на старте программы, а не только после захода в Настройки.
  //
  // GET отвечает `{defaults: null}`, когда их ещё не присылали. Именно null, а не подставленный
  // объект: «сервер умолчаний не знает» — это состояние, о котором клиенту надо знать правду.
  if (segments.length === 2 && segments[1] === "new-project-defaults") {
    if (aRequest.method === "GET") {
      const payload: { defaults: NewProjectDefaults | null } = { defaults: archiveStore.getNewProjectDefaults() }
      return jsonResponse(payload)
    }

    if (aRequest.method !== "PUT") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      const checked = rememberNewProjectDefaults(isRecord(body) ? body.defaults : undefined)
      if (!checked.ok) {
        return errorResponse(400, checked.message)
      }

      // Ответ читается из ХРАНИЛИЩА, а не из тела запроса: так ручка отвечает тем, что сервер
      // теперь действительно подставит в рендер, а не тем, что у него попросили записать.
      const payload: { defaults: NewProjectDefaults | null } = { defaults: archiveStore.getNewProjectDefaults() }
      return jsonResponse(payload)
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid new-project defaults payload"
      return errorResponse(400, message)
    }
  }

  // project-store PR1.4 (PR-D5): the "Project" entity REST surface over projectStore.
  if (segments.length === 2 && segments[1] === "projects") {
    if (aRequest.method === "GET") {
      try {
        const payload: ProjectListResponse = { projects: await projectStore.listProjects() }
        return jsonResponse(payload)
      } catch (error) {
        return mapProjectStoreError(error)
      }
    }

    if (aRequest.method === "DELETE") {
      try {
        await projectStore.deleteProject(url.searchParams.get("id") ?? "")
        return new Response(null, { status: 204 })
      } catch (error) {
        return mapProjectStoreError(error)
      }
    }

    return errorResponse(405, "Method not allowed")
  }

  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "open") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || typeof body.path !== "string") {
        return errorResponse(400, "path must be provided as a string")
      }

      const opened = await projectStore.openProject(body.path)
      // F-0011: opening a schedule is also the moment to collect the render pipeline's own
      // leftovers next to it. Its working copies must live in the source directory (Gnaural
      // resolves generators and PCM relative to the schedule), and the `finally` that deletes them
      // does not run when the app is killed mid-render — the owner's folder had ~14 of them.
      // Fire-and-forget and deliberately narrow (see sweepStaleRenderTemps): only our own
      // `<prefix>-<pid>-<uuid>.gnaural` shape, only older than the grace period, never the editor's
      // atomic-save temp.
      // PTF2.2: с переездом копий подметается и <папка проекта>/tmp — а папка исходника продолжает
      // подметаться всегда: там лежит наследие прошлых версий и запасной путь PTF-D1.
      // Путь берётся в константу: проверка `typeof body.path` выше не доходит до замыкания ниже
      // (свойство Record<string, unknown> TS в колбэке заново считает unknown).
      const sourcePath = body.path
      void projectStore.resolveTempDir(sourcePath)
        .catch(() => null)
        .then((aProjectTempDir) => sweepStaleRenderTemps(sourcePath, Date.now(), undefined, aProjectTempDir))
        .then((aSwept) => {
          if (aSwept.removed > 0) {
            console.log(`[render-temps] collected ${aSwept.removed} stale working cop(ies), freed ${Math.round(aSwept.freedBytes / 1024)} KiB`)
          }
        })
        .catch(() => undefined)
      return jsonResponse(opened)
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  // new-project NP2.1 (NP-D2, NP-D3): проект по умолчанию. `create-default` — старт программы:
  // создаёт noname из заготовки, если файла нет, и в любом случае отдаёт путь, который клиент
  // открывает через selectExternalPath. `reset-default` — «Очистить» из Проект→Новый: сносит папку
  // проекта вместе с журналом и переписывает файл той же заготовкой.
  //
  // Умолчания нового проекта живут в клиентских Настройках (NP-D16) и приходят В ТЕЛЕ запроса
  // ОДНИМ объектом `defaults` — сервер своих не знает и ничего не подставляет; форму проверяет
  // projectStore (400 на любое отсутствующее или негодное поле). Ту же форму NP2.5 переиспользует
  // для хранимых умолчаний под `--fallback-duration`, поэтому поле одно и называется так же.
  if (segments.length === 3 && segments[1] === "projects" && (segments[2] === "create-default" || segments[2] === "reset-default")) {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      const defaults = isRecord(body) ? body.defaults : undefined
      // NP2.5 (NP-D20): «та же ручка, что кормит create-default». Умолчания запоминаются ЗДЕСЬ, до
      // обращения к стору: клиент присылает их на старте программы, и это самый ранний момент, в
      // который у сервера вообще появляется чем подставить `--fallback-duration`. Негодная форма
      // не пишется (rememberNewProjectDefaults молчит) и отказом станет ниже — своим, из стора, с
      // его сообщением: двух разных 400 на одну и ту же проверку быть не должно.
      rememberNewProjectDefaults(defaults)
      return jsonResponse(
        segments[2] === "create-default"
          ? await projectStore.createDefaultProject(defaults)
          : await projectStore.resetDefaultProject(defaults)
      )
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "info") {
    if (aRequest.method !== "GET") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const info = await projectStore.getProject(url.searchParams.get("id") ?? "")
      return info === null ? errorResponse(404, "Project not found") : jsonResponse(info)
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "section") {
    if (aRequest.method === "GET") {
      try {
        const id = url.searchParams.get("id") ?? ""
        const name = url.searchParams.get("name") ?? ""
        const payload: ProjectSectionResponse = { id, name, value: await projectStore.getSection(id, name) }
        return jsonResponse(payload)
      } catch (error) {
        return mapProjectStoreError(error)
      }
    }

    if (aRequest.method === "POST") {
      try {
        const body = await parseJsonBody(aRequest)
        if (!isRecord(body) || typeof body.id !== "string" || typeof body.name !== "string") {
          return errorResponse(400, "id and name must be provided as strings")
        }

        return jsonResponse(await projectStore.putSection(body.id, body.name, body.value ?? null))
      } catch (error) {
        return mapProjectStoreError(error)
      }
    }

    return errorResponse(405, "Method not allowed")
  }

  // shadow-model SM2.1 (SM-D1/SM-D6): the schedule shadow. Thin mapping onto schedule-shadow.ts —
  // the route resolves the project and hands over its dir and source path, nothing else. The hash
  // is computed server-side on both read and write, so «is this the same file» has exactly one
  // definition (SM-D3).
  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "shadow") {
    const resolveShadowTarget = async (aId: string): Promise<{ dir: string; source: string } | null> => {
      const info = await projectStore.getProject(aId)
      return info === null ? null : { dir: info.dir, source: info.source.path }
    }

    if (aRequest.method === "GET") {
      try {
        const id = url.searchParams.get("id") ?? ""
        const target = await resolveShadowTarget(id)
        if (target === null) return errorResponse(404, "Unknown project")
        const state = await readScheduleShadow(target.dir, target.source)
        const payload: ProjectShadowResponse = {
          id,
          shadow: state.shadow === null
            ? null
            : { sourceHash: state.shadow.sourceHash, savedAtMs: state.shadow.savedAtMs, schedule: state.shadow.schedule },
          currentHash: state.currentHash,
          currentBytes: state.currentBytes,
          matchesSource: state.matchesSource,
        }
        return jsonResponse(payload)
      } catch (error) {
        return mapProjectStoreError(error)
      }
    }

    if (aRequest.method === "POST") {
      try {
        const body = await parseJsonBody(aRequest)
        if (!isRecord(body) || typeof body.id !== "string") {
          return errorResponse(400, "id must be provided as a string")
        }
        const target = await resolveShadowTarget(body.id)
        if (target === null) return errorResponse(404, "Unknown project")
        if (body.schedule === null || body.schedule === undefined) {
          await clearScheduleShadow(target.dir)
          const cleared: ProjectShadowPutResponse = { id: body.id, sourceHash: null }
          return jsonResponse(cleared)
        }
        const written = await writeScheduleShadow(target.dir, target.source, body.schedule)
        const payload: ProjectShadowPutResponse = { id: body.id, sourceHash: written.sourceHash }
        return jsonResponse(payload)
      } catch (error) {
        return mapProjectStoreError(error)
      }
    }

    return errorResponse(405, "Method not allowed")
  }

  // undo-versioned-log VL3.1 (VL-D4): the append-only commit log. Thin 1:1 mapping onto
  // version-log-store — the routes validate transport shapes only, all semantics live (and are
  // spec-tested) in the store.
  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "undo-log") {
    if (aRequest.method !== "GET") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const perfStart = perfNow()
      const id = url.searchParams.get("id") ?? ""

      if ((await projectStore.getProject(id)) === null) {
        return errorResponse(404, "Project not found")
      }
      const logDir = await resolveUndoLogDir(id)
      if (logDir === null) {
        return errorResponse(400, "Invalid log name")
      }

      const from = url.searchParams.get("from") ?? "main"
      const limitRaw = url.searchParams.get("limit")
      const limit = limitRaw === null ? undefined : Number(limitRaw)
      if (limit !== undefined && (!Number.isFinite(limit) || limit < 0)) {
        return errorResponse(400, "limit must be a non-negative number")
      }

      const untilTypeRaw = url.searchParams.get("untilType")
      if (untilTypeRaw !== null && untilTypeRaw !== "snapshot" && untilTypeRaw !== "delta" && untilTypeRaw !== "meta") {
        return errorResponse(400, "untilType must be snapshot, delta or meta")
      }

      const chain = await versionLogStore.readChain(logDir, {
        from,
        ...(limit === undefined ? {} : { limit }),
        ...(untilTypeRaw === null ? {} : { untilType: untilTypeRaw }),
      })
      const payload: ProjectUndoLogChainResponse = { id, commits: chain.commits, refs: chain.refs, hasMore: chain.hasMore }
      perfLog("GET undo-log (handler)", perfStart, { commits: chain.commits.length })
      journalSrvDiag("chain read", { commits: chain.commits.length, hasMore: chain.hasMore, main: String(chain.refs.main), head: String(chain.refs.head) })
      return jsonResponse(payload)
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  if (segments.length === 4 && segments[1] === "projects" && segments[2] === "undo-log") {
    // undo-orphan-branches (OB-D5): the abandoned-branches listing is the one GET sub-verb.
    if (segments[3] === "branches") {
      if (aRequest.method !== "GET") {
        return errorResponse(405, "Method not allowed")
      }

      try {
        const perfStart = perfNow()
        const id = url.searchParams.get("id") ?? ""
  
        if ((await projectStore.getProject(id)) === null) {
          return errorResponse(404, "Project not found")
        }
        const logDir = await resolveUndoLogDir(id)
        if (logDir === null) {
          return errorResponse(400, "Invalid log name")
        }

        const branches = await versionLogStore.listBranches(logDir)
        const payload: ProjectUndoLogBranchesResponse = { id, branches }
        perfLog("GET undo-log/branches (handler)", perfStart, { branches: branches.length })
        return jsonResponse(payload)
      } catch (error) {
        return mapProjectStoreError(error)
      }
    }

    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const perfStart = perfNow()
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || typeof body.id !== "string") {
        return errorResponse(400, "id must be provided as a string")
      }

      if ((await projectStore.getProject(body.id)) === null) {
        return errorResponse(404, "Project not found")
      }
      const logDir = await resolveUndoLogDir(body.id)
      if (logDir === null) {
        return errorResponse(400, "Invalid log name")
      }

      if (segments[3] === "append") {
        if (!Array.isArray(body.commits)) {
          return errorResponse(400, "commits must be an array")
        }

        // JLR1.1 (JLR-D2): the IN line. Without it a request that reached the handler and hung is
        // indistinguishable from one that never left the client — exactly the gap that kept the
        // F-0024 root cause a guess. Paired with the OUT line below by cid of the first commit.
        journalSrvDiag("append IN", {
          sent: (body.commits as unknown[]).length,
          first: String((body.commits as { cid?: string }[])[0]?.cid),
          advanceMain: body.advanceMain === true,
        })

        const gcRaw = body.gc
        const gcPolicy: VersionLogGcPolicy | undefined = isRecord(gcRaw)
          ? {
              ...(typeof gcRaw.maxCommits === "number" ? { maxCommits: gcRaw.maxCommits } : {}),
              ...(typeof gcRaw.maxAgeMs === "number" ? { maxAgeMs: gcRaw.maxAgeMs } : {}),
              ...(typeof gcRaw.maxBytes === "number" ? { maxBytes: gcRaw.maxBytes } : {}),
            }
          : undefined

        const result = await versionLogStore.append(logDir, body.commits as VersionLogCommitInput[], {
          advanceMain: body.advanceMain === true,
          ...(gcPolicy === undefined ? {} : { gc: gcPolicy }),
        })
        const payload: ProjectUndoLogAppendResponse = {
          id: body.id,
          appended: result.appended,
          skipped: result.skipped,
          rejectedFrom: result.rejectedFrom,
          refs: result.refs,
        }
        perfLog("POST undo-log/append (handler)", perfStart, {
          commits: (body.commits as unknown[]).length,
          appended: result.appended,
        })
        // JF7.5 (owner: «протоколировать… события в бекэнде»): the journal's server half, in the
        // same trail as the client's — so one file answers «did the edit reach the log».
        journalSrvDiag("append", {
          sent: (body.commits as unknown[]).length,
          appended: result.appended,
          skipped: result.skipped,
          rejectedFrom: String(result.rejectedFrom),
          advanceMain: body.advanceMain === true,
          first: String((body.commits as { cid?: string }[])[0]?.cid),
          refsMain: String(result.refs.main),
          refsHead: String(result.refs.head),
          ms: Math.round(perfNow() - perfStart),
        })
        // S3: the accepted prefix IS persisted — a cut batch answers 409 with the same body.
        return jsonResponse(payload, result.rejectedFrom === null ? 200 : 409)
      }

      if (segments[3] === "refs") {
        const mainPresent = "main" in body
        const headPresent = "head" in body
        if (mainPresent && body.main !== null && typeof body.main !== "string") {
          return errorResponse(400, "main must be a cid string or null")
        }
        if (headPresent && body.head !== null && typeof body.head !== "string") {
          return errorResponse(400, "head must be a cid string or null")
        }

        let tags: Record<string, string | null> | undefined
        if (body.tags !== undefined) {
          if (!isRecord(body.tags)) {
            return errorResponse(400, "tags must be an object of name -> cid|null")
          }
          tags = {}
          for (const [name, cid] of Object.entries(body.tags)) {
            if (cid !== null && typeof cid !== "string") {
              return errorResponse(400, "tags must be an object of name -> cid|null")
            }
            tags[name] = cid
          }
        }

        const patch: VersionLogRefsPatch = {
          ...(mainPresent ? { main: body.main as string | null } : {}),
          ...(headPresent ? { head: body.head as string | null } : {}),
          ...(tags === undefined ? {} : { tags }),
        }
        const refs = await versionLogStore.putRefs(logDir, patch)
        const payload: ProjectUndoLogRefsResponse = { id: body.id, refs }
        perfLog("POST undo-log/refs (handler)", perfStart)
        journalSrvDiag("refs", { main: String(refs.main), head: String(refs.head), tags: Object.keys(refs.tags ?? {}).length })
        return jsonResponse(payload)
      }

      if (segments[3] === "clear") {
        await versionLogStore.clear(logDir)
        perfLog("POST undo-log/clear (handler)", perfStart)
        journalSrvDiag("CLEAR (whole log deleted)", {})
        return new Response(null, { status: 204 })
      }

      if (segments[3] === "delete-branch") {
        if (typeof body.tip !== "string") {
          return errorResponse(400, "tip must be provided as a string")
        }

        // OB-D3: 409 when the tip is not a branch tip or a tag protects its exclusive suffix.
        const deleted = await versionLogStore.deleteBranch(logDir, body.tip)
        const payload: ProjectUndoLogDeleteBranchResponse = { id: body.id, deleted }
        journalSrvDiag("delete-branch", { tip: body.tip, deleted })
        perfLog("POST undo-log/delete-branch (handler)", perfStart, { deleted })
        return jsonResponse(payload)
      }

      return errorResponse(404, "Unknown undo-log operation")
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "relink") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || typeof body.id !== "string" || typeof body.path !== "string") {
        return errorResponse(400, "id and path must be provided as strings")
      }

      return jsonResponse(await projectStore.relinkProject(body.id, body.path))
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  // new-project NP2.2 (NP-D4): «Сохранить как» — копия документа И папки проекта под новым путём.
  // Форма тела та же, что у relink (`id` в теле), только вместо нового имени ИСТОЧНИКА приходит
  // путь копии. Каталог по умолчанию (`documents/`) предлагает КЛИЕНТ (NP-D1) — сервер принимает
  // любой абсолютный путь и своего не подставляет; всё остальное (расширение, скрытое имя,
  // коллизии файла и папки проекта) проверяет projectStore, маршрут только раскладывает статусы.
  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "copy") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || typeof body.id !== "string" || typeof body.targetPath !== "string") {
        return errorResponse(400, "id and targetPath must be provided as strings")
      }

      return jsonResponse(await projectStore.copyProject(body.id, body.targetPath))
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  // new-project NP2.3 (NP-D5): «Переименовать» — документ И папка проекта под новым именем одной
  // серверной операцией. Форму имени, коллизии и порядок шагов проверяет projectStore; маршрут
  // отвечает ровно за то, чего стор знать не может, — за держателей СТАРОГО пути в этом процессе.
  // Они отпускаются в хуке, до первого `fs.rename`, иначе Windows отвечает EPERM/EBUSY.
  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "rename") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || typeof body.id !== "string" || typeof body.newName !== "string") {
        return errorResponse(400, "id and newName must be provided as strings")
      }

      return jsonResponse(
        await projectStore.renameProject(body.id, body.newName, {
          async beforeRename(aOldPath) {
            // Сессия движка держит путь в том виде, в каком его вернул resolveAllowedAudioFilePath,
            // а вотчер — в том, какой пришёл в `loaded.file` ОТ ДВИЖКА (ExpandFileName). Регистр у
            // них разойтись может, поэтому сравнение идёт той же свёрткой, какой стор считает
            // идентичность проекта (PR-D2), а не строкой.
            if (isSameProjectPath(gnauralSession.getStatus().filePath, aOldPath)) {
              gnauralSession.stop()
            }
            // Вотчер снимается ЯВНО, а не ожиданием события: stop() публикует idle асинхронно, и
            // обработчик `audio_status idle` (он тоже снимает вотчер) доедет уже после rename.
            // unwatch по той же строке, под которой вотчер заведён, — он ключуется ею буквально.
            if (sessionWatchedPath !== null && isSameProjectPath(sessionWatchedPath, aOldPath)) {
              scheduleWatcher.unwatch(sessionWatchedPath)
              sessionWatchedPath = null
            }
            // Сохранение редактора не атомарно одним вызовом: временный файл рядом, проверка
            // движком, и только потом rename поверх. Переименовать документ посреди этой тройки
            // значит потерять правку.
            await gnauralEditorStore.waitForWrites(aOldPath)
          },
        }),
      )
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  // project-store PR5.1 (PR-D10): the whole project as one portable text bundle.
  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "export") {
    if (aRequest.method !== "GET") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const id = url.searchParams.get("id") ?? ""
      const bundle = await projectStore.exportProject(id)
      return new Response(`${JSON.stringify(bundle, null, 2)}\n`, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "content-disposition": `attachment; filename="${encodeURIComponent(id)}.scpexport.json"`,
        },
      })
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  // project-store PR5.2 (PR-D10): import a bundle; conflict -> 409 unless overwrite.
  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "import") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || body.bundle === undefined) {
        return errorResponse(400, "bundle must be provided")
      }

      return jsonResponse(await projectStore.importProject(body.bundle, body.overwrite === true))
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  // project-store PR4.3: reveal the project folder in the OS file manager (local desktop host).
  if (segments.length === 3 && segments[1] === "projects" && segments[2] === "reveal") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || typeof body.id !== "string") {
        return errorResponse(400, "id must be provided as a string")
      }

      const info = await projectStore.getProject(body.id)
      if (info === null) {
        return errorResponse(404, "Project not found")
      }

      if (process.platform !== "win32") {
        return errorResponse(501, "Reveal is only supported on Windows")
      }

      // explorer.exe exits non-zero even on success — fire and forget.
      Bun.spawn(["explorer.exe", info.dir], { stdin: "ignore", stdout: "ignore", stderr: "ignore" })
      return new Response(null, { status: 204 })
    } catch (error) {
      return mapProjectStoreError(error)
    }
  }

  if (segments.length === 3 && segments[1] === "admin" && segments[2] === "bun-actions") {
    if (aRequest.method === "GET") {
      return jsonResponse(getAdminBunActionStatus())
    }

    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    return executeAdminBunActions(aRequest)
  }

  if (segments.length === 4 && segments[1] === "admin" && segments[2] === "bun-actions") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    if (segments[3] === "build-ui") {
      try {
        return jsonResponse(await executeBuildUiAction())
      } catch (error) {
        const message = error instanceof Error ? error.message : "UI build failed"
        return errorResponse(500, message)
      }
    }

    if (segments[3] === "restart-exe") {
      try {
        return jsonResponse(await executeRestartExeAction())
      } catch (error) {
        const message = error instanceof Error ? error.message : "BodyMonitor.exe restart failed"
        const status = message.includes("Replay is active") ? 409 : 500
        return errorResponse(status, message)
      }
    }

    if (segments[3] === "restart-bun") {
      try {
        return jsonResponse(executeRestartBunAction(), 202)
      } catch (error) {
        const message = error instanceof Error ? error.message : "Bun restart failed"
        return errorResponse(409, message)
      }
    }

    return errorResponse(404, "API route not found")
  }

  if (segments.length === 3 && segments[1] === "audio" && segments[2] === "file") {
    if (aRequest.method !== "GET") {
      return errorResponse(405, "Method not allowed")
    }

    let requestedFormat: LocalAudioFileKind | null
    try {
      requestedFormat = parseRequestedAudioFormat(url.searchParams.get("format"))
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid format query"
      return errorResponse(400, message)
    }

    const requestedPath = url.searchParams.get("path")
    if (requestedPath === null || requestedPath.trim() === "") {
      return errorResponse(400, "path query parameter is required")
    }

    const resolvedFile = resolveAllowedAudioFilePath(
      requestedPath,
      await getAudioAccessRoots(),
    )
    if (resolvedFile === null) {
      return errorResponse(403, "Requested audio file is outside the allowed roots or has an unsupported type")
    }

    if (!(await ensureFile(resolvedFile.filePath))) {
      return errorResponse(404, "Audio file not found")
    }

    const singleLoop = parseBooleanQuery(url.searchParams.get("singleLoop"))
    try {
      return await createAudioFileResponse(resolvedFile.filePath, resolvedFile.fileKind, requestedFormat, singleLoop)
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load audio file"
      return errorResponse(500, message)
    }
  }

  // GT6.1 (owner req. 13, GT-D11): audio cache management. GET = summary (total + per-source +
  // orphans); DELETE = remove by entry (cacheFile), by source, or all. Deletions are guarded to the
  // cache dirs, so no arbitrary path can be removed.
  if (segments.length === 3 && segments[1] === "audio" && segments[2] === "cache") {
    if (aRequest.method === "GET") {
      return jsonResponse(await audioCacheManifest.summary())
    }
    if (aRequest.method === "DELETE") {
      const all = url.searchParams.get("all")
      const source = url.searchParams.get("source")
      const cacheFile = url.searchParams.get("cacheFile")
      // QF11 (F-0078): the answer is what the delete actually did — `{deleted, failed: [{cacheFile, code}]}`.
      // A file another program holds is NOT reported as deleted any more; the client names the reason.
      if (all === "1" || all === "true") {
        return jsonResponse(await audioCacheManifest.clearAll())
      }
      if (source !== null && source.trim() !== "") {
        return jsonResponse(await audioCacheManifest.deleteBySource(source))
      }
      if (cacheFile !== null && cacheFile.trim() !== "") {
        const result = await audioCacheManifest.deleteEntry(cacheFile)
        return result !== null ? jsonResponse(result) : errorResponse(400, "cacheFile is not inside the cache directory")
      }
      return errorResponse(400, "DELETE requires one of: all=1, source, or cacheFile")
    }
    return errorResponse(405, "Method not allowed")
  }

  if (segments.length === 3 && segments[1] === "audio" && segments[2] === "schedule") {
    if (aRequest.method !== "GET") {
      return errorResponse(405, "Method not allowed")
    }

    const requestedPath = url.searchParams.get("path")
    if (requestedPath === null || requestedPath.trim() === "") {
      return errorResponse(400, "path query parameter is required")
    }

    const resolvedFile = resolveAllowedAudioFilePath(
      requestedPath,
      await getAudioAccessRoots(),
    )
    if (resolvedFile === null) {
      return errorResponse(403, "Requested audio file is outside the allowed roots or has an unsupported type")
    }

    if (resolvedFile.fileKind !== "gnaural") {
      return errorResponse(400, "Only .gnaural files support schedule export")
    }

    if (!(await ensureFile(resolvedFile.filePath))) {
      return errorResponse(404, "Audio file not found")
    }

    return dumpGnauralSchedule(resolvedFile.filePath)
  }

  if (
    segments.length === 4 &&
    segments[1] === "audio" &&
    segments[2] === "schedule" &&
    segments[3] === "voice-state"
  ) {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (isRecord(body) && typeof body.path === "string" && Array.isArray(body.patches)) {
        const filePath = body.path
        const patches = body.patches
          .map(parseAudioScheduleVoicePatch)
          .filter((patch): patch is AudioScheduleVoicePatchInput => patch !== null)

        if (patches.length !== body.patches.length || patches.length === 0) {
          return errorResponse(400, "patches must be a non-empty array of valid voice-state patches")
        }

        const result = await gnauralEditorStore.patchVoiceStates(
          patches.map((patch) => ({
            path: filePath,
            voiceId: patch.voiceId,
            hidden: patch.hidden,
            muted: patch.muted,
            color: patch.color,
          })),
          await getAudioAccessRoots(),
        ) as AudioScheduleVoiceBatchPatchResponse

        applyLiveVoiceMuteUpdates(result.filePath, patches, result.items)
        return jsonResponse(result)
      }

      if (
        !isRecord(body) ||
        typeof body.path !== "string" ||
        typeof body.voiceId !== "number" ||
        !Number.isInteger(body.voiceId)
      ) {
        return errorResponse(400, "path and integer voiceId are required")
      }

      if (body.hidden !== undefined && typeof body.hidden !== "boolean") {
        return errorResponse(400, "hidden must be a boolean")
      }

      if (body.muted !== undefined && typeof body.muted !== "boolean") {
        return errorResponse(400, "muted must be a boolean")
      }

      if (body.color !== undefined && typeof body.color !== "string") {
        return errorResponse(400, "color must be a string")
      }

      if (body.hidden === undefined && body.muted === undefined && body.color === undefined) {
        return errorResponse(400, "At least one of hidden, muted, or color is required")
      }

      const result = await gnauralEditorStore.patchVoiceState({
        path: body.path,
        voiceId: body.voiceId,
        hidden: body.hidden,
        muted: body.muted,
        color: body.color,
      }, await getAudioAccessRoots())
      applyLiveVoiceMuteUpdates(result.filePath, [{ voiceId: body.voiceId, muted: body.muted }], [result])

      return jsonResponse(result)
    } catch (error) {
      return mapGnauralEditorError(error)
    }
  }

  if (segments.length === 3 && segments[1] === "audio" && segments[2] === "editor") {
    if (aRequest.method !== "GET") {
      return errorResponse(405, "Method not allowed")
    }

    const requestedPath = url.searchParams.get("path")
    if (requestedPath === null || requestedPath.trim() === "") {
      return errorResponse(400, "path query parameter is required")
    }

    try {
      return jsonResponse(await gnauralEditorStore.loadDocument(requestedPath, await getAudioAccessRoots()))
    } catch (error) {
      return mapGnauralEditorError(error)
    }
  }

  if (segments.length === 4 && segments[1] === "audio" && segments[2] === "editor" && segments[3] === "save") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (
        !isRecord(body) ||
        typeof body.path !== "string" ||
        typeof body.content !== "string" ||
        typeof body.expectedModifiedAtMs !== "number" ||
        !Number.isFinite(body.expectedModifiedAtMs)
      ) {
        return errorResponse(400, "path, content, and expectedModifiedAtMs are required")
      }

      return jsonResponse(await gnauralEditorStore.saveDocument({
        path: body.path,
        content: body.content,
        expectedModifiedAtMs: body.expectedModifiedAtMs,
      }, await getAudioAccessRoots()))
    } catch (error) {
      return mapGnauralEditorError(error)
    }
  }

  // track-editor TE5.1 (TE-D12): validate the per-voice XML escape hatch WITHOUT writing the file.
  // The client splices the user's <voice> block into the current document and sends the whole
  // candidate; Gnaural.exe is the judge, and its parsed schedule is what comes back on success.
  if (segments.length === 4 && segments[1] === "audio" && segments[2] === "editor" && segments[3] === "validate") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }

    try {
      const body = await parseJsonBody(aRequest)
      if (!isRecord(body) || typeof body.path !== "string" || typeof body.content !== "string") {
        return errorResponse(400, "path and content are required")
      }

      // The same roots gate as every other file route: a candidate is validated only for a file the
      // caller is allowed to touch, and only where a .gnaural may live.
      const resolvedFile = resolveAllowedAudioFilePath(body.path, await getAudioAccessRoots())
      if (resolvedFile === null || resolvedFile.fileKind !== "gnaural") {
        return errorResponse(403, "Requested audio file is outside the allowed roots or is not a .gnaural")
      }

      return await validateGnauralCandidate(resolvedFile.filePath, body.content, body.withSchedule === true)
    } catch (error) {
      return mapGnauralEditorError(error)
    }
  }

  // IR6.1: client diagnostics sink -> server/var/ui-diag.log. Instrumentation only; see ui-diag-log.ts.
  if (segments.length === 2 && segments[1] === "ui-diag") {
    if (aRequest.method !== "POST") {
      return errorResponse(405, "Method not allowed")
    }
    const body = await parseJsonBody(aRequest)
    if (!isRecord(body)) {
      return errorResponse(400, "body must be an object")
    }
    if (body.reset === true) {
      uiDiagReset()
    }
    const lines = Array.isArray(body.lines)
      ? body.lines.filter((line): line is string => typeof line === "string")
      : []
    return jsonResponse({ written: uiDiagAppend(lines) })
  }

  // track-editor TE1.2 (TE-D1): /api/audio/editor/{autosave,history,history/content,history/restore}
  // are gone with the `.history` subsystem. /api/audio/editor and /api/audio/editor/save stay —
  // the VISUAL editor's Save uses them (fetch → patchGnauralXml → save → loadGnauralSchedule).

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

  return errorResponse(404, "API route not found")
}

const getPort = (): number => {
  const cliPortArg = Bun.argv.find((arg) => arg.startsWith("--port="))
  const cliPort = cliPortArg ? Number(cliPortArg.slice("--port=".length)) : Number.NaN
  if (Number.isFinite(cliPort) && cliPort > 0) {
    return cliPort
  }

  const envPort = Number(Bun.env.PORT ?? "")
  if (Number.isFinite(envPort) && envPort > 0) {
    return envPort
  }

  return 3300
}

const mimeByExtension: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
}

const serveStatic = async (aPathname: string): Promise<Response> => {
  const normalizedPath = aPathname === "/" ? "/index.html" : aPathname
  const filePath = resolve(publicDir, `.${normalizedPath}`)
  const relativePath = relative(publicDir, filePath)

  if (relativePath.startsWith("..") || isAbsolute(relativePath)) {
    return new Response("Forbidden", { status: 403 })
  }

  const file = Bun.file(filePath)

  if (!(await file.exists())) {
    return new Response("Not found", { status: 404 })
  }

  const extension = extname(filePath).toLowerCase()
  const mime = mimeByExtension[extension] ?? "application/octet-stream"

  return new Response(file, {
    headers: {
      "content-type": mime,
      "cache-control": "no-store"
    }
  })
}

const rewriteGnauralXml = (xmlContent: string, schedule: GnauralScheduleData): string => {
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      isArray: (name) => name === "voice",
    })
    const doc = parser.parse(xmlContent) as Record<string, unknown>
    const root = doc["gnaural"] as Record<string, unknown> | undefined
    if (root == null) return xmlContent

    const voices = root["voice"] as unknown[] | undefined
    if (!Array.isArray(voices)) return xmlContent

    for (let i = 0; i < voices.length; i++) {
      const xmlVoice = voices[i] as Record<string, unknown>
      const schedVoice = schedule.voices[i]
      if (schedVoice == null) continue
      if (schedVoice.typeIndex === 2 && schedVoice.audioFilePath !== "") {
        xmlVoice["description"] = schedVoice.audioFilePath
      }
    }

    const builder = new XMLBuilder({ ignoreAttributes: false })
    return builder.build(doc) as string
  } catch {
    return xmlContent
  }
}

gnauralSession = createGnauralSession(runtimeDir, {
  onEvent(aEvent) {
    if (aEvent.type === "audio_schedule_loaded") {
      const logSessionId = archiveStore.noteAudioScheduleLoaded(aEvent.schedule, aEvent.loadedAtMs ?? null)
      if (logSessionId !== null) {
        void Bun.file(aEvent.filePath).text().then((xmlContent) => {
          archiveStore.noteAudioScheduleContent(logSessionId, rewriteGnauralXml(xmlContent, aEvent.schedule))
        }).catch(() => undefined)
      }

      if (sessionWatchedPath !== null) {
        scheduleWatcher.unwatch(sessionWatchedPath)
      }
      sessionWatchedPath = aEvent.filePath
      scheduleWatcher.watch(sessionWatchedPath)

      // project-store PR2.4: the engine just loaded the file's own (possibly stale) tags. TWO things
      // follow from the project's voiceState, and VSD2.1 (F-0037, QA-I44) is that they are ONE read:
      //
      //   · the SOUND — mute is pushed into the live session by voice INDEX (dump order), only where
      //     it differs from what the file provided;
      //   · the PICTURE — this event carries a schedule, and the client caches it exactly like the
      //     REST dump (stores/audio.ts::handleScheduleLoaded). Publishing the engine's raw parse here
      //     re-opened the finding through a second door: pressing «пуск» blanked the toggle while the
      //     voice went on sounding muted. Measured by uitest/src/scenario-voice-state-play-door.ts.
      //
      // The publish therefore WAITS for the section — one file read — and goes out merged. It is the
      // only event whose publish is deferred; nothing downstream orders itself against it (the
      // «loaded» status is published by the session BEFORE this event, and the client's handler only
      // fills the schedule cache and the duration).
      // VSF1.1 (VSF-D2): порядок доставки — в publishLoadedScheduleOnce, и он там же заперт юнитами.
      // Здесь остаётся ввод-вывод: прочитать секцию (отказ чтения = пустая карта, дальше как без
      // воли проекта) и передать два действия — протолкнуть mute и опубликовать.
      //
      // VSF2.1 (VSF-D3): срока у этого чтения СОЗНАТЕЛЬНО нет, и вот чем это оплачено. Публикация
      // расписания ждёт двух вызовов ниже; измерено на секции размера корпуса (31 голос, 50 замеров,
      // probe-vsf21-section-cost): медиана 0.89 мс, p90 1.22 мс, худшее 2.99 мс. Очереди тут тоже
      // нет — getSection читает файл напрямую, queues.run стоит только у putSection, — так что за
      // чужой записью это чтение не встаёт. Срок в таких числах был бы подогнанной константой:
      // порога, который он охраняет, не существует. Если появится симптом «после пуска расписание
      // приходит с задержкой» — начинать надо с повторения этого замера, а не с добавления срока.
      const loadedSchedule = aEvent.schedule
      void projectVoiceStateMap(aEvent.filePath)
        .catch(() => new Map<number, ProjectVoiceState>())
        .then((states) => {
          publishLoadedScheduleOnce(
            loadedSchedule,
            states,
            (aStates) => {
              // new-project NP1.4 (NP-D17): само правило «id секции -> индекс ЭТОГО расписания»
              // уехало в project-voice-state (voiceMuteItemsByIndex) и заперто там юнитом на СДВИГ:
              // здесь остались ввод-вывод и проверка, что говорим о том же файле. Пока голоса не
              // добавляли и не удаляли, id и индекс совпадали; NP1.4 даёт редактору и то, и другое.
              if (gnauralSession.getStatus().filePath !== aEvent.filePath) {
                return
              }
              for (const item of voiceMuteItemsByIndex(loadedSchedule.voices, aStates)) {
                gnauralSession.setVoiceMute(item.voiceIndex, item.muted)
              }
            },
            (aSchedule) => publishAudioEvent({ ...aEvent, schedule: aSchedule }),
          )
        })
        // Досюда доходит только падение САМОЙ публикации: гасим, чтобы не было необработанного
        // отказа промиса, и НЕ публикуем повторно — вторая публикация и была бы находкой.
        .catch(() => undefined)
      // Публикация этого события уехала внутрь — общий хвост её продублировал бы.
      return
    }

    if (aEvent.type === "audio_status" && aEvent.transportState === "idle") {
      if (sessionWatchedPath !== null) {
        scheduleWatcher.unwatch(sessionWatchedPath)
        sessionWatchedPath = null
      }
    }

    publishAudioEvent(aEvent)
  },
})

// FB1.3/FB1.4 (FB-D2): the file-browse capability runs on its OWN loopback-only (127.0.0.1) HTTP
// server, unreachable over the LAN. The main server only advertises its URL via /api/fs/info, and
// only to loopback callers.
const fsProviderRegistry = createFsProviderRegistry()
fsProviderRegistry.register(localFsProvider)
const fsBrowserServer: FsBrowserServer = startFsBrowserServer(fsProviderRegistry)

server = Bun.serve<SocketData>({
  port: getPort(),
  // access-preset-root AR1.1 (AR-D1): bind loopback-only. The whole-machine file access this server
  // grants is now safe behind 127.0.0.1 — no LAN client can reach it — so "write any file by default"
  // (AR-D2) is safe. AC3.2's per-endpoint loopback gates become redundant but are kept (defense in
  // depth). NOTE: this removes LAN access to the UI, reversing AC-D6.
  hostname: "127.0.0.1",
  idleTimeout: SERVER_IDLE_TIMEOUT_SEC,
  async fetch(aRequest, aServer) {
    const url = new URL(aRequest.url)

    if (url.pathname === "/ws/ui") {
      const ok = aServer.upgrade(aRequest, {
        // AC3.2 (audio-panel-cleanup): remember the client's address so the spectrogram-open handler
        // (which reads whole-machine files via the fs-browser roots) can restrict itself to loopback.
        data: { kind: "ui", clientIp: aServer.requestIP(aRequest)?.address ?? null }
      })
      return ok ? undefined : new Response("WebSocket upgrade failed", { status: 400 })
    }

    // FB-D2: only same-machine (loopback) callers may discover the file-browse server. Remote
    // clients get available:false and cannot reach the 127.0.0.1 bind regardless.
    if (url.pathname === "/api/fs/info") {
      const clientIp = aServer.requestIP(aRequest)?.address ?? null
      const available = isLoopbackAddress(clientIp)
      return jsonResponse({
        available,
        url: available ? fsBrowserServer.url : null,
        providers: available ? fsProviderRegistry.ids() : [],
      })
    }

    // AC3.2 (audio-panel-cleanup, Q2=b): the audio byte/schedule-serving endpoints now read from the
    // fs-browser roots (the whole machine), so — like the fs-browser itself (FB-D2) — restrict them to
    // loopback callers. A LAN client keeps the UI/WS but cannot pull arbitrary machine files as bytes.
    if (url.pathname === "/api/audio/file" || url.pathname === "/api/audio/schedule") {
      if (!isLoopbackAddress(aServer.requestIP(aRequest)?.address ?? null)) {
        return errorResponse(403, "Audio file access is restricted to same-machine (loopback) callers")
      }
    }

    const apiResponse = await handleApiRequest(aRequest)
    if (apiResponse !== null) {
      return apiResponse
    }

    return serveStatic(url.pathname)
  },
  websocket: {
    open(aSocket) {
      aSocket.subscribe("ui")
      handleUiOpen(aSocket, processManager, {
        audioSession: gnauralSession,
        archiveStore,
        getAudioAccessRoots,
        replayManager,
        replayAudioControl,
        replayPublisher: server,
        scheduleWatcher,
        spectrogramWavCache,
        spectrogramTileCacheDir,
        spectrogramChunkCacheDir,
        projectVoiceMuteMap,
        projectTempDir,
        fallbackDurationSec,
      })
    },
    async message(aSocket, aMessage) {
      const text = typeof aMessage === "string" ? aMessage : Buffer.from(aMessage).toString("utf8")
      await handleUiMessage(aSocket, processManager, text, {
        audioSession: gnauralSession,
        archiveStore,
        getAudioAccessRoots,
        replayManager,
        replayAudioControl,
        replayPublisher: server,
        scheduleWatcher,
        spectrogramWavCache,
        spectrogramTileCacheDir,
        spectrogramChunkCacheDir,
        projectVoiceMuteMap,
        projectTempDir,
        fallbackDurationSec,
      })
    },
    close(aSocket) {
      handleUiClose(aSocket, {
        audioSession: gnauralSession,
        archiveStore,
        getAudioAccessRoots,
        replayManager,
        replayAudioControl,
        replayPublisher: server,
        scheduleWatcher,
        spectrogramWavCache,
        spectrogramTileCacheDir,
        spectrogramChunkCacheDir,
        projectVoiceMuteMap,
        projectTempDir,
        fallbackDurationSec,
      })
    }
  }
})

registerShutdownHandlers()

console.log(`[server] listening on http://localhost:${server.port}`)
console.log(`[server] file-browse (loopback-only): ${fsBrowserServer.url}`)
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

// wave-spectrum-cache WC3.1: keep the spectrogram-overview tile cache within its size budget.
void pruneSpectrogramTileCache()
setInterval(() => {
  void pruneSpectrogramTileCache()
}, SPECTROGRAM_TILE_CACHE_PRUNE_INTERVAL_MS).unref()

void ensureBodyMonitorRunning(server)

// WP2.2: non-fatal boot health-check for the bundled spectrogram worker.
void checkSpectrogramWorkerHealth().then((health) => {
  if (health.ok) {
    console.log(`[server] spectrogram worker OK: ${health.exePath}`)
  } else {
    console.warn(`[server] spectrogram worker unavailable (${health.stage}): ${health.message}`)
  }
})

