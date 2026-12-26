// Замок F-0177 (план docs/spectrum-reconfigure-race, шаг SRR2.1, гвард QA-I84): смена параметров спектра, сделанная, пока
// график ещё грузится, не оставляет запросов к удалённому анализу — отказа «no active analysis» нет ни в сокете, ни
// текстом поверх графика.
//
// Дефект: `spectrogram:reconfigure` даёт анализу новый номер, прежний сервер удаляет. Отказ получали двое: сам график
// (неотправленные плитки в общей очереди страницы уходили с прежним номером) и мини-карта (она делит анализ с первым
// каналом «Общего спектра», а переоткрывается на 150 мс позже него).
//
// Гонка здесь ПОСТОЯННАЯ, а не случайная: ответы сервера о спектре идут через заслонку в сокете страницы
// (`page.routeWebSocket`). Заслонка закрыта — в полёте потолок плиток, остальные заведомо стоят в очереди; в этот момент
// и меняется «Окно». Порядок ответов заслонка не меняет.
//
// Раунды, каждый на своей странице и своём файле (свои «Параметры» в localStorage, окно анализа по умолчанию):
//   [1] контроль: приближение ×2 при закрытой заслонке, без смены параметров — отказов нет. Здесь же мерится очередь:
//       сколько плиток ушло уже после открытия заслонки. Приближение — пункт меню графика, один вид за один жест (колесо
//       давало череду видов, и последний мог просить одну плитку): следующие раунды стоят на тех же трёх плитках, значит
//       и очередь за ними та же;
//   [2] то же приближение, и «Окно» → 16384, пока очередь стоит: отказов 0, текста на графиках нет, график перерисован;
//   [3] две смены подряд: 16384, и сразу, как пошли плитки нового анализа, 4096 — то же, и график считан с 4096;
//   [4] мини-карта просит плитки после смены параметров и до своего переоткрытия: отказов 0.
// Раунд без своего предусловия (пустая очередь, мини-карта ничего не спросила) — КРАСНЫЙ: иначе он был бы зелёным сам собой.
//
// На прежнем use-spectrogram.ts красные [2], [3] и [4], на прежнем spectrogram-session.ts — только [4]; [1] зелёный и там.
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-reconfigure-race.ts [--headed]
import { writeFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium, type Page, type WebSocketRoute } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { check, finish, frameDrawn, gnauralXml, info, newRunMark, waitUntil } from "./et-scenario-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3490)
const NO_ANALYSIS = "no active analysis"
/** Потолок плиток в полёте на страницу — TILE_INFLIGHT_CAP в GnauralCore/ui/composables/use-spectrogram.ts. */
const INFLIGHT_CAP = 3
const QUIET_MS = 1200
const CEILING_MS = 60_000

interface SpecMessage {
  readonly type: string
  readonly requestId: string
  readonly analysisId?: string
  readonly window?: number
  readonly timeStartSec?: number
  readonly zoom?: number
  readonly viewBinCount?: number
  readonly error?: string
  readonly analysis?: { readonly analysisId: string; readonly windowSize: number }
}
interface Frame {
  readonly at: number
  readonly out: boolean
  readonly m: SpecMessage
}

/** Сокет страницы: все кадры спектра и заслонка на ответы сервера. */
class Wire {
  readonly frames: Frame[] = []
  private held: string[] | null = null
  /** Сколько ещё ответов на смену параметров пропустить, прежде чем заслонка закроется сама. */
  private changesToPass = 0
  private route: WebSocketRoute | null = null

  async attach(aPage: Page): Promise<void> {
    await aPage.routeWebSocket(/\/ws\/ui/u, (aRoute) => {
      const server = aRoute.connectToServer()
      this.route = aRoute
      aRoute.onMessage((aMessage) => {
        this.note(true, String(aMessage))
        server.send(aMessage)
      })
      server.onMessage((aMessage) => {
        const text = String(aMessage)
        // Отказ виден здесь — до заслонки: он случился на сервере, когда бы страница о нём ни узнала.
        if (!this.note(false, text)) aRoute.send(aMessage)
        else if (this.held !== null) this.held.push(text)
        else this.pass(text)
      })
    })
  }

  private note(aOut: boolean, aText: string): boolean {
    if (!aText.includes('"spectrogram:')) return false
    this.frames.push({ at: Date.now(), out: aOut, m: JSON.parse(aText) as SpecMessage })
    return true
  }

  hold(): void {
    this.held ??= []
  }

  release(): void {
    const held = this.held ?? []
    this.held = null
    for (const text of held) this.pass(text)
  }

