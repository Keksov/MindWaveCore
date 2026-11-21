# linux-macos — Gnauralcity на Linux (x86_64) и macOS (arm64): рабочее место на самой платформе

> **Статус: active, 2026-11-21.** Шаг `LMX0.1` (план + леджер) сделан; следующий — `LMX0.2`, защита
> плана критикой. **Ни одной строки кода до `LMX0.3`** — слова владельца «план защищён».
> Авторитетный леджер — [linux-macos-progress.json](linux-macos-progress.json).

## Требования владельца (дословно)

1. (2026-11-21) «Планируем добавление поддержки Linux и MacOS»
2. (2026-11-21) «В github есть возможность запуска тестов в MacOS VM через CI.»
3. (2026-11-21) «Предварительные тесты гоняем локально в VM Linux, они уже есть на этой машине»
4. (2026-11-21, вопрос «Что переносим на Linux/macOS?») «Только Gnauralcity». Текст варианта:
   «Только минимальный продукт; MindWave остаётся Windows-only.»
5. (2026-11-21, вопрос «Какие архитектуры macOS поддерживаем?») «Только arm64». Текст варианта:
   «Apple Silicon. FPC умеет aarch64-darwin; один набор бинарей; тест в CI на штатных раннерах.»
6. (2026-11-21, вопрос «Чем открывать интерфейс на Linux/macOS?») «Сначала браузер». Текст
   варианта: «Фаза 1: скрипт запуска поднимает bun-сервер и открывает системный браузер (xdg-open /
   open), как старый launcher.bat. Перенос AppCore на GTK-WebKit/WKWebView — отдельной поздней
   фазой.»
7. (2026-11-21, вопрос «До какого уровня доводим?») «Рабочее место». Текст варианта: «bootstrap.sh
   клонирует, ставит тулчейн, собирает, запускает и проходит тесты на самой платформе — как сейчас
   на Windows. Упаковки для конечного пользователя нет (её нет и на Windows).»
8. (2026-11-21, вопрос «Как ставить FPC на Linux и macOS?») «Родная сборка на платформе». Текст
   варианта: «Та же ревизия ea5abcd3 собирается на Linux-ВМ и на macOS-раннере из исходников
   (бутстрап — официальный FPC 3.2.2), публикуется ассетами рядом с win64 (fpc-main-linux-x86_64,
   fpc-main-darwin-aarch64). Сборка продуктов — на самой платформе. Одна ревизия компилятора на трёх
   ОС.»
9. (2026-11-21, вопрос «Какую Linux-ВМ берём для предварительных прогонов?») «Обе». Текст варианта:
   «kb-ubuntu — автоматические прогоны с откатом; Ubuntu 24.02.2 — ручная приёмка на PAUSE (звук,
   браузер).»
10. (2026-11-21, вопрос «SpectrumCore — единственный приватный репозиторий… Как CI на macOS получит
    его исходники?») «Сделать SpectrumCore публичным». Текст варианта: «Тогда никаких секретов не
    нужно.»
11. (2026-11-21, вопрос «В какой форме скрипты bootstrap/сборки для Linux/macOS?») «Общие скрипты на
    Bun/TS». Текст варианта: «Логика bootstrap/сборок переезжает в TS-скрипты, одинаковые на трёх ОС;
    .bat/.sh — тонкие обёртки „скачать bun и запустить“. Одна логика, но меняет и работающий
    Windows-путь.»

## Контекст (замерено 2026-11-21)

**Прецедент — серия 2026-09, отложенная без исполнения.** Пять планов
([fpc-cross-target](../fpc-cross-target/fpc-cross-target-plan.md),
[gnaural-portable-runtime](../gnaural-portable-runtime/gnaural-portable-runtime-plan.md) — GPR,
[spectrumcore-portable-runtime](../spectrumcore-portable-runtime/spectrumcore-portable-runtime-plan.md) — SPR,
[bodymonitor-portable-runtime](../bodymonitor-portable-runtime/bodymonitor-portable-runtime-plan.md),
[bodymonitor-stdin-reader](../bodymonitor-stdin-reader/bodymonitor-stdin-reader-plan.md)) прошли
критику этапа A и были закрыты словами владельца «нужно вернуться, когда будет реальная
необходимость и разработка будет происхоить на самой платформе». Требования 1–3 — это и есть
необходимость и платформа (VirtualBox-ВМ на этой машине и macOS-раннеры GitHub). Серия касалась
только Pascal-программ; launcher, bootstrap, серверы, скрипты и uitest она не описывала.

**Опись 2026-11-21** (три агента-разведчика, только чтение; несущие факты ниже перепроверены
координатором по коду). Своих `.sh`, Makefile и CI нет ни в одном из восьми репо — всё на `.bat` и
PowerShell.

