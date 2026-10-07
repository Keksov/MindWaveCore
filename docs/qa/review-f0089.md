# Рецензия критика: F-0089 (шаг QF14 плана qa-np-findings)

- **Шаг:** QF14. Решение владельца QF-D11 — серверный typecheck входит в verify в этом плане.
- **Находка:** F-0089. Серверный код и серверные тесты (`MindWaveCore/server`, `GnauralCore/server`)
  не проверяла на типы ни одна команда verify.
- **Дата:** 2026-10-07. Ревьюер — критик (отдельный агент, QF-D5). Код не правил.
- **Рецензируемый дифф (не закоммичен):**
  - MindWaveCore:
    - `server/package.json` (скрипт `typecheck`);
    - `server/tsconfig.json`;
    - `server/protocol-alias.d.ts` (новый);
    - `server/project-store.ts` (интерфейс);
    - `server/server.ts:1789-1794`;
    - `uitest/src/verify-steps.ts` (шаг `server-typecheck`).
  - Корень: `validate-qa.js`.
  - Владельческие `docs/audio-editor/*`, `docs/gnauralcity/`, `server/app.cfg`, `manifest.json`,
    корневые `.github/` и `schedule` не рецензировались.
- **ВЕРДИКТ: APPROVE с условиями.**
  - Правка корректна. Проверка честная, рантайм не изменился. Механизм QF5 обобщён без поломки.
  - Блокирующих замечаний к коду нет.
  - Два условия до закрытия F-0089:
    1. Удалить мой мусорный файл — см. ⚠ ниже.
    2. Вписать серверный typecheck в ручную процедуру и в п. 6a правил. Без этого repro находки
       («пройти verify») по-прежнему зелёное — замечание 1.

> ⚠ **Мусор критика — удалить ДО verify и коммита:**
> `C:\projects\KKMindWave\GnauralCore\server\gnaural-path.test.ts`.
>
> - Файл неотслеживаемый, две строки: пустая и `const __qf14cProbe: number = "not a number"`.
> - Появился по моей ошибке. В red-before я дописывал ошибку к несуществующему файлу (`>>`),
>   и файл создался.
> - Удалить литеральным путём я не смог: команду отклонил классификатор прав.
> - Пока файл лежит, `bun run typecheck` в `MindWaveCore/server` даёт `EXIT=2` (`TS2322
>   gnaural-path.test.ts:2`). Попутно это доказывает, что новый неотслеживаемый файл попадает в
>   программу сам.
> - `bun test server` в GnauralCore подхватит его как тест-файл без тестов.
>
> Остальные подмены возвращены, md5 сверены. Копия HEAD-валидатора унесена из корня в scratchpad.

Пробы критика лежат в scratchpad `qf14c/`:
- `overlay-probe.mjs` + `overlay.log`, `overlay-proto.log` — программы tsc с правкой в памяти,
  диск не трогается;
- `head-src-probe.mjs`, `head-srv-only-probe.mjs` — red-before двух правок кода;
- `vqa-scenarios.mjs` + `vqa.log` — сценарии валидатора;
- `list.txt` / `disk.txt` / `prog.txt` — состав программы против диска.

---

## Замечания

### 1. [minor, процесс — для координатора] F-0089 закрыта только когда команду НАБИРАЮТ: CLAUDE.md и AGENTS.md п. 6a пока её не называют

**Где.**
- `CLAUDE.md`, раздел Verify: строка `MindWaveCore/server` называет только `bun run test`.
- `AGENTS.md:261-263` (п. 6a): серверные наборы — когда тронуты сервер, движок, протокол или
  `cli/`.

**Сценарий отказа.** Repro находки дословно:
1. Ошибка типа в `MindWaveCore/server/*.ts`.
2. Шаг проходит verify по написанному: `bun run test` (server), `bun test ui server`,
   `bun run typecheck` (ui).
3. Всё зелёное.

Новая команда существует и красная, но написанная процедура её не вызывает. Ночью шаг
`server-typecheck` её гоняет. Днём это ровно F-0012: «проверка, которой нет в набираемой команде,
не исполняется».

`validate-qa.js` называет `server/package.json` script "typecheck" «ручной процедурой», однако
не проверяет, что правила эту команду предписывают. Для UI так же, но там строка CLAUDE.md
`bun run typecheck` уже стоит.

