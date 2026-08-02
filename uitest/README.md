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

Прогоны идут против **отдельного** экземпляра сервера в песочнице (PORT=3377,
`MW_RUNTIME_DIR`/`MW_WRITE_FENCE`/`LOCALAPPDATA` → временный каталог) — дев-серверы
на 9000/3300 не трогаются, реальные данные недоступны для записи. Сервер отдаёт
`server/public`, поэтому UI должен быть собран (`cd ui && bun run build`).

```bat
node src\smoke.ts                        # проверка Playwright
node src\fuzz.ts                         # слой 1: gremlins.js monkey-фазз
node src\fuzz.ts --seed=12345 --duration=60
node src\model-fuzz.ts                   # слой 2: fast-check model-based
```

Артефакты прогона (report.json, скриншоты ошибок) — `artifacts/<timestamp>-seed<seed>/`
(в гит не попадают). Ненулевой exit code = есть находки.

**Раннер — node (v22.18+, нативный запуск .ts), не bun**: применён fallback UF-D2 —
`bun run` на этой машине виснет на `chromium.launch()` (Playwright driver spawn под
bun/Windows), node запускает мгновенно. Зависимости при этом ставит bun
(`..\server\bun.exe install`).
