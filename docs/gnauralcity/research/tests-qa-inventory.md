# GCY0.3 — инвентаризация связей тестов, QA-контура и verify с расположением кода

Снимок: MindWaveCore `5403922`, GnauralCore `7ff986f`. Только чтение: ни тестов, ни проб, ни сборок
не запускалось. Пути — от `c:\projects\KKMindWave\`; `файл:строка` — по рабочей копии на момент
снимка (в MindWaveCore были незакоммиченные `docs/gnauralcity/gnauralcity-progress.json`,
`server/app.cfg`, `server/vendor/spectrumcore/win64/manifest.json` — к теме не относятся).

## 0. Неверные утверждения координатора (только они, по правилу 3)

1. **«48 файлов GnauralCore упоминают MindWaveCore»** — неверно по числу и по составу. Строка
   `MindWaveCore` встречается в **54 файлах** GnauralCore: 51 исходник (`server/` 18, `ui/` 33),
   `GnauralCore/README.md` и 2 файла леджера `docs/spectrogram-ui/`. Из 51 исходника **путь к
   хосту в коде (не в комментарии) есть ровно в 7 файлах, и все 7 — тесты**; остальные 44 —
   комментарии. Рантайм-пути на хост в нетестовом коде GnauralCore **нет ни одного** (проверено
   выбором строк без `//`, `*`, `/*` в начале).
2. **«в основном тесты, читающие server.ts, project-store.ts, write-fence.ts, noname-template.ts,
   локали хоста, uitest/src»** — список неполон: тесты читают ещё `MindWaveCore/server/version-log-store.ts`
   (`GnauralCore/ui/composables/qf12-unknown-outcome-callers.test.ts:164`) и `MindWaveCore/ui/src`
   целиком (`GnauralCore/ui/i18n/uitest-labels.test.ts:70`). Слово «в основном» не подтверждается:
   читающих 7 из 51, большинство упоминаний — прозовые ссылки на планы и файлы.
3. **«порт приложения 3300»** (для uitest) — неверно. Песочница uitest поднимает **отдельный**
   сервер на `MW_UITEST_PORT`, по умолчанию **3377** (`MindWaveCore/uitest/src/sandbox.ts:114`), а
   пробы и сценарии держат каждый свой запасной порт 3377…3401 (`probe-f0003-rebase.ts:26`,
   `probe-f0024-journal-lag.ts:51`=3393, `scenario-fsc36-foreign-start-veto.ts:65`=3401 и т.д.;
   `MW_UITEST_PORT` читают 65 мест). 3300 — порт дев-сервера владельца и умолчание самого сервера
   (`MindWaveCore/server/server.ts:2741`), uitest его **не трогает** намеренно (`sandbox.ts:2`,
   `uitest/README.md`, раздел «Запуск»). Литерала 3300 в `uitest/src` нет (только 9000/3300 в
   комментарии `sandbox.ts:2`).
4. Остальное подтвердилось: раннер — node (`uitest/package.json`: все скрипты `node src/…`),
   песочница — `MW_RUNTIME_DIR` и `MW_WRITE_FENCE` (`sandbox.ts:155-156`). Уточнение: к ним
   добавлены `PORT`, `LOCALAPPDATA`, `NO_PROXY` (`sandbox.ts:154,157,158`) и внешние `MW_SANDBOX_DIR`
   (корпус) / `MW_UITEST_PORT`.
5. Гипотеза «validate-qa сверяет строку verify в AGENTS.md» — верна лишь отчасти: сверяется
   **только сужение** (`bun test <папка>` внутри шага, чей `bun test` без пути; `validate-qa.js:362-377`,
   плюс то же для `cmd` в tests.json, `:380-398`). Полнота перечня репо/наборов в тексте
   AGENTS.md/CLAUDE.md **не сверяется никем** — добавление HostKitCore в процедуру в тексте не
   проверит ни один замок.

## A. GnauralCore/** и BodyMonitorCore/** → MindWaveCore

Классы: (1) тест читает исходник/данные хоста по пути; (2) рантайм-путь; (3) комментарий/проза.
Все 7 читающих файлов лежат в `GnauralCore/ui/` и идут в `bun test ui server` (шаг `gnaural-tests`).

### A1. Тесты, читающие хост по пути (класс 1) — 7 файлов

