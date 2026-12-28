// CBW2.1 (план contract-bundle-warn) — ЗАМОК находки F-0114, инвариант QA-I101:
// ВЕРДИКТ СЬЮТЫ contract ЗАВИСИТ ОТ ПРОВЕРЯЕМОЙ СБОРКИ, А НЕ ОТ РАСКЛАДКИ КОПИЙ В ХОСТЫ.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПРОСТЫМИ СЛОВАМИ, ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ
//
// Сьюта contract харнесса SpectrumCore (T-94, ночной шаг spectrum-parity-contract) собирает воркер
// спектра и гоняет четырнадцать чек-блоков по SpectrumCore/build/win64. После сборки воркер раскладывается
// копиями в хосты (bundle-worker.ps1). Если сервер хоста держит exe своей копии — в приложении открыта
// спектрограмма, — копирование падает. До починки это валило ВСЮ сьюту: «worker build failed
// (exit 1)», ни одного блока, хотя сборка цела. После (CBW-D2): сьюта зелёная, блоки идут, а неудачная
// раскладка — строка «WARN bundle sync failed: …» в хвосте вывода, который попадает в ночную сводку.
//
// Замок ставит ровно этот случай, не трогая настоящих копий хостов: назначение раскладки подменено
// переменной SPECTRUMCORE_BUNDLE_DESTDIR (CBW-D3) на временную папку, и воркер запущен ИЗ неё, как
// сеанс спектрограммы держит копию хоста.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПОЧЕМУ ДВА КОНТРОЛЯ
//
// (1) Перед прогоном exe во временной папке обязан быть ЗАНЯТ — открытие на запись падает. Без этого
//     зелёный прогон с WARN мог бы случиться и без занятости (или не случиться WARN по другой причине),
//     и замок прошёл бы сам по себе.
// (2) Второй прогон, после остановки воркера, обязан пройти БЕЗ WARN и разложить копию: строку
//     порождает именно занятость, а не что-то ещё в окружении.
//
// Переменная ставится ТОЛЬКО дочернему процессу (риск плана: оставленная в окружении, она тихо
// перенаправила бы ручную сборку). Копии хостов из hosts.json хэшируются до и после — не изменились.
//
// Сьюта зовётся так же, как её зовёт ночь (verify-steps.ts, spectrumSteps): pwsh -NoProfile -File
// run-parity-tests.ps1 -Suite contract из SpectrumCore/scripts; сборку делает она сама.
//
// Запуск: node src/scenario-contract-busy-bundle.ts
// (сервер и UI не нужны; нужна сборочная среда SpectrumCore — FPC из VendorsCore, как у T-94)
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { createHash } from "node:crypto"
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const workspaceDir = resolve(uitestDir, "..", "..")
const spectrumScriptsDir = join(workspaceDir, "SpectrumCore", "scripts")
const buildDir = join(workspaceDir, "SpectrumCore", "build", "win64")
const WORKER_EXE = "SpectrumCoreFftwWorkerProbe.exe"
/** Состав раскладки — тот же список, что у bundle-worker.ps1. */
const BUNDLE_FILES = [WORKER_EXE, "LibSndFile-64.dll", "LibMpg123-64.dll", "LibOpusFile-64.dll", "libopus.dll", "libogg.dll"]
const SUITE_TIMEOUT_MS = 300_000

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

/** Папки копий воркера во всех хостах реестра — то, что раскладка без переопределения трогала бы. */
const hostCopyDirs = (): string[] => {
  const registry = JSON.parse(readFileSync(join(workspaceDir, "hosts.json"), "utf8")) as { hosts: { serverDir: string }[] }
  return registry.hosts
    .map((aHost) => join(workspaceDir, aHost.serverDir, "vendor", "spectrumcore", "win64"))
    .filter((aDir) => existsSync(aDir))
}

