# SpectrumCore — опись привязок к платформе (LMX0.4, бывший SPR0.2)

Снято 2026-12-26 по SpectrumCore `e28da58` (`git grep` по `src/`, `tests/`, `cli/`, `scripts/`, без
`build/` и `research/`); первая редакция — 2026-11-22 по `dccb849`. Это вход фазы 5 плана
[linux-macos](linux-macos-plan.md); строки сверяются заново в начале каждого шага фазы.

**Что нового с ноября:** отображение WAV в память (`SpectrumCoreWavMap.pas`), открытие FLAC/OGG через
`sf_wchar_open`, двенадцатая программа `SpectrumCoreWavMapTests`; удалён `SpectrumCoreStft.pas`. Все
новые вызовы Windows стоят под `{$IFDEF MSWINDOWS}` и имеют ветку для другой ОС, но под unix этот код
ещё никто не собирал.

## Линковка (только под `SPECTRUMCORE_ENABLE_NATIVE_LINK`)

| Файл:строка | Что | Судьба на unix |
|---|---|---|
| `src/bindings/SpectrumCoreFftw3fStatic.inc:1` | `{$LINKLIB fftw3f}` | остаётся; FFTW собирается под цель (LMX5.4) |
| `src/bindings/SpectrumCoreFftw3fStatic.inc:2` | `{$LINKLIB ucrt}` | только под `WINDOWS` (LMX5.2) |
| `src/bindings/SpectrumCoreAvtxBridgeStatic.inc:1` | `{$LINKLIB avtx_bridge}` | остаётся; мост собирается под цель (LMX5.5) |
| `src/bindings/SpectrumCoreAvtxBridgeStatic.inc:2` | `{$LINKLIB m}` | остаётся (libm есть везде) |
| `src/bindings/SpectrumCoreAvtxBridgeStatic.inc`, последние две строки | `{$LINKLIB ucrt}`, `{$LINKLIB ucrtbase}` (до 2026-12-28 — `msvcrt`, F-0180) | только под `WINDOWS` (LMX5.2) |
| `src/bindings/SpectrumCoreFftw3f.pas:21,39,68`; `SpectrumCoreAvtxBridge.pas:31,37,101`; `tests/kernel/SpectrumCoreKernelTests.pas:216` | ветки `{$ifdef SPECTRUMCORE_ENABLE_NATIVE_LINK}` | без изменений; дефайн ставят скрипты сборки |

## Динамические библиотеки декодеров (uos, `DynLibs.SafeLoadLibrary`)

| Файл:строка | Что | Судьба на unix |
|---|---|---|
| `src/core/SpectrumCoreAudioReader.pas:54–56` | `SNDFILE_DLL = 'LibSndFile-64.dll'`, `MPG123_DLL`, `OPUS_DLL` | имена по платформе + путь рядом с exe (LMX5.2, LMX5.6) |
| `src/core/SpectrumCoreAudioReader.pas:51,64–86` | под `MSWINDOWS`: `DynLibs` и привязка `sf_wchar_open`; нет функции в DLL — отказ | ветка не компилируется; ничего не требует |
| `src/core/SpectrumCoreAudioReader.pas:90–97` | `OpenSndfile`: Windows — `sf_wchar_open` (UTF-16), иначе `sf_open` | ветка для unix уже есть; проверить путь с кириллицей (LMX5.6) |
| `tests/SpectrumCoreUosSmoke.pas:30` | `'LibSndFile-64.dll'` по умолчанию | то же (LMX5.2) |
| `tests/SpectrumCoreAudioReaderTests.pas:14` | комментарий: DLL рядом с exe | текст (LMX5.2) |
| `src/bindings/uos/uos_libsndfile.pas:32–33,39` | `{$IFDEF unix}`/`darwin` — имена `libsndfile.so.1` / `.dylib`; Windows — `'sndfile.dll'` | привязка уже знает unix-имена; мы передаём свой путь |
| `src/bindings/uos/uos_mpg123.pas:21–22,28` | то же для mpg123 | то же |
| `src/bindings/uos/uos_mpg123.pas:682` | `{$IFNDEF WINDOWS}` меняет раскладку записи | проверить на unix (LMX5.6) |
| `src/bindings/uos/uos_opusfile.pas:26–27` | `{$IFDEF unix}`/`darwin` — имена | то же |
| `src/bindings/uos/uos_opusfile.pas:261,300,326,338` | `{$IFDEF windows}` — спутники `libopus`/`libogg` грузятся только под Windows | поставка спутников на unix (SPR-находка 18, LMX5.6) |

## Отображение WAV в память (новое)

