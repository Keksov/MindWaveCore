// pcm-viz PCV2.4 — общее у сценариев капсул клипов PCM-голоса (T-170, T-171, T-172; инварианты QA-I94, QA-I95).
//
// Что здесь: песочница с БАЙТОВОЙ копией Forest (корпус только читается — память corpus-junction-rollback-
// wipes-real-corpus), засев раскладки и окна времени в проект песочницы тем же маршрутом, каким их пишет клиент
// (`POST /api/projects/section`), и чтение пикселей холста дорожки «Громкость». Где капсула должна быть —
// решает дамп движка (`entries` расписания в сторе: точка = `startSec`, отрезок = `durationSec`) и длина клипа
// из сводки сервера (`/api/audio/clip-summary`): «клип с начала в каждой точке, обрезан концом отрезка» — то
// правило, которое запер на рендере движка замок соответствия PCV1.3.
//
// Геометрия холста — поля GTrackView.vue (AXIS_MARGIN 46/8, AXIS_PLAIN_MARGIN 10, VERTEX_VPAD 6) у дорожки, что
// НЕ первая в стопке (оси времени сверху нет). Сценарии ставят первой бинауральную дорожку.
import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

import type { Browser, Locator, Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { openLaneFormAt } from "./lane-form-kit.ts"

export const PCM_TYPE_INDEX = 2

/**
 * Песочница с байтовой копией Forest — корпуса ХОСТА ПРОЦЕССА (`corpusGnauralPath`, GCY5.2: путь к корпусу не
 * пишется литералом); `aReplace` — подмены ВНУТРИ копии (имя файла → байты).
 */
export async function forestSandbox(aPort: number, aSandboxDir: string, aReplace: Readonly<Record<string, Buffer>> = {}, aEngineThreads?: number): Promise<{ sandbox: SandboxServer; fixture: string }> {
  const forestDir = dirname(await corpusGnauralPath())
  const copy = join(aSandboxDir, "files", "ForestMeditation")
  await mkdir(copy, { recursive: true })
  for (const file of await readdir(forestDir)) await copyFile(join(forestDir, file), join(copy, file))
  for (const [name, bytes] of Object.entries(aReplace)) await writeFile(join(copy, name), bytes)
  return await restartForest(aPort, aSandboxDir, aEngineThreads)
}

/** Сервер над уже разложенной песочницей (перезапуск: файлы, проект и кэши — те, что оставил прошлый). */
export async function restartForest(aPort: number, aSandboxDir: string, aEngineThreads?: number): Promise<{ sandbox: SandboxServer; fixture: string }> {
  const sandbox = await startSandboxServer({ port: aPort, sandboxDir: aSandboxDir, copyFixtures: false, ...(aEngineThreads === undefined ? {} : { engineThreads: aEngineThreads }) })
  const fixture = sandbox.fixturePaths.find((aPath) => aPath.endsWith("ForestMeditation.gnaural"))
  if (fixture === undefined) throw new Error("ForestMeditation.gnaural не попал в песочницу")
  return { sandbox, fixture }
}

/** Валидный 24-битный моно-WAV (1 с синуса): движок ответит «WAV file is not 16-bit (bits=24)». */
export function wav24(): Buffer {
  const sr = 44100
  const data = Buffer.alloc(sr * 3)
  for (let i = 0; i < sr; i += 1) data.writeIntLE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 0x3fffff), i * 3, 3)
  const head = Buffer.alloc(44)
  head.write("RIFF", 0, "ascii")
  head.writeUInt32LE(36 + data.length, 4)
  head.write("WAVE", 8, "ascii")
  head.write("fmt ", 12, "ascii")
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(sr, 24)
  head.writeUInt32LE(sr * 3, 28)
  head.writeUInt16LE(3, 32)
  head.writeUInt16LE(24, 34)
  head.write("data", 36, "ascii")
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

export interface ScheduleEntry {
  readonly startSec: number
  readonly durationSec: number
  readonly volLStart: number
  readonly volRStart: number
}
export interface ScheduleVoice {
  readonly id: number
  readonly typeIndex: number
  readonly audioFilePath: string
  readonly entries: readonly ScheduleEntry[]
}

export const meanVol = (aE: ScheduleEntry): number => (aE.volLStart + aE.volRStart) / 2

export const scheduleVoices = async (aPage: Page): Promise<ScheduleVoice[]> =>
  (await aPage.evaluate(() => {
    type Store = { gnauralSchedule: { voices: unknown[] } | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    return root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.gnauralSchedule?.voices ?? []
  })) as ScheduleVoice[]

export async function waitFor<T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aMs: number): Promise<T> {
  const deadline = Date.now() + aMs
  for (;;) {
    const value = await aRead()
    if (aOk(value) || Date.now() >= deadline) return value
    await new Promise((aResolve) => setTimeout(aResolve, 250))
  }
}

