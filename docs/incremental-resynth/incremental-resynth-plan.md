# incremental-resynth — пересчёт только изменившихся участков волны и спектра после Save

**Owner request (2026-07-27):**

> «Оптимизация генерации волны и спектра после сохранения изменений. Судя по графику, сейчас в тот
> момент, когда я нажимаю Save, происходит полное перестроение графика волны и спектра от первой до
> последней точки. Если это так, то нужно рассмотреть возможно пересчёта только изменившихся участков
> волны и спектра, т.к. мы знаем время изменившихся участков - точка(и) и её соседи справа и слева»
> *(цитата дословная, с опечаткой источника: «возможно»).*

**Owner answers (уточнение объёма, 2026-07-27, AskUserQuestion):**

- Объём — **все три фазы** предложенной схемы: сужение ключа кеша → диапазонный рендер в `Gnaural.exe`
  → `patch-analysis` в воркере + точечная инвалидация в UI. Пересборка обоих exe принимается.
- Метод — **план + леджер**, как у [wave-spectrum-cache](../wave-spectrum-cache/wave-spectrum-cache-plan.md)
  и [synth-parallel-render](../synth-parallel-render/synth-parallel-render-plan.md).

Ledger (authoritative): [incremental-resynth-progress.json](incremental-resynth-progress.json).
Методология — Plan + Ledger: атомарные покоммитные шаги `IR1.1 …`, `verify` перед `done`,
`validate-ledger.js` перед каждым docs-коммитом, **на PAUSE-шагах останавливаемся и спрашиваем
владельца**. Код лежит в четырёх репозиториях: `GnauralCore/ui` (представления графиков + редактор),
`GnauralCore/server` (сессия анализа + источник аудио + editor store), `GnauralCore/cli` (FPC-синтез),
`SpectrumCore/src` (FPC-воркер STFT), протокол — `SharedPasCore/ts`.

**Ось относительно уже сделанного.** [wave-spectrum-cache](../wave-spectrum-cache/wave-spectrum-cache-plan.md)
убрал повторные open'ы **неизменённого** файла (диск-кеш WAV + грубых тайлов);
[synth-parallel-render](../synth-parallel-render/synth-parallel-render-plan.md) ускорил сам синтез
(24.1 с → 6.2 с на ForestMeditation, 16 ядер). Обе фичи бьют по стоимости **полного** прохода. Эта
фича бьёт по **объёму работы**: после правки одной точки полный проход вообще не нужен.

---

## 1. Требования владельца (дословно → нумерованно)

1. Подтвердить или опровергнуть: при Save действительно происходит **полное перестроение** волны и
   спектра от первой до последней точки.
2. Если да — **пересчитывать только изменившиеся участки**, опираясь на то, что время изменения
   известно: изменённая точка (точки) и её соседи справа и слева.

---

## 2. Что есть сейчас (verified 2026-07-27, чтением кода)

### 2.1. Требование 1 подтверждено: Save = полное перестроение × число открытых анализов

