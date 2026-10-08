# Инвентаризация UI для разреза (GCY0.3)

Шапка. HEAD на момент замера (2026-10-08): MindWaveCore `5403922`, GnauralCore `7ff986f`,
BodyMonitorCore `68f6519`. Только чтение и замеры: правок в репозиториях, прогонов тестов и сборок
не было. Скрипты разбора импортов лежали в scratchpad сессии (резолв относительных импортов в
абсолютные пути, отделение комментариев от кода, отделение тестов).

Пути ниже даны от корня репозитория; `MW` = `MindWaveCore`, `GN` = `GnauralCore`, `BM` = `BodyMonitorCore`.

## Неверные или уточнённые утверждения координатора (выписано первым, остальное — ниже)

1. «21 нетестовый файл MindWave ссылается примерно на 25 внутренних файлов GnauralCore» — НЕВЕРНО по
   числам. Измерено разрешением относительных путей (только `import`/`export … from`/`import()`, не
   комментарии, не `*.test.ts`): **18 файлов хоста, 27 строк импорта, 21 различный целевой файл**.
   Разбивка: UI — 8 файлов / 8 целей; `MW/server` — 6 файлов / 12 целей; `MW/uitest/src` — 4 файла
   (пробы), из целей новая одна (`time-format`). Список — раздел C2.
2. «AudioPage использует `useRouter`» — формально да, но НЕИСПОЛЬЗУЕМО: `GN/ui/pages/AudioPage.vue:336`
   (`import { useRouter }`) и `:459` (`const router = useRouter()`); других обращений к `router` в
   файле нет (grep по слову `router` даёт ровно эти две строки). Значит страница НЕ зависит от
   роутера по существу, только от того, что `vue-router` установлен и `Router` provided. Во всём
   `GN/ui` других `useRouter/useRoute/$router/router-link/<router-view` нет.
3. «BM — 8 файлов с `@panel`/`@tooltip`» — число верное (8), но состав другой: `@panel` у BM НЕТ
   ВООБЩЕ, все 8 — только `@tooltip` (список — раздел E).
4. Верно, без поправок: `MW/ui/src/pages/AudioPage.vue` — реэкспорт (5 строк, `src/pages/AudioPage.vue:1-5`);
   `@panel` 35 раз и `@tooltip` 20 раз в нетестовом коде GN (раздел C1); `q-page`
   (`AudioPage.vue:2`, `:319`); `window.__appcoreExit` (`AudioPage.vue:994`) — плюс второй хук, о
   котором координатор не упоминал: `window.__appcoreRequestExit` (`AudioPage.vue:1704`, `:1727`).
5. Дополнение, которого нет в гипотезах: хост ссылается на GN не только из UI, но и из `MW/server`
   (6 файлов) и `MW/uitest/src` (4 файла) — это тоже «хост импортирует компонент в обход
   объявленных точек входа» (GCY-D14). И BM сам глубоко импортирует GN (раздел E).

## A. Два дерева MindWaveCore/ui

Вывод: **живое — `src/`, оно же корень исходников Quasar** (в `MW/ui/quasar.config.ts` нет
`sourceFiles`/`srcDir`; boot-файлы `['i18n', 'module-plugins']` — `quasar.config.ts:22` — лежат в
`src/boot/`; `index.html` и `env.d.ts` в корне). Корневые папки `components/ composables/ layouts/
pages/ router/ services/ stores/` — НЕ второй UI, а **реализации**, до которых `src/` дотягивается
пятистрочными реэкспортами. Реэкспорт-прослойка есть потому, что Quasar-алиасы `pages/ layouts/
components/ stores/ boot/` (`tsconfig.json:12-16`) смотрят в `src/`, а реальный код лежит рядом.
Оба дерева входят в `tsconfig.json` `include` (`:40-49`); тесты — только в `src/components/panel|tooltip`
(4 файла: `layout-model`, `use-panel-bridge`, `use-panel-layout`, `tooltip-place`).

Реэкспорты в `src/` → куда указывают:

| Файл в `src/` | Строк | Указывает на |
|---|---|---|
| `src/pages/AudioPage.vue:2` | 5 | `GN/ui/pages/AudioPage.vue` |
| `src/pages/MonitoringPage.vue:2` | 5 | `BM/ui/pages/MonitoringPage.vue` |
| `src/pages/LogPage.vue`, `LogArchivePage.vue`, `SettingsPage.vue` | 5 | `MW/ui/pages/*` (корневые) |
| `src/layouts/MainLayout.vue` | 5 | `MW/ui/layouts/MainLayout.vue` |
| `src/components/RawOutput.vue` | 5 | `MW/ui/components/RawOutput.vue` |
| `src/components/GnauralScheduleView.vue:2`, `SpectrogramView.vue:2` | 5 | `GN/ui/components/*` |
| `src/components/DeviceDataChart|DeviceList|DeviceScanBlock|EegBandBarChart|EegRadarChart|SessionControls.vue:2` | 5 | `BM/ui/components/*` |
| `src/composables/use-ws.ts` | 1 | `MW/ui/composables/use-ws.ts` (8 строк, обёртка над `wsService`) |
| `src/services/ws.ts`, `admin-api.ts`, `logs-api.ts`, `register-ws-handlers.ts` | 1 | `MW/ui/services/*` |
| `src/services/audio-api.ts:1` | 1 | `GN/ui/audio-api` |
| `src/services/command-line.ts:1` | 1 | `BM/ui/services/command-line` |
| `src/stores/log-archive.ts`, `replay.ts` | 1-3 | `MW/ui/stores/*` |
| `src/stores/audio.ts:1` | 1 | `GN/ui/stores/audio` (только `useAudioStore`) |
| `src/stores/device.ts`, `preferences.ts`, `session.ts` | 1 | `BM/ui/stores/*` |
| `src/utils/log-chart.ts` | 1 | `SharedPasCore/ts/log-chart` |

Собственный (не реэкспортный) код `src/`: `App.vue`, `boot/i18n.ts`, `boot/module-plugins.ts`,
`css/app.scss` (2 строки), `i18n/index.ts` + `locales/{en,ru}.json`, `modules/index.ts`,
`router/index.ts` + `routes.ts`, `stores/index.ts` (фабрика Pinia), `components/panel/*`,
`components/tooltip/*`.

