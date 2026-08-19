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
// Запуск: node src/probe-render-concurrency.ts [--headed]
import { execSync } from "node:child_process"
import { copyFile, mkdir, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { serverDir, startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3383)
const LOG_PATH = join(serverDir, "var", "ui-diag.log")
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

// Копия корпусной дорожки: сам корпус — общая песочница прогонов, правка в нём пережила бы пробник.
const bigDir = join(tmpdir(), "mindwave-uitest", `render-conc-${Date.now()}-${process.pid}`)
await mkdir(join(bigDir, "files"), { recursive: true })
await copyFile(
  join(import.meta.dirname, "..", "corpus", "forest", "files", "ForestMeditation", "ForestMeditation.gnaural"),
  join(bigDir, "files", "ForestMeditation.gnaural"),
)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
const fixture = sandbox.fixturePaths[0]!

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
      if (pid !== undefined && /^\d+$/u.test(pid)) found.set(Number(pid), rest.join("|"))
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
const samples: string[] = []

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(4000)

  console.log("правим точку и следим за процессами рендера 60 с...")
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 25_000 })
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.waitFor({ timeout: 25_000 })
  const was = await cell.inputValue()
  await cell.fill(String(Math.round((Number(was) + 19) * 1000) / 1000))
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
const trail = (await readFile(LOG_PATH, "utf8").catch(() => "")).split("\n")
  .filter((aLine) => /wav (взят|ОТРЕНДЕРЕН)|background render/u.test(aLine))
  .slice(-8)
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
check("хоть один полный рендер за наблюдение был", full.length > 0, `полных рендеров: ${full.length}`)

console.log(failures === 0 ? "probe-render-concurrency: OK" : `probe-render-concurrency: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
