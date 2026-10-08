# GCY0.3 — инвентаризация запуска, сборки, рантайм-путей и бутстрапа

Исследование для шага `GCY0.3` плана [gnauralcity-plan.md](../gnauralcity-plan.md). Только чтение: ничего не
запускалось, не собиралось, не правилось. Все пути ниже — от `c:\projects\KKMindWave`, строки — на
указанных коммитах. Сам AppCore лежит ВНЕ воркспейса: `c:\projects\Games\AppCore` (отдельный репо; здесь
упомянут только там, где его поведение определяет решения хоста).

HEAD на момент замера (`git rev-parse --short HEAD`):

| репо | HEAD |
|---|---|
| MindWaveCore | `5403922` |
| GnauralCore | `7ff986f` |
| корень KKMindWave (workspace manager) | `96103fd` |

Рабочее дерево MindWaveCore на момент замера уже содержало незакоммиченные правки: `server/app.cfg`
(строки `ExeAutoUpdate*`, 70-73) и `server/vendor/spectrumcore/win64/manifest.json` — это влияет на A и C.

## Утверждения координатора, оказавшиеся неверными или неполными

Верными оказались: порты по умолчанию 3300 и 9000 (но см. 1), `dev` = `MW_DEV=1 ./bun.exe --watch run server.ts`
(`MindWaveCore/server/package.json:7`), AppMain автозагружает соседний `app.cfg`
(`c:\projects\Games\AppCore\src\AppMain.pas:652-657`), строка поиска бандла воркера на
`GnauralCore/server/spectrogram-bridge.ts:67`. Расхождения:

1. **«Порты 3300 и 9000» — это только запрошенные порты, фактические выбирает AppCore.** Он сам двигает
   сервер на первый свободный порт от `ServerPort` и quasar dev — от порта из `DevUrl`, передаёт серверу
   `PORT`, а quasar — `--port N` (`Games/AppCore/src/AppMain.pas:180-202, 234, 240, 278, 718`; README AppCore
   «several AppCore apps side by side»). Прокси quasar следует за ним через `process.env.PORT`
   (`MindWaveCore/ui/quasar.config.ts:10-13`). То есть **одновременный запуск двух хостов на уровне портов
   уже поддержан AppCore**, GCY-D9 «свои порты» нужен для предсказуемости, а не как условие работы. 9000 нигде
   не задан в `quasar.config.ts` — это умолчание quasar, плюс строка `DevUrl` в `app.cfg:52`.
2. **«Воркер ищется как `<cwd>/vendor/spectrumcore/...`» — неполно.** Это второй из трёх шагов
   (`spectrogram-bridge.ts:48-70`): 1) env `SPECTRUMCORE_WORKER_EXE`; 2) `<cwd>/vendor/spectrumcore/<platform>/<exe>`;
   3) **запасной** путь `<GnauralCore/server>/../../SpectrumCore/build/<platform>/<exe>` — от `import.meta.dir`,
   то есть от соседства репо в воркспейсе, не от cwd. Хост без бандла в своём cwd всё равно найдёт воркер по
   п. 3 (на этой раскладке каталогов), так что «второму хосту нужен свой vendor/» — не жёсткое требование.
3. **«Рабочие каталоги и кэши `server/tmp`» (риск «Продукты одновременно», plan:276-277) — для аудио-кэшей
   устарело.** Кэши рендера/конвертации/тайлов/чанков и `audio-cache-manifest.json` пишутся в
   `<корень данных>/cache` (`MindWaveCore/server/server.ts:143-160`, решение WC-D6), а не в `server/tmp`.
   Каталоги `server/tmp/audio-render`, `audio-conversion`, `audio-cache-manifest.json` — **мёртвое наследие**
   (последняя запись 2026-07-19, 472 МБ wav внутри), ничего в коде их больше не создаёт. В `server/tmp` живо
   пишутся только `alpha-relaxation/` и `sleep-drowse/` (MindWave-специфика, D ниже).
4. **«`bun --watch` не видит правок в `GnauralCore/server` (есть ли подтверждение)»** — подтверждение есть, но
   ровно одно измерение и без объяснённого механизма (E). Все остальные упоминания в ledger/планах
   ссылаются на него же.

## A. Запуск

**Состав `MindWaveCore/server`, относящийся к запуску** (tracked: `AppCore.ico`, `AppCore.ini`, `app.cfg`,
`dev.bat`, `init-dev.bat`, `launcher.bat`, `sync-appcore-launcher.ps1`, `vendor/spectrumcore/**/manifest.json`;
gitignored: `AppMain.exe`, `libwebview.dll`, `AppCore.window`, `bun.exe`, `node_modules/`, `var/`, `public/`,
`tmp/` — `MindWaveCore/server/.gitignore:1-21`; `git ls-files server`).

`app.cfg` (`MindWaveCore/server/app.cfg`), ключи читает парсер AppCore (`Games/AppCore/src/AppConfig.pas:188-212`;
ключи регистронезависимы, относительные пути — от каталога самого файла):

