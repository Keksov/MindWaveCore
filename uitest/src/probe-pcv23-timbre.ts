// Проба pcm-viz PCV2.3 (PCV-D8, PCV-D6, пп. 2/11 владельца): цвет капсулы — тембр клипа на шкале ВСЕГО проекта.
//
// Что спрашивается у приложения (а не у юнитов), на корпусе Forest, гость: gnauralcity.
//   [1] ПРОСИТЬ ВСЕ КЛИПЫ (п. 11). Раскладка с тремя «Громкостями» по одному PCM-голосу: страница просит сводки
//       ВСЕХ 30 клипов проекта, не трёх показанных. Контроль: раскладка, где ни одна дорожка не показывает
//       клипы (одна бинауральная), — сводок не просят совсем.
//   [2] ЦВЕТ. Три голоса, чьи центроиды лежат на 0.3 / 0.65 / 0.9 логарифмической шкалы ВСЕХ 30 клипов (не
//       на краях — край шкалы проекта не показан ни одной дорожкой). Пиксели подложки полосы капсулы (заливка
//       α 0.14 над фоном #0f172a; миниатюра пиков тихих клипов тонка, а её обводка — цвета голоса) обращаются в цвет заливки; его оттенок
//       -> положение на лестнице (15° тёплый -> 215° холодный) -> сравнивается с прогнозом по серверным
//       сводкам всех 30 клипов. Тот же оттенок НЕ совпал бы с шкалой по трём показанным (там крайние голоса
//       стояли бы на 0 и 1): разница с «местной» шкалой тоже проверяется. Порядок оттенков = порядок центроидов.
//   [3] ПОДСКАЗКА. Над капсулой строка «Тембр (центроид)» с центроидом сводки в герцах.
//
// ПРОГНОЗ считается из серверных сводок (`/api/audio/clip-summary`) — тех же чисел, что берёт клиент; формулу
// лестницы здесь держат только два числа (оттенки концов), потому что uitest под node не берёт модули
// GnauralCore по относительному пути вне списка CONTRACT validate-qa.js.
//
// БЕЗОПАСНОСТЬ: корпус Forest только ЧИТАЕТСЯ — в одноразовую песочницу копируются байты файлов
// (память corpus-junction-rollback-wipes-real-corpus), раскладка и окно времени пишутся в ЕЁ проект.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/probe-pcv23-timbre.ts [--headed]
import { copyFile, mkdir, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3396)
const FOREST_DIR = join(import.meta.dirname, "..", "corpus", "forest", "files", "ForestMeditation")
const LANE_H = 200
/** Оттенки концов лестницы PCV2.3 (pcm-timbre.ts: TIMBRE_HUE_LOW / TIMBRE_HUE_HIGH). */
const HUE_LOW = 15
const HUE_HIGH = 215
/** Центроиды Forest сбиты к верху шкалы (из 30 клипов 25 выше 0.59): 0.3 / 0.65 / 0.9 — ближайшие к ним, не крайние. */
const TARGET_UNITS = [0.3, 0.65, 0.9]
/** Допуск положения на лестнице (0.05 = 10° оттенка; округление 8 бит даёт ~1°). */
const UNIT_TOL = 0.05

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
const noWs = (aText: string): string => aText.replace(/\s+/gu, "")

