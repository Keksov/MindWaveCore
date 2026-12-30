// Проба pcm-viz PCV2.2 (PCV-D6, PCV-D7, пп. 5 владельца): рваный край, штриховка, строка «Проблемы», подсказка.
//
// Что спрашивается у приложения (а не у юнитов), на корпусе Forest, гости: gnauralcity.
//   [1] РВАНЫЙ КРАЙ. Голос 26Nature (клип 158.9 с), окно 60..130 с. По дампу движка обрезаны запуски,
//       у которых отрезок короче клипа; их концы в окне (65.631 и 123.968 с) — места, где модель ждёт
//       обрыв. Пиксели канвы: у правого края капсулы «самая правая закрашенная колонка» на каждой строке
//       прыгает на глубину зубца (размах ≥ 2 px), тело капсулы левее — ровное. Контроль: окно 525..550 с,
//       запуск 378.146 с НЕ обрезан (клип кончается на 537.05 с, дальше тишина до 597.7 с) — край прямой
//       (размах ≤ 1 px).
//   [2] ШТРИХОВКА. Файл 23Nature.wav в песочнице подменён 24-битным (движок отказывает: «не 16 бит»).
//       Под кривой голоса — диагональные штрихи: период 6 px по (x+y) — фазовый профиль с острым пиком; над
//       кривой пусто. Контроль: «Клипы» выключены — обычная заливка, профиль плоский; включены — снова штрихи.
//   [3] ПАНЕЛЬ «Проблемы расписания»: ровно одна строка «движок не загрузит аудиофайл» — про 23Nature.wav
//       (26Nature, чей клип загрузился, и 76 обрезок в панель не идут).
//   [4] ПОДСКАЗКА. Над капсулой 26Nature: файл, точка, «звучит X с из Y с», «обрезан», L/R; над штриховкой —
//       отказ движка и его слова; над вершиной — подсказка вершины (она главнее капсулы).
//
// БЕЗОПАСНОСТЬ: корпус Forest только ЧИТАЕТСЯ — в одноразовую песочницу копируются байты (память
// corpus-junction-rollback-wipes-real-corpus); 24-битный файл пишется В КОПИЮ.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/probe-pcv22-torn-hatch.ts [--headed]
import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { openLaneFormAt } from "./lane-form-kit.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3395)
const FOREST_DIR = join(import.meta.dirname, "..", "corpus", "forest", "files", "ForestMeditation")
const REAL_CLIP = "26Nature.wav"
const BAD_CLIP = "23Nature.wav"
/** Окно с двумя обрывами (65.631 и 123.968 с) и окно с честным концом клипа (537.05 с). */
const WIN_A = { startSec: 60, endSec: 130 }
const WIN_B = { startSec: 525, endSec: 550 }
const LANE_H = 240

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
const noWs = (aText: string): string => aText.replace(/\s+/gu, "")

/** Валидный 24-битный моно-WAV (1 с синуса): движок ответит «WAV file is not 16-bit (bits=24)». */
function wav24(): Buffer {
  const sr = 44100
  const n = sr
  const data = Buffer.alloc(n * 3)
  for (let i = 0; i < n; i += 1) {
    const v = Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 0x3fffff)
    data.writeIntLE(v, i * 3, 3)
  }
  const head = Buffer.alloc(44)
  head.write("RIFF", 0, "ascii")
  head.writeUInt32LE(36 + data.length, 4)
  head.write("WAVE", 8, "ascii")
  head.write("fmt ", 12, "ascii")
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20) // PCM
  head.writeUInt16LE(1, 22) // каналов
  head.writeUInt32LE(sr, 24)
  head.writeUInt32LE(sr * 3, 28)
  head.writeUInt16LE(3, 32)
  head.writeUInt16LE(24, 34)
  head.write("data", 36, "ascii")
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

