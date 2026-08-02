// UF2.1 (UF-D6): слой 2 — model-based тестирование fast-check поверх Playwright.
// Команды = атомарные действия пользователя; после каждой проверяются инварианты (консоль чиста,
// страница жива, реальное состояние панелей = модель). При падении fast-check МИНИМИЗИРУЕТ
// последовательность команд до кратчайшего репро — это главное преимущество перед голым рандомом.
// Запуск: node src/model-fuzz.ts [--seed=N] [--runs=N] [--headed] [--selftest]
// Скелет: панельные тумблеры TracksPanel + вкладки шелла + undo/redo. Расширение набора команд
// (правки точек/голосов, инварианты журнала) — после приёмки на PAUSE UF3.
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import fc from "fast-check"
import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")

function parseArgs(): { seed: number; runs: number; headed: boolean; selftest: boolean } {
  const get = (aName: string): string | undefined =>
    process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")
  return {
    seed: Number(get("seed") ?? Math.floor(Math.random() * 2 ** 31)),
    runs: Number(get("runs") ?? 5),
    headed: process.argv.includes("--headed"),
    selftest: process.argv.includes("--selftest"),
  }
}
const args = parseArgs()

// --- Модель -------------------------------------------------------------------------------------

/** Тумблеры панелей TracksPanel: иконка кнопки — стабильный хук, aria-expanded — реальное состояние. */
const PANEL_ICONS = ["tune", "history", "queue_music"] as const
type PanelIcon = (typeof PANEL_ICONS)[number]

const SHELL_TABS = [
  { label: "АУДИО", hash: "#/audio" },
  { label: "ЛОГ", hash: "#/log" },
  { label: "АРХИВ", hash: "#/archive" },
  { label: "НАСТРОЙКИ", hash: "#/settings" },
] as const

interface Model {
  route: string
  panels: Record<PanelIcon, boolean>
}

interface Real {
  page: Page
  errors: string[]
  /** UF2.1 verify: --selftest намеренно ломает модель тумблера «Журнал операций». */
  selftest: boolean
}

const panelButton = (aReal: Real, aIcon: PanelIcon) =>
  aReal.page.locator(`button:has(i:text-is("${aIcon}"))`).first()

async function assertInvariants(aModel: Model, aReal: Real, aAfter: string): Promise<void> {
  if (aReal.page.isClosed()) {
    throw new Error(`страница закрылась после: ${aAfter}`)
  }
  if (aReal.errors.length > 0) {
    throw new Error(`ошибки страницы после «${aAfter}»: ${aReal.errors.join(" | ")}`)
  }
  const hash = new URL(aReal.page.url()).hash || "#/"
  if (!hash.startsWith(aModel.route)) {
    throw new Error(`маршрут после «${aAfter}»: модель ${aModel.route}, реально ${hash}`)
  }
  if (aModel.route === "#/audio") {
    for (const icon of PANEL_ICONS) {
      const expanded = (await panelButton(aReal, icon).getAttribute("aria-expanded", { timeout: 5000 })) === "true"
      if (expanded !== aModel.panels[icon]) {
        throw new Error(`панель ${icon} после «${aAfter}»: модель ${aModel.panels[icon]}, реально ${expanded}`)
      }
    }
  }
}

// --- Команды ------------------------------------------------------------------------------------

type Command = fc.AsyncCommand<Model, Real>

class TogglePanelCommand implements Command {
  private readonly icon: PanelIcon
  public constructor(aIcon: PanelIcon) {
    this.icon = aIcon
  }
  public check(aModel: Model): boolean {
    return aModel.route === "#/audio"
  }
  public async run(aModel: Model, aReal: Real): Promise<void> {
    await panelButton(aReal, this.icon).click({ timeout: 5000 })
    // Селфтест UF2.1: «Журнал операций» нарочно не отражаем в модели — инвариант обязан упасть,
    // а fast-check — свести последовательность к одной этой команде.
    if (!(aReal.selftest && this.icon === "history")) {
      aModel.panels[this.icon] = !aModel.panels[this.icon]
    }
    await aReal.page.waitForTimeout(200)
    await assertInvariants(aModel, aReal, this.toString())
  }
  public toString(): string {
    return `TogglePanel(${this.icon})`
  }
}