| Файл (GnauralCore) | Строка | Что читает | Что проверяет | Если файл исчез/переехал |
|---|---|---|---|---|
| `ui/settings/project-settings-failure.test.ts` | 67, 68, 205 | `MindWaveCore/server/server.ts`, `write-fence.ts`, `project-store.ts` | фразы отказов ручки project-settings в клиенте == дословно в исходнике сервера (`projectSettingsRoute()` режет `server.ts` от `segments[1] === "project-settings"` до `"new-project-defaults"`, :84-86; `:172` сверяет текст из `write-fence.ts`) | **красное**: `readSource` бросает «исходник не прочитан» (:72-78, коммент «Отказ, а не пропуск»). Но если файл остался, а маркер-якорь `segments[1] === "project-settings"` уехал вместе с маршрутом — тоже красное (:86 «разметка сервера сменилась») |
| `ui/settings/new-project-sync-banner.test.ts` | 30, 31 (чтение :205-206) | `MindWaveCore/server/noname-template.ts`, `server.ts` | фраза плашки == текст отказа `new-project defaults:` в `noname-template.ts` и маршрут в `server.ts` | **красное**: голый `readFileSync` без проверки существования (ENOENT на :205) |
| `ui/composables/qf13-open-retry-voice-state.test.ts` | 485 | `MindWaveCore/server/project-store.ts` | `store.includes('cannot be read — no access (')` — фраза сервера | **красное** (ENOENT; при перемещении текста — `toBe(true)` падает) |
| `ui/composables/request-failure-notice.test.ts` | 377 | `MindWaveCore/server/project-store.ts` | `new ProjectStoreError(404, "Source file not found")` на месте | **красное** (то же) |
| `ui/composables/qf12-unknown-outcome-callers.test.ts` | 164 | `MindWaveCore/server/version-log-store.ts` | тело `deleteBranch(` содержит `throw new VersionLogError(404, …)` | **красное** (ENOENT; при смене формы кода — `toContain` падает). `indexOf` без проверки на -1: при отсутствии метода срез от `-1` даёт мусор → ложный красный, не тихий пропуск |
| `ui/i18n/key-references.test.ts` | 42 (чтение :50-58) | `MindWaveCore/ui/src/i18n/locales/{ru,en}.json` | ссылки `t('…')` резолвятся в локалях модуля **склеенных с хостовыми** (ключ `panel.tracksArea`, :31 `HOST_OWNED_KEY`) | **красное**: «локали хоста не прочитаны … это отказ, а не пропуск» (:52-56). **Риск тихой зелени**: если `panel.*` переедут в HostKitCore, а в MindWave останется любой старый `locales/*.json`, замок читает уже не тот хост и продолжает зеленеть на устаревшем срезе |
| `ui/i18n/uitest-labels.test.ts` | 70, 71, 74 (WORKSPACE_ROOT :68) | `MindWaveCore/ui/src/**/*.vue` (привязки `:aria-label`), его локали, **`MindWaveCore/uitest/src/**/*.ts`** | каждый `aria-label="…"`-литерал селектора uitest — живая подпись `:aria-label` | **красное**: бросает при отсутствии локалей (:105-108) и uitest (`readUitestFiles`, :170-177). **Дрейф**: `@panel`-разметка (`ui/src/components/panel/*.vue`) уйдёт из просканированного `HOST_UI_SRC` в HostKitCore → допустимое множество подписей сузится, литерал панельной кнопки в uitest станет «мёртвой подписью» — ложный красный. Обратная сторона: аудио-сценарии на Gnauralcity по-прежнему лежат в `MindWaveCore/uitest/src` (GCY-D10), путь `UITEST_SRC` не меняется |

### A2. Рантайм-пути на хост (класс 2)

Нет. Единственные «живые» связи GnauralCore → хост не через строку `MindWaveCore`:
- `GnauralCore/node_modules` — **ручная junction на `MindWaveCore/server/node_modules`** (`ls -la`:
  `GnauralCore/node_modules -> /c/projects/KKMindWave/MindWaveCore/server/node_modules`); её
  использует `GnauralCore/server/gnaural-editor-store.ts` (`fast-xml-parser`) и все `bun test` там.
  Прямо названа нерабочей на чистой машине в `MindWaveCore/ui/tsconfig.test.json:16`. После переезда
  аудио-сервера в `GnauralCore/server` зависимость `fast-xml-parser` (сейчас
  `MindWaveCore/server/package.json`) должна получить свой `package.json`/`bun.lock` в GnauralCore.
- У `GnauralCore/server` вообще нет `package.json`/`tsconfig` (проверено `ls`); у `GnauralCore/ui`
  есть (`GnauralCore/ui/package.json`).
- `@protocol` в GnauralCore — только `import type` (стирается `bun test`); runtime-импорты
  протокола идут относительно `../../SharedPasCore/ts/protocol` (`ui/fs-browser-api.ts:14`,
  `ui/stores/fs-browser-create-folder.test.ts:24`, `server/protocol.ts:1`). `@panel/use-panel-window`
  импортируют 12 сторов (`ui/stores/*-panel.ts`, напр. `point-inspector-panel.ts:6`) — рантайм-алиас
  хоста, в тестах GnauralCore не разрешается (тесты их не грузят). Алиас хоста: `MindWaveCore/ui/quasar.config.ts:35`,
  `MindWaveCore/ui/tsconfig.json` (paths `@panel/*`, `@tooltip/*`).

### A3. Комментарии и проза (класс 3) — 44 исходника + README + 2 леджера

