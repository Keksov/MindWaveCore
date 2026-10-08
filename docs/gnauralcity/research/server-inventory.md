# Инвентаризация MindWaveCore/server для разреза (GCY0.3)

Только чтение и замеры: правок в репозиториях, тестовых прогонов и запусков сервера не было.
Все ссылки `файл:строка` — относительно `MindWaveCore/server/`, если не указан репозиторий.

## Редакции, против которых мерено

| Репозиторий | `git rev-parse --short HEAD` |
|---|---|
| MindWaveCore | `5403922` (в рабочем дереве изменены только `server/app.cfg`, `server/vendor/spectrumcore/win64/manifest.json`) |
| GnauralCore | `7ff986f` (коммит 2026-10-07 22:30) |
| BodyMonitorCore | `68f6519` |

Размеры: `MindWaveCore/server/*.ts` — 11 288 строк без тестов (30 файлов, считая `protocol-alias.d.ts`), 8 334 строки тестов (17 файлов).
`GnauralCore/server` — 14 848 строк всего, 7 040 без тестов.

## A. Классификация файлов server/*.ts (без тестов)

Классы: AUDIO — чистый аудио-домен; BM — BodyMonitor/ЭЭГ-архив; SHELL — каркас; MIXED — смесь; EEG+AUDIO — звук под управлением ЭЭГ-режимов/архива.

| Файл | Строк | Класс | Кто импортирует (в server/) | Что импортирует (за пределами node:*) |
|---|---:|---|---|---|
| `server.ts` | 3040 | MIXED (см. B) | точка входа (`bun run server.ts`: `package.json` scripts, `app.cfg`, `uitest/src/sandbox.ts:150`); текстом читают `full-export-end-rule.test.ts:34` и 2 теста GnauralCore | см. B; `fast-xml-parser` (`server.ts:7`) |
| `ui-ws-handler.ts` | 486 | MIXED: AUDIO + BM + EEG+AUDIO + replay | `server.ts:40`, `audio-start-cancel.test.ts:26`, `replay-temp-cleanup.test.ts:24` | `./log-db`(тип), `./log-replay`(тип), `./alpha-relaxation-schedule`, `./sleep-drowse-schedule`, `./protocol`, `./fs-browser-server` (`isLoopbackAddress`), `./replay-audio-control`(тип), `./ui-diag-log`, `BodyMonitorCore/server` (тип `AppSession`, :9), `GnauralCore/server` (index: `resolveAllowedAudioFilePath`, `SpectrogramAudioSource`, `SpectrogramSession`, типы, :10-17), `GnauralCore/server/protocol` (:18) |
| `app-ws-handler.ts` | 22 | мёртвый код (SHELL-заготовка) | никто (поиск `*.ts,*.js,*.json` по всему MindWaveCore: только свой файл) | `bun`(тип) |
| `publish.ts` | 120 | BM | `server.ts:36` | `./process-manager`(типы), `./protocol` |
| `process-manager.ts` | 1 | BM (реэкспорт) | `log-db.ts:9`, `publish.ts:2` | `BodyMonitorCore/server/process-manager` (`:1`) |
| `app-session.ts` | 1 | BM (реэкспорт) | `log-replay.ts:1` | `BodyMonitorCore/server/app-session` (`:1`) |
| `protocol.ts` | 1 | SHELL (реэкспорт общего протокола) | 12 файлов server/ (с тестами) (в т.ч. все классы) | `SharedPasCore/ts/protocol` (`:1`) |
| `protocol-alias.d.ts` | 15 | SHELL (только типы) | алиас `@protocol` в `tsconfig.json` | `SharedPasCore/ts/protocol` (`:15`) |
| `log-db.ts` | 1264 | BM + AUDIO-примесь (см. B3) | `server.ts:25`, `log-replay.ts:2`, `ui-ws-handler.ts:2`(тип), `new-project-defaults.test.ts:27`, `uitest/src/lc12-seed-replay-session.ts:19` | `bun:sqlite`, `./log-chart`, `./noname-template` (`checkNewProjectDefaults`, :8), `./process-manager`(тип), `./protocol` |
| `log-chart.ts` | 209 | BM | `log-db.ts:4` | `./protocol` |
| `log-replay.ts` | 561 | BM + хук звука (EEG+AUDIO) | `server.ts:27`, `ui-ws-handler.ts:3`(тип) | `./app-session`(тип), `./log-db`(тип), `./protocol` |
| `replay-audio-control.ts` | 217 | EEG+AUDIO (ЕДИНСТВЕННОЕ место, где архив ведёт звук) | `server.ts:28`, `ui-ws-handler.ts:8`(тип), 2 теста | `GnauralCore/server` (тип `GnauralSession`, :26) |
| `alpha-relaxation-schedule.ts` | 60 | EEG+AUDIO | `ui-ws-handler.ts:4` | нет (читает файл из BodyMonitorCore по пути, :9-16) |
| `sleep-drowse-schedule.ts` | 61 | EEG+AUDIO | `ui-ws-handler.ts:5` | нет (то же, :9-16) |
| `project-store.ts` | 1961 | AUDIO | `server.ts:29`, `version-log-store.ts:18` (значение `SerialQueues`), 3 теста | `./protocol`, `./noname-template`, `./version-log-store`(тип), `./local-name-rule`, `./write-fence` |
| `version-log-store.ts` | 1264 | AUDIO | `server.ts:32`, `project-store.ts:20`(тип), `probe-f0013-orphan.ts:10`, 5 тестов | `./project-store` (`SerialQueues`, :18 — цикл с типом), `./undo-log-perf-log` |
| `project-voice-state.ts` | 272 | AUDIO | `server.ts:26`, тест | нет |
| `schedule-shadow.ts` | 109 | AUDIO | `server.ts:34`, `project-store.test.ts:35` | нет |
| `noname-template.ts` | 119 | AUDIO | `server.ts:31`, `project-store.ts:18`, `log-db.ts:8`, 3 теста | `GnauralCore/ui/composables/noname-template`, `GnauralCore/ui/composables/voice-types` (:32-33) — серверный код тянет UI-модули GnauralCore |
| `audio-cache-key.ts` | 61 | AUDIO | `server.ts:21`, 2 теста | `GnauralCore/server/gnaural-audible-scope` (:15) |
| `audio-cache-manifest.ts` | 317 | AUDIO | `server.ts:20`, тест | нет |
| `fs-browser-provider.ts` | 78 | AUDIO (обобщённый реестр провайдеров) | `server.ts:22`, `fs-browser-local.ts`, `fs-browser-server.ts` | `./protocol` |
| `fs-browser-local.ts` | 362 | AUDIO | `server.ts:23`, 2 теста | `./fs-browser-log`, `./local-name-rule`, `./write-fence` |
| `fs-browser-server.ts` | 317 | AUDIO (но `ensureLoopbackNoProxy`/`isLoopbackAddress` — SHELL-утилиты, см. D) | `server.ts:24`, `ui-ws-handler.ts:7`, тест | `./fs-browser-provider`, `./fs-browser-log` |
| `fs-browser-log.ts` | 38 | AUDIO-диагностика (SHELL по виду) | `fs-browser-local.ts:22`, `fs-browser-server.ts:16` | нет |
| `local-name-rule.ts` | 69 | AUDIO (правило имён файлов Windows) | `project-store.ts:22`, `fs-browser-local.ts:23`, 2 теста | нет |
| `write-fence.ts` | 80 | AUDIO (песочничный заборчик записи) | `server.ts:37`, `project-store.ts:24`, `fs-browser-local.ts:24`, тест | `GnauralCore/server/audio-file-utils` (`isPathInsideBase`, :26) |
| `ui-diag-log.ts` | 41 | SHELL по виду, AUDIO по потребителям (см. D) | `server.ts:35`, `ui-ws-handler.ts:19` | нет |
| `undo-log-perf-log.ts` | 89 | SHELL по виду, AUDIO по потребителям (выключен: `UNDO_LOG_PERF_LOG_ENABLED = false`, :28) | `server.ts:33`, `version-log-store.ts:19` | нет |
| `probe-f0013-orphan.ts` | 52 | AUDIO (одноразовая проба, не импортируется) | никто | `./version-log-store` |

