// Проба pcm-viz PCV2.1 (PCV-D5, PCV-D6): капсулы клипов на дорожке «Громкость» в живом приложении.
//
// Что спрашивается у приложения (а не у юнитов):
//   [1] дорожка PCM-голоса `21Nature` БЕЗ поля clipBand в раскладке (так выглядит каждая раскладка,
//       сохранённая до PCV2.1) показывает капсулы сама — умолчание «включено для PCM» (п. 7 плана);
//   [2] пиксели: в окне звучания клипа (от точки на длину клипа) — заливка цвета голоса под кривой; после
//       конца клипа до следующей точки — пусто (фон), кроме пунктира самой кривой;
//   [3] тяга вершины громкости (Ctrl-драг по вертикали) меняет точку — капсулы её не перехватывают;
//   [4] «Клипы» выключены в меню вида — окно звучания пустеет, кривая остаётся.
//
// Окно звучания — по ДАМПУ ДВИЖКА: точка = начало записи (`startSec`), длина звучания = min(клип,
// длительность записи); длина клипа — из ответа сервера `/api/audio/clip-summary` (PCV-D3). Это не вторая
// модель: правило «клип с начала в каждой точке, обрезан концом отрезка» и есть то, что запер замок
// соответствия PCV1.3 на рендере движка.
//
// БЕЗОПАСНОСТЬ: корпус Forest только ЧИТАЕТСЯ — в одноразовую песочницу копируются байты файлов
// (память corpus-junction-rollback-wipes-real-corpus), раскладка и окно времени пишутся в ЕЁ проект.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/probe-pcv21-clip-capsules.ts [--headed]
import { copyFile, mkdir, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3394)
const FOREST_DIR = join(import.meta.dirname, "..", "corpus", "forest", "files", "ForestMeditation")
const CLIP = "21Nature.wav"

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