Реальный код в корневых папках: `layouts/MainLayout.vue` (595), `pages/{PanelHostPage 272,
SettingsPage 117, LogPage 26, LogArchivePage 1177}.vue`, `components/{ArchiveReplayView 1684,
RawOutput 82}.vue`, `services/{ws 512, register-ws-handlers 153, logs-api 129, admin-api 77}.ts`,
`stores/{replay 918, log-archive 180}.ts`, `router/page-loaders.ts` (10), `composables/use-ws.ts` (8).

Кто на что указывает по маршрутам: `src/router/routes.ts:3-9` берёт ленивые загрузчики из корневого
`router/page-loaders.ts` (`loadMainLayout`, `loadSettingsPage`, `loadLogPage`, `loadLogArchivePage`,
`loadPanelHostPage`); маршруты модулей берутся из `src/modules/index.ts` (`moduleRoutes`), а сами
модульные страницы грузятся напрямую из репозиториев модулей (`GN/ui/module.ts:11`
`import('./pages/AudioPage.vue')`), **минуя** реэкспорт `src/pages/AudioPage.vue`.

Мёртвые реэкспорты (поиск по `MW/ui` и `MW/uitest/src`: ни один файл их не импортирует ни по
относительному пути, ни по алиасам `pages/ layouts/ components/ stores/ src/`): `src/pages/{AudioPage,
MonitoringPage,LogPage,LogArchivePage,SettingsPage}.vue`, `src/layouts/MainLayout.vue`, все 9
`src/components/*.vue`-реэкспортов (`DeviceDataChart, DeviceList, DeviceScanBlock, EegBandBarChart,
EegRadarChart, GnauralScheduleView, RawOutput, SessionControls, SpectrogramView`), `src/composables/use-ws.ts`,
`src/services/{admin-api,audio-api,command-line}.ts`, `src/stores/preferences.ts`. Живые реэкспорты
(их тянут по алиасу): `src/services/{ws,logs-api,register-ws-handlers}.ts` (`'src/services/…'`) и
`src/stores/{audio,session,device,replay,log-archive}.ts` (`'stores/…'`, см. `register-ws-handlers.ts:2-5`,
`MainLayout.vue:138`, `RawOutput.vue:27-28`, `LogArchivePage.vue:356-358`, `module-plugins.ts:7`).
Корневые страницы грузятся напрямую из `router/page-loaders.ts`, а не через `src/pages`.
Ограничение метода: статический grep по текстам импортов, динамические строки не искал.
Циклическая направленность: корневые файлы импортируют `../src/modules`
(`layouts/MainLayout.vue:137`, `pages/SettingsPage.vue:48`, `pages/PanelHostPage.vue:49`), а
`src/router/routes.ts:3-9` — корневой `router/page-loaders`.

## B. Классификация файлов оболочки

Условные обозначения: **SHELL** — общая оболочка (кандидат в HostKitCore); **MW** — только MindWave;
**AUDIO** — относится к аудио-модулю; **MIX** — смесь, требует разреза.

### B1. Панели и тултип (кандидаты №1, зависимостей от MW почти нет)

`src/components/panel/*` — SHELL, но с «зашитыми» MW-идентичностями (всё ниже придётся
параметризовать или признать частью оболочки навсегда):

- localStorage-префикс `mindwave-panel-…`: `use-panel-layout.ts:27` (`LAYOUT_STORAGE_KEY =
  'mindwave-panel-layout'`; для дочернего окна `…@<hostPanelId>`, `:38`), `use-panel-layout.ts:126`
  (`mindwave-panel-${panelId}-` для миграции), `use-panel-window.ts:59` (`mindwave-panel-<id>-` /
  `mindwave-panel-<id>@<host>-`), `use-panel-window.ts:242` (`detachedRectKey` — `…-detached-rect`).
  Переопределения старых ключей для файлового диалога: `mindwave-fs-browser-*` (`use-panel-window.ts:24-25`,
  и их задаёт GN — раздел D5).
- Канал связи окон: `BroadcastChannel('mw-panel:<id>')` — `use-panel-bridge.ts:74` (определение),
  `:191` и `:300` (использование); имя окна `mw-panel-<id>` — `PanelWindow.vue:256`.
- Маршрут дочернего окна: `window.open('#/panel/<id>', …)` — `PanelWindow.vue:254-258` — **жёстко
  предполагает hash-роутер** (`quasar.config.ts:30` `vueRouterMode: 'hash'`) и существование маршрута
  `/panel/:panelId` вне основного layout (`src/router/routes.ts:17-19`).
- i18n-ключи `panel.*` лежат в ЛОКАЛЯХ ХОСТА (`MW/ui/src/i18n/locales/{ru,en}.json:122-130`, раздел
  `panel` из 8 ключей): `PanelWindow.vue:36,48,52,57,355`, `PanelMinimap.vue:49,120`
  (`panel.dockMenu/detach/resetLayout/close/detachBlocked/dockFloat/tracksArea`); `panel.unknown` — в
  `PanelHostPage.vue:12`.
- «Центральная область» названа `TRACKS_PANEL_ID = 'tracks'` (`layout-model.ts:30`, `defaultLayout`
  `:60`, инвариант «ровно одна» `:361-364`; `PanelDock.vue:5,45,71`; `PanelMinimap.vue:57,120`).
  Имя звучит как аудио, но по смыслу это «основная область страницы» — в Gnauralcity подойдёт как есть.
- `AppTooltip` — единственная внутренняя зависимость от соседа: `PanelWindow.vue:102`
  (`@tooltip/AppTooltip.vue`). Остальные импорты — `vue`, `vue-i18n`, `quasar`. Нет `@protocol`, нет
  сторов, нет ws, нет роутера. Упоминания gnaural в `use-panel-bridge.ts:15,69` — комментарии.
- Контракт модуля: `panel-registry.ts` (`PanelContribution`: `id, titleKey, icon, component, events?,
  bridgeRequests?, detachHost?`) — импортируется типом в `src/modules/index.ts:3`.