  /** Пропустить ответы по aCount-й ответ на смену параметров включительно — следующий уже за заслонкой. */
  releaseThroughChanges(aCount: number): void {
    this.changesToPass = aCount
    this.release()
  }

  private pass(aText: string): void {
    if (this.held !== null) {
      this.held.push(aText)
      return
    }
    this.route?.send(aText)
    if (this.changesToPass > 0 && (JSON.parse(aText) as SpecMessage).type === "spectrogram:reconfigured") {
      this.changesToPass -= 1
      if (this.changesToPass === 0) this.held = []
    }
  }

  /** Последние кадры — для разбора сорванного прогона. */
  tail(aCount: number): string {
    const start = this.frames.at(-aCount)?.at ?? this.frames[0]?.at ?? 0
    return this.frames.slice(-aCount).map((aFrame) => {
      const id = aFrame.m.analysisId ?? aFrame.m.analysis?.analysisId ?? ""
      return `    +${aFrame.at - start} ${aFrame.out ? ">" : "<"} ${aFrame.m.type.slice("spectrogram:".length)} #${aFrame.m.requestId.split("-").at(-1)} ${id.slice(0, 6)} ${aFrame.m.viewBinCount ?? ""}`
    }).join("\n")
  }

  sent(aType: string, aFrom = 0): Frame[] {
    return this.frames.slice(aFrom).filter((aFrame) => aFrame.out && aFrame.m.type === aType)
  }

  /** Плитки, на которые страница ещё не получила ответа (ответ за заслонкой — не получен). */
  waitingTiles(): number {
    const answered = new Set(this.frames.filter((aFrame) => !aFrame.out).map((aFrame) => aFrame.m.requestId))
    const held = new Set((this.held ?? []).map((aText) => (JSON.parse(aText) as SpecMessage).requestId))
    return this.sent("spectrogram:get-tile").filter((aFrame) => !answered.has(aFrame.m.requestId) || held.has(aFrame.m.requestId)).length
  }

  refusals(): string[] {
    const asked = new Map(this.frames.filter((aFrame) => aFrame.out).map((aFrame) => [aFrame.m.requestId, aFrame.m]))
    return this.frames
      .filter((aFrame) => !aFrame.out && aFrame.m.type === "spectrogram:error" && (aFrame.m.error ?? "").includes(NO_ANALYSIS))
      .map((aFrame) => {
        const ask = asked.get(aFrame.m.requestId)
        return `${ask?.type.slice("spectrogram:".length) ?? "?"}${ask?.viewBinCount === undefined ? "" : ` высотой ${ask.viewBinCount}`}`
      })
  }

  async quiet(aWhat: string): Promise<void> {
    const settled = await waitUntil(
      async () => this.waitingTiles() === 0 && Date.now() - (this.frames.at(-1)?.at ?? 0) >= QUIET_MS,
      (aOk) => aOk, CEILING_MS, 50,
    )
    if (!settled.ok) throw new Error(`${aWhat}: сокет не затих, плиток без ответа ${this.waitingTiles()}`)
  }
}

const sandbox = await startSandboxServer({ port: PORT })
const browser = await chromium.launch({ headless: !headed })
const runMark = newRunMark()
/** Свой файл на раунд: проект помнит масштаб, и второй раунд на том же файле начинал бы с уже приближённого вида. */
const newFile = async (aRound: number): Promise<string> => {
  const name = `srr-${runMark}-${aRound}`
  const file = join(sandbox.filesDir, `${name}.gnaural`)
  await writeFile(file, gnauralXml(name, [
    { name: "a", entries: [[900, 201.3, 4], [900, 333.7, 6]] },
    { name: "b", entries: [[1800, 517.1, 5]] },
  ]), "utf8")
  return file
}

interface Graph {
  readonly page: Page
  readonly wire: Wire
  pick(aWindow: number): Promise<void>
  zoomTwice(): Promise<void>
  errorTexts(): Promise<string[]>
  picture(): Promise<string>
}

