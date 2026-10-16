# Карта переезда gnauralcity — «старый путь → новый»

Заведена в `GCY3.3` по решению `GCY-D33`: **пути в истории не переписываем**. Проза старых планов,
находок (`findings.json`), прогонов (`runs.json`), `qa-knowledge.md` и комментариев в коде остаётся
как была — она верна для своего времени. Встретил там путь, которого больше нет, — ищи его в левом
столбце. Текущие данные (`tests.json` `file`/`cmd`, `findings` с проверяемыми путями, `AGENTS.md`,
`CLAUDE.md`, `project-store-api.md`) правятся в самом шаге переезда, а сюда **каждый следующий шаг
переезда (`GCY3.5` и дальше) дописывает свои строки в том же коммите**.

Пути — от корня рабочего пространства (`c:\projects\KKMindWave`). Коммиты — короткие хэши в репо,
названных в строке; «→ удалён» — файл исчез без преемника (мёртвый реэкспорт и т. п.), в скобках —
где жил настоящий код. Восстановлено по `git show --name-status` коммитов шагов и `evidence` леджера
[gnauralcity-progress.json](gnauralcity-progress.json).

## GCY1.3 — `@panel` и `@tooltip` → HostKitCore

Коммиты: MindWaveCore `46de148`, HostKitCore `5dce859`, GnauralCore `bc13eac`.

| Старый путь | Новый путь |
|---|---|
| `MindWaveCore/ui/src/components/panel/` — `PanelDock.vue`, `PanelMinimap.vue`, `PanelWindow.vue`, `dock-zones.ts`, `layout-model.ts`, `panel-registry.ts`, `use-panel-bridge.ts`, `use-panel-layout.ts`, `use-panel-window.ts` | `HostKitCore/ui/panel/` — те же имена |
| `MindWaveCore/ui/src/components/panel/{layout-model,use-panel-bridge,use-panel-layout}.test.ts` | `HostKitCore/ui/panel/` — те же имена (T-41 в `tests.json` уже указывает туда) |
| `MindWaveCore/ui/src/components/tooltip/` — `AppTooltip.vue`, `tooltip-place.ts`, `tooltip-place.test.ts` | `HostKitCore/ui/tooltip/` — те же имена |
| алиасы `@panel/*`, `@tooltip/*` → `MindWaveCore/ui/src/components/{panel,tooltip}` | → `HostKitCore/ui/{panel,tooltip}` |
| ключи `panel.*` в `MindWaveCore/ui/src/i18n/locales/{ru,en}.json` | `HostKitCore/ui/panel/locales/{ru,en}.json` |
| канал `mw-panel:<id>`, имя окна `mw-panel-<id>` | `mindwave-panel:<id>`, `mindwave-panel-<id>` (префикс от хоста, `HostKitCore/ui/panel/panel-kit.ts`; ключи localStorage прежние) |
| шаг ночного прогона `ui-tests` (`MindWaveCore/ui` → `bun test`) | `hostkit-tests` (`HostKitCore` → `bun test`) |

## GCY1.4 — ws-транспорт, реестр модулей, страница панели, склейка i18n → HostKitCore

Коммиты: MindWaveCore `74352b1`, HostKitCore `f371b93`, GnauralCore `abdf55d`, BodyMonitorCore `e9efd7e`.

| Старый путь | Новый путь |
|---|---|
| `MindWaveCore/ui/services/ws.ts` | `HostKitCore/ui/ws/ws.ts` (алиас `@hostkit`) |
| `MindWaveCore/ui/pages/PanelHostPage.vue` | `HostKitCore/ui/app/PanelHostPage.vue`; маршрут `#/panel/:panelId` — `HostKitCore/ui/app/panel-host-route.ts` |
| `MindWaveCore/ui/services/register-ws-handlers.ts` | разделён: `audio_*` → `GnauralCore/ui/ws-routes.ts`; `bodymonitor_*` → `BodyMonitorCore/ui/ws-routes.ts`; `replay_*` и перехватчик реплея → `MindWaveCore/ui/services/replay-ws-handlers.ts`; порядок регистрации — `MindWaveCore/ui/src/boot/module-plugins.ts` |
| `ANSWERED_MESSAGE_TYPES` в `ws.ts` | `registerAnsweredTypes` транспорта; аудио-типы регистрирует `GnauralCore/ui/ws-routes.ts` |
| `MindWaveCore/ui/src/services/{ws,register-ws-handlers}.ts` | → удалены (реэкспорты) |
| склейка сообщений в `MindWaveCore/ui/src/i18n/index.ts` | `HostKitCore/ui/app/app-messages.ts` (`assembleAppMessages`) |
| контракт реестра модулей (`MindWaveCore/ui/src/modules/index.ts`) | `HostKitCore/ui/app/module-registry.ts`; у хоста остался список модулей |

## GCY1.5 — сервисы оболочки и голый макет → HostKitCore; мёртвые реэкспорты удалены

Коммиты: MindWaveCore `5b9d534`, HostKitCore `1d27647`, GnauralCore `d291797`.