`src/components/tooltip/*` — SHELL, чистый (`AppTooltip.vue:53-55` — только `vue` и `./tooltip-place`;
в шапке `:12` — правило «единственный способ добавить тултип»).

### B2. Остальное

| Файл | Класс | Основание / зависимости от MW |
|---|---|---|
| `pages/PanelHostPage.vue` | SHELL | Знает: `modulePanels` из `../src/modules` (`:49,56`), `useRoute` (`:52`, `route.params.panelId` `:54`), ключи `panel.unknown` (`:16`) и `app.title` (`:258`). Ничего про BM/audio. Остаётся привязанной к «реестру модулей» хоста. |
| `src/modules/index.ts` | SHELL-контракт + MW-конфигурация | Типы `CoreModuleDescriptor` и пр. (`:8-38`) — общие; **список модулей зашит** (`:4-5` импорт `bodyMonitorModule`, `gnauralModule`; `:33-36` `registeredModules = [bodyMonitorModule, gnauralModule]`; `:38-40` производные `moduleRoutes`, `settingsTabs`, `modulePanels`) — это и есть место «хост = конфигурация» (GCY-D17). |
| `src/boot/module-plugins.ts` | MW-конфигурация | Зашиты оба плагина и адаптер replay: `:2-4` импорты `BM/ui/plugin`, `GN/ui/plugin`, `GN/ui/composables/perf-log`; `:11-15` `useReplayStore`, `app.use(createBodyMonitorPlugin({ws, replay}))`, `app.use(createGnauralPlugin({ws}))`; `:24` `app.config.performance = PERF_LOG_ENABLED` (глубокий импорт, раздел C2). |
| `src/boot/i18n.ts` | SHELL (с MW-ключом) | `:6` `localStorage.getItem('mindwave-locale') ?? 'ru'`; fallback `'en'`. |
| `src/i18n/index.ts` | SHELL | Склейка локалей хоста и модулей (`:37-42`); `hostMessages = { en, ru }`. |
| `src/i18n/locales/{en,ru}.json` | MIX | 133 строки; разделы `app`(1) `nav`(3) `common`(34) `archive`(69) `language`(3) `panel`(8). Общие: `app`, `common`, `language`, `panel`; MW: `archive`, `nav.log/archive/settings`. |
| `src/App.vue` | SHELL | `<router-view/>` + `wsService.init()` (`:9-11`). |
| `src/router/index.ts` | SHELL | Hash-история (`:5-12`). |
| `src/router/routes.ts` | MIX | Каркас общий; MW-пути: `:27` `{ path: '', redirect: '/settings' }`, `:29-31` `settings`, `log`, `archive`. Для Gnauralcity нужен редирект на аудио и отсутствие layout с вкладками. |
| `layouts/MainLayout.vue` | MIX (разрезать) | SHELL-часть: индикатор связи с Bun (`:4-6,538-563`), уведомление о потере связи (`:482-495,497-519`), диалог «Bun-действия» через `adminApi` (`:48-120`, `:136`), выбор языка + `localStorage 'mindwave-locale'` (`:196`), `<router-view/>` без keep-alive (`:42-44`). MW/BM-часть: вкладки — `navigationTabs` из `moduleRoutes` + захардкоженные `/settings`, `/log`, `/archive` (`:146-151`); `useSessionStore` из BM (`:138,144`), `session.exeState` (индикатор EXE, `:538-563`), `session.connectStopRequestToken` → ws `{type:'bodymonitor_stdio_stop'}` (`:199-205`). |
| `pages/SettingsPage.vue` | MW (общий механизм) | Рендерит `settingsTabs` модулей (`:14,26,48`). Модуль GN отдаёт `settingsTabs: []` (`GN/ui/module.ts:16`) — для Gnauralcity страница не нужна. |
| `pages/LogPage.vue`, `LogArchivePage.vue`, `components/ArchiveReplayView.vue`, `components/RawOutput.vue`, `stores/replay.ts`, `stores/log-archive.ts`, `services/logs-api.ts` | MW-only | Логи/архив/replay BM: типы `BodyMonitor*`, `Replay*` из `@protocol`, сторы `session`/`device`/`replay`; `ArchiveReplayView` глубоко тянет BM и GN (раздел C2). |
| `services/admin-api.ts` | SHELL (AppCore) | `/api/admin/bun-actions[/build-ui|/restart-exe|/restart-bun]` (`:55-75`) — не про BM, про управление хостом. |
| `services/ws.ts` | **не общий — аудио-осведомлённый** | Список «отвечаемых» команд `audio_stop/pause/resume/seek` (`:64-69`), часы живости канала под них (`:477`, `watchChannelLiveness`), маршрутизация сообщений `spectrogram:*` (`:380`), `sendSpectrogram/onSpectrogram` (`:481-491`); URL `/ws/ui` (`:176-177`); типы `BrowserMessage/ServerEvent/Spectrogram*` из `@protocol` (`:2-7`). Транспорт общий, но в него вшиты знания об аудио-протоколе. |
| `services/register-ws-handlers.ts` | **не общий — композиция модулей** | Диспетчер: `audio_*` → `stores/audio` (GN, `:12-17,26-48`), `replay_*` → `replay` (MW, `:50-66`), `bodymonitor_*` → `session/device/eegDiagnostics` (BM, `:5-6,86-133`). Для Gnauralcity — только первая из четырёх веток. |
| `composables/use-ws.ts` | SHELL | Обёртка `wsService.connectionState/send`. |
| `src/stores/index.ts` | SHELL | Фабрика Pinia. |

### B3. Зависят ли «общие» от MW-специфики (итог)

- `panel/*`, `tooltip/*`: **нет** зависимостей от BM/replay/ws-типов; есть только именования (`mindwave-…`,
  `mw-panel…`), ключи `panel.*` в локалях хоста и допущение hash-роута `#/panel/<id>`.
- `PanelHostPage`: зависит от реестра модулей хоста (`../src/modules`) и двух ключей i18n хоста.
- `ws.ts`, `register-ws-handlers.ts`, `MainLayout.vue`, `routes.ts`, `modules/index.ts`, `boot/module-plugins.ts`:
  **содержат MW/BM/аудио-специфику** (см. таблицу) — просто «перенести как есть» в HostKitCore нельзя.

