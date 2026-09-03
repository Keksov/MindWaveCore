# contract-tile-crosschecks — починка F-0053: мёртвые tile-кросс-чеки приёмочного харнесса SpectrumCore

Находка: `docs/qa/findings.json` → F-0053 (severity medium, вердикт владельца — bug).
Семейство F-0012: проверка, которая молча перестала проверять. Именно из-за неё дефект
F-0052 прожил незамеченным — его естественный ловец (tile-кросс-чеки) читал null.

## 1. Требования владельца (дословно)

1. BM0.2 (2026-09-03): «Согласен с твоими рекомендациями» — в т.ч. BM-D7: «F-0053
   самостоятельный дефект, чинится отдельной задачей за границей spectrum-bin-mapping;
   до починки tile-кросс-чеки не проверяют ничего».

Требований к способу починки владелец не формулировал — способ выбран решениями CT-Dn ниже
и сдаётся на PAUSE (CT4.1).

## 2. Факты (проверены чтением кода и прогонами, 2026-09-03)

- Воркер с SF11.6 (коммит 256086b) отдаёт матрицу тайла как base64 little-endian Float32,
  row-major `[frame][bin]`: `SpectrumCoreFftwWorkerProbe.pas:797-813` — `"frames":[]`
  (пустой, оставлен для старых читателей) + `"binsB64":"<base64>"`. Размер матрицы —
  `emittedFrameCount * binCount` (`:771`, `:782`).
- Харнесс `scripts/run-parity-tests.ps1` по-прежнему читает старую форму
  `@($tile.frames)[0].bins`: S1.3 (`:359`), W2 (`:381`, `:385`, `:402` — плюс `timeSec`
  из кадров, `:383`), W3 (`:426`, `:440-444`), B2.2 (`:492`).
- Под `Set-StrictMode -Version Latest` чтение `[0]` из пустого массива не даёт null, а
  РОНЯЕТ скрипт: `-Suite contract` умирает «Index was outside the bounds of the array»
  сразу после сборки exe, ни один contract-чек не выполняется (прогон 20260903, suite=all:
  ledger/unit/golden/structural зелёные, contract красный этим исключением).
- Времена кадров в ответе get-tile больше не приходят. Формула воркера:
  `frameTime(i) = (i*hop + window div 2) / sampleRate` (`SpectrumCoreFftwAnalysis.pas:648`,
  ленивый путь `:774` эквивалентен); обратное отображение время→кадр — `:387-388`.
  `point-query` отдаёт `frameIndex` и `frameTimeSec` (`WorkerProbe.pas:459`) — формулу
  можно сверить с боевым exe, не веря выводу вслепую.
- `get-peaks` (SF24.1) отдаёт `peaksB64` — base64 LE Float32, `[min,max,rms]` на бакет
  (`WorkerProbe.pas:1655-1694`).
- Спека `spec/fftw-worker-probe-contract.md` отстала: get-tile (`:80`) описывает кадры с
  `bins` в JSON; `binsB64`, `peaksB64` и команда `get-peaks` не упомянуты вовсе.
- Не задето: W1 (export-matrix, sha256), B1.2 (binFrequenciesHz — по-прежнему JSON-массив),
  B3.2 (метаданные), B4 (area-query), а также structural/equiv-чеки one-shot CLI
  (`:706-722`, `:812-832` харнесса — это JSONL one-shot, он кадры шлёт как раньше).
- Прецедент замков этого семейства: T-90 (`-Suite unit`), T-91 (`-Suite golden`) в
  `docs/qa/tests.json` — суиты ps1-харнесса как QA-тесты.

## 3. Решения

- **CT-D1** Чиним читателя, не формат. `binsB64` — намеренное перф-решение SF11.6 (уйти от
  FloatToStrF по массиву данных); контракт воркера не откатываем, харнесс декодирует.
- **CT-D2** Один помощник декодирования на все чеки: `ConvertFrom-TileBins $tile` →
  массив кадров (каждый — `float[]`). Обязательные проверки внутри: поле `binsB64` есть;
  `emittedFrameCount > 0` и `binCount > 0`; число декодированных float ==
  `emittedFrameCount * binCount`; иначе — исключение, то есть красный чек. Пустота или
  смена формата больше никогда не «сравнение null с null» (инвариант-кандидат для
  qa-knowledge.md при закрытии: кросс-чек, не получивший данных, обязан краснеть).
- **CT-D3** Времена кадров для W2(a) харнесс вычисляет формулой воркера
  `(i*hop + window div 2)/sampleRate` из параметров, которые сам же передал (window=2048,
  hop=512) и sampleRate из open-analysis. Чисел от руки нет; формула сверяется с боевым
  exe тут же в чеке: `point-query` на вычисленном времени кадра 3 обязан вернуть
  `frameIndex == 3` и `frameTimeSec`, совпадающий с вычисленным (допуск 1e-6).
- **CT-D4** `Assert-WorkerResponse` для get-tile (`:331`) требует и `binsB64`
  (`frames` остаётся в списке, пока воркер шлёт поле для старых читателей).