| Старый путь | Новый путь |
|---|---|
| `MindWaveCore/ui/services/admin-api.ts` | `HostKitCore/ui/shell/admin-api.ts`; действие `restart-exe` — у хоста, `MindWaveCore/ui/layouts/MainLayout.vue` через `HostKitCore/ui/shell/bun-actions.ts` |
| части `MindWaveCore/ui/layouts/MainLayout.vue` (диалог «Действия Bun», индикатор связи, плашка потери связи, выбор языка, макет) | `HostKitCore/ui/shell/` — `ShellBunActionsDialog.vue`, `ShellConnectionIndicator.vue`, `connection-lost-notify.ts`, `ShellLanguageSelect.vue`, `language.ts`, `ShellLayout.vue`; `MainLayout.vue` остался и собирается из них |
| 25 ключей `common.*` (`bun*`, `bunAction*` кроме `bunActionRestartExe*`, `connectionLost`, `okAction`, `closeAction`) и ветка `language.*` в `MindWaveCore/ui/src/i18n/locales/{ru,en}.json` | `HostKitCore/ui/shell/locales/{ru,en}.json` |
| ключ языка `mindwave-locale` (строился в `MainLayout.vue`) | тот же ключ, строит `hostKey('locale')` — `HostKitCore/ui/app/host-keys.ts` |
| `MindWaveCore/ui/src/components/{DeviceDataChart,DeviceList,DeviceScanBlock,EegBandBarChart,EegRadarChart,SessionControls}.vue` | → удалены (реэкспорты `BodyMonitorCore/ui/components/<то же имя>.vue`) |
| `MindWaveCore/ui/src/components/{GnauralScheduleView,SpectrogramView}.vue` | → удалены (реэкспорты `GnauralCore/ui/components/<то же имя>.vue`) |
| `MindWaveCore/ui/src/components/RawOutput.vue`, `MindWaveCore/ui/src/pages/{LogArchivePage,LogPage,SettingsPage}.vue`, `MindWaveCore/ui/src/layouts/MainLayout.vue` | → удалены (реэкспорты `MindWaveCore/ui/{components,pages,layouts}/<то же имя>.vue`) |
| `MindWaveCore/ui/src/pages/AudioPage.vue` | → удалён (реэкспорт `GnauralCore/ui/pages/AudioPage.vue`) |
| `MindWaveCore/ui/src/pages/MonitoringPage.vue` | → удалён (реэкспорт `BodyMonitorCore/ui/pages/MonitoringPage.vue`) |
| `MindWaveCore/ui/src/services/audio-api.ts`, `MindWaveCore/ui/src/stores/audio.ts` | → удалены (реэкспорты `GnauralCore/ui/audio-api.ts`, `GnauralCore/ui/stores/audio.ts`) |
| `MindWaveCore/ui/src/services/command-line.ts`, `MindWaveCore/ui/src/stores/preferences.ts` | → удалены (реэкспорты `BodyMonitorCore/ui/services/command-line.ts`, `BodyMonitorCore/ui/stores/preferences.ts`) |
| `MindWaveCore/ui/src/utils/log-chart.ts` | → удалён (реэкспорт `SharedPasCore/ts/log-chart.ts`) |
| `MindWaveCore/ui/src/services/admin-api.ts`, `MindWaveCore/ui/src/composables/use-ws.ts`, `MindWaveCore/ui/composables/use-ws.ts` | → удалены (обёртки; транспорт — `HostKitCore/ui/ws/ws.ts`, админ-клиент — `HostKitCore/ui/shell/admin-api.ts`) |

## GCY1.6 — фабрика UI хоста → HostKitCore

Коммиты: MindWaveCore `d990171`, HostKitCore `62b9096`.

| Старый путь | Новый путь |
|---|---|
| тело `MindWaveCore/ui/quasar.config.ts` (алиасы, пины одной копии vue/pinia/vue-i18n/vue-router/quasar, правила чанков) | `HostKitCore/ui/factory/` — `quasar-config.ts` (`hostQuasarConfig`), `pins.ts`, `host-ui.ts`; у хоста — `export const hostUi` |
| `paths` в `MindWaveCore/ui/tsconfig.json` | порождаемый `MindWaveCore/ui/tsconfig.hostkit.json` (`HostKitCore/ui/factory/host-tsconfig.ts`, `write-host-tsconfig.ts`; база `tsconfig.base.json`) |

## GCY1.7 — каркас сервера → HostKitCore

Коммиты: MindWaveCore `bba06a9`, HostKitCore `2dec250`.

| Старый путь | Новый путь |
|---|---|
| `MindWaveCore/server/server.ts`: `Bun.serve`, upgrade `/ws/ui`, порядок разбора запроса | `HostKitCore/server/start.ts` (`startHostServer`) |
| `MindWaveCore/server/server.ts`: `serveStatic` | `HostKitCore/server/static.ts` |
| `MindWaveCore/server/server.ts`: `getPort` | `HostKitCore/server/port.ts` (`resolveServerPort`) |
| `MindWaveCore/server/server.ts`: ручки `bun-actions` (`build-ui`, `restart-bun`) | `HostKitCore/server/admin.ts`; `restart-exe` — расширение хоста в `server.ts` |
| `MindWaveCore/server/server.ts`: останов SIGINT/SIGTERM/beforeExit | `HostKitCore/server/shutdown.ts` (→ `dispose` модулей) |
| `MindWaveCore/server/server.ts`: признак `bun --watch` (`isBunWatchMode`) | `HostKitCore/server/watch-mode.ts` |
| `jsonResponse` / `errorResponse` / `parseJsonBody` | `HostKitCore/server/http.ts` |
| `ensureLoopbackNoProxy` / `isLoopbackAddress` в `MindWaveCore/server/fs-browser-server.ts` | `HostKitCore/server/loopback.ts` (`fs-browser-server.ts` реэкспортирует) |
| `bun run dev` = `bun --watch run server.ts` (`MindWaveCore/server/package.json`) | `../../HostKitCore/server/dev-watch.ts --entry server.ts` (+ `import-graph.ts`) |

## GCY2.1 — общие фабрики хоста, скрипты установки → HostKitCore

Коммиты: MindWaveCore `6156548`, HostKitCore `28709a4`, Gnauralcity `250076b` (новый хост).

