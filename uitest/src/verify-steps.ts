// ШАГИ ПРОЦЕДУРЫ VERIFY — ОДИН ИСТОЧНИК ИСТИНЫ ДЛЯ РАННЕРА И ДЛЯ ВАЛИДАТОРА.
//
// Эти шаги исполняет `night-run.ts`, а `validate-qa.js` читает их, чтобы проверить, что каждый
// тестовый файл воркспейса кем-то запускается (QA-I67, F-0065). Отсюда и отдельный модуль: пока
// список жил внутри раннера, валидатору оставалось либо разбирать его исходник регекспом, либо
// держать свою копию — а копия уезжает от того, что описывает. Это тот же приём, которым сюда уже
// смотрит проверка `locks:` (F-0059), доведённый до конца: не текст файла, а его значения.
//
// Модуль ЧИСТЫЙ: только данные и вычисление путей. Его импортируют оба — раннер под node
// (--experimental-strip-types), валидатор под bun, — поэтому здесь не должно появляться ни
// побочных эффектов при импорте, ни синтаксиса, который node лишь «раздевает», но не переписывает
// (enum, parameter properties, namespace).
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
export const mindWaveDir = resolve(uitestDir, "..")
export const workspaceDir = resolve(mindWaveDir, "..")
export const spectrumScriptsDir = join(workspaceDir, "SpectrumCore", "scripts")

export interface Step {
  readonly id: string
  readonly title: string
  readonly cwd: string
  readonly cmd: string
  readonly args: readonly string[]
  /** Провал этого шага прекращает прогон: дальше проверять нечего. */
  readonly fatal: boolean
  /** Замки каталога, которые исполняет ИМЕННО этот шаг (для юнитов, не входящих в чужой verify). */
  readonly locks?: readonly string[]
  /** Переменные окружения шага поверх окружения прогона (NP7.8: флаг звуковых замков NP-D34). */
  readonly env?: Readonly<Record<string, string>>
  /** LMX7.4: системы (`process.platform`), где шаг исполним; нет поля — любая. На другой прогон называет его пропущенным. */
  readonly platforms?: readonly string[]
}