withdrawSandboxDirEnv()
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv23-timbre-${Date.now()}-${process.pid}`)
const forestCopy = join(sandboxDir, "files", "ForestMeditation")
await mkdir(forestCopy, { recursive: true })
for (const file of await readdir(FOREST_DIR)) await copyFile(join(FOREST_DIR, file), join(forestCopy, file))

const sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const fixture = sandbox.fixturePaths.find((aPath) => aPath.endsWith("ForestMeditation.gnaural"))
if (fixture === undefined) throw new Error("ForestMeditation.gnaural не попал в песочницу")
const browser = await chromium.launch({ headless: !headed })

interface ScheduleEntry {
  readonly startSec: number
  readonly durationSec: number
  readonly volLStart: number
  readonly volRStart: number
}
interface ScheduleVoice {
  readonly id: number
  readonly typeIndex: number
  readonly description: string
  readonly audioFilePath: string
  readonly entries: readonly ScheduleEntry[]
}
interface ClipSummary {
  readonly ok: boolean
  readonly durationSec: number
  readonly centroidHz: number | null
}

const scheduleVoices = async (aPage: Page): Promise<ScheduleVoice[]> =>
  (await aPage.evaluate(() => {
    type Store = { gnauralSchedule: { voices: unknown[] } | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    return root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.gnauralSchedule?.voices ?? []
  })) as ScheduleVoice[]

const waitFor = async <T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aMs: number): Promise<T> => {
  const deadline = Date.now() + aMs
  for (;;) {
    const value = await aRead()
    if (aOk(value) || Date.now() >= deadline) return value
    await sleep(250)
  }
}

/** Пиксели холста (в пикселях устройства) — RGBA построчно. */
interface CanvasPixels {
  readonly cssW: number
  readonly cssH: number
  readonly dpr: number
  readonly w: number
  readonly data: number[]
}
const readCanvas = async (aCanvas: Locator): Promise<CanvasPixels> =>
  await aCanvas.evaluate((aEl) => {
    const c = aEl as HTMLCanvasElement
    const ctx = c.getContext("2d")!
    const img = ctx.getImageData(0, 0, c.width, c.height)
    return { cssW: c.clientWidth, cssH: c.clientHeight, dpr: c.width / Math.max(1, c.clientWidth), w: c.width, data: Array.from(img.data) }
  })

const BG = [15, 23, 42] // #0f172a — фон холста
const GRID = [30, 41, 59] // #1e293b — средняя линия сетки
/** Подложка полосы: пиксель = BG·(1−0.14) + C·0.14 (CLIP_BAND_ALPHA). Миниатюра пиков у тихих клипов тонкая, обводка — цвета голоса. */
const BAND_ALPHA = 0.14

/** Геометрия холста дорожки «Громкость» (поля: AXIS_MARGIN.left 46 / right 8, у нижних дорожек по 10 сверху и снизу). */
function geometryOf(aPx: CanvasPixels, aWin: { startSec: number; endSec: number }) {
  const plotX = 46
  const plotW = Math.max(1, aPx.cssW - 46 - 8)
  const plotY = 10
  const plotH = Math.max(1, aPx.cssH - 10 - 10)
  const timeToX = (aSec: number): number => plotX + ((aSec - aWin.startSec) / (aWin.endSec - aWin.startSec)) * plotW
  const yOf = (aV: number): number => plotY + 6 + (1 - aV) * Math.max(1, plotH - 12)
  return { timeToX, yOf, y0: yOf(0) }
}

/** HSL оттенок (0..360), насыщенность и светлота (0..1) по RGB 0..255. */
function hsl(aR: number, aG: number, aB: number): { h: number; s: number; l: number } {
  const r = aR / 255
  const g = aG / 255
  const b = aB / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h: number
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  h *= 60
  if (h < 0) h += 360
  return { h, s, l }
}

const median = (aValues: number[]): number => {
  const sorted = [...aValues].sort((aA, aB) => aA - aB)
  return sorted[Math.floor(sorted.length / 2)]!
}

/** Серверная сводка — тем же маршрутом, что берёт холст. */
const summaryOf = async (aPath: string): Promise<ClipSummary> =>
  (await (await fetch(`${sandbox.baseUrl}/api/audio/clip-summary?path=${encodeURIComponent(aPath)}`)).json()) as ClipSummary

const meanVol = (aE: ScheduleEntry): number => (aE.volLStart + aE.volRStart) / 2

try {
  // --- 1. Открыть Forest: id проекта, голоса ---
  const page1 = await browser.newPage({ viewport: { width: 1600, height: 1300 } })
  let projectId: string | null = null
  page1.on("request", (aReq) => {
    const m = /\/api\/projects\/section\?id=([^&]+)/u.exec(aReq.url())
    if (m !== null) projectId = decodeURIComponent(m[1]!)
  })
  await page1.goto(sandbox.appUrl, { waitUntil: "load" })
  await page1.waitForTimeout(800)
  await preloadFixture(page1, fixture)
  const voices = await waitFor(() => scheduleVoices(page1), (aV) => aV.length > 0, 60_000)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = voices.find((aV) => aV.typeIndex !== 2)
  if (binaural === undefined) throw new Error("нет бинаурального голоса")
  await waitFor(async () => projectId, (aId) => aId !== null, 30_000)
  if (projectId === null) throw new Error("id проекта не пойман")
  await page1.waitForTimeout(1500)
  await page1.close()
  await sleep(1500)

  // --- 2. Сводки ВСЕХ клипов проекта (по 3 одновременно, как стор) и шкала проекта ---
  const pcmVoices = voices.filter((aV) => aV.typeIndex === 2 && aV.audioFilePath !== "")
  const allPaths = [...new Set(pcmVoices.map((aV) => aV.audioFilePath))]
  const summaries = new Map<string, ClipSummary>()
  {
    const queue = [...allPaths]
    const worker = async (): Promise<void> => {
      for (let p = queue.shift(); p !== undefined; p = queue.shift()) summaries.set(p, await summaryOf(p))
    }
    await Promise.all([worker(), worker(), worker()])
  }
  const centroids = allPaths.map((aP) => summaries.get(aP)!).filter((aS) => aS.ok && typeof aS.centroidHz === "number" && aS.centroidHz > 0).map((aS) => aS.centroidHz as number)
  const loHz = Math.min(...centroids)
  const hiHz = Math.max(...centroids)
  check("30 клипов проекта, у всех сводка с центроидом", allPaths.length === 30 && centroids.length === 30, `путей ${allPaths.length}, центроидов ${centroids.length}`)
  console.log(`  · шкала проекта: ${loHz.toFixed(1)}..${hiHz.toFixed(1)} Гц (${(hiHz / loHz).toFixed(1)}x)`)
  const unitOf = (aHz: number, aLo: number, aHi: number): number => (aHi > aLo ? (Math.log(aHz) - Math.log(aLo)) / (Math.log(aHi) - Math.log(aLo)) : 0.5)
  const globalUnit = (aHz: number): number => unitOf(aHz, loHz, hiHz)

  // --- 3. Три голоса: центроиды на 0.3 / 0.65 / 0.9 шкалы ВСЕХ клипов; запуск с громким видимым звучанием ---
  const totalSec = Math.max(...voices.flatMap((aV) => aV.entries.map((aE) => aE.startSec + aE.durationSec)))
  interface Candidate {
    voice: ScheduleVoice
    hz: number
    unit: number
    launch: { entry: ScheduleEntry; next: ScheduleEntry; playSec: number; score: number }
  }
  const candidates: Candidate[] = []
  for (const path of allPaths) {
    const summary = summaries.get(path)!
    if (!summary.ok || summary.centroidHz === null) continue
    const voice = pcmVoices.find((aV) => aV.audioFilePath === path)!
    let best: Candidate["launch"] | null = null
    for (let i = 0; i + 1 < voice.entries.length; i += 1) {
      const entry = voice.entries[i]!
      const next = voice.entries[i + 1]!
      const playSec = Math.min(summary.durationSec, entry.durationSec)
      const v = Math.min(meanVol(entry), meanVol(next))
      if (v < 0.03 || playSec < 4 || entry.startSec + playSec > totalSec - 1) continue
      const score = v * Math.min(playSec, 40)
      if (best === null || score > best.score) best = { entry, next, playSec, score }
    }
    if (best !== null) candidates.push({ voice, hz: summary.centroidHz, unit: globalUnit(summary.centroidHz), launch: best })
  }
  const picks: Candidate[] = []
  for (const target of TARGET_UNITS) {
    const free = candidates.filter((aC) => !picks.includes(aC))
    free.sort((aA, aB) => Math.abs(aA.unit - target) - Math.abs(aB.unit - target))
    if (free[0] !== undefined) picks.push(free[0])
  }
  if (picks.length !== 3) throw new Error(`не набрались три голоса (кандидатов ${candidates.length})`)
  for (const p of picks) {
    console.log(`  · голос #${p.voice.id} ${p.voice.audioFilePath.split(/[\\/]/u).pop()}: центроид ${p.hz.toFixed(1)} Гц, положение на шкале проекта ${p.unit.toFixed(3)}; запуск ${p.launch.entry.startSec.toFixed(2)} с, звучит ${p.launch.playSec.toFixed(2)} с`)
  }
  const gaps = [picks[1]!.unit - picks[0]!.unit, picks[2]!.unit - picks[1]!.unit]
  check("три голоса различаются сильно (шаг по шкале проекта ≥ 0.15)", gaps.every((aG) => aG >= 0.15), gaps.map((aG) => aG.toFixed(3)).join(", "))
  // «Местная» шкала по трём показанным: крайние стояли бы на 0 и 1.
  const localLo = Math.min(...picks.map((aP) => aP.hz))
  const localHi = Math.max(...picks.map((aP) => aP.hz))
  const localUnit = (aHz: number): number => unitOf(aHz, localLo, localHi)
  check(
    "шкала проекта отличается от шкалы по трём показанным (крайние голоса стоят не на краях)",
    Math.abs(picks[0]!.unit - localUnit(picks[0]!.hz)) > 0.15 && Math.abs(picks[2]!.unit - localUnit(picks[2]!.hz)) > 0.08,
    `низкий ${picks[0]!.unit.toFixed(3)} против ${localUnit(picks[0]!.hz).toFixed(3)}, высокий ${picks[2]!.unit.toFixed(3)} против ${localUnit(picks[2]!.hz).toFixed(3)}`,
  )

  // --- 4. Раскладка/окно ---
  const putSection = async (aName: string, aValue: unknown): Promise<number> =>
    (await fetch(`${sandbox.baseUrl}/api/projects/section`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: projectId, name: aName, value: aValue }),
    })).status
  const lanesStatus = await putSection("gtrackLanes", {
    lanes: [
      { id: 1, voiceIds: [binaural.id], mode: "base", modes: ["base"], hidden: false },
      ...picks.map((aP, aI) => ({ id: aI + 2, voiceIds: [aP.voice.id], mode: "volume", modes: ["volume"], modeHeights: { volume: LANE_H }, hidden: false })),
    ],
  })
  check("раскладка записана в проект песочницы", lanesStatus === 200, String(lanesStatus))

  /** Открыть страницу на окне и считать, какие сводки она просит (пути запросов clip-summary). */
  const openPage = async (): Promise<{ page: Page; requested: Set<string>; finished: Set<string> }> => {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1300 } })
    const requested = new Set<string>()
    const finished = new Set<string>()
    const pathOf = (aUrl: string): string | null => (aUrl.includes("/api/audio/clip-summary") ? new URL(aUrl).searchParams.get("path") : null)
    page.on("request", (aReq) => {
      const p = pathOf(aReq.url())
      if (p !== null) requested.add(p)
    })
    page.on("requestfinished", (aReq) => {
      const p = pathOf(aReq.url())
      if (p !== null) finished.add(p)
    })
    await page.goto(sandbox.appUrl, { waitUntil: "load" })
    await page.waitForTimeout(800)
    await preloadFixture(page, fixture)
    return { page, requested, finished }
  }

  // --- 5. Три окна: по окну на голос; в каждом — пиксели капсулы голоса своей дорожки ---
  const measuredUnits: number[] = []
  for (let k = 0; k < 3; k += 1) {
    const pick = picks[k]!
    const { entry, next, playSec } = pick.launch
    const winStart = Math.max(0, entry.startSec - 0.1 * playSec - 1)
    const winEnd = Math.min(totalSec, entry.startSec + playSec + 0.1 * playSec + 1)
    const win = { startSec: winStart, endSec: winEnd }
    const viewStatus = await putSection("viewTracks", { time: win, freq: null })
    check(`окно ${k + 1} записано (${winStart.toFixed(1)}..${winEnd.toFixed(1)} с)`, viewStatus === 200, String(viewStatus))

    const { page, requested, finished } = await openPage()
    const laneId = k + 2
    const canvas = page.locator(`.gtrack-view[data-gtrack-lane="${laneId}"] canvas.gtrack-view__canvas`).first()
    await canvas.waitFor({ timeout: 60_000 })

    // [1] п. 11: страница просит сводки всех клипов проекта, а показаны три.
    await waitFor(async () => finished.size, (aN) => aN >= allPaths.length, 90_000)
    check(
      `[1] окно ${k + 1}: страница запросила сводки ВСЕХ клипов проекта (показаны три)`,
      requested.size === allPaths.length && allPaths.every((aP) => requested.has(aP)) && finished.size === allPaths.length,
      `запрошено ${requested.size}, завершено ${finished.size} из ${allPaths.length}`,
    )
    await page.waitForTimeout(800)

    // [2] пиксели: под кривой, в середине звучания; подложка полосы (α 0.14 над фоном) -> цвет заливки -> оттенок -> положение.
    const t0 = entry.startSec + 0.25 * playSec
    const t1 = entry.startSec + 0.75 * playSec
    const vAt = (aSec: number): number => meanVol(entry) + (meanVol(next) - meanVol(entry)) * ((aSec - entry.startSec) / entry.durationSec)
    const vMin = Math.min(vAt(t0), vAt(t1))
    const measure = async (): Promise<{ unit: number; hue: number; sat: number; light: number; count: number }> => {
      await canvas.scrollIntoViewIfNeeded()
      const px = await readCanvas(canvas)
      const g = geometryOf(px, win)
      const units: number[] = []
      const hues: number[] = []
      const sats: number[] = []
      const lights: number[] = []
      for (let y = Math.round(g.yOf(vMin * 0.9)); y < Math.round(g.y0) - 2; y += 1) {
        for (let x = Math.round(g.timeToX(t0)); x < Math.round(g.timeToX(t1)); x += 1) {
          const o = (y * px.w + x) * 4
          const dBg = Math.max(Math.abs(px.data[o]! - BG[0]!), Math.abs(px.data[o + 1]! - BG[1]!), Math.abs(px.data[o + 2]! - BG[2]!))
          // Только подложка полосы (одна заливка α 0.14 над фоном): самый сильный канал лестницы (≈228) даёт
          // отличие от фона 24..31; тоньше — фон, толще — пики/обводка/кривая/метки. Сетка #1e293b — отдельно.
          const dGrid = Math.max(Math.abs(px.data[o]! - GRID[0]!), Math.abs(px.data[o + 1]! - GRID[1]!), Math.abs(px.data[o + 2]! - GRID[2]!))
          if (dBg < 20 || dBg > 34 || dGrid <= 8) continue
          const c = [0, 1, 2].map((aI) => Math.min(255, Math.max(0, (px.data[o + aI]! - (1 - BAND_ALPHA) * BG[aI]!) / BAND_ALPHA)))
          const { h, s, l } = hsl(c[0]!, c[1]!, c[2]!)
          hues.push(h)
          units.push((h - HUE_LOW) / (HUE_HIGH - HUE_LOW))
          sats.push(s)
          lights.push(l)
        }
      }
      if (units.length === 0) return { unit: Number.NaN, hue: Number.NaN, sat: Number.NaN, light: Number.NaN, count: 0 }
      return { unit: median(units), hue: median(hues), sat: median(sats), light: median(lights), count: units.length }
    }
    const got = await waitFor(measure, (aM) => aM.count >= 80 && Math.abs(aM.unit - pick.unit) <= UNIT_TOL, 15_000)
    check(
      `[2] окно ${k + 1}: заливка капсулы голоса #${pick.voice.id} (${pick.hz.toFixed(0)} Гц) стоит на лестнице там, где её ставит шкала проекта`,
      got.count >= 80 && Math.abs(got.unit - pick.unit) <= UNIT_TOL,
      `оттенок ${got.hue.toFixed(1)}° -> положение ${got.unit.toFixed(3)}, прогноз по 30 клипам ${pick.unit.toFixed(3)} (допуск ${UNIT_TOL}); S ${got.sat.toFixed(2)} L ${got.light.toFixed(2)}; пикселей ${got.count}`,
    )
    if (k !== 1) {
      check(
        `[2] окно ${k + 1}: и НЕ там, где поставила бы шкала по трём показанным дорожкам`,
        Math.abs(got.unit - localUnit(pick.hz)) > 0.06,
        `измерено ${got.unit.toFixed(3)}, «местная» шкала дала бы ${localUnit(pick.hz).toFixed(3)}`,
      )
    }
    measuredUnits.push(got.unit)
    if (process.env.PCV23_SHOT !== undefined) await canvas.screenshot({ path: `${process.env.PCV23_SHOT}-lane${laneId}.png` })

    // [3] подсказка над капсулой: строка центроида.
    const tooltipText = async (): Promise<string> =>
      noWs(await page.evaluate(() => {
        const name = [...document.querySelectorAll(".gtrack-view__tooltip-name")].map((aE) => aE.textContent ?? "").join("|")
        const grid = [...document.querySelectorAll(".gtrack-view__tooltip-grid")].map((aE) => aE.textContent ?? "").join("|")
        return `${name}||${grid}`
      }))
    await canvas.scrollIntoViewIfNeeded()
    const box = (await canvas.boundingBox())!
    const px = await readCanvas(canvas)
    const g = geometryOf(px, win)
    const tMid = entry.startSec + 0.5 * playSec
    await page.mouse.move(box.x + 3, box.y + 3)
    await page.waitForTimeout(150)
    await page.mouse.move(box.x + g.timeToX(tMid) - 10, box.y + g.yOf(vAt(tMid) * 0.3), { steps: 3 })
    await page.mouse.move(box.x + g.timeToX(tMid), box.y + g.yOf(vAt(tMid) * 0.3), { steps: 3 })
    const tip = await waitFor(tooltipText, (aT) => aT.includes("Звучит"), 3000)
    check(
      `[3] окно ${k + 1}: над капсулой строка «Тембр (центроид)» с центроидом сводки`,
      tip.includes(`Тембр(центроид)${Math.round(pick.hz)}Гц`),
      `ждали «Тембр(центроид)${Math.round(pick.hz)}Гц»: ${tip.slice(0, 260)}`,
    )
    await page.close()
  }
  check(
    "[2] порядок оттенков: больше центроид — холоднее (положение на лестнице растёт)",
    measuredUnits.length === 3 && measuredUnits[0]! < measuredUnits[1]! && measuredUnits[1]! < measuredUnits[2]!,
    measuredUnits.map((aU) => aU.toFixed(3)).join(" < "),
  )

  // --- 6. Контроль п. 11: ни одна дорожка не показывает клипы — сводок не просят ---
  const lanes2 = await putSection("gtrackLanes", { lanes: [{ id: 1, voiceIds: [binaural.id], mode: "base", modes: ["base"], hidden: false }] })
  check("раскладка без дорожек с клипами записана", lanes2 === 200, String(lanes2))
  const ctl = await openPage()
  await ctl.page.locator('.gtrack-view[data-gtrack-lane="1"] canvas.gtrack-view__canvas').first().waitFor({ timeout: 60_000 })
  await ctl.page.waitForTimeout(4000)
  check("контроль: ни одна дорожка не показывает клипы — сводок не запрошено", ctl.requested.size === 0, `запрошено ${ctl.requested.size}`)
  await ctl.page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
console.log(failures === 0 ? "probe-pcv23-timbre: OK" : `probe-pcv23-timbre: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