| Старый путь | Новый путь |
|---|---|
| `MindWaveCore/ui/src/App.vue` | `HostKitCore/ui/app/HostApp.vue` (отдаётся quasar фабрикой как `sourceFiles`) |
| `MindWaveCore/ui/src/stores/index.ts` | `HostKitCore/ui/app/host-store.ts` |
| создание роутера в `MindWaveCore/ui/src/router/index.ts` | `HostKitCore/ui/app/host-router.ts` (`hostRouter`, `moduleRouteRecords`); у хоста — маршруты |
| `createI18n` и его значения в `MindWaveCore/ui/src/boot/i18n.ts` | `HostKitCore/ui/app/host-i18n.ts` (`installHostI18n`; с GCY2.2 и `selectAppLocale`) |
| тело `MindWaveCore/server/init-dev.bat` | `HostKitCore/scripts/init-host.bat <каталог сервера хоста>`; `init-dev.bat` — тонкая обёртка |
| тело `MindWaveCore/server/sync-appcore-launcher.ps1` | `HostKitCore/scripts/sync-appcore-launcher.ps1 -ServerDir …`; у MindWave — обёртка |

## GCY2.2 — эхо живости → каркас HostKitCore

Коммиты: MindWaveCore `7b519a2`, HostKitCore `fa8d3ed`, GnauralCore `bfeb3c9`.

| Старый путь | Новый путь |
|---|---|
| ответ на `ui_echo` в `MindWaveCore/server/ui-ws-handler.ts` | правило — `HostKitCore/server/ui-echo.ts`, ответ шлёт `createHostWebSocket` в `HostKitCore/server/start.ts` |

## GCY3.1 — протокол разрезан по владельцам; алиас `@protocol` снят

Коммиты: SharedPasCore `ef852b6`, GnauralCore `f6c8f32`, BodyMonitorCore `fcdca0b`, HostKitCore `0bb2ce2`,
Gnauralcity `35de4c7`, MindWaveCore `edd9c12`, корень `821f5a6`.

| Старый путь | Новый путь |
|---|---|
| `SharedPasCore/ts/protocol.ts`: аудио, расписание, редактор, проекты, журнал правок, файловый браузер | `GnauralCore/ui/protocol/` — `audio.ts`, `schedule.ts`, `editor.ts`, `projects.ts`, `undo-log.ts`, `fs-browser.ts` (сборка — `index.ts`; `GnauralCore/server/protocol.ts` реэкспортирует) |
| `SharedPasCore/ts/spectrogram-protocol.ts` | `GnauralCore/ui/protocol/spectrogram.ts` (файл целиком) |
| `SharedPasCore/ts/protocol.ts`: BodyMonitor без `replay_*` | `BodyMonitorCore/ui/protocol.ts` |
| `SharedPasCore/ts/protocol.ts`: `ui_echo`/`ui_echo_ack`, `isUiEchoRequest` (было три копии) | `HostKitCore/server/ui-echo.ts` |
| `SharedPasCore/ts/protocol.ts`: реплей, архив, объединения `BrowserMessage`/`ServerEvent`, `isBrowserMessage`, `toJson` | `MindWaveCore/server/protocol.ts` |
| `SharedPasCore/ts/protocol.ts`: `isRecord`, `parseJsonLine`, `isNumber`, `isNonNegativeNumber` | `SharedPasCore/ts/json-line.ts` |
| `SharedPasCore/ts/protocol.ts`: события датчиков и форма данных графика | `SharedPasCore/ts/sensor-events.ts` |
| алиас `@protocol` → `SharedPasCore/ts/protocol.ts`; `MindWaveCore/server/protocol-alias.d.ts` | → сняты; импорты — относительным путём к протоколу владельца |

## GCY3.2 — у компонента свои зависимости

Коммиты: GnauralCore `ec44cab`, MindWaveCore `a4ab476`, корень `23741b3`.

| Старый путь | Новый путь |
|---|---|
| junction `GnauralCore/node_modules` → `MindWaveCore/server/node_modules` | → снята; `GnauralCore/server/package.json` (+ `bun.lock`), `GnauralCore/ui/package.json` |
| шаг `gnaural-tests`: `bun test ui server` в `GnauralCore` | `bun run test` в `GnauralCore` (корневой `package.json`, `NO_PROXY`) |

## GCY3.3 — тихие пропуски стали громкими (путей не двигал)

Коммиты: GnauralCore `d7c3870`, MindWaveCore `f569860`, корень `e648744`.

| Старый путь | Новый путь |
|---|---|
| путь к `server/var/ui-diag.log` в 22 файлах `MindWaveCore/uitest/src` (свой в каждом) | одно место — `uiDiagTrail` в `MindWaveCore/uitest/src/sandbox.ts` (`ui-diag-trail.ts`); переезд лога (`GCY3.5`) правит эту строку |
| самодельные пути к `Gnaural.exe` в тестах (`MindWaveCore/server/project-store.test.ts`, `GnauralCore/server/gnaural-fallback-duration.test.ts`, четыре теста `GnauralCore/ui/composables`) | `resolveGnauralExecutablePath()` (`GnauralCore/server/gnaural-path.ts`); без exe — красное, громкий пропуск только по `GNAURAL_EXE_LOCKS=skip` (`GnauralCore/server/gnaural-exe-locks.ts`) |

## GCY3.4 — настройки компонента в своём файле

Коммиты: GnauralCore `ca30c17`, MindWaveCore `71e1726`.

| Старый путь | Новый путь |
|---|---|
| строки `app_settings.user_data_root` и `app_settings.new_project_defaults` в `<каталог рантайма>/var/mindwave-logs.sqlite` (`MindWaveCore/server/log-db.ts`) | поля `userDataRoot` и `newProjectDefaults` файла `<каталог рантайма>/var/gnaural-settings.json` — хранилище `GnauralCore/server/gnaural-settings.ts`; однократный перенос при первом старте — `MindWaveCore/server/gnaural-settings-migration.ts` (строки базы остаются) |

## GCY3.5 — аудио-домен сервера → GnauralCore/server