`GnauralCore/server` (12): `gnaural-audio-locks.ts:1`, `gnaural-bun-stdin-transport.test.ts:1`,
`gnaural-audible-scope.ts:46,154`, `gnaural-audible-scope.test.ts:135`, `gnaural-fallback-duration.ts:4,216`,
`gnaural-fake-engine.ts:10,12,84`, `gnaural-schedule-refs.ts:89`, `gnaural-start-cancel.test.ts:1,39`,
`gnaural-stdin-batch.test.ts:1`, `gnaural-stdin-latency.test.ts:1`, `gnaural-stop-refusal.test.ts:1`,
`gnaural-stop-start-window.test.ts:1,55,128`, `probe-stdin-poll-band.ts:7`, `spectrogram-audio-source.ts:88,105`,
`spectrogram-audio-source.test.ts:106,496`, `spectrogram-session.ts:66` (NUL, `rg --text`), `stale-render-temps.ts:21`.
`GnauralCore/ui` (32): `audio-api.ts:170`, `audio-api.test.ts:4`, `project-api.ts:59,295`,
`request-idempotency.test.ts:64`, `settings/project-settings-failure.ts:8,83`, `composables/*`
(`noname-template.ts:5,22,32,68,174`, `project-name-rules.ts:70,87,355,508`, `project-new-rules.ts:70,175`, …),
`stores/fs-browser-create-folder.test.ts:8,79`, `i18n/*` (комментарии рядом с читающим кодом выше).
Особо: **`composables/noname-template.ts:5,32`** — комментарий говорит, что `MindWaveCore/server/noname-template.ts`
«ре-экспортирует» этот файл: серверная половина уже тянет `GnauralCore/ui` (направление
хост → компонент), при переезде `noname-template.ts` в GnauralCore/server путь ре-экспорта меняется.
`GnauralCore/README.md:15` — ссылка `../MindWaveCore/server/RUNTIME_JSONL_SCHEMA.md` (живая относительная
ссылка в документации); `:22,26` — проза.
`GnauralCore/docs/spectrogram-ui/spectrogram-ui-progress.json` (4 строки, напр. `:94,99`) и
`spectrogram-ui-plan.md:25,28,44` — **история**, назван `MindWaveCore/server/ui-ws-handler.ts`.

### A4. BodyMonitorCore → MindWaveCore

3 файла, только проза: `BodyMonitorCore/README.md:15,26`, `BodyMonitorCore/ui/pages/MonitoringPage.vue:696`
(комментарий «план file-selection-command, MindWaveCore/docs»). Рантайм/тест-связей нет.

## B. MindWaveCore → GnauralCore (тесты)

В `MindWaveCore/ui/**` ни один тест не ссылается на GnauralCore (4 теста — все про `panel`/`tooltip`:
`ui/src/components/panel/{layout-model,use-panel-bridge,use-panel-layout}.test.ts`,
`ui/src/components/tooltip/tooltip-place.test.ts`; они переедут с `@panel`/`@tooltip` в HostKitCore).
В `MindWaveCore/server/` 18 тестовых файлов; связи с GnauralCore:

| Тест | Строки | Что тянет из GnauralCore | При переезде самого теста / его цели |
|---|---|---|---|
| `server/new-project-defaults.test.ts` | 32, 33 | `server/gnaural-fallback-duration`, `server/gnaural-path` (`resolveGnauralExecutablePath`) | импорты становятся `./…`; **живой exe**: `describe.if(HAS_EXE)` (:36, :238) — **тихий пропуск**, если `Gnaural.exe` нет |
| `server/noname-template.test.ts` | 38-40, 47 | `ui/composables/gtrack-model`, `gtrack-xml`, `server/gnaural-path`, `ui/composables/noname-template` | то же; `describe.if(HAS_EXE)` (:50, :170) — тихий пропуск без exe |
| `server/project-store.test.ts` | 38, 43, 44, 46, **1202** | `ui/composables/gtrack-xml`, `ui/project-api`, `project-name-rules`, `write-retry` + **жёстко прописанный путь к exe** `resolve(import.meta.dir, "..", "..", "GnauralCore", "cli", "build", "x64", "Gnaural.exe")` | `describe.if(HAS_NONAME_EXE)` (:1203, :1210, :1598, :1957) — **тихий пропуск** трёх блоков; если файл переедет в `GnauralCore/server`, константа `"..", "..", "GnauralCore"` даст `GnauralCore/GnauralCore/cli/…`, `existsSync` = false, блоки молча пропустятся (счётчик `skip` вырастет, красного не будет). Лучше `resolveGnauralExecutablePath()` как в двух предыдущих |
| `server/version-log-conformance.test.ts` | 15, 20, 27 | `ui/composables/gtrack-model`, `undo-log-adoption`, `undo-branch-merge` | импорты упрощаются; красное при ошибке пути (статический import) |
| `server/full-export-end-rule.test.ts` | 30; **34** | `server/gnaural-fallback-duration`; **читает исходник** `join(import.meta.dir, "server.ts")` и вырезает `const renderGnauralAudioFile = async (` + `discriminator: [...]` | функция `renderGnauralAudioFile` уезжает из `server.ts` вместе с аудио-частью → красное «server.ts: renderGnauralAudioFile not found» (:41 бросает). Не тихо |
| `server/audio-start-cancel.test.ts` | 28, 31, 34 | `createGnauralSession` из `GnauralCore/server` (индекс), файлы `BodyMonitorCore/server/etc/{alpha-relaxation,sleep-drowse}.gnaural` | тест про **стык хоста и сессии** (`handleUiMessage` + `prepareAlpha/SleepSchedule`, :3-8) — место за MindWave (ЭЭГ-режимы, GCY-D5), либо остаётся как есть |
| `server/replay-temp-cleanup.test.ts` | 29; 120 | `GnauralCore/server/gnaural-fake-engine`; `BodyMonitorCore/server/etc/alpha-relaxation.gnaural` | реплей/архив — остаётся на MindWave |
| `server/uitest-project-dir.test.ts` | — (не GnauralCore) | `import ... "../uitest/src/project-dir.ts"` (:54), `UITEST_SRC = ../uitest/src` (:57), читает `uitest/src/*.ts` (:177) | **если `project-store.ts` переедет в `GnauralCore/server`, а тест поедет следом, он станет импортировать `MindWaveCore/uitest` из компонента** — обратная зависимость (D14 запрещает «импорт хоста из компонента»). Решение: тест остаётся на MindWave (импорт `GnauralCore/server/project-store` из хоста легален через публичный API), либо копия `project-dir.ts` уходит |
| `server/project-voice-state.test.ts` | 107 (коммент) | — | только проза |
| `audio-cache-key`, `audio-cache-manifest`, `fs-browser-local`, `fs-browser-server`, `version-log-{store,crash,fuzz,gc}`, `write-fence` | — | нет импортов GnauralCore (проверено) | `fs-browser-server.test.ts:13` импортирует `./protocol` (`MindWaveCore/server/protocol.ts`; в GnauralCore свой `server/protocol.ts:1`) |

