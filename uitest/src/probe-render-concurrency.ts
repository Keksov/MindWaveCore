// Вопрос владельца (2026-08-19): «рендерится ли WAV для дорожек параллельно несколькими процессами
// или последовательно в одном?»
//
// Отвечается ЗАМЕРОМ, а не чтением кода: правка на корпусной дорожке (25 минут — рендер занимает
// секунды и его видно), затем перепись живых процессов Gnaural каждые 250 мс. Печатается, сколько
// их было одновременно в пике, когда каждый начался и кончился, и сколько всего.
//
// Почему это важно: у владельца открыто два-три набора «соло» (общий микс, все голоса,
// подмножество), и каждый набор — свой WAV. Если они синтезируются по очереди, ожидание
// складывается; если разом — упирается в процессор и диск, но идёт быстрее.
//
// ПЕСОЧНИЦА СВОЯ, а не корпус (tests.json: corpusSafe=false, 2026-08-19): проба сама копирует
// корпусную дорожку во временный каталог — корпус ей не нужен и вреден. В корпусном ПРОЕКТЕ
// единственная дорожка держит голос 0, который замьючен (mute — данные проекта, PR2.4), поэтому
// правка его точки неслышима для микса: QA-I18 законно отдаёт готовый WAV, синтеза не случается
// вовсе, и замок упирается в собственную страховку от пустого прогона, ничего не проверив.
//
// Запуск: node src/probe-render-concurrency.ts [--headed]
import { execSync } from "node:child_process"
import { copyFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3383)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

// Отметка следа ДО правки: страховке от пустого прогона (ниже) нужны строки именно этого прогона.
// Только завершённые строки — гонка чтения с дозаписью теряет обрезанный хвост (урок T-48).
const completeTrailLines = async (): Promise<string[]> => {
  const text = await uiDiagTrail.readText()
  const lines = text.slice(0, text.lastIndexOf("\n") + 1).split("\n")
  lines.pop()
  return lines
}

// Копия корпусной дорожки: сам корпус — общая песочница прогонов, правка в нём пережила бы пробник.
const bigDir = join(tmpdir(), "mindwave-uitest", `render-conc-${Date.now()}-${process.pid}`)
await mkdir(join(bigDir, "files"), { recursive: true })
await copyFile(
  await corpusGnauralPath(),
  join(bigDir, "files", "ForestMeditation.gnaural"),
)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
const fixture = sandbox.fixturePaths[0]!
const sandboxName = basename(bigDir)
/** Потолок ожидания рендера открытия — страховка от зависания, не порог качества. */
const OPEN_RENDER_CEILING_MS = 240_000

/** Живые процессы рендера прямо сейчас: pid -> командная строка (по ней видно, ЧТО он рендерит). */
const liveRenders = (): Map<number, string> => {
  const found = new Map<number, string>()
  try {
    const out = execSync(
      "powershell -NoProfile -Command \"Get-CimInstance Win32_Process -Filter \\\"Name='Gnaural.exe'\\\" | " +
      "ForEach-Object { $_.ProcessId.ToString() + '|' + $_.CommandLine }\"",
      { encoding: "utf8", timeout: 10_000 },
    )
    for (const line of out.split(/\r?\n/u)) {
      const [pid, ...rest] = line.trim().split("|")
      // Только рендеры ЭТОЙ песочницы (её имя — в путях командной строки): чужой Gnaural.exe не ответ на вопрос.
      const cmd = rest.join("|")
      if (pid !== undefined && /^\d+$/u.test(pid) && cmd.includes(sandboxName)) found.set(Number(pid), cmd)
    }
  } catch {
    // перепись не удалась — пропускаем такт, а не роняем замер
  }
  return found
}

interface Seen { readonly pid: number; readonly cmd: string; readonly from: number; to: number }