| строка | ключ | значение | смысл | MindWave-специфично? |
|---|---|---|---|---|
| 24 | `Mode` | `dev` | `dev`: `bun run dev` в `ServerDir` + `bun run dev -- --port N` в `UiDir`; `prod`: `bun run build` в `UiDir`, затем `bun run start` | нет (режим) |
| 30 | `BunExe` | `.\bun.exe` | свой bun, «не искать на PATH» (комментарий 27-29) | путь — да |
| 35 | `ServerDir` | `.` | где `package.json` с `dev`/`start` | нет |
| 38 | `UiDir` | `..\ui` | где `package.json` с `dev`/`build` | путь — да |
| 46 | `ServerPort` | `3300` | порт бэкенда (обязателен, `AppConfig.pas:220`) | **да** (число) |
| 52 | `DevUrl` | `http://localhost:9000/` | URL окна в dev; из него берётся порт quasar | **да** (число) |
| 58 | `BuildUi` | `true` | только prod: собирать UI перед стартом | нет |
| 63 | `FullScreen` | `true` | киоск | настройка продукта |
| 68 | `ReadyTimeoutSec` | `90` | ожидание порта | нет |
| 72-73 | `ExeAutoUpdate`, `ExeAutoUpdatePath` | `true`, `"c:\projects\Games\AppCore\build\win_x64\bin"` | самообновление AppMain/libwebview из каталога сборки AppCore | **машинно-зависимо** (абсолютный путь), строки не закоммичены |

`SplashLang` — ключ, который парсер знает (`AppConfig.pas:212`), в `app.cfg` MindWave не задан.
Шапка файла (1-10) и комментарии называют продукт «MindWave».

**Бинарники.** `AppMain.exe` (3,5 МБ) и `libwebview.dll` — общий AppCore, в репо хоста не лежат; их кладёт
`sync-appcore-launcher.ps1` (копирует из `<server>\..\..\..\Games\AppCore\build\win_x64\bin`, т.е.
`c:\projects\Games\AppCore\...`, параметр `-AppCoreBin`; `sync-appcore-launcher.ps1:16-27`) и «штампует» в
`AppMain.exe` иконку из `AppCore.ico` через `IconStamp.exe` (там же 29-40). Скрипт **не вызывается ни
бутстрапом, ни чем-либо ещё** (поиск по `*.bat`, `*.ps1` воркспейса) — это ручной шаг. Скрипт целиком
общий, кроме текстов «MindWave» (строки 3-5, 42) и того, что относительный путь к AppCore считается от
глубины `<workspace>/<Host>/server` (3 уровня до `c:\projects`).

**Брендинг** читается AppCore **рядом с exe** (`AppBranding.pas:202-216`): `AppCore.ini` → `AppTitle=MindWave`
(`MindWaveCore/server/AppCore.ini:4`; также `AppIcon=<base64>` если нет `.ico`) и `AppCore.ico` (10 717 Б).
Оба tracked, оба MindWave-специфичны (имя окна/панели задач, иконка, `AppUserModelID` из заголовка —
`Games/AppCore/AGENTS.md:90-104`), и AGENTS AppCore прямо говорит «swap the .ico / edit AppTitle per
deployment». **`AppCore.window`** — состояние киоска по GUID монитора; AppCore пишет его рядом с exe, а при
нехватке прав в `%TEMP%\AppCore-<exePathKey>.window` (`AppWindowState.pas:92, 142-149`) → у второго хоста с
другим путём exe состояние окна автоматически отдельное. Файл gitignored (`.gitignore:12`).

**`launcher.bat`** (старый запуск без AppCore): `SERVER_URL=http://localhost:3300/` (строка 7), `start "MindWave
Server"` (111), собирает UI (`bun run build`, 86), стартует `bun run start`, ждёт curl, открывает браузер
(139-143); флаги `--ui-only`, env `MW_UI_ONLY`, `MW_SKIP_UI_BUILD`, `MW_DRY_RUN`. Захардкожены порт, имя
окна, `..\ui`. Задача VS Code `.vscode/tasks.json` вызывает его. **`dev.bat`**: поднимает два окна —
`bun run dev` (сервер) и `bun run dev` (UI) (54-55), добавляет loopback в `NO_PROXY` (44-52). Обе утилиты по
сути дублируют AppCore в dev; общего у них с AppCore ровно «запусти две команды» — кандидаты в фабрику
хоста или на удаление, решать на GCY0.3.

**`init-dev.bat`**: `ensure_bun` (скачивает **последний** bun-windows-x64 в `server/bun.exe` через
`VendorsCore\common\win\release_asset_download.bat`, либо PowerShell — 44-140), затем `bun install` в
`server` и в `..\ui` (156-200). Подсказка в конце ссылается на несуществующий путь
`products\MindWaveCore\server\dev.bat` (207) — устарела.

**Почему свой `bun.exe` в `MindWaveCore/server`**: `app.cfg:27-30` («MindWave ships its own bun in the server
folder; pin it») + `package.json` скриптов `./bun.exe` (7-10) + `tsc` из `ui/node_modules` (9). Сейчас bun 1.3.13
(`(Get-Item bun.exe).VersionInfo`), `init-dev.bat` при отсутствии качает «latest» — версия не закреплена.
`GnauralCore/node_modules` — **ручной symlink** на `MindWaveCore/server/node_modules` (см. G).