- **Тулчейн.** `VendorsCore/fpc/fpc-main` — только `units/x86_64-win64` и `bin/x86_64-win64`
  (FPC 3.3.1 main @ `ea5abcd3`, релиз `fpc-3.3.1-20261120`); скрипты только `scripts/win_x64/`,
  `common.bat:39–41` прибивает `FPC_TARGET_OS=win64`. Все семь `fpc-x64.cfg` — `-Twin64`.
- **Bun не закреплён.** `HostKitCore/scripts/init-host.bat:34` качает
  `releases/latest/download/bun-windows-x64.zip`; на машине у обоих хостов 1.4.5. Скрипты хостов
  зовут `./bun.exe` (`Gnauralcity/server/package.json:7–8`, `MindWaveCore/server/package.json:7–10`);
  GnauralCore уже пишет `"$npm_execpath"` (`GnauralCore/package.json:8`).
- **Gnaural.exe** (опись по HEAD; код движка не менялся с b634e03, 2026-09-16, кроме сдвига строк):
  - `cli/core/GnauralSchedule.pas:182` — `uses Windows`; `runExternalCommand` :420 на сыром WinAPI
    (`CreateProcessW` :562, `PeekNamedPipe` :496, `WaitForSingleObject` :598, `TerminateProcess`
    :607), `quoteWindowsArgument` :449;
  - `cli/core/GnauralAudioOutput.pas:59` — `exeDir + 'portaudio.dll'`; привязка uos уже знает имена
    `libportaudio.so.2` / `libportaudio.2.dylib` (`vendor/uos/src/uos_portaudio.pas:20–28`);
  - **сверх GPR:** libsndfile — `cli/core/GnauralAudioFileReader.pas:18,67` (текст ошибки прибит к
    `sndfile.dll`), то есть мест не три, а четыре;
  - `cli/fpc-x64.cfg` — `winunits-base` и `fcl-registry` (в исходниках реестра нет), `fcl-process`
    отсутствует; `cli/Gnaural.pas:15–22` — `in 'core\…'` с обратной косой;
  - хост ищет только `../cli/build/x64/Gnaural.exe` (`GnauralCore/server/gnaural-path.ts:8`;
    переопределение `GNAURAL_EXE` есть).
- **SpectrumCore (воркер спектрограммы).** Алгоритмический код чист (ни `Windows`, ни WinAPI).
  Привязки: `{$LINKLIB ucrt}` / `msvcrt` в `src/bindings/SpectrumCoreFftw3fStatic.inc:1–2` и
  `SpectrumCoreAvtxBridgeStatic.inc:1–4`; имена `LibSndFile-64.dll` и др. в
  `src/core/SpectrumCoreAudioReader.pas:49–51`; FFTW собирается MSVC 2019 + MSYS2
  (`scripts/build_fftw_static_win64.bat`), avtx — MSYS2 gcc; `bundle-worker.ps1` прибивает имена
  `.dll`. Хост уже различает платформы: `workerPlatformDir()` — `linux-x86_64`, `macos-arm64`
  (`GnauralCore/server/spectrogram-bridge.ts:27–35`). **38 из 48 golden-случаев сверяются точным
  sha256**, а FPU уже сдвинул шесть из них последним битом float от правки RTL `Exp` на той же
  платформе. Репозиторий **приватный** (остальные семь — публичные).
- **TS-слой** (всё, что входит в Gnauralcity):
  - `killProcessTree` на POSIX убивает один PID SIGKILL-ом, внуки (движок, воркер) сиротеют:
    `HostKitCore/server/dev-watch.ts:386–401`, `GnauralCore/server/render-pass.ts:132–147`;
    добивание сироты при выходе вотчера — только win32 (`dev-watch.ts:532–537`);
  - POSIX-пути отвергаются: `parseProjectDirectory` принимает только диск или UNC
    (`GnauralCore/ui/composables/project-name-rules.ts:289–315` — Save As / выбор папки);
    `isAbsolutePath` / `joinBase` клеят через `\` (`GnauralCore/server/gnaural-schedule-refs.ts:35–47`
    — ссылки PCM и препарсера); `file:///${path}` в `schedule-dump.ts:243`;
  - ключи идентичности проекта приводятся к нижнему регистру (`project-store.ts:103–106`,
    `project-name-rules.ts:195`, `use-project.ts:213`) — на чувствительной к регистру ФС
    `A.gnaural` и `a.gnaural` делят одну папку проекта;
  - «Показать в папке» — `explorer.exe`, иначе 501 (`server-routes.ts:924–929`);
  - macOS: Ctrl+клик там — правый клик. Диалог «Bun actions» открывается только по `ctrlKey`
    (`HostKitCore/ui/shell/ShellConnectionIndicator.vue:20`), перемотка Ctrl+клик в
    `GnauralScheduleView.vue:2334`; слой хоткеев редактора уже понимает `metaKey`
    (`editor-hotkeys.ts:146`), но печатает «Ctrl»;
  - чисто: обозреватель файлов (`fs-browser-local.ts` знает `/`, `/Volumes`, `/media`), правила имён
    (`local-name-rule.ts`), корень данных (`defaultUserDataRoot` → `~/.gnauralcity` без
    `LOCALAPPDATA`), `restart-bun` (POSIX-ветка уже есть, `admin.ts:154–178`), регистр 927
    относительных импортов, tsconfig.
