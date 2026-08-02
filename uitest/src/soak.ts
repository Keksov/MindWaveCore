// UF4.2 (UF-D9): soak-режим — серия фазз-прогонов (seed = базовый+i) + model-based прогон,
// сводный отчёт artifacts/soak-<ts>/summary.json. Ненулевой exit при любых находках/падениях.
// Запуск: node src/soak.ts [--seed=N] [--fuzz-runs=10] [--fuzz-duration=180] [--model-runs=10] [--skip-model]
// Ночной прогон (~60 мин): node src/soak.ts --fuzz-runs=15 --fuzz-duration=180 --model-runs=15
import { spawn } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")

function getArg(aName: string, aFallback: number): number {
  const raw = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=")[1]
  return raw === undefined ? aFallback : Number(raw)
}
const baseSeed = getArg("seed", Math.floor(Math.random() * 2 ** 31))
const fuzzRuns = getArg("fuzz-runs", 10)
const fuzzDuration = getArg("fuzz-duration", 180)
const modelRuns = getArg("model-runs", 10)
const skipModel = process.argv.includes("--skip-model")

interface RunResult {
  readonly type: "fuzz" | "model"
  readonly seed: number
  readonly exitCode: number
  readonly reportPath: string | null
  readonly summaryLine: string | null
}

/** Запускает дочерний скрипт, зеркалит вывод и выдёргивает строку итога с путём отчёта. */
function runChild(aScript: string, aArgs: string[]): Promise<{ exitCode: number; summaryLine: string | null }> {
  return new Promise((aResolve) => {
    const child = spawn(process.execPath, [join(uitestDir, "src", aScript), ...aArgs], { cwd: uitestDir })
    let summaryLine: string | null = null
    const onChunk = (aChunk: Buffer): void => {
      const text = aChunk.toString()
      process.stdout.write(text)
      for (const line of text.split("\n")) {
        if (line.includes("отчёт:")) {
          summaryLine = line.trim()
        }
      }
    }
    child.stdout.on("data", onChunk)
    child.stderr.on("data", onChunk)
    child.on("exit", (aCode) => aResolve({ exitCode: aCode ?? 1, summaryLine }))
  })
}

const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)
const soakDir = join(uitestDir, "artifacts", `soak-${stamp}`)
await mkdir(soakDir, { recursive: true })

const results: RunResult[] = []
const reportPathOf = (aLine: string | null): string | null => aLine?.split("отчёт:")[1]?.trim() ?? null

for (let i = 0; i < fuzzRuns; i += 1) {
  const seed = baseSeed + i
  console.log(`\n=== soak: fuzz ${i + 1}/${fuzzRuns} (seed=${seed}) ===`)
  const { exitCode, summaryLine } = await runChild("fuzz.ts", [`--seed=${seed}`, `--duration=${fuzzDuration}`])
  results.push({ type: "fuzz", seed, exitCode, reportPath: reportPathOf(summaryLine), summaryLine })
}

if (!skipModel) {
  const seed = baseSeed + fuzzRuns
  console.log(`\n=== soak: model-based (seed=${seed}, runs=${modelRuns}) ===`)
  const { exitCode, summaryLine } = await runChild("model-fuzz.ts", [`--seed=${seed}`, `--runs=${modelRuns}`])
  results.push({ type: "model", seed, exitCode, reportPath: reportPathOf(summaryLine), summaryLine })
}

const failed = results.filter((aRun) => aRun.exitCode !== 0)
const summary = {
  startedAt: stamp,
  baseSeed,
  fuzzRuns,
  fuzzDuration,
  modelRuns: skipModel ? 0 : modelRuns,
  totalRuns: results.length,
  failedRuns: failed.length,
  results,
}
await writeFile(join(soakDir, "summary.json"), JSON.stringify(summary, null, 2))

console.log(`\n[soak] прогонов: ${results.length}, с находками/падениями: ${failed.length}`)
for (const run of failed) {
  console.log(`[soak]   ${run.type} seed=${run.seed} exit=${run.exitCode} ${run.reportPath ?? ""}`)
}
console.log(`[soak] сводка: ${join(soakDir, "summary.json")}`)
process.exit(failed.length > 0 ? 1 : 0)