## B. Порты

| что | где задаётся | переопределяется |
|---|---|---|
| основной сервер (HTTP + `/ws/ui` + статика) | `getPort()`: `--port=` в argv → env `PORT` → 3300 (`MindWaveCore/server/server.ts:2729-2742`); `Bun.serve({ port: getPort(), hostname: "127.0.0.1" })` (2894-2900) | да: `PORT`, `--port=`; AppCore ставит `PORT` сам (`AppMain.pas:234,278`) |
| quasar dev | умолчание quasar 9000 (в `quasar.config.ts` портa нет); `app.cfg:52` `DevUrl`; AppCore запускает `bun run dev -- --port N` (`AppMain.pas:239-241`) | да, через AppCore |
| прокси quasar dev | `devServer.proxy`: `/api` и `/ws/ui` (с `ws:true`) → `http://localhost:${backendPort}`; `backendPort = Number(process.env.PORT) \|\| Number(process.env.SERVER_PORT) \|\| 3300` (`MindWaveCore/ui/quasar.config.ts:10-13, 116-127`) | да, `PORT`/`SERVER_PORT` (тот же `PORT`, что видит сервер — оба процесса запускает AppCore с одним префиксом) |
| fs-browser server (второй `Bun.serve`) | `port: 0` (случайный), `hostname: "127.0.0.1"`, `idleTimeout: 255` (`fs-browser-server.ts:242-252`); адрес сообщает основной сервер ручкой `/api/fs/info` только loopback-клиентам (`server.ts:2916-2924`) | порт не нужен — выдаёт ОС |
| песочница uitest | `MW_UITEST_PORT` или 3377 (`MindWaveCore/uitest/src/sandbox.ts:114`) | да |
| idle timeout основного сервера | `MW_IDLE_TIMEOUT_SEC`, умолчание 0 (`server.ts:215`) | да |

Клиент не знает порта: ws-адрес строится от `location.host` (`MindWaveCore/ui/services/ws.ts:176-177`),
`/api/*` — относительные пути (`GnauralCore/ui/fs-browser-api.ts:116`). В коде UI и серверов жёстких 3300/9000
нет (grep по `MindWaveCore/ui`, `GnauralCore/ui`, `BodyMonitorCore/{ui,server}`, `GnauralCore/server`); числа
остались только в тестах fs-browser (`fs-browser-server.test.ts:193,267-270`), `app.cfg`, `launcher.bat:7` и
комментариях. Оригин-проверка fs-сервера допускает любой порт loopback-страницы (`fs-browser-server.ts:68-69`).
Вывод: **портов второго хоста в коде править не надо — они целиком в `app.cfg` хоста**.

## C. Бинарники и их разрешение

| бинарник | как находится | от чего зависит |
|---|---|---|
| `Gnaural.exe` | `resolveGnauralExecutablePath()`: env `GNAURAL_EXE` (абс. или от cwd) иначе `resolve(import.meta.dir,'..','cli','build','x64','Gnaural.exe')`; cwd процесса = каталог exe (`GnauralCore/server/gnaural-path.ts:8-30`) | **от расположения файла** `gnaural-path.ts` → всегда `GnauralCore/cli/build/x64`, независимо от cwd хоста. DLL (`portaudio`, `sndfile`, `ogg`, `opus`, `vorbis*`, `FLAC`) лежат там же (`ls GnauralCore/cli/build/x64`), потому cwd = каталог exe. Вызывается из `gnaural-session.ts:332-333,686`, `gnaural-editor-store.ts:221`, `spectrogram-audio-source.ts:317-319`, `server.ts:75,464,577,828,909`. Сборка: `GnauralCore/cli/build_x64.bat` (FPC из `VendorsCore\fpc\fpc-main`), в бутстрапе `win_x64-bootstrap.bat:106-113`. Артефакт gitignored (`GnauralCore/.gitignore:1`) |
| воркер спектра (`SpectrumCoreFftwWorkerProbe.exe`) | `resolveSpectrogramWorkerExe()`: 1) env `SPECTRUMCORE_WORKER_EXE`, 2) `resolve(process.cwd(),'vendor','spectrumcore',<win64>,<exe>)` если существует, 3) `resolve(import.meta.dir,'..','..','SpectrumCore','build',<win64>,<exe>)` (`spectrogram-bridge.ts:56-70`) | п. 2 — **от cwd процесса** (для AppCore cwd = `ServerDir`), п. 3 — от файла (соседний репо). Сообщения об ошибке отсылают к `SpectrumCore/scripts/bundle-worker.ps1` (153, 266) |
| бандл воркера | `SpectrumCore/scripts/bundle-worker.ps1`; приёмник по умолчанию захардкожен `../MindWaveCore/server/vendor/spectrumcore/<platform>` (`bundle-worker.ps1:11, 24-25`); вызывается из `SpectrumCore/scripts/build_fftw_worker_probe_x64.bat:80-91` **только если** рядом лежит `MindWaveCore/server` (иначе «NOTE: ... NOT synced»). В git — только `vendor/spectrumcore/win64/manifest.json` (sha256, `generatedAtUtc`; `vendor/spectrumcore/.gitignore:1-7`); в рабочем дереве он «грязный» после каждой пересборки воркера (виден в `git status` MindWaveCore) | синхронизатор знает один хост |
| `BodyMonitor.exe` | `resolveBodyMonitorExecutablePath(workspaceRoot)`: три кандидата — `BodyMonitorCore/server/../cli/build/x64`, `<workspaceRoot>/BodyMonitorCore/cli/build/x64`, и устаревший `<root>/products/...` (`BodyMonitorCore/server/process-manager.ts:118-135`); `workspaceRoot = resolve(import.meta.dir,'..','..','..')` из `MindWaveCore/server/server.ts:63` | относится только к MindWave (Gnauralcity не стартует BodyMonitor). **Но** `createSession` вызывается в `server.ts:76` безусловно, и `ensureBodyMonitorRunning` — на старте (3030) |
| `bun.exe` | `./bun.exe` в `MindWaveCore/server` (A); `scheduleDetachedServerRestart` перезапускает себя через `process.execPath` + `run server.ts` в `hostDir` (`server.ts:1203-1230`) — НЕ `bun run start`, без `--watch` и без `MW_DEV` из скрипта (env наследуется) | uitest-песочница берёт `join(serverDir,'bun.exe')` (`uitest/src/sandbox.ts:150`) — **жёстко `MindWaveCore/server`**, второму хосту сценарии должны получать путь параметром (GCY-D16) |
| `AppMain.exe`/`libwebview.dll` | A | синхронизация вручную |