/** Страница с открытым файлом, нарисованным «Общим спектром» и раскрытыми «Параметрами» — в покое, заслонка открыта. */
let lastWire: Wire | null = null
const openGraph = async (aRound: number): Promise<Graph> => {
  const file = await newFile(aRound)
  const page = await browser.newPage({ viewport: { width: 2600, height: 1000 } })
  const wire = new Wire()
  lastWire = wire
  await wire.attach(page)
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await page.waitForTimeout(800)
  await preloadFixture(page, file)
  const drawn = await waitUntil(async () => await frameDrawn(page), (aOk) => aOk, CEILING_MS, 200)
  if (!drawn.ok) throw new Error("«Общий спектр» не нарисован")
  await page.locator('[data-focus-stop="overall:spectrum"] button.tracks-panel__gtrack-header-gear').first().click({ timeout: 20_000 })
  const panel = page.locator('[data-lane-panel-overall-form="spectrum"]')
  await panel.waitFor({ timeout: 15_000 })
  const label = page.locator(".spectrogram-fields__label", { hasText: /^Окно$/u })
  const field = panel.locator(".spectrogram-fields__field").filter({ has: label }).first()
  if (!(await field.isVisible())) {
    await panel.locator(".q-expansion-item--collapsed").filter({ has: label })
      .locator(".q-expansion-item__container > .q-item").first().click({ timeout: 15_000 })
    await field.waitFor({ state: "visible", timeout: 10_000 })
  }
  const canvas = page.locator('[data-track-kind="spectrogram"] canvas.spectrogram-view__canvas').first()
  await canvas.scrollIntoViewIfNeeded()
  await wire.quiet("открытие")
  return {
    page,
    wire,
    pick: async (aWindow) => {
      await field.locator(".q-select").click({ timeout: 15_000 })
      await page.locator(".q-menu .q-item").filter({ hasText: new RegExp(`^${aWindow}$`, "u") }).first().click({ timeout: 15_000 })
    },
    zoomTwice: async () => {
      await canvas.click({ button: "right", timeout: 15_000 })
      await page.locator(".spectrogram-view__zoom-presets button").filter({ hasText: /^×2$/u }).click({ timeout: 15_000 })
    },
    errorTexts: async () => await page.locator(".spectrogram-view__error").allInnerTexts(),
    picture: async () => await canvas.evaluate((aCanvas) => (aCanvas as HTMLCanvasElement).toDataURL()),
  }
}

/** Дождаться, пока страница упрётся в потолок плиток в полёте и перестанет слать. */
const waitStuck = async (aGraph: Graph): Promise<number> => {
  const mark = aGraph.wire.frames.length
  const stuck = await waitUntil(
    async () => aGraph.wire.waitingTiles() === INFLIGHT_CAP && Date.now() - (aGraph.wire.frames.at(-1)?.at ?? 0) >= 400,
    (aOk) => aOk, 15_000, 25,
  )
  if (!stuck.ok) throw new Error(`плиток в полёте ${aGraph.wire.waitingTiles()}, ждали ${INFLIGHT_CAP} (кадров с ожидания ${aGraph.wire.frames.length - mark})`)
  return aGraph.wire.waitingTiles()
}
const waitChangeSent = async (aGraph: Graph, aFrom: number, aWindow: number): Promise<Frame[]> => {
  const sent = await waitUntil(
    async () => aGraph.wire.sent("spectrogram:reconfigure", aFrom).filter((aFrame) => aFrame.m.window === aWindow),
    (aFrames) => aFrames.length >= 2, 15_000, 5,
  )
  if (!sent.ok) throw new Error(`смена окна на ${aWindow} не ушла по обоим каналам: ${sent.value.length}`)
  return sent.value
}
const checkClean = async (aRound: string, aGraph: Graph): Promise<void> => {
  const refusals = aGraph.wire.refusals()
  check(`${aRound} отказов «${NO_ANALYSIS}» нет`, refusals.length === 0, `${refusals.length}${refusals.length === 0 ? "" : `: ${refusals.join(", ")}`}`)
  const texts = await aGraph.errorTexts()
  check(`${aRound} текста ошибки на графиках нет`, texts.length === 0, JSON.stringify(texts))
}
/** Плитки «Общего спектра» (мини-карта просит низкие). */
const mainTiles = (aFrames: readonly Frame[]): Frame[] => aFrames.filter((aFrame) => (aFrame.m.viewBinCount ?? 0) > 128)
const spots = (aFrames: readonly Frame[]): string => aFrames.map((aFrame) => `${aFrame.m.zoom}@${aFrame.m.timeStartSec?.toFixed(1)}`).join(" ")
/** Окна последней смены по обоим каналам и сколько плиток спрошено у её анализов. */
const tilesOfLastChange = (aGraph: Graph): { readonly window: string; readonly tiles: number } => {
  const last = aGraph.wire.frames.filter((aFrame) => !aFrame.out && aFrame.m.type === "spectrogram:reconfigured").slice(-2)
  const ids = new Set(last.map((aFrame) => aFrame.m.analysis!.analysisId))
  return {
    window: last.map((aFrame) => aFrame.m.analysis!.windowSize).join(", "),
    tiles: mainTiles(aGraph.wire.sent("spectrogram:get-tile")).filter((aFrame) => ids.has(aFrame.m.analysisId ?? "")).length,
  }
}