Коммиты: GnauralCore `c517815`, MindWaveCore `afb75d9`, корень `bc7275c`.

| Старый путь | Новый путь |
|---|---|
| `MindWaveCore/server/` — `project-store.ts`, `version-log-store.ts`, `fs-browser-provider.ts`, `fs-browser-local.ts`, `fs-browser-server.ts`, `fs-browser-log.ts`, `audio-cache-key.ts`, `audio-cache-manifest.ts`, `noname-template.ts`, `schedule-shadow.ts`, `project-voice-state.ts`, `write-fence.ts`, `local-name-rule.ts`, `ui-diag-log.ts`, `undo-log-perf-log.ts`, `probe-f0013-orphan.ts` (проба F-0013) | `GnauralCore/server/` — те же имена |
| `MindWaveCore/server/` — `audio-cache-key`, `audio-cache-manifest`, `fs-browser-local`, `fs-browser-server`, `noname-template`, `project-store`, `project-voice-state`, `version-log-store`, `version-log-conformance`, `version-log-crash`, `version-log-fuzz`, `version-log-gc`, `write-fence` (`*.test.ts`) | `GnauralCore/server/` — те же имена; идут скриптом `bun run test` в `GnauralCore` (шаг `gnaural-tests`), а не набором `MindWaveCore/server` |
| каталог `ui-diag.log`, `fs-browser.log`, `undo-log-perf.log` — `join(import.meta.dir, "var")` в самих модулях | параметр хоста `configureDiagnosticsDir` (`GnauralCore/server/diagnostics-dir.ts`, `GCY-D26`; не задан — запись бросает); MindWave отдаёт `MindWaveCore/server/var` (`server.ts`) — файлы на прежнем месте, строка `uiDiagTrail` в `MindWaveCore/uitest/src/sandbox.ts` не менялась |
| литерал `KKSoundCore` в `defaultUserDataRoot()` (`MindWaveCore/server/project-store.ts`) | `defaultUserDataRoot(имя)` (`GnauralCore/server/project-store.ts`, `GCY-D27`); имя — `USER_DATA_ROOT_NAME` в `MindWaveCore/server/server.ts` |
| `ensureLoopbackNoProxy` / `isLoopbackAddress` у хоста — через реэкспорт `MindWaveCore/server/fs-browser-server.ts` | `HostKitCore/server/loopback.ts` напрямую (`server.ts`, `ui-ws-handler.ts`); реэкспорт остался в `GnauralCore/server/fs-browser-server.ts` ради его теста |

## GCY3.6 — серверный модуль GnauralCore; MindWave его монтирует

### 6a — конвейер рендера и дамп расписания

Коммиты: GnauralCore `a185348`, MindWaveCore `45b7899`.

| Старый путь | Новый путь |
|---|---|
| `MindWaveCore/server/server.ts`: `ensureFile`, MIME и формат вывода, `voiceMuteFingerprint`, `renderOnceInto`/`rendersInFlight` (F-0033), `renderGnauralSpectrogramWav`, `spectrogramWavCache`, `createCachedAudioOutput`, `convertAudioFile`, `renderGnauralAudioFile`, `createAudioFileResponse`, `renderFallbackDurationArgs` | `GnauralCore/server/audio-render.ts` — фабрика `createAudioRenderer`, тела дословно |
| `MindWaveCore/server/server.ts`: разбор дампа, `dumpGnauralSchedule`, `runGnauralStrictValidation`, `validateGnauralCandidate` | `GnauralCore/server/schedule-dump.ts` — фабрика `createScheduleDumper`, тела дословно |
| `MindWaveCore/server/full-export-end-rule.test.ts` (читал `renderGnauralAudioFile` в `server.ts`) | `GnauralCore/server/full-export-end-rule.test.ts` (читает `audio-render.ts`); набор `GnauralCore`, шаг `gnaural-tests` |

### 6b — серверный модуль, ручки, монтирование

Коммиты: GnauralCore `e11042b`, HostKitCore `64e61cc`, MindWaveCore `4f3d4c2`, корень `71410e8`.

| Старый путь | Новый путь |
|---|---|
| `MindWaveCore/server/server.ts`: аудио-ручки `handleApiRequest` — `/api/audio/*`, `/api/project-settings`, `/api/new-project-defaults`, `/api/projects*`, `/api/ui-diag`; `ensureDirectory`, `mapGnauralEditorError`, `gnauralSettingsFailure`, `mapProjectStoreError`, разбор патчей голосов, `applyLiveVoiceMuteUpdates` | `GnauralCore/server/server-routes.ts` — `createGnauralApiHandler`, тела дословно; «не моя ручка» — `null` |
| `MindWaveCore/server/server.ts`: `/api/fs/info` и loopback-охранник `/api/audio/file`/`/api/audio/schedule` (начало `fetch` модуля MindWave) | `fetch` модуля GnauralCore — `GnauralCore/server/server-module.ts` |
| `MindWaveCore/server/server.ts`: корень данных, умолчания нового проекта, журнал версий, стор проектов, каталоги и чистка кэша, `localFsProvider`/`getAudioAccessRoots`, секция голосов проекта, экземпляры рендера и дампа, журнальный след (`JOURNAL_SRV_DIAG_MANUAL`, `journalSrvDiag`), вотчер расписания, `sessionWatchedPath`, `isSameProjectPath`, сессия движка и обработчик её событий, файловый браузер, `disposeAudioSession` (без уборки реплея), хук rename, проверка воркера спектра | `GnauralCore/server/server-module.ts` — `createGnauralServerModule(host)` (точка входа `GnauralCore/server/index.ts`); фоновые задачи — `startBackgroundTasks` |
| `MindWaveCore/server/server.ts`: `configureDiagnosticsDir(server/var)`, `armEventLoopLagProbe()` при загрузке | модуль зовёт их сам; каталог — параметр хоста `diagnosticsDir` (MindWave — тот же `server/var`) |
| `MindWaveCore/server/server.ts`: запись загруженного расписания в архив (первые строки `onEvent` сессии) и `rewriteGnauralXml` | `MindWaveCore/server/archive-audio-schedule.ts` — подписка на `api.onScheduleLoaded` модуля |
| `MindWaveCore/server/server.ts`: `parseBooleanQuery` | `HostKitCore/server/http.ts` |
| `MindWaveCore/server/server.ts`: хвост `404 «API route not found»` последней строкой `handleApiRequest` | `HostKitCore/server/start.ts` (`createHostFetch`, после всех модулей) |
| `MindWaveCore/server/server.ts`: `releaseTempFile` реплея внутри `disposeAudioSession` | `dispose` модуля MindWave (`disposeReplayTemp`), стоит в списке каркаса первым |
| исходник ручек для `GnauralCore/ui/settings/{project-settings-failure,new-project-sync-banner}.test.ts` — `MindWaveCore/server/server.ts` | `GnauralCore/server/server-routes.ts` |