`process.cwd()` и `import.meta.dir` в серверном коде: `cwd` читает **только** `spectrogram-bridge.ts:62`;
`import.meta.dir` — `gnaural-path.ts:8`, `server.ts:62-63`, `alpha-relaxation-schedule.ts:10,19`,
`sleep-drowse-schedule.ts:10,19`, `ui-diag-log.ts:12`, `fs-browser-log.ts:12`, `undo-log-perf-log.ts:12`,
`BodyMonitorCore/server/process-manager.ts:123`. Остальной серверный код путей от файла/cwd не строит.

**Что придётся решать второму хосту (C):** (а) откуда воркер — достаточно п. 3 (сосед `SpectrumCore`) либо
синхронизатор с параметром `-DestDir` (он уже есть, `bundle-worker.ps1:17`) и вызов из сборки воркера для
каждого зарегистрированного хоста; (б) `manifest.json` — трекаемый артефакт хоста-приёмника, у каждого хоста
будет свой «грязный» файл; (в) `Gnaural.exe` и DLL остаются одни на всех хостов (в `GnauralCore/cli`) — два
хоста одновременно запускают один и тот же exe разными процессами, что само по себе безопасно; (г)
`bun.exe` на хост или общий — сейчас привязан к `MindWaveCore/server` в 4 местах (`app.cfg`, `package.json`
скрипты, `sandbox.ts`, `GnauralCore/node_modules` symlink).

## D. Рабочие каталоги и данные

Корень данных: `defaultUserDataRoot()` = `%LOCALAPPDATA%\KKSoundCore`, иначе `~/.kksoundcore`
(`MindWaveCore/server/project-store.ts:142-149`; **имя `KKSoundCore` зашито константой**, не параметром).
Эффективный корень = значение `userDataRoot` в `app_settings` SQLite-базы рантайма, иначе умолчание
(`server.ts:79-83`); смена применяется «без рестарта» для проектов, но каталог кэша берётся **один раз при
старте** (`server.ts:143-147`).