Сумма «ядра аудио-домена» (project-store, version-log-store, fs-browser-{local,log,provider,server}, audio-cache-{key,manifest}, noname-template, schedule-shadow, project-voice-state, write-fence) — **4 978 строк**; с `local-name-rule.ts` — 5 047. BodyMonitorCore/server (`app-session.ts`, `process-manager.ts`, `protocol.ts`, `index.ts`) этих модулей не импортирует (см. «Неверные утверждения»).

Серверные модули BM, физически лежащие в `MindWaveCore/server`: `publish.ts`, `log-db.ts`, `log-chart.ts`, `log-replay.ts` (1 + 120 + 1264 + 209 + 561 = ~2 150 строк) — они **не переедут**.

Проверка «аудио-модули без упоминаний BM»: `grep -ci "bodymonitor|eeg|log-db|archiveStore|processManager"` по 12 модулям ядра аудио-домена и `local-name-rule` дал 0 в каждом.

## B. Карта server.ts (3040 строк)

### B1. HTTP-ручки

Главный `fetch` — `server.ts:2902`; порядок: `/ws/ui` upgrade (:2905) → `GET /api/fs/info` (:2916) → loopback-замок для `/api/audio/file` и `/api/audio/schedule` (:2929) → `handleApiRequest` (:2935, определён :1543) → `serveStatic` (:2940, определён :2751). Все `/api/*` разбираются одной функцией `handleApiRequest` по `segments`.

| Строки | Метод + путь | Класс | Состояние/модули |
|---|---|---|---|
| :1551 | GET `/api/logs` | BM | `archiveStore.listSessions` |
| :1570 | GET/PATCH `/api/log-settings` | BM | `archiveStore` |
| :1594 | POST `/api/audio/voice-mute` | AUDIO | `gnauralSession.getStatus/getLoadedSchedule/setVoiceMute` (:1631-1641), `resolveVoiceMuteTargets` |
| :1655 | GET/PATCH `/api/project-settings` | AUDIO, но хранится в `archiveStore` (BM-БД) | `archiveStore.get/updateProjectSettings` (:1658,1695), `userDataRootFenceProblem` (:1681), `copyProjectsTree` (:1692) |
| :1718 | GET/PUT `/api/new-project-defaults` | AUDIO, но хранится в `archiveStore` | `archiveStore.get/updateNewProjectDefaults` (:1720,1737, запись :116) |
| :1746 | GET/DELETE `/api/projects` | AUDIO | `projectStore` |
| :1768 | POST `/api/projects/open` | AUDIO | `projectStore.openProject`, `sweepStaleRenderTemps` (GnauralCore, :1794) |
| :1816 | POST `/api/projects/create-default`, `/reset-default` | AUDIO (+ запись умолчаний в `archiveStore`, :1829) | `projectStore` |
| :1840 | GET `/api/projects/info` | AUDIO | |
| :1853 | GET/POST `/api/projects/section` | AUDIO | |
| :1885 | GET/POST `/api/projects/shadow` | AUDIO | `schedule-shadow` |
| :1939 | GET `/api/projects/undo-log` | AUDIO | `versionLogStore.readChain`, `perfLog`, `journalSrvDiag` |
| :1982 (подмаршруты :1984 branches GET; POST: :2029 append, :2084 refs, :2120 clear, :2127 delete-branch) | `/api/projects/undo-log/*` | AUDIO | `versionLogStore` |
| :2146 / :2168 | POST `/api/projects/relink`, `/copy` | AUDIO | `projectStore` |
| :2189 | POST `/api/projects/rename` | AUDIO, **вшит в сессию звука** | хук `beforeRename` трогает `gnauralSession.stop()` (:2207-2209), `scheduleWatcher.unwatch` + `sessionWatchedPath` (:2213-2215), `gnauralEditorStore.waitForWrites` (:2220) |
| :2230 / :2252 | GET `/export`, POST `/import` | AUDIO | |
| :2270 | POST `/api/projects/reveal` | AUDIO (+ `explorer.exe`, win32) | |
| :2298 | GET/POST `/api/admin/bun-actions` | SHELL | `executeAdminBunActions` (:1489) |
| :2310 | POST `/api/admin/bun-actions/build-ui` (:2315) | SHELL (`uiDir`, `bun run build`) | |
| | …`/restart-exe` (:2324) | **BM** (`replayManager.stopReplay`, `processManager.stop`, `ensureBodyMonitorRunning`, :1185-1195) | |
| | …`/restart-bun` (:2334) | SHELL; ждёт `disposeAudioSession` (AUDIO) через `exitAfterAudioDispose` (:1233,1483) | |
| :2346 | GET `/api/audio/file` | AUDIO | `getAudioAccessRoots`, рендер/кэш; loopback-замок :2929 |
| :2388 | GET/DELETE `/api/audio/cache` | AUDIO | `audioCacheManifest` |
| :2413 | GET `/api/audio/schedule` | AUDIO | `dumpGnauralSchedule` (:823); loopback-замок :2929 |
| :2442 | POST `/api/audio/schedule/voice-state` | AUDIO | `gnauralEditorStore.patchVoiceState(s)`, `applyLiveVoiceMuteUpdates` → `gnauralSession.setVoiceMute` (:2475,2511) |
| :2519 / :2536 / :2566 | GET `/api/audio/editor`, POST `/editor/save`, POST `/editor/validate` | AUDIO | `gnauralEditorStore`, `validateGnauralCandidate` (:939) |
| :2591 | POST `/api/ui-diag` | SHELL по виду, потребители — аудио-клиент (`journal-diag.ts:88`, `resynth-diag.ts:76` в GnauralCore/ui) | `uiDiagAppend/Reset` |
| :2612 | GET/PATCH/DELETE `/api/logs/:id`; :2693 GET `…/events`; :2714 GET `…/chart` | BM | `archiveStore` |
| :2916 | GET `/api/fs/info` | AUDIO (file-browser) | `fsBrowserServer.url`, `fsProviderRegistry.ids()` |
| :2751 | статика `public/` | SHELL | `publicDir` (:73) |

Отдельный loopback-сервер файлового браузера (`fs-browser-server.ts:242`, `hostname 127.0.0.1`, **`port: 0`** — порт динамический, `idleTimeout: 255`): `GET /fs/roots`, `/fs/list`, `/fs/stat`, `POST /fs/mkdir`, `/fs/clientlog` (`fs-browser-server.ts:158-219`, ветки по `route`).

### B2. WebSocket-сообщения (канал `/ws/ui`, единственный; подписка на тему `"ui"`, :2944)

Браузер → сервер, диспетчер `handleUiMessage` (`ui-ws-handler.ts:216`):

| Тип | Строки | Класс | Куда идёт |
|---|---|---|---|
| `spectrogram:open/reconfigure/get-tile/point-query/area-query/close/get-peaks` (7 типов, `SharedPasCore/ts/spectrogram-protocol.ts:46-110`) | `ui-ws-handler.ts:231-237` | AUDIO | `SpectrogramSession.handle` (GnauralCore), на сокет |
| `ui_echo` | :252 | SHELL (эхо живости) | ответ `ui_echo_ack` на тот же сокет |
| `audio_start` / `audio_stop` / `audio_pause` / `audio_resume` / `audio_seek` / `audio_set_volume` | :277 / :292 / :298 / :303 / :308 / :313 | AUDIO | `audioSession.*` |
| `audio_subscribe_schedule` | :342 | AUDIO | `scheduleWatcher.watch/unwatch` + `socketWatchedPath` (:62) |
| `audio_alpha_relaxation_start/stop`, `audio_sleep_drowse_start/stop` | :318 / :324 / :330 / :336 | EEG+AUDIO | `startAlphaRelaxationAudio` (:174), `startSleepDrowseAudio` (:185) |
| `bodymonitor_request_alpha_relaxation_start/stop`, `…_sleep_drowse_start/stop` | :362 / :372 / :377 / :387 | EEG+AUDIO, **путь без клиента** (см. C) | те же функции |
| `replay_start/stop/pause/seek/set_speed` | :392 / :400 / :408 / :415 / :422 | BM (+ звук через `replayAudioControl`) | `replayManager` |
| `bodymonitor_server_list_devices` / `_ping_device` / `_diagnose_eeg` | :444 / :449 / :455 | BM | `aProcessManager` |
| `bodymonitor_stdio_configure/start/stop/setparam/quit` | :461 / :466 / :471 / :476 / :481 | BM | `aProcessManager` |

