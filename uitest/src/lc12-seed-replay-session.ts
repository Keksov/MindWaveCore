// LC1.2 — ЗАСЕВ АРХИВНОЙ СЕССИИ ДЛЯ РЕПЛЕЯ. Запускается ПОД BUN, а не под node: хранилище журналов
// использует `bun:sqlite`, которого у node нет.
//
// ЗАЧЕМ. Шестой чужой маршрут запуска аудио — РЕПЛЕЙ (`server.ts`, `replayManager.audioControl
// .start()`): он пишет временный `mindwave-gnaural-replay-<uuid>.gnaural` в %TEMP% и запускает его.
// Достучаться до него можно только через архивную сессию журнала, у которой есть события И
// сохранённое содержимое .gnaural. В свежей песочнице архив пуст, поэтому сессию надо посеять.
//
// ПОЧЕМУ ЧЕРЕЗ НАСТОЯЩЕЕ ХРАНИЛИЩЕ, А НЕ INSERT-АМИ. Урок проекта «зови в пробе настоящую функцию»:
// самодельный INSERT по угаданной схеме дважды давал уверенный неверный диагноз. Здесь зовётся
// ровно тот `createLogArchiveStore`, которым пользуется сервер, и ровно те его методы, которыми
// сессию заводит живой поток событий.
//
// ЗАПУСК (из ЛЮБОГО каталога, пути абсолютные):
//   server/bun.exe run uitest/src/lc12-seed-replay-session.ts <runtimeDir> <gnauralFilePath>
// Печатает одну строку `SESSION_ID=<n>` — её читает проба.
import { readFileSync } from "node:fs"

import { createLogArchiveStore } from "../../server/log-db"

const runtimeDir = process.argv[2]
const gnauralPath = process.argv[3]
if (runtimeDir === undefined || gnauralPath === undefined) {
  console.error("нужны два аргумента: <runtimeDir> <gnauralFilePath>")
  process.exit(2)
}

const fileContent = readFileSync(gnauralPath, "utf8")
const store = createLogArchiveStore(runtimeDir)
const runId = "lc12-seed-run"
const snapshot = {
  state: "running" as const,
  sessionState: "running" as const,
  runId,
  commandLine: "BodyMonitor.exe --lc12-seed",
}

// Расписание, которое ляжет в поле audio_schedule_json и вернётся в событии replay_started.
// Содержимое здесь роли не играет: аудио реплей берёт из audio_file_content, а не отсюда.
const schedule = {
  filePath: gnauralPath,
  title: "LC1.2 seed",
  author: "uitest LC1.2",
  description: "посеянная сессия для шестого маршрута запуска — реплея",
  totalTimeSec: 600,
  loopCount: 1,
  overallVolL: 1,
  overallVolR: 1,
  stereoSwap: false,
  voiceCount: 0,
  voices: [],
}

// 1. Сессия заводится тем же путём, что и живая: конфигурация + старт stdio.
store.noteBrowserMessage({ type: "bodymonitor_stdio_configure", params: ["--lc12-seed"] } as never, snapshot)
const startedAtMs = Date.now()
store.noteBrowserMessage({ type: "bodymonitor_stdio_start" } as never, snapshot, schedule as never, startedAtMs)

// 2. События с настоящими именами данных устройства (`e: "hr"` входит в REAL_DEVICE_DATA_EVENT_NAMES)
//    — иначе сессия останется без has_device_data, а `listSessionEvents` вернёт пусто и реплей
//    откажется словами «Archived log has no events to replay».
//
//    ВРЕМЯ СОБЫТИЙ ЗАДАЁТСЯ ПОЛЕМ `ep` ВНУТРИ СОБЫТИЯ, А НЕ ВРЕМЕНЕМ ВСТАВКИ. Это я выяснил
//    прогоном, а не чтением, и записываю прямо здесь, потому что дважды на этом ошибся:
//      · первый прогон засеял пять событий подряд — реплей прошёл их мгновенно и прислал
//        `replay_finished` через 11 мс после `replay_started`, аудио не запустилось вовсе;
//      · второй прогон разнёс вставки настоящими паузами (разброс `created_at` 20 039 мс) — и
//        реплей СНОВА закончился за 7 мс.
//    Причина: шкалу реплея строит `getArchivedEventTimestampMs` (`server/log-replay.ts:114`), а он
//    берёт время НЕ из `created_at`, а из `parsedJson` события — `ep` (эпоха в секундах) или `t`
//    (строка ISO), см. `protocol.ts:1447`. Без этих полей время события `null`, задержки нет,
//    реплей пробегает всю сессию мгновенно. Поэтому события несут `ep`, а сеются без пауз.
const EVENTS = Number(process.argv[4] ?? 7)
const GAP_SEC = Number(process.argv[5] ?? 5)
const baseEpochSec = Math.floor(startedAtMs / 1000)
for (let i = 0; i < EVENTS; i += 1) {
  const ep = baseEpochSec + i * GAP_SEC
  store.captureServerEvent({
    type: "bodymonitor_output",
    runId,
    stream: "stdout",
    line: `{"e":"hr","ep":${ep},"v":${60 + i}}`,
    parsedJson: { e: "hr", ep, v: 60 + i },
  } as never)
}

const sessionId = store.noteAudioScheduleLoaded(schedule as never, startedAtMs)
if (sessionId === null) {
  console.error("не удалось привязать расписание к сессии — активной monitor-сессии нет")
  process.exit(3)
}
// 3. Содержимое .gnaural — именно его реплей выльет во временный файл в %TEMP% и запустит.
store.noteAudioScheduleContent(sessionId, fileContent)

// 4. Сессию надо ЗАКРЫТЬ: пока она активна, `startReplay` отказывает («Stop the active scan or
//    monitoring session before replay»).
store.captureServerEvent({ type: "bodymonitor_exit", runId, exitCode: 0 } as never)

const check = store.getSession(sessionId)
const events = store.listSessionEvents(sessionId, 0, 1)
const audio = store.getSessionAudioFileContent(sessionId)
const all = store.getAllSessionEvents(sessionId)
// Разброс меряется по ШКАЛЕ РЕПЛЕЯ (`ep` внутри события), а не по времени вставки: именно `ep`
// задаёт, сколько реплей будет идти, и именно на этом различии сорвались два первых прогона.
const eps = all
  .map((aRecord) => (aRecord.payload as { parsedJson?: { ep?: number } }).parsedJson?.ep)
  .filter((aEp): aEp is number => typeof aEp === "number")
const spanSec = eps.length === 0 ? 0 : Math.max(...eps) - Math.min(...eps)
console.error(
  `[seed] сессия ${sessionId}: события ${events.length > 0 ? `есть (${all.length}, шкала реплея ${spanSec} с)` : "НЕТ"}, ` +
    `audio_file_content ${audio === null ? "НЕТ" : `${audio.length} байт`}, ` +
    `active=${store.hasActiveSession()}, статус=${check?.status ?? "?"}`,
)
store.close()
console.log(`SESSION_ID=${sessionId}`)