**Что нужно.**
- В строку Verify `MindWaveCore/server`: `bun run typecheck` (tsc 5.7.3 из `ui/node_modules`;
  сервер и серверные тесты трёх репо + 16 модулей GnauralCore/ui, ≈4 с) и `bun run test`.
- В п. 6a — когда запускать. Факт к этому — в замечании 2.
- Текста для CLAUDE.md в отчёте исполнителя (`qf14-report.md`) нет, хотя бриф п. 4 его просил.
  Возможно, он есть в сообщении координатору — сверить.
- Желательно (nit): валидатор уже читает CLAUDE.md/AGENTS.md ради предписаний `bun test`. Он мог
  бы требовать, чтобы в правилах для `MindWaveCore/server` стояло `bun run typecheck`. Тогда и это
  условие сторожил бы замок, а не память.

### 2. [minor — подтверждение предложения исполнителя, с расширением] Серверный typecheck нужен не только шагам, трогающим server/

Проверено пробой `overlay-probe.mjs`. Это настоящие программы tsc 5.7.3: серверная, продакшен
UI (только `.ts`-корни: `.vue` tsc не читает, 15 базовых TS2307 на `.vue` одинаковы во всех
прогонах) и тестовая UI. Изменение вносилось в память, файлы владельца под `quasar dev` не
трогались. Итог по программам:

| Изменение (в памяти) | server | ui-прод (.ts) | ui-тесты |
|---|---|---|---|
| (a) ошибка типа ВНУТРИ `GnauralCore/ui/composables/step-selection.ts` | +1 TS2322 | +1 TS2322 | +1 TS2322 |
| (b) API модуля GnauralCore/ui: второй обязательный параметр `buildNonameTemplateXml` | **+20 TS2554** (`MindWaveCore/server/noname-template.test.ts`, `project-store.test.ts`, …) | 0 | 0 |
| (c) value-импорт `FS_CREATE_DIR_FAILURES` из `'@protocol'` в `GnauralCore/ui/fs-browser-api.ts` | **+1 TS1362** | 0 | 0 |
| (d) протокол: обязательное поле в `FsEntry` (`SharedPasCore/ts/protocol.ts`) | **+2** (TS2741/TS2322, `MindWaveCore/server/fs-browser-local.ts:53,321`) | 0 | 0 |

Выводы:
- Внутреннюю ошибку в 16 модулях GnauralCore/ui ловит и typecheck хоста: его include держит
  `../../GnauralCore/ui/**/*.ts`. По этому случаю предложение избыточно.
- Ломку серверного ПОТРЕБИТЕЛЯ ловит только серверный typecheck. Это (b): `buildNonameTemplateXml`
  во всех трёх UI-деревьях зовёт только сервер. И это (d): изменение общего протокола.
- То же для value-импорта из `@protocol` в модуле, который грузит сервер (c). Под bun он падает при
  загрузке. Хост его пропускает: там алиас указывает на `../server/protocol.ts` со значениями.
- Значит, предложение исполнителя верно, но узко. Серверный typecheck нужен на шагах, трогающих
  `GnauralCore/ui`, **И** на шагах, трогающих `SharedPasCore/ts`. Случай (d) сегодняшний п. 6a
  прямо относит к «серверным наборам», но `bun run test` типов не проверяет.
- Команда стоит ≈4 с и звука не играет. Проще правило «серверный typecheck — всегда, вместе с
  typecheck хоста», чем список «тронутого», который состарится (16 модулей — это вывод
  `--listFilesOnly` сегодня).

### 3. [nit] R2-1 закрыт буквально, но чекер, стоящий первым, всё ещё может ничего не проверять

**Где:** `validate-qa.js`, `projectsOf`. Ветки `CHECKER` / `INTERPRETER && CHECKER_PATH` засчитывают
любой вызов tsc/vue-tsc, независимо от флагов.

**Сценарии (`vqa.log`)** — `server/package.json` `typecheck` заменён на:
- `./bun.exe ../ui/node_modules/typescript/bin/tsc --version` → валидатор **OK, 100 server .ts files
  type-checked**;
- `… tsc --noEmit --noCheck -p tsconfig.json` (`--noCheck` есть в TS ≥ 5.5, в 5.7.3 работает) →
  **OK**;