Хвост диспетчера для всех НЕ-аудио, НЕ-replay сообщений: если идёт replay — он останавливается (:429-435); затем `archiveStore.noteBrowserMessage(parsed, processState, audioSession.getLoadedSchedule(), audioSession.getLoadedScheduleStartedAtMs())` (:437-442) — BM-архив записывает аудио-расписание, активное в момент BM-команды. Фильтр «аудио / не аудио» — `type.startsWith("audio_")` (`SharedPasCore/ts/protocol.ts:1273`), поэтому добавление нового типа `audio_*` автоматически попадает в аудио-ветку.

Открытие сокета (`handleUiOpen`, :195): шлёт `bodymonitor_status`, `audio_status`, снимки replay (:200-213). Закрытие (`handleUiClose`, :132): снимает `scheduleWatcher`, диспозит `SpectrogramSession`.

Сервер → браузер: `AudioServerEvent` (8 типов: `audio_status/progress/error/exit/render_progress/render_done/schedule_loaded/schedule_changed`, `protocol.ts:1222-1230`) публикуются `publishAudioEvent` (`server.ts:1383`, `server.publish("ui", …)`); BM-события — `createPublishCallbacks` (`publish.ts`) и `replay_*` (`protocol.ts:1201-1220`); `spectrogram:*` и `spectrogram:sound-prep` — адресно на сокет. **Один общий канал** и один общий union `ServerEvent = BodyMonitorServerEvent | AudioServerEvent | UiEchoAckEvent` (`protocol.ts:1238`).

`app-ws-handler.ts` (`AppSocketData`, `handleAppMessage`) в `server.ts` не подключён — маршрута `/ws/app` нет.

### B3. Модульное состояние верхнего уровня server.ts и места, где разрез НЕ чистый

| Имя (строка) | Класс | Кто разделяет |
|---|---|---|
| `hostDir = import.meta.dir` (:62), `publicDir` (:73), `uiDir` (:74) | SHELL | `restart-bun` (:1213), статика, `build-ui` |
| `workspaceRoot` (:63) | BM | только `createSession("bodymonitor", workspaceRoot)` (:76) |
| `runtimeDir` (:66; `MW_RUNTIME_DIR` или `hostDir`) | SHELL | `createLogArchiveStore(runtimeDir)` (:77, BM-БД), `createGnauralEditorStore(runtimeDir)` (:78), `createGnauralSession(runtimeDir, …)` (:2806) — **последние два аргумент не используют**: `void aServerDir` (`GnauralCore/server/gnaural-editor-store.ts:220`, `gnaural-session.ts:331`) |
| `IS_DEV` (:72) | SHELL | `JOURNAL_SRV_DIAG_ENABLED` (:1422, аудио-журнал) |
| `gnauralCwd/gnauralExePath` (:75) | AUDIO | рендеры, дамп (`Bun.spawn`: :464,576,827,909) |
| `processManager` (:76) | BM | ws-handler, replay, `ensureBodyMonitorRunning`, `restart-exe` |
| **`archiveStore` (:77)** | **BM + AUDIO** | 26 обращений; кроме BM-журнала хранит **корень данных проектов** (`user_data_root`, :83) и **умолчания нового проекта** (`new_project_defaults`, :102,116) в таблице `app_settings` (`log-db.ts:890,926,757-807`), плюс колонки `audio_schedule_json/audio_schedule_started_at_ms/audio_file_content` в `log_sessions` (`log-db.ts:77-78,532-566,868-869`); аудио-события пишут в неё: `noteAudioScheduleLoaded/Content` (`server.ts:2809-2812`) |
| `resolveEffectiveUserDataRoot` (:82) | AUDIO | зависит от `archiveStore` (BM-БД) |
| `versionLogStore` (:124), `projectStore` (:134) | AUDIO | один экземпляр на процесс |
| `writeFenceRoot` (:132; `MW_WRITE_FENCE`) | AUDIO | `projectStore`, `localFsProvider` (:191), `getAudioAccessRoots` (:193), `/api/project-settings` (:1681) |
| `cacheRoot` и 4 каталога кэша (:147-154), `audioCacheManifest` (:159), лимиты (:170-176) | AUDIO | `cacheRoot` вычисляется **один раз при старте** из `resolveEffectiveUserDataRoot()` (:147) — то есть требует готовой BM-БД |
| `localFsProvider` (:191), `getAudioAccessRoots` (:193) | AUDIO | **используется и EEG-режимами/replay**: `ui-ws-handler.ts:179,190`, `replayAudioControl` (`server.ts:1353`) |
| `gnauralSession` (`let`, :197; создаётся :2806) | AUDIO | ws-handler, `replayAudioControl` (:1352), `/api/audio/voice-mute` (:1631), `applyLiveVoiceMuteUpdates` (:1113), `rename` (:2207), `disposeAudioSession` (:1471), обработчик события загрузки (:2859-2863) |
| `restartAttempt/restartTimer` (:218-219), `MAX_RESTART_ATTEMPTS` и др. (:199-203), `resetRestartState` (:1260), `createServerCallbacks` (:1272), `ensureBodyMonitorRunning` (:1318), `isUiOnlyMode` (:216) | BM | `restart-exe`, replay (`restoreLiveProcess`, :1375) |
| `audioSessionDisposePromise` (:220), `disposeAudioSession` (:1460), `exitAfterAudioDispose` (:1483), `registerShutdownHandlers` (:1529) | AUDIO, но **роль общего останова процесса** | `restart-bun`, SIGINT/SIGTERM, `beforeExit`. Не останавливает `processManager` (BM) — только звук, replay-temp, `scheduleWatcher`, `fsBrowserServer` (:1469-1480) |
| `rendersInFlight` (:398), `renderOnceInto` (:399) | AUDIO | рендер WAV и `spectrogramWavCache` (:499) |
| `replayAudioControl` (:1351), `replayManager` (:1372) | EEG+AUDIO / BM | replay ← `archiveStore`, `processManager`, `audioControl`; `restart-exe` |
| `server` (`let`, :1381; присваивается :2894) | SHELL | `publishAudioEvent` (:1383), `replayPublisher: server` (:2951) |
| `JOURNAL_SRV_DIAG_*` (:1421-1422), `journalSrvDiag` (:1424) | AUDIO-диагностика | пишет в `ui-diag.log` |
| `scheduleWatcher` (:1430), `sessionWatchedPath` (:1445) | AUDIO | события сессии (:2816-2820, 2877-2879), `rename` (:2213), ws-handler (`socketWatchedPath`) |
| `fsProviderRegistry` (:2890), `fsBrowserServer` (:2892) | AUDIO | `/api/fs/info`, останов (:1477) |
| `SERVER_IDLE_TIMEOUT_SEC` (:215; `MW_IDLE_TIMEOUT_SEC`, по умолчанию 0) | SHELL | `Bun.serve` (:2901) |
| `getPort` (:2729) | SHELL | `--port=N` → `PORT` → 3300 (:2730-2741) |
| ensureLoopbackNoProxy (:54), armEventLoopLagProbe (:58) | SHELL | вызываются при загрузке модуля; обе функции лежат в «аудио»-файлах (`fs-browser-server.ts:37`, `undo-log-perf-log.ts`) |
| Хвост загрузки (:3009-3039) | смесь | `finalizeInterruptedSessions` (BM, :3010), `runRetentionCleanup` + интервал 24 ч (BM, :3019-3022), `pruneSpectrogramTileCache` (AUDIO, :3025-3028), `ensureBodyMonitorRunning` (BM, :3030), `checkSpectrogramWorkerHealth` (AUDIO, :3033) |

