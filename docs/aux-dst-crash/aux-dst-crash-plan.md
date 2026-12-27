# aux-dst-crash — воркер спектра падает на DST (F-0180)

> **Статус: active, работа не начата.** План написан 2026-12-27; критика —
> [critique/critic-plan.md](critique/critic-plan.md), её находки внесены. Авторитетный леджер —
> [aux-dst-crash-progress.json](aux-dst-crash-progress.json). Префикс решений и шагов — ADC.
> **Начинать после закрытия плана [spectrum-worker-speed](../spectrum-worker-speed/spectrum-worker-speed-plan.md)** (ADC-D1).

## Требования владельца (дословно)

1. (2026-12-27, на вопрос «F-0180 – это баг или так и задумано?») — **«Да, это баг»**
2. (2026-12-27, на вопрос «Завести сейчас план и леджер для F-0180, с исполнением после spectrum-worker-speed?») — **«Да, заводи
   план, проверь критиком, а потом сразу запускай /fix spectrum-worker-speed»**

## Контекст

Команда `aux-transform` с `dst-forward` или `dst-inverse` роняет воркер с кодом `0xC0000374` (порча кучи), если на входе 8
чисел и больше. Замер на SpectrumCore `e28da58`: длины 8, 12, 15, 16, 17, 64, 100, 1024 — падение у обеих операций, 1, 2 и 7 —
ответ; остальные пять операций на тех же длинах не падают.

### Причина

В одном процессе два рантайма C. `src/bindings/SpectrumCoreAvtxBridgeStatic.inc` просит и `ucrt`, и `msvcrt`, и линковщик FPC
берёт `malloc` и `free` из UCRT, а `calloc` — из `msvcrt.dll` (`objdump -p`). `calloc` зовёт только быстрый путь DST
(`avtx_tx_dct.c`), он включается с длины 8. Память выделяет одна куча, освобождает другая.

### Проба исправления (сборки вне репозитория)

| Строки `LINKLIB` после `avtx_bridge`, `m` | Сборка | Падений |
|---|---|---|
| `ucrt`, `msvcrt` (сейчас; sha256 равен воркеру в `build/win64`) | да | 16 |
| `ucrt` | нет: `calloc`, `sincos` не найдены | — |
| `ucrt`, `mingwex` | нет: то же | — |
| `ucrt`, `ucrtbase` | да, `msvcrt.dll` в импорте exe нет | 0 |

Последний вариант: 100 из 100 ответов, которые давала и прежняя сборка, совпали; 6736 значений DST сошлись с прямой формулой,
наибольшая относительная ошибка 5,3e-7; кернел-тест зелёный. Критик сверил шире: 97 248 чисел MDCT и DCT равны до бита,
`compare-builds.mjs` — 22 500 ответов без расхождений, с `-O2 -B` лечение тоже работает; кернел-тест на прежней линковке при длине
8 падает 3 раза из 3. Пробы — `aux.mjs`, `dst.mjs` в
`MindWaveCore/uitest/artifacts/f0180-2026-12-27/` (gitignored).

В коде сервера и интерфейса вызовов `aux-transform` не найдено, поэтому пользователей дефект, похоже, не задевает.

## Решения

- **ADC-D1 (владелец, треб. 2). Отдельный план, исполняется после закрытия spectrum-worker-speed.** Тот план сверяет
  новый воркер с прежним до бита, посторонняя правка SpectrumCore посередине сбила бы сверку.
- **ADC-D2 (Claude). Лечится причина: воркер линкуется с одним рантаймом C, `msvcrt` заменяется на `ucrtbase`.**
  `ucrtbase.dll` и `api-ms-win-crt-heap` — одна куча. Просто убрать `msvcrt` нельзя: линковщик не находит `calloc` и
  `sincos`; проба с `mingwex` не собралась тоже. Причина в порядке: `ucrt` из `SpectrumCoreFftw3fStatic.inc` встаёт
  раньше `avtx_bridge`. Почему стоят обе строки, пишется комментарием в `.inc`.
- **ADC-D3 (Claude). Код avtx не трогаем.** Замена `calloc` на `malloc` с обнулением спрятала бы симптом, а второй
  рантайм остался бы и сработал на следующей функции. В самом коде DST выхода за границы не найдено.
- **ADC-D4 (Claude). Замков три: значения, живой воркер, состав импорта.** Кернел-тест гонял DST на 4 числах, а
  быстрый путь начинается с 8. Импорт exe проверяется отдельно: смешанный рантайм может и не упасть сразу. Смотрим
  только импорт exe: DLL декодеров сами берут `msvcrt.dll`, это их дело.
- **ADC-D5 (Claude). Прежние ответы не меняются.** Все операции, которые раньше отвечали, обязаны отвечать тем же
  текстом, включая `mdct-edit-preview` и `mdct-edit-preview-range`; плитки и запросы анализа — теми же байтами.
- **ADC-D6 (Claude). Вне плана: F-0181, F-0182, F-0183.** Чтение за концом входа, переполнение длины при большом
  `outputStrideBytes` и глубоко вложенный JSON — дефекты Pascal, а не линковки; вердикта владельца по ним ещё нет.
  QA-I132 после этого плана стережётся только для семи операций с плотным входом, и строка «Стережёт» обязана это
  сказать.
