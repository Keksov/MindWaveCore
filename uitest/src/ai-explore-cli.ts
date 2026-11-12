// UF4.6 (UF-D12): AI-слой через ЗАЛОГИНЕННЫЙ Claude Code CLI — без ANTHROPIC_API_KEY.
// Поднимает MCP-мост (src/mcp-browser.ts, владеет песочницей и браузером) и отдаёт его агенту
// `claude -p`. Модель по умолчанию — sonnet (решение владельца UF-D10).
// Запуск: node src/ai-explore-cli.ts [--model=sonnet] [--turns=40]
import { spawn } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")

const getArg = (aName: string): string | undefined =>
  process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")
const model = getArg("model") ?? "sonnet"
const maxTurns = Number(getArg("turns") ?? 40)

const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)
const runDir = join(uitestDir, "artifacts", `ai-cli-${stamp}`)
await mkdir(runDir, { recursive: true })

const mcpConfig = {
  mcpServers: {
    uitest: {
      command: process.execPath,
      args: [join(uitestDir, "src", "mcp-browser.ts")],
      env: { UITEST_ARTIFACT_DIR: runDir },
    },
  },
}
const mcpConfigPath = join(runDir, "mcp-config.json")
await writeFile(mcpConfigPath, JSON.stringify(mcpConfig, null, 2))

const PROMPT = `Ты — исследовательский QA-агент приложения MindWave (аудио-редактор бинауральных ритмов).
Приложение уже открыто в браузере через инструменты MCP-сервера uitest: вкладки НАСТРОЙКИ/МОНИТОРИНГ/
АУДИО/ЛОГ/АРХИВ, на вкладке АУДИО — дорожки с кривыми частот, волна, спектр и панели («Параметры точки»,
«Журнал операций», «Параметры дорожек», «Редактор трека» с таблицей точек). Тестовый файл уже загружен,
данные в песочнице — можно свободно править и ломать.

Твоя задача — искать ОШИБКИ ПО СМЫСЛУ, которые не ловит автоматика: кнопка не сделала ничего; панель
показывает устаревшие данные; значение после правки/отмены не то, что ожидается; элементы наезжают друг
на друга; действие необратимо без предупреждения.

Правила:
- Начни с mcp__uitest__screenshot и осмотрись.
- После КАЖДОГО действия делай screenshot и сравнивай ожидание с реальностью.
- Комбинируй логичные сценарии (правка точки в таблице → Ctrl+Z → Ctrl+Y; открытие/закрытие панелей;
  переключение вкладок туда-обратно) с нелогичными (двойные клики, мусор в числовых полях, быстрые серии).
- Заметил аномалию — попробуй воспроизвести ещё раз, затем вызови mcp__uitest__report_finding.
- НЕ кликай пункт меню «Выход»/«Exit» — не закрывай приложение.
- Координаты клика — пиксели скриншота 1600x900, один к одному.
- Бюджет ходов ОГРАНИЧЕН (${maxTurns}). Не откладывай: вызывай report_finding сразу, как подтвердил
  аномалию, и оставь несколько ходов на финальный итог — что проверил и что нашёл.`

console.log(`[ai-cli] модель: ${model}, лимит ходов: ${maxTurns}`)
console.log(`[ai-cli] артефакты: ${runDir}`)

// Промпт идёт СТРОГО через stdin: многострочный аргумент на Windows режется шеллом на первом
// переносе/пробеле (проверено — агент получил одно слово).
const args = [
  "-p",
  "--model", model,
  "--mcp-config", mcpConfigPath,
  "--allowedTools",
  "mcp__uitest__screenshot,mcp__uitest__click,mcp__uitest__type_text,mcp__uitest__press,mcp__uitest__wait,mcp__uitest__report_finding",
  "--max-turns", String(maxTurns),
  "--permission-mode", "acceptEdits",
]

const exitCode = await new Promise<number>((aResolve) => {
  // shell:true — `claude` на Windows это .cmd-обёртка.
  const child = spawn("claude", args, { cwd: uitestDir, shell: true, stdio: ["pipe", "pipe", "pipe"] })
  child.stdin.write(PROMPT)
  child.stdin.end()
  const chunks: string[] = []
  child.stdout.on("data", (aChunk: Buffer) => {
    const text = aChunk.toString()
    chunks.push(text)
    process.stdout.write(text)
  })
  child.stderr.on("data", (aChunk: Buffer) => process.stderr.write(aChunk.toString()))
  child.on("exit", (aCode) => {
    void writeFile(join(runDir, "agent-output.txt"), chunks.join("")).then(() => aResolve(aCode ?? 1))
  })
})

const findings = await readFile(join(runDir, "findings.jsonl"), "utf8")
  .then((aRaw) => aRaw.split("\n").filter((aLine) => aLine.trim() !== "").map((aLine) => JSON.parse(aLine) as unknown))
  .catch(() => [])

await writeFile(
  join(runDir, "report.json"),
  JSON.stringify({ model, maxTurns, startedAt: stamp, agentExitCode: exitCode, findingCount: findings.length, findings }, null, 2),
)
console.log(`\n[ai-cli] находок: ${findings.length}; отчёт: ${join(runDir, "report.json")}`)
process.exit(findings.length > 0 ? 1 : 0)