- **uitest** — самая Windows-привязанная часть: `taskkill` без обработчика ошибки в остановке
  песочницы (`uitest/src/sandbox.ts:233` — на POSIX остановка падает или виснет), `bun.exe` в
  `sandbox.ts:154`, `hosts.ts:145` и 13 файлах; PowerShell/CIM-запросы процессов
  (`et-scenario-kit.ts:347`, `corpus-seed.ts:241`, ещё два); сценарий F-0070 опирается на
  Windows-блокировки share-mode; `verify-steps.ts:98–102` — `pwsh` и `.bat`.
- **Окно.** AppCore (`c:\projects\Games\AppCore`, вне рабочего пространства) — FPC + libwebview с
  WebView2, весь на WinAPI (cmd.exe, Job-объект, Direct2D). У upstream webview есть бэкенды
  GTK-WebKit и Cocoa — это предмет будущего плана, не этого (требование 6).
- **Стенды.** VirtualBox 7.1.12: `kb-ubuntu`, `kb-debian`, `kb-fedora`, `kb-alpine`, `kb-freebsd` —
  стенд соседнего проекта kbool (NAT, ssh `127.0.0.1:2221…2224`, снимок `clean`, ключ
  `~/.ssh/kbool_vmlab`); «Ubuntu 24.02.2» — bridged, общая папка `C:\projects`. GitHub: семь
  публичных репо, `macos-15` / `macos-14` — arm64, `ubuntu-24.04` — x86_64.

## Решения

- **LMX-D1 (владелец, треб. 4). Объём — только Gnauralcity:** GnauralCore (ui, server, cli —
  движок и генераторы примеров), HostKitCore, воркер SpectrumCore, хост Gnauralcity. MindWave и
  BodyMonitor остаются Windows-only; планы `bodymonitor-*` остаются `deferred`. Всё, что общие
  компоненты меняют ради других ОС, обязано держать MindWave зелёным на Windows (GCY-D19).
- **LMX-D2 (владелец, треб. 5). Цели — `linux-x86_64` и `macos-arm64`.** macOS x86_64 не
  поддерживается: ветка `macos-x86_64` в `workerPlatformDir()` остаётся, бандла под неё нет. Базовый
  дистрибутив Linux — Ubuntu 24.04 (стенды и раннер); остальные `kb-*` — не цель этого плана.
- **LMX-D3 (владелец, треб. 6). Интерфейс — системный браузер.** Скрипт запуска собирает UI при
  необходимости, поднимает сервер, ждёт порт и открывает браузер (`xdg-open` / `open`; на Windows —
  `start`, для единообразия). Перенос AppCore — отдельный будущий план. Что в браузере работает
  иначе, чем в AppCore (`window.__appcoreExit`, сохранение при закрытии), перечисляется в приёмке,
  а не прячется.
- **LMX-D4 (владелец, треб. 7). Уровень — рабочее место:** bootstrap → тулчейн → сборка → запуск →
  тесты на самой платформе. Ни пакетов, ни подписи, ни нотаризации (собранное локально macOS не
  карантинит; скачанное `curl` — тоже).
- **LMX-D5 (владелец, треб. 8). FPC — родная сборка ревизии `ea5abcd3` на каждой платформе.**
  Бутстрап — официальный FPC 3.2.2. Ассеты `fpc-main-linux-x86_64.tar.gz` и
  `fpc-main-darwin-aarch64.tar.gz` ложатся в тот же релиз VendorsCore, что и win64. Скрипт сборки
  **не синхронизирует исходники с upstream** (урок FXT, находка 3): ревизия задана явно и
  сверяется. Windows-установка не трогается ни байтом.
- **LMX-D6 (владелец, треб. 9; способ — Claude). Две ВМ, разные роли.**
  - Автоматические прогоны — на **клоне** `kb-ubuntu`: `VBoxManage clonevm kb-ubuntu --snapshot clean
    --name kkmw-ubuntu --register` и свой снимок `kkmw-clean`. ВМ и снимки kbool не меняются
    никогда; их список и снимки сверяются до и после `LMX1.1`. Рабочее пространство клонируется с
    GitHub внутрь ВМ. Перед приёмочными прогонами — откат к `kkmw-clean`, чтобы bootstrap
    проверялся с нуля.
  - Ручная приёмка (звук, браузер глазами) — «Ubuntu 24.02.2», клон **во внутренней ФС ВМ, никогда
    в общей папке `C:\projects`**: Linux-сборка там перезаписала бы `node_modules` и бинари, которыми
    живёт Windows.