## C. Глубокие импорты хоста в компонент

### C1. GnauralCore → хост (то, что компонент берёт у хоста)

Объявленные `exports` `GN/ui/package.json`: `.` (`index.ts`: `createGnauralPlugin`, `gnauralModule`),
`./module`, `./plugin`, `./i18n`. Контракт **с хоста в компонент** — алиасы, не пути.

**Импортов из `MindWaveCore/ui/**` или `MindWaveCore/server/**` по пути (в коде, не в комментариях и
не в тестах) в `GN/ui` и `GN/server` — НЕТ ни одного.** Единственные «выходы из репозитория» в коде:
`GN/ui/fs-browser-api.ts:14` и `GN/server/protocol.ts:1` — относительный путь в `SharedPasCore/ts/protocol`
(не к хосту; причина — алиас `@protocol` не резолвится под `bun test`: `fs-browser-api.ts:10-13`).

Всё, что GN берёт у хоста, идёт через **три алиаса** (нетестовый код, разбор по строкам импортов):

| Алиас | Строк импорта | Что берётся | Файлы:строки |
|---|---|---|---|
| `@panel/PanelWindow.vue` | 14 | хром окна панели | `components/FileOpenDialog.vue:33`, `LaneSpectrumSettingsDialog.vue:29`, `LintProblemsDialog.vue:25`, `PointInspectorDialog.vue:25`, `ProjectNameDialog.vue:119`, `ProjectNewDialog.vue:90`, `ScheduleSettingsDialog.vue:127`, `SpectrumSettingsDialog.vue:30`, `TrackEditorDialog.vue:41`, `TrackHistoryDialog.vue:32`, `TrackListDialog.vue:25`, `UndoJournalDialog.vue:18`, `VoiceCreateDialog.vue:223`, `pages/AudioPage.vue:364` |
| `@panel/use-panel-window` | 14 | `usePanelWindowState`, тип `PanelWindowState` | `pages/AudioPage.vue:366`; `stores/{file-open,lane-spectrum,lint-problems,point-inspector,project-name,project-new,schedule-props,spectrum-settings,track-editor,track-history,track-list,undo-journal,voice-create}-panel.ts` (по одной строке) |
| `@panel/use-panel-layout` | 4 | `usePanelLayout` | `components/FileOpenDialog.vue:34`, `FsEntryList.vue:240`, `composables/use-project-panel-layout.ts:8`, `pages/AudioPage.vue:365` |
| `@panel/layout-model` | 2 | `TRACKS_PANEL_ID`, `LAYOUT_VERSION`, `deserializeLayout` | `pages/AudioPage.vue:367`, `composables/use-project-panel-layout.ts:9` |
| `@panel/PanelDock.vue` | 1 | док | `pages/AudioPage.vue:363` |
| `@tooltip/AppTooltip.vue` | 20 | тултип | 20 файлов `components/*.vue` (список: `FileOpenPanel, FsEntryList, GTrackView, GnauralScheduleView, GnauralTransportControls, GraphDragBar, LaneViewDropdown, PointInspectorView, PointTableView, ProjectNameDialog, SpectrogramPresetsDialog, SpectrogramView, TrackEditorView, TrackListView, TrackStatusBar, TracksPanel, UndoJournalPanel, ViewModeDropdown, VoiceCreateDialog, WaveformView`) |
| `@protocol` | 38 строк кода (типы) | типы протокола | значение-импорт (не `import type`) — ни одного в нетестовом коде, кроме обхода по пути (`fs-browser-api.ts:14`); `@protocol` под `bun test` не резолвится (`fs-browser-api.ts:10-13`) |

Итого `@panel` = 14+14+4+2+1 = **35**, `@tooltip` = **20** — совпадает с гипотезой. Публичный API панелей,
которым пользуется компонент (будущий контракт GCY-D14): `PanelWindow` (компонент), `PanelDock`
(компонент), `usePanelLayout`, `usePanelWindowState` + `PanelWindowState`, `TRACKS_PANEL_ID`,
`LAYOUT_VERSION`, `deserializeLayout`, `AppTooltip`. Модульный контракт — `PanelContribution`
(`panel-registry.ts`), но GN его НЕ импортирует: `GN/ui/module.ts` объявляет `panels` структурно
(`as const`, `module.ts:94`), так что рассинхрон типов виден только в `vue-tsc` хоста.

Тесты GN, читающие файлы хоста как текст (не импорты, но привязка к раскладке хоста — сломаются при
переезде оболочки): `GN/ui/i18n/key-references.test.ts:42` (`MindWaveCore/ui/src/i18n/locales`),
`i18n/uitest-labels.test.ts:70,74` (`MindWaveCore/ui/src`, `MindWaveCore/uitest/src`),
`composables/qf12-unknown-outcome-callers.test.ts:164`, `qf13-open-retry-voice-state.test.ts:485`,
`request-failure-notice.test.ts:377`, `settings/new-project-sync-banner.test.ts:30-31`,
`settings/project-settings-failure.test.ts:67,68,205` (читают `MindWaveCore/server/*.ts`).

Упоминания `MindWaveCore/…` в КОММЕНТАРИЯХ GN (не зависимости): `audio-api.ts:170`,
`composables/{gtrack-voice-color:14, journal-diag:7,14, noname-template:5,22,32, perf-log:8,14,16,
project-name-rules:70,87,355,508, project-new-rules:175, resynth-diag:14,47, startup-default-project:9-10,
undo-journal-kind-label:92, use-voice-state:39, voice-state-model:39}.ts`, `project-api.ts:59,295`,
`settings/project-settings-failure.ts:8,83`, `server/{gnaural-audible-scope:46,154, gnaural-audio-locks:1,
gnaural-fake-engine:10,12,84, gnaural-fallback-duration:4,216, gnaural-schedule-refs:89,
probe-stdin-poll-band:7, spectrogram-audio-source:88,105, stale-render-temps:21}.ts`.

### C2. Хост → GnauralCore (обратное направление, тоже «в обход exports»)

