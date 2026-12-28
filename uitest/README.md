# uitest — автоматическое UI-тестирование (ui-fuzz)

Харнесс фазз- и model-based тестирования приложения через реальный браузер.
План и решения: [docs/ui-fuzz/ui-fuzz-plan.md](../docs/ui-fuzz/ui-fuzz-plan.md).

## Установка (один раз)

```bat
cd MindWaveCore\uitest
..\server\bun.exe install
..\server\bun.exe x playwright install chromium
```

## Запуск

Прогоны идут против **отдельного** экземпляра сервера в песочнице (PORT=3377 или свой порт
сценария, `HK_UITEST_PORT` его переопределяет; `HK_RUNTIME_DIR`/`HK_WRITE_FENCE`/`LOCALAPPDATA` →
временный каталог; готовая песочница — `HK_SANDBOX_DIR`. Имена — GCY-D38, `src/uitest-env.ts`; прежние
`MW_*` с GCY6.1 не читаются — заданное старое имя даёт строку `[host-env] … больше не читается`) — дев-серверы
на 9000/3300 и 9010/3310 не трогаются, реальные данные недоступны для записи. Сервер отдаёт
`server/public` СВОЕГО хоста, поэтому UI хоста должен быть собран (`cd MindWaveCore/ui && bun run build`,
для Gnauralcity — `cd Gnauralcity/ui && bun run build`).

Песочница зелёного прогона удаляется сама. От упавших остаётся последняя на сценарий, всего до 20 ГБ и не дольше
72 ч; `HK_UITEST_KEEP_SANDBOX=1` оставляет песочницу на эти 72 ч при любом исходе (план `docs/sandbox-autoclean`).

**Хост** (GCY5.1–5.2, GCY-D31): песочница поднимает сервер хоста из реестра `hosts.json` — по умолчанию
MindWave, другой — переменной `HK_UITEST_HOST=<id>` (каталог сервера, `bun.exe`, собранный UI, след
`server/var/ui-diag.log`, корень данных, маршрут и префикс ключей вида — его; `src/hosts.ts`). Хост один на
процесс. Раннер ставит переменную каждому тесту из поля `host` его записи в `tests.json` (обязательно у
каждой записи; у юнитов — `mindwave`, там оно ничего не выбирает). С GCY5.2 **аудио-сценарии идут на
`gnauralcity`**; на `mindwave` — дым, ЭЭГ-режимы, архив и replay, оболочка (`smoke`, `sandbox-check` — у него
двойник T-139 на Gnauralcity, `fuzz`, `model-fuzz`, `soak`, warn-полоса, и сценарии, завязанные на вкладки или
сообщения хоста MindWave). Руками сценарий гоняется на хосте своей записи:

```bat
set HK_UITEST_HOST=gnauralcity
node src\sandbox-host-check.ts           # дым: песочница, след, данные и ключи вида — этого хоста
node src\probe-panel-dock.ts             # аудио-сценарий — на хосте своей записи (T-33: gnauralcity)
```

**Код сценария хоста MindWave не называет** (замок в `validate-qa.js`, по коду каталожных тестов и их
модулей; комментарии свободны): ни ключей `mindwave-…`, ни `KKSoundCore`, ни пути `corpus/forest`. Вместо
них: ключ вида — `viewKey("panel-layout")` (в node) или префикс `viewKeyPrefix()` аргументом в
`addInitScript`/`evaluate` (`${aKeyPrefix}panel-…` в коде страницы — модулей uitest она не видит); корень
данных — `sandbox.dataRootDir`, `dataRootOf(dir)`, `projectsRootOf(dir)` (`src/project-dir.ts`); файл
Forest — корпус хоста процесса (`corpusGnauralPath()`, `src/corpus-seed.ts`). Префикс берётся из
`viewKeyPrefix` реестра, а `validate-qa.js` сверяет его с `configureHostKeys({ keyPrefix })` boot-файла
хоста. Маршрут у всех хостов — `/#/audio` (GCY-D21; страж — `server/uitest-hosts.test.ts`), поэтому литерал
`/#/audio` в сценариях законен.

## Корпус — свой на хост

Персистентная песочница на реальном ForestMeditation (`HK_SANDBOX_DIR`; раннер — `node src\corpus-runner.ts
[--profile=full|--only=T-xx,…]`, после каждого корпусного теста откат к посеву). Каталог корпуса объявлен
в `HOST_CORPORA` (`src/hosts.ts`): MindWave — `corpus/forest` (корпус fuzz/model-fuzz/soak), Gnauralcity —
`corpus/gnauralcity-forest` (корпусные аудио-сценарии). Корпуса в git нет; корпусный тест хоста без
объявленного или непосеянного корпуса раннер не запускает. Все скрипты корпуса работают с корпусом хоста
процесса (`HK_UITEST_HOST`).

Долгий прогон (T-05, профиль `full`) — под сторожем памяти: `pwsh -File scripts\mem-guard.ps1 -Only T-05`
(или `-RunProfile full`; WMM-D8). Он сам запускает раннер и в каждом замере пишет в
`artifacts\mem-guard-<время>\mem-guard.log` частную память каждого процесса дерева раннера, воркер спектра
отдельно, commit и свободную память, списки страниц modified/standby и частную память процессов вне дерева
(пять крупнейших по имени). Останавливает только своё дерево — по записанным PID со сверкой времени старта перед
остановкой, никогда по имени — если частная память дерева с воркером выше `-StopOwnGB` (6 ГБ), свободная память
с файловыми страницами дерева ниже `-StopFreeGB` (2 ГБ) или commit выше `-StopCommitPct` (92 %) лимита. Остановка посреди
корпусного теста оставляет корпус не на посеве — после неё `node src\corpus-rollback.ts` хоста (или следующий
прогон: его пре-ролл откатит сам).