- **LMX-D7 (владелец, треб. 2, 10; устройство — Claude). CI — GitHub Actions.**
  - SpectrumCore становится публичным. Публикует **владелец**, после аудита содержимого и истории
    (`LMX1.2`).
  - Workflow живёт в корневом репо KKMindWave: он уже владеет списком репо и клонированием.
  - Запуск только вручную (`workflow_dispatch`), не на каждый push. Джобы `ubuntu-24.04` и
    `macos-15`.
  - CI **не заменяет** локальный verify: шаг считается проверенным по прогонам координатора. CI —
    единственная macOS, которая у нас есть.
  - Фраза «there is no CI» в `CLAUDE.md` и связанное правило переписываются в `LMX8.3`.
- **LMX-D8 (владелец, треб. 11; порядок — Claude). Логика bootstrap и сборок — на Bun/TS, одна для
  трёх ОС.**
  - `.bat` / `.sh` — тонкие обёртки: получить закреплённый Bun (LMX-D9) и запустить TS.
  - Где живёт TS:
    - бутстрап рабочего пространства — корень KKMindWave;
    - инициализация хоста — `HostKitCore/scripts`;
    - сборка движка — `GnauralCore/cli`;
    - сборка воркера, FFTW и бандл — `SpectrumCore/scripts`;
    - сборка FPC — `VendorsCore/fpc/scripts`.
  - **Windows-путь переключается последним** (фаза 8): только после того, как TS-бутстрап на
    чистом клоне под Windows даст то же дерево, что `.bat`. До этого `.bat` работают как сегодня.
  - Части, которые есть только у MindWave и вне LMX-D1 (сборка BodyMonitor, NeuroSky SDK, SimpleBLE,
    AppCore), Windows-режим TS-бутстрапа вызывает как есть, существующими `.bat`. Переносятся вместе
    с BodyMonitor, если до него дойдёт.
- **LMX-D9 (Claude). Bun закрепляется — 1.4.5**, версия, стоящая сейчас у обоих хостов. Номер
  хранится в одном файле, который читают `.bat`, `.sh` и TS; `latest` больше не скачивается. Подъём
  версии — отдельное действие с прогоном verify, а не побочный эффект бутстрапа.
- **LMX-D10 (Claude). Судьба серии 2026-09.**
  - GPR и SPR поглощаются этим планом. Их таблицы «Критика (этап A)» — входные данные шагов фаз 4
    и 5; шаги ссылаются на номера находок, решения пересматриваются там, где их опровергла опись.
  - FXT заменяется родной сборкой: компилятор на самой платформе и есть проверка, ради которой
    FXT заводился. Кросс-компиляция с Windows не нужна.
  - `bodymonitor-*` остаются `deferred` (LMX-D1).
  - В шапки GPR, SPR и FXT добавляется одна строка-указатель на этот план.
- **LMX-D11 (Claude). Windows не регрессирует.**
  - Шаг, трогающий общий код, проходит полный Windows-verify по CLAUDE.md: оба хоста, сервер,
    GnauralCore, HostKitCore.
  - Правка Паскаля под `{$IFDEF WINDOWS}`-инвариантом доказывается так: Windows-движок
    пересобирается, рендер трёх примеров и `--dump-schedule` **побайтно совпадают** с базой
    `LMX0.4`. Это тот же приём, что у FPU.
  - Поведенческая правка `runExternalCommand` доказывается стендом трёх веток (`LMX4.1`, бывший
    GPR0.3).
- **LMX-D12 (Claude). Честность доказательства.** Каждая приёмка говорит, ЧЕМ доказан каждый пункт:
  «собралось на платформе», «тесты прошли на ВМ», «прошло в CI», «человек видел/слышал». **На macOS
  звук не слышит никто.** Самое большее, что там доказуемо, — рендер в файл, совпавший с эталоном, и
  открытие устройства PortAudio на раннере (если у раннера оно есть). Владелец должен видеть, какое
  из утверждений ему предъявляют.
- **LMX-D13 (Claude; число — владелец). Golden SpectrumCore на новых платформах — с допуском, а не
  по sha256.**
  - Совпадение бит в бит недостижимо: FPU показал сдвиг последнего бита float уже от правки RTL на
    одной платформе.
  - Допуск **выводится** из замеренных расхождений и ULP-рассуждения о том, откуда они берутся.
    Подгонка под документ запрещена.
  - Число утверждает владелец на `LMX5.7`. Windows-эталоны и их точный sha256 не меняются.