Нетестовый код, строки `import`/`export … from`/`import()`. Объявленные точки входа GN: `ui/index.ts`,
`ui/module.ts`, `ui/plugin.ts`, `ui/i18n/index.ts`. **Объявленные используются только в двух местах:**
`MW/ui/src/boot/module-plugins.ts:3` (`ui/plugin`) и `MW/ui/src/modules/index.ts:5` (`ui/module`).
Всё остальное — глубокие:

| Откуда (MW) | Строка | Что импортируется (GN) | Зачем |
|---|---|---|---|
| `ui/src/boot/module-plugins.ts` | 4 | `ui/composables/perf-log` → `PERF_LOG_ENABLED` | единый выключатель Vue-профилирования (`:24`) |
| `ui/src/pages/AudioPage.vue` | 2 | `ui/pages/AudioPage.vue` | реэкспорт (роутинг его не использует, см. A) |
| `ui/src/components/GnauralScheduleView.vue` | 2 | `ui/components/GnauralScheduleView.vue` | реэкспорт |
| `ui/src/components/SpectrogramView.vue` | 2 | `ui/components/SpectrogramView.vue` | реэкспорт |
| `ui/src/services/audio-api.ts` | 1 | `ui/audio-api` | реэкспорт |
| `ui/src/stores/audio.ts` | 1 | `ui/stores/audio` → `useAudioStore` | реэкспорт; используется `register-ws-handlers.ts:2` через алиас `stores/audio` |
| `ui/components/ArchiveReplayView.vue` | 460 | `ui/components/GnauralScheduleView.vue` (`defineAsyncComponent`) | показ расписания в реплее |
| `server/audio-cache-key.ts` | 15 | `server/gnaural-audible-scope` → `gnauralAudibleFingerprint` | ключ кэша |
| `server/noname-template.ts` | 32, 33 | `ui/composables/noname-template`, `ui/composables/voice-types` | **серверный код хоста импортирует UI-композаблы GN** |
| `server/replay-audio-control.ts` | 26 | `server` (индекс), тип `GnauralSession` | реплей |
| `server/server.ts` | 19 | `server` (индекс) | основной серверный импорт |
| `server/server.ts` | 41 | `server/schedule-watcher` | |
| `server/server.ts` | 42 | `server/gnaural-solo-render` → `applyVoiceMuteMap` | |
| `server/server.ts` | 47 | `server/gnaural-fallback-duration` | |
| `server/server.ts` | 48 | `server/gnaural-schedule-refs` → `writeScheduleWorkCopy` | |
| `server/server.ts` | 49 | `server/stale-render-temps` | |
| `server/server.ts` | 50 | `server/spectrogram-bridge` → `checkSpectrogramWorkerHealth` | |
| `server/ui-ws-handler.ts` | 17, 18 | `server` (индекс); `server/protocol` → `isSpectrogramClientMessage` | |
| `server/write-fence.ts` | 26 | `server/audio-file-utils` → `isPathInsideBase` | |
| `uitest/src/probe-free-hand.ts` | 103 | `ui/composables/time-format.ts` | пробы |
| `uitest/src/probe-graph-dragbars.ts` | 32 | `ui/composables/time-format.ts` | |
| `uitest/src/probe-seek-any-graph.ts` | 39 | `ui/composables/time-format.ts` | |
| `uitest/src/probe-schedule-refs-render.ts` | 17 | `server/gnaural-schedule-refs.ts` | |

Итого: 18 файлов, 27 строк, 21 различная цель (см. «Неверные утверждения», п.1). Тестовые импорты
хоста в GN (в публичный API не входят, но ломаются при переносе): `MW/server/*.test.ts` — `audio-start-cancel`,
`full-export-end-rule`, `new-project-defaults`, `noname-template`, `project-store` (`ui/project-api`,
`ui/composables/{gtrack-xml,project-name-rules,write-retry}`), `replay-temp-cleanup`
(`server/gnaural-fake-engine`), `version-log-conformance` (`ui/composables/{gtrack-model,undo-log-adoption,
undo-branch-merge}`) — 16 строк.

Отдельная нестандартность: `MW/server/protocol-alias.d.ts` (шапка `:1-14`) — серверная сторона
сопоставляет `@protocol` только как типы, потому что UI-модули GN, которые импортирует сервер хоста
(`noname-template` → `gtrack-model`, `project-api` и др.), тянут `@protocol`; значение-импорт под bun
падает на загрузке.

HTTP-контракт GN ↔ сервер хоста (не импорты, но неявный публичный API): UI GN ходит на `/api/projects/*`
(`open, create-default, reset-default, rename, copy, relink, import, reveal, export, info, section, shadow,
undo-log/*`), `/api/project-settings`, `/api/new-project-defaults`, `/api/fs/info`, `/api/ui-diag`,
`/api/audio/{file,schedule,schedule/voice-state,editor,editor/save,editor/validate,voice-mute,cache}`
(`GN/ui/project-api.ts`, `audio-api.ts`, `fs-browser-api.ts`); обрабатывает их `MW/server/server.ts`
(напр. `:2916` `/api/fs/info`, `:2929` `/api/audio/file|schedule`). Эндпоинты `/api/projects*`,
`/api/project-settings`, `/api/new-project-defaults` реализует хост (`project-store.ts`), не GN/server.

## D. Зависимости GnauralCore/ui от хоста

1. **Алиасы** — `@panel` (35 импортов), `@tooltip` (20), `@protocol` (типы) — раздел C1. Под `bun test` они
   не резолвятся: `composables/project-name-rules.ts:12`, `project-new-rules.ts:12`,
   `editor-commands.ts:61`, `track-editor-target-memo.ts:13` и сторы `project-name.ts:16`, `project-new.ts:13`
   сознательно держат Vue-free ядро, чтобы тест грузился. Прочие алиасы хоста (`src/…`, `stores/…`,
   `boot/…`, `pages/…`, `layouts/…`, `components/…`) в GN не используются (скан всех спецификаторов).