- `… tsc --listFilesOnly -p tsconfig.json` → **OK**.

Для `vue-tsc` в UI то же самое. Это тот же класс, что `echo vue-tsc`, только правдоподобнее:
`--noCheck` кто-нибудь может поставить «ради скорости».

**Предложение:**
- требовать `--noEmit` (оба скрипта его несут);
- отказывать при `--noCheck`, `--listFilesOnly`, `--listFiles`, `--showConfig`, `--version`/`-v`,
  `--help`/`-h`, `--init`, `--build`/`-b`, `--watch`/`-w`.

### 4. [nit] Отказ цепочки в серверном скрипте помечен `(F-0066)`

**Где:** `validate-qa.js`, `projectsOf`, сообщение «chains with ; || or |».

**Сценарий `srv-chain`:** `… tsc … || exit 0` в `server/package.json` → строка «MindWaveCore\server\
package.json: script "typecheck" chains with … (F-0066)». Находка тут F-0089. Остальные сообщения
раздела уже несут обе метки или верную — эту стоит выровнять (`F-0066, F-0089`).

### 5. [nit] Удалённый, но ещё не `git rm`-нутый серверный файл → ложный FAIL с неверным советом

**Где:** `validate-qa.js`, сбор `scannedServerPaths`. `git ls-files --cached` отдаёт записи
индекса и для файлов, которых на диске уже нет.

**Сценарий:** `GnauralCore/server/probe-stdin-poll-band.ts` убран с диска на секунду. Результат:

```
FAIL: … script "typecheck" does not type-check GnauralCore\server\probe-stdin-poll-band.ts (F-0089) — …;
      widen the include of MindWaveCore/server/tsconfig.json
```

Ещё раз для ночи. Include расширять нечего. Шаг, удаляющий серверный модуль, увидит красный
валидатор перед docs-коммитом, если удаление ещё не застейджено.

Лечится `existsSync` при сборе.

Попутно, вне шага: тот же сценарий с тест-файлом (`wav-splice.test.ts`) роняет валидатор
необработанным `ENOENT`. Причина — `readFileSync` в проверке звуковых замков NP7.8; поведение
HEAD.

### 6. [nit] Программа без `"types"` в серверном конфиге → ложный FAIL «type-checks none»

**Сценарий `srv-types-auto`:** из `server/tsconfig.json` убрана строка `"types": ["bun"]`.
- TS без `types` подключает все пакеты из `typeRoots`, и `@types/bun` среди них. Программа
  по-прежнему с типами bun.
- Валидатор же (`bunTypes` = `types.some(...)` по явному списку) отвечает: «type-checks none of the
  100 server .ts files».

Громко, не опасно. Наследие правила QF5, теперь и на сервере. Если чинить — считать `bunTypes`
истинным и при `types === undefined`, когда в `typeRoots` есть `bun`/`@types/bun`.

### 7. [nit] Комментарий `server/tsconfig.json` называет TS7 «preview»

**Где:** `server/tsconfig.json`, строка «that fetched a TS7 preview».

Сам исполнитель в отчёте установил, что `bun x tsc` = TypeScript 7.0.2, не превью. Комментарий в
`validate-qa.js` так и пишет («TypeScript 7.0.2 on 2026-10-07»). Комментарий в конфиге стоит
выровнять.

### 8. [nit] Ограничение программы не записано в ней самой: у сервера есть типы DOM

`lib` не задан. Значит, для `target: ESNext` подключён DOM. Серверный код с `document.…` /
`localStorage.…` пройдёт проверку и упадёт в bun.

Исполнитель это измерил: `lib: ["ESNext"]` даёт +11 ошибок в `GnauralCore/ui/composables/perf-log.ts`,
который сервер тянет через `gtrack-model`. Статус-кво он оставил осознанно, и я согласен:
`/// <reference lib="dom" />` в одном модуле всё равно глобален на всю программу.

Но знание об этом живёт только в отчёте. Одна строка в комментарии `tsconfig.json` («DOM в
программе есть — его тянут модули GnauralCore/ui; серверный код его не должен трогать») сбережёт
следующему шагу замер.

---

## Проверено и в порядке