- **LMX-D14 (Claude). Идентичность проекта следует регистру ФС платформы по умолчанию:**
  нечувствительна к регистру на Windows и macOS (APFS по умолчанию нечувствительна), чувствительна
  на Linux. Правило живёт в одном месте и тестируется на всех трёх значениях `platform` под Windows.
- **LMX-D15 (Claude). Дерево процессов на POSIX гасится через группу процессов:** ребёнок
  стартует лидером своей группы, гасится `kill(-pgid)`. Реализация одна (HostKitCore). GnauralCore
  уже импортирует HostKitCore (`fs-browser-server.ts` реэкспортирует его loopback-guards), uitest
  берёт её по относительному пути (замок `CONTRACT` в `validate-qa.js`). Windows-ветка (`taskkill
  /T /F`) не меняется.
- **LMX-D16 (Claude). Модификатор на macOS — Cmd.** Жесты «Ctrl+клик» принимают `metaKey` на
  darwin; подписи хоткеев на darwin печатают «⌘». Логика выбора модификатора — одна функция,
  тестируемая под Windows.
- **LMX-D17 (Claude). Пути для POSIX — по `platform`, а не по виду строки.** Разбор и склейка путей
  (`parseProjectDirectory`, `isAbsolutePath`/`joinBase`, `file://`-URL) получают платформу
  параметром со значением `process.platform` по умолчанию. Так замки обеих форм гоняются на
  Windows, где их и запускают. Поведение на `win32` побайтно прежнее.

## Шаги

### Фаза 0 — план, защита, база

- **LMX0.1** План + леджер.
- **LMX0.2** Критика этапа A. Параллельно запускаются предметные критики по фазам 1–3, 4–5 и 6–8 и
  один критик всего плана. Формат и запреты — как в `portability-series-run-prompt.md`, этап A. Свод
  делает координатор; несущие утверждения он перепроверяет сам. В план добавляется раздел «Критика
  (этап A)» с таблицей, отклонённые находки остаются в ней с причиной.
- **LMX0.3 PAUSE.** «План защищён»: число находок, что изменилось, что отклонено; если опровергнута
  несущая предпосылка — сказать первым.
- **LMX0.4** База Windows.
  - Gnaural.exe и воркер **пересобираются из HEAD** (гитигнорённый бинарь бывает старше HEAD).
  - Снимаются sha256 бинарей; рендер трёх примеров и `--dump-schedule` даёт эталон для LMX-D11.
  - Зелёное «до» всех Windows-verify из CLAUDE.md, с числами каждого прогона.

### Фаза 1 — стенды и CI

- **LMX1.1** Linux-стенд (LMX-D6).
  - Клон `kkmw-ubuntu` и снимок `kkmw-clean`.
  - TS-драйвер ВМ в корне KKMindWave: откат к снимку, старт headless, ssh-команда с выводом,
    останов. Ключ — отдельный, не `kbool_vmlab`.
  - Verify:
    - `uname -a`, `/etc/os-release` и версии `git`/`curl`/`cc`/`make` из ВМ;
    - список ВМ и снимков kbool до и после — идентичен.
- **LMX1.2** Аудит SpectrumCore перед публикацией.
  - Лицензии вендорских деревьев и закоммиченных DLL (FFTW, uos-декодеры, исследовательские
    материалы Audacity/FFmpeg).
  - Секреты, токены и личные пути в рабочем дереве **и в истории**.
  - Размер истории.
  - Результат — отчёт с вердиктом и списком того, что убрать до публикации.
- **LMX1.3 PAUSE.** Отчёт аудита. Владелец публикует SpectrumCore сам (действие необратимо по
  природе: публичное содержимое кешируется). Шаг закрывается проверкой `gh repo view --json
  visibility`.
- **LMX1.4** Каркас workflow в KKMindWave: `workflow_dispatch`, джобы `ubuntu-24.04` и `macos-15`.
  Каждая джоба клонирует рабочее пространство по `workspace-repos.txt` и печатает факты среды
  (`uname -m`, `clang --version`, `xcode-select -p`, наличие аудиоустройства). Verify — зелёный
  ручной запуск через `gh workflow run` / `gh run watch`.

### Фаза 2 — Bun и бутстрап на TS

- **LMX2.1** Закрепление Bun (LMX-D9). `init-host.bat` читает версию из файла. Verify:
  - `HK_DRY_RUN=1` печатает URL конкретной версии;
  - реальный прогон на занятом хосте не меняет `bun.exe` (тот уже 1.4.5).