Важно по прогону: `MindWaveCore/server` гоняется **скриптом** `bun run test` с `NO_PROXY=localhost,127.0.0.1,::1`
(`MindWaveCore/server/package.json`, `test`); шаг же GnauralCore — голый `bun test ui server`
(`verify-steps.ts:67`), **без `NO_PROXY`**. Тесты `fs-browser-server`/`fs-browser-local` при переезде в
`GnauralCore/server` попадут под шаг без `NO_PROXY` → 502 (F-0012, CLAUDE.md «Verify»). Нужен `env`
шага или скрипт `test` в GnauralCore/server — `validate-qa.js:222-237` разберёт `bun run test` через
`package.json` рабочей папки шага, но `GnauralCore/server/package.json` не существует.
Также: `MindWaveCore/server/tsconfig.json` (`include` — свой каталог + `../../BodyMonitorCore/server/**` +
`../../GnauralCore/server/**`, `paths` `fast-xml-parser`/`@protocol`) — единая программа typecheck.

## C. MindWaveCore/uitest

**Раннер.** node ≥ 22 со strip-types (`uitest/package.json` — `node src/X.ts`; README «Раннер — node, не bun»);
зависимости ставит bun. В `uitest/src` 146 файлов; `startSandboxServer` вызывают 123.

**Как запускается приложение (всё в `src/sandbox.ts`):**
- `:17-18` `uitestDir`; `serverDir = ../server` (т.е. `MindWaveCore/server`) — **единственная привязка
  раннера к хосту**; `:19` `examplesDir = ../../GnauralCore/examples`; `:20` фикстуры `uitest/fixtures`.
- `:114` порт `MW_UITEST_PORT ?? 3377`; `:116` проверка `server/public/index.html` (UI должен быть собран
  `bun run build` в `MindWaveCore/ui`); `:120` порт свободен.
- `:129-137` `MW_SANDBOX_DIR` побеждает любой `sandboxDir` сценария (корпус); иначе
  `%TEMP%/mindwave-uitest/sbx-<ts>-<pid>`; внутри `runtime/`, `localappdata/`, `files/`, `server.log`.
- `:150-163` сервер = `spawn(serverDir/bun.exe, ["run","server.ts"], { cwd: serverDir, env: {...process.env,
  PORT, MW_RUNTIME_DIR=<sbx>/runtime, MW_WRITE_FENCE=<sbx>/files, LOCALAPPDATA=<sbx>/localappdata,
  NO_PROXY } })`; ожидание готовности — `GET /` до 30 с (:170-185); остановка `taskkill /T /F` (:189).
- Читает эти переменные только `MindWaveCore/server/server.ts`: `MW_RUNTIME_DIR` :66 (archiveStore,
  gnauralEditorStore, session), `MW_WRITE_FENCE` :132 → `createProjectStore({writeFenceRoot})`, `PORT` :2736,
  `MW_IDLE_TIMEOUT_SEC` :215, `MW_DEV` :72, `MW_UI_ONLY` :216. В `GnauralCore`, `BodyMonitorCore`,
  `SharedPasCore`, `SpectrumCore` переменных `MW_*` в коде нет (только в комментариях/тестах: `write-fence.ts:79`,
  `fs-browser-local.ts:188,336`, `project-store.ts:794`, `replay-audio-control.ts:31`).
- Остальные env-переменные uitest: `MW_VUE_WARN` (`warn-lane.ts:40`, `console-gate.ts:31`), `MW_FOREST_DIR`
  (`probe-f0038-lane-mute-forest.ts:33`), `MW_GNAURAL_EXE` (`probe-schedule-refs-render.ts:20`),
  `UITEST_ARTIFACT_DIR`, `MW_IDLE_TIMEOUT_SEC` (наследуется), `MW_PROJECT_TRACE`.
- Прямой запуск сервера мимо `sandbox.ts`: `probe-lc12-foreign-status.ts:247`, `probe-rtc32-shutdown-temp.ts:123`
  (+ ещё `ai-explore-cli.ts`, `corpus-runner.ts`, `night-run.ts`, `soak.ts`, `warn-lane.ts` — спавнят процессы,
  но не сервер приложения).
- URL страниц: 143 вызова `goto(…/#/audio)` (122 `sandbox.baseUrl`, 13 `stand.baseUrl`, 5 `base`, 1 прокси
  `probe…:${proxyPort}`), 1 `#/monitoring` (`probe-lc14b-error-visibility-and-queue.ts:184`), `fuzz.ts:32`
  (`--route` по умолчанию `#/audio`). **Главное окно Gnauralcity = содержимое вкладки «Аудио» без
  вкладок (GCY-D6) — маршрут будет другим** → 143 литерала.
- `app-driver.ts:57-61`: корень `#q-app`, Pinia через `__vue_app__.config.globalProperties.$pinia._s.get("audio")`,
  `selectExternalPath` (:42, :88) — завязан на id стора `audio` (GnauralCore) и корень Quasar (36 файлов
  упоминают `#q-app`, 34 — `_s.get(…)`).

