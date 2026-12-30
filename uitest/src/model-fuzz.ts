// UF2.1 (UF-D6): слой 2 — model-based тестирование fast-check поверх Playwright.
// Команды = атомарные действия пользователя; после каждой проверяются инварианты (консоль чиста,
// страница жива, реальное состояние панелей = модель). При падении fast-check МИНИМИЗИРУЕТ
// последовательность команд до кратчайшего репро — это главное преимущество перед голым рандомом.
// Запуск: node src/model-fuzz.ts [--seed=N] [--runs=N] [--headed] [--selftest]
// Команды: панельные тумблеры TracksPanel, вкладки шелла, и (UF4.1, UF-D8) правки baseFreq точки
// через таблицу «Редактор трека» с undo/redo — модель ведёт ожидаемое значение и стеки, реальное
// значение ячейки сверяется после каждой команды (инвариант журнала: отмена возвращает прежнее
// значение, повтор — возвращает правку).
import { copyFile, mkdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import fc from "fast-check"
import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { isBusySaveConsoleError, watchBusySaves } from "./busy-save-watch.ts"
import { startSandboxServer } from "./sandbox.ts"
import { viewKeyPrefix } from "./hosts.ts"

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

/** UF4.1: безопасные целые значения baseFreq (квантование JF1.1 целых не трогает). */
const EDIT_VALUES = [120, 180, 240, 310, 420] as const

// F-0113: в конце часового soak (три рендера Gnaural.exe подряд, append журнала 4.4 с вместо 20 мс)
// клик по вкладке не дождался актуабельности за 5 с, а маршрут — за фиксированные 300 мс; под
// искусственной нагрузкой воспроизведено, без неё сид зелёный 15/15. Ожидания — условием, потолки —
// с запасом на нагрузку: на зелёном прогоне они не стоят ничего.
/** Потолок ожидания действий Playwright (актуабельность клика, поле, атрибут). */
const ACTION_TIMEOUT_MS = 30_000
/** Потолок опроса реального состояния до совпадения с моделью. */
const POLL_CEILING_MS = 10_000

interface Model {
  route: string
  panels: Record<PanelIcon, boolean>
  /** UF4.1 (UF-D8): ожидаемое значение baseFreq целевой точки + стеки undo/redo. */
  editValue: number
  undoStack: number[]
  redoStack: number[]
}

interface Real {
  page: Page
  errors: string[]
  /** Адрес целевой строки таблицы «Редактор трека»: `voiceId:pointIndex`. */
  targetRow: string
  /** UF4.1 verify: --selftest намеренно ломает модель значения при EditPoint. */
  selftest: boolean
}

// [aria-expanded] отличает панельные тумблеры тулбара от одноимённых иконок внутри панелей
// (открытый «Редактор трека» содержит свою кнопку history — .first() без фильтра попадал в неё).
const panelButton = (aReal: Real, aIcon: PanelIcon) =>
  aReal.page.locator(`button[aria-expanded]:has(i:text-is("${aIcon}"))`).first()

const editCell = (aReal: Real) =>
  aReal.page.locator(`td[data-step-field="baseFreq"][data-step-row="${aReal.targetRow}"] input`).first()

/** Ctrl+Z/Ctrl+Y должны уходить оконному хоткею, а не полю ввода — снимаем фокус с input. */
async function blurActiveElement(aReal: Real): Promise<void> {
  await aReal.page.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) {
      active.blur()
    }
  })
}

async function assertInvariants(aModel: Model, aReal: Real, aAfter: string): Promise<void> {
  if (aReal.page.isClosed()) {
    throw new Error(`страница закрылась после: ${aAfter}`)
  }
  if (aReal.errors.length > 0) {
    throw new Error(`ошибки страницы после «${aAfter}»: ${aReal.errors.join(" | ")}`)
  }
  const hash = await pollUntil(
    async () => new URL(aReal.page.url()).hash || "#/",
    (aHash) => aHash.startsWith(aModel.route),
    aReal,
  )
  if (!hash.startsWith(aModel.route)) {
    fail(`маршрут после «${aAfter}»: модель ${aModel.route}, реально ${hash}`)
  }
  if (aModel.route === "#/audio") {
    // Реальное состояние поллим до POLL_CEILING_MS: Vue-патчи и реконсиляция после undo асинхронны (под
    // нагрузкой прод-сборка отвечает не мгновенно) — обычная задержка не баг; устойчивое
    // расхождение — баг.
    for (const icon of PANEL_ICONS) {
      const expanded = await pollUntil(
        async () => (await panelButton(aReal, icon).getAttribute("aria-expanded", { timeout: ACTION_TIMEOUT_MS })) === "true",
        (aShown) => aShown === aModel.panels[icon],
        aReal,
      )
      if (expanded !== aModel.panels[icon]) {
        fail(`панель ${icon} после «${aAfter}»: модель ${aModel.panels[icon]}, реально ${expanded}`)
      }
    }
    // UF4.1: значение целевой ячейки = модель (инвариант журнала: undo/redo ходят по значениям).
    const shown = await pollUntil(
      async () => Number(await editCell(aReal).inputValue({ timeout: ACTION_TIMEOUT_MS })),
      (aValue) => aValue === aModel.editValue,
      aReal,
    )
    if (shown !== aModel.editValue) {
      fail(`baseFreq точки ${aReal.targetRow} после «${aAfter}»: модель ${aModel.editValue}, реально ${shown}`)
    }
  }
}

