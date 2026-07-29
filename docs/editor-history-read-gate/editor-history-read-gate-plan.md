# editor-history-read-gate — план

Баг, замеченный при диагностике graphs-render-placeholder: `GET /api/audio/editor` отдаёт **403** для
пресетов вне «пишущих» корней, хотя это READ-запрос. Ошибка глотается `.catch` в use-gtrack-lanes, так
что дорожки строятся, но пометка/фиксация generator-голосов молча теряется.

## Премиса / авторизация владельца

- Наблюдение (мой флаг, graphs-render-placeholder): консоль ForestMeditation — `GET /api/audio/editor
  … 403 (Forbidden)` из [use-gtrack-lanes.ts:604](../../../GnauralCore/ui/composables/use-gtrack-lanes.ts) (`fetchEditorDocument`, пометка generator-голосов).
- Владелец (2026-07-19, «Да»): завести под это отдельный план+леджер.

## Диагноз (подтверждён, curl по running-серверу :9000)

- `GET /api/audio/editor?path=<ForestMeditation.gnaural>` → **403** `{"error":"History directory would
  be created outside the allowed roots"}` — это проверка `.history`
  ([gnaural-editor-store.ts:518-523](../../../GnauralCore/server/gnaural-editor-store.ts)), НЕ файловая проверка корней.
- `GET /api/audio/schedule?path=<тот же файл>` → **200, 138 970 байт** — файловая проверка корней
  (`resolveAllowedAudioFilePath`, те же `getAudioAccessRoots()`) проходит.

Значит файл внутри разрешённых корней, но его сиблинг-каталог `.history` признан вне их. Причина
асимметрии: файловая проверка realpath'ит САМ ФАЙЛ (попадает внутрь корня), а `.history`-проверка
realpath'ит `dirname(файла)` и требует результат внутри корня (для `d:\bin\Presets\…` он попадает
наружу). Оба используют realpath (`canonicalizePathForCheck` и `canonicalizePath` идентичны по методу) —
дело не в методе канонизации, а в том, что `resolveEditorFile` гоняет write-ориентированную проверку
размещения `.history` на КАЖДОЙ операции редактора, включая read-only `loadDocument`.

## Решения

- **EH-D1.** Первопричина (подтверждена curl): `resolveEditorFile` (общий для всех операций) требует
  размещаемость `.history` даже на чтении. Reads не создают `.history` — проверка тут лишняя и ложно
  400/403-ит пресеты на путях, где realpath(dirname) выходит за корни.
- **EH-D2.** Фикс: параметризовать `resolveEditorFile(path, roots, { requireHistoryWritable = false })`.
  READ-операции (`loadDocument`, чтение/список истории) → `false` (без `.history`-проверки) → 403 уходит,
  generator-голоса снова фиксируются. WRITE-операции (`save`, `autosave`, commit, restore, создание
  history-снапшота) → `true` (проверка сохраняется — им `.history` реально нужен).
- **EH-D3.** Корректность WRITE-пути — ОТДЕЛЬНЫЙ вопрос: ложный ли это негатив от realpath-асимметрии
  (тогда и сохранение пресета 403-ит зря) или легитимная непишущая локация. Вне области READ-фикса. Если
  владелец увидит 403 и на сохранении пресета — подтвердить логированием канонического набора корней +
  realpath(parentDir) и выровнять канонизацию. Зафиксировано как follow-up.

## Шаги

- **Фаза 0** — EH0.1: план + progress.json.
- **Фаза 1** — EH1.1: подтверждение первопричины (curl-пробы editor 403 vs schedule 200) — выполнено.
- **Фаза 2** — EH2.1: параметризовать `resolveEditorFile` + развести read/write-вызовы; юнит-тест
  (read допускается там, где `.history` неразмещаем; write по-прежнему проверяется).
- **Фаза 3** — EH3.1: PAUSE — владелец в реальном приложении: пресет открывается без 403 в консоли,
  generator-голоса залочены; сохранение по-прежнему пишет `.history` там, где валидно.

## Риски

- Не ослабить запись: `requireHistoryWritable=true` обязателен на всех WRITE-путях (перечислить точно по
  вызовам `resolveEditorFile` в gnaural-editor-store.ts: 284=read, 300/333/380/454=write, 346/360 —
  проверить листинг/чтение истории).
- Бэкенд GnauralCore/server — правка требует полного рестарта AppCore (bun --watch его не подхватывает;
  консоли нет — логировать в var/*.log при необходимости).
- GnauralCore/server — CRLF? Проверить перед правкой (память crlf-scripted-edits).

## Проверка

`bun test ui server` (GnauralCore); повторить curl-пробу (editor → 200 на пресете, schedule → 200);
save-эндпоинт на валидном пути по-прежнему 200 и создаёт `.history`. Финал — PAUSE (EH3.1).