Где разрез не чистый (по важности):

1. **`archiveStore` (`log-db.ts`) — BM-журнал и одновременно хранилище двух аудио-настроек** (корень данных и умолчания нового проекта), плюс аудио-колонки в строках сеансов. После переезда аудио-домена без решения по этой паре «корень данных» и «умолчания» аудио-сервер нечем будет читать (GnauralCore/server не может импортировать `log-db` хоста, GCY-D14).
2. **`gnauralSession` как общий объект**: шесть мест ws-handler + `replayAudioControl` + три HTTP-ручки + `rename`. Единая точка — интерфейс `GnauralSession` (`GnauralCore/server/gnaural-session.ts:244`), он уже в GnauralCore.
3. **Единый канал `/ws/ui` и единый диспетчер**: `handleUiMessage` — один switch для audio/spectrogram/replay/bodymonitor; правило «любое неузнанное сообщение останавливает replay» (:429) и запись `noteBrowserMessage` (:437) стоят ПОСЛЕ аудио-веток и сработают только для не-аудио. Для монтируемого модуля нужен механизм «модуль забирает свои типы сообщений».
4. **`getAudioAccessRoots`** (корни `localFsProvider` или `writeFenceRoot`) — используется ЭЭГ-режимами и replay, не только аудио-ручками.
5. **Останов процесса** (`disposeAudioSession` и `exitAfterAudioDispose`) — общий для хоста; модуль должен отдавать свой `dispose`, а хост — вызывать его из общего останова.
6. **`journalSrvDiag`/`uiDiagAppend`** — диагностика аудио, живущая в общем следе `server/var/ui-diag.log`.
7. **`restart-exe`** (BM) лежит в одной группе `admin/bun-actions` с shell-действиями.
8. `rewriteGnauralXml` (:2777) использует `fast-xml-parser` и вызывается из события `audio_schedule_loaded` (:2812) ради записи содержимого в BM-архив — тоже аудио→BM.

Размер аудио-кода внутри server.ts: рендер/кэш/дамп/валидация (≈ :342-981, 640 строк), аудио/проектные ручки (≈ :1594-2346 + :2346-2588), обработчик событий сессии (:2806-2885). BM-код внутри server.ts: :1186-1195, :1260-1345, :1372-1379, :1551-1590, :2612-2724, :3009-3030 (≈ 300 строк).

## C. Как ЭЭГ-режимы и replay управляют звуком

### C1. Что реально делают ЭЭГ-режимы

Клиент (`BodyMonitorCore/ui`) шлёт ровно четыре ws-сообщения: `audio_alpha_relaxation_start {durationMin}` / `_stop` (`BodyMonitorCore/ui/components/AlphaRelaxationGamePanel.vue:422-434`) и `audio_sleep_drowse_start {durationMin}` / `_stop` (`SleepDrowseGamePanel.vue:363-375`). Сервер:

1. Берёт **фиксированное расписание из BodyMonitorCore**: `BodyMonitorCore/server/etc/alpha-relaxation.gnaural` / `sleep-drowse.gnaural`, путь собран от `import.meta.dir` MindWaveCore (`alpha-relaxation-schedule.ts:9-16`, `sleep-drowse-schedule.ts:9-16`).
2. Для длительности > 1 мин подменяет `<loops>` и пишет копию в `server/tmp/alpha-relaxation/` или `server/tmp/sleep-drowse/` (`alpha-relaxation-schedule.ts:19,45-52`; путь — `import.meta.dir`, не `runtimeDir` и не корень данных).
3. Запускает звук через `audioSession.beginStart()` (токен СИНХРОННО, до `await`) → `audioSession.start(filePath, [...getAudioAccessRoots(), schedule.rootPath], token)` (`ui-ws-handler.ts:174-182`, `:185-193`).
4. Стоп — `audioSession.stop()` (:324-327, :336-339).

