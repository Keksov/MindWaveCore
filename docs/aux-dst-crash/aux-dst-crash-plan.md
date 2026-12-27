# aux-dst-crash — воркер спектра падает на DST (F-0180)

> **Статус: active, работа не начата.** План написан 2026-12-27. Авторитетный леджер —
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
| `ucrt`, `ucrtbase` | да, `msvcrt.dll` в импорте нет | 0 |

Последний вариант: 100 из 100 ответов, которые давала и прежняя сборка, совпали; 6736 значений DST сошлись с прямой формулой,
наибольшая относительная ошибка 5,3e-7; кернел-тест зелёный. Пробы — `aux.mjs`, `dst.mjs` в
`MindWaveCore/uitest/artifacts/f0180-2026-12-27/` (gitignored).

В коде сервера и интерфейса вызовов `aux-transform` не найдено, поэтому пользователей дефект, похоже, не задевает.

## Решения

- **ADC-D1 (владелец, треб. 2). Отдельный план, исполняется после закрытия spectrum-worker-speed.** Тот план сверяет
  новый воркер с прежним до бита, посторонняя правка SpectrumCore посередине сбила бы сверку.
- **ADC-D2 (Claude). Лечится причина: воркер линкуется с одним рантаймом C, `msvcrt` заменяется на `ucrtbase`.**
  `ucrtbase.dll` и `api-ms-win-crt-heap` — одна куча. Просто убрать `msvcrt` нельзя: линковщик не находит `calloc` и
  `sincos`; варианты с `mingwex` и другим порядком `ucrt` не собираются.
- **ADC-D3 (Claude). Код avtx не трогаем.** Замена `calloc` на `malloc` с обнулением спрятала бы симптом, а второй
  рантайм остался бы и сработал на следующей функции. В самом коде DST выхода за границы не найдено.
- **ADC-D4 (Claude). Замков три: значения, живой воркер, состав импорта.** Кернел-тест гонял DST на 4 числах, а
  быстрый путь начинается с 8. Импорт проверяется отдельно: смешанный рантайм может и не упасть сразу.
- **ADC-D5 (Claude). Прежние ответы не меняются.** Все операции, которые раньше отвечали, обязаны отвечать тем же
  текстом, а плитки и запросы анализа — теми же байтами.
- **ADC-D6 (Claude). Вне плана: F-0181.** `logicalLength` больше входа — другой дефект (Pascal, не линковка), вердикта
  владельца по нему ещё нет.

## Шаги

«Пять суит» — обязательный verify шага, трогающего SpectrumCore: `run-parity-tests.ps1 -Suite unit|golden|contract`,
`run-ensure-range-locks.ps1`, `run-kernel-locks.ps1`.

### Фаза 1. Исправление

- **ADC1.1** — Один рантайм C в воркере и три замка (ADC-D2…ADC-D5). Артефакты:
  `SpectrumCore/src/bindings/SpectrumCoreAvtxBridgeStatic.inc`,
  `SpectrumCore/tests/kernel/SpectrumCoreKernelTests.pas`, `SpectrumCore/scripts/run-parity-tests.ps1`,
  `SpectrumCore/spec/fftw-worker-probe-contract.md`, `MindWaveCore/server/vendor/spectrumcore/win64/manifest.json`,
  `Gnauralcity/server/vendor/spectrumcore/win64/manifest.json`. Verify: сначала замки на прежней сборке: воркер и
  импорт красные, кернел-тест в режиме native-link красный (или записано, почему он не может им быть); затем правка, и
  все три зелёные. Кернел-тест: dst-forward и dst-inverse на 7, 8, 9, 15, 16, 17 и 64 числах против прямой формулы.
  Сьюта `contract`: все семь операций `aux-transform` на тех же длинах (mdct-forward — на чётных), после каждой `ping`
  отвечает. Импорт: в воркере нет `msvcrt.dll`. `dst.mjs`: ответы прежних операций равны прежней сборке, DST сходится
  с формулой; `compare-builds.mjs compare` с прежней сборкой — расхождений нет; sha256 воркера в `build/win64` и в
  бандлах обоих хостов равны; пять суит без правки эталонов.
- **ADC1.2** — QA-каталог, база linux-macos, полная цепочка. Артефакты: `MindWaveCore/docs/qa/tests.json`,
  `MindWaveCore/docs/qa/qa-knowledge.md`, `MindWaveCore/docs/linux-macos/linux-macos-progress.json`,
  `MindWaveCore/docs/linux-macos/spectrumcore-bindings.md`. Verify: тест со свободным id заведён, стережёт QA-I132,
  входит в профиль `fast`, строка «Стережёт» у QA-I132 его называет; база LMX0.4 по SpectrumCore снята заново после
  пяти суит, в описи привязок и в записи для LMX5.2 `msvcrt` заменён на `ucrtbase`; полная цепочка: GnauralCore с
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
