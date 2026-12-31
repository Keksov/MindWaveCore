# Опись сроков ожидания (LAD1.1, LAD-D4)

Снято 2026-12-22 чтением кода. Коммиты: GnauralCore `1a45e96`, HostKitCore `0224dae`, BodyMonitorCore `de92e6b`,
MindWaveCore `be5b510`, Gnauralcity `3aa6059`, SpectrumCore `3cdce80`, SharedPasCore `ef852b6`.

- **Вид А** — по истечении гасится работа, теряется сделанное или человек видит ошибку. Срок обязан учитывать нехватку
  процессора.
- **Вид Б** — опрос, пауза, задержка показа, безвредный повтор. Остаётся как есть; причина указана.

Следствие истечения прочитано в ветке кода. Под нагрузкой проверен только А1 (F-0151); остальное — чтение, а не замер.

Повторить поиск — из корня KKMindWave: `bash MindWaveCore/docs/load-aware-deadlines/find-deadlines.sh`; с `--check`
скрипт называет файлы, которых нет в описи. Он сверяет ФАЙЛЫ, а не строки: новый срок в уже описанном файле не поймает.

## Вид А — учитывать нехватку процессора

### Сервер и движок

| № | Место | Срок | Кто кого ждёт | Что происходит по истечении | Шаг |
|---|---|---|---|---|---|
| А1 | `GnauralCore/server/render-pass.ts` `RENDER_STALL_MS` | 10 с | сервер — движение счётчика рендера | процесс гасится, рендер с нуля, диалог «Рендер завис» | LAD2.2 |
| А2 | `GnauralCore/server/spectrogram-bridge.ts` `send` | 15 с; тайл 60 с, анализ 120 с (`spectrogram-session.ts`) | сервер — ответ воркера спектра | воркер закрывается; пропадают ВСЕ его анализы и ждущие запросы, на графике ошибка; несколько срывов подряд — отказ до перезапуска | LAD2.3 |
| А3 | `GnauralCore/cli/core/GnauralSchedule.pas` `GENERATOR_TIMEOUT_MS` | 30 с | движок — программу-генератор | `TerminateProcess`, рендер отказывает | LAD2.3 |
| А4 | `GnauralCore/server/stale-render-temps.ts` `STALE_RENDER_TEMP_MS` | 2 мин | уборка — «рендер старше не идёт» | удаляется рабочая копия расписания; если движок её ещё не прочёл — рендер падает. Часы тут не нужны: в имени есть PID хозяина, копии живого сервера не трогать | LAD2.5 |
| А5 | `HostKitCore/server/admin.ts` `BUN_RESTART_DELAY_SEC` | 2 с | новый сервер — выход старого | порт ещё занят — новый сервер не поднимется, приложение без сервера. Лечится ожиданием порта, а не часами. Только по кнопке «Действия Bun» | LAD2.5 |
| А20 | `GnauralCore/server/page-absence.ts` `PAGE_ABSENCE_MS` | 30 с | сервер — возвращение страницы, которая попрощалась (перезагрузка) | воспроизведение останавливается | F-0186, сразу на терпеливых часах |

### Клиент

