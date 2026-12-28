// UF1.2 (UF-D3/UF-D4): запуск ОТДЕЛЬНОГО экземпляра бэкенда в песочнице для фазз-прогонов.
// Дев-серверы владельца (9000/3300) не трогаются; var/ и пользовательские данные уходят во
// временный каталог; HK_WRITE_FENCE не даёт переписать реальные .gnaural (write-through JF-D2).
// GCY-D38: серверу — нейтральные имена HK_RUNTIME_DIR/HK_WRITE_FENCE (до GCY4.4 — MW_*, сняты в GCY6.1:
// сервер их не читает); порт и готовая песочница — функциями uitest-env.ts.
// GCY5.1 (GCY-D31): сервер песочницы — сервер ХОСТА ПРОЦЕССА (`HK_UITEST_HOST`, по умолчанию mindwave):
// каталог, bun.exe, собранный UI, след, корень данных и маршрут — из реестра хостов (hosts.ts). Окружение
// сервера у всех хостов одно (PORT, HK_RUNTIME_DIR, HK_WRITE_FENCE, LOCALAPPDATA, NO_PROXY); BodyMonitor.exe
// сервер MindWave поднимает сам и в песочнице (останов — деревом процессов), у Gnauralcity его нет.
import { spawn, type ChildProcess } from "node:child_process"
import { createWriteStream, existsSync } from "node:fs"
import { copyFile, mkdir, readdir } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// VWG3.1 (VWG-D4): импорт РАДИ ПОБОЧНОГО ДЕЙСТВИЯ — ворота на предупреждения консоли. Стоит здесь,
// потому что sandbox.ts импортирует КАЖДЫЙ прогон: без сервера песочницы прогона не бывает, и
// поэтому ворота достаются всем сценариям разом, а новый не может забыть их подключить. Подробности
// и правило падения — в самом console-gate.ts.
import "./console-gate.ts"
import { processHost, uiDiagTrailFor, type UitestHost } from "./hosts.ts"
import { installSandboxCleanup, SANDBOX_ROOT } from "./sandbox-cleanup.ts"
import type { UiDiagTrail } from "./ui-diag-trail.ts"
import { keepSandboxFromEnv, sandboxDirFromEnv, uitestPort } from "./uitest-env.ts"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
/** Хост процесса — тот, чей сервер поднимает песочница. Неизвестный `HK_UITEST_HOST` — отказ при импорте. */
export const sandboxHost: UitestHost = processHost()
/** Каталог сервера хоста процесса (у MindWave — `MindWaveCore/server`, как до GCY5.1). */
export const serverDir = sandboxHost.serverDir
/**
 * GCY3.3 (GCY-D34): журнальный след сервера. Читатели берут его отсюда; каждый старт песочницы доказывает,
 * что её сервер пишет именно сюда (ui-diag-trail.ts). GCY3.5 путь не сдвинул: каталог диагностики —
 * параметр хоста, MindWave передаёт свой server/var (server.ts, GCY-D26). GCY5.1 (GCY-D31): это след
 * хоста ПРОЦЕССА; путь строится в одном месте — `uitestHost().uiDiagPath` (hosts.ts), раннер берёт след
 * каждого теста по его хосту (`uiDiagTrailFor`).
 */
export const uiDiagTrail: UiDiagTrail = uiDiagTrailFor(sandboxHost.id)
const examplesDir = resolve(uitestDir, "..", "..", "GnauralCore", "examples")
const localFixturesDir = join(uitestDir, "fixtures")

export interface SandboxServer {
  readonly baseUrl: string
  readonly port: number
  readonly sandboxDir: string
  /** Единственный разрешённый для записи корень (HK_WRITE_FENCE); здесь лежат фикстуры. */
  readonly filesDir: string
  readonly runtimeDir: string
  readonly fixturePaths: readonly string[]
  readonly serverLogPath: string
  /** GCY5.1 (GCY-D31): хост, чей сервер поднят (реестр хостов). */
  readonly host: UitestHost
  /** Маршрут страницы хоста (`/#/audio`) и полный адрес страницы — для сценариев, переходящих на хост. */
  readonly route: string
  readonly appUrl: string
  /** LOCALAPPDATA сервера песочницы и корень данных хоста в нём: `<sandbox>/localappdata/<dataRootName>`. */
  readonly localAppDataDir: string
  readonly dataRootName: string
  readonly dataRootDir: string
  /** След этого сервера; проводка доказана до выдачи песочницы. */
  readonly uiDiagTrail: UiDiagTrail
  /** GCY5.2: PID процесса сервера (корня дерева, которое гасит `stop()`) — для сверки по командной строке. */
  readonly pid: number | undefined
  stop(): Promise<void>
}