const browser = await chromium.launch({ headless: !headed })
const started = Date.now()
const seen = new Map<number, Seen>()
let peak = 0
let peakAt = 0
let trailMark = 0
const samples: string[] = []

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  const openMark = (await completeTrailLines()).length
  await preloadFixture(page, fixture)
  // F-0154 (триаж 2026-12-24): рендер ОТКРЫТИЯ обязан кончиться до правки. Прежде здесь стояли 4 с, а он длится до
  // 11 с: правка заставала его идущим, и «одновременно» шли рендеры ДВУХ РАЗНЫХ содержимых — прежний, уже
  // пониженный до idle (законно, QA-I91/QA-I109), и новый. Замок же про одно содержимое (F-0033, QA-I38).
  const openStarted = Date.now()
  for (;;) {
    const ended = (await completeTrailLines()).slice(openMark)
      .some((aLine) => aLine.includes(`server | render завершён файл=${basename(fixture)}`))
    if (ended && liveRenders().size === 0) break
    if (Date.now() - openStarted > OPEN_RENDER_CEILING_MS) throw new Error("рендер открытия не кончился — мерить нечего")
    await sleep(250)
  }
  console.log(`рендер открытия кончился за ${Date.now() - openStarted} мс`)
  await sleep(1000)
  trailMark = (await completeTrailLines()).length

  console.log("правим точку и следим за процессами рендера 60 с...")
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 25_000 })
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.waitFor({ timeout: 25_000 })
  const was = await cell.inputValue()
  // Смещение УНИКАЛЬНО на каждый прогон: кэш рендера контент-адресный, а откат корпуса возвращает
  // файл к базе — повторное «+19» дало бы тот же отпечаток и готовый WAV прошлого прогона за 1 мс.
  const bump = 19 + (Date.now() % 977) / 1000
  await cell.fill(String(Math.round((Number(was) + bump) * 1000) / 1000))
  await cell.press("Enter")

  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const now = liveRenders()
    const at = Date.now() - started
    for (const [pid, cmd] of now) {
      const entry = seen.get(pid)
      if (entry === undefined) seen.set(pid, { pid, cmd, from: at, to: at })
      else entry.to = at
    }
    if (now.size > peak) {
      peak = now.size
      peakAt = at
    }
    if (now.size > 0) samples.push(`${(at / 1000).toFixed(1)}с: ${now.size}`)
    await sleep(250)
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

console.log(`\n=== ОТВЕТ ===`)
console.log(`процессов рендера всего за наблюдение: ${seen.size}`)
console.log(`ОДНОВРЕМЕННО в пике: ${peak}${peak > 0 ? ` (на ${(peakAt / 1000).toFixed(1)} с)` : ""}`)
console.log(peak > 1 ? "  => рендер идёт ПАРАЛЛЕЛЬНО несколькими процессами" : "  => рендеры идут ПО ОЧЕРЕДИ")
for (const entry of [...seen.values()].sort((aL, aR) => aL.from - aR.from)) {
  const what = /-o\s+(\S+)/u.exec(entry.cmd)?.[1] ?? entry.cmd.slice(0, 80)
  console.log(`  pid ${entry.pid}: с ${(entry.from / 1000).toFixed(1)} по ${(entry.to / 1000).toFixed(1)} с — ${what}`)
}
const freshTrail = (await completeTrailLines()).slice(trailMark)
const trail = freshTrail
  .filter((aLine) => /wav (взят|ОТРЕНДЕРЕН|СОБРАН|дождался)|background render/u.test(aLine))
  .slice(-10)
console.log("\n=== что сказал след:")
for (const line of trail) console.log(`  ${line.slice(11, 165)}`)

// --- Замок T-47 (RS1.1) --------------------------------------------------------------------------
// Дубль — это ДВА ПОЛНЫХ рендера, живущих одновременно. Синтез ЧАСТИ дорожки для заплатки
// (chunk-*.wav во временной папке) сюда не считается: это другая работа, и идти рядом она вправе.
const isFullRender = (aCmd: string): boolean => aCmd.includes("audio-render")
const full = [...seen.values()].filter((aEntry) => isFullRender(aEntry.cmd))
const overlaps: string[] = []
for (let i = 0; i < full.length; i += 1) {
  for (let k = i + 1; k < full.length; k += 1) {
    const a = full[i]!
    const b = full[k]!
    if (a.from <= b.to && b.from <= a.to) {
      overlaps.push(`pid ${a.pid} (${(a.from / 1000).toFixed(1)}-${(a.to / 1000).toFixed(1)}с) и ` +
        `pid ${b.pid} (${(b.from / 1000).toFixed(1)}-${(b.to / 1000).toFixed(1)}с)`)
    }
  }
}
check("полных рендеров, идущих ОДНОВРЕМЕННО, нет (F-0033)", overlaps.length === 0, overlaps.join("; "))
// Без этой проверки замок прошёл бы сам собой на прогоне, где рендера не случилось вовсе.
// SA2.2 (F-0032): после правки полный WAV может СОБИРАТЬСЯ из прошлого файла + куска — без
// процесса Gnaural, но ПОД ТЕМ ЖЕ единым пропуском renderOnceInto, который этот замок стережёт.
// Поэтому сборка — тоже свидетельство отработавшего рендер-пути, а не пустой прогон.
const assembled = freshTrail.filter((aLine) => /wav СОБРАН из прошлого WAV/u.test(aLine)).length
check(
  "рендер-путь за наблюдение отработал: полный рендер или сборка",
  full.length > 0 || assembled > 0,
  `полных рендеров: ${full.length}, сборок: ${assembled}`,
)

console.log(failures === 0 ? "probe-render-concurrency: OK" : `probe-render-concurrency: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