1. **UI сбрасывает всё.** Любое изменение содержимого расписания бампает `spectrogramReloadKey`
   ([TracksPanel.vue:1335](../../../GnauralCore/ui/components/TracksPanel.vue#L1335), watch на
   `audio.gnauralSchedule` со сравнением сигнатуры содержимого). Каждый `WaveformView` /
   `SpectrogramView` / `SpectrogramMinimap` реагирует полным `close()` + `open()`
   ([WaveformView.vue:568](../../../GnauralCore/ui/components/WaveformView.vue#L568) → `openForFile`
   → [:528-548](../../../GnauralCore/ui/components/WaveformView.vue#L528-L548);
   [SpectrogramView.vue:987](../../../GnauralCore/ui/components/SpectrogramView.vue#L987)), а `open`
   чистит **весь** кеш тайлов ([use-spectrogram.ts:283-285](../../../GnauralCore/ui/composables/use-spectrogram.ts#L283-L285)).
2. **Сервер рендерит весь WAV заново.** Ключ дискового кеша рендера — `sha1` **всего** содержимого
   `.gnaural` (+ solo-набор): [spectrogram-audio-source.ts:173-180](../../../GnauralCore/server/spectrogram-audio-source.ts#L173-L180)
   и [:230-241](../../../GnauralCore/server/spectrogram-audio-source.ts#L230-L241). Правка одной точки
   меняет хэш → промах → `Gnaural.exe` синтезирует расписание целиком.
3. **Воркер декодирует весь WAV заново.** `open-analysis` строит новый `TFftwAnalysis`
   ([SpectrumCoreFftwWorkerProbe.pas:1311](../../../SpectrumCore/src/apps/SpectrumCoreFftwWorkerProbe.pas#L1311)),
   т.е. новый декод (для ForestMeditation — 1500 с × 44.1 кГц × 2 канала × 2 Б ≈ **265 МБ** WAV).
4. **Персистентный кеш тайлов промахивается целиком.** `tileContentHash` — тот же изменившийся sha1
   ([spectrogram-session.ts:407](../../../GnauralCore/server/spectrogram-session.ts#L407)), поэтому
   пересчитываются **все** тиры overview-пирамиды, а не только затронутые.
5. **Умножается на число различных solo-наборов.** Отдельный анализ (значит, отдельный рендер +
   декод + STFT) заводится на каждый различный `soloVoiceIds`: overall-стек (по каналу) плюс каждая
   дорожка с solo-волной/спектром ([TracksPanel.vue:230/243/316/346/452/565/936](../../../GnauralCore/ui/components/TracksPanel.vue#L230)).
   Всё сериализовано через один `queue` на сокет
   ([spectrogram-session.ts:255-263](../../../GnauralCore/server/spectrogram-session.ts#L255-L263)) —
   времена складываются, а не перекрываются.

Опорная цифра: профиль из synth-parallel-render — ForestMeditation 1500 с, 31 голос, полный
offline-рендер **6.2 с** (после распараллеливания; было 24.1 с), синтез = 98 % рендера.

### 2.2. Требование 2 выполнимо: три несущих факта

- **Модель.** Точки редактора хранят **абсолютное** `timeSec` и при перетаскивании зажаты между
  соседями (`clampPointTime`, [use-gtrack-lanes.ts:2003](../../../GnauralCore/ui/composables/use-gtrack-lanes.ts#L2003);
  групповой drag тоже ограничен соседями, [:1956-1963](../../../GnauralCore/ui/composables/use-gtrack-lanes.ts#L1956-L1963)).
  В XML entry хранят `duration`, поэтому правка точки *i* меняет длительности только двух смежных
  entry — абсолютные времена **дальше по таймлайну не сдвигаются**. Изменённый интервал голоса =
  `[t(i-1), t(i+1)]`; для набора точек — объединение; исключение — последняя точка (меняет
  длительность голоса) → см. IR-D11.
- **Синтез.** Параллельный offline-рендерер уже блочный, с per-voice control-снапшотами по
  16-сэмпловым тикам (`renderOfflineData`, [GnauralSynth.pas:975](../../../GnauralCore/cli/core/GnauralSynth.pas#L975)).
  Состояние голоса в произвольный момент `t0` состоит из `FcurEntry` (walk по расписанию),
  `FpcmPos` (индекс сэмпла) и фазы `FsinPosL/R` — фазу можно накопить по пропущенным тикам **без
  единого `sin()`** (≈ 4.1 млн сложений на голос на 1500 с, т.е. миллисекунды). Штатный `seek()`
  делает только `FcurrentSampleCount := target` + `resetAllVoiceEntries`
  ([:1097](../../../GnauralCore/cli/core/GnauralSynth.pas#L1097), [:210-216](../../../GnauralCore/cli/core/GnauralSynth.pas#L210-L216)) —
  для realtime этого достаточно, для бит-в-бит рендера **недостаточно**, посев надо дописать.
- **Воркер.** Декодированные сэмплы лежат обычным буфером `FSamples: PSingle`
  ([SpectrumCoreFftwAnalysis.pas:92](../../../SpectrumCore/src/core/SpectrumCoreFftwAnalysis.pas#L92)),
  STFT ленивый (Opt C: тайлы считаются по требованию). Перезапись куска буфера + инвалидация только
  перекрывающих тайлов — естественная операция; `analysisId` и геометрия (`frameCount`,
  `durationSec`) при этом не меняются, значит UI может сохранить остальные тайлы.

### 2.3. Отдельная находка: немые голоса не влияют на выход

В `fillBuffer` немой голос пропускается **целиком** — и в периодическом апдейте
([GnauralSynth.pas:548](../../../GnauralCore/cli/core/GnauralSynth.pas#L548)), и в посэмпловом
синтезе ([:646](../../../GnauralCore/cli/core/GnauralSynth.pas#L646)); в параллельном рендерере то же
(«muted-голоса исключены из `ctx.live`»). Значит немой голос **не потребляет** и глобальный `bbRand`.
Следствие: выход solo-рендера зависит только от **звучащих** голосов + глобальных параметров — и это
делает сужение ключа кеша (IR-D2) точным, а не эвристическим.

---

## 3. Решения (полные тексты — в леджере)

- **IR-D1** — диагноз: Save = полное перестроение (рендер + декод + вся пирамида тайлов + сброс всех
  тайлов в UI), умноженное на число различных solo-наборов и сериализованное очередью сессии.
- **IR-D2** — ключ WAV-кеша и `tileContentHash` считаются от **реально звучащих** голосов (audible
  scope), а не от всего файла. Обосновано 2.3.
- **IR-D3** — `reloadKey` перестаёт быть глобальным: переоткрываются только представления, чей
  solo-набор пересекается с изменёнными голосами.
- **IR-D4** — `changedRange` вычисляется **на сервере** при сохранении (там есть и старый, и новый
  XML), а не в UI: один источник истины для всех путей записи (Save, voice mute, patch-voice-state).
- **IR-D5** — диапазонный рендер `Gnaural.exe` (`--range t0 t1`) с **точным** посевом состояния в
  `t0` (entry-walk + `FpcmPos` + накопление фазы по тикам без `sin()`). Критерий — бит-в-бит с
  вырезкой из полного рендера.
- **IR-D6** — область применимости диапазонного рендера = класс `canRenderParallel` (single-loop и
  все голоса ∈ {binaural, PCM, iso}); pink noise (глобальный `bbRand`) и water/rain (общие
  mother-буферы) → fallback на полный рендер. Jump-ahead для LCG — вопрос **Q1**.
- **IR-D7** — склеенный WAV обязан быть **побайтово равен** полному рендеру нового содержимого: этот
  же файл через общий namespace `audio-cache-manifest` отдаётся плееру и экспорту (WC-D4).
- **IR-D8** — воркер получает команду `patch-analysis` (перезапись диапазона `FSamples` +
  инвалидация только перекрывающих тайлов в памяти и на диске); `analysisId` и геометрия не меняются.
- **IR-D9** — граница STFT: инвалидируется расширенный диапазон `[t0 − (window/2 + hop),
  t1 + (window/2 + hop)]` — окна, перекрывающие стык, обязаны пересчитаться.
- **IR-D10** — UI: вместо бампа `reloadKey` — сообщение `spectrogram:patched
  {analysisId, timeStartSec, timeEndSec}`; представление выбрасывает только перекрывающиеся тайлы и
  сбрасывает peaks-кеш, если видимое окно пересекается с диапазоном.
- **IR-D11** — обязательный fallback на полный путь: изменилась длительность (сдвинулась последняя
  точка, добавлена/удалена точка в хвосте), изменился состав голосов, есть небезопасные типы голосов
  (IR-D6), изменились глобальные параметры (`loops`, overall volume, stereo swap) или параметры
  анализа.

---

## 4. Фазы и шаги

Граф зависимостей (`dependsOn`) и проверка ацикличности — в леджере.

**Фаза 0 — инвентаризация**: `IR0.1` план + леджер + verified-факты текущего состояния.

**Фаза 1 — дешёвый выигрыш без правок FPC** (правка одного голоса перестаёт трогать дорожки
остальных): `IR1.1` audible-scope fingerprint для WAV-кеша и `tileContentHash` (IR-D2) ·
`IR1.2` точечный `reloadKey` в UI (IR-D3) · **`IR1.3` PAUSE** — владелец на реальном приложении.

**Фаза 2 — диапазонный рендер (FPC `Gnaural.exe`)**: `IR2.1` точный посев состояния в `t0` +
ключ `--range`, бит-в-бит harness (фикстуры circle/hypnosis/ForestMeditation от PS) ·
`IR2.2` предикат применимости + fallback (IR-D6/IR-D11) · **`IR2.3` PAUSE**.

**Фаза 3 — `changedRange` + склейка WAV**: `IR3.1` серверный diff старого/нового XML → `changedRange`
(+ типы в `SharedPasCore/ts`) · `IR3.2` склейка чанка в копию кешированного WAV под новый
content-hash, проверка байт-в-байт vs полный рендер (IR-D7) · **`IR3.3` PAUSE**.

**Фаза 4 — `patch-analysis` + точечная инвалидация в UI**: `IR4.1` воркер: команда `patch-analysis`
(`FSamples` + инвалидация тайлов/тиров, IR-D8/IR-D9), пересборка exe + обновление бандл-копии ·
`IR4.2` сессия: маршрутизация патча на все живые анализы этого пути + сообщение
`spectrogram:patched` · `IR4.3` UI: точечная инвалидация тайлов и peaks вместо `close`/`open`
(IR-D10) · **`IR4.4` PAUSE** — финальная приёмка на ForestMeditation.

---

## 5. Риски

- **R1 — бит-в-бит.** Склеенный WAV отдаётся плееру и экспорту (IR-D7). Любое расхождение фазы на
  стыке = щелчок в экспортированном файле. Митигация: harness бит-сравнения от synth-parallel-render
  (детерминированный рендер, зафиксированные sha256 фикстур) как обязательный `verify` шагов IR2.1/IR3.2.
- **R2 — пересборка двух exe.** `Gnaural.exe` (`GnauralCore/cli/build/x64`, бандл-шэдоу нет) и
  `SpectrumCoreFftwWorkerProbe.exe` (**есть** бандл-копия — после сборки обновить
  `MindWaveCore/server/vendor/spectrumcore/win64/` + `manifest.json`, иначе AppCore возьмёт старую;
  память [worker-exe-bundled-copy-shadows-dev-build], [gnaural-exe-is-ours-rebuild-it]). Правила
  Pascal — `PASCAL_CONVENTIONS.md` (AGENTS.md).
- **R3 — небезопасные голоса.** pink noise использует глобальный `bbRand`, water/rain — общие
  mother-буферы; для них состояние в `t0` не восстанавливается дёшево → fallback (IR-D6), не «почти
  правильный» рендер.
- **R4 — размазывание окна STFT.** Инвалидация ровно `[t0,t1]` оставит на стыке кадры, посчитанные по
  смеси старых и новых сэмплов → артефакт-полоса. Лечится IR-D9.
- **R5 — рассинхрон кешей.** WAV-кеш, дисковый кеш тайлов, warm-LRU анализов и клиентский кеш тайлов
  инвалидируются в трёх разных местах; частичная инвалидация — это ровно тот случай, где рассинхрон
  даёт «застрявший» участок графика. Каждый шаг фаз 3–4 обязан гонять реальное приложение.
- **R6 — кросс-репо и артефакты.** Коммитим `git -C <repo>` по репозиториям, стейджим только свои
  файлы (память [multi-repo-commit-structure]); серверные правки в `GnauralCore/server` не
  подхватываются `bun --watch` — нужен полный рестарт AppCore, логи в `var/*.log`
  (память [bun-watch-ignores-cross-repo-server]).
- **R7 — профилирование.** `PERF_LOG_ENABLED` / `app.config.performance` сами становятся узким местом
  (память [instrumentation-becomes-the-bottleneck], AGENTS.md «Perf diagnostics»): включать точечно,
  выключать перед замером итогового времени.

---

## 6. Verify

- `GnauralCore` — `bun test ui server`.
- `MindWaveCore/ui` — `bun run typecheck` (vue-tsc) + `bun run build` (quasar). Серверный typecheck —
  локальный tsc 5.7.3 + throwaway tsconfig (память [server-typecheck-bunx-tsc-drift]).
- `MindWaveCore/server/bun.exe run ../validate-ledger.js MindWaveCore/docs/incremental-resynth/incremental-resynth-progress.json`
  перед каждым docs-коммитом.
- Бит-в-бит: рендер фикстуры целиком vs полный рендер, собранный из диапазонных кусков → идентичные
  байты WAV (фикстуры `GnauralCore/examples/{circle,hypnosis}` + ForestMeditation).
- **Гонять реальное приложение** (главный критерий): открыть ForestMeditation → подвинуть одну точку
  в середине → Save. Мерить: (1) число запусков `Gnaural.exe` (ожидание после фазы 1 — только
  затронутые solo-наборы; после фазы 3 — только диапазонный рендер); (2) время от Save до
  обновившегося графика; (3) визуально — участки вне изменения **не** перерисовываются с нуля.

---

## 7. Открытые вопросы

- **Q1** — pink noise / water-rain: делать jump-ahead (закрытая форма для LCG `bbRand`, восстановление
  mother-состояния) или оставить постоянный fallback на полный рендер? Default — fallback.
- **Q2** — патчить ли так же HTTP-конвейер плеера/экспорта (`audio-cache-manifest` в
  `MindWaveCore/server/server.ts`), или ему достаточно попадания в общий namespace уже склеенного
  WAV? Default — достаточно общего namespace (IR-D7 это и обеспечивает).
