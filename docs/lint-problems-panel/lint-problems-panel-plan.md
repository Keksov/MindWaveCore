# lint-problems-panel — панель «Проблемы расписания»: PanelWindow, фикс zero-run, диалог вариантов (бывшие BK3, BK4, BK5)

Дата: 2026-09-05. Леджер: [lint-problems-panel-progress.json](lint-problems-panel-progress.json)
(авторитетный статус — там). Методология Plan+Ledger: atomic per-step commits (префикс id шага),
verify перед done, пауза на owner-чекпоинтах.

Происхождение: три пункта бэклога плана [gtrack-editor](../gtrack-editor/gtrack-editor-plan.md)
(owner 2026-07-12) — **BK3**, **BK4**, **BK5**. План gtrack-editor закрыт 2026-08-31 с записью
«открытых шагов нет», но эти три чекбокса остались пустыми: шагов в его леджере под них никогда не
было, кода и тестов нет, в другие планы они не выносились (в отличие от BK2 → spectrum-auto-range,
BK6 → point-number-nav, BK7 → undo-global-journal). 2026-09-05 владелец попросил план по доработкам;
по прецеденту BK6/BK7 все три вынесены сюда одним планом (они правят одну панель) и в gtrack-editor
помечены перенесёнными со ссылкой сюда.

## 1. Требования владельца (дословно)

1. (2026-07-12, бэклог gtrack-editor, BK3)
   > **BK3 — Список ошибок не должен исчезать по клику + авто-репозиция (owner 2026-07-12).**
   > Клик по ошибке сейчас закрывает панель (`diagnosticsOpen=false`) и наводит на точку. Нужно: список
   > ОСТАЁТСЯ открытым; если проблемная точка оказывается под списком — список автоматически
   > переезжает к противоположному краю окна редактора, чтобы и точка, и список были видны. Тесно
   > связан с GT10.27 (панели относительно вьюпорта) — делать заодно.
2. (2026-07-12, бэклог gtrack-editor, BK4)
   > **BK4 — Способ исправления для кластера нулевых сегментов у НАЧАЛА голоса (owner 2026-07-12).**
   > Пример: «У голоса "Manatee's digress" 4 подряд сегмента нулевой длительности возле точки 0»
   > (rule zero-run у начала). Сейчас у этого сообщения НЕТ кнопки «Исправить» (фиксибельны только
   > end-click/loop-click). Придумать авто-фикс для zero-run/начального кластера (схлопнуть дубликаты,
   > оставить один узел) и повесить кнопку.
3. (2026-07-12, бэклог gtrack-editor, BK5)
   > **BK5 — Диалог исправления ошибки с вариантами выбора (owner 2026-07-12).** Вместо одной
   > кнопки-действия «Исправить» — диалог с вариантами: (а) подтянуть последнюю точку к первой
   > (выровнять конец по старту); (б) подтянуть первую точку к последней (выровнять старт по концу);
   > (в) игнорировать эту ошибку и больше не показывать (персистентный per-file/per-voice mute
   > конкретной диагностики). Заменяет нынешний одно-кнопочный авто-фикс для seam-правил.
4. (2026-09-05, квиз по четырём развилкам плана — все ответы владельца по рекомендациям)
   > 1. BK3 форма — **PanelWindow**: перевести панель в стандартное окно @panel, как «Параметры»
   >    (SS1.1) и инспектор точки (PI2.4); не закрывается по клику по построению, перекрытие точки
   >    решается доком, а не самописной авто-репозицией.
   > 2. BK4 семантика — **одна точка: время первой, значения последней**; действует на любой
   >    zero-run (начало и середина голоса), хвостовые кластеры остаются end-click / degenerate-tail.
   > 3. BK5 охват — **все чинибельные + игнор для всех правил**; игнор хранится per-file, per-voice,
   >    per-rule в секции проекта; в шапке панели тумблер «показать скрытые» со счётчиком.
   > 4. Оформление — **один план на BK3+BK4+BK5**; в gtrack-editor три пункта помечаются
   >    «ПЕРЕНЕСЕНО» по прецеденту BK6/BK7, исправляется запись «открытых шагов нет».

## 2. Состояние кода (проверено чтением и замером на HEAD 2026-09-05)

Панель и кнопка — `GnauralCore/ui/components/TracksPanel.vue`:

