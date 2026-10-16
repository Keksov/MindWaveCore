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
временный каталог; готовая песочница — `HK_SANDBOX_DIR`. Имена — GCY-D38; прежние `MW_*` читаются
запасными до фазы 6 плана gnauralcity, `src/uitest-env.ts`) — дев-серверы
на 9000/3300 не трогаются, реальные данные недоступны для записи. Сервер отдаёт
`server/public`, поэтому UI должен быть собран (`cd ui && bun run build`).

**Хост** (GCY5.1, GCY-D31): песочница поднимает сервер хоста из реестра `hosts.json` — по умолчанию
MindWave, другой — переменной `HK_UITEST_HOST=<id>` (каталог сервера, `bun.exe`, собранный UI, след
`server/var/ui-diag.log`, корень данных и маршрут — его; `src/hosts.ts`). Раннер ставит её каждому тесту
из поля `host` его записи в `tests.json`. Корпус — свой на хост: `HOST_CORPORA` в `src/hosts.ts`
(MindWave — `corpus/forest`); корпусный тест хоста без корпуса раннер не запускает.

```bat
set HK_UITEST_HOST=gnauralcity
node src\sandbox-host-check.ts           # дым: песочница, след, данные и ключи вида — этого хоста
```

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
