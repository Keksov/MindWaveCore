// ПРОБА RTC3.2 (план replay-temp-cleanup) — ТРЕТИЙ ШАГ РЕПРО F-0044: «ЗАКРЫТЬ ПРИЛОЖЕНИЕ».
// Ничего не чинит; продуктовый код не трогает.
//
// ЗАЧЕМ. Решение RTC-D3 говорит: путь останова сервера зовёт releaseTempFile(). «Зовёт» доказывается
// чтением, а «файл после закрытия исчез» — только прогоном. Проба и есть этот прогон.
//
// УСТРОЙСТВО. Свой экземпляр сервера (не песочница uitest: ей нужен браузер, а здесь он ни при чём),
// архивная сессия сеется тем же сидером lc12-seed-replay-session.ts под bun, реплей запускается
// обычным вебсокетом. Дальше — ЗАКРЫТИЕ: `taskkill /PID` БЕЗ `/F`, то есть вежливая просьба
// завершиться, на которую штатные обработчики останова обязаны сработать. `/F` здесь был бы обманом:
// он убивает процесс, минуя всякий shutdown, и до этого случая RTC-D3 не дотягивается вовсе (его
// закрывает стартовая уборка RTC-D4).
//
// Запуск: node src/probe-rtc32-shutdown-temp.ts [--server-port=3399]
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { readdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const SERVER_PORT = Number(argOf("server-port", "3399"))
const TEMP_PREFIX = "mindwave-gnaural-replay-"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const serverDir = resolve(uitestDir, "..", "server")

const say = (aText: string): void => console.log(aText)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}

async function waitUntil<T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aTimeoutMs: number, aPollMs = 150): Promise<{ value: T; ok: boolean; ms: number }> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await sleep(aPollMs)
  }
}

const RUN_TAG = `rtc32-${Date.now()}-${process.pid}`
const scheduleXml = (): string => `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>RTC3.2 ${RUN_TAG}</title>
  <author>uitest RTC3.2</author>
  <schedule_description>RTC3.2: фикстура закрытия ${RUN_TAG}.</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>RTC32 ${RUN_TAG}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="300" basefreq="120" beatfreq="4" volume_left="0.5" volume_right="0.5"/>
      <entry duration="300" basefreq="140" beatfreq="6" volume_left="0.5" volume_right="0.5"/>
    </entries>
  </voice>
</gnaural>
`

const replayTempNames = (): string[] => {
  try {
    return readdirSync(tmpdir()).filter((aName) => aName.startsWith(TEMP_PREFIX))
  } catch {
    return []
  }
}

const findOwnTempFile = (aBefore: ReadonlySet<string>, aContent: string): string | null => {
  for (const name of replayTempNames()) {
    if (aBefore.has(name)) continue
    try {
      if (readFileSync(join(tmpdir(), name), "utf8") === aContent) return name
    } catch {
      // снесли между listdir и чтением — не наш случай
    }
  }
  return null
}

const stillThere = (aName: string, aContent: string): boolean => {
  try {
    return readFileSync(join(tmpdir(), aName), "utf8") === aContent
  } catch {
    return false
  }
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `rtc32-${Date.now()}-${process.pid}`)
const filesDir = join(sandboxDir, "files")
const runtimeDir = join(sandboxDir, "runtime")
await mkdir(filesDir, { recursive: true })
await mkdir(runtimeDir, { recursive: true })
const fixturePath = join(filesDir, "rtc32.gnaural")
const fixtureContent = scheduleXml()
await writeFile(fixturePath, fixtureContent, "utf8")

const seeded = spawnSync(
  join(serverDir, "bun.exe"),
  ["run", join(uitestDir, "src", "lc12-seed-replay-session.ts"), runtimeDir, fixturePath, "7", "60"],
  { encoding: "utf8" },
)
const seedLine = (seeded.stdout ?? "").split(/\r?\n/).find((aLine) => aLine.startsWith("SESSION_ID="))
const sessionId = seedLine === undefined ? null : Number(seedLine.slice("SESSION_ID=".length))
check("архивная сессия посеяна", sessionId !== null, (seeded.stderr ?? "").trim())

const tempBefore = new Set(replayTempNames())

const child: ChildProcess = spawn(join(serverDir, "bun.exe"), ["run", "server.ts"], {
  cwd: serverDir,
  env: {
    ...process.env,
    PORT: String(SERVER_PORT),
    HK_RUNTIME_DIR: runtimeDir,
    HK_WRITE_FENCE: filesDir,
    LOCALAPPDATA: join(sandboxDir, "localappdata"),
    NO_PROXY: "localhost,127.0.0.1,::1",
  },
  stdio: ["ignore", "pipe", "pipe"],
})
let exited = false
child.on("exit", () => { exited = true })