| каталог/файл | кто пишет | от чего считается путь | per-host (GCY-D8)? |
|---|---|---|---|
| `<runtimeDir>/var/mindwave-logs.sqlite` (+`-wal`,`-shm`): архив сеансов ЭЭГ, `app_settings` (в т.ч. `user_data_root`, умолчания нового проекта) | `createLogArchiveStore(runtimeDir)` (`log-db.ts:1245-1250`, `DB_FILE_NAME` 30) | `runtimeDir = MW_RUNTIME_DIR \|\| import.meta.dir` (`server.ts:66`) | **да, и уже есть рычаг** `MW_RUNTIME_DIR` (так песочница uitest отделяется — `sandbox.ts:151-157`). Но БД смешивает ЭЭГ-архив MindWave и настройки проектов аудио |
| `<server>/var/ui-diag.log`, `undo-log-perf.log`, `fs-browser.log` | `ui-diag-log.ts:12`, `undo-log-perf-log.ts:12`, `fs-browser-log.ts:12` | **всегда `import.meta.dir/var`**, `MW_RUNTIME_DIR` их НЕ двигает (поэтому песочница пишет в реальный `server/var` — память «sandbox shares server/var logs») | после переезда модулей в GnauralCore/HostKit `import.meta.dir` сменится → логи уедут в `GnauralCore/server/var` (или `HostKitCore/...`), если путь не станет параметром |
| `<корень данных>/cache/{audio-render,audio-conversion,spectrogram-overview,spectrogram-chunks}`, `cache/audio-cache-manifest.json` | `server.ts:143-160`; бюджеты тайлов/чанков по 1 ГБ (176-185) | `join(resolveEffectiveUserDataRoot(),'cache')`, решение WC-D6 | **да автоматически**, если корень данных разный. Кэш ключует sha1(путь+размер+mtime+вид…) (`audio-cache-key.ts`) |
| `<корень данных>/…/<проект>/{project.scp.json, undo-log/, tmp/}` | `project-store.ts`, `version-log-store.ts` (`TEMP_DIR_NAME="tmp"` 42) | корень данных | да |
| `server/tmp/alpha-relaxation/*.gnaural`, `server/tmp/sleep-drowse/*.gnaural` | `alpha-relaxation-schedule.ts:19`, `sleep-drowse-schedule.ts:19` (сгенерированные ЭЭГ-режимами расписания; база берётся из `BodyMonitorCore/server/etc/alpha-relaxation.gnaural`, строки 7-13) | `import.meta.dir/tmp` | MindWave-специфика, к Gnauralcity отношения не имеет |
| `server/tmp/audio-render`, `audio-conversion`, `audio-cache-manifest.json`, `server-3301/`, `gen-38-786.ps1`, `bun/` | **никто сейчас**: аудио-кэши и манифест — наследие до WC1.5 (даты 2026-04…07-19); `server-3301/` — логи от 2026-04-27; `bun/bun-windows-x64.zip` — кэш `init-dev.bat` (`BUN_CACHE_DIR`, 11) | — | не переносить |
| `%TEMP%` (реплеи, `mw-probe-*`, временные рендеры спектра) | `server.ts:1354,1364` (`tmpdir()`), `spectrogram-audio-source.ts:320` (`tempRoot = tmpdir()`), `replay-audio-control.ts` | общий `%TEMP%` | **общий для обоих хостов**: имена реплей-файлов уникальны, но `sweepOrphanReplayTempFiles(tmpdir(),…)` (`server.ts:1364`) подметает общий каталог — второй хост мог бы удалять временные файлы первого, если у них одинаковый префикс (порог «сутки», `replay-audio-control.ts:81`) |
| `GnauralCore/server/gnaural-session.ts:331`, `gnaural-editor-store.ts:220` | принимают `serverDir` и **игнорируют** его (`void aServerDir`) | — | рычага нет и не нужен |

Новый хост ставит только `PORT`, `MW_RUNTIME_DIR` (БД и `var`), `LOCALAPPDATA` (корень данных и тем самым
кэш — именно так делает песочница, `sandbox.ts:151-157`), `MW_WRITE_FENCE` (необязательно). Т.е. **раздельные
данные достижимы без правки кода**, но через подмену `LOCALAPPDATA` — грубо; нормальный путь —
параметр «имя корня данных» вместо константы `KKSoundCore` (`project-store.ts:145`).

Переменные окружения, которые читает серверный код (весь список): `PORT`, `MW_RUNTIME_DIR`, `MW_WRITE_FENCE`,
`MW_DEV`, `MW_IDLE_TIMEOUT_SEC`, `MW_UI_ONLY`, `LOCALAPPDATA` (`server.ts:66,72,132,215,216,2736`,
`project-store.ts:143`); `GNAURAL_EXE`, `SPECTRUMCORE_WORKER_EXE` (`gnaural-path.ts:24`,
`spectrogram-bridge.ts:57`); тестовые `GNAURAL_AUDIO_TESTS` (`gnaural-audio-locks.ts:34`),
`GNAURAL_START_CANCEL_GRACE_MS` (только в `probe-stdin-poll-band.ts:159`). Клиентская сборка: `MW_VUE_WARN`
(`quasar.config.ts:18`). `ensureLoopbackNoProxy()` при импорте `server.ts:54` — требуется и второму хосту
(иначе HTTP_PROXY ломает fetch на loopback).

## E. `bun --watch`

`MindWaveCore/server/package.json:7`: `"dev": "MW_DEV=1 ./bun.exe --watch run server.ts"`; AppCore в dev
вызывает `"<BunExe>" run dev` с cwd = `ServerDir` (`AppMain.pas:237`). Сервер самоперезапускается и
вручную (`restart-bun` ручка, `server.ts:1203-1230`, детач `run server.ts` — уже без `--watch`).

**Подтверждение, что правки `GnauralCore/server` не подхватываются.** Только (а) память-заметка
`bun-watch-ignores-cross-repo-server.md`: замер 2026-07-15 — `gnaural-session.ts` отредактирован в 17:24:47,
через три минуты pid backend не сменился (старт 17:19:57); (б) повторы того же утверждения в планах/ledger
(`track-editor-progress.json:179`, `incremental-resynth-plan.md:342-343`, `mute-render-lag-plan.md:86`,
`editor-history-read-gate-plan.md:56`, `undo-global-journal-plan.md:169`, plan GCY «Риски» 269-272).
Независимого повторного замера и объяснения механизма в доках нет. Подтверждено ровно одно наблюдение;
**я его не перепроверял** (запрещены запуски). Замечание: по общему поведению Bun `--watch` отслеживает файлы
графа модулей, а не каталог запуска, поэтому наблюдение 2026-07-15 стоит перемерить на Bun 1.3.13 до того, как
строить на нём решение (причина могла быть иной: способ записи файла правщиком, переименование поверх,
обработка символьной ссылки `GnauralCore/node_modules`, особенности Windows-наблюдателя).

