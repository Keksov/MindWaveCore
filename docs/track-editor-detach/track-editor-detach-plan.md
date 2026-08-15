# track-editor-detach — план

Открытие **«Редактора трека»** в отдельном OS-окне (detach) по стандартному remote-control
паттерну @panel. План готовился для передачи в другую сессию — раздел «Что есть сейчас»
содержит все входные факты, перепроверять их заново не нужно (но ссылки на строки могут
сползти — ориентироваться по маркерам TE*/JF*).

## 1. Требования владельца (дословно)

1. > «Работаем с Редактором трека, это самый ценный кандидат на отображение в отдельном окне.
>    Заведи отдельный план, передам его в другую сессию.»
2. > «Редактор открылся в новом окне, но история редактирования трека открылась в главном окне
>    программы, хотя должна была открыться в том же окне, что и редактор.» (2026-08-16, приёмка
>    TD3.5)
3. > «Повторить полноценное поведение доковой панели — панели в одном окне можно докать как угодно
>    относительно друг друга при помощи стандартного механизма как в главном окне.» (2026-08-16, о
>    том, как история показана в окне отсоединённого редактора)
4. > «Остаётся отдельной панелью дока» (2026-08-16, о поведении «Истории» в главном окне, пока
>    редактор не отсоединён)

## 2. Что есть сейчас

- [TrackEditorDialog.vue](../../../GnauralCore/ui/components/TrackEditorDialog.vue) — PanelWindow
  с `:allow-detach="false"` (TE-D17) и контентом **прямо в диалоге** (не выделен в view):
  мета (голоса/длительность), кнопки undo/redo/история, бары голосов (q-expansion-item: имя,
  mono, mute, XML-люк, таблица точек через общий
  [PointTableView](../../../GnauralCore/ui/components/PointTableView.vue)), q-dialog XML-люка,
  hotkeys поверхности `track-editor` (Ctrl+Z/Y, Escape) на window-слушателе диалога.
- **Обоснование TE-D17 устарело.** Оно писалось, когда редактор владел staging-копией. После
  JF3.1/JF-D7 ([use-track-editor.ts](../../../GnauralCore/ui/composables/use-track-editor.ts))
  редактор — тонкий адаптер над **живой моделью**: единственная воронка `editStaging()` зовёт
  `gtracks.applyEditTransaction(...)`, undo/redo = глобальный журнал (`gtracks.canUndo/undoEdit`),
  «Применить», драфты и парковка удалены. Стейджинга, который «не существовал бы в другом окне»,
  больше нет.
- **Реальный блокер** — стандартный для всех detach-панелей: дочернее окно = отдельный JS-realm
  со своим `useSharedGtrackLanes` без загруженного файла (PW-D11). Решён remote-control
  паттерном у 5 панелей; ближайший прецедент по составу контента — **point-inspector**
  (PI-D8: model/actions/snapshot + View/Panel/Remote/Dialog), там же уже доказано, что
  PointTableView реалм-чист (рендерится в чужом окне, snapshot→props, жест→один action).
- **Особый случай — XML-люк** (TE5.1/TE5.5): `readVoiceXml`/`lintVoiceXml`/`replaceVoiceXml` —
  **асинхронные запрос-ответ** (fetch документа + `gnaural --validate-strict` на сервере), а
  мост @panel ([use-panel-bridge.ts](../../ui/src/components/panel/use-panel-bridge.ts)) —
  fire-and-forget (`panel-state` вниз, `panel-event` вверх). Ни одна из 5 панелей этого ещё
  не требовала.
- Смежные механизмы, которые «просто работают» у остальных панелей и переиспользуются как есть:
  динамический заголовок (`sendTitle`, VS2.8), геометрия дочернего окна (PW4.1),
  жизненный цикл/watchdog (PW-D2), close-семантика (PW-D6: закрытие ребёнка возвращает панель
  в прежний режим, ячейка дока сохраняется), автопереоткрытие persisted-detached при старте.