## GCY3.7 — разрез ws-диспетчера: аудио и спектрограмма — в модуль GnauralCore

### 7a — заявки ws у каркаса

Коммиты: HostKitCore `ac344ec`.

| Старый путь | Новый путь |
|---|---|
| `HostKitCore/server/start.ts`, `createHostWebSocket`: каждое ws-сообщение (кроме эха) — `message` КАЖДОГО модуля | там же, по заявкам: `HostServerModuleWs.claims(parsed)`; первый заявивший получает сообщение один, незаявленное (и битый JSON) — модули без заявки; замок — `HostKitCore/server/start.test.ts` |

### 7b — мёртвое и протокол ЭЭГ-режимов

Коммиты: GnauralCore `fd22121`, BodyMonitorCore `7210c83`, MindWaveCore `d44e578`.

| Старый путь | Новый путь |
|---|---|
| `MindWaveCore/server/app-ws-handler.ts` (`AppSocketData`, `handleAppMessage`; маршрута `/ws/app` не было) | → удалён (`GCY-D35`) |
| ветки `bodymonitor_request_alpha_relaxation_*`/`_sleep_drowse_*` в `MindWaveCore/server/ui-ws-handler.ts`; их типы и ветки гарда в `BodyMonitorCore/ui/protocol.ts` | → удалены (`GCY-D25`, `GCY-D35`); такое сообщение теперь — `invalid-message`, дельта объявлена в `MindWaveCore/server/browser-message-guards.test.ts` |
| ЭЭГ-команды `audio_alpha_relaxation_*`, `audio_sleep_drowse_*` в `GnauralCore/ui/protocol/audio.ts` (`AudioBrowserMessage`, `isValidAudioBrowserMessage`) | `BodyMonitorCore/ui/protocol.ts` — `BodyMonitorAudioModeBrowserMessage`, `isValidBodyMonitorAudioModeMessage` (внутри `isValidBodyMonitorBrowserMessage`); строки `type` прежние |
| `isAudioBrowserMessage` (сужение по префиксу `audio_`, `GnauralCore/ui/protocol/audio.ts`) | → удалён (`GCY-D35`); вместе с ним — его проверка в корпусе `browser-message-guards.test.ts` |
| вход R3 (`bodymonitor_request_alpha_relaxation_start`) в `MindWaveCore/uitest/src/probe-lc32-foreign-status-no-douse.ts` (T-82) | → снят; пробы вне каталога (`probe-lc12-foreign-status.ts`, `probe-cr41-echo-cost-foreign.ts`) не правились |

### 7c — разрез диспетчера и переворот `releaseTempFile`

Коммиты: GnauralCore `7f96155`, MindWaveCore `7a0d4b1`.

| Старый путь | Новый путь |
|---|---|
| `MindWaveCore/server/ui-ws-handler.ts`: `socketWatchedPath`, `socketSpectrogram`, `getSpectrogramSession`, `handleUiClose`, ветка `spectrogram:*`, аудио-ветки `audio_start/stop/pause/resume/seek/set_volume/subscribe_schedule`, `audio_status` в `handleUiOpen`, строка лога `[ui:ws] <type>` для них | `GnauralCore/server/server-ws.ts` — `createGnauralWsHandler` (тела дословно; карты — локальные переменные фабрики), заявка `isGnauralWsMessage`; смонтирована как `ws` модуля (`server-module.ts`) |
| `void replayAudioControl.releaseTempFile()` в ветках `audio_start`/`audio_stop` диспетчера хоста | модуль сообщает о команде транспорта (`emitTransportCommand` → `api.onTransportCommand`, `GnauralCore/server/server-ws.ts`, `server-module.ts`); реплей хоста подписан — `subscribeReplayToTransportCommands` в `MindWaveCore/server/replay-audio-control.ts`, подписка в `server.ts` |
| `gnaural.bridge` (`GnauralUiWsBridge`: сессия, вотчер, кэши спектрограммы, секция голосов, папка проекта, длительность) | → удалён; хосту хватает `gnaural.api` (`UiWsContext.audioSession` — `Pick<GnauralServerApi, …>`; `createReplayAudioControl({ getSession: () => gnaural.api })`, тип `ReplayAudioSession`) |
| снимки реплея в `handleUiOpen` (`MindWaveCore/server/ui-ws-handler.ts`) | `handleUiOpenReplaySnapshots` там же; зовёт его третий модуль хоста `mindwave-replay-open` (только `ws.open`, без `dispose`) в `server.ts` — после модуля GnauralCore, ради прежнего порядка `open` (решение O2) |
| ЭЭГ-ветки в общем аудио-блоке диспетчера хоста | свой блок `isValidBodyMonitorAudioModeMessage` в `MindWaveCore/server/ui-ws-handler.ts` поверх публичного API модуля (тот же try/catch с `audio_error`) |
| `MindWaveCore/server/audio-start-cancel.test.ts` (T-69), `replay-temp-cleanup.test.ts` (T-86): стенд — `handleUiMessage` с полным контекстом | те же файлы: стенд — каркас `createHostWebSocket` с модулем хоста и ws-частью модуля (`createGnauralWsHandler`) и подпиской реплея |
| — | новые замки: `GnauralCore/server/server-ws.test.ts` (ws-часть модуля), `MindWaveCore/server/ui-ws-dispatch.test.ts` (ответы ws через каркас, порядок `open`, сборка модулей в `server.ts`); заявка модуля на корпусе — в `browser-message-guards.test.ts` |