**Динамического управления звуком по ЭЭГ в серверном коде нет**: ни одно ЭЭГ-событие не вызывает `setVoiceMute/setVolume/seek` (поиск `gnauralSession.|audioSession.|audioControl.` по server/*.ts даёт только места из списка C2). «Режим, где звук ведёт ЭЭГ» сегодня = «ЭЭГ-панель выбирает готовый файл и длительность, звук идёт сам». Это сужает требуемый публичный API (GCY-D18) до «запустить файл/расписание программно, остановить».

Ветвь `bodymonitor_request_alpha_relaxation_*` / `_sleep_drowse_*` (`ui-ws-handler.ts:362-390`) — остаток старого протокола: клиента, который её шлёт, нет ни в одном из шести репозиториев (поиск по `*.ts,*.vue,*.js,*.json` вне docs: только `ui-ws-handler.ts`, `audio-start-cancel.test.ts`, две пробы uitest `probe-lc12-foreign-status.ts`, `probe-lc32-foreign-status-no-douse.ts` и `SharedPasCore/ts/protocol.ts`). Отличие от `audio_*`-ветки: не вызывает `releaseTempFile()`, ошибки идут как `bodymonitor_error`, а не `audio_error`.

### C2. Что именно из аудио-API трогают не-аудио части (кандидаты в публичный серверный API)

Интерфейс `GnauralSession` (`GnauralCore/server/gnaural-session.ts:244-274`): `getStatus`, `getLoadedSchedule`, `getLoadedScheduleStartedAtMs`, `beginStart`, `start(path, roots, token)`, `stop`, `pause`, `resume`, `seek`, `setVolume`, `setVoiceMute`, `dispose`. Фабрика `createGnauralSession(serverDir, {onEvent})` (:1071) — `serverDir` не используется (:331 `void aServerDir`).

| Потребитель-не-аудио | Что берёт | Где |
|---|---|---|
| ЭЭГ-режимы (ws) | `beginStart`, `start`, `stop` + корни доступа `getAudioAccessRoots()` | `ui-ws-handler.ts:174-193`, `:324-339`, `:373`, `:388` |
| replay (`ReplayAudioControl`) | `beginStart`, `start`, `stop`, `pause`, `resume`, `seek` | `replay-audio-control.ts:132,145,156,158,170,179,190,196,199` |
| replay: уборка временного файла | `releaseTempFile()` из шести аудио-веток ws (`audio_start/stop`, `audio_*_relaxation_*`, `audio_*_drowse_*`) и из `disposeAudioSession` | `ui-ws-handler.ts:278,293,319,325,331,337`; `server.ts:1469` — то есть **аудио-ветки зовут функцию BM-реплея** (двусторонняя связь) |
| BM-архив | подписка на событие `audio_schedule_loaded` (`schedule`, `loadedAtMs`, `filePath`) → `archiveStore.noteAudioScheduleLoaded/Content` | `server.ts:2807-2813` |
| BM-архив | `getLoadedSchedule()`, `getLoadedScheduleStartedAtMs()` в момент BM-команды | `ui-ws-handler.ts:437-442`, `log-db.ts:446-477` |
| статус при подключении клиента | `getStatus()` | `ui-ws-handler.ts:206-208` |
| rename проекта (AUDIO, но через общий `server.ts`) | `getStatus().filePath`, `stop()` | `server.ts:2207-2209` |

### C3. Replay

`log-replay.ts` (561 строка): менеджер воспроизведения архивного BM-сеанса; звук получает через **необязательный** `options.audioControl` (интерфейс из четырёх методов `start(audioContent, positionSec)`, `stop`, `pause`, `resume`, `log-replay.ts:66-71`); `startAudioIfEligible` (:250-254) стартует звук, если у архивного сеанса есть содержимое расписания (`audioFileContent`) и время старта (`audioScheduleStartedAtMs`); позиция считается `calcAudioPositionSec` (:244). Источник — колонки `log_sessions.audio_schedule_json/audio_schedule_started_at_ms/audio_file_content` (`log-db.ts:77-78`, `getSessionAudioFileContent` :559).

`replay-audio-control.ts` пишет содержимое во временный `.gnaural` в `tmpdir()` (имя `mindwave-gnaural-replay-<uuid>.gnaural` — продуктовое имя в общем коде, GCY-D19; `replay-audio-control.ts:67,109,134`; `tempDir: tmpdir()` — `server.ts:1354`) и запускает его через `GnauralSession`; стартовая уборка сирот старше суток — `sweepOrphanReplayTempFiles(tmpdir(), …)` (`server.ts:1364`). Префикс имени и пользователь-специфичные корни — в самом модуле; из `GnauralCore` ему нужен только тип `GnauralSession` (:26).

Вывод для разреза: `replay-audio-control.ts` — единственный модуль, у которого аудио-зависимость и BM-зависимость сходятся; он сам не знает про БД (получает `getSession`, `getAccessRoots`, `tempDir` — `ReplayAudioControlOptions`, :29-36), поэтому переезжает/остаётся без переписывания, но его потребитель `log-replay` и ws-ветки зовут его напрямую.

## D. Пограничные модули

| Модуль | Пользователи | Аудио / BM / оба | Что в нём специфично для звука |
|---|---|---|---|
| `write-fence.ts` (80) | `server.ts:37` (:1681), `project-store.ts:24`, `fs-browser-local.ts:24`; тест | **аудио** (BM — нет) | Импортирует `isPathInsideBase` из `GnauralCore/server/audio-file-utils` (:26) — то есть уже зависит от компонента, а не от хоста. Заборчик ограничивает записи в файловое пространство владельца: копия/переименование проекта, `mkdir` файлового браузера, смена корня данных (`write-fence.ts:3`). Имя переменной `MW_WRITE_FENCE` вшито в текст отказа (:79), читается в `server.ts:132`, а не в модуле. |
| `ui-diag-log.ts` (41) | `server.ts:35` (`journalSrvDiag` :1427, `/api/ui-diag` :2591-2605), `ui-ws-handler.ts:19` (диагностика спектрограммы :91-93) | **аудио** по потребителям (клиенты: `GnauralCore/ui/composables/journal-diag.ts:88`, `resynth-diag.ts:76`; в MindWaveCore/ui и BodyMonitorCore/ui — ни одного) | Сам модуль нейтрален (append-only файл). Путь `join(import.meta.dir, "var")` → `ui-diag.log` (:12-13) — НЕ через `runtimeDir`. |
| `undo-log-perf-log.ts` (89) | `server.ts:33` (`armEventLoopLagProbe` :58, `perfLog` в undo-log-ручках), `version-log-store.ts:19` | **аудио** (журнал правок) | Общий главный выключатель `UNDO_LOG_PERF_LOG_ENABLED = false` (:28); `armEventLoopLagProbe` — процесс-уровневая проба, не про звук. Путь `join(import.meta.dir, "var")` → `undo-log-perf.log` (:12-13). Клиентский близнец — `GnauralCore/ui/composables/perf-log.ts`. |
| `fs-browser-log.ts` (38) | `fs-browser-local.ts`, `fs-browser-server.ts` | **аудио** | `join(import.meta.dir, "var")` → `fs-browser.log` (:12). |
| `fs-browser-server.ts` (317) | `server.ts:24`, `ui-ws-handler.ts:7` | **аудио** + две SHELL-утилиты | `ensureLoopbackNoProxy` (:37, мутирует `NO_PROXY`/`no_proxy`, зовётся при загрузке `server.ts:54`) и `isLoopbackAddress` (:54, используется в `server.ts:2918,2930` и `ui-ws-handler.ts:78`) — это не файловый браузер, а общие сетевые охранники; потребители — аудио-ручки и спектрограмма. Свой `Bun.serve` на `127.0.0.1:0`, `idleTimeout: 255` (:242-255). Клиент: только `GnauralCore/ui` (`fs-browser-api.ts`, `stores/fs-browser.ts`); BodyMonitorCore/ui и MindWaveCore/ui его не используют. |
| `fs-browser-provider.ts` (78), `fs-browser-local.ts` (362) | `server.ts:22-23`; тесты | **аудио** | Реестр провайдеров; локальный провайдер читает `homedir()` (:123,164), использует `local-name-rule`, `write-fence`. |
| `local-name-rule.ts` (69) | `project-store.ts:22`, `fs-browser-local.ts:23`; 2 теста | **аудио** | Правила имён Windows (CON, `a?b`, 256 символов). Зеркало на клиенте — `GnauralCore/ui/composables/project-name-rules.ts`; тест `project-name-rules.test.ts:118,150` сверяет набор символов и 24 имени устройств с серверным. |
| `log-db.ts` (1264) | `server.ts:25`, `log-replay.ts`, `ui-ws-handler.ts`, `new-project-defaults.test.ts`, `uitest/src/lc12-seed-replay-session.ts:19` | **оба** (по назначению BM) | Файл БД `mindwave-logs.sqlite` в `<serverDir>/var` (:1236-1247; `serverDir` = `runtimeDir`) с миграцией из `etc/` (:1239-1253). Продуктовое имя файла `DB_FILE_NAME = "mindwave-logs.sqlite"` (:30). Аудио-часть: таблица `app_settings` — `user_data_root` (:757-777,925-930) и `new_project_defaults` (:792-807; зависит от `checkNewProjectDefaults` из `noname-template`, :8), колонки аудио-расписания в `log_sessions` (:868-869, миграции :960-980), `noteAudioScheduleLoaded/Content` (:532-552). |
| `log-chart.ts` (209) | `log-db.ts:4` | **BM** | — |
| `log-replay.ts` (561) | `server.ts:27`, `ui-ws-handler.ts:3` | **BM** (+ необязательный `audioControl`, :66-71) | См. C3. |
| `publish.ts` (120) | `server.ts:36` | **BM** | Колбэки процесса BodyMonitor → `server.publish("ui", …)`; к звуку отношения нет. |
| `process-manager.ts`, `app-session.ts` (по 1 строке) | `log-db.ts`, `publish.ts`, `log-replay.ts` | **BM** | Реэкспорт из `BodyMonitorCore/server`. |
| `protocol.ts` (1) / `protocol-alias.d.ts` (15) | 12 файлов server/ | **оба** | Реэкспорт `SharedPasCore/ts/protocol.ts` (1739 строк), где ЛЕЖАТ вместе: BM-события (`BodyMonitorServerEvent`, :1201), аудио-события (`AudioServerEvent`, :1222), типы проекта/журнала (`Project*`, `ProjectUndoLog*`, :420-643), файловый браузер (`Fs*`, :222-300), аудио-редактор (:304-418), лог-архив BM (:645-885), `isAudioBrowserMessage`/`isBrowserMessage` (:1273,1277) и `export * from './spectrogram-protocol'` (:1739). Для монтируемого модуля нужен собственный протокольный файл аудио; разрезать `protocol.ts` придётся по этим границам. |

Что НЕ принадлежит ни одному из «пограничных» модулей, но висит в `server.ts` и тоже общее: `jsonResponse/errorResponse/parseJsonBody` (:222-286), `ensureDirectory/ensureFile` (:288-302), `mapProjectStoreError` (:996), `mapGnauralEditorError` (:983) — вспомогательные функции ответа HTTP.

## E. Зависимости от расположения и окружения

### E1. Переменные окружения и аргументы командной строки

| Имя | Где читается | Назначение | Кто выставляет |
|---|---|---|---|
| `PORT`, `--port=N` | `server.ts:2730-2741` (`getPort`: `--port` → `PORT` → **3300**) | порт главного сервера | AppCore (может переместить на свободный порт, `quasar.config.ts:10-12`), `uitest/src/sandbox.ts:154` |
| `MW_RUNTIME_DIR` | `server.ts:66` | каталог `var/` БД журнала (`log-db.ts:1247`); передаётся ещё в `createGnauralEditorStore` и `createGnauralSession`, которые его **игнорируют** (`void aServerDir`) | песочница uitest (`sandbox.ts:155`) |
| `MW_WRITE_FENCE` | `server.ts:132` (текст — `write-fence.ts:3,79`) | заборчик записи | песочница uitest (`sandbox.ts:156`) |
| `MW_DEV` | `server.ts:72` | след журнала всегда включён в DEV (:1422) | `package.json` script `dev` (`MW_DEV=1 …`) |
| `MW_UI_ONLY`, `--ui-only` | `server.ts:216` | не стартовать BodyMonitor.exe (BM) | вручную |
| `MW_IDLE_TIMEOUT_SEC` | `server.ts:215` (по умолчанию 0) | idleTimeout главного `Bun.serve` | стенд F-0024 |
| `LOCALAPPDATA` | `project-store.ts:143` (`defaultUserDataRoot`) | корень данных; без неё — `~/.kksoundcore` (:148) | ОС; песочница подменяет (`sandbox.ts:157`) |
| `NO_PROXY` / `no_proxy` | мутирует `fs-browser-server.ts:37-50` (при загрузке `server.ts:54`); **должен стоять ДО старта процесса** | loopback мимо прокси | `package.json` script `test`, `sandbox.ts:158` |
| `GNAURAL_EXE` | `GnauralCore/server/gnaural-path.ts:24` | путь к `Gnaural.exe` (иначе `GnauralCore/cli/build/x64/Gnaural.exe`, :8) | вручную/пробы |
| `SPECTRUMCORE_WORKER_EXE` | `GnauralCore/server/spectrogram-bridge.ts:57` | путь к воркеру спектра | вручную |
| `GNAURAL_AUDIO_TESTS` | `GnauralCore/server/gnaural-audio-locks.ts:34-36` | включает звуковые замки | вручную (правило AGENTS.md п. 6b) |
| `MW_UITEST_PORT` (3377), `MW_SANDBOX_DIR` | только `uitest/src/sandbox.ts:114,129` | порт и каталог песочницы | — |
| `MW_DRY_RUN` | `server/dev.bat` | сухой прогон скрипта | — |
| `SERVER_PORT` | `ui/quasar.config.ts:12` | порт цели dev-прокси | AppCore |

В `GnauralCore/server` и `BodyMonitorCore/server` других `MW_*` нет. `GNAURAL_START_CANCEL_GRACE_MS` читает сам `Gnaural.exe`, не TS.

### E2. Пути, зависящие от расположения

| Что | Где | Как вычисляется | Кто видит |
|---|---|---|---|
| Каталог хоста | `server.ts:62` | `import.meta.dir` (= `MindWaveCore/server`) | `publicDir` :73, `restart-bun` cwd (:1213,1225) |
| Корень рабочего пространства | `server.ts:63` | `resolve(import.meta.dir, "..", "..", "..")` — на три уровня вверх, это `c:\projects`, а не `c:\projects\KKMindWave` | отдаётся только в `createSession("bodymonitor", workspaceRoot)` (:76); BM сначала ищет `exe` от своего `import.meta.dir` (`BodyMonitorCore/server/process-manager.ts:123`), так что кандидаты от `workspaceRoot` (:124-125) сегодня не нужны |
| Статика | `server.ts:73` | `<hostDir>/public` (сборка quasar: `quasar.config.ts:31` `distDir ../server/public`) | `serveStatic` (:2751) |
| UI для `build-ui` | `server.ts:74` | `<hostDir>/../ui` | `executeBuildUiAction` (:1170) |
| БД журнала | `log-db.ts:1235-1247` | `<runtimeDir>/var/mindwave-logs.sqlite`; миграция из `<runtimeDir>/etc/` | `archiveStore` |
| `fs-browser.log` | `fs-browser-log.ts:12` | `<server>/var` по `import.meta.dir` (**не** `runtimeDir`) | диагностика |
| `ui-diag.log` | `ui-diag-log.ts:12` | `<server>/var` по `import.meta.dir` (не `runtimeDir`) | диагностика |
| `undo-log-perf.log` | `undo-log-perf-log.ts:12` | `<server>/var` по `import.meta.dir` (не `runtimeDir`) | диагностика (выключена) |
| Расписания ЭЭГ-режимов | `alpha-relaxation-schedule.ts:9-19`, `sleep-drowse-schedule.ts:9-19` | исходные — `import.meta.dir/../../BodyMonitorCore/server/etc/*.gnaural` (жёсткая связь с соседним репо); сгенерированные — `<server>/tmp/alpha-relaxation`, `<server>/tmp/sleep-drowse` | ws-handler |
| `Gnaural.exe` | `GnauralCore/server/gnaural-path.ts:8` | `import.meta.dir/../cli/build/x64/Gnaural.exe` (от GnauralCore, не от хоста); рабочий каталог — каталог exe | `server.ts:75` |
| Воркер спектра | `GnauralCore/server/spectrogram-bridge.ts:62-69` | 1) env; 2) **`<process.cwd()>/vendor/spectrumcore/<platform>/`** — то есть каталог запуска сервера; 3) `<GnauralCore/server>/../../SpectrumCore/build/<platform>/` | `server.ts:50,3033` |
| `BodyMonitor.exe` | `BodyMonitorCore/server/process-manager.ts:123-125` | три кандидата, первый — `import.meta.dir/../cli/build/x64/BodyMonitor.exe` | `processManager` |
| Временные файлы replay | `server.ts:1354,1364` | `os.tmpdir()` (в песочнице uitest — настоящий %TEMP%) | `replay-audio-control.ts` |
| Корень данных | `project-store.ts:142-149` | см. E3 | |
| Подкаталоги корня данных | `project-store.ts:29,35,42,43`; `server.ts:147-154` | `projects/`, `documents/noname.gnaural` (`DOCUMENTS_DIR_NAME`, :32; сборка пути :1067), `cache/{audio-conversion,audio-render,spectrogram-overview,spectrogram-chunks,audio-cache-manifest.json}`; в каждом проекте `tmp/` (`TEMP_DIR_NAME`, :42) | `projectStore`, кэши |
| Запуск | `server/app.cfg`: `BunExe=.\bun.exe`, `ServerDir=.`, `UiDir=..\ui`, `ServerPort=3300`, `DevUrl=http://localhost:9000/`, `ExeAutoUpdatePath="c:\projects\Games\AppCore\build\win_x64\bin"` (:30,35,38,46,52,73); `dev.bat`/`launcher.bat` — `%~dp0`, в `launcher.bat` вшит `SERVER_URL=http://localhost:3300/`; `package.json`: `./bun.exe`, `../ui/node_modules/typescript/bin/tsc`; `sync-appcore-launcher.ps1`: `..\..\..\Games\AppCore\…` | | |
| Typecheck сервера | `tsconfig.json` `include` | `./**/*.ts`, `../../BodyMonitorCore/server/**/*.ts`, `../../GnauralCore/server/**/*.ts`; алиас `@protocol` → `./protocol-alias.d.ts` (только типы) | `bun run typecheck` |
| Пакет сервера | `package.json` | `mindwave-core-server`; единственная зависимость `fast-xml-parser` (нужна `server.ts:7`) | |

Остатки на диске `MindWaveCore/server/tmp` (`audio-cache-manifest.json`, `audio-conversion`, `audio-render`) — наследие до WC1.5; код кэша их больше не пишет (кэши идут в корень данных, `server.ts:147`); текущие писатели `server/tmp`: только `alpha-relaxation-schedule.ts` и `sleep-drowse-schedule.ts`.

### E3. Корень пользовательских данных

* Вычисляется: `defaultUserDataRoot()` — `project-store.ts:142-149` = `%LOCALAPPDATA%\KKSoundCore` (единственный кодовый литерал `"KKSoundCore"`; остальные упоминания в репо — комментарии/тесты) или `~/.kksoundcore`.
* Переопределение хранится в **БД журнала BM**: `archiveStore.getProjectSettings().userDataRoot` (`server.ts:83`; `log-db.ts:757-777`, ключ `user_data_root`); пустая строка = «по умолчанию».
* `resolveEffectiveUserDataRoot()` (`server.ts:82-85`) — единая точка, вычисляется на КАЖДУЮ операцию; её получают: `projectStore` как колбэк `resolveUserDataRoot` (`server.ts:134`, интерфейс `project-store.ts:789`) и `cacheRoot` (`server.ts:147`, **один раз при старте** — смена корня вступает в силу после рестарта), `GET/PATCH /api/project-settings` (:1659,1690,1698). `defaultUserDataRoot` напрямую вызывается ещё при миграции (:1691).
* Не получают: `fs-browser-*`, `audio-cache-manifest` (получает готовые пути каталогов), `version-log-store` (работает с каталогом проекта, который ему выдаёт `projectStore`).
* Логи диагностики и БД журнала в корень данных НЕ входят (лежат в `server/var`).

## F. Тесты (`MindWaveCore/server/*.test.ts`: 17 файлов, 8 334 строки; не запускались)

Запуск: `bun run test` (скрипт выставляет `NO_PROXY` до старта процесса, `package.json`, scripts.test).

| Тест | Строк | Проверяет модуль | Судьба при переезде |
|---|---:|---|---|
| `audio-cache-key.test.ts` | 90 | `audio-cache-key` | переезжает с модулем |
| `audio-cache-manifest.test.ts` | 238 | `audio-cache-manifest` | переезжает |
| `fs-browser-local.test.ts` | 283 | `fs-browser-local`, `local-name-rule`, `fs-browser-provider` | переезжает |
| `fs-browser-server.test.ts` | 285 | `fs-browser-server`, `fs-browser-local`; `FS_CREATE_DIR_FAILURES` из протокола | переезжает; зависит от `NO_PROXY` до старта процесса (F-0012) |
| `project-store.test.ts` | 2832 | `project-store`, `noname-template`, `schedule-shadow`, `version-log-store`, `local-name-rule`; живой `Gnaural.exe` (`NONAME_EXE`, :1202 — `import.meta.dir/../../GnauralCore/cli/build/x64/Gnaural.exe`); импортирует ещё UI-модули GnauralCore (`gtrack-xml`, `project-api`, `project-name-rules`, `write-retry`, :38-46) | переезжает; путь к `Gnaural.exe` придётся пересчитать |
| `project-voice-state.test.ts` | 346 | `project-voice-state` (+ `gtrack-voice-color` из UI GnauralCore, :107) | переезжает |
| `version-log-store.test.ts` | 786 | `version-log-store` | переезжает |
| `version-log-conformance.test.ts` | 716 | `version-log-store` против клиентской модели (`gtrack-model`, `undo-log-adoption`, `undo-branch-merge` из GnauralCore/ui) | переезжает |
| `version-log-fuzz.test.ts` | 821 | `version-log-store` | переезжает |
| `version-log-gc.test.ts` | 211 | `version-log-store` (GC) | переезжает |
| `version-log-crash.test.ts` | 169 | `version-log-store` (обрыв записи) | переезжает |
| `write-fence.test.ts` | 74 | `write-fence` | переезжает |
| `noname-template.test.ts` | 228 | `noname-template` ↔ `GnauralCore/ui/composables/noname-template` на живом движке (`resolveGnauralExecutablePath`) | переезжает |
| `full-export-end-rule.test.ts` | 129 | **текст `server.ts`**: `readFileSync(join(import.meta.dir, "server.ts"))` и поиск `const renderGnauralAudioFile = async (` (:34-41); плюс `audio-cache-key` и `gnaural-fallback-duration` | переезжает **с правкой пути**; иначе молча перестанет проверять (замок по тексту ломается при выносе функции из `server.ts`) |
| `new-project-defaults.test.ts` | 286 | `log-db` (хранилище умолчаний в `app_settings`, BM-БД), `noname-template`, `gnaural-fallback-duration`, живой движок | **граница**: проверяет хранение в BM-БД (останется у хоста, пока хранилище умолчаний там) и аудио-логику; по решению о B3.1 |
| `uitest-project-dir.test.ts` | 211 | `project-store` ↔ копия правил в `MindWaveCore/uitest/src/project-dir.ts` (читает исходники `uitest/src`, :57,177) | **граница**: тест связывает аудио-модуль с каталогом `uitest` в MindWaveCore |
| `audio-start-cancel.test.ts` | 333 | `ui-ws-handler` (`handleUiMessage`), `replay-audio-control`, `createGnauralSession`; читает `BodyMonitorCore/server/etc/alpha-relaxation.gnaural` и `sleep-drowse.gnaural` (:31,34) | **остаётся у хоста** (ЭЭГ-режимы в нём; а какие ветки `ui-ws-handler` уйдут в модуль — решает разрез B3.3) |
| `replay-temp-cleanup.test.ts` | 296 | `replay-audio-control`, `ui-ws-handler`, `gnaural-fake-engine` из GnauralCore (:29), файл расписания BM (:120) | **граница**: тестирует EEG+AUDIO-узел |

Итого: 13 файлов / 7 079 строк — привязаны к одному аудио-модулю и переезжают с ним; 3 файла / 626 строк — стык (читают `server.ts` или BM-БД или `uitest`); 2 файла / 629 строки — ЭЭГ-режимы/replay через `ui-ws-handler`. Тестов BM-модулей (`log-db`, `log-replay`, `log-chart`, `publish`) в `MindWaveCore/server` **нет вообще** (только косвенно: `new-project-defaults.test.ts` берёт `createLogArchiveStore`).

Из других репозиториев тесты читают серверные исходники MindWave по пути (проверено поиском `'MindWaveCore', 'server'`; полный список 48 файлов — отдельный шаг, здесь только касающееся серверных модулей):

| Читающий тест | Что читает |
|---|---|
| `GnauralCore/ui/settings/project-settings-failure.test.ts:67,68,205` | `server.ts` (маршруты `project-settings`, `reveal`), `write-fence.ts`, `project-store.ts` |
| `GnauralCore/ui/settings/new-project-sync-banner.test.ts:30,31` | `noname-template.ts`, `server.ts` (:206) |
| `GnauralCore/ui/composables/qf13-open-retry-voice-state.test.ts:485`, `request-failure-notice.test.ts:377` | `project-store.ts` |
| `GnauralCore/ui/composables/qf12-unknown-outcome-callers.test.ts:164` | `version-log-store.ts` |
| `MindWaveCore/uitest/src/lc12-seed-replay-session.ts:19` | импортирует `../../server/log-db` (настоящий код, не текст) |

Остальные упоминания серверных файлов в `GnauralCore/ui` — комментарии.

## G. GnauralCore/server — зачаток модуля

`GnauralCore/server/index.ts` (8 строк) — только реэкспорт восьми файлов: `audio-file-utils`, `gnaural-editor-store`, `gnaural-path`, `gnaural-session`, `spectrogram-bridge`, `spectrogram-audio-source`, `spectrogram-session` (`index.ts:1-7`). `GnauralCore/server/protocol.ts` (1 строка) = `export * from '../../SharedPasCore/ts/protocol'`.

Чего **нет**: функции монтирования (`mount…(host)`), HTTP-обработчика, ws-обработчика, жизненного цикла (`dispose` есть только у `GnauralSession`), своего `package.json` в `GnauralCore/server`. Ни одной HTTP-ручки и ни одного ws-диспетчера аудио в GnauralCore нет — они целиком в `MindWaveCore/server/server.ts` и `ui-ws-handler.ts`. Из `server/` публикуется библиотека объектов, а не модуль.

Что уже сложилось как **инъекция хоста** (форма, на которую похоже будущее монтирование):

| Объект | Что хост передаёт | Где |
|---|---|---|
| `createGnauralSession(serverDir, {onEvent})` | единственный колбэк событий (`AudioServerEvent`); `serverDir` не используется | `gnaural-session.ts:1071`, `server.ts:2806` |
| `createGnauralEditorStore(serverDir)` | `serverDir` не используется; корни доступа приходят аргументом каждого вызова | `gnaural-editor-store.ts:528`, `server.ts:78` |
| `createScheduleWatcher(onChanged)` | колбэк | `schedule-watcher.ts:9`, `server.ts:1430` |
| `SpectrogramAudioSource({wavCache, projectMuteMap, projectTempDir, fallbackDurationSec, diag})` | пять инъекций: кэш WAV, карта mute проекта, папка проекта под рабочие копии, длительность по умолчанию, лог | `ui-ws-handler.ts:94-109` |
| `SpectrogramSession({resolveSource, audioSource, tileCacheDir, chunkCacheDir, diag, onSoundPrep})` | резолвер источника (с проверкой корней и loopback), каталоги кэша, колбэк подготовки звука | `ui-ws-handler.ts:110-126` |
| `writeScheduleWorkCopy(path, xml, prefix, projectTempDir)` | функция-резолвер папки проекта | `gnaural-schedule-refs.ts:84,98`, `server.ts:455,569` |

Все пять «знаний о проекте» (mute-карта, папка проекта, длительность по умолчанию, корни доступа, кэш) GnauralCore получает **функциями от хоста**; исторически «хост знает про проекты, GnauralCore — нет» (`ui-ws-handler.ts:51-53`). При переезде проектного ядра (`project-store`, `project-voice-state`, `noname-template`, кэши) в GnauralCore эти инъекции станут внутренними вызовами, а точками расширения останутся лишь реально продуктовые (корень данных, умолчания нового проекта).

Глубокие импорты `MindWaveCore/server` → `GnauralCore` (нетестовые, настоящие `import`, не комментарии):

| Файл:строка | Что | В `index.ts`? |
|---|---|---|
| `server.ts:8-19` | `GnauralCore/server` index (`buildInlineContentDisposition`, `createGnauralEditorStore`, `createGnauralSession`, `getAudioFileKind`, `isGnauralEditorStoreError`, `resolveGnauralExecutablePath`, `resolveAllowedAudioFilePath`, типы) | да |
| `ui-ws-handler.ts:10-17`, `replay-audio-control.ts:26` | index | да |
| `server.ts:41` | `schedule-watcher` | **нет** |
| `server.ts:42` | `gnaural-solo-render` (`applyVoiceMuteMap`) | **нет** |
| `server.ts:47` | `gnaural-fallback-duration` (`endRuleDiscriminator`, `fallbackDurationArgs`, `fallbackDurationDiscriminator`) | **нет** |
| `server.ts:48` | `gnaural-schedule-refs` (`writeScheduleWorkCopy`) | **нет** |
| `server.ts:49` | `stale-render-temps` (`sweepStaleRenderTemps`) | **нет** |
| `server.ts:50` | `spectrogram-bridge` (`checkSpectrogramWorkerHealth`) | да (глубокий импорт лишний) |
| `audio-cache-key.ts:15` | `gnaural-audible-scope` (`gnauralAudibleFingerprint`) | **нет** |
| `write-fence.ts:26` | `audio-file-utils` (`isPathInsideBase`) | да (глубокий импорт лишний) |
| `ui-ws-handler.ts:18` | `protocol` (`isSpectrogramClientMessage`; реэкспорт общего протокола) | **нет** |
| `noname-template.ts:32-33` | `GnauralCore/ui/composables/noname-template`, `…/voice-types` — серверный код импортирует **UI-композаблы** (через них транзитивно `gtrack-model`, `gtrack-xml`, `perf-log` и т.д.; поэтому `tsconfig.json` сервера держит DOM-типы и алиас `@protocol` только для типов, `protocol-alias.d.ts`) | нет (UI) |

Тесты `MindWaveCore/server` дополнительно тянут `gnaural-path`, `gnaural-fake-engine`, `gnaural-fallback-duration`, UI-модули `gtrack-model`, `gtrack-xml`, `project-api`, `project-name-rules`, `write-retry`, `undo-log-adoption`, `undo-branch-merge`, `gtrack-voice-color` (раздел F).

Обратное направление (GnauralCore → MindWaveCore/server) по коду: только чтения исходников хоста в тестах (раздел F) — импортов из `MindWaveCore/server` в нетестовом коде GnauralCore нет.

## Неверные утверждения координатора

Перепроверено; верными оказались: набор аудио-модулей и их размер (4 978 строк без тестов, 5 047 с `local-name-rule.ts`), «BodyMonitorCore/server их не импортирует» (и `BodyMonitorCore/ui` не импортирует их серверные ручки/модули, кроме перечисленного ниже), порт по умолчанию 3300 (`server.ts:2741`; но см. ниже), корень `%LOCALAPPDATA%\KKSoundCore` (`project-store.ts:145`).

Неверно или неточно:

1. **«Режимы, где звук ведёт ЭЭГ … ws `bodymonitor_request_*`»** (план, «Что принадлежит MindWave»). Живой путь — `audio_alpha_relaxation_*` / `audio_sleep_drowse_*` (`BodyMonitorCore/ui/components/AlphaRelaxationGamePanel.vue:423,434`, `SleepDrowseGamePanel.vue:364,375`). Ветки `bodymonitor_request_*` (`ui-ws-handler.ts:362-390`) клиента не имеют вовсе. И **звук ЭЭГ не «ведёт»**: ЭЭГ-режим запускает/останавливает готовое расписание заданной длительности; управления голосами/громкостью по ЭЭГ-данным на сервере нет (см. C1).
2. **«Серверная половина … `/api/fs/*`»** (план). На главном сервере есть только `GET /api/fs/info` (`server.ts:2916`); сами `/fs/roots|list|stat|mkdir|clientlog` обслуживает отдельный loopback-сервер на порту 0 (динамический) без префикса `/api` (`fs-browser-server.ts:158-219`, `:242-243`).
3. **«project-store.ts (1654 строки)»** (план, Контекст). Сейчас 1961 строка (`wc -l`, MindWaveCore `5403922`).
4. **«BodyMonitor этими модулями не пользуется … чистый аудио-домен»**. Для самих модулей верно (в `BodyMonitorCore/server` и `BodyMonitorCore/ui` ссылок на них нет), но разрез НЕ чистый с обратной стороны: (а) BM-журнал `log-db.ts` хранит аудио-настройки `user_data_root` и `new_project_defaults` и аудио-колонки сеансов (раздел B3); (б) `BodyMonitorCore/ui/pages/MonitoringPage.vue:321-334` импортирует из `GnauralCore/ui` `stores/audio`, `composables/use-audio-transport`, `components/GnauralScheduleView.vue`, `components/GnauralTransportControls.vue`; (в) исходные расписания ЭЭГ-режимов лежат в `BodyMonitorCore/server/etc/*.gnaural` и читаются из `MindWaveCore/server`.
5. **«Корень данных … `defaultUserDataRoot` — кто его получает»**: дефолт вычисляется в `project-store.ts`, но **действующее значение** берётся из БД журнала BM (`archiveStore.getProjectSettings().userDataRoot`, `server.ts:83`); `cacheRoot` фиксируется один раз при старте (`server.ts:147`). Диагностические логи (`ui-diag.log`, `fs-browser.log`, `undo-log-perf.log`) пишутся в `<server>/var` по `import.meta.dir` и **игнорируют** `MW_RUNTIME_DIR` (в отличие от БД журнала) — песочница uitest делит с живым приложением эти три файла.
6. **«Порт … `getPort`»**: верно как значение по умолчанию, но порт определяют ещё `--port=` и `PORT` (`server.ts:2730-2739`), 3300 дополнительно вшит в `app.cfg:46`, `launcher.bat` (`SERVER_URL`) и `quasar.config.ts:12`; fs-сервер порта не имеет (порт 0). При втором хосте на тех же машинах менять придётся эти четыре места, а не одну функцию.
7. **Размер `server.ts`**: 3040 строк (план: 3037) — несущественно.