- Спутник «История трека» ([TrackHistoryDialog.vue](../../../GnauralCore/ui/components/TrackHistoryDialog.vue)) —
  сам не детачится (`:allow-detach="false"`), открывается/закрывается вместе с редактором
  (TE-D3: `onBeforeUnmount` диалога гасит `historyPanel.open`).
- mute — не поле модели: уходит через `emit('patch-voice-state')` в AudioPage (TE-D4).

## 3. Решения

- **TD-D1 — механизм**: стандартный remote-control паттерн, зеркало PI-D8. Новые файлы в
  GnauralCore/ui: `track-editor-model.ts` (TrackEditorSnapshot + TrackEditorAction, всё
  JSON-сериализуемо), `use-track-editor-snapshot.ts` (реактивный snapshot из singletons),
  `track-editor-actions.ts` (`applyTrackEditorAction(action, api)` — applier поверх
  структурного api), `TrackEditorView.vue` (чистый view: `:snapshot` + emit `action`; локально —
  только эфемерный UI: раскрытие баров, состояние q-dialog XML-люка), `TrackEditorPanel.vue`
  (in-window адаптер), `TrackEditorRemote.vue` (дочернее окно). TrackEditorDialog остаётся
  chrome-обвязкой: PanelWindow + retarget-watch + `:bridge-state` + applier бриджованных
  actions + re-emit `patch-voice-state`. Регистрация в
  [module.ts](../../../GnauralCore/ui/module.ts) `panels[]`: id `track-editor`,
  events `['action']`.
- **TD-D2 — TE-D17 superseded**: комментарии TE-D17 в TrackEditorDialog/плане track-editor
  считать закрытыми этим планом; `:allow-detach` включается (убрать `false`) только в Фазе 3,
  когда remote готов. До того — строго `:allow-detach="false"` (PW-D12: absent Boolean → false,
  но у нас наоборот default true — поэтому до Фазы 3 проп не трогать).
- **TD-D3 — XML-люк через bridge-RPC** (УТВЕРЖДЕНО владельцем 2026-08-15, «вариант A»).
  Расширить мост @panel корреляционным запрос-ответом: `panel-request {id, name, payload}`
  (child→parent) / `panel-response {id, ok, result?, error?}` (parent→child), с таймаутом на
  стороне ребёнка. Родитель: новый проп PanelWindow
  `bridge-request-handlers: Record<string, (...args) => Promise<unknown>>`. Ребёнок:
  PanelHostPage передаёт контенту функцию-проп `bridge-request(name, ...args): Promise<unknown>`.
  Remote собирает из неё `xmlApi` и отдаёт во View пропом; in-window адаптер отдаёт тем же
  пропом напрямую функции staging. Расширение **generic** (никакого знания о редакторе в
  @panel/MindWaveCore). *Альтернативы (veto):* (а) спрятать кнопку XML в detached — деградация
  функции; (б) пушить весь schedule + путь файла ребёнку и звать сервер оттуда — тяжёлый
  snapshot, дублирование `documentXml()`, второй «писатель» валидационного потока.