| № | Место | Срок | Кто кого ждёт | Что происходит по истечении | Шаг |
|---|---|---|---|---|---|
| А6 | `GnauralCore/ui/resilient-request.ts` | 10 с, затем 7 × 3 с; одиночная попытка ~32 с | страница — ответ сервера | «правка не записана» / «запрос не выполнен» / «исход неизвестен». Сюда же дописка журнала: 20 с, `use-project.ts`, через `project-api.ts` | LAD2.4 |
| А7 | `GnauralCore/ui/stores/fs-browser.ts` | папка 2,5 + 12 с; «Создать папку» 12 с | страница — сервер обзора | «Folder listing timed out»; «Создать папку» — отказ, хотя папка могла появиться | LAD2.5 |
| А8 | `HostKitCore/ui/panel/use-panel-bridge.ts` `REQUEST_TIMEOUT_MS` | 15 с | отделённое окно — главное | запрос отклонён, ошибка в окне | LAD2.5 |
| А9 | там же, `SILENCE_MS` и `GONE_GRACE_MS` | 7 с и 5 с | отделённое окно — пульс главного (раз в 2 с) | окно закрывает само себя, незаконченный ввод в нём пропадает | LAD2.5 |
| А10 | `HostKitCore/ui/ws/ws.ts` `DEAD_CHANNEL_SILENCE_MS` | 4 912 мс | страница — эхо сервера; часы заводят только команды проигрывателя | сокет закрыт и поднят заново. Комментарий обещает «одно лишнее переподключение», но сервер при закрытии сокета закрывает анализы спектра и снимает спрос на рендеры: два доходят в фоне, третий обрывается (`maxAbandoned` = 2) | LAD2.5 |
| А11 | `GnauralCore/ui/composables/use-gtrack-lanes.ts` `writePendingNow` | 40 × 50 мс = 2 с | выход и «Сохранить как» — идущую запись | операция отказывает «write still pending»; выход идёт дальше без записи | LAD2.5 |
| А12 | `GnauralCore/ui/composables/use-project.ts` `flushPendingProjectWritesAwaited` | 5 с | выход — очереди журнала и секций | программа закрывается, недописанное теряется | LAD2.5 |
| А13 | `GnauralCore/ui/pages/AudioPage.vue`, выход | 3 с | выход — очистку журналов по настройке | журнал остаётся, хотя настройка велит его стереть | LAD2.5 |

### BodyMonitor

| № | Место | Срок | Кто кого ждёт | Что происходит по истечении | Шаг |
|---|---|---|---|---|---|
| А14 | `BodyMonitorCore/cli/BodyMonitor.pas` `FkeepAliveSec` | 30 с (2 × 15) | программа — пинг сервера | мониторинг останавливается, процесс выходит. Срок проверяется ДО чтения stdin: после простоя программа выйдет, хотя пинги уже лежат в трубе | LAD2.5 |
| А15 | там же, `LIST_DEVICES_PROBE_TIMEOUT_MS` | 35 с | программа — процесс опроса устройства | процесс гасится, устройство «не опознано» | LAD2.5 |
| А16 | `BodyMonitorCore/cli/core/DeviceScanner.pas` `CONNECT_TIMEOUT_MS`, `SCAN_TIMEOUT_MS` при поиске по адресу | по 10 с | программа — устройство Bluetooth | «не подключено» / «не найдено» | LAD2.5 |
| А17 | `BodyMonitorCore/server/process-manager.ts` `PING_TIMEOUT_MS`, `DIAGNOSE_EEG_TIMEOUT_MS` | 15 с и 20 с | сервер — процесс проверки | процесс гасится, «Ping timed out» / «Diagnose timed out» | LAD2.5 |
| А18 | `BodyMonitorCore/ui/stores/session-connection-controller.ts` (число — `stores/device.ts`, настройка) | 60 с | страница — подключение устройства | устройство помечено «не подключилось» | LAD2.5 |

### Вне рабочего пространства — меняем по слову владельца (LAD-D10, шаг LAD2.7)

| № | Место | Срок | Что происходит по истечении |
|---|---|---|---|
| А19 | `c:\projects\Games\AppCore\src\AppMain.pas` `EXIT_WAIT_MS` | 7 с | При закрытии крестиком окно гасится, даже если страница ещё дописывает правки. Пока здесь 7 с, А11–А13 при таком закрытии дольше семи секунд ждать не смогут |

### Сделано

А1 — LAD2.2; А2, А3 — LAD2.3; А6 — LAD2.4; А4, А5, А7–А18 — LAD2.5. Столбцы «Что происходит по истечении» описывают код ДО правки.
А4 — копия живого сервера не удаляется (`stale-render-temps.ts`). А5 — новый сервер ждёт выхода старого, срока нет
(`HostKitCore/server/restart-after-exit.ts`). А15, А17 ждут процесс, который сам ждёт датчик: для них нехватка — и
«процесс ждёт процессор», и «не простаивало ни одно ядро».

## Вид Б — остаются