- **CT-D5** Спека приводится к действительности: get-tile — `binsB64` (base64 LE Float32,
  row-major `[emittedFrameCount][binCount]`), `frames:[]` помечен как legacy-пустышка;
  добавляется раздел `get-peaks`/`peaksB64`. Примеры ответов сняты с боевого exe, не
  написаны от руки.
- **CT-D6** Регрессионный замок — сама contract-суита как QA-тест (кандидат T-94,
  `pwsh -NoProfile -File ../SpectrumCore/scripts/run-parity-tests.ps1 -Suite contract`,
  по образцу T-90/T-91). Пара красный/зелёный: дофиксовый харнесс
  (`git show HEAD:scripts/run-parity-tests.ps1`) на текущем воркере падает «Index was
  outside the bounds of the array»; починенный — зелёный. Плюс мутационное доказательство
  ловкости CT-D2: временная порча имени поля в помощнике (`binsB64` → `binsB64x`) обязана
  дать красную суиту, не зелёную. Регистрация T-94 в tests.json и инварианта в
  qa-knowledge.md — на `/qa close F-0053`, не здесь.

## 4. Шаги

### Фаза 0 — план
- **CT0.1** Разведка + план + леджер; F-0053 → status `planned`, `plan` заполнен.

### Фаза 1 — оживить кросс-чеки (SpectrumCore, run-parity-tests.ps1)
- **CT1.1** Красный артефакт «до»: пересобрать оба exe от HEAD (память: stale build
  baseline), прогнать `-Suite contract`, сохранить вывод с «Index was outside the bounds»
  в `docs/contract-tile-crosschecks/ct1.1-before.txt`. Затем помощник
  `ConvertFrom-TileBins` (CT-D2) + перевод S1.3 на него + `binsB64` в обязательных полях
  get-tile (CT-D4). Verify: `-Suite contract` доходит дальше S1.3 (падения W2/W3/B2.2 ещё
  ожидаемы), сами S1.3-сравнения дают ненулевые массивы.
- **CT1.2** W2 на помощнике: времена кадров формулой + сверка с point-query (CT-D3);
  zoom-чеки (a)/(b) сравнивают декодированные матрицы. Verify: W2-блок зелёный в
  `-Suite contract`.
- **CT1.3** W3 и B2.2 на помощнике; grep-свип: в contract-ветке скрипта не осталось ни
  одного чтения `.frames` у ответов get-tile. Verify: `-Suite contract` целиком зелёный.
- **CT1.4** Полный прогон `-Suite all` (ledger/unit/golden/structural/contract) — всё
  зелёное. Если оживший чек вскрыл НАСТОЯЩЕЕ расхождение воркера с one-shot — это не
  провал шага: завести находку в docs/qa и остановиться на ней (см. риск Р1).

### Фаза 2 — спека
- **CT2.1** `spec/fftw-worker-probe-contract.md`: get-tile переписан под binsB64, раздел
  get-peaks добавлен (CT-D5); примеры — с боевого exe. Verify: вычитка примеров против
  реального вывода (побайтно по полям).

### Фаза 3 — замок (последний шаг перед PAUSE)
- **CT3.1** Доказательство пары красный/зелёный (CT-D6): (а) дофиксовый харнесс красный —
  артефакт ct1.1-before.txt; (б) мутация `binsB64`→`binsB64x` в помощнике → суита красная
  (сохранить вывод в `ct3.1-mutation-red.txt`, мутацию откатить); (в) починенный харнесс
  зелёный. Verify: три артефакта на месте, рабочее дерево SpectrumCore чистое от мутации.

### Фаза 4 — сдача
- **CT4.1 PAUSE** Показать владельцу: живые кросс-чеки (что именно снова проверяется),
  пару красный/зелёный, обновлённую спеку. Дальше — `/qa close F-0053` (T-94, инвариант,
  профиль fast) в отдельной сессии.

## 5. Риски

- **Р1** W2/W3/B2.2 гнили с SF11.6 — оживление может вскрыть реальные расхождения
  воркера. Это новые находки (docs/qa), не «сломанный план»; шаг CT1.4 их не маскирует.
- **Р2** Формула времени кадра могла разойтись с воркером — закрыто сверкой через
  point-query внутри самого чека (CT-D3).
- **Р3** Порядок байт/тип: blob — little-endian Float32; `[BitConverter]` на win64 LE —
  совпадает; помощник дополнительно ловит несовпадение длины (CT-D2).
- **Р4** CRLF/скриптовые правки: ps1 и md правятся только Edit-инструментом, без
  split/join (память: crlf-scripted-edits).
- **Р5** Протухшие exe: перед КАЖДЫМ базовым прогоном пересборка от HEAD (память:
  stale-build-baseline).

## 6. Проверка (verify фичи)

- `pwsh -NoProfile -File SpectrumCore/scripts/run-parity-tests.ps1 -Suite contract` — зелёный.
- `... -Suite all` — зелёный (ledger/unit/golden/structural/contract).
- Пара красный/зелёный из CT3.1 воспроизводима по артефактам.
- MindWaveCore/GnauralCore не затронуты — их verify не требуется.