- **LMX2.2** `HostKitCore/scripts/init-host.ts` + `init-host.sh` (POSIX). Шаги — ровно как в `.bat`:
  свой Bun, затем Bun соседнего хоста, затем скачивание; `bun install` в server и ui.
  - Windows-режим написан, но в `.bat` ещё не подключён.
  - Verify:
    - на ВМ из чистого клона — Bun нужной версии, `bun install` зелёный;
    - на Windows — вывод `HK_DRY_RUN=1` у `.ts` и `.bat` совпадает по составу действий.
- **LMX2.3** `KKMindWave/bootstrap.ts` + `bootstrap.sh`. Подмножество по платформе (LMX-D1): на
  Linux и macOS — репо Gnauralcity, тулчейн FPC (после фазы 3), init-host, сборки (после фаз 4–5).
  Windows-режим повторяет `win_x64-bootstrap.bat` и для MindWave-частей зовёт существующие `.bat`
  (LMX-D8). Шаг нарастает: каждая следующая фаза добавляет свой этап и прогоняет его с нуля на
  `kkmw-clean`.
- **LMX2.4** Скрипты `Gnauralcity/server/package.json`: `./bun.exe` → `"$npm_execpath"`, по
  образцу GnauralCore. В `app.cfg` хоста `BunExe` остаётся. Verify:
  - на Windows — `bun run start`/`dev` у Gnauralcity, AppCore-запуск Gnauralcity;
  - на ВМ — `bun run start` отвечает на порту 3310.

### Фаза 3 — тулчейн FPC на платформах

- **LMX3.1** `VendorsCore/fpc/scripts/fpc-build.ts` для unix (LMX-D5).
  - Бутстрап 3.2.2 — официальный архив с проверкой sha256.
  - Исходники `ea5abcd3` берутся из релизного архива исходников VendorsCore, без `git fetch`.
  - Сборка `make` и упаковка в tar.gz.
  - Прогон на `kkmw-ubuntu`. Verify: `fpc -i`, программа с `Classes`/`SyncObjs`/`fpjson`/`process`
    собирается и запускается; в бинаре строка `FPC 3.3.1 [2026/11/20]`.
- **LMX3.2** Тот же скрипт на `macos-15` в CI; результат — артефакт джобы. Verify тот же, плюс
  `file` показывает `Mach-O 64-bit executable arm64`.
- **LMX3.3** Ассеты Linux и macOS загружаются в релиз VendorsCore `fpc-3.3.1-20261120`. Это
  внешнее действие — с подтверждением владельца на шаге. Установка в `bootstrap.ts`: скачать,
  сверить sha256 по API релиза, распаковать в `VendorsCore/fpc/fpc-main`.

### Фаза 4 — движок Gnaural (поглощает GPR; начинать с его «Критики (этап A)»)

- **LMX4.1** Стенд трёх веток `runExternalCommand` под Windows: успех, ненулевой код выхода,
  зависание дольше срока (бывший GPR0.3). Зелёный на текущем коде.
- **LMX4.2** `runExternalCommand` → `TProcess` по пересмотренному GPR-D1.
  - `quoteWindowsArgument` и `SkipCommandLineQuotes` **сохраняются** под `WINDOWS`.
  - Stdin ребёнка — труба, закрытая сразу после старта; `ExitCode`; свой дедлайн; осушение обеих
    труб.
  - `uses Windows` уходит из `GnauralSchedule.pas`.
  - Verify: стенд LMX4.1 зелёный; рендер и дамп побайтно равны базе LMX0.4.
- **LMX4.3** Имена библиотек звука и чтения файлов.
  - PortAudio и libsndfile (четвёртое место) — по платформе. На Windows поиск рядом с exe
    сохраняется буквально; на unix — сначала рядом с exe, затем системное имя привязки.
  - Тексты ошибок без `.dll`.
  - cfg: `+fcl-process`; `winunits-base` и `fcl-registry` снимаются проверкой сборки с откатом при
    ошибке.
  - `in 'core\…'` → `/`.
  - Verify: Windows-рендер побайтно равен базе.
- **LMX4.4** `GnauralCore/cli/build.ts`.
  - Движок и три генератора примеров. Каталог вывода: `build/x64` на Windows (не меняется: на него
    смотрят MindWave и AppCore), `build/linux-x86_64` и `build/macos-arm64` на unix.
  - `gnaural-path.ts` выбирает имя и каталог по платформе.
  - `build_x64.bat` до фазы 8 не трогается.
- **LMX4.5** Движок на платформах.
  - Сборка на `kkmw-ubuntu` и в CI на macOS.
  - Рендер трёх примеров в файл и `--dump-schedule`. Сравнение с Windows-эталоном **замеряется**:
    побайтно или нет, и если нет — насколько и почему. Расхождение не подгоняется.
  - Открытие устройства PortAudio — на ВМ (ALSA) и на раннере, по факту.
  - Вывод — в evidence. Если рендер расходится, решение о допуске — на `LMX8.4`.