- **Кнопка** — бейдж `report_problem` в шапке «Треков» (`:78-90`), правее зума и выпадашки скрытых
  дорожек, левее «+ gtrack-дорожка». Рендерится только при `displayMode === 'gnaural'` **и**
  `diagnostics.length > 0`; на чистом файле кнопки нет вовсе. Клик — `diagnosticsOpen = !diagnosticsOpen`.
- **Панель** — самодельный `<aside class="tracks-panel__voices-panel">` (`:1160-1205`) с бэкдропом,
  `position:fixed` у левого края, ширина 340px, приколота к рамке редактора через переменные
  `--tp-*` (GT10.27: `measureOverlayFrame`, `overlayFrame`, `anyOverlayOpen` `:4127-4150`,
  CSS `:4713`). Это **последний** bespoke-флайаут: «Параметры» (SS1.1) и инспектор (PI2.4) уже
  PanelWindow — комментарий `:4127` это фиксирует. После переезда панели вся машинерия `--tp-*`
  (бэкдроп, `overlayFrame`, `anyOverlayOpen`, `measureOverlayFrame`, watch) остаётся без потребителей —
  проверяется grep-ом на шаге LP1.2.
- **Клик по строке** — `navigateToDiagnostic` (`:1489-1503`): выделяет точку и **закрывает панель**
  (`diagnosticsOpen.value = false` — суть BK3). Escape — хоткей `closeDiagnostics` (`:3582`),
  в цепочке перед `closeInspector` и `closeScheduleProps`.
- **Кнопка «Исправить»** — `isDiagFixable` (`:1507`) только для `end-click` и `loop-click`;
  `fixDiagnostic` (`:1509`) без вопросов вызывает `gtracks.fixEndClick/fixLoopClick`, уведомление
  `gtrackDiagFixed`/`gtrackDiagFixFailed`.

Линт и фиксы — `GnauralCore/ui/composables/gtrack-lint.ts` (чистый TS, 16/16 юнитов в
`gtrack-lint.test.ts`):

- Правила: `end-click`, `loop-click`, `degenerate-tail`, `zero-run`, `extreme-value`,
  `missing-audiofile`. `zero-run` (`:148-165`) — ≥2 подряд сегмента короче `zeroDurationEpsilon`
  = **0.005 с**; `pointIndex` диагностики = индекс первой точки кластера (`runStart`),
  `messageParams.count` = число сегментов.
- Фиксы — чистые функции над интерфейсом `GTrackFixTarget` (`:180-187`: `isVoiceEditable`,
  `schedule`, `edit`, `insertPoint`, `setPointFields`; **`removePoint` в нём нет**, хотя у модели он есть —
  `GTrackModel.removePoint(voiceId, index)`, `gtrack-model.ts:1568`). `applyEndClickFix` (`:195`),
  `applyLoopClickFix` (`:224`: последняя точка := громкость первой). Композабл
  (`use-gtrack-lanes.ts:3322-3337`) только оборачивает: `syncSchedule()` + `refreshEditState()`.
- `diagnostics` — computed в `useGtrackLanes` (`:456-462`), релинт на каждую правку; фильтров нет.

Замер по примеру владельца (BK4). Голос «Manatee's digress» — `D:\bin\Presets\Soundscapes\DrivingTriplets.gnaural`.
Его первые четыре записи — **не дубликаты и не нули**: сегменты 0.44 / 2.2 / 2.9 / 2.9 мс с разными
частотами биения (58.9 → 39.3 → 29.5 → 24.5 Гц за 8.5 мс суммарно). Все короче 5 мс, поэтому линт
даёт ровно «4 подряд сегмента нулевой длительности возле точки 0». Следствия: (1) «схлопнуть
дубликаты» означает выбрать, чьи значения выживут — решено владельцем (req 4.2); (2) дамп
Gnaural.exe печатает времена с точностью 1e-3, а сохранение переписывает правленый голос целиком
с квантованием до 1e-3 (JF1.1/JF-D2, см. запись BK1 в gtrack-editor), так что после Ctrl+S файл
голоса изменится не только в кластере — это штатное поведение редактора, не дефект фикса.