Корпус нового хоста сеется **копией посева корпуса другого хоста**, не из папки владельца (её трек давно
другой) и **никогда не junction-ом** (2026-10-14 junction стёр настоящий корпус сквозь себя). Строго по одному:

```bat
node src\corpus-rollback.ts --label=PRE-seed            # источник (mindwave) — сначала к посеву
set HK_UITEST_HOST=gnauralcity
node src\corpus-seed.ts --from-host=mindwave             # копия файлов + проект заводит сервер хоста
node src\corpus-seed-persist.ts --yes --reason="..."     # снимок посева персиста
node src\corpus-warmup.ts                                # прогрев кэшей
node src\corpus-rollback.ts --label=PRE-gnauralcity      # пре-ролл: обязан сойтись (ok=true)
```

`--from-host` отказывает, ничего не трогая, если целевой корпус уже есть, если файл источника не на посеве
(sha ≠ `gnauralSha256`), если в корне его `files/` чужой `.gnaural` или проект разошёлся со списком посева.
Он копирует `files/<Проект>/` побайтно, сверяет копию, пишет в `initial-meta.json` блок `seededFrom`, а
предпосылки персиста (`voiceState`, `mixExcluded`) переносит продуктовым путём: проект заводит настоящий
сервер хоста (`POST /api/projects/open`), сервер гасится по своему PID со сверкой командной строки, секции
дописываются при остановленном сервере. Журнал и кэши не копируются. Пока журнала у корпуса нет (свежий
посев, восстановление), откат не находит его head и жмёт Ctrl+Z до потолка — **пре-ролл длится ~6 минут**
(365 с на посеве Gnauralcity 2026-10-16) и сходится; с первой записью журнала откаты — секунды.

```bat
node src\smoke.ts                        # проверка Playwright
node src\sandbox-check.ts                # проверка изоляции песочницы (fence)
node src\fuzz.ts                         # слой 1: gremlins.js monkey-фазз (90с)
node src\fuzz.ts --seed=12345 --duration=60 --headed --no-preload --selftest
node src\model-fuzz.ts                   # слой 2: fast-check model-based (5 прогонов)
node src\model-fuzz.ts --seed=11 --runs=10 --selftest
node src\soak.ts                         # soak: 10 фазз-прогонов + model-based, сводка
node src\soak.ts --fuzz-runs=15 --fuzz-duration=180 --model-runs=15   # ночной (~60 мин)
```

Soak пишет `artifacts/soak-<ts>/summary.json` со ссылками на отчёты всех прогонов; exit 1,
если хоть один прогон дал находки. Регулярный запуск — руками или планировщиком Windows.

## Сценарный слой (UF4.4)

Детерминированные приёмочные сценарии `src/scenario-<имя>.ts` — последовательность шагов с
PASS/FAIL-проверками (стиль sandbox-check), для автоматизации владельческих чек-листов приёмки.

```bat
node src\scenario-group-step.ts          # чек-лист PGS3.1: групповой шаг ▲/▼, Alt, галочки, undo
```

## AI-слой (UF4.3 / UF4.6)

**Основной путь — через залогиненный Claude Code CLI, ключ не нужен:**

```bat
node src\ai-explore-cli.ts               # sonnet, 40 ходов
node src\ai-explore-cli.ts --model=sonnet --turns=70
```

`ai-explore-cli.ts` поднимает MCP-мост `mcp-browser.ts` (песочница + браузер + инструменты
screenshot/click/type_text/press/wait/report_finding) и отдаёт его агенту `claude -p`. Промпт идёт
через stdin — многострочный `-p <текст>` на Windows режется шеллом.

**Альтернатива — прямой вызов API (нужен ключ):**

```bat
set ANTHROPIC_API_KEY=sk-ant-...
node src\ai-explore.ts                   # Sonnet 5, 30 ходов (~$1-3 с кэшированием)
node src\ai-explore.ts --model=claude-sonnet-5 --turns=50 --headed
```

Агент исследует приложение в песочнице (скриншот → действие → оценка), ищет смысловые аномалии
и пишет их через report_finding в `artifacts/ai-<ts>/report.json` (+скриншоты). Модель по
умолчанию — `claude-sonnet-5` (UF-D10); в контексте держатся последние 3 скриншота.

Оба слоя сами предзагружают фикстуру. В песочницу попадают `uitest/fixtures/*.gnaural`
(литеральные точки — цель правок слоя 2; правки идут в файл и переживают перезагрузку) и
`GnauralCore/examples/*` целыми папками (preparse: .gnaural ссылается на генератор рядом с собой;
правки их точек НЕ персистятся — точки пересоздаются генератором). `--selftest` подсовывает
искусственную ошибку и проверяет, что харнесс её ловит (слой 2 — ещё и минимизирует репро).

Слой 2 (UF4.1) правит baseFreq первой точки через таблицу «Редактор трека» и сверяет значение с
моделью после каждой команды; каждому прогону свойства выдаётся СВОЯ копия фикстуры — журнал undo
персистентен per-файл (journal-first), общий файл заставил бы Ctrl+Z отменять чужие правки.

Артефакты прогона (report.json, скриншоты ошибок) — `artifacts/<timestamp>-seed<seed>/`
(в гит не попадают). Ненулевой exit code = есть находки.

**Раннер — node (v22.18+, нативный запуск .ts), не bun**: применён fallback UF-D2 —
`bun run` на этой машине виснет на `chromium.launch()` (Playwright driver spawn под
bun/Windows), node запускает мгновенно. Зависимости при этом ставит bun
(`..\server\bun.exe install`).