export interface SandboxOptions {
  port?: number
  /** Куда класть песочницу; по умолчанию — %TEMP%/mindwave-uitest/sbx-<скрипт>-<ts>-<pid>. */
  sandboxDir?: string
  /**
   * false — НЕ перекладывать фикстуры заново, а взять те, что уже лежат в песочнице. Нужно для
   * сценария перезапуска (QA-I02): второй запуск поверх того же sandboxDir обязан увидеть файл и
   * журнал такими, какими их оставил первый, а копирование затёрло бы правки исходной фикстурой.
   */
  copyFixtures?: boolean
  /**
   * Потоков у рендеров этой песочницы (GNAURAL_RENDER_THREADS); без него движок берёт все ядра минус одно. 1 — для сценария,
   * чья посылка «рендер ещё идёт»: с делением по времени (GRS-D4, GRS-D13) файл считается примерно в семь раз быстрее.
   * В один поток движок отказывает в `--range`, и правка идёт полным рендером: сценарию с заплатками — 2.
   */
  engineThreads?: number
  log?: (aLine: string) => void
}

/** Перечисляет .gnaural, уже лежащие в песочнице, в том же порядке, что и copyFixtures. */
async function listFixtures(aFilesDir: string): Promise<string[]> {
  const fixtures: string[] = []
  for (const entry of await readdir(aFilesDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith(".gnaural")) {
      fixtures.push(join(aFilesDir, entry.name))
    }
  }
  for (const entry of await readdir(aFilesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue
    }
    const dir = join(aFilesDir, entry.name)
    for (const file of await readdir(dir)) {
      if (file.toLowerCase().endsWith(".gnaural")) {
        fixtures.push(join(dir, file))
      }
    }
  }
  return fixtures
}

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

