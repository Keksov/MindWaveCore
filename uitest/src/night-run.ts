// FR3.4 — ночной прогон: ВСЁ, что у нас есть, одной командой.
//
// Владелец, 2026-08-12: «набор тестов, которые должны долго гоняться ночью или по запросу, включая
// UI тесты».
//
// Верификационные команды (их владелец утвердил в П9) проверяют код, но не программу; корпусные
// сценарии проверяют программу, но их запускает человек руками — и именно так тест T-22 полгода
// простоял вне всех профилей (та же ловушка, что стоила нам F-0012). Ночной прогон снимает выбор:
// один вызов гоняет и наборы, и UI, и вероятностные слои, и пишет сводку.
//
// Порядок намеренный: сперва дешёвые наборы и сборка (сломанный код незачем проверять UI-сценариями
// час), потом смоки харнеса, потом сценарии, вероятностные слои и soak последним.
//
// Запуск:
//   node src/night-run.ts                 — всё (≈2 часа: наборы + профиль night)
//   node src/night-run.ts --profile=full  — без soak (≈35 минут)
//   node src/night-run.ts --no-verify     — только UI-часть
//   node src/night-run.ts --only=T-30,T-31 — точечно, тем же конвейером (для «по запросу»)
//   node src/night-run.ts --dry           — показать план и оценку, ничего не запуская
import { spawn } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

// Шаги verify живут отдельным чистым модулем: их читает ещё и validate-qa.js (QA-I67, F-0065).
import { mindWaveDir, spectrumSteps, uitestDir, verifySteps, type Step } from "./verify-steps.ts"

const testsJsonPath = join(mindWaveDir, "docs", "qa", "tests.json")

const arg = (aName: string): string | undefined =>
  process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")
const profile = arg("profile") ?? "night"
const only = arg("only")
const dry = process.argv.includes("--dry")
const withVerify = !process.argv.includes("--no-verify")

const uiStep: Step = {
  id: `corpus-${profile}`,
  title: only === undefined ? `UI-прогон на корпусе, профиль ${profile}` : `UI-прогон на корпусе: ${only}`,
  cwd: uitestDir,
  cmd: "node",
  args: only === undefined ? ["src/corpus-runner.ts", `--profile=${profile}`] : ["src/corpus-runner.ts", `--only=${only}`],
  fatal: false,
}

interface TestsJson { readonly profiles: Record<string, readonly string[]>; readonly tests: readonly { id: string; costSec: number }[] }
const testsJson = JSON.parse(await readFile(testsJsonPath, "utf8")) as TestsJson
const profileIds = testsJson.profiles[profile]
if (profileIds === undefined) {
  console.error(`неизвестный профиль: ${profile} (есть: ${Object.keys(testsJson.profiles).join(", ")})`)
  process.exit(2)
}
const plannedIds = only === undefined ? profileIds : only.split(",").map((aS) => aS.trim())

// Порядок: дешёвые наборы и сборка, затем суиты SpectrumCore (pwsh + пересборка FPC), затем корпус.
const spectrumLocks = spectrumSteps.flatMap((aStep) => aStep.locks ?? [])
const spectrumPlanned = spectrumLocks.some((aId) => plannedIds.includes(aId))
const plannedSpectrum = spectrumSteps.filter((aStep) =>
  aStep.locks === undefined ? spectrumPlanned : aStep.locks.some((aId) => plannedIds.includes(aId)))
const allSteps: readonly Step[] = withVerify ? [...verifySteps, ...plannedSpectrum, uiStep] : [uiStep]
const fitsPlatform = (aStep: Step): boolean => aStep.platforms === undefined || aStep.platforms.includes(process.platform)
const steps = allSteps.filter(fitsPlatform)
const otherPlatform = allSteps.filter((aStep) => !fitsPlatform(aStep))
const uiCostSec = plannedIds.reduce((aSum, aId) => aSum + (testsJson.tests.find((aT) => aT.id === aId)?.costSec ?? 0), 0)
// Верификационная часть меряна руками: typecheck+build ≈ 1 мин, три набора ≈ 2 мин (2026-08-17:
// server 51 с, GnauralCore 40 с, ui 1 с).
const estimateMin = Math.round((uiCostSec + (withVerify ? 180 : 0)) / 60)

console.log(`ночной прогон: ${steps.length} шагов, ${only === undefined ? `профиль ${profile}` : `тесты ${only}`} (${plannedIds.length} шт.), оценка ≈ ${estimateMin} мин`)
for (const step of steps) console.log(`  · ${step.id.padEnd(24)} ${step.title}`)
for (const step of otherPlatform) console.log(`  – ${step.id.padEnd(24)} не для этой системы (${process.platform})`)
if (dry) process.exit(0)

const runDir = join(uitestDir, "artifacts", `night-${new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)}`)
await mkdir(runDir, { recursive: true })

const run = (aStep: Step): Promise<{ code: number; ms: number; tail: string }> =>
  new Promise((aResolve) => {
    const started = Date.now()
    const chunks: string[] = []
    const child = spawn(aStep.cmd, [...aStep.args], {
      cwd: aStep.cwd,
      shell: process.platform === "win32",
      env: { ...process.env, ...aStep.env },
    })
    const take = (aData: Buffer): void => {
      const text = aData.toString()
      chunks.push(text)
      process.stdout.write(text)
    }
    child.stdout.on("data", take)
    child.stderr.on("data", take)
    child.on("error", (aError) => { take(Buffer.from(`[night-run] ${aStep.cmd} не запустился: ${aError.message}\n`)) })
    child.on("close", (aCode) => {
      const full = chunks.join("")
      void writeFile(join(runDir, `${aStep.id}.log`), full).catch(() => undefined)
      aResolve({ code: aCode ?? 1, ms: Date.now() - started, tail: full.trimEnd().split(/\r?\n/).slice(-3).join(" | ") })
    })
  })

const results: { step: Step; code: number; ms: number; tail: string }[] = []
for (const step of steps) {
  console.log(`\n===== ${step.id}: ${step.title} =====`)
  const outcome = await run(step)
  results.push({ step, ...outcome })
  if (outcome.code !== 0 && step.fatal) {
    console.log(`\n[night-run] ${step.id} упал — дальше проверять нечего, прогон остановлен`)
    break
  }
}

const line = (aResult: { step: Step; code: number; ms: number; tail: string }): string =>
  `${aResult.code === 0 ? "OK  " : "FAIL"} ${aResult.step.id.padEnd(24)} ${String(Math.round(aResult.ms / 1000)).padStart(5)}s  ${aResult.tail}`

const summary = [
  `ночной прогон ${new Date().toISOString()}`,
  `профиль: ${profile}, шагов: ${results.length} из ${steps.length}`,
  ...results.map(line),
].join("\n")
await writeFile(join(runDir, "summary.txt"), `${summary}\n`)
console.log(`\n===== сводка =====\n${summary}\nартефакты: ${runDir}`)

const failed = results.filter((aResult) => aResult.code !== 0)
process.exit(failed.length === 0 ? 0 : 1)