**`server/var` и логи.** `MindWaveCore/server/ui-diag-log.ts:12` и `undo-log-perf-log.ts:12` пишут в
`join(import.meta.dir, "var")` — **каталог модуля, а не `MW_RUNTIME_DIR`**; поэтому песочница uitest
делит `MindWaveCore/server/var` с владельцем (AGENTS.md п.7, строки 91-97). Читателей `server/var/ui-diag.log`
в `uitest/src` — **22 файла** (`corpus-runner.ts:42`, `corpus-warmup.ts:23`, `probe-f0003-{rebase,branch,tripwire,repro}.ts`
по `…/server/var/ui-diag.log`, `probe-render-concurrency.ts:31`, `probe-two-clients.ts:33`, `scenario-sound-ready-after-edit.ts:44`,
`scenario-spectrum-restart-corpus.ts:39` …). **При переезде `ui-diag-log.ts` в `GnauralCore/server`/HostKitCore
`import.meta.dir` сменится и лог уйдёт в другой `var/`; читатели в uitest молча увидят старый/пустой файл**:
`sliceUiDiag` (`corpus-runner.ts:129-130`) при отсутствии файла просто `return` — тихая потеря
трассы, а не красное. Самый тихий класс.

**Корпус.** `uitest/corpus/forest` (gitignored, `uitest/.gitignore`: `corpus/`, `artifacts/`) — `files/`,
`localappdata/KKSoundCore/…`, `runtime/`, `server.log`, `initial-meta.json`, `seed-persist/`. Сидится из
`d:\bin\Presets\Mindstates\ForestMeditation` (`corpus-seed.ts:24`); `corpus-runner.ts:196` ставит
`MW_SANDBOX_DIR=corpusDir`; откат — `corpus-rollback.ts`; профиль и `corpusSafe` читаются из
`docs/qa/tests.json` (`corpus-runner.ts:41`; 51 тест помечен `corpusSafe:false`). **Корень данных
`KKSoundCore` зашит в 17 файлов** (`corpus-seed.ts:138`, `corpus-rollback.ts:54,189`, `project-dir.ts:38`,
`scenario-shadow-identity.ts:46`, `probe-sm0-edges.ts:44`, …) — для хоста с другим корнем нужен параметр.
Корпус — один (`forest`), привязан к корню MindWave; для Gnauralcity нужен свой посев (в `corpus-seed.ts`
каталог не параметризован: `corpusDir = uitest/corpus/forest`, :21).

**Что параметризовать, чтобы те же сценарии шли против другого хоста на другом порту**
(перечисление, не решение):
1. `serverDir` (`sandbox.ts:18`) — папка хоста: откуда `bun.exe`, `server.ts`, `public/`, `var/`
   (используют 22 читателя лога + `console-gate.ts:33` + `warn-lane.ts:19-20` + `scenario-idle-write-loss.ts:55`).
2. Порт: умолчание 3377 + ~25 собственных умолчаний 3377…3401 по скриптам (подмена хоста по тому же
   `MW_UITEST_PORT` уже работает, но «параллельный прогон двух хостов» потребует разведения).
3. Имена переменных песочницы (`MW_RUNTIME_DIR`, `MW_WRITE_FENCE`, `MW_UITEST_PORT`, `MW_SANDBOX_DIR`) —
   по GCY-D19 станут нейтральными; затронуты `sandbox.ts:155-156`, `sandbox-check.ts`, 106 упоминаний
   `MW_SANDBOX_DIR` и 75 `MW_UITEST_PORT` в `uitest/src`.
4. Корень данных `KKSoundCore` (17 файлов) и `LOCALAPPDATA`-подмена (`sandbox.ts:157`).
5. Маршрут главного окна `/#/audio` (143 места) и готовность приложения (`app-driver.ts`: `#q-app`, стор `audio`).
6. Корпус `uitest/corpus/forest` и `initial-meta.json` — по корпусу на хост.
7. Выбор хоста в `tests.json`: поля `host`/целей в записи нет (`cmd` у 69 из 77 не-юнитов — просто
   `node src/X.ts`); корпусный раннер читает профиль целиком, не различая хосты (`corpus-runner.ts:79-90`).
8. Место `ui-diag.log` — решается при переносе `ui-diag-log.ts` (см. выше).

**Не-аудио (место остаётся на MindWave):**
- Реплей/архив: `scenario-f0044-replay-temp-leak.ts` (T-85), `probe-rtc32-shutdown-temp.ts`,
  `lc12-seed-replay-session.ts` (импорт `../../server/log-db`, `bun:sqlite`, :19), `probe-lc12-foreign-status.ts`
  (маршруты ЭЭГ-режимов и реплея, :18-21).
- BodyMonitor/мониторинг: `probe-lc14b-error-visibility-and-queue.ts` (`#/monitoring` :184, `bodymonitor_error`),
  `probe-lc14-probe-costs.ts`, `probe-lc31a-ui-echo.ts` (`bodymonitor_error` :419-425).
- Оболочка MindWave: `model-fuzz.ts:39-44` (`SHELL_TABS` — АУДИО/ЛОГ/АРХИВ/НАСТРОЙКИ; T-02);
  `fuzz.ts` (gremlins по маршруту, T-01), `smoke.ts` (T-06, Playwright).