**Охват программы = диск.**
- `tsc --listFilesOnly`: 119 не-node_modules файлов.
- Серверные `.ts` из `git ls-files --cached --others --exclude-standard` трёх репо и `find` по диску
  — 100 = 48 MindWaveCore/server (с `protocol-alias.d.ts`) + 48 GnauralCore/server + 4
  BodyMonitorCore/server. `diff` с программой пуст.
- Сверх них в программе:
  - 16 модулей GnauralCore/ui;
  - `uitest/src/project-dir.ts`;
  - `SharedPasCore/ts/protocol.ts`, `spectrogram-protocol.ts`.
- У SharedPasCore, VendorsCore и SpectrumCore нет `server/*.ts`.
- Вне `server/` и `ui/` из `.ts` есть только `MindWaveCore/uitest/src` (146 файлов). Это раннер
  node, а не сервер, — вне F-0089.

**Проверка не ослаблена.**
- Сравнил с HEAD-конфигом. Убраны только `baseUrl` и `ignoreDeprecations`. Добавлены
  `allowImportingTsExtensions` и путь `@protocol`.
- `strict` (а значит, `noImplicitAny`), `isolatedModules`, `types: ["bun"]` и include — как были.
- `skipLibCheck: true` было и раньше, у ui оно же.
- `skipLibCheck` распространяется и на `protocol-alias.d.ts`. Я проверил, что поломка алиаса не
  прячется: путь в нём, испорченный в памяти, дал 49 ошибок у импортёров (TS2305 «no exported
  member», каскад TS7006).
- Red-before (свои, подменой копией, md5 сверены):
  - `BodyMonitorCore/server/process-manager.ts` → TS2322, `EXIT=2`;
  - `MindWaveCore/server/audio-cache-key.test.ts` → TS2322, `EXIT=2`;
  - новый тест-файл в `GnauralCore/server` → TS2322, `EXIT=2` (тот самый мусор, см. ⚠).

**Конфиг HEAD был сломан для обеих версий.**
- tsc 5.7.3 на HEAD-подобном конфиге → `TS5103 Invalid value for '--ignoreDeprecations'`, `EXIT=2`.
- Версия из `ui/node_modules`: `Version 5.7.3`. В `ui/bun.lock` закреплено `typescript@5.7.3`.

**Две правки кода — по существу, red-before подтверждён.**
- Текущий конфиг + HEAD-редакции `project-store.ts` и `server.ts` (в памяти) → ровно 10 ошибок:
  - 5× `project-store.test.ts:586..616`;
  - `server.ts:346`, `:1789` — TS2339 `resolveTempDir`;
  - `:1791-1792` — TS7006/TS2345.
- Только HEAD-`server.ts` поверх нового интерфейса → остаётся TS2345 `server.ts:1791`
  (`unknown` → `string`). Значит, вынос в `const sourcePath` необходим.
- Рантайм тот же. Значение берётся из того же `body`, после той же проверки `typeof body.path !==
  "string"` (`:1773`). `body` не мутируется.
- Других реализаций `ProjectStore` нет: интерфейс расширен, typecheck зелёный.

**`protocol-alias.d.ts` «только типы» — честно, ничего не прячет.**
- Ни один серверный файл трёх репо не импортирует `@protocol` (только комментарии). Сервер берёт
  протокол как `./protocol`.
- В 16 модулях GnauralCore/ui, которые тянет сервер, все импорты из `@protocol` — `import type`.
  Единственное значение (`FS_CREATE_DIR_FAILURES`) `fs-browser-api.ts` берёт настоящим путём, с
  комментарием NP-D48 о том же.
- Value-импорт из алиаса даёт TS1362 (проба (c)) — то же, что случилось бы при загрузке в bun.
  Использование в позиции типа (`typeof X`) законно и при `export type *`.

**Рантайм не изменился.**
- `bun build --target bun` трёх точек входа (`server.ts`, `noname-template.ts`, `project-store.ts`)
  с текущим и с HEAD-конфигом (`--tsconfig-override`) — md5 попарно равны (`918e668e…`,
  `70038292…`, `fe4c1b8a…`).
- Override действительно действует: контрольная подмена пути `fast-xml-parser` роняет сборку.
- Бережёт `baseUrl` только голые импорты. Голые импорты в `MindWaveCore/server`:
  - `bun`, `bun:test`, `bun:sqlite`, `node:*`;
  - `fast-xml-parser` (в `paths`);
  - `@protocol` — только в комментариях.

  Ни один не разрешался через `baseUrl`.