Корпус (прогон всех 211 пресетов `D:\bin\Presets` через настоящую цепочку Gnaural.exe
`--dump-schedule` → `GTrackModel` → `lintSchedule`, 2026-09-05): проблемы у 7 рабочих файлов —
DrivingTriplets 26 (zero-run 20, loop-click 3, degenerate-tail 3), CandyWreck 340 (zero-run 339,
degenerate-tail 1), C 26 (zero-run), Slingspray 9, ToadsAndBugs 3, AcademicPerformanceEnhancement 2
(loop-click), CricketsAndFrogs 1 (loop-click). end-click остались только в `.clickfix-backup`.
subterranean.gnaural (req 70 gtrack-editor) чистый. **Приёмочный файл — DrivingTriplets.gnaural**:
в нём все три сюжета (loop-click с кнопкой, zero-run у начала без кнопки, 26 строк для BK3);
он же крошечный (0.216 с, 3 голоса, 45 записей) — годится фикстурой uitest.

Хост панелей — `GnauralCore/ui/pages/AudioPage.vue`: `layout.init([...])` (`:462-472`) со списком
panelId, `allDockablePanels` (`:474-477`), `hiddenPanelIds`, `<XxxDialog v-if="panel.open" />`
(`:235-249`). Стор состояния — `stores/<name>-panel.ts` → `usePanelWindowState(id, {defaultMode,
defaultDockSize})` (образец `track-history-panel.ts`). Манифест `module.ts` нужен **только**
detach-контенту (schedule-props и undo-journal в нём нет) — нам не нужен (LP-D3).
Per-file персист — `writeProjectSectionFor(path, name, value)` (`use-project.ts:659`), секции
проекта — источник истины (PR2.1/PR-D11), дефолты не сидируются (PR-D13).

uitest: фикстур одна (`uitest/fixtures/points.gnaural`), проб панели проблем — **ни одной**;
образец пробы дока — `src/probe-panel-dock.ts` (раннер node, песочница `startSandboxServer`,
`preloadFixture`). Реестр замков — `docs/qa/tests.json` (96 тестов, `nextId` там).

## 3. Решения

- **LP-D1 — Перенос (2026-09-05).** BK3/BK4/BK5 вынесены из бэклога gtrack-editor одним планом
  (owner req 4.4); в gtrack-editor пункты помечены «ПЕРЕНЕСЕНО» со ссылкой сюда, запись «открытых
  шагов нет» в его леджере уточнена логом (шагов действительно не было — были три пункта бэклога без
  решения). Требования процитированы дословно (разд. 1).
- **LP-D2 — Форма = `@panel/PanelWindow`, хост AudioPage, общий док (owner req 4.1).** Новый
  `stores/lint-problems-panel.ts` → `usePanelWindowState('lint-problems', {defaultMode: 'docked',
  defaultDockSize: 340})` (340 = ширина сегодняшнего флайаута), в `layout.init` — `{ panelId:
  'lint-problems', defaultMode: 'right', defaultDockSize: 340 }` (свежая установка — справа, как
  track-history: список рядом с графиком, а не поверх него). Новый `LintProblemsDialog.vue`
  (тонкая PanelWindow-обёртка, образец `TrackHistoryDialog.vue`) + `LintProblemsPanel.vue` (список,
  перенесённый из `<aside>`), хостится в AudioPage через `v-if="lintProblemsPanel.open"`. **Почему
  AudioPage, а не TracksPanel:** PW-D10 — у `q-tab-panels` нет keep-alive, панель из TracksPanel не
  переживёт вкладку; состояние диагностики — `useSharedGtrackLanes()` синглтон, второй хост
  инстансов не плодит (как SS-D1). Бейдж в тулбаре TracksPanel остаётся на месте и переключает
  `panel.open` общего состояния (как кнопка `tune`, SS-D1).
- **LP-D3 — Detach выключен явно: `:allow-detach="false"`.** Урок SS-D3/PW-D11: наивное дочернее
  окно выглядит рабочим и молча ни на что не влияет; «пульт» (снапшот + мост действий) — отдельная
  работа, которую никто не просил. Проп передаётся явно (absent → false — но явность обязательна,
  PW5.7c). Манифест `module.ts` не трогается.
- **LP-D4 — Клик по строке = только выделение точки (BK3).** `navigateToDiagnostic` теряет
  `diagnosticsOpen.value = false`; уведомление про скрытый голос остаётся. Бэкдроп исчезает вместе с
  `<aside>`. «Авто-репозиция к противоположному краю» из BK3 **не реализуется** как отдельный
  механизм: пользователь докует панель справа/слева/снизу или отпускает плавать — это ровно то
  средство, ради которого владелец выбрал PanelWindow (req 4.1: «перекрытие точки решается доком»).