| Место | Что это | Почему не трогаем |
|---|---|---|
| `render-pass.ts` `STALL_CHECK_MS` | проверка раз в 1 с | опрос; судит А1 |
| `solo-levels.ts` `viewerWindowMs`, 10 с | «зритель ушёл» | сам ничего не гасит: спрашивают о нём только при застое (А1); следующий опрос заводит работу снова |
| `solo-levels.ts`, `server-routes.ts`, `protocol/audio.ts` — `SOLO_LEVELS_POLL_MS`, `SOLO_LEVELS_DEADLINE_SLACK_MS`; `solo-levels-store.ts` | ответ «ещё считается» раз в 1 с | работа идёт дальше, клиент спрашивает снова |
| `spectrogram-bridge.ts` пинг при старте, 5 с (`server-module.ts`) | проверка, что воркер запускается | только строка в консоли; гасится свой пробный процесс |
| `spectrogram-session.ts` 1,5 и 2,5 с; `server-module.ts` 10 мин | затишье перед фоновой работой; уборка кэша | пауза |
| `gnaural-session.ts` `SEEK_SETTLE_TIMEOUT_MS`, 2 с | не показывать позицию сразу после перемотки | по истечении просто снова показывает ход |
| `project-store.ts`, `gnaural-settings.ts` — до 635 мс | повторы на занятом файле | файл держит другая программа; отказ повторяет клиент (`write-retry.ts`) |
| `schedule-watcher.ts` | склейка событий диска | пауза |
| `fs-browser-local.ts`, `fs-browser-log.ts`, `fs-browser-server.ts` 5 с | строка «медленно» в журнале | только запись; `idleTimeout` 255 с — срок простоя соединения, а не работы |
| `undo-log-perf-log.ts`, `loop-stall-trap.ts` | измерительные приборы | только запись |
| `dev-watch.ts` 1 с, 10 с | перезапуск при разработке | по истечении всё равно запускает; у пользователя не работает |
| `process-deadline.ts`, `process-cpu-wait.ts`, `cpu-idle-watch.ts`, `ui-cpu-busy.ts`, `patient-timer.ts` (LAD2.1), `fast-clock.testing.ts` (ускоренные часы тестов), `PatientDeadline.pas` (LAD2.3) | сами умные часы | шаг часов, а не срок; числа сроков — у вызывающих |
| `start.ts`, `host-env.ts`, `server.ts` обоих хостов — `idleTimeout` 0 | срок простоя соединения | выключен намеренно (F-0026) |
| `MindWaveCore/server/server.ts` — перезапуск BodyMonitor, чистка архива | паузы | пауза между попытками |
| `log-replay.ts`, `replay-audio-control.ts` (24 ч) | темп воспроизведения; уборка | пауза |
| `MindWaveCore/ui/stores/replay.ts` `startReplayAndWait`, 3 с | ожидание старта | функцию никто не вызывает |
| `process-manager.ts` `STOP_TIMEOUT_MS`, 5 с; пинг раз в 15 с | повторное «погасить» | процесс и так гасится; пинг — опрос |
| `editor-tabs-restore.ts`, 5 с | есть ли файл вкладки | не ответили — файл считается существующим, вкладка остаётся |
| `write-retry.ts`, `startup-project.ts`, `use-project.ts` (повторы журнала и проекта) | паузы повторов и срок показа плашки | повторяется, пока не запишется; выход ограничен А12 |
| `use-audio-transport.ts`, 1,5 с | временное положение бегунка | дальше показывается настоящее |
| `use-spectrogram.ts`, `spectrogram-latest-params.ts`, `WaveformView.vue`, `SpectrogramView.vue`, `SpectrogramMinimap.vue`, `spectrogram-stale.ts`, `TrackEditorView.vue`, `UndoJournalPanel.vue`, `TracksPanel.vue`, `AppMenuList.vue`, `new-project-defaults.ts` | склейка ввода, анимация, подсветка | задержка показа |
| `PanelWindow.vue` 1 с, `PanelHostPage.vue` 1 с | «окно закрыли» или его перезагрузили; запись положения | окно уже закрылось; ожившее отменяет таймер |
| `ShellBunActionsDialog.vue`, `connection-lost-notify.ts`, `request-failure-notice.ts`, `write-retry-notice.ts`, `clip-summary-notice.ts`, `SpectrogramPresetsDialog.vue`, `DeviceScanBlock.vue` | сколько висит сообщение | показ |
| `journal-diag.ts`, `resynth-diag.ts`, `perf-log.ts` | отправка следа пачкой | пауза |
| `ws.ts` 1–10 с | пауза между переподключениями | пауза |
| `eeg-diagnostics.ts`, `use-live-eeg-calibration-state.ts`, `EegDiagnosticsPanel.vue` 10 с; `BodyMonitorCore.pas` `FeegStaleSec` | «данные ЭЭГ устарели» | показ; снимается с первым же новым пакетом |
| `DeviceList.vue`, `use-eeg-diagnostics-pump.ts`, `use-eeg-calibration-capture.ts`, `use-attention-calibration-game.ts`, `SleepDrowseGamePanel.vue`, `AttentionCalibrationGamePanel.vue` | периоды опроса и часы упражнений | опрос; длина упражнения — это время человека |
| `DeviceScanner.pas` — общий поиск 10 с, остановка поиска 5 с | сколько слушать эфир | длительность сбора внутри библиотеки SimpleBLE |
| `HeartRateReader.pas` | опрос 100 мс; `BLE_SCAN_TIMEOUT` не используется | опрос |
| `GnauralApp.pas`, `GnauralPulse.pas`, `GnauralSynth.pas`, `GnauralAudioOutput.pas` | период хода, пульс, ожидание без срока | сроков, гасящих работу, нет |
| `JsonLogWriter.pas` | период сброса журнала | пауза |