**Варианты (по документации Bun и коду, без экспериментов):**
1. `bun --watch` — перезапуск процесса при изменении файла из графа импортов; во всей документации Bun
   нет флага «добавить путь для наблюдения» (в отличие от `node --watch-path`). Типы Bun
   (`MindWaveCore/server/node_modules/bun-types`) упоминают только `--hot`.
2. `bun --hot` — мягкая перезагрузка модулей внутри живого процесса (`bun-types/serve.d.ts:705-711,1107`).
   Для этого сервера опасно: на верхнем уровне `server.ts` порождаются дочерние процессы, открываются SQLite,
   слушающие сокеты и таймеры — повторный прогон модуля дублирует побочные эффекты (в типах Bun отдельно
   оговорено, что под `--hot` нужно сбрасывать колбэки сокетов/останавливать cron).
3. Свой наблюдатель в фабрике старта сервера: `fs.watch(recursive)` по каталогам модулей хоста
   (`GnauralCore/server`, `HostKitCore/server`, …), при изменении — перезапуск дочернего `bun run server.ts`
   (с гарантированным добиванием детей: движок, воркер) либо «трюк с отметкой» — менять файл-штамп,
   который хост импортирует (`--watch` увидит его). Работает независимо от гипотезы про Bun.
4. Модули как настоящие пакеты рабочей области (`workspaces` + `bun install` с симлинками) — перезапуск
   зависит от того, как `--watch` ведёт себя на симлинках; неизвестно, не рассчитывать без замера.
5. Оставить как есть: ручной рестарт AppCore (текущая практика, сценарий «правка GnauralCore/server»).
   После GCY-D4 это распространяется на почти весь аудио-сервер.

Любой из вариантов, кроме 5, — естественный кандидат в «старт сервера» из GCY-D17.

## F. Бутстрап воркспейса

Что есть и что в них зашито (`c:\projects\KKMindWave`):

- `workspace-repos.txt` (6 строк: комментарий + 5 репо; формат `имя<TAB>url<TAB>ветка`, строки 2-6 — `MindWaveCore`,
  `BodyMonitorCore`, `GnauralCore`, `SharedPasCore`, `VendorsCore`). **`SpectrumCore` в манифесте НЕТ**, хотя он
  в корневом `.gitignore:6`, `KKMindWave.code-workspace.template`, `README.md:13` и в `SpectrumCore` есть
  `origin https://github.com/Keksov/SpectrumCore.git`. Следствие: `clone-workspace.bat`, `pull-workspace.bat`,
  `push-workspace.bat`, `precheck-reclone.bat` (все читают `workspace-repos.txt`:
  `clone-workspace.bat:11,22`, `pull-workspace.bat:11,23,43`, `push-workspace.bat:11,24,44`,
  `precheck-reclone.bat:11,23`) **не клонируют и не подтягивают SpectrumCore** — на чистой машине воркера и
  `SpectrumCore/` не будет. Это существующий пробел, к которому добавление двух новых репо не сводится, но
  решать его стоит в той же правке.
- Скрипты репо-независимы: итерируют манифест, жёстких имён репо нет (проверено чтением `clone-workspace.bat`
  целиком и `pull-workspace.bat` целиком; `push`/`precheck` — по grep имён). **Для добавления репо в клон/pull/push
  достаточно двух строк в `workspace-repos.txt`.**
- `win_x64-bootstrap.bat`: порядок — `clone-workspace.bat` (47) → FPC (`VendorsCore\fpc\scripts\win_x64\fpc_release_setup.bat`,
  178) → SimpleBLE (63) → MindWave runtime DLLs (72) → NeuroSky (`BodyMonitorCore\scripts\setup-neurosky-sdk.ps1`,
  216) → **`MindWaveCore\server\init-dev.bat`** (83) → сборки `BodyMonitorCore\cli\build_x64.bat` (98) и
  `GnauralCore\cli\build_x64.bat` (107). Итоговый отчёт — строки 228-259, коды выхода 1-9.
  - `bun install` делается **только** в `MindWaveCore/server` и `MindWaveCore/ui` (внутри `init-dev.bat:156-200`).
    Не ставятся: `MindWaveCore/uitest` (нужен для сценариев — `bun.lock` есть), `GnauralCore/ui` (у него
    `devDependencies` vue+pinia ради `bun test ui`, `GnauralCore/ui/package.json:20-23`).
  - Не делает: `sync-appcore-launcher.ps1` (AppMain/libwebview), сборку воркера SpectrumCore
    (`build_fftw_worker_probe_x64.bat`) и бандл, симлинк `GnauralCore/node_modules` (G), сборку AppCore
    (`c:\projects\Games\AppCore`, вне воркспейса).