- **LP-D5 — Escape закрывает панель, пока она открыта** — хоткей `closeDiagnostics` перенацеливается
  на `lintProblemsPanel.open = false`, место в цепочке (перед `closeInspector`) не меняется;
  прецедент для PanelWindow — SPC2.3 (`closeScheduleProps`). Guard `when: () => panel.open`.
- **LP-D6 — Машинерия `--tp-*` удаляется, если после переезда у неё нет потребителей.**
  Сегодня `anyOverlayOpen = diagnosticsOpen || inspectorMode !== 'none'` — но инспектор уже
  PanelWindow (PI2.4) и `--tp-*` в его CSS не использует; проверить grep-ом на LP1.2 (`--tp-`,
  `overlayFrame`, `measureOverlayFrame`, `anyOverlayOpen`, `.audio-page__spectrogram-settings-backdrop`
  в TracksPanel). Если единственный потребитель — снимаемый флайаут, убрать целиком (в т.ч. `:style="overlayFrame"`
  на корне `:8`). Если найдётся другой — оставить и записать здесь кто.
- **LP-D7 — Фикс zero-run (BK4, owner req 4.2): `applyZeroRunFix(m, voiceId, pointIndex)`** —
  чистая функция в `gtrack-lint.ts` рядом с двумя другими. Алгоритм: по **текущему** расписанию
  (индексы диагностики живые — релинт на каждую правку — но кластер пересчитывается заново тем же
  `zeroDurationEpsilon`, чтобы не доверять параметрам сообщения) от `pointIndex` вперёд собирается
  кластер `[runStart..runEnd]` подряд идущих сегментов короче ε; условия отказа (`false`): голос
  неправим (`isVoiceEditable`), кластера нет (< 2 сегментов), **кластер упирается в конец голоса**
  (`runEnd === points.length - 1` — хвост принадлежит `end-click`/`degenerate-tail`, а при
  `cyclic` последняя точка — структурный терминал JF-D16/GT10.21, его не трогаем). Правка одним
  `m.edit(..., 'lint-fix')`: точка `runStart` получает `baseFreq/beatFreqHalf/volL/volR` точки
  `runEnd` (время своё — для кластера у начала это 0), точки `runStart+1..runEnd` удаляются
  `removePoint` с конца к началу. `GTrackFixTarget` расширяется методом `removePoint(voiceId, index)`
  — у модели он есть (`gtrack-model.ts:1568`), интерфейс просто его не объявлял. Длительность голоса
  сохраняется (удаляются только сегменты ~нулевой длины), undo — одним шагом.
- **LP-D8 — Зеркальный фикс шва (BK5-б): `applyLoopClickFixReverse`** — первая точка := громкость
  последней (`volL/volR`), симметрично `applyLoopClickFix`. Время и частоты не трогаются.
- **LP-D9 — Диалог вариантов (BK5) = стандартный `q-dialog` `LintFixDialog.vue`**, не самодельная
  форма (правило владельца: переиспользовать канонические формы). Открывается кнопкой в строке;
  показывает текст диагностики и список вариантов с описанием, у каждого своя кнопка:
  `loop-click` — «конец → к началу» (существующий), «начало → к концу» (LP-D8), «скрыть»;
  `end-click` — «фейд в ноль» (существующий), «скрыть»; `zero-run` — «схлопнуть в одну точку»
  (LP-D7), «скрыть»; `degenerate-tail`, `extreme-value`, `missing-audiofile` — только «скрыть».
  Подпись кнопки в строке: «Исправить…» у правил с фиксом, «Скрыть…» у остальных — чтобы в списке
  сразу было видно, что чинится автоматически. Фиксы — правка модели через `edit` (undo, Ctrl+S
  сохраняет, уведомления `gtrackDiagFixed`/`gtrackDiagFixFailed` как сегодня); **скрытие — не
  правка модели**, в undo-журнал не пишется (как навигация, PN-D4).