### 7d — документы

Коммиты: GnauralCore `c9e776f`, корень `3a01719`.

| Старый путь | Новый путь |
|---|---|
| `CLAUDE.md`: временный `bridge`, два модуля MindWave, раздача ws всем модулям | заявки ws каркаса, `ws` и `onTransportCommand` модуля GnauralCore, три модуля MindWave (третий — только `open`), ЭЭГ-команды в протоколе BodyMonitorCore |
| `AGENTS.md` п. 6: замки хоста без разреза ws | плюс `ui-ws-dispatch.test.ts`; ws-часть модуля — в наборе `GnauralCore`, заявки — в `HostKitCore` |
| комментарий SLS-D2 в `GnauralCore/ui/stores/audio.ts`: `audio_status` на открытии шлёт `handleUiOpen` хоста | шлёт `open` ws-части модуля (`GnauralCore/server/server-ws.ts`) |

## GCY4.1 — входы компонента по имени пакета

Хосты и другие модули берут GnauralCore **по имени пакета и только через объявленные входы** — `exports`
его `package.json` (`GCY-D14`, `GCY-D20`); внутри самого компонента пути остаются относительными. Файлы
не переезжали — менялись спецификаторы. Ниже — по классам, а не по каждому файлу; файлы класса — в
скобках. Замер: относительных импортов в GnauralCore из `MindWaveCore` (без `uitest`), `Gnauralcity`,
`BodyMonitorCore` и `HostKitCore` до шага — 43 (`MindWaveCore/server` 29, `MindWaveCore/ui` 5,
`BodyMonitorCore/ui` 5, `Gnauralcity` 4), после — 0; оставшиеся относительные — перечисленные исключения
в конце раздела.

### a — граф наблюдателя dev-watch понимает имена

Коммиты: HostKitCore `77ac711`.

| Старый путь | Новый путь |
|---|---|
| `HostKitCore/server/import-graph.ts`: в граф входят только относительные и абсолютные спецификаторы; голое имя — «пакет, не код хоста» | там же: голое имя сверяется с `paths` ближайшего к импортирующему файлу `tsconfig.json` (правило Bun: `extends` без дописывания `.json`, цели — от `baseUrl` своего конфига), tsconfig читается заново на каждый разбор и входит в граф листом, попавшее в `node_modules` отбрасывается; замок — `HostKitCore/server/import-graph.test.ts` |

### b — входы пакетов GnauralCore

Коммиты: GnauralCore `8f6e43a`.

| Старый путь | Новый путь |
|---|---|
| имена пакетов `@kkmindwave/gnaural-core`, `@kkmindwave/gnaural-ui`, `@kkmindwave/gnaural-server` (`GnauralCore/package.json`, `GnauralCore/ui/package.json`, `GnauralCore/server/package.json`) | `@gnauralcore/core`, `@gnauralcore/ui`, `@gnauralcore/server` (слово владельца) |
| `exports` `GnauralCore/ui/package.json`: `.`, `./module`, `./plugin`, `./protocol`, `./i18n` | плюс `./widgets` → `GnauralCore/ui/widgets.ts`: `useAudioStore`, `useAudioTransport`, загрузчики `loadGnauralScheduleView`/`loadGnauralTransportControls` (потребитель оборачивает в `defineAsyncComponent`) |
| `GnauralCore/server/package.json` без `exports` | `.` → `GnauralCore/server/index.ts`; `./testing` → `GnauralCore/server/testing.ts` (только тесты хостов) |
| тип `MenuNode` — только `GnauralCore/ui/components/app-menu/menu-node.ts` | реэкспорт типом из `GnauralCore/ui/plugin.ts` (часть контракта плагина) |

### c — фабрика хоста: пакеты модулей

Коммиты: HostKitCore `53c85ae`, MindWaveCore `15683fe`, Gnauralcity `08bfbd2`.

| Старый путь | Новый путь |
|---|---|
| — | `HostUiConfig.modulePackages` (`HostKitCore/ui/factory/host-ui.ts`) — каталоги пакетов модулей; `HostKitCore/ui/factory/module-packages.ts` читает `name` + `exports` и одной таблицей даёт якорные алиасы Vite (`quasar-config.ts`) и точные ключи `paths` (`host-tsconfig.ts`), без префиксов и `*`; замок — `HostKitCore/ui/factory/factory.test.ts` |
| `MindWaveCore/ui/quasar.config.ts`, `Gnauralcity/ui/quasar.config.ts` без пакетов модулей | `modulePackages: [GnauralCore/ui]`; `tsconfig.hostkit.json` обоих хостов перегенерирован — ключи `@gnauralcore/ui`, `/module`, `/plugin`, `/widgets`, `/protocol`, `/i18n` |

### d — UI хостов и BodyMonitorCore на именах

Коммиты: MindWaveCore `4c18e1a`, Gnauralcity `2fae5d2`, BodyMonitorCore `72e7c5a`.