- Дым песочницы `sandbox-check.ts` (T-07): бьёт по `/api/audio/editor*`, `/api/projects/{open,copy,rename}`,
  `/api/fs/*`, `/api/project-settings` — **ручки аудио-домена, которые переезжают в GnauralCore/server**,
  но проверяется «связка в `server.ts`» (комментарий `sandbox-check.ts:2-3` и блок (4)) → сценарий-кандидат
  на оба хоста.
- Ведётся и граница: ws-часы живости (LC-серия T-76…T-83, `probe-lc3x-*`, `scenario-f0049/f0050`) — ws-канал это
  HostKit, но сценарии играют звук; решать на GCY0.3.

## D. verify-steps.ts, night-run.ts, validate-qa.js

**`uitest/src/verify-steps.ts`** (чистый модуль, импортируют `night-run.ts` и `validate-qa.js`).
- Корни: `uitestDir` (:16), `mindWaveDir = uitestDir/..` (:17), `workspaceDir` (:18), `spectrumScriptsDir`
  (:19) — всё считается от MindWaveCore; путей к HostKitCore/Gnauralcity нет.
- `verifySteps` (:36-68): `qa-validate` (workspace, `bun run validate-qa.js MindWaveCore/docs/qa`),
  `ui-typecheck` (fatal) и `ui-typecheck-tests`, `ui-build` (fatal) — только `MindWaveCore/ui`; `ui-tests`
  (`bun test` без пути, `MindWaveCore/ui`); `server-typecheck`, `server-tests` (`bun run test`) — только
  `MindWaveCore/server`; `gnaural-tests` (`GnauralCore`, `bun test ui server`, `env: GNAURAL_AUDIO_TESTS=1`, :67).
- **BodyMonitorCore, SharedPasCore, VendorsCore, SpectrumCore-bun шагов не имеют; тестов `*.test.ts`
  в них 0** (проверено `find`), поэтому validate-qa не краснеет.
- `spectrumSteps` (:81-87) — 5 pwsh-суит, `locks: [T-90,T-91,T-94,T-95,T-96]`.
- **Шага «сборка всех хостов» нет.** Есть единственный `ui-build` — MindWaveCore/ui.

**`uitest/src/night-run.ts`**: `steps = [...verifySteps, ...plannedSpectrum, uiStep]` (:56); `uiStep` —
`corpus-runner.ts --profile=` (:36-43); `testsJsonPath = mindWaveDir/docs/qa/tests.json` (:27). Хоста
нет в параметрах (`--profile`, `--only`, `--no-verify`, `--dry`). Для сборки всех хостов достаточно
добавить шаги в `verifySteps`, но порядок/фатальность (ui-build fatal) придётся решать.

**`c:\projects\KKMindWave\validate-qa.js`** (768 строк). Что сверяет, с привязками:
- `:20` `repoRoot = <dir>/../..` = `MindWaveCore`; `:80` `tests[].file` существует относительно него
  (`../GnauralCore/…`, `server/…`, `ui/…`, `uitest/…`); `:705` то же для `plan`.
- `:153` шаги импортируются из `MindWaveCore/uitest/src/verify-steps.ts` (жёстко).
- `:118-140` профили `fast ⊆ full ⊆ night`, неперечисленный не-unit тест — красное (QS-D1).
- `:170-190` юнит не-`bun` обязан быть в `locks:` шага (F-0059).
- **`:203-335` «каждый тестовый файл воркспейса исполняется»**: репо ищутся **на диске** — каждый каталог
  рабочего пространства с `.git` (+ корень) (`:285-289`), список тестов — `git ls-files --cached --others`
  (`:300`); покрытие выводится из шагов: `bun test` без пути = вся `cwd` шага, `bun test a b` = поддеревья,
  `bun run test` — через `package.json` в `cwd` шага (`:222-250`, цепочка режется по `&&`, `cd` в скрипте = отказ).
  **Новые HostKitCore/Gnauralcity подхватятся сами; их тесты без шага → красное «test file run by nothing»
  (:317-326).** Это ровно тот сигнал, что нужен, но чинится он правкой `verify-steps.ts`.
- `:258-326` звуковой замок: `AUDIO_LOCKS_ENV` импортируется из жёстко прописанного
  `GnauralCore/server/gnaural-audio-locks.ts`; любой тест-файл, импортирующий `gnaural-audio-locks`,
  обязан быть под шагом с `GNAURAL_AUDIO_TESTS=1` (`:316-321`).
- `:343-398` правила-тексты `AGENTS.md`/`CLAUDE.md` и `cmd` в tests.json не должны предписывать `bun test <папка>`
  внутри шага, который идёт без пути (F-0065). Сверяется **только сужение**.
