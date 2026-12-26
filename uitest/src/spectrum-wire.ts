// Заслонка на ответы сервера о спектре и страница с раскрытыми «Параметрами» общего спектра — общее для сценариев о
// гонках смены параметров: T-238 (scenario-reconfigure-race.ts, F-0177) и T-239 (scenario-spectrum-last-params.ts, F-0178).
//
// Ответы идут через сокет страницы (`page.routeWebSocket`): пока заслонка закрыта, сервер отвечает, а страница этого не
// знает, — момент смены от скорости машины не зависит. Порядок ответов заслонка не меняет (кроме `passCloses`).
import type { Browser, Page, WebSocketRoute } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { frameDrawn, waitUntil } from "./et-scenario-kit.ts"

export const NO_ANALYSIS = "no active analysis"
const QUIET_MS = 1200
const CEILING_MS = 60_000

export interface SpecMessage {
  readonly type: string
  readonly requestId: string
  readonly analysisId?: string
  readonly window?: number
  readonly channel?: number
  readonly soloVoiceIds?: readonly number[]
  readonly timeStartSec?: number
  readonly zoom?: number
  readonly viewBinCount?: number
  readonly error?: string
  readonly analysis?: { readonly analysisId: string; readonly windowSize: number }
}
export interface Frame {
  readonly at: number
  readonly out: boolean
  readonly m: SpecMessage
}

/** Сокет страницы: все кадры спектра и заслонка на ответы сервера. */
export class SpectrumWire {
  readonly frames: Frame[] = []
  private held: string[] | null = null
  /** Сколько ещё ответов на смену параметров пропустить, прежде чем заслонка закроется сама. */
  private changesToPass = 0
  private route: WebSocketRoute | null = null
  private readonly passCloses: boolean

  /**
   * `passCloses` — ответы на закрытие анализа идут мимо заслонки. График не шлёт открытия, пока не дождался закрытия
   * прежнего анализа, поэтому с закрытой заслонкой переоткрытие иначе не наступает вовсе.
   */
  constructor(aOptions: { readonly passCloses?: boolean } = {}) {
    this.passCloses = aOptions.passCloses ?? false
  }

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
        else if (this.passCloses && (JSON.parse(text) as SpecMessage).type === "spectrogram:closed") aRoute.send(aMessage)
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

  /** Запросы, на которые страница ещё не получила ответа (ответ за заслонкой — не получен). */
  waiting(aType: string): Frame[] {
    const answered = new Set(this.frames.filter((aFrame) => !aFrame.out).map((aFrame) => aFrame.m.requestId))
    const held = new Set((this.held ?? []).map((aText) => (JSON.parse(aText) as SpecMessage).requestId))
    return this.sent(aType).filter((aFrame) => !answered.has(aFrame.m.requestId) || held.has(aFrame.m.requestId))
  }

  waitingTiles(): number {
    return this.waiting("spectrogram:get-tile").length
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

  /** Дождаться тишины: на открытия, смены и плитки ответ получен, новых кадров нет. */
  async quiet(aWhat: string): Promise<void> {
    const pending = (): number => this.waiting("spectrogram:open").length + this.waiting("spectrogram:reconfigure").length + this.waitingTiles()
    const settled = await waitUntil(
      async () => pending() === 0 && Date.now() - (this.frames.at(-1)?.at ?? 0) >= QUIET_MS,
      (aOk) => aOk, CEILING_MS, 50,
    )
    if (!settled.ok) throw new Error(`${aWhat}: сокет не затих, запросов без ответа ${pending()}, из них плиток ${this.waitingTiles()}`)
  }
}

export interface SpectrumGraph {
  readonly page: Page
  readonly wire: SpectrumWire
  pick(aWindow: number): Promise<void>
  /** «Окно», которое стоит в «Параметрах». */
  shownWindow(): Promise<number>
  zoomTwice(): Promise<void>
  errorTexts(): Promise<string[]>
  picture(): Promise<string>
}

/** Страница с открытым файлом, нарисованным «Общим спектром» и раскрытыми «Параметрами» — в покое, заслонка открыта. */
export async function openSpectrumGraph(aBrowser: Browser, aAppUrl: string, aFile: string, aWire: SpectrumWire): Promise<SpectrumGraph> {
  const page = await aBrowser.newPage({ viewport: { width: 2600, height: 1000 } })
  await aWire.attach(page)
  await page.goto(aAppUrl, { waitUntil: "load" })
  await page.waitForTimeout(800)
  await preloadFixture(page, aFile)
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
  await aWire.quiet("открытие")
  return {
    page,
    wire: aWire,
    pick: async (aWindow) => {
      await field.locator(".q-select").click({ timeout: 15_000 })
      await page.locator(".q-menu .q-item").filter({ hasText: new RegExp(`^${aWindow}$`, "u") }).first().click({ timeout: 15_000 })
    },
    shownWindow: async () => Number.parseInt(await field.locator(".q-select").innerText(), 10),
    zoomTwice: async () => {
      await canvas.click({ button: "right", timeout: 15_000 })
      await page.locator(".spectrogram-view__zoom-presets button").filter({ hasText: /^×2$/u }).click({ timeout: 15_000 })
    },
    errorTexts: async () => await page.locator(".spectrogram-view__error").allInnerTexts(),
    picture: async () => await canvas.evaluate((aCanvas) => (aCanvas as HTMLCanvasElement).toDataURL()),
  }
}

/** Плитки «Общего спектра» (мини-карта просит низкие). */
export const mainTiles = (aFrames: readonly Frame[]): Frame[] => aFrames.filter((aFrame) => (aFrame.m.viewBinCount ?? 0) > 128)