2. **Inject-ключи и provide.** `GNAURAL_WS_KEY` (`plugin.ts:33`), `app.provide` (`plugin.ts:38`),
   читается `composables/use-ws.ts:5` (`useWsService`) → 4 потребителя: `sound-prep.ts:12`,
   `use-audio-transport.ts:4`, `use-spectrogram.ts:15`, `pages/AudioPage.vue:343`. Контракт хоста —
   интерфейс `GnauralWsService` (`plugin.ts:8-31`): `connectionState`, `send`, `watchChannelLiveness`,
   `sendSpectrogram`, `onSpectrogram`. Внутри GN есть ещё `provide('spectrogramShared', …)`
   (`components/TracksPanel.vue:1989`) — внутреннее.
3. **`app.config.globalProperties`**: `plugin.ts:42` читает `$t` (ставится vue-i18n в boot хоста ДО плагина GN);
   используется тремя установщиками — `installRequestFailureNotice`, `installProjectOpenFailureNotice`,
   `installWriteRetryNotice` (`plugin.ts:46,49,52`). Плагин требует: `vue-i18n` поставлен раньше
   (порядок boot: `quasar.config.ts:22` — `i18n` перед `module-plugins`).
4. **Роутер.** Только `useRouter()` в `AudioPage.vue:336,459` — результат не используется (см. п.2
   «Неверных утверждений»). Имена маршрутов: `GN/ui/module.ts:8` `'gnaural.audio'`, путь `audio`,
   `navLabelKey: 'nav.audio'` (`:10`). Хост-маршруты `/settings`, `/log` в коде GN не упоминаются.
   Зато другой модуль (BM) жёстко ходит на `/monitoring`: `BM/ui/components/DeviceList.vue:1208`.
5. **Хуки окна.** `window.__appcoreExit()` — `AudioPage.vue:994` (вызов, иначе `window.close()` на `:1000`);
   `window.__appcoreRequestExit` — AudioPage СТАВИТ хук для AppCore при монтировании (`:1704`) и снимает
   при размонтировании (`:1727`) — нативный крестик/Alt+F4 опрашивает страницу (комментарий `:1696-1703`).
   Других `window.__*`, `import.meta.env`, `location.*`, `window.open` в нетестовом коде GN нет;
   `window.open('#/panel/…')` — в `@panel/PanelWindow.vue:254`. Меню «Выход» → `exitApp()` (`:965-1002`).
6. **localStorage — префикс продукта `mindwave-` почти везде** (нетестовый код). Список ключей:
   `mindwave-audio-recent-files` (`stores/audio.ts:26`), `mindwave-audio-<scope>-<key>`
   (`GnauralScheduleView.vue:383`), `mindwave-tracks-{spectrogram-track-heights|waveform|track-layout|
   overall-folded|waveform-track-heights|timeformat|minimap-hidden}` (`TracksPanel.vue:1487,2049,2281,2883,
   2986,3158,3194`; `per-path-storage.ts:38`, `use-graph-layout.ts:13`, `use-overall-graphs.ts:30`),
   `mindwave-gtrack-*` (`composables/gtrack-storage-keys.ts:15-39`, `use-gtrack-lanes.ts:353,3923,3941,3959`),
   `mindwave-undo-journal-{sort[-<id>]|branches-inline[-<id>]|settings}` (`UndoJournalPanel.vue:1010,1029`,
   `use-undo-journal-settings.ts:19`), `mindwave-menu-mru` (`menu-mru.ts:3`), `mindwave-follow-viewport`
   (`use-follow-viewport.ts:15`), `mindwave-point-table-*` (`use-point-table-prefs.ts:12-14`),
   `mindwave-spectrogram-{settings|user-presets|active-preset|channel-overrides|overrides-link}`,
   `mindwave-overall-spectrum-auto-range` (`stores/spectrogram.ts:20-22`, `overall-spectrum-overrides.ts:23-30`),
   `mindwave-new-project-defaults` (`stores/new-project-defaults.ts:23`), `mindwave-fs-browser-*`
   (`stores/fs-browser.ts:45`, `stores/file-open-panel.ts:8`, `pages/AudioPage.vue:878`),
   `mindwave-panel-spectrum-settings-groups` (`SpectrogramSettingsView.vue:189`). Без префикса продукта:
   `gnaural-track-editor-target` (`track-editor-target-memo.ts:21`). Префикс — константы по месту, общей
   точки подмены нет (≈60 вхождений в ~25 файлах). Для нового продукта хост-ключ изолируется только
   отдельным origin/профилем, либо всё придётся параметризовать. (`mindwave_color` в
   `gtrack-xml.ts:331` — атрибут в .gnaural XML, не localStorage; менять нельзя без миграции файлов.)
7. **Ключи i18n, лежащие в локалях ХОСТА.** Для GN ровно один литеральный: `panel.tracksArea`
   (`AudioPage.vue:149`; держится замком `GN/ui/i18n/key-references.test.ts:46`). Динамические
   `t(\`audio.…\`)`/`t(\`settings.…\`)` — все в своих разделах `audio.*`, `settings.*`. Косвенно (через
   `@panel`) нужен весь раздел `panel.*` (8 ключей) и `app.title` (`PanelHostPage.vue:258`). Своя локаль GN:
   верхние разделы `nav` (только `audio`), `audio`, `settings`, `fsBrowser`; `nav` пересекается с хостом
   и склеивается глубоко (`MW/ui/src/i18n/index.ts:10-24`). Модуль GN объявляет `titleKey: 'fsBrowser.title'`
   и т. д. в `module.ts` — свои.