withdrawSandboxDirEnv()
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv22-torn-hatch-${Date.now()}-${process.pid}`)
const forestCopy = join(sandboxDir, "files", "ForestMeditation")
await mkdir(forestCopy, { recursive: true })
for (const file of await readdir(FOREST_DIR)) await copyFile(join(FOREST_DIR, file), join(forestCopy, file))
await writeFile(join(forestCopy, BAD_CLIP), wav24()) // подмена В КОПИИ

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
/** Насколько пиксель отличается от фона (по самому сильному каналу). */
const diffAt = (aPx: CanvasPixels, aX: number, aY: number): number => {
  const o = (aY * aPx.w + aX) * 4
  return Math.max(Math.abs(aPx.data[o]! - BG[0]!), Math.abs(aPx.data[o + 1]! - BG[1]!), Math.abs(aPx.data[o + 2]! - BG[2]!))
}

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

/**
 * Профиль правого края: на каждой строке — самая правая закрашенная колонка в [x0, x1]; размах по строкам.
 * Прямой край даёт размах 0..1, рваный — глубину зубца.
 */
function edgeProfile(aPx: CanvasPixels, aX0: number, aX1: number, aYTop: number, aYBot: number): { rows: number; min: number; max: number; range: number } {
  let rows = 0
  let min = Infinity
  let max = -Infinity
  for (let y = Math.round(aYTop); y < Math.round(aYBot); y += 1) {
    for (let x = aX1; x >= aX0; x -= 1) {
      if (diffAt(aPx, x, y) > 3) {
        rows += 1
        min = Math.min(min, x)
        max = Math.max(max, x)
        break
      }
    }
  }
  return { rows, min, max, range: rows === 0 ? 0 : max - min }
}

/** Острота фазового профиля (x+y) mod 6: у диагональной штриховки с шагом 6 — пик, у сплошной заливки — плоско. */
function hatchRatio(aPx: CanvasPixels, aX0: number, aX1: number, aYTop: number, aYBot: number): number {
  const sums = new Array<number>(6).fill(0)
  const counts = new Array<number>(6).fill(0)
  for (let y = Math.round(aYTop); y < Math.round(aYBot); y += 1) {
    for (let x = Math.round(aX0); x < Math.round(aX1); x += 1) {
      const p = (x + y) % 6
      sums[p] = sums[p]! + diffAt(aPx, x, y)
      counts[p] = counts[p]! + 1
    }
  }
  const means = sums.map((aS, aI) => aS / Math.max(1, counts[aI]!))
  const overall = means.reduce((aA, aB) => aA + aB, 0) / 6
  return overall < 1 ? 0 : Math.max(...means) / overall
}

const meanVol = (aE: ScheduleEntry): number => (aE.volLStart + aE.volRStart) / 2
const rounded = (aSec: number): string => String(Math.round(aSec * 100) / 100)

try {
  // --- 1. Открыть Forest: id проекта и голоса ---
  const page1 = await browser.newPage({ viewport: { width: 1600, height: 1100 } })
  let projectId: string | null = null
  page1.on("request", (aReq) => {
    const m = /\/api\/projects\/section\?id=([^&]+)/u.exec(aReq.url())
    if (m !== null) projectId = decodeURIComponent(m[1]!)
  })
  await page1.goto(sandbox.appUrl, { waitUntil: "load" })
  await page1.waitForTimeout(800)
  await preloadFixture(page1, fixture)
  const voices = await waitFor(() => scheduleVoices(page1), (aV) => aV.length > 0, 60_000)
  check("расписание Forest загружено (движок отдал дамп при 24-битной подмене)", voices.length === 31, `голосов ${voices.length}`)
  const binaural = voices.find((aV) => aV.typeIndex !== 2)
  const real = voices.find((aV) => aV.typeIndex === 2 && aV.audioFilePath.split(/[\\/]/u).pop() === REAL_CLIP)
  const bad = voices.find((aV) => aV.typeIndex === 2 && aV.audioFilePath.split(/[\\/]/u).pop() === BAD_CLIP)
  if (real === undefined || bad === undefined || binaural === undefined) throw new Error(`нет голосов ${REAL_CLIP}/${BAD_CLIP}`)
  await waitFor(async () => projectId, (aId) => aId !== null, 30_000)
  if (projectId === null) throw new Error("id проекта не пойман")
  await page1.waitForTimeout(1500)
  await page1.close()
  await sleep(1500)

  // Сводки — тем же маршрутом, что берёт холст.
  const summaryOf = async (aPath: string): Promise<{ ok: boolean; durationSec?: number; reason?: string }> =>
    (await (await fetch(`${sandbox.baseUrl}/api/audio/clip-summary?path=${encodeURIComponent(aPath)}`)).json()) as { ok: boolean; durationSec?: number; reason?: string }
  const realSummary = await summaryOf(real.audioFilePath)
  const badSummary = await summaryOf(bad.audioFilePath)
  check("клип 26Nature загрузился (сводка ok)", realSummary.ok === true && (realSummary.durationSec ?? 0) > 100, JSON.stringify({ ok: realSummary.ok, durationSec: realSummary.durationSec }))
  check("24-битный 23Nature движок отказал (сводка ok:false с причиной)", badSummary.ok === false && (badSummary.reason ?? "") !== "", String(badSummary.reason))
  const clipSec = realSummary.durationSec!
  const reason = badSummary.reason ?? ""

  // Прогноз модели по дампу движка: запуск обрезан, если его отрезок короче клипа.
  const tears = real.entries
    .map((aE, aI) => ({ aE, aI, endSec: aE.startSec + aE.durationSec }))
    .filter((aT) => aT.aE.durationSec < clipSec - 0.05 && aT.endSec > WIN_A.startSec + 2 && aT.endSec < WIN_A.endSec - 2)
  console.log(`  · обрывы в окне A по дампу: ${tears.map((aT) => aT.endSec.toFixed(3)).join(", ")}; клип ${clipSec.toFixed(3)} с`)
  check("модель предсказывает два обрыва в окне A", tears.length === 2, String(tears.length))
  const straight = real.entries.findIndex((aE) => aE.durationSec > clipSec + 20 && aE.startSec + clipSec > WIN_B.startSec + 3 && aE.startSec + clipSec < WIN_B.endSec - 3)
  check("в окне B есть запуск с честным концом клипа (отрезок длиннее клипа)", straight >= 0, String(straight))
  const straightEntry = real.entries[straight]!
  const straightEnd = straightEntry.startSec + clipSec
  const nextOfStraight = real.entries[straight + 1]!
  const vStraightEnd = meanVol(straightEntry) + (meanVol(nextOfStraight) - meanVol(straightEntry)) * (clipSec / straightEntry.durationSec)

  // --- 2. Раскладка: бинауральная + две «Громкости» (живой клип, отказанный) + окно A ---
  const putSection = async (aName: string, aValue: unknown): Promise<number> =>
    (await fetch(`${sandbox.baseUrl}/api/projects/section`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: projectId, name: aName, value: aValue }),
    })).status
  const lanesStatus = await putSection("gtrackLanes", {
    lanes: [
      { id: 1, voiceIds: [binaural.id], mode: "base", modes: ["base"], hidden: false },
      { id: 2, voiceIds: [real.id], mode: "volume", modes: ["volume"], modeHeights: { volume: LANE_H }, hidden: false },
      { id: 3, voiceIds: [bad.id], mode: "volume", modes: ["volume"], modeHeights: { volume: LANE_H }, hidden: false },
    ],
  })
  const viewStatus = await putSection("viewTracks", { time: WIN_A, freq: null })
  check("раскладка и окно A записаны в проект песочницы", lanesStatus === 200 && viewStatus === 200, `${lanesStatus}/${viewStatus}`)

  // --- 3. Окно A ---
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } })
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await page.waitForTimeout(800)
  await preloadFixture(page, fixture)
  const realCanvas = page.locator('.gtrack-view[data-gtrack-lane="2"] canvas.gtrack-view__canvas').first()
  const badCanvas = page.locator('.gtrack-view[data-gtrack-lane="3"] canvas.gtrack-view__canvas').first()
  await realCanvas.waitFor({ timeout: 60_000 })
  await badCanvas.waitFor({ timeout: 60_000 })

  /** Размах правого края капсулы у каждого предсказанного обрыва + контроль «тело ровное». */
  const measureTears = async (): Promise<Array<{ at: number; edge: ReturnType<typeof edgeProfile>; body: ReturnType<typeof edgeProfile>; xEnd: number }>> => {
    const px = await readCanvas(realCanvas)
    const g = geometryOf(px, WIN_A)
    return tears.map((aT) => {
      const next = real.entries[aT.aI + 1]!
      const xEnd = Math.floor(g.timeToX(aT.endSec))
      const yTop = g.yOf(meanVol(next) * 0.55)
      const yBot = g.y0 - 2
      return {
        at: aT.endSec,
        xEnd,
        edge: edgeProfile(px, xEnd - 10, xEnd - 1, yTop, yBot),
        body: edgeProfile(px, xEnd - 50, xEnd - 41, yTop, yBot),
      }
    })
  }
  const torn = await waitFor(measureTears, (aM) => aM.every((aT) => aT.edge.range >= 2), 60_000)
  const pxA = await readCanvas(realCanvas)
  check("пиксели в CSS-пикселях (dpr = 1)", pxA.dpr === 1, String(pxA.dpr))
  for (const t of torn) {
    check(
      `[1] обрыв ${t.at.toFixed(3)} с: правый край капсулы рваный (размах закрашенной колонки по строкам ≥ 2 px)`,
      t.edge.rows >= 12 && t.edge.range >= 2,
      `строк ${t.edge.rows}, колонки ${t.edge.min}..${t.edge.max} при x-обрыва ${t.xEnd}, размах ${t.edge.range}`,
    )
    check(
      `[1] обрыв ${t.at.toFixed(3)} с: рваный край стоит у модельного обрыва (зуб достаёт до x-обрыва−3…−1)`,
      t.edge.max >= t.xEnd - 3 && t.edge.max <= t.xEnd - 1,
      `самая правая колонка ${t.edge.max} при x-обрыва ${t.xEnd}`,
    )
    check(`[1] обрыв ${t.at.toFixed(3)} с: тело капсулы в 41…50 px левее ровное (размах ≤ 1)`, t.body.rows >= 12 && t.body.range <= 1, `строк ${t.body.rows}, размах ${t.body.range}`)
  }
  if (process.env.PCV22_SHOT !== undefined) {
    await realCanvas.screenshot({ path: `${process.env.PCV22_SHOT}-lane2.png` })
    await badCanvas.screenshot({ path: `${process.env.PCV22_SHOT}-lane3.png` })
  }

  // --- 4. Штриховка отказанного клипа ---
  const badSeg = bad.entries.find((aE) => aE.startSec <= 70 && aE.startSec + aE.durationSec >= 120)
  if (badSeg === undefined) throw new Error("у 23Nature нет отрезка, покрывающего 70…120 с")
  const vBad = meanVol(badSeg)
  const measureHatch = async (): Promise<{ ratio: number; above: number }> => {
    const px = await readCanvas(badCanvas)
    const g = geometryOf(px, WIN_A)
    const x0 = g.timeToX(70)
    const x1 = g.timeToX(120)
    const ratio = hatchRatio(px, x0, x1, g.yOf(vBad * 0.55), g.y0 - 2)
    // над кривой (значения 0.25…0.40 при громкости ≈ 0.17) — пусто
    let above = 0
    for (let y = Math.round(g.yOf(0.4)); y < Math.round(g.yOf(0.25)); y += 1) {
      for (let x = Math.round(x0); x < Math.round(x1); x += 1) if (diffAt(px, x, y) > 8) above += 1
    }
    return { ratio, above }
  }
  const hatched = await waitFor(measureHatch, (aM) => aM.ratio >= 1.5, 60_000)
  check("[2] отказанный клип: под кривой диагональная штриховка (острота фазового профиля (x+y) mod 6 ≥ 1.5)", hatched.ratio >= 1.5, `острота ${hatched.ratio.toFixed(2)}`)
  check("[2] штриховка только под кривой (над ней пусто)", hatched.above === 0, `закрашенных пикселей над кривой: ${hatched.above}`)

  // Контроль: «Клипы» выключены — обычная заливка (профиль плоский); включены — снова штриховка.
  const clipsToggle = async (aLaneIndex: number): Promise<void> => {
    await badCanvas.scrollIntoViewIfNeeded()
    const box = (await badCanvas.boundingBox())!
    await page.mouse.move(box.x + 2, box.y + 2)
    await openLaneFormAt(page, aLaneIndex)
    const toggle = page.locator(".lane-view__band--clips").first()
    await toggle.waitFor({ timeout: 5000 })
    await toggle.click()
    await page.keyboard.press("Escape")
    await page.waitForTimeout(300)
  }
  await clipsToggle(2)
  const plain = await waitFor(measureHatch, (aM) => aM.ratio < 1.15, 10_000)
  check("[2] «Клипы» выключены — штриховки нет, обычная заливка (профиль плоский)", plain.ratio < 1.15 && plain.ratio > 0, `острота ${plain.ratio.toFixed(2)}`)
  await clipsToggle(2)
  const again = await waitFor(measureHatch, (aM) => aM.ratio >= 1.5, 10_000)
  check("[2] «Клипы» включены обратно — штриховка вернулась", again.ratio >= 1.5, `острота ${again.ratio.toFixed(2)}`)

  // --- 5. Подсказки ---
  const tooltipText = async (): Promise<string> =>
    noWs(await page.evaluate(() => {
      const name = [...document.querySelectorAll(".gtrack-view__tooltip-name")].map((aE) => aE.textContent ?? "").join("|")
      const grid = [...document.querySelectorAll(".gtrack-view__tooltip-grid")].map((aE) => aE.textContent ?? "").join("|")
      return `${name}||${grid}`
    }))
  const hover = async (aCanvas: Locator, aX: number, aY: number): Promise<void> => {
    await aCanvas.scrollIntoViewIfNeeded()
    const box = (await aCanvas.boundingBox())!
    await page.mouse.move(box.x + 3, box.y + 3)
    await page.waitForTimeout(150)
    await page.mouse.move(box.x + aX - 10, box.y + aY, { steps: 3 })
    await page.mouse.move(box.x + aX, box.y + aY, { steps: 3 })
  }
  const pxR = await readCanvas(realCanvas)
  const gR = geometryOf(pxR, WIN_A)
  const tear2 = tears[1]!
  const launch = real.entries[tear2.aI]!
  const next = real.entries[tear2.aI + 1]!
  const tMid = (launch.startSec + tear2.endSec) / 2
  const vMid = meanVol(launch) + (meanVol(next) - meanVol(launch)) * 0.5
  await hover(realCanvas, gR.timeToX(tMid), gR.yOf(vMid / 2))
  const capsuleTip = await waitFor(tooltipText, (aT) => aT.includes("Звучит"), 3000)
  const expectedRows = [
    `Файл${REAL_CLIP}`,
    `Точка${tear2.aI + 1}/`,
    `Звучит${rounded(launch.durationSec)}сиз${rounded(launch.durationSec)}с`,
    `Обрезанда—клип${rounded(clipSec)}с`,
    `L/R${launch.volLStart.toFixed(3)}/${launch.volRStart.toFixed(3)}`,
  ]
  check("[4] над капсулой: имя голоса, файл, точка, «звучит X с из Y с», «обрезан», L/R", capsuleTip.startsWith(REAL_CLIP) && expectedRows.every((aR) => capsuleTip.includes(aR)), capsuleTip.slice(0, 220))

  const pxB = await readCanvas(badCanvas)
  const gB = geometryOf(pxB, WIN_A)
  await hover(badCanvas, gB.timeToX(95), gB.yOf(vBad / 2))
  const hatchTip = await waitFor(tooltipText, (aT) => aT.includes("Клип"), 3000)
  check("[4] над штриховкой: файл и отказ движка с его словами", hatchTip.includes(`Файл${BAD_CLIP}`) && hatchTip.includes(noWs(`движок не загрузит файл: ${reason}`)), hatchTip.slice(0, 220))

  // Вершина (точка 3 голоса 26Nature, начало запуска после второго обрыва) главнее капсулы: подсказка вершины.
  await hover(realCanvas, gR.timeToX(tear2.endSec), gR.yOf(meanVol(next)))
  const overVertex = await waitFor(async () => await realCanvas.evaluate((aEl) => aEl.classList.contains("gtrack-view__canvas--point")), (aOn) => aOn, 3000)
  const vertexTip = await waitFor(tooltipText, (aT) => aT.includes("Hz"), 3000)
  check("[4] над вершиной побеждает вершина: хит-тест приложения и её подсказка, не капсулы", overVertex && vertexTip.includes("Hz") && !vertexTip.includes("Звучит"), vertexTip.slice(0, 160))
  await page.mouse.move(2, 2)

  // --- 6. Панель «Проблемы расписания» ---
  const badge = page.locator('[aria-label="Проблемы расписания"]')
  const cell = page.locator('[data-panel-cell="lint-problems"]')
  check("до клика панели проблем в доке нет (предусловие)", (await cell.count()) === 0)
  await badge.waitFor({ timeout: 10_000 })
  await badge.click()
  await cell.waitFor({ timeout: 10_000 })
  await page.waitForTimeout(500)
  const messages = await cell.locator(".lint-problems__body > .q-list > .q-item .lint-problems__msg").allTextContents()
  const unloadable = messages.filter((aM) => aM.includes("движок не загрузит аудиофайл"))
  check("[3] в панели ровно одна строка «движок не загрузит аудиофайл»", unloadable.length === 1, `${unloadable.length} из ${messages.length} строк`)
  check("[3] строка про 23Nature.wav и несёт слова движка", unloadable.length === 1 && unloadable[0]!.includes(BAD_CLIP) && unloadable[0]!.includes(reason), unloadable[0] ?? "")
  check("[3] про 26Nature (клип загрузился) и обрезки строк нет", !messages.some((aM) => aM.includes(REAL_CLIP) && aM.includes("движок")), `строк ${messages.length}`)
  const iconNames = await cell.locator(".lint-problems__body > .q-list > .q-item", { hasText: "движок не загрузит аудиофайл" }).locator(".q-icon").first().textContent()
  check("[3] строка — ошибка (иконка error)", (iconNames ?? "").trim() === "error", String(iconNames))
  await page.close()

  // --- 7. Окно B: честный конец клипа — край прямой ---
  const view2 = await putSection("viewTracks", { time: WIN_B, freq: null })
  check("окно B записано", view2 === 200, String(view2))
  const pageB = await browser.newPage({ viewport: { width: 1600, height: 1100 } })
  await pageB.goto(sandbox.appUrl, { waitUntil: "load" })
  await pageB.waitForTimeout(800)
  await preloadFixture(pageB, fixture)
  const canvasB = pageB.locator('.gtrack-view[data-gtrack-lane="2"] canvas.gtrack-view__canvas').first()
  await canvasB.waitFor({ timeout: 60_000 })
  const measureStraight = async (): Promise<{ edge: ReturnType<typeof edgeProfile>; xEnd: number }> => {
    const px = await readCanvas(canvasB)
    const g = geometryOf(px, WIN_B)
    const xEnd = Math.floor(g.timeToX(straightEnd))
    return { xEnd, edge: edgeProfile(px, xEnd - 10, xEnd + 4, g.yOf(vStraightEnd * 0.55), g.y0 - 2) }
  }
  const straightM = await waitFor(measureStraight, (aM) => aM.edge.rows >= 12, 60_000)
  check(
    `контроль: конец клипа без обрыва (${straightEnd.toFixed(3)} с) — край прямой (размах ≤ 1 px)`,
    straightM.edge.rows >= 12 && straightM.edge.range <= 1,
    `строк ${straightM.edge.rows}, колонки ${straightM.edge.min}..${straightM.edge.max} при x-конца ${straightM.xEnd}, размах ${straightM.edge.range}`,
  )
  await pageB.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
console.log(failures === 0 ? "probe-pcv22-torn-hatch: OK" : `probe-pcv22-torn-hatch: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