try {
  // --- [1] ---------------------------------------------------------------------------------------
  const control = await openGraph(1)
  let mark = control.wire.frames.length
  control.wire.hold()
  await control.zoomTwice()
  await waitStuck(control)
  const stuckOn = spots(mainTiles(control.wire.sent("spectrogram:get-tile", mark)))
  const stuckAt = control.wire.frames.length
  control.wire.release()
  await control.wire.quiet("[1]")
  const queued = mainTiles(control.wire.sent("spectrogram:get-tile", stuckAt)).length
  check("[1] предусловие: за плитками в полёте стоит очередь", queued > 0, `в полёте ${INFLIGHT_CAP}, в очереди ${queued}`)
  await checkClean("[1]", control)
  await control.page.close()

  // --- [2] ---------------------------------------------------------------------------------------
  const single = await openGraph(2)
  mark = single.wire.frames.length
  single.wire.hold()
  await single.zoomTwice()
  await waitStuck(single)
  const before = await single.picture()
  await single.pick(16384)
  const [change] = await waitChangeSent(single, mark, 16384)
  const sentBefore = spots(mainTiles(single.wire.sent("spectrogram:get-tile", mark).filter((aFrame) => aFrame.at <= change!.at)))
  check("[2] предусловие: в момент смены вид и плитки в полёте те же, что в [1], — очередь за ними не пуста", sentBefore === stuckOn, sentBefore)
  single.wire.release()
  await single.wire.quiet("[2]")
  await checkClean("[2]", single)
  const redrawn = tilesOfLastChange(single)
  check("[2] график перерисован с новым окном", redrawn.window === "16384, 16384" && redrawn.tiles > INFLIGHT_CAP && (await single.picture()) !== before && await frameDrawn(single.page),
    `окна ${redrawn.window}, плиток ${redrawn.tiles}`)
  await single.page.close()

  // --- [3] ---------------------------------------------------------------------------------------
  const twice = await openGraph(3)
  mark = twice.wire.frames.length
  twice.wire.hold()
  await twice.zoomTwice()
  await waitStuck(twice)
  await twice.pick(16384)
  await waitChangeSent(twice, mark, 16384)
  // Пропустить ответы на первую смену, и только их: плитки её анализа встают в очередь.
  const passed = twice.wire.frames.length
  twice.wire.releaseThroughChanges(2)
  await waitStuck(twice)
  const second = twice.wire.frames.length
  await twice.pick(4096)
  await waitChangeSent(twice, second, 4096)
  const sentNew = mainTiles(twice.wire.sent("spectrogram:get-tile", passed)).length
  check("[3] предусловие: из плиток первой смены ушли только те, что в полёте, остальные в очереди", sentNew === INFLIGHT_CAP, `отправлено ${sentNew}, просит вид ${INFLIGHT_CAP + queued}`)
  twice.wire.release()
  await twice.wire.quiet("[3]")
  await checkClean("[3]", twice)
  const latest = tilesOfLastChange(twice)
  check("[3] график перерисован с последним окном", latest.window === "4096, 4096" && latest.tiles > INFLIGHT_CAP && await frameDrawn(twice.page),
    `окна ${latest.window}, плиток ${latest.tiles}`)
  await twice.page.close()

  // --- [4] ---------------------------------------------------------------------------------------
  const mini = await openGraph(4)
  mark = mini.wire.frames.length
  mini.wire.hold()
  // Другая ширина окна программы — другой вид у мини-карты: её плитки встают в ту же очередь.
  await mini.page.setViewportSize({ width: 1300, height: 1000 })
  await waitStuck(mini)
  await mini.pick(16384)
  const changes = await waitChangeSent(mini, mark, 16384)
  mini.wire.release()
  await mini.wire.quiet("[4]")
  const oldIds = new Set(changes.map((aFrame) => aFrame.m.analysisId))
  const firstChange = mini.wire.frames.indexOf(changes[0]!)
  const late = mini.wire.frames.slice(firstChange).filter((aFrame) =>
    aFrame.out && aFrame.m.type === "spectrogram:get-tile" && oldIds.has(aFrame.m.analysisId) && (aFrame.m.viewBinCount ?? 999) <= 128).length
  check("[4] предусловие: мини-карта просила плитки прежнего анализа после смены параметров", late > 0, `${late}`)
  await checkClean("[4]", mini)
  info(`кадров спектра в [4]: ${mini.wire.frames.length}`)
  await mini.page.close()
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
  info(`последние кадры спектра:\n${(lastWire as Wire | null)?.tail(40) ?? ""}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-reconfigure-race", "смена параметров не оставляет запросов к удалённому анализу")