class SwitchTabCommand implements Command {
  private readonly tab: (typeof SHELL_TABS)[number]
  public constructor(aTab: (typeof SHELL_TABS)[number]) {
    this.tab = aTab
  }
  public check(aModel: Model): boolean {
    return aModel.route !== this.tab.hash
  }
  public async run(aModel: Model, aReal: Real): Promise<void> {
    await aReal.page.getByRole("tab", { name: this.tab.label }).click({ timeout: 5000 })
    aModel.route = this.tab.hash
    await aReal.page.waitForTimeout(300)
    await assertInvariants(aModel, aReal, this.toString())
  }
  public toString(): string {
    return `SwitchTab(${this.tab.label})`
  }
}

class UndoRedoCommand implements Command {
  private readonly redo: boolean
  public constructor(aRedo: boolean) {
    this.redo = aRedo
  }
  public check(aModel: Model): boolean {
    return aModel.route === "#/audio"
  }
  public async run(aModel: Model, aReal: Real): Promise<void> {
    // Без команд правки undo/redo — no-op по данным; инвариант «ничего не падает» всё равно ценен.
    await aReal.page.keyboard.press(this.redo ? "Control+y" : "Control+z")
    await aReal.page.waitForTimeout(150)
    await assertInvariants(aModel, aReal, this.toString())
  }
  public toString(): string {
    return this.redo ? "Redo" : "Undo"
  }
}

// --- Прогон -------------------------------------------------------------------------------------

const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)
const runDir = join(uitestDir, "artifacts", `model-${stamp}-seed${args.seed}`)
await mkdir(runDir, { recursive: true })

const sandbox = await startSandboxServer()
let browser: Browser | null = null
let failure: string | null = null
try {
  browser = await chromium.launch({ headless: !args.headed })
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) {
    throw new Error("нет фикстур в песочнице")
  }

  const commandArbs = [
    ...PANEL_ICONS.map((aIcon) => fc.constant<Command>(new TogglePanelCommand(aIcon))),
    ...SHELL_TABS.map((aTab) => fc.constant<Command>(new SwitchTabCommand(aTab))),
    fc.constant<Command>(new UndoRedoCommand(false)),
    fc.constant<Command>(new UndoRedoCommand(true)),
  ]

  await fc.assert(
    fc.asyncProperty(fc.commands(commandArbs, { size: "+1" }), async (aCommands) => {
      const context = await browser!.newContext({ viewport: { width: 1600, height: 900 } })
      const page = await context.newPage()
      const real: Real = { page, errors: [], selftest: args.selftest }
      page.on("pageerror", (aError) => real.errors.push(`pageerror: ${String(aError)}`))
      page.on("console", (aMessage) => {
        if (aMessage.type() === "error" && !aMessage.text().startsWith("Failed to load resource")) {
          real.errors.push(`console.error: ${aMessage.text()}`)
        }
      })
      try {
        await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
        await page.waitForTimeout(1000)
        await preloadFixture(page, fixture)
        await page.waitForTimeout(1500)

        const model: Model = { route: "#/audio", panels: { tune: false, history: false, queue_music: false } }
        for (const icon of PANEL_ICONS) {
          model.panels[icon] = (await panelButton(real, icon).getAttribute("aria-expanded", { timeout: 5000 })) === "true"
        }

        await fc.asyncModelRun(() => ({ model, real }), aCommands)
      } finally {
        await context.close()
      }
    }),
    { seed: args.seed, numRuns: args.runs, verbose: 2 },
  )
} catch (error) {
  failure = String(error instanceof Error ? error.message : error)
  console.error(failure)
} finally {
  await browser?.close().catch(() => {})
  await sandbox.stop()
}

const report = { seed: args.seed, runs: args.runs, selftest: args.selftest, startedAt: stamp, ok: failure === null, failure }
await writeFile(join(runDir, "report.json"), JSON.stringify(report, null, 2))
console.log(`\n[model-fuzz] seed=${args.seed} ${failure === null ? "OK" : "FAILURE"}; отчёт: ${join(runDir, "report.json")}`)
process.exit(failure === null ? 0 : 1)