/** Имя клипа из пути голоса: путь — в виде СЕРВЕРА, на Linux и macOS с прямой чертой. */
export const clipNameOf = (aVoice: ScheduleVoice): string => aVoice.audioFilePath.split(/[\\/]/u).pop() ?? ""
export const pcmVoice = (aVoices: readonly ScheduleVoice[], aClip: string): ScheduleVoice => {
  const voice = aVoices.find((aV) => aV.typeIndex === PCM_TYPE_INDEX && clipNameOf(aV) === aClip)
  if (voice === undefined) throw new Error(`нет голоса ${aClip}`)
  return voice
}
export const binauralVoice = (aVoices: readonly ScheduleVoice[]): ScheduleVoice => {
  const voice = aVoices.find((aV) => aV.typeIndex !== PCM_TYPE_INDEX)
  if (voice === undefined) throw new Error("нет бинаурального голоса")
  return voice
}

/** Первое открытие Forest: голоса расписания и id проекта песочницы (пойман из запроса секций). */
export async function firstOpen(aBrowser: Browser, aSandbox: SandboxServer, aFixture: string): Promise<{ voices: ScheduleVoice[]; projectId: string }> {
  const page = await aBrowser.newPage({ viewport: { width: 1600, height: 1100 } })
  let projectId: string | null = null
  page.on("request", (aReq) => {
    const m = /\/api\/projects\/section\?id=([^&]+)/u.exec(aReq.url())
    if (m !== null) projectId = decodeURIComponent(m[1]!)
  })
  await page.goto(aSandbox.appUrl, { waitUntil: "load" })
  await page.waitForTimeout(800)
  await preloadFixture(page, aFixture)
  const voices = await waitFor(() => scheduleVoices(page), (aV) => aV.length > 0, 60_000)
  await waitFor(async () => projectId, (aId) => aId !== null, 30_000)
  await page.waitForTimeout(1500)
  await page.close()
  await new Promise((aResolve) => setTimeout(aResolve, 1500))
  if (projectId === null) throw new Error("id проекта не пойман")
  return { voices, projectId }
}

export async function openForest(aBrowser: Browser, aSandbox: SandboxServer, aFixture: string, aBeforeGoto?: (aPage: Page) => Promise<void>): Promise<Page> {
  const page = await aBrowser.newPage({ viewport: { width: 1600, height: 1100 } })
  if (aBeforeGoto !== undefined) await aBeforeGoto(page)
  await page.goto(aSandbox.appUrl, { waitUntil: "load" })
  await page.waitForTimeout(800)
  await preloadFixture(page, aFixture)
  return page
}

export async function putSection(aSandbox: SandboxServer, aProjectId: string, aName: string, aValue: unknown): Promise<number> {
  const response = await fetch(`${aSandbox.baseUrl}/api/projects/section`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: aProjectId, name: aName, value: aValue }),
  })
  return response.status
}

/** Секция проекта песочницы так, как её видит сервер (значение или null). */
export async function readSection(aSandbox: SandboxServer, aProjectId: string, aName: string): Promise<unknown> {
  const response = await fetch(`${aSandbox.baseUrl}/api/projects/section?${new URLSearchParams({ id: aProjectId, name: aName }).toString()}`)
  const body = (await response.json()) as { value?: unknown }
  return body.value ?? null
}

/** Дорожка «Громкость» одного голоса — без поля clipBand (так выглядит каждая раскладка, сохранённая до PCV2.1). */
export const volumeLane = (aId: number, aVoiceId: number): Record<string, unknown> =>
  ({ id: aId, voiceIds: [aVoiceId], mode: "volume", modes: ["volume"], modeHeights: { volume: 200 }, hidden: false })
export const baseLane = (aId: number, aVoiceId: number): Record<string, unknown> =>
  ({ id: aId, voiceIds: [aVoiceId], mode: "base", modes: ["base"], hidden: false })

export async function clipSummary(aSandbox: SandboxServer, aPath: string): Promise<{ ok: boolean; durationSec?: number; reason?: string }> {
  const response = await fetch(`${aSandbox.baseUrl}/api/audio/clip-summary?path=${encodeURIComponent(aPath)}`)
  return (await response.json()) as { ok: boolean; durationSec?: number; reason?: string }
}

export const laneCanvas = (aPage: Page, aLaneId: number): Locator =>
  aPage.locator(`.gtrack-view[data-gtrack-lane="${aLaneId}"] canvas.gtrack-view__canvas`).first()

export interface CanvasPixels {
  readonly cssW: number
  readonly cssH: number
  readonly dpr: number
  readonly w: number
  readonly data: Uint8Array
}
/** F-0176: пиксели едут строкой base64. Массивом чисел холст партитуры (7 млн) ехал 40–55 с — дольше сроков ожидания. */
export const readCanvas = async (aCanvas: Locator): Promise<CanvasPixels> => {
  const { base64, ...size } = await aCanvas.evaluate((aEl) => {
    const c = aEl as HTMLCanvasElement
    const bytes = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data
    const parts: string[] = []
    for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)))
    return { cssW: c.clientWidth, cssH: c.clientHeight, dpr: c.width / Math.max(1, c.clientWidth), w: c.width, base64: btoa(parts.join("")) }
  })
  return { ...size, data: Buffer.from(base64, "base64") }
}