/** Перечитывает реальное состояние до совпадения с ожиданием, максимум POLL_CEILING_MS; возвращает последнее. */
async function pollUntil<T>(aRead: () => Promise<T>, aMatches: (aValue: T) => boolean, aReal: Real): Promise<T> {
  const deadline = Date.now() + POLL_CEILING_MS
  for (;;) {
    const value = await aRead()
    if (aMatches(value) || Date.now() >= deadline) {
      return value
    }
    await aReal.page.waitForTimeout(150)
  }
}

/** Текст последних расхождений — fast-check не включает его в свой отчёт, копим сами. */
const invariantFailures: string[] = []
function fail(aMessage: string): never {
  invariantFailures.push(aMessage)
  console.log(`[invariant] ${aMessage}`)
  throw new Error(aMessage)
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
    await panelButton(aReal, this.icon).click({ timeout: ACTION_TIMEOUT_MS })
    aModel.panels[this.icon] = !aModel.panels[this.icon]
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
    await aReal.page.getByRole("tab", { name: this.tab.label }).click({ timeout: ACTION_TIMEOUT_MS })
    aModel.route = this.tab.hash
    // Смену маршрута ждёт сверка маршрута в assertInvariants (опрос), а не фиксированная пауза.
    await assertInvariants(aModel, aReal, this.toString())
  }
  public toString(): string {
    return `SwitchTab(${this.tab.label})`
  }
}