- `KKMindWave.code-workspace.template` (+ `README.md:18`: копия `KKMindWave.code-workspace` в gitignore,
  корневой `.gitignore:7`): список `folders` из 6 путей; два новых репо добавляются как `{ "path": "HostKitCore" }`
  и `{ "path": "Gnauralcity" }`. Рабочие каталоги Claude Code в этой сессии заданы отдельно и тоже перечисляют 6 репо.
- Корневой `.gitignore` (7 строк): прячет все продуктовые репо **по именам** (`MindWaveCore/`, `BodyMonitorCore/`,
  `GnauralCore/`, `SharedPasCore/`, `VendorsCore/`, `SpectrumCore/`) + рабочую копию workspace-файла. Новые репо
  надо дописать, иначе корневой репо увидит их как untracked-каталоги (в `git status` корня уже висит `.github/`
  и `schedule` как untracked — посторонний шум).
- Прочее, что перечисляет репо поимённо и потребует правки: `README.md:7-13` («Workspace folders»),
  `validate-qa.js` (сверка наборов репо, с `validate-qa.js:409`) и `MindWaveCore/uitest/src/verify-steps.ts`
  (строки 57 и 67: шаг `gnaural-tests` = `bun test ui server` в `GnauralCore`), `AGENTS.md`/`CLAUDE.md` (раздел «Workspace layout» и «Verify»),
  `MindWaveCore/server/tsconfig.json:49-53` (include соседних серверов), `MindWaveCore/ui/tsconfig.json`
  (include `../../GnauralCore/ui/**`), `MindWaveCore/ui/tsconfig.test.json`.

Шаги для двух репо: (1) две строки в `workspace-repos.txt` (url, `main`); (2) корневой `.gitignore` +
`code-workspace.template` + `README.md`; (3) в бутстрап — вызов установки зависимостей нового хоста
(`bun install` в его `server` и `ui`; скорее вызов из общей фабрики HostKitCore, а `init-dev.bat` свернуть в
общий) и, если у Gnauralcity будет свой `app.cfg` — шаг синхронизации AppCore; (4) шаг сборки воркера/бандла
(C) и симлинка/пакета для общего `node_modules` (G); (5) обязательно упомянуть Gnauralcity/HostKitCore в
`verify` (GCY-D10).

## G. Пакеты

Всего 6 `package.json` в воркспейсе (поиск по всему дереву без `node_modules`):

| пакет | `name` | зависимости | `node_modules` |
|---|---|---|---|
| `MindWaveCore/ui/package.json` | `mindwave-core-ui` | deps: `@codemirror/{lang-xml,state,theme-one-dark,view}`, `@quasar/extras ^1.16`, `codemirror ^6`, `echarts ^6`, `pinia ^2.3`, `quasar ^2.17`, `vue ^3.5`, `vue-i18n ^10`, `vue-router ^4.5`; dev: `@quasar/app-vite ~2.1`, `typescript ~5.7`, `vue-tsc ~2.2`, `@intlify/unplugin-vue-i18n`, `autoprefixer`, `sass` | есть. Фактические: vue **3.5.32**, pinia 2.3.1, quasar **2.19.3**, vue-i18n 10.0.8, vue-router 4.6.4, app-vite 2.1.4, typescript 5.7.3, vue-tsc 2.2.12, echarts 6.0.0 |
| `MindWaveCore/server/package.json` | `mindwave-core-server` | dep: `fast-xml-parser ^5.7.1`; dev: `@types/bun ^1.3.12` (1.3.12) | есть; `bun.lock` называет workspace `mindwave-local-server` (старое имя) |
| `MindWaveCore/uitest/package.json` | `mindwave-uitest` | `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`, `fast-check`, `gremlins.js`, `playwright`, `zod`; dev: `@types/node`, `typescript ~5.7`. Запускается `node`, не bun | есть (не ставится бутстрапом) |
| `GnauralCore/ui/package.json` | `@kkmindwave/gnaural-ui` | `exports`: `.`, `./module`, `./plugin`, `./i18n`; **peerDependencies** `pinia, quasar, vue, vue-i18n, vue-router`; dev: `pinia ^2.3`, `vue ^3.5` (только ради `bun test`, комментарий `//devDependencies` строка 19) | есть, **со своим набором**: vue **3.5.40**, quasar **2.23.3**, pinia 2.3.1, vue-i18n 10.0.8, vue-router 4.6.4 — **версии vue и quasar отличаются от хоста** |
| `BodyMonitorCore/ui/package.json` | `@kkmindwave/bodymonitor-ui` | те же `exports` и `peerDependencies`; своих deps нет (echarts импортирует из хоста) | нет, нет `bun.lock` |
| `SharedPasCore/ts/package.json` | `@kkw/shared-ts` | только `exports` `./log-chart`, `./protocol` | нет |

Что это значит для «одной копии vue» в HostKit:

- **Сегодня в машине две копии vue (3.5.32 хоста, 3.5.40 в `GnauralCore/ui`) и две quasar (2.19.3 / 2.23.3)**;
  бандл защищается пином алиасов хоста: `vue`, `pinia`, `vue-i18n`, `vue-router`, `quasar`, `quasar/*` (+`codemirror`,
  `@codemirror/*`, `echarts`, `echarts/*`) → `MindWaveCore/ui/node_modules/...`
  (`quasar.config.ts:68-85`, комментарий TE4.8 — 74-78). Тот же пин **продублирован** для type-check в
  `MindWaveCore/ui/tsconfig.json:20-29` (`paths`) — два места, которые фабрика обязана порождать вместе.
- Голые импорты в `GnauralCore/ui` (без тестов): `vue`, `vue-i18n`, `pinia`, `quasar`, `vue-router`,
  `codemirror` + `@panel/*`, `@tooltip/*`, `@protocol`; в `BodyMonitorCore/ui`: `vue`, `vue-i18n`, `pinia`,
  `echarts`, `quasar`, `vue-router` + `@tooltip`. Все они покрыты пином выше, поэтому второй хост обязан
  повторить тот же набор (и `echarts`, даже если Gnauralcity его не использует: он нужен, пока BodyMonitor-модуль
  в графе, а Gnauralcity его в графе не имеет — набор пина можно сузить).
- Для `bun test ui` в `GnauralCore` отдельный `node_modules` (vue+pinia+…) нужен самому `GnauralCore/ui`; тесты
  `@panel/*` в нём разрешаются через хост (`tsconfig` GnauralCore не имеет: `GnauralCore/ui/tsconfig.json`
  отсутствует). Тесты bun резолвят `@panel` через `tsconfig` ближайшего каталога — у `GnauralCore/ui` его нет;
  это проверить на GCY0.3 (почему `bun test ui` находит `@panel`), гипотеза — через корневой/хостовый tsconfig.
- **`GnauralCore/node_modules` — ручная ссылка на `MindWaveCore/server/node_modules`** (`ls -la`: симлинк от
  2026-05-04; gitignored `GnauralCore/.gitignore:4`; `GnauralCore/package.json` нет вообще). Только через неё
  `GnauralCore/server` (`import { XMLValidator } from 'fast-xml-parser'`, `gnaural-editor-store.ts:5`) и
  `bun-types` находят зависимости. Ни один скрипт её не создаёт (поиск `mklink|SymbolicLink|ln -s` по
  `*.bat`/`*.ps1` воркспейса); владелец это знает: `MindWaveCore/ui/tsconfig.test.json:5-8` («ручная junction ...
  не часть бутстрапа, на чистой машине её нет»). **Для Gnauralcity/HostKitCore эту схему переносить нельзя:**
  аудио-сервер переезжает в `GnauralCore/server` и ему нужны собственные зависимости (`fast-xml-parser`) —
  либо `package.json` в `GnauralCore/server`, либо рабочая область Bun.
- Пины версий хоста не закреплены между машинами: `bun.lock` есть в `MindWaveCore/{ui,server,uitest}` и
  `GnauralCore/ui`; у `BodyMonitorCore/ui` и `SharedPasCore/ts` — нет.
- TypeScript: сервер проверяется `tsc` **из `MindWaveCore/ui/node_modules`** (5.7.3,
  `server/package.json:9`, `server/tsconfig.json:8-12`) — ещё одна жёсткая зависимость от хоста-соседа.
  `@protocol` в `quasar.config.ts:33` → `SharedPasCore/ts/protocol.ts`, а в `ui/tsconfig.json:15` →
  `../server/protocol.ts` (51-байтовый реэкспорт), в `server/tsconfig.json:30-32` → `protocol-alias.d.ts` —
  три разные цели одного алиаса.

## Что придётся решать второму хосту (сводка)

1. Порты — только `app.cfg` (AppCore сам находит свободные); кода не трогать.
2. Корень данных — константа `KKSoundCore` (`project-store.ts:145`) → параметр; кэш следует за ним автоматически.
3. `var/`-логи (`ui-diag`, `undo-log-perf`, `fs-browser`) привязаны к `import.meta.dir` и при переезде модулей
   сменят место; БД — к `MW_RUNTIME_DIR`. Нужен единый параметр «каталог рантайма».
4. Бандл воркера: скрипт `bundle-worker.ps1` знает один хост; запасной путь по соседству спасает, но не
   гарантирован вне воркспейса (GCY-D14 «жить вне воркспейса»).
5. `bun.exe` и `tsc` — сейчас жёстко `MindWaveCore/server` и `MindWaveCore/ui/node_modules`.
6. Ручные и не бутстрапные вещи: `GnauralCore/node_modules` symlink, `sync-appcore-launcher.ps1`,
   `bun install` в `uitest` и `GnauralCore/ui`, SpectrumCore в `workspace-repos.txt`.
7. Горячий перезапуск по правке в соседних репо — E.
8. `AppCore.ini`/`AppCore.ico`/`app.cfg`/`launcher.bat`/`dev.bat` — шаблоны фабрики; машинные абсолютные пути
   (`ExeAutoUpdatePath`) в шаблон не класть.
9. Sandbox uitest: `serverDir`, `bun.exe`, `public/index.html`, `LOCALAPPDATA`, порт 3377 — привязаны к
   `MindWaveCore/server`; запуск на другом хосте требует параметра (GCY-D16).