// Три команды процедуры verify (AGENTS.md, утверждено владельцем 2026-08-11). Порядок тот же.
export const verifySteps: readonly Step[] = [
  // Валидатор QA-контура — замок T-103 (F-0059): он сверяет, что каждый юнит каталога кем-то
  // исполняется, и обязан сам исполняться прогоном, а не только ритуалом docs(qa)-коммита.
  { id: "qa-validate", title: "validate-qa.js — каталог QA", cwd: workspaceDir, cmd: "bun", args: ["run", "validate-qa.js", "MindWaveCore/docs/qa"], fatal: false, locks: ["T-103"] },
  // QF5 (F-0066, QF-D2/QF-D10): ручной verify шага — `bun run typecheck`, это ОБА прохода (продакшен и
  // тесты). Ночью они разведены, и не ради скорости: продакшен без типов — дальше проверять нечего
  // (fatal), а устаревший двойник в тесте (новое обязательное поле общего типа — 14 из 36 ошибок
  // NP7.2 такие) не должен останавливать сборку, наборы и сценарии. Решение владельца QF-D10.
  // Что тестовый проход существует и видит каждый тест UI-деревьев (с GCY1.3 их четыре — и HostKitCore/ui)
  // — сверяет validate-qa.js.
  { id: "ui-typecheck", title: "MindWaveCore/ui — vue-tsc (продакшен)", cwd: join(mindWaveDir, "ui"), cmd: "bun", args: ["run", "typecheck:app"], fatal: true },
  { id: "ui-typecheck-tests", title: "MindWaveCore/ui — vue-tsc (тесты, tsconfig.test.json)", cwd: join(mindWaveDir, "ui"), cmd: "bun", args: ["run", "typecheck:tests"], fatal: false },
  { id: "ui-build", title: "MindWaveCore/ui — quasar build", cwd: join(mindWaveDir, "ui"), cmd: "bun", args: ["run", "build"], fatal: true },
  // GCY2.1 (gnauralcity, GCY-D32, GCY-D19): второй хост реестра (hosts.json) — Gnauralcity. Правка
  // GnauralCore или HostKitCore проверяется сборкой ВСЕХ хостов: те же три шага по образцу MindWave
  // (продакшен — fatal, тесты — нет, QF-D10; сборка — fatal). Что у каждого хоста из реестра есть шаг
  // сборки и типизации и что его тестовая программа видит тесты GnauralCore/ui и HostKitCore/ui —
  // сверяет validate-qa.js. Своих тестов у Gnauralcity нет.
  { id: "gnauralcity-ui-typecheck", title: "Gnauralcity/ui — vue-tsc (продакшен)", cwd: join(workspaceDir, "Gnauralcity", "ui"), cmd: "bun", args: ["run", "typecheck:app"], fatal: true },
  { id: "gnauralcity-ui-typecheck-tests", title: "Gnauralcity/ui — vue-tsc (тесты, tsconfig.test.json)", cwd: join(workspaceDir, "Gnauralcity", "ui"), cmd: "bun", args: ["run", "typecheck:tests"], fatal: false },
  { id: "gnauralcity-ui-build", title: "Gnauralcity/ui — quasar build", cwd: join(workspaceDir, "Gnauralcity", "ui"), cmd: "bun", args: ["run", "build"], fatal: true },
  // QS3.2 (2026-08-17, решение QS-D2): набор MindWaveCore/ui вошёл в verify 2026-08-14 (PL-D9,
  // AGENTS.md п.6), а сюда не попал — и три дня гонялся только вручную. Тогда взяли всю
  // src/components вместо panel: tooltip-place.test.ts иначе не запускал никто (QA-I21).
  // F-0065 (2026-09-16): путь убран совсем. Папка в команде — это папка, которую однажды забудут:
  // AGENTS.md месяц предписывал `src/components/panel`, и tooltip-place ездил только здесь. Голый
  // `bun test` подхватывает новый файл где угодно в ui и ничего не стоит: обе команды порядка 0.1 с
  // (замеряли дважды, на разных машинах; разница в пределах разброса), а тестов широкая гоняет на
  // 24 больше — 72 в 4 файлах против 48 в 3.
  // GCY1.3 (gnauralcity, GCY-D32; слово владельца 2026-10-08 «Набор едет с тестами»): все четыре
  // тестовых файла набора — panel и tooltip — переехали в HostKitCore вместе со своим кодом, и шаг
  // ui-tests уступил место этому. Путь в команде не пишем по той же причине (F-0065). Тест, который
  // появится в MindWaveCore/ui, этот шаг не достанет — его покрасит validate-qa.js как «run by nothing».
  // Скриптом, а не голым `bun test` (слово владельца 2026-12-23): `test` корневого package.json HostKitCore
  // выставляет NO_PROXY ДО старта процесса (F-0012) — admin-restart.test.ts ходит fetch-ем на loopback.
  // LMX3.3 (linux-macos): скрипты тулчейна FPC. Каталог — сами скрипты, а не корень VendorsCore: рядом лежат исходники FPC.
  { id: "vendors-tests", title: "VendorsCore/fpc/scripts — bun test", cwd: join(workspaceDir, "VendorsCore", "fpc", "scripts"), cmd: "bun", args: ["test"], fatal: false },
  { id: "hostkit-tests", title: "HostKitCore — bun run test", cwd: join(workspaceDir, "HostKitCore"), cmd: "bun", args: ["run", "test"], fatal: false },
  // QF14 (F-0089, QF-D11): серверный код и серверные тесты MindWaveCore, GnauralCore и BodyMonitorCore —
  // одна программа tsc (типы bun — рантайм сервера), tsc 5.7.3 по пути из ui/node_modules, без bunx.
  // До QF14 их не проверял на типы никто. Нефатальный по образцу QF-D10: в одной программе с
  // продакшеном сидят тесты, и устаревший двойник не должен останавливать наборы и сценарии.
  // Что шаг есть и что его программа держит каждый .ts под server/ каждого репо — сверяет validate-qa.js.
  { id: "server-typecheck", title: "MindWaveCore/server — tsc (сервер и серверные тесты трёх репо)", cwd: join(mindWaveDir, "server"), cmd: "bun", args: ["run", "typecheck"], fatal: false },
  { id: "server-tests", title: "MindWaveCore/server — bun run test", cwd: join(mindWaveDir, "server"), cmd: "bun", args: ["run", "test"], fatal: false },
  // NP7.8 (NP-D34): звуковой замок gnaural-start-cancel без флага пропускается; ночной прогон — одно
  // из мест, где звук и есть предмет проверки. validate-qa.js требует этот флаг у шага, который
  // достаёт файл, импортирующий server/gnaural-audio-locks.ts.
  // GCY3.2 (gnauralcity, GCY-D28): скриптом, как server-tests, — `test` корневого package.json
  // GnauralCore выставляет NO_PROXY ДО старта процесса (F-0012: туда переедут тесты fs-browser) и
  // гоняет `test ui server` — оба дерева одной командой; охват validate-qa.js читает из самого скрипта.
  { id: "gnaural-tests", title: "GnauralCore — bun run test (ui и server)", cwd: join(workspaceDir, "GnauralCore"), cmd: "bun", args: ["run", "test"], fatal: false, env: { GNAURAL_AUDIO_TESTS: "1" } },
]