8. **Допущения AudioPage о раскладке.** (a) `<q-page … :style-fn="pageStyle">` (`:2`), `pageStyle(offset,
   height)` считает высоту от `offset` Quasar (`:1447-1454`) — требует `QLayout`+`QPageContainer`+`QHeader`
   выше, без `q-layout` `q-page` не создастся; высоту шапки сама не знает (берёт `offset`). Сама страница
   — `display:flex; flex-direction:column; min-height:0; overflow:hidden` (`:1787-1792`). (b) Нет
   `<keep-alive>`: AudioPage монтируется заново при каждом возврате на вкладку — это ПРЕДПОСЫЛКА
   дизайна: `AudioPage.vue:530-535`, `composables/startup-default-project.ts:8-10`,
   `stores/startup-project.ts:12`, `project-name.ts:10`, `use-overall-graphs.ts:48`, замок
   `startup-default-project.test.ts:6`; ссылаются на `MainLayout.vue:43`. В Gnauralcity (одна страница, без
   вкладок) страница монтируется один раз за жизнь Pinia — «открыть noname при старте» остаётся
   корректным. (c) Панели `@panel` — через teleport в ячейки дока AudioPage; `PanelDock`
   монтируется в AudioPage. (d) Плагины Quasar: используются только `Notify` и `Dialog` (`$q.notify`
   в `AudioPage.vue:547…`, `$q.dialog` `:1214`; прямой `import { Notify }` в
   `composables/request-failure-notice.ts:21`, `write-retry-notice.ts:18`, `UndoJournalPanel.vue:674`,
   `TracksPanel.vue:1254`); хост включает их в `quasar.config.ts:134` (`plugins: ['Notify','Dialog']`).
   Тёмная тема: `framework.config.dark: true` (`:131`). (e) Иконки `material-icons` (`extras`, `:26`).
   (f) Прочие npm-зависимости GN/ui: `codemirror`, `@codemirror/{state,view,lang-xml,lint,theme-one-dark}`
   (`components/gnaural-editor-runtime.ts:5-10`) — **не объявлены** в `GN/ui/package.json`
   (peerDependencies только `pinia quasar vue vue-i18n vue-router`) и берутся из node_modules хоста через
   Vite-алиасы (`MW/ui/quasar.config.ts:70-71`); `@codemirror/lint` в `MW/ui/package.json` не указан —
   приходит транзитивно. `fast-xml-parser` используется только в `GN/server/gnaural-editor-store.ts:5`
   (резолвится через junction `GN/node_modules → MW/server/node_modules`).

## E. BodyMonitorCore/ui

Берёт у хоста **только `@tooltip` и `@protocol`; `@panel` не использует вообще**.

- `@tooltip/AppTooltip.vue` — 8 файлов: `components/DeviceList.vue:504`, `DeviceScanBlock.vue:40`,
  `EegChartSettingsBar.vue:190`, `EegChartSidePanelLayout.vue:80`, `EegConnectionStatusBadge.vue:14`,
  `EegDiagnosticsPanel.vue:124`, `EegSignalStyleListPanel.vue:115`, `pages/MonitoringPage.vue:324`.
- `@protocol` (типы) — 13 файлов (`components/{DeviceDataChart:23,DeviceList:488,EegBandBarChart:16,
  EegCurrentReadingsChart:43,EegLineTimelineChart:43,EegRadarChart:33}.vue`, `composables/use-live-eeg-calibration-state.ts:3`,
  `plugin.ts:1`, `services/{eeg-band-colors:1,eeg-band-snapshot:1}.ts`, `stores/{device:10,eeg-diagnostics:9,
  session-connection-controller:13,session:6}.ts`).
- Плагин-контракт: `plugin.ts` — ключи `BODY_MONITOR_WS_KEY`/`BODY_MONITOR_REPLAY_KEY`, адаптер
  `BodyMonitorReplayAdapter` (replay-состояние хоста) — `MW/ui/src/boot/module-plugins.ts:11,14`.
- Нестандартные выходы BM из репозитория: `SharedPasCore/ts/log-chart` по пути (`pages/MonitoringPage.vue:320`,
  `stores/session.ts:7`, `stores/session-connection-controller.ts:14`) и **глубокие импорты BM → GN**:
  `pages/MonitoringPage.vue:321` (`GN/ui/stores/audio`), `:322` (`GN/ui/composables/use-audio-transport`),
  `:333` (`GN/ui/components/GnauralScheduleView.vue`), `:334` (`GN/ui/components/GnauralTransportControls.vue`).
  Комментарии об этом: `GN/ui/components/TracksPanel.vue:1406`, `composables/use-audio-transport.ts:47`,
  `stores/audio.ts:413`.
- i18n: ключ хоста `common.closeAction` (`components/EegSignalStyleListPanel.vue:89,92`) и ключи GN `audio.*`
  (`pages/MonitoringPage.vue:719`, `audio.wsSendFailed`); `DeviceList.vue:512,1208` жёстко пушит `/monitoring`.
- localStorage: `mindwave-eeg-<scope>-<key>` (`EegChartSidePanelLayout.vue:105`, `EegLineTimelineChart.vue:151`)
  и настройки игр/сплита (`MonitoringPage.vue:368-371`).
- `package.json` (`BM/ui/package.json`) — те же `exports` и `peerDependencies`, что у GN; `node_modules`
  у BM нет вообще.

## F. quasar.config.ts и tsconfig.json хоста; node_modules

`MW/ui/quasar.config.ts` — всё, что войдёт в «фабрику хоста» (GCY-D17):

- Boot: `['i18n','module-plugins']` (`:22`); `css: ['app.scss']`, `extras: ['material-icons']` (`:24-26`).
- Сборка: `target es2022`, `vueRouterMode: 'hash'` (`:30`; нужен `#/panel/<id>`), `distDir:
  ../server/public` (`:31`).
- Алиасы Quasar (`:33-37`): `@protocol` → `SharedPasCore/ts/protocol.ts`; `@panel` →
  `src/components/panel`; `@tooltip` → `src/components/tooltip`. Расхождение с `tsconfig.json:17`:
  там `@protocol` → `../server/protocol.ts` (тот же `export * from SharedPasCore/ts/protocol`, один модуль) и
  `@panel/*`, `@tooltip/*` → `./src/components/...` (`:18-19`).
- **Пин единственной копии (TE4.8)** — `extendViteConf`, `:64-83`: `vue`→`node_modules/vue/dist/vue.runtime.esm-bundler.js`,
  `pinia`, `vue-i18n`, `vue-router`, `quasar`, `quasar/*`, а также `codemirror`, `@codemirror/*`, `echarts`,
  `echarts/*` → в `MW/ui/node_modules` (`:70-82`). Причина — у GN/ui свои `node_modules` (см. ниже); Vite
  резолвит голый импорт от ИМПОРТИРУЮЩЕГО файла.
- Прочее в конфиге хоста: warn-сборка `MW_VUE_WARN=1` (`:18,40-62`, `window.__MW_WARN_BUILD__` через плагин);
  `manualChunks` под `zrender`/`echarts` (`:93-102`, нужен только BM); dev-прокси `/api` и `/ws/ui` на
  порт 3300/`PORT`/`SERVER_PORT` (`:12,118-126`); `framework.config.dark: true`, `iconSet`, `plugins:
  ['Notify','Dialog']` (`:131-134`).