- **`:418-690` типизация (F-0066, F-0089), жёстко от MindWaveCore:** `uiDir = repoRoot/ui` (:422),
  `serverDir = repoRoot/server` (:423), TypeScript из `MindWaveCore/ui/node_modules/typescript` (:428),
  `uiTrees` выводятся из `include` `MindWaveCore/ui/tsconfig.json` (:599-613) — **только эти деревья обязаны
  попасть в программу `typecheck:tests`**; серверные `.ts` каждого репо (`^server/…`, :210) обязаны быть в
  программе `bun run typecheck` **`MindWaveCore/server`** (`:649` подсказка про `MindWaveCore/server/tsconfig.json`).
  Следствия для HostKitCore/Gnauralcity:
  - `HostKitCore/server/**` и `Gnauralcity/server/**` автоматически попадут в обязательные —
    красное, пока `MindWaveCore/server/tsconfig.json:30-34` (`include` из трёх репо) не расширен;
  - **`HostKitCore/ui/**/*.test.ts`, `Gnauralcity/ui/**/*.test.ts` НЕ появятся в обязательных**: `uiTrees`
    — это каталоги из `include` одного tsconfig хоста MindWave; переехавшие в HostKitCore тесты `panel`/`tooltip`
    молча выпадут из проверки типов, если их не добавить в `include` `MindWaveCore/ui/tsconfig.json` и
    `tsconfig.test.json:24-26` (там сейчас `GnauralCore/ui/**` и `BodyMonitorCore/ui/**`). **Дыра.**
  - Собственный `vue-tsc` у Gnauralcity/ui (отдельный хост, отдельный tsconfig) валидатор не видит вообще.
- Сверка текстов процедуры: **нет**. В тексте AGENTS.md п.6-6b / CLAUDE.md «Verify» перечень наборов и репо
  ведётся руками.

**Что менять, чтобы вошли HostKitCore, Gnauralcity и «сборка всех хостов»** (список мест):
1. `verify-steps.ts`: шаги `typecheck`/`build`/`bun test` для HostKitCore/ui, Gnauralcity/ui (+ их `server`);
   шаг сборки каждого зарегистрированного хоста (GCY-D19) — реестр хостов должен быть **данными**, которые читают
   и раннер, и валидатор (по образцу `verifySteps`); `gnaural-tests` — получить `NO_PROXY` (см. B).
2. `validate-qa.js`: (а) `:422-423` `uiDir`/`serverDir` зашиты на MindWaveCore — типовое покрытие тестов UI для
   каждого хоста реестра; (б) `:210` + `:649` — программа typecheck сервера одна и лежит в `MindWaveCore/server`;
   (в) новая проверка «каждый хост из реестра имеет шаг сборки в `verifySteps`» (сейчас её нет);
   (г) `:258` путь `gnaural-audio-locks.ts` остаётся в GnauralCore — не меняется.
3. `MindWaveCore/server/tsconfig.json:30-34` — `include` на `../../HostKitCore/server/**`, `../../Gnauralcity/server/**`
   (если у Gnauralcity есть `server/` с `.ts`).
4. `workspace-repos.txt` (строки: MindWaveCore, BodyMonitorCore, GnauralCore, SharedPasCore, VendorsCore; **SpectrumCore в нём
   уже нет** — файл неполон) + `clone-workspace.bat`/`win_x64-bootstrap.bat`/`pull`/`push`.
5. Тексты правил (раздел F).

## E. `docs/qa/tests.json` и `findings.json` — объём «путей в истории»

(Подсчёт скриптом по всем строкам записей, включая вложенные; имена файлов — по списку переезжающих модулей
`project-store`, `version-log-store`, `fs-browser-*`, `audio-cache-*`, `noname-template`, `schedule-shadow`,
`project-voice-state`, `write-fence`, `local-name-rule`, `ui-diag-log`, `undo-log-perf-log`, `server`(`server.ts`),
`replay-audio-control`, `ui-ws-handler`, `app-ws-handler`.)

- `tests.json` — 135 записей. Поле **`file`** у 7 записей указывает на переезжающие файлы **без префикса репо**
  (относительно MindWaveCore): T-20 и T-114 и T-125 → `server/project-store.test.ts`, T-21 →
  `server/version-log-conformance.test.ts`, T-69 → `server/audio-start-cancel.test.ts`, T-86 → `server/replay-temp-cleanup.test.ts`,
  T-126 → `server/write-fence.test.ts`; T-41 → `ui/src/components/panel/layout-model.test.ts` (в HostKitCore).
  **`validate-qa.js:80` проверяет существование `file` (`state != removed`) → красное сразу после переноса**, это 8 записей.
  Поле `cmd` с `MindWaveCore/server` / `cd MindWaveCore/server && bun run test`: T-21, T-69, T-86, T-114, T-125, T-126 (6). Упоминание
  переезжающего `.ts` по имени в тексте любых полей: 9 записей (18 вхождений). Ссылки на `MindWaveCore/ui/…` в тексте: 2.
  Состав каталога: 77 не-юнитов (72 scenario, 2 smoke, 2 fuzz, 1 model; все `uitest/src/…`) и 58 юнитов (50 с файлом
  `../GnauralCore/…`/`../SpectrumCore/…`/`../validate-qa.js`, 7 `server/…`, 1 `ui/…`). Красными после переноса станут только те из 8,
  чьи файлы действительно переедут (T-86 и T-69 — реплей/ЭЭГ-стык — могут остаться на MindWave).
  Записи `cmd` у uitest-тестов хоста не называют (`node src/X.ts`).
- `findings.json` — 89 записей. Явный префикс `MindWaveCore/server/…` — в 15 записях (21 вхождение, 11 разных путей);
  `MindWaveCore/ui/…` — в 5 (11 вхождений). По имени переезжающего файла (с префиксом или без): **20 записей, 51 вхождение**
  (`project-store` 7 записей, `server.ts` 6, `ui-ws-handler` 4, `fs-browser-server` 3, остальные по 1). Поле `plan` (проверяется
  `validate-qa.js:705` на существование) — пути к планам `docs/…`, они не переезжают.