/** UF4.1: правка baseFreq целевой точки через input таблицы (blur+Enter = commitRowNow → журнал). */
class EditPointCommand implements Command {
  private readonly value: number
  public constructor(aValue: number) {
    this.value = aValue
  }
  public check(aModel: Model): boolean {
    // Правка тем же значением — no-op, журнал её отбрасывает (edit-unification); не генерируем.
    return aModel.route === "#/audio" && aModel.editValue !== this.value
  }
  public async run(aModel: Model, aReal: Real): Promise<void> {
    const cell = editCell(aReal)
    await cell.fill(String(this.value), { timeout: ACTION_TIMEOUT_MS })
    await cell.press("Enter")
    // Селфтест UF4.1: модель значения нарочно не обновляем — инвариант обязан упасть,
    // а fast-check — свести последовательность к одной команде правки.
    if (!aReal.selftest) {
      aModel.undoStack.push(aModel.editValue)
      aModel.editValue = this.value
      aModel.redoStack = []
    }
    await aReal.page.waitForTimeout(400)
    await blurActiveElement(aReal)
    await assertInvariants(aModel, aReal, this.toString())
  }
  public toString(): string {
    return `EditPoint(${this.value})`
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
    await blurActiveElement(aReal)
    await aReal.page.keyboard.press(this.redo ? "ControlOrMeta+y" : "ControlOrMeta+z")
    // Модель журнала по значениям: undo возвращает прежнее значение, redo — отменённую правку;
    // при пустом стеке команда — no-op по данным.
    if (this.redo) {
      const next = aModel.redoStack.pop()
      if (next !== undefined) {
        aModel.undoStack.push(aModel.editValue)
        aModel.editValue = next
      }
    } else {
      const previous = aModel.undoStack.pop()
      if (previous !== undefined) {
        aModel.redoStack.push(aModel.editValue)
        aModel.editValue = previous
      }
    }
    await aReal.page.waitForTimeout(400)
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

  // Журнал undo персистентен per-файл (journal-first: история живёт в project store сервера и
  // переживает перезапуски) — каждому прогону свойства нужен СВОЙ файл, иначе Ctrl+Z первого же
  // прогона отменяет правки предыдущего. Копируем фикстуру под уникальным именем.
  let runCounter = 0
  const freshFixture = async (): Promise<string> => {
    runCounter += 1
    const target = join(dirname(fixture), `points-run${runCounter}.gnaural`)
    await copyFile(fixture, target)
    return target
  }

  const commandArbs = [
    ...PANEL_ICONS.map((aIcon) => fc.constant<Command>(new TogglePanelCommand(aIcon))),
    ...SHELL_TABS.map((aTab) => fc.constant<Command>(new SwitchTabCommand(aTab))),
    ...EDIT_VALUES.map((aValue) => fc.constant<Command>(new EditPointCommand(aValue))),
    fc.constant<Command>(new UndoRedoCommand(false)),
    fc.constant<Command>(new UndoRedoCommand(true)),
  ]

  await fc.assert(
    fc.asyncProperty(fc.commands(commandArbs, { size: "+1" }), async (aCommands) => {
      const context = await browser!.newContext({ viewport: { width: 1600, height: 900 } })
      // Плавающие панели по умолчанию открываются ПОВЕРХ тулбара TracksPanel (rect 140,90,900x600) —
      // перекрытый тумблер не кликается (и пользователем тоже: он бы передвинул окно). Рассаживаем
      // окна persisted-прямоугольниками по непересекающимся зонам ниже тулбара до загрузки страницы.
      await context.addInitScript((aKeyPrefix: string) => {
        const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
          "track-editor": { x: 20, y: 190, w: 760, h: 660 },
          "undo-journal": { x: 800, y: 190, w: 380, h: 460 },
          "point-inspector": { x: 1190, y: 190, w: 390, h: 460 },
          "track-list": { x: 800, y: 660, w: 380, h: 200 },
        }
        for (const [panelId, rect] of Object.entries(floats)) {
          localStorage.setItem(`${aKeyPrefix}panel-${panelId}-mode`, "floating")
          localStorage.setItem(`${aKeyPrefix}panel-${panelId}-float`, JSON.stringify(rect))
        }
      }, viewKeyPrefix())
      const page = await context.newPage()
      const real: Real = { page, errors: [], targetRow: "", selftest: args.selftest }
      page.on("pageerror", (aError) => real.errors.push(`pageerror: ${String(aError)}`))
      page.on("console", (aMessage) => {
        if (aMessage.type() === "error" && !aMessage.text().startsWith("Failed to load resource") && !isBusySaveConsoleError(aMessage.text())) {
          real.errors.push(`console.error: ${aMessage.text()}`)
        }
      })
      // F-0175: занятый файл страница записывает повтором сама; ошибка — правка, которая так и не записалась.
      const busySaves = watchBusySaves(page)
      page.on("response", (aResponse) => void busySaves.take(aResponse))
      // F-0113: ошибка подготовки страницы роняет свойство (контрпример `[]`) молча — печатаем и её.
      let stage = "setup"
      try {
        await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
        await page.waitForTimeout(1000)
        await preloadFixture(page, await freshFixture())
        await page.waitForTimeout(1500)

        // UF4.1: открываем «Редактор трека» первой дорожки и берём первую строку как цель правок.
        await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: ACTION_TIMEOUT_MS })
        const firstCell = page.locator('td[data-step-field="baseFreq"][data-step-row]').first()
        const targetRow = await firstCell.getAttribute("data-step-row", { timeout: ACTION_TIMEOUT_MS })
        if (targetRow === null) {
          throw new Error("таблица «Редактор трека» не открылась (нет data-step-row)")
        }
        real.targetRow = targetRow

        const model: Model = {
          route: "#/audio",
          panels: { tune: false, history: false, queue_music: false },
          editValue: Number(await editCell(real).inputValue({ timeout: ACTION_TIMEOUT_MS })),
          undoStack: [],
          redoStack: [],
        }
        for (const icon of PANEL_ICONS) {
          model.panels[icon] = (await panelButton(real, icon).getAttribute("aria-expanded", { timeout: ACTION_TIMEOUT_MS })) === "true"
        }

        stage = "command"
        await fc.asyncModelRun(() => ({ model, real }), aCommands)
        const stuck = await busySaves.settle()
        if (stuck.length > 0) throw new Error(stuck.join(" | "))
      } catch (error) {
        // fast-check в отчёте прячет текст исключения — дублируем его в консоль/отчёт сами.
        // F-0113: 4 строк мало — причина ожидания клика (перекрытие, «not stable») стоит в call log ниже.
        const message = String(error instanceof Error ? error.message : error).split("\n").slice(0, 14).join(" | ")
        if (!invariantFailures.includes(message)) {
          invariantFailures.push(message)
        }
        console.log(`[${stage}-error] ${message}`)
        throw error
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

const report = { seed: args.seed, runs: args.runs, selftest: args.selftest, startedAt: stamp, ok: failure === null, failure, invariantFailures }
await writeFile(join(runDir, "report.json"), JSON.stringify(report, null, 2))
console.log(`\n[model-fuzz] seed=${args.seed} ${failure === null ? "OK" : "FAILURE"}; отчёт: ${join(runDir, "report.json")}`)
process.exit(failure === null ? 0 : 1)