- **ADC-D7 (Claude). Блок `aux-transform` в сьюте contract — в своём процессе воркера, замок импорта от него не
  зависит.** Запись в stdin упавшего воркера бросает исключение и обрывает сьюту без сводки, а ранний отказ импорта
  отключил бы остальные блоки. Красный прогон обязан показать оба отказа.

## Шаги

«Пять суит» — обязательный verify шага, трогающего SpectrumCore: `run-parity-tests.ps1 -Suite unit|golden|contract`,
`run-ensure-range-locks.ps1`, `run-kernel-locks.ps1`.

### Фаза 1. Исправление

- **ADC1.1** — Один рантайм C в воркере и три замка (ADC-D2…ADC-D5, ADC-D7). Артефакты:
  `SpectrumCore/src/bindings/SpectrumCoreAvtxBridgeStatic.inc`,
  `SpectrumCore/tests/kernel/SpectrumCoreKernelTests.pas`, `SpectrumCore/scripts/run-parity-tests.ps1`,
  `SpectrumCore/spec/fftw-worker-probe-contract.md`, `MindWaveCore/uitest/src/scenario-contract-busy-bundle.ts`,
  `MindWaveCore/server/vendor/spectrumcore/win64/manifest.json`,
  `Gnauralcity/server/vendor/spectrumcore/win64/manifest.json`. Verify: первым действием воркер с DLL скопирован в
  `uitest/artifacts/f0180-2026-12-27/build-before/` (`run-kernel-locks.ps1` стирает `build\win64`), sha256 записан;
  замки на прежней линковке: `contract` одним прогоном показывает и падение DST, и `msvcrt.dll` в импорте и доходит до
  сводки, кернел-тест в режиме native-link красный; затем правка, и все три зелёные. Кернел-тест: dst-forward и
  dst-inverse на 7, 8, 9, 15, 16, 17 и 64 числах против прямой формулы. Сьюта `contract`: все семь операций
  `aux-transform` на тех же длинах (mdct-forward — на чётных), после каждой `ping` отвечает. Импорт: в байтах exe нет
  `msvcrt.dll`, контроль — `api-ms-win-crt-heap` там есть. `dst.mjs` против копии: «100 / 100», ошибка DST не больше
  1e-6; `mdct-edit-preview` и `mdct-edit-preview-range` — ответы равны прежним; `compare-builds.mjs compare` с прежней
  сборкой — расхождений нет; sha256 воркера в `build/win64` и в бандлах обоих хостов равны; число блоков в
  `scenario-contract-busy-bundle.ts` обновлено, T-185 зелёный; пять суит без правки эталонов.
- **ADC1.2** — QA-каталог, база linux-macos, полная цепочка. Артефакты: `MindWaveCore/docs/qa/tests.json`,
  `MindWaveCore/docs/qa/qa-knowledge.md`, `MindWaveCore/uitest/src/verify-steps.ts`,
  `MindWaveCore/docs/linux-macos/linux-macos-plan.md`, `MindWaveCore/docs/linux-macos/linux-macos-progress.json`,
  `MindWaveCore/docs/linux-macos/spectrumcore-bindings.md`. Verify: тест сьюты contract со свободным id заведён,
  стережёт QA-I132, входит в профиль `fast` и стоит в `locks:` шага `spectrum-parity-contract`; у T-96 в `guards`
  добавлен QA-I132; строка «Стережёт» у QA-I132 называет оба и оговаривает непокрытое (ADC-D6); база LMX0.4 по
  SpectrumCore снята заново после пяти суит, `sha256sum -c` зелёный, нужда в новой доставке на ВМ записана; в описи привязок,
  плане linux-macos и в записи для LMX5.2 `msvcrt` заменён на `ucrtbase`; полная цепочка: GnauralCore с
  `GNAURAL_AUDIO_TESTS=1`, MindWaveCore/server (test и typecheck), HostKitCore, typecheck и build обоих хостов;
  `validate-qa.js` и `validate-ledger.js` зелёные.

### Фаза 2. Приёмка

- **ADC2.1** — PAUSE: приёмка владельцем. Артефакты: `MindWaveCore/docs/qa/findings.json`. Verify: PAUSE: приёмка
  владельцем. Видимых изменений нет; показывается падение «до» и ответ «после». После слова владельца F-0180
  закрывается (`/qa close F-0180`).

## Риски

- **Меняется рантайм `calloc` и `sincos`.** `sincos` считает множители MDCT и DCT; у пробы ответы совпали, полную сверку
  делает ADC1.1.
- **База linux-macos.** Бинарь воркера снова меняется после SWS3.1. LMX1.3 начинать после закрытия и этого плана.
- **Старый кэш юнитов.** `LINKLIB` живёт в `.ppu`; к началу работы `-B` из SWS1.2 уже стоит в конфигах, иначе кэш чистить руками.
- **Кодовая страница консоли ломает `.bat`** — суиты гонять через `cmd /c "chcp 866 && …"`.

## Верификация

- Каждый шаг — свой verify в леджере. Замки сначала красные на прежней сборке, потом зелёные.
- Ветка SpectrumCore — `master`; коммиты по репозиториям, только свои файлы.