- **LP-D10 — Персист скрытий (BK5-в, owner req 4.3): секция проекта `lintIgnores`** =
  `Array<{ voiceId: number; rule: GTrackLintRule }>` per file (per-voice, per-rule; **не** per-point —
  индексы точек плавают при каждой правке, а правило у голоса одно). Пишется
  `writeProjectSectionFor(filePath, 'lintIgnores', …)`, читается при `buildModel`/смене файла тем же
  путём, что соседние секции (`gtrackLanes`, `laneSpectrum`); отсутствие секции = ничего не скрыто
  (PR-D13); **localStorage-страховки нет** — это новые данные без миграции, PR2.1-паттерн с двумя
  хранилищами был переходным. Пустой список после «вернуть» последнего — секция пишется пустым
  массивом (сегодняшнее поведение соседних секций при опустошении — сверить на LP3.2 и повторить).
- **LP-D11 — Фильтр в композабле, линт остаётся чистым.** `lintSchedule` не знает о скрытиях;
  в `useGtrackLanes` появляются `allDiagnostics` (сегодняшний computed), `ignoredRules`,
  `diagnostics = allDiagnostics − ignored` (то, что видят бейдж и панель), `ignoredDiagnostics`
  (для тумблера «показать скрытые»), `ignoreDiagnostic(d)`, `unignoreDiagnostic(voiceId, rule)`.
  Вычитание — чистая функция `filterIgnored(diags, ignores)` в `gtrack-lint.ts`, покрыта юнитом.
- **LP-D12 — Видимость бейджа: `gnaural` и (видимых > 0 **или** скрытых > 0).** Сегодня бейдж
  исчезает при нуле проблем; со скрытиями это ловушка — скрыв последнюю, пользователь теряет путь
  назад. При «только скрытые» бейдж серый с числом скрытых; в панели тумблер «показать скрытые
  (N)» и у каждой скрытой строки кнопка «Вернуть». На полностью чистом файле бейджа нет — как
  сегодня.
- **LP-D13 — Идентичность голоса в скрытиях — `voice.id` из дампа** (порядковый id голоса в
  файле). Удаление/перестановка голосов в файле может подвесить скрытие на другой голос — риск
  принят: голоса в редакторе не переставляются, а описание голоса как ключ нестабильно иначе
  (переименование). Записано в рисках.
- **LP-D14 — Фикстура uitest = копия `DrivingTriplets.gnaural`** (`uitest/fixtures/driving-triplets.gnaural`):
  крошечный файл со всеми тремя сюжетами (разд. 2), синтетику писать не нужно. Проба
  `src/probe-lint-problems.ts` по образцу `probe-panel-dock.ts`; после приёмки регистрируется замком
  в `docs/qa/tests.json` (следующий свободный id по `nextId` на момент шага, guard — новый
  инвариант в `qa-knowledge.md`). Проба работает только в песочнице (`MW_WRITE_FENCE`, QA rule 4):
  фиксы пишут в файл write-through.
- **LP-D15 — Verify.** `bun run typecheck` + `bun run build` (MindWaveCore/ui); `bun test ui server`
  (GnauralCore); `bun test src/components/panel` (MindWaveCore/ui — панельный dir не правится, но
  `layout.init` растёт, набор дешёвый); `bun run test` в MindWaveCore/server (QA rule 6);
  `validate-ledger.js` перед каждым docs-коммитом; живой прогон на DrivingTriplets по чек-листам шагов.
  Мульти-репо: GnauralCore (код) и MindWaveCore (docs, uitest) коммитятся раздельно, только свои файлы.
- **LP-D16 — i18n.** Новые ключи ru/en: заголовок панели переиспользует `audio.gtrackProblems`;
  добавляются подписи кнопок («Исправить…», «Скрыть…», «Вернуть», «Показать скрытые ({n})»),
  заголовок и варианты диалога с описаниями, уведомление о скрытии. Формат — как соседние ключи
  `gtrackDiag*` (`i18n/ru.json:274-281`).

- **LP-D17 — уточнение LP-D14 (2026-09-05, по замеру на LP1.3): фикстура живёт в
  `uitest/fixtures/lint/`, а в песочницу её копирует сама проба.** В общем `uitest/fixtures/`
  её класть нельзя: `sandbox.copyFixtures` перекладывает оттуда всё подряд в порядке readdir, а
  `fixturePaths[0]` — цель правок слоя 2 и адресат `probe-panel-dock`. «driving-triplets» встал бы
  перед «points» и молча переадресовал бы чужие тесты. Подкаталог для копира невидим (фильтр по
  суффиксу на именах верхнего уровня) — проверено, общий список остался `[points.gnaural]`.

## 4. Шаги

### Phase 0 — постановка