- `MW/ui/tsconfig.json`: `paths` (`:5-36`) — `src/*`, `layouts/*`, `pages/*`, `components/*`, `boot/*`,
  `stores/*`, алиасы и пины пакетов на `./node_modules/...`; **`include` чужих репозиториев** (`:50-53`):
  `../../GnauralCore/ui/**/*.{ts,vue}`, `../../BodyMonitorCore/ui/**/*.{ts,vue}`; их `*.test.ts`
  исключены (`:61-62`). `tsconfig.test.json:23-30` включает тесты трёх деревьев и типы `bun` из
  `../server/node_modules/@types` (`:19`). Для vue-tsc под GN нет собственного `tsconfig` (в корне GN нет ни
  `tsconfig.json`, ни `package.json`, ни `bunfig.toml`).
- `package.json` хоста (`MW/ui/package.json`): зависимости `quasar ^2.17`, `vue ^3.5`, `pinia ^2.3`,
  `vue-i18n ^10`, `vue-router ^4.5`, `echarts ^6`, `codemirror`+`@codemirror/{lang-xml,state,theme-one-dark,view}`;
  dev: `@quasar/app-vite ~2.1`, `typescript ~5.7`, `vue-tsc ~2.2`, `@intlify/unplugin-vue-i18n`, `sass`.
  Скрипты: `dev`, `build`, `typecheck` (= `typecheck:app` + `typecheck:tests`).
- **node_modules.** Только у `MW/ui` (там `@quasar/app-vite`, `vue 3.5.32`, `quasar 2.19.3`, `pinia 2.3.1`,
  `vue-i18n 10.0.8`, `vue-router 4.6.4`). У `GN/ui/node_modules` свои копии (`vue 3.5.40`, `quasar 2.23.3`,
  `pinia 2.3.1`, `vue-i18n`, `vue-router`, `@vue`, `vue-demi`…) и `bun.lock` — версии vue и quasar **отличаются**
  от хоста, и без пина в п. выше Vite собрал бы вторую копию для файлов GN. `GN/ui/package.json`:
  `devDependencies` `pinia`, `vue` (для `bun test ui`, комментарий `//devDependencies`). `BM/ui` — без
  `node_modules`. `GN/node_modules` — junction (`ls -la`: симлинк) на `MW/server/node_modules`
  (`tsconfig.test.json:16-18` называет это ручной, не из бутстрапа).
- Собственный `package.json`/конфиг-сборки у HostKit пока отсутствует; репо `HostKitCore` ещё не создан.

## G. Панели модуля и отсоединённое окно

Панели модуля (`GN/ui/module.ts:20-93`, поле `panels` — структурно, без импорта типа): `file-open`
(`events: open, folder, folderTarget, folderCancel`), `track-list`, `spectrum-settings`,
`lane-spectrum-settings`, `point-inspector`, `track-editor` (`bridgeRequests: true`), `track-history`
(`detachHost: 'track-editor'`, компаньон). Содержимое — `*Remote.vue`/`FileOpenPanel.vue` в `GN/ui/components`;
дочернее окно держит только снимок, присланный родителем (`PW-D11`).

Что в механизме отсоединённого окна завязано на хост:

1. Маршрут: `src/router/routes.ts:17-19` — `/panel/:panelId` вне `MainLayout`; загрузчик
   `router/page-loaders.ts:9` → `pages/PanelHostPage.vue`. Hash-режим роутера обязателен
   (`PanelWindow.vue:254-258` открывает `#/panel/<id>`).
2. Реестр: `PanelHostPage.vue:49,56,85,122` берёт панели из `modulePanels` (`src/modules/index.ts:40`).
   Для нового хоста нужен тот же реестр (собираемый из `module.panels`).
3. Стейт дочернего окна: `PanelHostPage.vue:127` — `usePanelWindowState(id, { hostPanelId, … })`,
   `providePanelLayout(panelId)` (`:61`) — свои ключи localStorage с `@<hostPanelId>` (раздел B1). Окно
   работает в том же origin; хранилище разделено по префиксам `mindwave-panel-…`.
4. Мост: `@panel/use-panel-bridge` — `BroadcastChannel('mw-panel:<id>')`, heartbeat 2 с, grace 5 с, запрос-ответ
   с таймаутом 15 с (`use-panel-bridge.ts:62-72,74`). Содержимое панели в дочернем окне — те же компоненты GN
   с `bridge-state`/`bridge-request`; родитель — `TrackEditorDialog` и пр. (`@panel-event`).
5. Дочернее окно — это **весь SPA заново** (тот же boot): поднимается `App.vue` → `wsService.init()` (свой
   WebSocket на каждое окно), ставятся оба плагина (`module-plugins.ts:14-15`), локаль читается из
   `localStorage 'mindwave-locale'` (`boot/i18n.ts:6`). Значит любой хост должен допускать повторный boot
   и иметь `/ws/ui`.
6. Заголовок окна: `document.title` ← `bridgeTitle ?? t(titleKey) ?? t('app.title')` (`PanelHostPage.vue:258`).
7. Закрытие: `window.close()` (`PanelHostPage.vue:162,186`, `onPanelClosed`); в AppCore дочернее окно —
   штатный popup WebView2 (`PanelWindow.vue:226`); ничего из `__appcore*` дочернее окно не вызывает.
8. i18n хоста: `panel.*`, `app.title`; `GN`-панели резолвят остальное из склеенных локалей (общий vue-i18n
   инстанс создаётся в `boot/i18n.ts`).
9. Тесты `src/components/panel/*.test.ts` (3 файла) и `tooltip-place.test.ts` лежат в хосте и запускаются
   `bun test` без пути из `MW/ui` — при переезде в HostKitCore команда verify в `CLAUDE.md`/`AGENTS.md`
   потеряет их, если не поправить (в CLAUDE.md сейчас перечислены только `MindWaveCore/ui`, `GnauralCore`,
   `SpectrumCore` и `server`).