- `allowImportingTsExtensions` при `noEmit: true` допустим. bun `.ts`-суффиксы исполняет. Нужен
  ради `uitest-project-dir.test.ts` → `../uitest/src/project-dir.ts` (node strip-types).

**Валидатор: QF5 не сломан, ниты R2 закрыты (`vqa.log`, HEAD-копия рядом).**
- R2-1:
  - `echo ./bun.exe …tsc …` в server — **FAIL** ×2 (ручная и ночь), HEAD-валидатор **OK**;
  - `echo vue-tsc …` в `typecheck:tests` — **FAIL** ×2, HEAD **OK**.
- R2-2: деревья UI выводятся из include `ui/tsconfig.json`. Код прочитан, сценарий исполнителя V7
  (четвёртое дерево) — в его логе.
- R2-3:
  - `ui-chain` — отказ цепочки печатается **1** раз (HEAD — 2);
  - отсутствующий `ui/node_modules/typescript` даёт понятное сообщение с командой починки (код
    прочитан).
- Откат UI:
  - `typecheck` → `vue-tsc --noEmit` (до QF5) — **FAIL** «type-checks none of the 130 UI test
    files»;
  - `ui-chain` — **FAIL**.
- Откат сервера:
  - шаг `server-typecheck` убран → **FAIL** (ночь), HEAD **OK**;
  - шаг переведён на `run start` → **FAIL**;
  - `bun x tsc` → **FAIL** с причиной «download … not the pinned install»;
  - include сужен до `GnauralCore/server/*.test.ts` → **FAIL**, 10 строк + «…and 10 more» на каждую
    процедуру.
- Чистое дерево → **OK: … 130 UI test files and 100 server .ts files type-checked**.
- Скорость: 3 прогона попеременно, новый против HEAD — 1241/979/803 мс против 1276/1198/1626 мс.
  Разница в пределах шума.

**Ночь.** `node src/night-run.ts --dry` даёт 14 шагов. `server-typecheck` стоит перед
`server-tests`, у него `fatal: false`. Бриф разрешал нефатальный шаг. Довод исполнителя (тесты в
одной программе с продакшеном) совпадает с QF-D10.

**Зависимость от `../ui/node_modules/typescript` по пути — приемлема, devDependency не нужна.**
- Бутстрап: `win_x64-bootstrap.bat:83` → `server/init-dev.bat`, `:156-199` — `bun install` и в
  `server`, и в `ui`, по lockfile, то есть 5.7.3.
- Нет пакета → `error: Module not found "../ui/node_modules/typescript…"`, `EXIT=1`. Громко.
  Валидатор в этом случае тоже отказывает с понятным текстом.
- Довод за путь: в воркспейсе остаётся одна версия TS. Иначе devDependency в server разошлась бы
  с vue-tsc хоста при первом же обновлении.
- Довод против: обновление TS в ui молча сменит и серверный чекер. Но за ним сразу следит
  тот же typecheck.
- devDependency потребовала бы `bun install` и правку `server/bun.lock` (согласие владельца), а
  выигрыша не дала бы.

**Прогоны.**
- `bun run typecheck` (server) — `EXIT=0`, 3,9 с. Прогон был до появления моего мусорного файла,
  после него `EXIT=2`, см. ⚠.
- `bun run typecheck` (ui) — `EXIT=0`, 24,6 с.
- `validate-qa.js` — OK.
- `bun run test` (server) и `bun test server` (GnauralCore) я **не гонял**: запуск отклонил
  классификатор прав. Цифры исполнителя (352/0; 251/9 skip/0) не перепроверены. Рантайм-правок
  в шаге две: метод в интерфейсе и константа вместо повторного чтения `body.path`. Обе на
  исполнение не влияют.

**Целостность.**
- `server/tsconfig.json` CR=37/LF=37 (HEAD — CRLF).
- `server/server.ts` 3040/3040.
- `server/package.json` 17/17.
- `project-store.ts`, `verify-steps.ts`, `validate-qa.js`, `protocol-alias.d.ts` — LF, 0 CR, как
  на HEAD.
- NUL нет.
- `BodyMonitorCore` и `SharedPasCore` чисты. В `GnauralCore` — только мой мусор (⚠).