| Файл:строка | Что | Судьба на unix |
|---|---|---|
| `src/core/SpectrumCoreWavMap.pas:33–38` | `WAV_MAP_AVAILABLE` — `True` только под `MSWINDOWS`; иначе `{$NOTE}` при сборке | значение `False`, решение WMM-D5 |
| `src/core/SpectrumCoreWavMap.pas:70–73,114–…` | `uses Windows`, `MapFile`/`UnmapFile` (`CreateFileW`, `MapViewOfFile`) | не компилируются |
| `src/core/SpectrumCoreWavMap.pas:81–83` | ключ файла — `LowerCase` только под Windows | регистр путей на unix уже различается |
| `src/core/SpectrumCoreWavMap.pas:212–214,244–246` | вызовы `MapFile`/`UnmapFile` | `WavMapAcquire` всегда возвращает `nil`, канал читается в свою копию |

Следствия для unix: анализ держит копию канала в частной памяти, как до F-0138, поэтому большие файлы
займут больше памяти, чем на Windows. `tests/SpectrumCoreWavMapTests.pas` печатает
`WAV_MAP_AVAILABLE` (`:1330`), но по нему не ветвится: ожидания этого набора на unix решаются вместе с
остальными суитами (LMX5.7).

## Строки и кодовая страница

| Файл:строка | Что | Судьба на unix |
|---|---|---|
| `src/apps/SpectrumCoreFftwWorkerProbe.pas:1999–2003` | воркер ставит UTF-8 для строк, файловой системы RTL и трёх потоков | остаётся |
| `src/core/SpectrumCoreAudioReader.pas:493` | `UTF8Encode(UnicodeString(APath))` для Opus — на всех ОС | гипотеза: на unix RTL без менеджера строк (`cwstring`) не переводит не-ASCII, путь с кириллицей испортится. `cwstring` нет ни в одной программе; проверить пробой в LMX5.2 |

## Потоки

| Файл | Что | Судьба на unix |
|---|---|---|
| `src/core/SpectrumCoreFftwAnalysis.pas:390` | `TStftFrameWorker` — `TThread` (число потоков — `:503`) | `cthreads` первым юнитом во ВСЕХ программах (LMX5.2) |
| программы: `src/apps/SpectrumCore.pas`, `SpectrumCoreFftwWorkerProbe.pas`, `SpectrumCoreTileDiskCacheProbe.pas`, `SpectrumCoreViewportCacheProbe.pas`; `tests/kernel/SpectrumCoreKernelTests.pas`, `tests/SpectrumCore{AudioReader,BinMapping,Cli,Fft,Stream,WavMap}Tests.pas`, `tests/SpectrumCoreUosSmoke.pas` | 12 программ, `cthreads` — ни в одной | там же |

## Скрипты (Windows-only, переносятся на TS в фазе 5)

- `build\win64` упоминается: `cli/build_x64.bat` ×5, `cli/fpc-x64.cfg` ×3, `scripts/fpc-x64.cfg` ×3;
  `scripts/build_audio_reader_tests_x64.bat` ×7, `build_bin_mapping_tests_x64.bat` ×4,
  `build_fft_tests_x64.bat` ×1, `build_fftw_worker_probe_x64.bat` ×8, `build_stream_tests_x64.bat` ×3,
  `build_tile_disk_cache_probe_x64.bat` ×2, `build_uos_smoke_x64.bat` ×3,
  `build_viewport_cache_probe_x64.bat` ×2, `build_wav_map_tests_x64.bat` ×5 (новый),
  `run_kernel_tests_x64.bat` ×5; `probe-bin-mapping.ps1`, `run-ensure-range-locks.ps1`,
  `run-kernel-locks.ps1` ×1, `run-parity-tests.ps1` ×2.
- `scripts/bundle-worker.ps1:89–93` — список файлов бандла прибит к `.dll`.
- `scripts/run-parity-tests.ps1:803–807` — golden пересобирает one-shot `SpectrumCore.exe` через
  `cli/build_x64.bat`; `:258` — набор `SpectrumCoreWavMapTests` идёт в суите unit.
- `scripts/run_kernel_tests_x64.bat:84` — ветка `clean` сносит `build\win64` целиком;
  contract-суита через `bundle-worker.ps1` переписывает отслеживаемые `manifest.json` в ОБОИХ хостах.
- FFTW: `scripts/build_fftw_static_win64.bat` (MSVC 2019 + MSYS2 CMake/Ninja); avtx:
  `scripts/build_avtx_bridge_win64.bat` (MSYS2 gcc). Обе остаются `.bat` на Windows (LMX-D8).