- Соседние файлы того же контура: `qa-knowledge.md` — 13 вхождений переезжающих имён, 9 `MindWaveCore/server`;
  `runs.json` — 7 и 15; **всего в `MindWaveCore/docs`** (109 записей верхнего уровня): `MindWaveCore/server` встречается
  в **157 файлах (596 вхождений)**, `MindWaveCore/ui` — в 186 файлах. Это порядок объёма «пути в истории» (риск плана).

## F. Процедура verify: `CLAUDE.md` и `AGENTS.md` — что затронет переезд

`CLAUDE.md` (раздел «Verify», строки 42-67; раскладка 14-20):
- `:16` «MindWaveCore — the host: Bun server (`server/`) …» и `:17-18` «GnauralCore — … plus its FPC `cli/` and `server/`» —
  описание ролей репо.
- `:44-51` `MindWaveCore/ui`: `bun run typecheck`, `bun run build`, `bun test` без пути.
- `:52-60` `MindWaveCore/server`: `bun run test` (**перечень: version-log-store, project-store, кэш-манифест, fs-browser — все
  уезжают в GnauralCore**), `bun run typecheck` (программа из трёх репо).
- `:61-62` `GnauralCore` — `bun test ui server`; `:63-66` SpectrumCore. `:24` артефакты `server/var/`, `server/AppCore.*`,
  `server/app.cfg`, `server/public`.
`AGENTS.md`:
- `:23` ссылка на `voiceMuteFingerprint` в `MindWaveCore/server/server.ts`; `:39,:195` команды валидаторов запускаются
  `MindWaveCore/server/bun.exe run ../validate-…` (bun.exe остаётся в MindWaveCore/server — зависимость хоста).
- `:91-97` п.7 «Агент … `bun test` точечно; полные наборы гоняет координатор по одному» — про `server/var`, порты, звук.
- `:185-210` QA-контур: `uitest/` в MindWaveCore, п.4 песочница `MW_WRITE_FENCE`/`MW_RUNTIME_DIR` (**нейтральные имена GCY-D19**).
- `:215-255` **п.6** — главный: «помимо `GnauralCore` → `bun test ui server`, гоняем `MindWaveCore/server` → `bun run test`
  (скриптом, `NO_PROXY`)»; `MindWaveCore/ui` → `bun test` без пути; `node src/probe-panel-dock.ts` (:237-238; проба панельного дока,
  переезжает с `@panel`); SpectrumCore условно; общее правило `locks:` (:251-252).
- `:256-272` **п.6а** — состав проверки ШАГА: «`bun run typecheck` хоста **и** `bun run typecheck` в `MindWaveCore/server`»,
  «серверные наборы (`GnauralCore` → `bun test server`, `MindWaveCore/server` → `bun run test`)»; формулировка «тронут сервер →»
  станет «тронут GnauralCore/server» и потребует списка хостов.
- `:273-289` **п.6б** — `GNAURAL_AUDIO_TESTS=1`, `GnauralCore/server/gnaural-start-cancel.test.ts`, шаг `gnaural-tests` в `verify-steps.ts`.
- `:305` `MindWaveCore/server/undo-log-perf-log.ts`; `:318` `JOURNAL_SRV_DIAG_MANUAL` в `MindWaveCore/server/server.ts`; `:315-333`
  `server/var/ui-diag.log`, `uiDiagReset` в `server/ui-diag-log.ts`; `:324` `MW_DEV=1` из `server/package.json`.
- `:338` `MindWaveCore/ui/src/components/tooltip/` и алиас `@tooltip` (→ HostKitCore).
`MindWaveCore/.claude/commands/qa.md:15,29` — команда валидатора и пересборка UI для песочницы
(`cd MindWaveCore/ui && ../server/bun.exe run build` — при втором хосте собирать нужно ЕГО UI, если сценарии идут против него).
Замок на текст: `validate-qa.js:362-377` ловит только `bun test <папка>`; остальные команды не сверяются.

## Сводка рисков, добытых этим обходом (для GCY0.3)

1. **Тихие пропуски при переезде** (красного не будет): `project-store.test.ts:1202` (путь к exe через `..\..\GnauralCore`),
   `ui-diag.log` у 22 читателей uitest (`corpus-runner.ts:130` — `return`), `scenario-idle-write-loss.ts:55-62`
   (если константа не найдена — «историческая пауза», тихий откат), `key-references.test.ts` (читает локали MindWave как «хост»).
2. **Громкие красные при переезде**: 7 GnauralCore-тестов (раздел A1), 8 записей `tests.json` (`file` не найден), `full-export-end-rule.test.ts`,
   серверные `.ts` новых репо вне `MindWaveCore/server/tsconfig.json`, тест-файлы новых репо вне шагов verify.
3. **Дыра валидатора**: типизация тестов UI проверяется только для деревьев из `MindWaveCore/ui/tsconfig.json` — UI-тесты
   HostKitCore/Gnauralcity выпадут из обязательной проверки типов без правки `include`.
4. **`NO_PROXY`**: тесты `fs-browser-*` переедут под шаг `bun test ui server`, у которого нет `NO_PROXY` (F-0012).
5. **Junction `GnauralCore/node_modules` → `MindWaveCore/server/node_modules`** — ручная, не часть bootstrap; без своего
   `package.json` у `GnauralCore/server` перенесённый код (`fast-xml-parser`) на чистой машине не соберётся.
6. **Обратная зависимость тест→хост после переезда**: `uitest-project-dir.test.ts` (импорт `../uitest/src/project-dir.ts`).