### Фаза 5 — воркер SpectrumCore (поглощает SPR; начинать с его «Критики (этап A)»)

- **LMX5.1** База: пять суит на HEAD под Windows с временем каждой (бывший SPR0.2) и опись привязок
  «файл:строка». Факт из SPR: `run_kernel_tests_x64.bat:84` сносит `build/win64` целиком и
  переписывает отслеживаемый `manifest.json` в MindWaveCore — учесть до прогона.
- **LMX5.2** Имена библиотек и тексты ошибок по платформе (SPR-D2), включая
  `SpectrumCoreUosSmoke.pas:30`; `{$LINKLIB ucrt}`/`msvcrt` — только под `WINDOWS`. Verify — пять
  суит под Windows как в LMX5.1.
- **LMX5.3** Каталоги сборки по цели: `build/<platformDir>/…`, `native/dcu` внутри цели (SPR-D3).
  Windows-раскладка `build/win64` не меняется.
- **LMX5.4** FFTW 3.3.11 (статическая, float) и avtx-мост под Linux и macOS: TS-сборка системным
  `cc`. Исходники FFTW сейчас кладутся руками — шаг заводит скачивание с проверкой sha256.
  Windows-сборка FFTW (MSVC + MSYS2) не трогается.
- **LMX5.5** `SpectrumCore/scripts/build-worker.ts` и `bundle-worker.ts` вместо
  `build_fftw_worker_probe_x64.bat` и `bundle-worker.ps1`. Формат `manifest.json` прежний, имена
  файлов — по платформе. Verify: под Windows манифест совпадает с прежним во всех полях, кроме
  `generatedAtUtc`; бинарь побайтно равен.
- **LMX5.6** Воркер на платформах: сборка, бандл в `Gnauralcity/server/vendor/spectrumcore/<dir>`.
  Contract- и golden-суиты на `kkmw-ubuntu` и в CI; расхождения с эталонами **замеряются** (LMX-D13).
- **LMX5.7 PAUSE.** Владельцу:
  - замеренные расхождения golden и выведенный допуск;
  - какие из пяти суит обязаны идти на новых платформах. Раннеры суит сейчас на `pwsh`: pwsh 7
    кроссплатформен и стоит на раннерах, но требование 11 говорит «Bun/TS». Вопрос — переносить ли
    раннеры или только сборки, которые они зовут.

### Фаза 6 — переносимый TS-слой

- **LMX6.1** Дерево процессов на POSIX (LMX-D15): `dev-watch.ts` (обе ветки), `render-pass.ts`,
  добивание сироты при выходе вотчера. Замок: ребёнок с внуком — после гашения нет ни одного.
- **LMX6.2** POSIX-пути (LMX-D17): `parseProjectDirectory`, `isAbsolutePath`/`joinBase`,
  `schedule-dump.ts:243`. Замки обеих форм гоняются под Windows; поведение на win32 — прежние
  замки зелёные без правки.
- **LMX6.3** Регистр идентичности проекта (LMX-D14): `projectIdentityKey`, `projectPathKey`,
  `pathKey`, ключи очередей.
- **LMX6.4** «Показать в папке»: `open` / `xdg-open`. Тексты i18n про «Windows»/«Проводник» — без
  привязки к ОС.
- **LMX6.5** Модификатор macOS (LMX-D16): `ShellConnectionIndicator.vue`, перемотка и миникарта в
  `GnauralScheduleView.vue`, `PanelDock.vue:195`, `formatHotkey`, статические «Ctrl+» в локалях.
- **LMX6.6** Запуск в браузере (LMX-D3): скрипт хоста `bun run app` — собрать UI, если нужно,
  поднять сервер, дождаться порта, открыть браузер. Что ведёт себя иначе без AppCore (выход,
  сохранение при закрытии), проверяется пробой и записывается.

### Фаза 7 — тесты на платформах

- **LMX7.1** GnauralCore `bun run test` на `kkmw-ubuntu` с собранными движком и воркером. Красные
  разбираются через QA-контур: находка в `docs/qa` или ожидаемое с причиной. Ничего не отключается
  молча.