const baseUrl = `http://127.0.0.1:${SERVER_PORT}`
const up = await waitUntil(
  async () => await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(2000) }).then((aR) => aR.status < 500).catch(() => false),
  (aOk) => aOk,
  30_000,
)
check("сервер поднялся", up.ok, `за ${up.ms} мс, pid=${child.pid}`)

let ownName: string | null = null
try {
  if (up.ok && sessionId !== null) {
    const socket = new WebSocket(`ws://127.0.0.1:${SERVER_PORT}/ws/ui`)
    await waitUntil(async () => socket.readyState, (aState) => aState === 1, 15_000)
    socket.send(JSON.stringify({ type: "replay_start", sessionId }))

    const appeared = await waitUntil(async () => findOwnTempFile(tempBefore, fixtureContent), (aName) => aName !== null, 20_000)
    ownName = appeared.value
    check("временный файл реплея появился", appeared.ok, ownName ?? "не появился")

    // Реплею дают дойти до звука: закрытие обязано убирать файл ИГРАЮЩЕГО реплея, а не только
    // отменённого запуска (иначе замок стерёг бы ветку F-0042, а не третий шаг репро F-0044).
    await sleep(2000)
    socket.close()

    // ── ЗАКРЫТИЕ ПРИЛОЖЕНИЯ: настоящий продуктовый путь штатного останова ────────────────────
    //
    // ПОЧЕМУ НЕ СИГНАЛ. `taskkill /PID` без `/F` консольный bun не берёт вовсе (проверено прогоном:
    // процесс жив и через 20 с), а `/F` — это TerminateProcess мимо всякого shutdown. Настоящих
    // штатных остановов у сервера три, и все три сходятся в ОДНОЙ функции `disposeAudioSession`:
    // SIGINT, SIGTERM и админское действие «перезапустить bun» — с GCY1.7 через цепочку останова
    // каркаса HostKitCore (`HostKitCore/server/shutdown.ts`, `exitAfterDispose(0)`), которая зовёт
    // `disposeAudioSession` как `dispose` модуля MindWave.
    // Дотянуться снаружи можно до третьего — это обычная ручка приложения, и идёт она ровно тем же
    // путём, что и закрытие окна.
    await fetch(`${baseUrl}/api/admin/bun-actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ restartBun: true }),
    }).catch(() => undefined)
    const gone = await waitUntil(async () => exited, (aValue) => aValue, 20_000)
    check("сервер завершился штатным остановом (disposeAudioSession отработал)", gone.ok, `за ${gone.ms} мс`)

    if (gone.ok && ownName !== null) {
      const vanished = await waitUntil(async () => stillThere(ownName as string, fixtureContent), (aStill) => !aStill, 10_000)
      check("RTC-D3: временный файл реплея НЕ пережил закрытие приложения", vanished.ok,
        vanished.ok ? `исчез за ${vanished.ms} мс` : `остался: ${join(tmpdir(), ownName)}`)
    } else if (!gone.ok) {
      say("  · вежливое закрытие не сработало — вердикт по RTC-D3 НЕ выносится (см. вывод выше)")
    }
  }
} finally {
  if (!exited && child.pid !== undefined) {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" })
  }
  // Админское действие поднимает СМЕНУ через ~2 с — её надо добить, иначе останется сирота на порту.
  // Ищем строго по НАШЕМУ порту и по записанному pid слушателя, а не по имени процесса.
  await sleep(4000)
  {
    const netstat = spawnSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8" }).stdout ?? ""
    const pids = new Set<string>()
    for (const line of netstat.split(/\r?\n/)) {
      const match = line.match(new RegExp(`^\\s*TCP\\s+\\S*:${SERVER_PORT}\\s+\\S+\\s+LISTENING\\s+(\\d+)\\s*$`))
      if (match !== null && match[1] !== undefined && match[1] !== String(child.pid)) pids.add(match[1])
    }
    for (const pid of pids) {
      say(`уборка за собой: добит порождённый перезапуском сервер pid=${pid} на порту ${SERVER_PORT}`)
      spawnSync("taskkill", ["/PID", pid, "/T", "/F"], { stdio: "ignore" })
    }
  }
  if (ownName !== null && stillThere(ownName, fixtureContent)) {
    const { unlink } = await import("node:fs/promises")
    await unlink(join(tmpdir(), ownName)).catch(() => undefined)
    say(`уборка за собой: снят ${join(tmpdir(), ownName)}`)
  }
}

say("")
say(failures === 0
  ? "probe-rtc32-shutdown-temp: ЗЕЛЁНО — файл реплея не переживает штатное закрытие"
  : `probe-rtc32-shutdown-temp: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`)
process.exit(failures === 0 ? 0 : 1)