/**
 * Блок (капсула) клипа под точкой экрана ловит мышь только с готовой сводкой файла, а на свежей песочнице сводка считается
 * впервые. Готовность видна так же, как её видит человек: наведение показывает подсказку клипа (F-0176).
 */
export async function waitClipUnderMouse(aPage: Page, aX: number, aY: number, aFileName: string): Promise<void> {
  const name = aPage.locator(".gtrack-view__tooltip-name").first()
  const shown = await waitFor(async () => {
    await aPage.mouse.move(aX + 1, aY)
    await aPage.mouse.move(aX, aY)
    return (await name.count()) > 0 ? (await name.textContent().catch(() => "")) ?? "" : ""
  }, (aText) => aText.includes(aFileName), 60_000)
  if (!shown.includes(aFileName)) throw new Error(`блок клипа ${aFileName} не отозвался на наведение за 60 с`)
}

const BG = [15, 23, 42] // #0f172a — фон холста
const GRID = [30, 41, 59] // #1e293b — средняя линия сетки

const diff = (aPx: CanvasPixels, aX: number, aY: number, aRef: readonly number[]): number => {
  const o = (Math.round(aY * aPx.dpr) * aPx.w + Math.round(aX * aPx.dpr)) * 4
  return Math.max(Math.abs(aPx.data[o]! - aRef[0]!), Math.abs(aPx.data[o + 1]! - aRef[1]!), Math.abs(aPx.data[o + 2]! - aRef[2]!))
}

/** Геометрия НЕ первой дорожки стопки: время → x, значение оси 0..1 → y (CSS-пиксели холста). */
export function geometryOf(aPx: CanvasPixels, aWin: { readonly startSec: number; readonly endSec: number }) {
  const plotX = 46
  const plotW = Math.max(1, aPx.cssW - 46 - 8)
  const plotY = 10
  const plotH = Math.max(1, aPx.cssH - 10 - 10)
  const timeToX = (aSec: number): number => plotX + ((aSec - aWin.startSec) / (aWin.endSec - aWin.startSec)) * plotW
  const yOf = (aV: number): number => plotY + 6 + (1 - aV) * Math.max(1, plotH - 12)
  return { timeToX, yOf, y0: yOf(0) }
}

/** «Чернила» прямоугольника: пиксели, отличные и от фона, и от сетки больше порога видимости (~8/255). */
export function inkCount(aPx: CanvasPixels, aX0: number, aX1: number, aY0: number, aY1: number): { ink: number; total: number } {
  let ink = 0
  let total = 0
  for (let y = Math.round(aY0); y < Math.round(aY1); y += 1) {
    for (let x = Math.round(aX0); x < Math.round(aX1); x += 1) {
      total += 1
      if (diff(aPx, x, y, BG) > 8 && diff(aPx, x, y, GRID) > 8) ink += 1
    }
  }
  return { ink, total }
}

/** Профиль правого края: на каждой строке — самая правая закрашенная колонка в [x0, x1]; размах по строкам. */
export function edgeProfile(aPx: CanvasPixels, aX0: number, aX1: number, aYTop: number, aYBot: number): { rows: number; max: number; range: number } {
  let rows = 0
  let min = Infinity
  let max = -Infinity
  for (let y = Math.round(aYTop); y < Math.round(aYBot); y += 1) {
    for (let x = aX1; x >= aX0; x -= 1) {
      if (diff(aPx, x, y, BG) > 3) {
        rows += 1
        min = Math.min(min, x)
        max = Math.max(max, x)
        break
      }
    }
  }
  return { rows, max, range: rows === 0 ? 0 : max - min }
}

/** Острота фазового профиля (x+y) mod 6: у диагональной штриховки с шагом 6 — пик, у сплошной заливки — ~1. */
export function hatchRatio(aPx: CanvasPixels, aX0: number, aX1: number, aYTop: number, aYBot: number): number {
  const sums = new Array<number>(6).fill(0)
  const counts = new Array<number>(6).fill(0)
  for (let y = Math.round(aYTop); y < Math.round(aYBot); y += 1) {
    for (let x = Math.round(aX0); x < Math.round(aX1); x += 1) {
      const p = (x + y) % 6
      sums[p] = sums[p]! + diff(aPx, x, y, BG)
      counts[p] = counts[p]! + 1
    }
  }
  const means = sums.map((aS, aI) => aS / Math.max(1, counts[aI]!))
  const overall = means.reduce((aA, aB) => aA + aB, 0) / 6
  return overall < 1 ? 0 : Math.max(...means) / overall
}

/** Переключатель «Клипы» дорожки с порядковым номером `aLaneIndex` в стопке (каретки меню идут в её порядке). */
export async function clipsToggle(aPage: Page, aLaneIndex: number): Promise<Locator> {
  await aPage.mouse.move(2, 2)
  await openLaneFormAt(aPage, aLaneIndex)
  const toggle = aPage.locator("[data-lane-panel] .lane-view__band--clips").first()
  await toggle.waitFor({ timeout: 5000 })
  return toggle
}
export async function closeMenu(aPage: Page): Promise<void> {
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(300)
}