## Не сроки (совпало имя)

Длины, шаги и пределы в секундах или миллисекундах: `GTrackView.vue`, `GnauralScheduleView.vue`, `gtrack-lint.ts`,
`play-region.ts`, `spectrogram-viewport.ts`, `time-selection.ts`, `voice-duration-limit.ts`, `DeviceDataChart.vue`,
`EegLineTimelineChart.vue`, `use-alpha-relaxation-game.ts`, `BreathPhaseDetector.pas`. Упоминание в комментарии:
`process-identity.ts`. Объявления чужих библиотек: `uos_flat.pas`, `uos_mpg123.pas`, `uos_opus.pas`, `SimpleBle.pas`,
`SimpleCBle.pas`. В собственном коде SpectrumCore сроков нет: воркер ждёт команду без ограничения.

## Можно ли остановить зависший рендер руками

**Без диалога — нельзя.** «Остановить всё» и «Перерисовать всё» есть только в диалоге «Рендер завис», а он открывается
лишь после приговора А1. Сервер по «Остановить всё» берёт только рендеры, уже признанные зависшими (`stopAll` пропускает
остальные: `!job.retrying`). Закрытие вкладки рендер не гасит: до двух брошенных доходят в фоне.

Дополнено после LAD1.2: с признаком LAD-D8 это не мешает — зависший рендер получает приговор и диалог за 10 с и на занятой
машине. Останов сервера рендеры явно не гасит (`disposeAudioSession`); умирают ли они вместе с ним — не проверялось.

## Что опись меняет в плане

1. **Восстановление вкладок — вид Б** (план предполагал А): по истечении ничего не теряется.
2. **Нашлись не названные в плане**: А4, А5, А7, А11, А14–А16, А19; А10 оказался дороже, чем говорит комментарий в коде.
3. **Двум срокам часы не нужны**: А4 (смотреть, жив ли хозяин) и А5 (ждать порт).
4. **Страница после простоя.** Когда она просыпается, просроченный таймер и уже пришедший ответ готовы оба, и таймер может
   сработать первым. Часы клиента обязаны засчитывать опоздавший тик как обычный, иначе А6–А10 сработают в миг пробуждения.
5. **Паскалю нужны свои часы** (А3, А14–А16) — общий модуль в `SharedPasCore`, а не копия в каждом движке.

## Замечено попутно, к плану не относится

Уборка А4 знает имена `.solo-`, `.solor-`, `.sl-`, `.pm-`, а рендер куска пишет ещё `.slr-`
(`spectrogram-audio-source.ts`). Проверено выражением: `.slr-…` не подходит. Копии куска, оставшиеся после аварийного
закрытия, эта уборка не удаляет; убирает ли их кто-то ещё, не проверялось.