| Старый спецификатор | Новый спецификатор |
|---|---|
| `'../../../../GnauralCore/ui/plugin'` (`MindWaveCore/ui/src/boot/module-plugins.ts`, `Gnauralcity/ui/src/boot/host.ts`) | `'@gnauralcore/ui/plugin'` |
| `'../../../../GnauralCore/ui/components/app-menu/menu-node'` (тип `MenuNode`, `Gnauralcity/ui/src/boot/host.ts`) | `type MenuNode` из `'@gnauralcore/ui/plugin'` |
| `'../../../../GnauralCore/ui/module'` (`MindWaveCore/ui/src/modules/index.ts`, `Gnauralcity/ui/src/modules/index.ts`) | `'@gnauralcore/ui/module'` |
| `'../../../GnauralCore/ui/protocol'`, `'../../GnauralCore/ui/protocol'` (`MindWaveCore/ui/stores/replay.ts`, `BodyMonitorCore/ui/plugin.ts`) | `'@gnauralcore/ui/protocol'` |
| `'../../../GnauralCore/ui/stores/audio'`, `'../../../GnauralCore/ui/composables/use-audio-transport'` (`BodyMonitorCore/ui/pages/MonitoringPage.vue`) | `useAudioStore`, `useAudioTransport` из `'@gnauralcore/ui/widgets'` |
| `defineAsyncComponent(() => import('../../../GnauralCore/ui/components/GnauralScheduleView.vue'))` (`MindWaveCore/ui/components/ArchiveReplayView.vue`, `MonitoringPage.vue`), то же с `GnauralTransportControls.vue` (`MonitoringPage.vue`) | `defineAsyncComponent(loadGnauralScheduleView)` / `defineAsyncComponent(loadGnauralTransportControls)`, загрузчики из `'@gnauralcore/ui/widgets'`; ленивость и отдельный чанк прежние |
| `'../../../../GnauralCore/ui/composables/perf-log'` и `app.config.performance = PERF_LOG_ENABLED` в `MindWaveCore/ui/src/boot/module-plugins.ts` | → удалены из хоста; ставит сам `createGnauralPlugin` (`GnauralCore/ui/plugin.ts`, коммит `8f6e43a`) |

### e — серверный вход — явный список; серверы хостов на именах

Коммиты: GnauralCore `e45e528`, MindWaveCore `64a2d4a`, Gnauralcity `48dcbb3`, корень `1d5b785`.

| Старый спецификатор | Новый спецификатор |
|---|---|
| `GnauralCore/server/index.ts`: `export *` десяти файлов (`audio-file-utils`, `diagnostics-dir`, `gnaural-editor-store`, `gnaural-path`, `gnaural-settings`, `gnaural-session`, `server-module`, `spectrogram-bridge`, `spectrogram-audio-source`, `spectrogram-session`) | явный список — что берёт продакшен хостов: `createGnauralServerModule` и типы `GnauralServerApi`, `GnauralServerHost`, `GnauralServerModule`, `GnauralTransportCommand`; `createGnauralSettingsStore`, `GnauralSettings`, `GnauralSettingsStore`; `checkNewProjectDefaults`, `NewProjectDefaults` |
| `"../../GnauralCore/server"` (продакшен `MindWaveCore/server`: `server.ts`, `archive-audio-schedule.ts`, `gnaural-settings-migration.ts`, `replay-audio-control.ts`, `ui-ws-handler.ts`; `Gnauralcity/server/server.ts`) | `"@gnauralcore/server"` |
| `"../../GnauralCore/server/noname-template"` (`checkNewProjectDefaults`, `NewProjectDefaults`: `MindWaveCore/server/log-db.ts`, `gnaural-settings-migration.ts`, тесты `gnaural-settings-migration.test.ts`, `new-project-defaults.test.ts`) | `"@gnauralcore/server"` |
| `"../../GnauralCore/server/protocol"` (`MindWaveCore/server`: `protocol.ts`, `log-db.ts`, `log-replay.ts`, `archive-audio-schedule.ts`, `ui-ws-handler.ts`, тесты) | `"@gnauralcore/ui/protocol"`; `GnauralCore/server/protocol.ts` остался коротким путём самого компонента |
| в тестах `MindWaveCore/server`: `"../../GnauralCore/server/{server-ws,gnaural-fake-engine,gnaural-path,gnaural-exe-locks,gnaural-fallback-duration,project-store}"` и имена индекса, которых нет в явном списке (`createGnauralSession`, `GnauralSession`, `GNAURAL_SETTINGS_FILE_NAME`, `isGnauralSettingsError`) | `"@gnauralcore/server/testing"` (`GnauralCore/server/testing.ts`) |
| — (сервер разрешал только относительные пути) | `paths` в `MindWaveCore/server/tsconfig.json` (`@gnauralcore/server`, `@gnauralcore/server/testing`, `@gnauralcore/ui/protocol`) и новый `Gnauralcity/server/tsconfig.json` (только `@gnauralcore/server`); Bun читает их в рантайме, наблюдатель dev-watch — по правилу подэтапа a |
| — | замок в `validate-qa.js` (корень), для каждого хоста `hosts.json`: граф dev-watch от `<serverDir>/server.ts` доходит до `GnauralCore/server/server-module.ts`; каждое имя пакета модуля в коде `<serverDir>` (и `import type`) — объявленный вход, разрешается ровно в объявленный файл; ключи `paths` модулей — без шаблонов |

### Исключения — относительные пути остаются

`MindWaveCore/uitest` идёт под node (Playwright `chromium.launch()` под Bun 1.3.13 виснет — запасной путь
`UF-D2`), а node `paths` не разрешает; поэтому его импорты и чтения файлов GnauralCore — относительными
путями, ЯВНЫМ списком (строки — на коммите шага; запирает список `GCY4.2`):