async function portIsFree(aPort: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${aPort}/`, { signal: AbortSignal.timeout(1500) })
    return false
  } catch {
    return true
  }
}

async function copyFixtures(aFilesDir: string): Promise<string[]> {
  const fixtures: string[] = []
  // UF4.1: локальные фикстуры харнесса идут ПЕРВЫМИ (fixturePaths[0] — цель правок слоя 2):
  // points.gnaural — литеральные точки; правки примеров с preparse-генератором не персистятся
  // (точки пересоздаются генератором при перезагрузке расписания).
  for (const file of await readdir(localFixturesDir)) {
    if (file.toLowerCase().endsWith(".gnaural")) {
      const target = join(aFilesDir, basename(file))
      await copyFile(join(localFixturesDir, file), target)
      fixtures.push(target)
    }
  }
  // Пример копируется ЦЕЛОЙ папкой: .gnaural может ссылаться на preparse-генератор (<имя>.exe)
  // рядом с собой — без него Gnaural.exe --dump-schedule падает.
  for (const entry of await readdir(examplesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue
    }
    const exampleDir = join(examplesDir, entry.name)
    const targetDir = join(aFilesDir, entry.name)
    await mkdir(targetDir, { recursive: true })
    for (const file of await readdir(exampleDir)) {
      const target = join(targetDir, basename(file))
      await copyFile(join(exampleDir, file), target)
      if (file.toLowerCase().endsWith(".gnaural")) {
        fixtures.push(target)
      }
    }
  }
  return fixtures
}

export async function startSandboxServer(aOptions: SandboxOptions = {}): Promise<SandboxServer> {
  const log = aOptions.log ?? ((aLine: string) => console.log(aLine))
  const port = aOptions.port ?? uitestPort(3377)
  const host = sandboxHost

  if (!existsSync(host.publicIndexHtml)) {
    throw new Error(`${host.publicIndexHtml} отсутствует — соберите UI хоста ${host.id}: cd ${host.uiDirRel} && bun run build`)
  }
  if (!existsSync(host.bunExe)) {
    throw new Error(`${host.bunExe} отсутствует — установите хост ${host.id}: HostKitCore/scripts/init-host.bat ${host.serverDir}`)
  }
  if (!(await portIsFree(port))) {
    throw new Error(`порт ${port} уже занят — останови процесс или задай HK_UITEST_PORT`)
  }

  // FR1.2 (forest-run): HK_SANDBOX_DIR указывает на ГОТОВУЮ песочницу (персистентный корпус) —
  // фикстуры не перекладываются, журнал/тень/кэши в localappdata переживают прогоны. Окружение
  // побеждает ДАЖЕ явный sandboxDir сценария (FR-D8): свой каталог рестарт-сценариям нужен был
  // только как стабильное имя между фазами, а корпус стабилен по определению — так рестарты и
  // правки идут над корпусом (все тесты на реальных данных), фаза 2 с явным copyFixtures:false
  // ложится на тот же каталог без изменений.
  const envSandboxDir = sandboxDirFromEnv()
  const sandboxDir = envSandboxDir ?? aOptions.sandboxDir ??
    // Имя скрипта — чтобы «последняя упавшая у сценария» (SAC-D7) различала сценарии без своего каталога.
    join(SANDBOX_ROOT, `sbx-${basename(process.argv[1] ?? "node").replace(/\.[^.]+$/, "")}-${Date.now()}-${process.pid}`)
  // sandbox-autoclean (F-0115, QA-I102): первый старт в процессе сметает застарелое под корнем (кроме того, что
  // процесс сейчас возьмёт, и корпуса) и ставит уборку выхода; свою песочницу процесс регистрирует ниже, после
  // запуска сервера — уборке нужен его PID.
  const cleanup = installSandboxCleanup({ root: SANDBOX_ROOT, keep: keepSandboxFromEnv(), log }, [sandboxDir, ...(envSandboxDir === undefined ? [] : [envSandboxDir])])
  const runtimeDir = join(sandboxDir, "runtime")
  const localAppDataDir = join(sandboxDir, "localappdata")
  const filesDir = join(sandboxDir, "files")
  for (const dir of [runtimeDir, localAppDataDir, filesDir]) {
    await mkdir(dir, { recursive: true })
  }
  const reuseFixtures = envSandboxDir !== undefined
    ? aOptions.copyFixtures !== true
    : aOptions.copyFixtures === false
  const fixturePaths = reuseFixtures
    ? await listFixtures(filesDir)
    : await copyFixtures(filesDir)
  if (reuseFixtures && fixturePaths.length === 0) {
    throw new Error(`песочница ${sandboxDir} пуста (нет .gnaural) — посейте корпус: node src/corpus-seed.ts`)
  }

  const serverLogPath = join(sandboxDir, "server.log")
  const serverLog = createWriteStream(serverLogPath)
  const child: ChildProcess = spawn(host.bunExe, ["run", host.serverEntry], {
    cwd: host.serverDir,
    env: {
      ...process.env,
      PORT: String(port),
      HK_RUNTIME_DIR: runtimeDir,
      HK_WRITE_FENCE: filesDir,
      LOCALAPPDATA: localAppDataDir,
      NO_PROXY: "localhost,127.0.0.1,::1",
      ...(aOptions.engineThreads === undefined ? {} : { GNAURAL_RENDER_THREADS: String(aOptions.engineThreads) }),
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  child.stdout?.pipe(serverLog)
  child.stderr?.pipe(serverLog)

  let exited = false
  child.on("exit", () => {
    exited = true
  })
  // Своя — не из HK_SANDBOX_DIR и прямо под корнем (иначе register откажет): на выходе процесса уборка погасит
  // этот сервер, если он ещё жив, и удалит каталог при коде 0 (SAC-D2, SAC-D3).
  if (envSandboxDir === undefined) cleanup.register(sandboxDir, () => (exited ? undefined : child.pid))

  const baseUrl = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 30_000
  let ready = false
  while (Date.now() < deadline && !exited) {
    try {
      const response = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(2000) })
      if (response.status < 500) {
        ready = true
        break
      }
    } catch {
      // ещё поднимается
    }
    await sleep(300)
  }

  const stop = async (): Promise<void> => {
    if (!exited && child.pid !== undefined) {
      // Убиваем ДЕРЕВО процессов: bun мог породить gnaural/ffmpeg-детей (правило: не оставлять сирот).
      const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" })
      await new Promise((aResolve) => killer.on("exit", aResolve))
    }
    await new Promise((aResolve) => serverLog.end(aResolve))
  }

  if (!ready) {
    await stop()
    throw new Error(`сервер в песочнице не поднялся за 30с — смотри ${serverLogPath}`)
  }

  // GCY3.3 (GCY-D34): след, который читают сценарии, пишется ЭТИМ сервером в ЭТОТ файл — иначе
  // песочница не выдаётся. Дальше файл обязан существовать, и читатели читают его строго.
  // GCY5.1: след — хоста песочницы; это тот же объект, что `uiDiagTrail` модуля (хост один на процесс).
  try {
    await uiDiagTrail.proveWired(baseUrl)
  } catch (error) {
    await stop()
    throw error
  }

  log(`[sandbox] server up: ${baseUrl} (host: ${host.id}, sandbox: ${sandboxDir})`)
  return {
    baseUrl, port, sandboxDir, filesDir, runtimeDir, fixturePaths, serverLogPath,
    host,
    route: host.route,
    appUrl: `${baseUrl}${host.route}`,
    localAppDataDir,
    dataRootName: host.dataRootName,
    dataRootDir: join(localAppDataDir, host.dataRootName),
    uiDiagTrail,
    pid: child.pid,
    stop,
  }
}
