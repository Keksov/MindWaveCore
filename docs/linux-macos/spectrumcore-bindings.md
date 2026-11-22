# SpectrumCore — опись привязок к платформе (LMX0.4, бывший SPR0.2)

Снято 2026-11-22 по SpectrumCore `dccb849` (`grep` по `src/`, `tests/`, `cli/`, `scripts/`, без
`build/` и `research/`). Это вход фазы 5 плана [linux-macos](linux-macos-plan.md); строки
сверяются заново в начале каждого шага фазы.

## Линковка (только под `SPECTRUMCORE_ENABLE_NATIVE_LINK`)

| Файл:строка | Что | Судьба на unix |
|---|---|---|
| `src/bindings/SpectrumCoreFftw3fStatic.inc:1` | `{$LINKLIB fftw3f}` | остаётся; FFTW собирается под цель (LMX5.4) |
| `src/bindings/SpectrumCoreFftw3fStatic.inc:2` | `{$LINKLIB ucrt}` | только под `WINDOWS` (LMX5.2) |
| `src/bindings/SpectrumCoreAvtxBridgeStatic.inc:1` | `{$LINKLIB avtx_bridge}` | остаётся; мост собирается под цель (LMX5.5) |
| `src/bindings/SpectrumCoreAvtxBridgeStatic.inc:2` | `{$LINKLIB m}` | остаётся (libm есть везде) |
| `src/bindings/SpectrumCoreAvtxBridgeStatic.inc:3–4` | `{$LINKLIB ucrt}`, `{$LINKLIB msvcrt}` | только под `WINDOWS` (LMX5.2) |
| `src/bindings/SpectrumCoreFftw3f.pas:21,39,68`; `SpectrumCoreAvtxBridge.pas:31,37,101` | ветки `{$ifdef SPECTRUMCORE_ENABLE_NATIVE_LINK}` | без изменений; дефайн ставят скрипты сборки |

## Динамические библиотеки декодеров (uos, `DynLibs.SafeLoadLibrary`)

| Файл:строка | Что | Судьба на unix |
|---|---|---|
| `src/core/SpectrumCoreAudioReader.pas:49–51` | `SNDFILE_DLL = 'LibSndFile-64.dll'`, `MPG123_DLL`, `OPUS_DLL` | имена по платформе + путь рядом с exe (LMX5.2, LMX5.6) |
| `tests/SpectrumCoreUosSmoke.pas:30` | `'LibSndFile-64.dll'` по умолчанию | то же (LMX5.2) |
| `tests/SpectrumCoreAudioReaderTests.pas:10` | комментарий: DLL рядом с exe | текст (LMX5.2) |
| `src/bindings/uos/uos_libsndfile.pas:32–33,39` | `{$IFDEF unix}`/`darwin` — имена `libsndfile.so.1` / `.dylib`; Windows — `'sndfile.dll'` | привязка уже знает unix-имена; мы передаём свой путь |
| `src/bindings/uos/uos_mpg123.pas:21–22,28` | то же для mpg123 | то же |
| `src/bindings/uos/uos_mpg123.pas:682` | `{$IFNDEF WINDOWS}` меняет раскладку записи | проверить на unix (LMX5.6) |
| `src/bindings/uos/uos_opusfile.pas:26–27` | `{$IFDEF unix}`/`darwin` — имена | то же |
| `src/bindings/uos/uos_opusfile.pas:261,300,326,338` | `{$IFDEF windows}` — спутники `libopus`/`libogg` грузятся только под Windows | поставка спутников на unix (SPR-находка 18, LMX5.6) |

## Потоки

| Файл | Что | Судьба на unix |
|---|---|---|
| `src/core/SpectrumCoreFftwAnalysis.pas` | `TStftFrameWorker` — `TThread` | `cthreads` первым юнитом во ВСЕХ программах (LMX5.2) |
| программы: `src/apps/SpectrumCore.pas`, `SpectrumCoreFftwWorkerProbe.pas`, `SpectrumCoreTileDiskCacheProbe.pas`, `SpectrumCoreViewportCacheProbe.pas`; `tests/kernel/SpectrumCoreKernelTests.pas`, `tests/SpectrumCore{AudioReader,BinMapping,Cli,Fft,Stream}Tests.pas`, `tests/SpectrumCoreUosSmoke.pas` | 11 программ, `cthreads` — ни в одной | там же |

## Скрипты (Windows-only, переносятся на TS в фазе 5)

- `build\win64` упоминается: `cli/build_x64.bat` ×5; `scripts/build_audio_reader_tests_x64.bat` ×7,
  `build_bin_mapping_tests_x64.bat` ×4, `build_fft_tests_x64.bat` ×1, `build_fftw_worker_probe_x64.bat`
  ×8, `build_stream_tests_x64.bat` ×3, `build_tile_disk_cache_probe_x64.bat` ×2,
  `build_uos_smoke_x64.bat` ×3, `build_viewport_cache_probe_x64.bat` ×2, `run_kernel_tests_x64.bat` ×5;
  `probe-bin-mapping.ps1`, `run-ensure-range-locks.ps1`, `run-kernel-locks.ps1` ×1, `run-parity-tests.ps1` ×2.
- `scripts/bundle-worker.ps1:89–93` — список файлов бандла прибит к `.dll`.
- `scripts/run_kernel_tests_x64.bat:84` — ветка `clean` сносит `build\win64` целиком;
  contract-суита через `bundle-worker.ps1` переписывает отслеживаемые `manifest.json` в ОБОИХ хостах.
- FFTW: `scripts/build_fftw_static_win64.bat` (MSVC 2019 + MSYS2 CMake/Ninja); avtx:
  `scripts/build_avtx_bridge_win64.bat` (MSYS2 gcc). Обе остаются `.bat` на Windows (LMX-D8).
