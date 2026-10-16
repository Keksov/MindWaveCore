// UF1.2 (UF-D3/UF-D4): запуск ОТДЕЛЬНОГО экземпляра бэкенда в песочнице для фазз-прогонов.
// Дев-серверы владельца (9000/3300) не трогаются; var/ и пользовательские данные уходят во
// временный каталог; HK_WRITE_FENCE не даёт переписать реальные .gnaural (write-through JF-D2).
// GCY4.4 (GCY-D38): серверу — нейтральные имена HK_RUNTIME_DIR/HK_WRITE_FENCE (до GCY4.4 — MW_*; сервер
// MindWave читает их запасными до фазы 6); порт и готовая песочница — функциями uitest-env.ts.
import { spawn, type ChildProcess } from "node:child_process"
import { createWriteStream, existsSync } from "node:fs"
import { copyFile, mkdir, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// VWG3.1 (VWG-D4): импорт РАДИ ПОБОЧНОГО ДЕЙСТВИЯ — ворота на предупреждения консоли. Стоит здесь,
// потому что sandbox.ts импортирует КАЖДЫЙ прогон: без сервера песочницы прогона не бывает, и
// поэтому ворота достаются всем сценариям разом, а новый не может забыть их подключить. Подробности
// и правило падения — в самом console-gate.ts.
import "./console-gate.ts"
import { createUiDiagTrail } from "./ui-diag-trail.ts"
import { sandboxDirFromEnv, uitestPort } from "./uitest-env.ts"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
export const serverDir = resolve(uitestDir, "..", "server")
/**
 * GCY3.3 (GCY-D34): журнальный след сервера — ЕДИНСТВЕННОЕ место, где uitest знает его путь.
 * Читатели берут его отсюда; каждый старт песочницы доказывает, что её сервер пишет именно сюда
 * (ui-diag-trail.ts). Переезд лога правит эту строку — и только её. GCY3.5 путь не сдвинул: писатель
 * уехал в GnauralCore/server, а каталог диагностики стал параметром хоста — MindWave передаёт свой
 * server/var (server.ts, GCY-D26).
 */
export const uiDiagTrail = createUiDiagTrail(join(serverDir, "var", "ui-diag.log"))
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
  stop(): Promise<void>
}

export interface SandboxOptions {
  port?: number
  /** Куда класть песочницу; по умолчанию — %TEMP%/mindwave-uitest/sbx-<ts>-<pid>. */
  sandboxDir?: string
  /**
   * false — НЕ перекладывать фикстуры заново, а взять те, что уже лежат в песочнице. Нужно для
   * сценария перезапуска (QA-I02): второй запуск поверх того же sandboxDir обязан увидеть файл и
   * журнал такими, какими их оставил первый, а копирование затёрло бы правки исходной фикстурой.
   */
  copyFixtures?: boolean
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

  if (!existsSync(join(serverDir, "public", "index.html"))) {
    throw new Error(`server/public/index.html отсутствует — соберите UI: cd MindWaveCore/ui && bun run build`)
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
    join(tmpdir(), "mindwave-uitest", `sbx-${Date.now()}-${process.pid}`)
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
  const child: ChildProcess = spawn(join(serverDir, "bun.exe"), ["run", "server.ts"], {
    cwd: serverDir,
    env: {
      ...process.env,
      PORT: String(port),
      HK_RUNTIME_DIR: runtimeDir,
      HK_WRITE_FENCE: filesDir,
      LOCALAPPDATA: localAppDataDir,
      NO_PROXY: "localhost,127.0.0.1,::1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  child.stdout?.pipe(serverLog)
  child.stderr?.pipe(serverLog)

  let exited = false
  child.on("exit", () => {
    exited = true
  })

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
  try {
    await uiDiagTrail.proveWired(baseUrl)
  } catch (error) {
    await stop()
    throw error
  }

  log(`[sandbox] server up: ${baseUrl} (sandbox: ${sandboxDir})`)
  return { baseUrl, port, sandboxDir, filesDir, runtimeDir, fixturePaths, serverLogPath, stop }
}