| Файл | Что берёт из GnauralCore |
|---|---|
| `MindWaveCore/uitest/src/probe-free-hand.ts:103`, `probe-graph-dragbars.ts:32`, `probe-seek-any-graph.ts:39` | импорт `parseTime` из `GnauralCore/ui/composables/time-format.ts` |
| `MindWaveCore/uitest/src/probe-free-hand.ts:254` | `new URL` на каталог `GnauralCore/ui/i18n/` |
| `MindWaveCore/uitest/src/probe-schedule-refs-render.ts:17`, `:20` | импорт `absolutizeScheduleRefs` из `GnauralCore/server/gnaural-schedule-refs.ts`; путь к `Gnaural.exe` (`GnauralCore/cli/build/x64`) |
| `MindWaveCore/uitest/src/editor-commands-registry.ts:32` | читает `GnauralCore/ui/composables/editor-commands.ts` |
| `MindWaveCore/uitest/src/sandbox.ts:28` | каталог `GnauralCore/examples` |
| `validate-qa.js` (корень) | динамический импорт `GnauralCore/server/gnaural-audio-locks.ts`; путь к `GnauralCore/server/server-module.ts` — цель замка подэтапа e |

Вне шага: MindWave берёт `BodyMonitorCore` и `HostKitCore/server` по-прежнему относительными путями —
их входы не объявлялись.

### f — документы

Коммиты: корень `08f716a`, GnauralCore `4bb93a2`.

| Старый путь | Новый путь |
|---|---|
| `CLAUDE.md`: «MindWave imports only the entry point — no deep paths in `server.ts`»; фабрика без пакетов модулей; граф dev-watch только по относительным путям | входы `@gnauralcore/ui` и `@gnauralcore/server` (`testing` — только тесты), правило «только объявленные входы по имени», исключение `uitest`; `hostUi.modulePackages` и перегенерация `tsconfig.hostkit.json` хостов при новом входе; граф следует именам через `paths`; `Gnauralcity/server/tsconfig.json` |
| `AGENTS.md`, раздел про подсказки: алиас `@tooltip` «set in `MindWaveCore/ui`: `quasar.config.ts`, `tsconfig.json`» (неверно с `GCY1.6`) | порождается фабрикой из `SHELL_ALIASES` (`HostKitCore/ui/factory/host-ui.ts`) — алиасы Vite хостов и их `tsconfig.hostkit.json` |
| `GnauralCore/README.md`: только UI-вход, без имён пакетов | раздел «Public entry points»: `@gnauralcore/ui`, `@gnauralcore/server` (`.`, `./testing`), правило входов |

## GCY4.2–GCY6.1 — имена, ключи, хосты uitest (файлы не переезжали)

Шаги без переноса файлов; здесь — то, что сменило имя или место в ДАННЫХ и в окружении, чтобы прозу
старых планов и находок можно было прочесть.

| Было | Стало | Шаг, коммиты |
|---|---|---|
| переменные окружения `MW_RUNTIME_DIR`, `MW_WRITE_FENCE`, `MW_DEV`, `MW_IDLE_TIMEOUT_SEC`; uitest — `MW_UITEST_PORT`, `MW_SANDBOX_DIR`; `init-host.bat` — `MW_DRY_RUN` | `HK_RUNTIME_DIR`, `HK_WRITE_FENCE`, `HK_DEV`, `HK_IDLE_TIMEOUT_SEC`; `HK_UITEST_PORT`, `HK_SANDBOX_DIR`; `HK_DRY_RUN` (`readHostEnv`, `HostKitCore/server/host-env.ts`). Старые имена с `GCY4.4` читались запасными, с `GCY6.1` не читаются — заданное старое имя печатает строку `[host-env] … больше не читается`; `MW_UI_ONLY` остаётся (BodyMonitor) | GCY4.4: HostKitCore `7446f7f`, MindWaveCore `69454f5`; GCY6.1: HostKitCore `d58871e`, MindWaveCore `0e01e37`, Gnauralcity `60ca031` |
| литералы ключей вида `mindwave-…` в коде GnauralCore/ui | `GnauralCore/ui/view-keys.ts` (`viewKey`, имя строит функция хоста `hostKey`); у MindWave ключи побайтно прежние, у Gnauralcity — `gnauralcity-…` | GCY4.3: GnauralCore `7ed3046` |
| хост песочницы uitest — всегда MindWave (`serverDir = MindWaveCore/server`, след `MindWaveCore/server/var/ui-diag.log`) | хост процесса — `HK_UITEST_HOST` из `hosts.json` (`uitest/src/hosts.ts`); у записи `tests.json` — поле `host`; след — `<serverDir хоста>/var/ui-diag.log` | GCY5.1: MindWaveCore `ef6b489`, корень `99afe6e` |
| один корпус `uitest/corpus/forest` для всех корпусных сценариев | корпус на хост (`HOST_CORPORA`): MindWave — `uitest/corpus/forest` (fuzz, model-fuzz, soak), Gnauralcity — `uitest/corpus/gnauralcity-forest` (аудио-сценарии; посев `corpus-seed.ts --from-host=mindwave` 2026-10-16) | GCY5.2: MindWaveCore `974c3f9`, `df0fde7` |
| аудио-сценарии uitest — против MindWave | 69 записей `host: "gnauralcity"`; на MindWave — дым, ЭЭГ, архив/replay, оболочка; T-75 разрезан (ЭЭГ-маршрут — T-140), T-139 — двойник T-07 | GCY5.2: docs(qa) `8eaf9d2` |
| воркер спектра бандлился только в `MindWaveCore/server/vendor/spectrumcore/<platform>` | `bundle-worker.ps1` — в `<serverDir>/vendor/spectrumcore/<platform>` каждого хоста `hosts.json` | GCY5.3: SpectrumCore `459806f`, Gnauralcity `42a5d66` |
| `CLAUDE.md` — абзацы «Since GCYx.y …» | текущее состояние (раскладка, verify); история — этот файл и план | GCY6.1: корень `fceff84` |
