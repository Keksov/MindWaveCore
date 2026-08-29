// VWG4.1: полоса warn-сборки — единственное место, где ворота console-gate.ts реально стерегут.
//
// Зачем отдельный прогон, а не флаг у существующих тестов. Предупреждения Vue живут ТОЛЬКО в
// сборке с MW_VUE_WARN=1 (их вырезает process.env.NODE_ENV), а server/public — общий: его читают
// ВСЕ прогоны, включая чужие сессии. Значит полоса обязана собрать warn-сборку, отработать и
// ВЕРНУТЬ прод-сборку на место, что бы ни случилось. Возврат стоит в finally и проверяется по
// метке __MW_WARN_BUILD__ в index.html — оставленный дев-бандл тихо меняет то, что видят другие.
//
// По этой же причине полосу НЕЛЬЗЯ гонять параллельно с чем бы то ни было: она пересобирает общий
// бандл под ногами у соседей.
//
// Запуск: node src/warn-lane.ts   (раннер node, не bun)
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const uiDir = resolve(uitestDir, "..", "ui")
const indexHtmlPath = resolve(uitestDir, "..", "server", "public", "index.html")

/** Сценарии полосы. Порядок значения не имеет, каждый — отдельный процесс со своими воротами.
 *  scenario-file-open-dialog.ts добавлен 2026-08-29: владелец увидел глазами предупреждение от
 *  FileOpenDialog → PanelWindow, которое полоса не ловила — диалог не входил в покрытие. */
const SCENARIOS = ["probe-track-editor-parity.ts", "scenario-voice-state-visible.ts", "scenario-file-open-dialog.ts"]

function run(aCommand: string, aArgs: readonly string[], aCwd: string, aEnv: NodeJS.ProcessEnv = {}): Promise<number> {
  return new Promise((aResolve) => {
    const child = spawn(aCommand, [...aArgs], {
      cwd: aCwd,
      env: { ...process.env, ...aEnv },
      stdio: "inherit",
      shell: process.platform === "win32",
    })
    child.on("exit", (aCode) => aResolve(aCode ?? 1))
  })
}

const buildUi = (aWarn: boolean): Promise<number> =>
  run("bun", ["run", "build"], uiDir, { MW_VUE_WARN: aWarn ? "1" : "" })

const servedIsWarnBuild = (): boolean => readFileSync(indexHtmlPath, "utf8").includes("__MW_WARN_BUILD__")

const say = (aText: string): void => console.log(`[warn-lane] ${aText}`)

let failures = 0
const startedAt = Date.now()

try {
  say("собираю warn-сборку (MW_VUE_WARN=1)…")
  if (await buildUi(true) !== 0) {
    throw new Error("сборка warn-сборки не удалась")
  }
  if (!servedIsWarnBuild()) {
    // Молчание ворот на прод-сборке законно, но полоса, ТИХО прошедшая по прод-сборке, —
    // это ровно тот замок, который не может упасть (VWG-D1). Лучше упасть здесь.
    throw new Error("собрана сборка БЕЗ метки __MW_WARN_BUILD__ — стеречь было бы нечего")
  }
  say(`warn-сборка на месте, сценариев ${SCENARIOS.length}`)

  for (const scenario of SCENARIOS) {
    say(`--- ${scenario}`)
    const code = await run("node", [join("src", scenario)], uitestDir)
    if (code !== 0) {
      failures += 1
      say(`${scenario}: КОД ${code}`)
    }
  }
} finally {
  say("возвращаю прод-сборку…")
  const restored = await buildUi(false)
  if (restored !== 0 || servedIsWarnBuild()) {
    // Худший исход: в общем server/public остался дев-бандл. Кричим и падаем.
    say("ПРОД-СБОРКА НЕ ВОССТАНОВЛЕНА — в server/public остался дев-бандл, соберите вручную: cd MindWaveCore/ui && bun run build")
    failures += 1
  } else {
    say("прод-сборка восстановлена и проверена")
  }
}

const seconds = Math.round((Date.now() - startedAt) / 1000)
say(failures === 0 ? `полоса зелёная, ${seconds} c` : `полоса КРАСНАЯ: ${failures} сбоев, ${seconds} c`)
process.exitCode = failures === 0 ? 0 : 1