- **LMX7.2** HostKitCore `bun test`; typecheck и build Gnauralcity/ui на ВМ.
- **LMX7.3** uitest переносим для аудио-сценариев:
  - остановка песочницы и чистка — через LMX-D15;
  - Bun — из `hosts.json` и платформы;
  - CIM-запросы процессов → переносимый список (`ps` на POSIX);
  - вшитые `c:/`- и `d:\`-пути.
  - Сценарии, чья предпосылка есть только у Windows (F-0070, share-mode), помечаются
    Windows-only с причиной, а не удаляются.
  - `verify-steps.ts` и `validate-qa.js` знают платформу.
  - Verify: под Windows ночной набор аудио-сценариев против Gnauralcity — как до шага.
- **LMX7.4** Аудио-сценарии uitest против Gnauralcity на `kkmw-ubuntu` (headless chromium Playwright).
- **LMX7.5** Полный конвейер в CI на `ubuntu-24.04` и `macos-15`: bootstrap → сборки → GnauralCore,
  HostKitCore, Gnauralcity typecheck/build, суиты из LMX5.7, uitest-аудио. Итог — зелёный или
  перечень известных красных с находками.

### Фаза 8 — Windows на TS, правила, приёмка

- **LMX8.1** Паритет Windows-режима TS-бутстрапа. Чистый клон во временной папке, два прогона:
  `.bat` и `.ts`. Сравниваются список файлов, sha256 собранных exe, версия Bun, `bun.lock`-состояние
  `node_modules`. Расхождения объясняются или чинятся.
- **LMX8.2** `.bat` → тонкие обёртки: `win_x64-bootstrap.bat`, `init-host.bat`,
  `GnauralCore/cli/build_x64.bat`, сборка и бандл воркера. MindWave-части остаются как есть
  (LMX-D8). Verify — полный Windows-verify и AppCore-запуск обоих хостов.
- **LMX8.3** Правила.
  - `AGENTS.md`/`CLAUDE.md`: CI существует (только вручную, не заменяет verify), verify-команды на
    платформах, стенды и запрет на общую папку, закрепление Bun.
  - README рабочего пространства.
  - Указатели в шапках GPR, SPR и FXT (LMX-D10).
- **LMX8.4 PAUSE.** Приёмка.
  - Владелец на «Ubuntu 24.02.2»: бутстрап с нуля, запуск в браузере, открыть и сохранить проект,
    Save As в `/home/…`, воспроизведение — **слышно**, спектрограмма.
  - macOS — по артефактам и журналам CI.
  - Таблица «что доказано чем» (LMX-D12) и что не покрыто.
  - Следующие кандидаты: AppCore на GTK/Cocoa, MindWave без EEG, допуск рендера, если LMX4.5
    его потребовал.

## Риски

- **Объём.** 42 шага в шести репо и двух внешних системах (VirtualBox, GitHub). Защита — критика
  до кода (LMX0.2) и фазы, каждая из которых сама по себе оставляет дерево рабочим. Фазы 1–3 не
  меняют поведения ни одного продукта.
- **Чужой стенд.** Ошибка в драйвере ВМ может откатить снимок kbool. Защита — работа только с
  клоном (LMX-D6) и сверка списка ВМ и снимков kbool до и после каждого шага с драйвером.
- **Общая папка «Ubuntu 24.02.2».** Сборка в `/media/sf_projects` испортит Windows-дерево
  (`node_modules`, `build/`). Запрет записан в LMX-D6 и попадёт в правила (LMX8.3).
- **Публикация SpectrumCore необратима.** Поэтому — аудит истории до публикации и действие
  владельца, а не агента.
- **Windows-путь переписывается** (требование 11). Защита — переключение последним, после паритета
  на чистом клоне (LMX8.1), и `.bat` как обёртки, а не удаление.
- **Числа golden и рендера на другой платформе.** Соблазн «подогнать допуск» — LMX-D13: допуск
  выводится, число утверждает владелец.
- **На macOS никто не слушает.** Звук там не доказуем человеком; LMX-D12 обязывает это сказать.
- **Ресурсы раннеров.** Аудиоустройства на раннерах может не быть; `LMX1.4` замеряет это до того,
  как на него положится хоть один шаг.
- **Сборка FPC на macOS** требует Xcode command line tools (`ld`, `as` из clang). На раннерах они
  есть, на чужом Mac — не обязательно. Для рабочего места это входит в предпосылки `bootstrap.sh`.
- **Gnauralcity-only.** Общие компоненты меняются ради хоста, который один из двух. MindWave
  проверяется на Windows в каждом шаге, где тронут общий код (LMX-D1, LMX-D11).

## Верификация

- `validate-ledger.js` перед каждым docs-коммитом; `validate-qa.js`, если тронут `docs/qa`.
- Windows — полный набор из CLAUDE.md «Verify» в шагах, трогающих общий код (LMX-D11), плюс
  побайтное равенство рендера и бинарей там, где шаг обещает «Windows не меняется».
- Linux — прогоны на `kkmw-ubuntu` после отката к `kkmw-clean` для шагов бутстрапа; вывод в
  evidence. Ручная приёмка — «Ubuntu 24.02.2» (LMX8.4).
- macOS — запуски workflow в CI; ссылка на запуск и итоговые строки — в evidence.
- В каждой приёмке — какое утверждение чем доказано (LMX-D12).