- **TD-D4 — hotkeys переезжают во View**: таблица EDITOR_HOTKEYS (Ctrl+Z/Y — undo/redo action,
  Escape guard 'panel') регистрируется во View (window-слушатель его realm'а), а не в диалоге —
  оба окна получают клавиши одним кодом. Escape: in-window закрывает панель (как сейчас,
  action `close-panel` применяет диалог), в дочернем окне — эмит стандартного `close`
  (PanelHostPage → `window.close()`, панель вернётся по PW-D6). Маркер
  `data-hotkey-surface="track-editor"` остаётся на PanelWindow (in-window) **и** ставится на
  корень View (покрывает дочернее окно).
- **TD-D5 (ОТМЕНЕНО 2026-08-16 на приёмке TD3.5)** — «История трека» остаётся в главном окне.
  Владелец увидел это живьём и не принял: «история редактирования трека открылась в главном окне
  программы, хотя должна была открыться в том же окне, что и редактор». Формулировка «остаётся
  спутником» на TD0.2 была понята как «остаётся в main», а значила «остаётся рядом с редактором».
  Заменено на TD-D5r2. Код TD-D5 (action `toggle-history` + `historyOpen` в snapshot) остаётся —
  меняется только то, ГДЕ спутник рисуется.
- **TD-D5r2 — спутник едет за редактором** (владелец 2026-08-16, два ответа на приёмке):
  1. в ГЛАВНОМ окне, пока редактор не отсоединён, «История трека» остаётся **отдельной панелью
     дока** — как сейчас, ничего не меняем;
  2. в окне отсоединённого редактора история открывается **в том же окне**, и там работает
     **полноценный док**: «панели в одном окне можно докать как угодно относительно друг друга при
     помощи стандартного механизма как в главном окне».
  Значит дочернее окно перестаёт быть «одна панель во весь экран» и становится вторым хостом
  раскладки. Развёрнуто в Фазе 4.
- **TD-D9 — дочернее окно = второй хост дока.** `usePanelLayout()` сегодня модульный синглтон с
  жёстко зашитым ключом `mindwave-panel-layout`, а состояния панелей — с ключами
  `mindwave-panel-<id>-*`. Реалмы у окон разные, но **localStorage общий**, поэтому ребёнок,
  запустивший тот же код, писал бы раскладку и режимы ГЛАВНОГО окна (PW-D11 через хранилище).
  Решение: раскладка становится **скоупной** — `createPanelLayout(storageKey)` +
  provide/inject у хоста, `usePanelLayout()` отдаёт инжектированный экземпляр и падает на прежний
  синглтон, если хоста нет (главное окно ничего не замечает). Ключи ребёнка:
  `mindwave-panel-layout@<hostPanelId>` и `mindwave-panel-<id>@<hostPanelId>-*` через штатный
  `storageKeys` (механизм уже есть — им живёт file-open, PW-D3).
- **TD-D10 — спутник детачится В ОКНО ХОЗЯИНА, а не в своё.** Манифест панели-хозяина объявляет
  `companions: ['track-history']`; у панели-спутника состояние получает
  `detachHostPanelId` — при `mode === 'detached'` с непустым хозяином `PanelWindow` **не открывает
  своё OS-окно**, но поднимает родительскую сторону моста: содержимое живёт в окне хозяина, а
  жизненный цикл окна принадлежит хозяину (закрылось окно редактора — вернулись обе панели).
- **TD-D11 — мост на КАЖДУЮ панель, а не на окно.** Канал уже адресуется panelId
  (`mw-panel:<id>`), поэтому дочернее окно поднимает по одному детскому мосту на каждую свою
  панель: редактор говорит с `TrackEditorDialog`, история — с `TrackHistoryDialog`. Никакой
  мультиплексии в одном канале: иначе спутник знал бы про хозяина, а @panel — про редактор.
- **TD-D12 — история в ребёнке: снапшот вместо singletons, панель НЕ трогаем.**
  `UndoJournalPanel` (1679 строк) уже принимает источник объектом-пропом (`UndoJournalSource`,
  TE-D16), а шаги журнала — plain JSON (их пишут на диск). Поэтому в дочернем окне источник
  **собирается из присланного снапшота**: `undoSteps`/`undoCursor`/`persistedUndoStepIds` — из
  данных, `rollbackToCursor` — бриджованный action, остальные возможности у track-history и так
  объявлены выключенными (`branches/deepHistory/tags/clearing: false`). Сам компонент журнала не
  меняется ни строкой.
- **TD-D6 — mute**: бриджованный action `set-mute` диалог превращает в тот же
  `emit('patch-voice-state')` в AudioPage (диалог остаётся смонтированным при detach —
  как у point-inspector). Путь TE-D4 не меняется.
- **TD-D7 — сериализуемость**: snapshot и action — только plain JSON (числа/строки/булевы/
  массивы/объекты). Помнить DataCloneError с Vue Proxy: ошибка падает в catch **отправителя**,
  фича молча мертва при зелёных тестах — в живой проверке TD3.4 обязательно прогнать каждый
  вид action и XML-люк. PanelWindow уже deep-watch'ит bridgeState; snapshot строить из
  примитивов (`.value`, map в новые объекты), не отдавать реактивные структуры как есть.

## 4. Состав snapshot / actions (инвентарь)

Snapshot (родитель → ребёнок, пересчитывается от singletons):
`{ hasLane, voiceNames, durationLabel, canUndo, canRedo, historyOpen, voices: [{ id,
description, mono, preparse, pointCount, muted, groups: PointTableGroup[] }] }`
(muted — из `audio.gnauralSchedule`, как `isVoiceMuted` сейчас; groups — как `voiceGroups()`).
Заголовок панели идёт штатным `:title`/`sendTitle`, в snapshot не дублируется.

Actions (ребёнок → родитель, один жест = один action):
- `{ kind: 'rename', voiceId, description }` → `staging.setVoiceDescription`
- `{ kind: 'set-mono', voiceId, mono }` → `staging.setVoiceMono`
- `{ kind: 'set-mute', voiceId, muted }` → re-emit `patch-voice-state` (TD-D6)
- `{ kind: 'table', action: PointTableAction }` → `staging.applyTableAction`
  (PointTableAction уже plain-объект — сериализуем)
- `{ kind: 'undo' } / { kind: 'redo' }` → `staging.undo()/redo()`
- `{ kind: 'toggle-history' }` → `historyPanel.open = !historyPanel.open` (TD-D5)

Bridge-RPC (ребёнок → родитель → ответ, TD-D3): `read-voice-xml(voiceId)`,
`lint-voice-xml(voiceId, block)`, `replace-voice-xml(voiceId, block)` — тонкие обёртки над
методами `useTrackEditor()`.

## 5. Фазы и шаги

- **Фаза 0 — Планирование.** TD0.1 план+леджер · **TD0.2 PAUSE** (сверка решений, особенно
  TD-D3 bridge-RPC и TD-D5 поведение «Истории»).
- **Фаза 1 — Выделение View (чистый рефакторинг, поведение 1:1).**
  TD1.1 `track-editor-model.ts` + `use-track-editor-snapshot.ts` + `track-editor-actions.ts` ·
  TD1.2 `TrackEditorView.vue` (разметка/стили из диалога; hotkeys по TD-D4; xmlApi-проп) +
  `TrackEditorPanel.vue`; TrackEditorDialog худеет до chrome + applier · TD1.3 живая проверка
  in-window паритета (rename/mono/mute/таблица/undo/XML-люк/история/Esc) — до неё Фазу 2 не
  начинать.
- **Фаза 2 — Bridge-RPC (@panel, MindWaveCore).** TD2.1 `use-panel-bridge.ts`: request/response
  с корреляцией и таймаутом; PanelWindow: проп `bridge-request-handlers`; PanelHostPage: проп
  `bridge-request` контенту. Generic, без знания о редакторе.
- **Фаза 3 — Detach.** TD3.1 `TrackEditorRemote.vue` + регистрация в `module.ts` ·
  TD3.2 диалог: `:bridge-state`, `@panel-event`→applier, `:bridge-request-handlers` (3 XML-ручки),
  включить detach (убрать `:allow-detach="false"`) · TD3.3 живая проверка detached: каждый вид
  action, XML-люк (чтение/линт-маркеры/вставка), retarget при detached (заголовок+snapshot),
  mute, история (TD-D5), Esc/закрытие ребёнка/закрытие панели из main, F5 main-окна (re-adopt),
  автопереоткрытие · TD3.4 проба uitest (Playwright popup: `context.waitForEvent('page')`) —
  минимум: детач, один table-action из ребёнка отражается в main, XML-люк read+lint, возврат
  в док; если проба упрётся в ограничения окружения — согласовать деградацию на PAUSE ·
  **TD3.5 PAUSE** (приёмка владельцем) — *пройдена частично 2026-08-16: детач принят, поведение
  «Истории» отклонено, см. TD-D5r2 и Фазу 4.*
- **Фаза 4 — спутник в окне редактора + док в дочернем окне (TD-D5r2).**
  TD4.1 @panel: скоупная раскладка (`createPanelLayout(storageKey)` + provide/inject, TD-D9) —
  главное окно не должно заметить ничего · TD4.2 @panel: оконно-скоупные состояния панелей
  (`storageKeys` с суффиксом хозяина), манифест `companions`, `detachHostPanelId` в
  `PanelWindowState` (TD-D10) · TD4.3 @panel: `PanelHostPage` — из «одна панель во весь экран» в
  хост дока: `PanelDock` + хром на каждую панель + свой мост на каждую (TD-D11); внутри ребёнка
  «Отдельное окно» скрыто, закрытие панели-хозяина закрывает окно · TD4.4 GnauralCore:
  `track-history-model.ts` (снапшот журнала) + `use-remote-track-history-source.ts` +
  `TrackHistoryRemote.vue` + регистрация панели (TD-D12) · TD4.5 GnauralCore: `TrackHistoryDialog`
  становится родителем моста, спутник следует за редактором (в main — как сейчас, при детаче — в
  окно редактора) · TD4.6 живая проверка двух окон + расширение
  `probe-track-editor-detach.ts`: история появляется В ОКНЕ РЕДАКТОРА, там же докается штатным
  механизмом (минимап/перетаскивание/сплиттер), в главном окне её при этом нет; раскладка главного
  окна не тронута · **TD4.7 PAUSE** (приёмка владельцем).

## 6. Риски

- **Регресс принятого in-window поведения при выделении View** (главный, зеркало риска PI-D8):
  Фаза 1 — строго без изменения поведения, «врата» TD1.3 до любого detach-кода.
- **DataCloneError / несериализуемое** (см. TD-D7): падает молча у отправителя; ловить живой
  проверкой всех actions, не типами.
- **Bridge-RPC — новая инфраструктура @panel**: держать generic; таймаут у ребёнка обязателен
  (родитель мог не подписать handlers — кнопки люка деградируют в понятную ошибку, не в вечный
  спиннер).
- **Hotkey-поверхность в двух realm'ах** (TD-D4): проверить, что main-окно при detached не
  реагирует на Ctrl+Z поверхности редактора (View там размонтирован — слушателя нет), а
  дочернее окно не ломает Ctrl+Z инспектора/журнала main-окна.
- **Снапшот с таблицами точек может быть большим** (сотни точек × голоса): пуш на каждую
  мутацию. Прецедент (point-inspector groups) проблем не показал; если протормозит —
  прореживание/диффы отдельным решением, не в этом плане.
- **Мульти-репо**: код — GnauralCore + @panel в MindWaveCore/ui; леджер — MindWaveCore/docs.
  Коммиты по репам раздельно, ставить только свои файлы (параллельные сессии владельца).

## 7. Verify

- `bun run typecheck` + `bun run build` в `MindWaveCore/ui`.
- `bun test src/components/panel` в `MindWaveCore/ui` (модельная сюита панелей, PL-D9 — Фаза 2
  трогает @panel).
- `bun test ui server` в `GnauralCore`.
- `MindWaveCore/server/bun.exe run ../validate-ledger.js docs/track-editor-detach/track-editor-detach-progress.json`
  перед каждым docs-коммитом.
- Приоритет — живой прогон (Фаза 1: паритет in-window; Фаза 3: два окна). Проба uitest —
  раннер **node**, не bun (uitest-правило), песочница порт 3377.