/** Содержимое и время записи каждого файла копий хостов: перезапись теми же байтами тоже видна. */
const snapshotHostCopies = (aDirs: string[]): Map<string, string> => {
  const snap = new Map<string, string>()
  for (const dir of aDirs) {
    for (const name of readdirSync(dir)) {
      const file = join(dir, name)
      const st = statSync(file)
      if (!st.isFile()) continue
      snap.set(file, `${createHash("sha256").update(readFileSync(file)).digest("hex")} ${st.mtimeMs}`)
    }
  }
  return snap
}
const changedFiles = (aBefore: Map<string, string>, aAfter: Map<string, string>): string[] => {
  const names = new Set([...aBefore.keys(), ...aAfter.keys()])
  return [...names].filter((aName) => aBefore.get(aName) !== aAfter.get(aName))
}

/** Занят ли файл: открытие на запись у запущенного exe падает (EBUSY/EPERM). */
const isHeld = (aFile: string): boolean => {
  try {
    closeSync(openSync(aFile, "r+"))
    return false
  } catch {
    return true
  }
}

const childEnv = (aDestDir: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, SPECTRUMCORE_BUNDLE_DESTDIR: aDestDir }
  delete env.SPECTRUMCORE_SKIP_BUNDLE
  return env
}

type SuiteRun = { code: number | null; out: string; tail: string }
const runContractSuite = (aDestDir: string): SuiteRun => {
  const started = Date.now()
  const r = spawnSync("pwsh", ["-NoProfile", "-File", "run-parity-tests.ps1", "-Suite", "contract"], {
    cwd: spectrumScriptsDir,
    env: childEnv(aDestDir),
    encoding: "utf8",
    timeout: SUITE_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
  })
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`
  // Хвост — как его берёт night-run.ts: последние три строки вывода шага.
  const tail = out.trimEnd().split(/\r?\n/).slice(-3).join(" | ")
  info(`сьюта: exit ${r.status}, ${Math.round((Date.now() - started) / 1000)} с${r.error ? `, ошибка запуска: ${r.error.message}` : ""}`)
  info(`хвост (3 строки, как в сводке ночи): ${tail}`)
  // F-0124 (R-2026-11-22-01): ночью сьюта упала на «crosscheck: one-shot build failed», а в логе теста был только
  // хвост — вывод сборщика one-shot пропал, и причину установить было нельзя. Красная сьюта печатает весь вывод.
  if (r.status !== 0) {
    info(`ВЕСЬ вывод красной сьюты (${out.length} симв.):`)
    for (const line of out.split(/\r?\n/)) console.log(`    > ${line}`)
  }
  return { code: r.status, out, tail }
}

const hostDirs = hostCopyDirs()
info(`копии хостов под наблюдением: ${hostDirs.join("; ")}`)
check("в реестре есть хотя бы одна копия хоста — сверка «не тронуто» не пустая", hostDirs.length > 0)
const hostsBefore = snapshotHostCopies(hostDirs)

if (!existsSync(join(buildDir, WORKER_EXE))) {
  // Нет сборки — собрать, НЕ раскладывая (иначе батник тронул бы копии хостов).
  info("сборки воркера нет — собираю батником с SPECTRUMCORE_SKIP_BUNDLE=1")
  const b = spawnSync("cmd.exe", ["/d", "/s", "/c", `"chcp 866 >nul && "${join(spectrumScriptsDir, "build_fftw_worker_probe_x64.bat")}""`], {
    cwd: spectrumScriptsDir,
    env: { ...process.env, SPECTRUMCORE_SKIP_BUNDLE: "1" },
    encoding: "utf8",
    windowsVerbatimArguments: true,
    timeout: SUITE_TIMEOUT_MS,
  })
  check("сборка воркера перед замком", b.status === 0, `exit ${b.status}`)
}

const destDir = join(tmpdir(), "mindwave-uitest", `contract-busy-bundle-${Date.now()}-${process.pid}`)
const destPrefix = join(tmpdir(), "mindwave-uitest", "contract-busy-bundle-")
let worker: ChildProcess | null = null
let workerPid: number | undefined

const stopWorker = async (): Promise<void> => {
  if (worker === null) return
  const w = worker
  worker = null
  if (w.exitCode === null && w.signalCode === null) {
    w.stdin?.end() // воркер выходит по концу ввода
    const exited = await Promise.race([
      new Promise<boolean>((aResolve) => w.once("exit", () => aResolve(true))),
      sleep(3000).then(() => false),
    ])
    if (!exited && workerPid !== undefined) {
      try {
        process.kill(workerPid) // только записанный PID — не по имени процесса
      } catch {
        // уже вышел
      }
      await sleep(500)
    }
  }
  info(`воркер PID ${workerPid} остановлен`)
}

try {
  mkdirSync(destDir, { recursive: true })
  for (const name of BUNDLE_FILES) copyFileSync(join(buildDir, name), join(destDir, name))
  const destExe = join(destDir, WORKER_EXE)

  worker = spawn(destExe, [], { cwd: destDir, stdio: ["pipe", "ignore", "ignore"] })
  workerPid = worker.pid
  info(`воркер запущен из временной папки, PID ${workerPid}: ${destDir}`)
  let held = false
  for (let i = 0; i < 50 && !held; i += 1) {
    held = isHeld(destExe)
    if (!held) await sleep(100)
  }
  check("КОНТРОЛЬ: exe во временной папке занят запущенным воркером (открытие на запись падает)", held)

  say("— прогон 1: копия в назначении занята")
  const busy = runContractSuite(destDir)
  check("сьюта зелёная (exit 0)", busy.code === 0, `exit ${busy.code}`)
  check("все четырнадцать чек-блоков исполнены по build\\win64", /blocks executed: 14\/14 declared/.test(busy.out))
  check("нет «worker build failed» — неудачная раскладка не валит сборку", !busy.out.includes("worker build failed"))
  const warnLine = busy.out.split(/\r?\n/).find((aLine) => aLine.startsWith("WARN bundle sync failed:")) ?? ""
  check("есть строка «WARN bundle sync failed: …», называющая папку назначения", warnLine.includes(destDir), warnLine === "" ? "строки нет" : warnLine)
  check("WARN сохраняет совет bundle-worker.ps1 дословно («stop it and re-run»)", warnLine.includes("stop it and re-run"))
  check("WARN попадает в хвост из трёх строк, который ночь кладёт в сводку", busy.tail.includes("WARN bundle sync failed:"), busy.tail)

  await stopWorker()
  check("КОНТРОЛЬ: после остановки воркера exe свободен", !isHeld(destExe))

  say("— прогон 2: копия свободна")
  const free = runContractSuite(destDir)
  check("сьюта зелёная (exit 0)", free.code === 0, `exit ${free.code}`)
  check("все четырнадцать чек-блоков исполнены", /blocks executed: 14\/14 declared/.test(free.out))
  check("строки WARN нет — её порождает именно занятость", !/^WARN /m.test(free.out))
  check("раскладка в свободную папку прошла (manifest.json записан)", free.out.includes("Bundling into SPECTRUMCORE_BUNDLE_DESTDIR") && existsSync(join(destDir, "manifest.json")))
} finally {
  await stopWorker()
  // Удаление — только по литеральному полному пути под своим префиксом (память: rm -rf с пустой переменной).
  if (destDir.startsWith(destPrefix) && destDir.length > destPrefix.length && !destDir.endsWith(sep)) {
    rmSync(destDir, { recursive: true, force: true })
  }
}

const changed = changedFiles(hostsBefore, snapshotHostCopies(hostDirs))
check(`копии хостов не изменились (${hostsBefore.size} файлов, SHA-256 + время записи)`, changed.length === 0, changed.join("; "))
check("временная папка убрана", !existsSync(destDir))

console.log(failures === 0 ? "scenario-contract-busy-bundle: OK" : `scenario-contract-busy-bundle: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