- [x] **LP0.1 — План + леджер; BK3/BK4/BK5 в gtrack-editor помечены «ПЕРЕНЕСЕНО»; лог gtrack-editor
  уточнён.** Verify: `validate-ledger.js` по обоим леджерам — OK; перекрёстные ссылки на месте.
- [x] **LP0.2 — PAUSE: владелец утверждает план** (решения LP-D2…LP-D16; развилки req 4 уже закрыты
  квизом — здесь подтверждается их разворот в решения, в частности LP-D4 «авто-репозиция не
  реализуется», LP-D9 подписи кнопок, LP-D12 серый бейдж при «только скрытые»).

### Phase 1 — BK3: панель как PanelWindow

- [x] **LP1.1 — Стор + обёртка + хост.** `stores/lint-problems-panel.ts`, `LintProblemsPanel.vue`
  (список из `<aside>` как есть: иконка severity, текст, кнопка), `LintProblemsDialog.vue`
  (PanelWindow, `icon="report_problem"`, `:allow-detach="false"`), AudioPage: импорт, `layout.init`,
  `allDockablePanels`, `<LintProblemsDialog v-if="lintProblemsPanel.open" />`. Бейдж в TracksPanel
  переключает `panel.open`. Verify: typecheck+build; в живом приложении на DrivingTriplets бейдж
  открывает панель в правом доке, меню титлбара докует влево/вниз и отпускает плавать, перезагрузка
  сохраняет место.
- [x] **LP1.2 — Снос флайаута + BK3-поведение.** Удалить `<aside>`, бэкдроп, transition, CSS
  `.tracks-panel__voices-panel`, `diagnosticsOpen`; `navigateToDiagnostic` больше не закрывает
  (LP-D4); Escape → `panel.open = false` (LP-D5); ревизия `--tp-*` по LP-D6 (grep, удалить или
  записать потребителя). Verify: typecheck+build; `bun test ui server`; живой прогон — клик по строке
  выделяет точку, список на месте, Escape закрывает, повторный Escape отдаёт цепочку инспектору.
- [x] **LP1.3 — Проба + фикстура.** `uitest/fixtures/driving-triplets.gnaural`, `src/probe-lint-problems.ts`:
  (1) бейдж виден, счётчик 26; (2) клик по бейджу — панель в доке; (3) клик по строке — точка выделена
  (селекция в модели через `useSharedGtrackLanes`, как в probe-panel-dock читают состояние),
  панель открыта; (4) док вниз через меню титлбара — панель под дорожками; (5) Escape — закрыта;
  (6) reload — место дока пережило. Verify: `node src/probe-lint-problems.ts` — все проверки ПРОШЛО.
- [ ] **LP1.4 — PAUSE: приёмка формы владельцем** в живом приложении на DrivingTriplets. Здесь же
  владелец решает, годится ли док справа по умолчанию.

### Phase 2 — BK4: фикс zero-run

- [ ] **LP2.1 — `applyZeroRunFix` + `removePoint` в `GTrackFixTarget` + юниты.** Кейсы в
  `gtrack-lint.test.ts` на реальной `GTrackModel` (как существующие фикс-тесты): кластер у начала
  (форма Manatee: 4 сегмента 0.44/2.2/2.9/2.9 мс, разные частоты) → одна точка t=0 со значениями
  четвёртой, длительность голоса прежняя, диагностика ушла; кластер в середине → то же, соседи не
  сдвинулись; кластер у конца → `false`, точки нетронуты; неправимый голос → `false`; undo возвращает
  все точки и диагностику. Verify: `bun test ui` (GnauralCore) зелёный, +5 кейсов.
- [ ] **LP2.2 — Композабл + кнопка.** `fixZeroRun(voiceId, pointIndex)` в `use-gtrack-lanes.ts`
  (обёртка как `fixEndClick`), `isDiagFixable` знает `zero-run`, `fixDiagnostic` передаёт
  `d.pointIndex`. Verify: живой прогон на DrivingTriplets — у строк zero-run появилась кнопка, фикс
  Manatee убирает строку, Ctrl+Z возвращает, Ctrl+S + переоткрытие — строка не вернулась (сюжет req 70
  gtrack-editor), счётчик бейджа уменьшился на 1.

### Phase 3 — BK5: диалог вариантов + скрытия