// Замки SpectrumCore живут в pwsh-суитах, и их не запускал НИКТО: corpus-runner отбрасывает
// kind=unit (юниты, мол, едут в verify своего репозитория), а SpectrumCore в процедуре verify
// отсутствовал вовсе — пять замков числились в профиле full и полный прогон отчитывался за
// проверку, которой не было (F-0059, 2026-09-06; семейство QS-D1/F-0012). Шаг исполняется, только
// если профиль эти id называет. Тёплый прогон всех пяти замерен — 31 с (2+23+3+2+1).
// `locks` — машинная связь с каталогом: validate-qa.js читает её отсюда и требует, чтобы каждый
// юнит из профиля был кем-то исполнён.
// ПОРЯДОК — запасная защита F-0060: kernel-локи идут ПЕРВЫМИ. Их дефолтное плечо (без дефайна) травило
// общий кэш PPU, и четыре FFTW-суиты падали рантайм-ошибкой 217. С 2026-12-28 (SWS-D3, SWS-D10) причину
// снимает флаг -B в обоих fpc-x64.cfg: юниты собираются заново, и новый бат с дефайном без своего -FU уже
// не покраснеет. Сам флаг держит T-246 (сьюта unit); уберут его — порядок снова станет замком.
// LMX7.4: суиты — pwsh и .bat, только Windows; на Linux и macOS вместо них один шаг spectrum-tests. Свои замки он не
// объявляет: из восьми он держит не все (T-94 и T-250 проверяют сам pwsh-харнесс).
export const spectrumSteps: readonly Step[] = [
  { id: "spectrum-kernel", title: "SpectrumCore — run-kernel-locks", cwd: spectrumScriptsDir, cmd: "pwsh", platforms: ["win32"], args: ["-NoProfile", "-File", "run-kernel-locks.ps1"], fatal: false, locks: ["T-96"] },
  { id: "spectrum-parity-unit", title: "SpectrumCore — run-parity-tests -Suite unit", cwd: spectrumScriptsDir, cmd: "pwsh", platforms: ["win32"], args: ["-NoProfile", "-File", "run-parity-tests.ps1", "-Suite", "unit"], fatal: false, locks: ["T-90", "T-236", "T-246"] },
  { id: "spectrum-parity-golden", title: "SpectrumCore — run-parity-tests -Suite golden", cwd: spectrumScriptsDir, cmd: "pwsh", platforms: ["win32"], args: ["-NoProfile", "-File", "run-parity-tests.ps1", "-Suite", "golden"], fatal: false, locks: ["T-91"] },
  { id: "spectrum-parity-contract", title: "SpectrumCore — run-parity-tests -Suite contract", cwd: spectrumScriptsDir, cmd: "pwsh", platforms: ["win32"], args: ["-NoProfile", "-File", "run-parity-tests.ps1", "-Suite", "contract"], fatal: false, locks: ["T-94", "T-250"] },
  { id: "spectrum-ensure-range", title: "SpectrumCore — run-ensure-range-locks", cwd: spectrumScriptsDir, cmd: "pwsh", platforms: ["win32"], args: ["-NoProfile", "-File", "run-ensure-range-locks.ps1"], fatal: false, locks: ["T-95"] },
  { id: "spectrum-tests", title: "SpectrumCore — run-tests.ts (сборка, семь программ, эталоны)", cwd: spectrumScriptsDir, cmd: "bun", platforms: ["linux", "darwin"], args: ["run-tests.ts"], fatal: false },
]