withdrawSandboxDirEnv()
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv21-capsules-${Date.now()}-${process.pid}`)
const forestCopy = join(sandboxDir, "files", "ForestMeditation")
await mkdir(forestCopy, { recursive: true })
for (const file of await readdir(FOREST_DIR)) await copyFile(join(FOREST_DIR, file), join(forestCopy, file))

const sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const fixture = sandbox.fixturePaths.find((aPath) => aPath.endsWith("ForestMeditation.gnaural"))
if (fixture === undefined) throw new Error("ForestMeditation.gnaural не попал в песочницу")
const browser = await chromium.launch({ headless: !headed })

interface ScheduleVoice {
  readonly id: number
  readonly typeIndex: number
  readonly description: string
  readonly audioFilePath: string
  readonly entries: readonly { readonly startSec: number; readonly durationSec: number; readonly volLStart: number; readonly volRStart: number }[]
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
/** Сколько пикселей прямоугольника (CSS-координаты) отличаются от фона и от сетки больше порога. */
function inkCount(aPx: CanvasPixels, aX0: number, aX1: number, aY0: number, aY1: number): { ink: number; total: number } {
  let ink = 0
  let total = 0
  for (let y = Math.round(aY0 * aPx.dpr); y < Math.round(aY1 * aPx.dpr); y += 1) {
    for (let x = Math.round(aX0 * aPx.dpr); x < Math.round(aX1 * aPx.dpr); x += 1) {
      const o = (y * aPx.w + x) * 4
      const d = (aRef: number[]): number => Math.max(Math.abs(aPx.data[o]! - aRef[0]!), Math.abs(aPx.data[o + 1]! - aRef[1]!), Math.abs(aPx.data[o + 2]! - aRef[2]!))
      total += 1
      // порог видимости ~8/255 (память exact-equality-on-float-pixels)
      if (d(BG) > 8 && d(GRID) > 8) ink += 1
    }
  }
  return { ink, total }
}

try {
  // --- 1. Открыть Forest, узнать проект и голос ---
  const page1 = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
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
  const pcm = voices.find((aV) => aV.typeIndex === 2 && aV.audioFilePath.endsWith(`\\${CLIP}`))
  if (pcm === undefined || binaural === undefined) throw new Error(`нет голоса ${CLIP}`)
  await waitFor(async () => projectId, (aId) => aId !== null, 30_000)
  if (projectId === null) throw new Error("id проекта не пойман")
  await page1.waitForTimeout(1500)
  await page1.close()
  await sleep(1500)

  // Сводка клипа — тем же маршрутом, что берёт холст.
  const summary = (await (await fetch(`${sandbox.baseUrl}/api/audio/clip-summary?path=${encodeURIComponent(pcm.audioFilePath)}`)).json()) as { ok: boolean; durationSec: number }
  check("сервер отдал сводку клипа", summary.ok === true && summary.durationSec > 4, JSON.stringify({ ok: summary.ok, durationSec: summary.durationSec }))
  const clipSec = summary.durationSec

  // Запуск, после которого есть заметная тишина: отрезок длиннее клипа хотя бы на 6 с.
  const launch = pcm.entries.find((aE, aI) => aI > 0 && aE.durationSec > clipSec + 6 && (aE.volLStart + aE.volRStart) / 2 > 0.05)
  if (launch === undefined) throw new Error("у голоса нет отрезка длиннее клипа")
  const winStart = launch.startSec - 2
  const winEnd = launch.startSec + clipSec + 6
  console.log(`  · голос #${pcm.id} ${CLIP}: клип ${clipSec.toFixed(3)} с; запуск ${launch.startSec.toFixed(3)} с, отрезок ${launch.durationSec.toFixed(3)} с; окно ${winStart.toFixed(2)}..${winEnd.toFixed(2)}`)

  // --- 2. Раскладка: дорожка бинаурального + дорожка 21Nature в «Громкости» БЕЗ поля clipBand; окно ---
  const putSection = async (aName: string, aValue: unknown): Promise<number> =>
    (await fetch(`${sandbox.baseUrl}/api/projects/section`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: projectId, name: aName, value: aValue }),
    })).status
  const lanesStatus = await putSection("gtrackLanes", {
    lanes: [
      { id: 1, voiceIds: [binaural.id], mode: "base", modes: ["base"], hidden: false },
      { id: 2, voiceIds: [pcm.id], mode: "volume", modes: ["volume"], hidden: false },
    ],
  })
  const viewStatus = await putSection("viewTracks", { time: { startSec: winStart, endSec: winEnd }, freq: null })
  check("раскладка и окно записаны в проект песочницы", lanesStatus === 200 && viewStatus === 200, `${lanesStatus}/${viewStatus}`)

  // --- 3. Открыть снова: капсулы по умолчанию ---
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await page.waitForTimeout(800)
  await preloadFixture(page, fixture)
  const laneCanvas = page.locator('.gtrack-view[data-gtrack-lane="2"] canvas.gtrack-view__canvas').first()
  await laneCanvas.waitFor({ timeout: 60_000 })

  const geometry = async (): Promise<{ timeToX: (aSec: number) => number; y0: number; yOf: (aV: number) => number; px: CanvasPixels }> => {
    const px = await readCanvas(laneCanvas)
    const plotX = 46
    const plotW = Math.max(1, px.cssW - 46 - 8)
    const plotY = 10 // ось времени у первой дорожки — сверху, у второй нет (AXIS_PLAIN_MARGIN)
    const plotH = Math.max(1, px.cssH - 10 - 10)
    const timeToX = (aSec: number): number => plotX + ((aSec - winStart) / (winEnd - winStart)) * plotW
    const yOf = (aV: number): number => plotY + 6 + (1 - aV) * Math.max(1, plotH - 12)
    return { timeToX, y0: yOf(0), yOf, px }
  }

  const volAtLaunch = (launch.volLStart + launch.volRStart) / 2
  /** Окно звучания (без краёв) и тишина после клипа — сколько «чернил» под кривой. */
  const measure = async (): Promise<{ sounding: { ink: number; total: number }; silent: { ink: number; total: number } }> => {
    const g = await geometry()
    const yTop = g.yOf(volAtLaunch * 0.6) // под кривой с запасом: ни линия, ни её пунктир сюда не попадают
    const yBot = g.y0 - 2
    const sounding = inkCount(g.px, g.timeToX(launch.startSec + 0.3), g.timeToX(launch.startSec + clipSec - 0.3), yTop, yBot)
    const silent = inkCount(g.px, g.timeToX(launch.startSec + clipSec + 0.4), g.timeToX(winEnd - 0.4), yTop, yBot)
    return { sounding, silent }
  }

  const first = await waitFor(measure, (aM) => aM.sounding.ink > aM.sounding.total * 0.5, 60_000)
  check("[1][2] капсула по умолчанию: окно звучания закрашено", first.sounding.ink > first.sounding.total * 0.5, `${first.sounding.ink}/${first.sounding.total} пикселей`)
  check("[2] после конца клипа под кривой — пусто", first.silent.ink === 0, `${first.silent.ink}/${first.silent.total} пикселей`)
  // Снимок дорожки — глазами (PCV21_SHOT=<путь к .png>).
  if (process.env.PCV21_SHOT !== undefined) await laneCanvas.screenshot({ path: process.env.PCV21_SHOT })

  // --- 4. «Клипы» выключить и включить в меню вида дорожки ---
  // Без «Клипов» возвращается обычная заливка под кривой: окно тишины закрашивается так же, как окно
  // звучания (отличие капсулы пропало); включение обратно снова оставляет тишину пустой. Проверка — ДО
  // драга: громкость точки запуска ещё та, при которой заливка видна (громкость 0 не дала бы ничего).
  const box = (await laneCanvas.boundingBox())!
  const clipsToggle = async (): Promise<void> => {
    await page.mouse.move(box.x + 2, box.y + 2)
    await page.locator(".lane-view__caret").nth(1).click()
    const toggle = page.locator(".lane-view__band--clips").first()
    await toggle.waitFor({ timeout: 5000 })
    await toggle.click()
    await page.keyboard.press("Escape")
    await page.waitForTimeout(300)
  }
  await page.mouse.move(box.x + 2, box.y + 2)
  await page.locator(".lane-view__caret").nth(1).click()
  await page.locator(".lane-view__band--clips").first().waitFor({ timeout: 5000 })
  const menuBands = await page.locator(".lane-view__menu .lane-view__band").allTextContents()
  check("строка «Клипы» в меню PCM-дорожки", menuBands.some((aT) => aT.includes("Клипы")), menuBands.join(" | "))
  await page.keyboard.press("Escape")
  await page.waitForTimeout(300)
  await clipsToggle()
  const off = await waitFor(measure, (aM) => aM.silent.ink > aM.silent.total * 0.9, 10_000)
  check("[4] «Клипы» выключены — тишина после клипа закрашена обычной заливкой, как звучание", off.silent.ink > off.silent.total * 0.9 && off.sounding.ink > off.sounding.total * 0.9, `звучание ${off.sounding.ink}/${off.sounding.total}, тишина ${off.silent.ink}/${off.silent.total}`)
  await clipsToggle()
  const on = await waitFor(measure, (aM) => aM.silent.ink === 0, 10_000)
  check("[4] «Клипы» включены обратно — тишина снова пуста", on.silent.ink === 0 && on.sounding.ink > on.sounding.total * 0.5, `звучание ${on.sounding.ink}/${on.sounding.total}, тишина ${on.silent.ink}/${on.silent.total}`)

  // --- 5. Тяга вершины громкости под капсулами: точка запуска вверх ---
  const g = await geometry()
  const vx = g.timeToX(launch.startSec)
  const vy = g.yOf(volAtLaunch)
  await page.mouse.move(box.x + vx, box.y + vy)
  const overVertex = await waitFor(async () => await laneCanvas.evaluate((aEl) => aEl.classList.contains("gtrack-view__canvas--point")), (aOn) => aOn, 3000)
  const tipRow = async (): Promise<string> =>
    await page.evaluate(() => [...document.querySelectorAll(".gtrack-view__tooltip-grid")].map((aG) => aG.textContent ?? "").join(" | "))
  const before = await tipRow()
  check("[3] курсор над вершиной запуска (хит-тест приложения)", overVertex, before.slice(0, 120))
  // Вверх на 20 px (громкость растёт; вниз она упёрлась бы в 0 и не сказала бы ничего о жесте).
  await page.keyboard.down("Control")
  await page.mouse.down()
  for (let i = 1; i <= 8; i += 1) await page.mouse.move(box.x + vx, box.y + vy - (i * 20) / 8)
  await page.mouse.up()
  await page.keyboard.up("Control")
  await page.mouse.move(box.x + 2, box.y + 2)
  await page.waitForTimeout(600)
  // Где вершина теперь — решает хит-тест приложения: колонка сканируется сверху вниз (как canvas-drag).
  let after = ""
  for (let y = 4; y < box.height - 4; y += 3) {
    await page.mouse.move(box.x + vx, box.y + y)
    if (await laneCanvas.evaluate((aEl) => aEl.classList.contains("gtrack-view__canvas--point"))) {
      after = await tipRow()
      break
    }
  }
  const lr = (aText: string): string | undefined => /L\/R\s*([\d.]+ \/ [\d.]+)/u.exec(aText)?.[1]
  check("[3] Ctrl-драг вершины поменял громкость точки", lr(before) !== undefined && lr(after) !== undefined && lr(before) !== lr(after), `L/R до ${lr(before)} → после ${lr(after)}`)

  // Меню бинауральной дорожки — без «Клипов».
  await page.locator(".lane-view__caret").nth(0).click()
  await page.waitForTimeout(400)
  const binauralClips = await page.locator(".lane-view__menu .lane-view__band--clips").count()
  check("у дорожки без PCM строки «Клипы» нет", binauralClips === 0, `найдено ${binauralClips}`)
  await page.keyboard.press("Escape")
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
console.log(failures === 0 ? "probe-pcv21-clip-capsules: OK" : `probe-pcv21-clip-capsules: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