- [ ] **LP3.1 — `applyLoopClickFixReverse` + `filterIgnored` + юниты.** Зеркальный шов (LP-D8):
  первая точка получает громкость последней, диагностика ушла, модель грязная; `filterIgnored`:
  вычитает по (voiceId, rule), не по индексу; пустой список — тождество. Verify: `bun test ui`.
- [ ] **LP3.2 — Скрытия в композабле + секция проекта (LP-D10/D11).** `ignoredRules`, чтение/запись
  `lintIgnores`, `diagnostics` = отфильтрованные, `ignoredDiagnostics`, `ignoreDiagnostic`,
  `unignoreDiagnostic`; смена файла сбрасывает и перечитывает. Verify: typecheck; живой прогон —
  скрытие переживает reload, другой файл его не видит, «вернуть» пишет секцию обратно
  (проверить `server/var`/секцию проекта по месту, как соседние секции).
- [ ] **LP3.3 — `LintFixDialog.vue` + проводка + i18n (LP-D9/D16).** Кнопки строки «Исправить…»/«Скрыть…»,
  варианты по правилу, уведомления; старый прямой `fixDiagnostic` уходит внутрь диалога. Verify:
  typecheck+build; живой прогон на DrivingTriplets — у loop-click три варианта, у zero-run два, у
  degenerate-tail один; каждый фикс обратим Ctrl+Z, скрытие — нет (и не должно быть).
- [ ] **LP3.4 — Шапка панели и бейдж (LP-D12).** Тумблер «Показать скрытые (N)», строки скрытых с
  «Вернуть», серый бейдж при «только скрытые», отсутствие бейджа на чистом файле. Verify: живой
  прогон — скрыть все 26 в DrivingTriplets → бейдж серый «26», панель открывается, «вернуть»
  возвращает по одному; чистый файл (points.gnaural) — бейджа нет.
- [ ] **LP3.5 — Проба расширена + замок зарегистрирован (LP-D14).** В `probe-lint-problems.ts`:
  (7) фикс zero-run Manatee → счётчик 25, undo → 26; (8) диалог loop-click — три варианта, зеркальный
  фикс убирает строку; (9) скрыть degenerate-tail → строка ушла, reload → не вернулась, «вернуть» →
  вернулась. Регистрация в `docs/qa/tests.json` + инвариант в `qa-knowledge.md`; `validate-qa.js`.
  Verify: проба ПРОШЛО целиком; `validate-qa.js` OK.

### Phase 4 — приёмка

- [ ] **LP4.1 — PAUSE: приёмка владельцем** всех трёх сюжетов на DrivingTriplets (и CandyWreck как
  стресс длинного списка: 340 строк). Замечания → решения LP-D17+.

## 5. Риски

- **Скрытие привязано к `voice.id`** (LP-D13): удаление голоса из файла сторонним редактором сместит
  id и скрытие «переедет» на соседа. Симптом заметен (строка пропала у не того голоса), лечится
  «вернуть»; не автоматизируем.
- **Индексы точек в диагностике живые, но кнопка нажимается позже релинта** — между релинтом и
  кликом правок нет (UI однопоточный), а `applyZeroRunFix` всё равно пересчитывает кластер от
  `pointIndex` по текущему расписанию и отказывает, если кластера там нет (LP-D7).
- **Квантование при сохранении** (разд. 2): после фикса и Ctrl+S правленый голос переписывается
  целиком до 1e-3 — файл изменится сильнее, чем на один кластер. Это поведение редактора (JF-D2), в
  приёмке проговаривается заранее, чтобы не считаться дефектом фикса.
- **Удаление `--tp-*`** (LP-D6) может задеть неизвестного потребителя — решение по grep-у на LP1.2,
  а не по памяти; при сомнении оставить и записать.
- **Escape на докованной панели** (LP-D5): закрывать докованную панель по Esc непривычно; прецедент
  SPC2.3 есть, владелец видит на LP1.4 и может отменить — тогда guard сужается до `mode === 'floating'`.
- **Ложное «зелёное» пробы на состоянии, истинном до действия** (урок «assertions that pass by
  themselves»): в LP1.3/LP3.5 перед каждой проверкой явно фиксируется противоположное состояние
  (панель закрыта → открыть; строка есть → скрыть).
- **Песочница обязательна**: фиксы в пробе пишут в фикстуру write-through; прогон только под
  `MW_WRITE_FENCE`/`MW_RUNTIME_DIR` (QA rule 4), не на `D:\bin\Presets`.
