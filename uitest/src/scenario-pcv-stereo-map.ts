// ЗАМОК T-182 (QA-I99) — pcm-viz PCV3.6: «Стерео-карта» (PCV-D12) и общая шапка: скрыта по умолчанию, кружки, пиксель, подсказка, клик, перемотка, шапки. Заведён из пробы PCV3.5 (probe-pcv35-stereo-map.ts) без
// изменения мер; красный на коде до PCV3.1. Ниже — шапка пробы.
//
// pcm-viz PCV3.5 (PCV-D9, PCV-D12, PCV-D13) — проба общего графика «Стерео-карта», на байтовой копии Forest.
//
// «Стерео-карта (вариант 5): по X время, по Y фактический баланс запуска, площадь кружка — средний уровень запуска;
// заливка — тембр, обводка — цвет голоса. Подсказка и клик — как у партитуры.» «Время × баланс L/R, каждый запуск —
// кружок по уровню.»
//
//   [1] по умолчанию графика на экране нет, а в списке «Скрытые дорожки» он есть; возврат из списка показывает его и
//       пишет `graphs["stereo-map"]` в секцию проекта `overallGraphs`;
//   [2] включённый секцией проекта график (вместе с партитурой и «Громкостью по голосам» — для проверки общей шапки):
//       `data-stereo-map-circles` = числу запусков слышимых PCM-голосов с готовой сводкой, чей старт в окне просмотра
//       (число — ПРОДАКШЕН-функциями pcm-stereo-map.ts под bun, не переписанными здесь), высота холста = 11 строк (10
//       интервалов по 0,2 баланса и по полстроки запаса);
//   [3] пиксели: в рассчитанном центре изолированного кружка — чернила тембровой заливки (цвет — тот же, что даёт холст
//       для строки `hsl(...)` модели), за его краем — пусто; в рассчитанном пустом месте — ни чернил;
//   [4] подсказка над кружком: файл, баланс (то же число, что у модели) и уровень в dBFS;
//   [5] клик по пустому месту перематывает («Позиция» изменилась) и «Свойства точки» не открывает;
//   [6] общая шапка (OverallGraphHeader) всех трёх графиков: DOM-крючки (`data-focus-stop`, `data-block-id`,
//       `data-*-hide`), вид (внутренние части шапки получили стили TracksPanel через :deep — ширина захвата 10px, кегль
//       заголовка 11px, рамка кнопки), фокус по нажатию, перетаскивание блока начинается за захват, свёртка пишется в
//       проект и прячет стопку графика, скрытие убирает график в список скрытых (и возврат из списка его возвращает);
//   [7] клик по кружку открывает «Свойства точки» на его точке запуска (номер точки, голос), корень карты отражает выбор
//       (`data-selected-voice/-point`), у кружка — яркое кольцо выбора.
//
// Модель считает bun (проба идёт под node, а `../protocol` без расширения node не разрешает): та же проба, запущенная с
// `--model <вход> <выход>` под bun.exe рабочего пространства — отдельного файла нет.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-stereo-map.ts [--headed]
import { spawnSync } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import type { Locator, Page } from "playwright"

const MODEL_AT = process.argv.indexOf("--model")

const PLOT_LEFT = 46 // GTRACK_AXIS_MARGIN.left
const PLOT_RIGHT = 8 // GTRACK_AXIS_MARGIN.right
const WIN = { startSec: 40, endSec: 220 }
/** Зазор между кружками в px, при котором кружок считается изолированным. */
const CLEARANCE_PX = 6

interface ModelJob {
  schedule: { cyclic?: boolean; voices: { id: number; typeIndex: number; description: string; audioFilePath: string; entries: unknown[] }[] }
  summaries: Record<string, { ok: boolean } & Record<string, unknown>>
  audible: number[]
  rowH: number
  plotW: number
  win: { startSec: number; endSec: number }
}
interface ModelOut {
  /** Запусков PCM-голосов с готовой сводкой у слышимых голосов (до отсева беззвучных). */
  launches: number
  circles: number
  inView: number
  maxLevel: number
  /** Изолированный кружок для клика и пикселей (координаты холста, px). */
  target: { x: number; y: number; r: number; voiceId: number; pointIndex: number; startSec: number; balance: number; balanceText: string; fill: string; name: string } | null
  /** Место без кружков на расстоянии CLEARANCE_PX от любого. */
  empty: { x: number; y: number; clearance: number } | null
}

// ── режим bun: модель (продакшен-функции) ───────────────────────────────────────────────────────────────────────────────
if (MODEL_AT >= 0) {
  const job = JSON.parse(await readFile(process.argv[MODEL_AT + 1]!, "utf8")) as ModelJob
  const { segmentsToPoints } = await import("../../../GnauralCore/ui/composables/gtrack-model.ts")
  const { clipShapeFromSummary, pcmClipLaunches } = await import("../../../GnauralCore/ui/composables/pcm-clip-events.ts")
  const { pcmTimbreColor, pcmTimbreScale } = await import("../../../GnauralCore/ui/composables/pcm-timbre.ts")
  const map = await import("../../../GnauralCore/ui/composables/pcm-stereo-map.ts")
  const audible = new Set(job.audible)
  const pcm = job.schedule.voices.filter((v) => v.typeIndex === 2 && v.audioFilePath !== "")
  // Те же правила, что у хозяина (TracksPanel/OverallStereoMapView): слышимый голос, файл, сводка готова (не отказ).
  const members = pcm.filter((v) => audible.has(v.id) && job.summaries[v.audioFilePath]?.ok === true)
  const sources = members.map((v) => {
    const summary = job.summaries[v.audioFilePath] as unknown as { rmsL: number; rmsR: number }
    return {
      voiceId: v.id,
      points: segmentsToPoints(v.entries as never[], job.schedule.cyclic ?? true),
      shape: clipShapeFromSummary(job.summaries[v.audioFilePath] as never),
      rmsL: summary.rmsL,
      rmsR: summary.rmsR,
    }
  })
  const launches = sources.reduce((n, s) => n + pcmClipLaunches(s.points, s.shape.durationSec).length, 0)
  const circles = map.stereoMapCircles(sources)
  const inView = map.stereoMapInView(circles, job.win)
  const maxLevel = map.stereoMapMaxLevel(circles)
  // Шкала тембра проекта — как в TracksPanel: центроиды всех PCM-голосов проекта с готовой сводкой.
  const scale = pcmTimbreScale(pcm.map((v) => (job.summaries[v.audioFilePath]?.ok === true ? ((job.summaries[v.audioFilePath] as { centroidHz?: number | null }).centroidHz ?? null) : null)))
  const plotX = PLOT_LEFT
  const xOf = (aSec: number): number => plotX + ((aSec - job.win.startSec) / (job.win.endSec - job.win.startSec)) * job.plotW
  const radius = (c: { level: number }): number => map.stereoCircleDiameter(c.level, maxLevel, job.rowH) / 2
  const spots = inView.map((c) => ({ c, x: xOf(c.startSec), y: map.stereoMapY(c.balance, job.rowH), r: radius(c) }))
  // Изолированный кружок покрупнее: радиус ≥ 4 px (центр точно в заливке), не у края области построения.
  let target: ModelOut["target"] = null
  let best = 0
  for (const a of spots) {
    if (a.r < 4 || a.x - a.r < plotX + 4 || a.x + a.r > plotX + job.plotW - 4) continue
    const free = spots.every((b) => b === a || Math.hypot(a.x - b.x, a.y - b.y) > a.r + b.r + CLEARANCE_PX)
    if (free && a.r > best) {
      best = a.r
      const voice = members[a.c.source]!
      target = {
        x: a.x, y: a.y, r: a.r, voiceId: a.c.voiceId, pointIndex: a.c.pointIndex, startSec: a.c.startSec, balance: a.c.balance,
        balanceText: map.formatBalance(a.c.balance),
        fill: scale === null ? "" : pcmTimbreColor(scale, (job.summaries[voice.audioFilePath] as { centroidHz?: number | null }).centroidHz ?? null),
        name: voice.description,
      }
    }
  }
  // Пустое место: полпути между делениями (не на линии сетки), как можно дальше от любого кружка.
  let empty: ModelOut["empty"] = null
  for (let k = 0; k < map.STEREO_MAP_INTERVALS; k += 1) {
    const y = job.rowH + k * job.rowH
    for (let x = plotX + 10; x < plotX + job.plotW - 10; x += 3) {
      const clearance = spots.reduce((m, s) => Math.min(m, Math.hypot(x - s.x, y - s.y) - s.r), Number.POSITIVE_INFINITY)
      if (empty === null || clearance > empty.clearance) empty = { x, y, clearance }
    }
  }
  const out: ModelOut = { launches, circles: circles.length, inView: inView.length, maxLevel, target, empty }
  const { writeFileSync } = await import("node:fs")
  writeFileSync(process.argv[MODEL_AT + 2]!, JSON.stringify(out))
  process.exit(0)
}

// ── режим node: проба ────────────────────────────────────────────────────────────────────────────────────────────────────
const { chromium } = await import("playwright")
const { check, finish, info, say } = await import("./et-scenario-kit.ts")
const { PCM_TYPE_INDEX, firstOpen, forestSandbox, inkCount, openForest, putSection, readCanvas, readSection, waitFor } = await import("./pcm-clip-kit.ts")
const { uitestPort, withdrawSandboxDirEnv } = await import("./uitest-env.ts")

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3451)
const GRAPH = "[data-overall-stereo-map]"
const HIDDEN_BUTTON = 'button[aria-label="Скрытые полосы"]'
const TITLES = { "stereo-map": "Стерео-карта", score: "Партитура", "voice-levels": "Громкость по голосам" } as const

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-stereo-map-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })
const noFollow = async (aPage: Page): Promise<void> => {
  // «Показывать выбранную точку» выключена: иначе выбор точки сдвигает окно графиков.
  await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
  // LNP-D6 (lane-panel LNP1.1): выпадашка «Скрытые» в тулбаре — по настройке, умолчание выкл; сценарий читает её список.
  await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-lane-hidden-toolbar-dropdown", "true") })
}

interface DumpVoice { id: number; typeIndex: number; muted: boolean; description: string; audioFilePath: string; entries: unknown[] }
interface DumpSchedule { cyclic?: boolean; voices: DumpVoice[] }
/** Расписание целиком из стора аудио (дамп движка с секцией голосов проекта: muted — глушение проекта). */
const dumpSchedule = async (aPage: Page): Promise<DumpSchedule | null> =>
  (await aPage.evaluate(() => {
    type Store = { gnauralSchedule: unknown }
    const root = document.querySelector("#q-app") as { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } } | null
    const schedule = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.gnauralSchedule ?? null
    return schedule === null ? null : JSON.parse(JSON.stringify(schedule))
  })) as DumpSchedule | null

/** Строки списка «Скрытые дорожки» (кнопки нет — список пуст). */
const hiddenItems = async (aPage: Page): Promise<string[]> => {
  const button = aPage.locator(HIDDEN_BUTTON).first()
  if ((await button.count()) === 0) return []
  await button.click()
  await aPage.locator(".q-menu .q-item").first().waitFor({ timeout: 10_000 })
  const items = await aPage.evaluate(() => [...document.querySelectorAll(".q-menu .q-item")].map((aEl) => (aEl.textContent ?? "").trim()))
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(300)
  return items
}
const restoreFromList = async (aPage: Page, aTitle: string): Promise<void> => {
  await aPage.locator(HIDDEN_BUTTON).first().click()
  await aPage.locator(".q-menu .q-item", { hasText: aTitle }).first().click()
}

interface Pixels { cssW: number; cssH: number; dpr: number; w: number; data: number[] }
const pixelAt = (aPx: Pixels, aX: number, aY: number): number[] => {
  const o = (Math.round(aY * aPx.dpr) * aPx.w + Math.round(aX * aPx.dpr)) * 4
  return [aPx.data[o]!, aPx.data[o + 1]!, aPx.data[o + 2]!]
}
const near = (aA: readonly number[], aB: readonly number[], aTol: number): boolean => aA.every((v, i) => Math.abs(v - aB[i]!) <= aTol)

/** Холст карты в рабочей зоне окна (под плавающей панелью и над строкой состояния) и его рамка в координатах окна. */
async function placeCanvas(aPage: Page, aRoot: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  await aRoot.scrollIntoViewIfNeeded()
  let box = (await aRoot.locator("canvas").boundingBox())!
  if (box.y < 150 || box.y + box.height > 600) {
    await aPage.evaluate((aDelta) => { (document.querySelector(".tracks-panel__scroll") as HTMLElement).scrollTop += aDelta }, box.y - 300)
    await aPage.waitForTimeout(400)
    box = (await aRoot.locator("canvas").boundingBox())!
  }
  return box
}

let modelRuns = 0
/** Модель (продакшен-функции под bun) для данных страницы и геометрии холста. */
async function runModel(aJob: ModelJob): Promise<ModelOut> {
  modelRuns += 1
  await mkdir(sandboxDir, { recursive: true })
  const inFile = join(sandboxDir, `model-${modelRuns}-in.json`)
  const outFile = join(sandboxDir, `model-${modelRuns}-out.json`)
  await writeFile(inFile, JSON.stringify(aJob))
  const bunExe = fileURLToPath(new URL("../../server/bun.exe", import.meta.url))
  const run = spawnSync(bunExe, [fileURLToPath(import.meta.url), "--model", inFile, outFile], { encoding: "utf8", timeout: 300_000, maxBuffer: 64 * 1024 * 1024 })
  if (run.status !== 0) throw new Error(`модель (bun) упала: ${run.status} ${run.stderr}${run.stdout}`)
  return JSON.parse(await readFile(outFile, "utf8")) as ModelOut
}

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  // Одна дорожка «Базовая частота» со ВСЕМИ голосами: клик по кружку ищет ближайшую видимую дорожку с голосом (onScoreSelectPoint);
  // PCM-голос в частотных режимах не рисуется (PCV-D17) — дорожка дешёвая. Окно времени — рабочее, как у PCV3.2.
  const status = [
    await putSection(sandbox, projectId, "gtrackLanes", { lanes: [{ id: 1, voiceIds: voices.map((v) => v.id), mode: "base", modes: ["base"], hidden: false }] }),
    await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null }),
  ]
  check("раскладка (одна дорожка со всеми голосами) и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  // --- [1] по умолчанию графика нет, в списке скрытых он есть; возврат пишет секцию проекта ---
  {
    const page = await openForest(browser, sandbox, fixture, noFollow)
    await waitFor(() => dumpSchedule(page), (aS) => (aS?.voices.length ?? 0) === 31, 60_000)
    await page.locator(".gtrack-view[data-gtrack-lane]").first().waitFor({ timeout: 60_000 })
    await page.mouse.move(2, 2)
    await page.waitForTimeout(3000)
    check("[1] по умолчанию графика «Стерео-карта» на экране нет", (await page.locator(GRAPH).count()) === 0)
    const listed = await hiddenItems(page)
    check("[1] в «Скрытых дорожках» он есть", listed.some((aT) => aT.includes(TITLES["stereo-map"])), `список: ${listed.join(" | ")}`)
    await restoreFromList(page, TITLES["stereo-map"])
    await page.locator(GRAPH).first().waitFor({ timeout: 30_000 })
    check("[1] возврат из списка показал график", (await page.locator(GRAPH).count()) === 1)
    const stored = await waitFor(
      async () => (await readSection(sandbox, projectId, "overallGraphs")) as { graphs?: Record<string, { hidden?: boolean }> } | null,
      (aS) => aS?.graphs?.["stereo-map"]?.hidden === false,
      15_000,
    )
    check("[1] секция проекта `overallGraphs`: карта `graphs` хранит «stereo-map» нескрытым", stored?.graphs?.["stereo-map"]?.hidden === false, JSON.stringify(stored))
    await page.close()
  }

  // --- [2] три графика, включённые секцией проекта ---
  const enabled = await putSection(sandbox, projectId, "overallGraphs", {
    wave: false, spectrum: false, waveHidden: false, spectrumHidden: false,
    graphs: { "stereo-map": { folded: false, hidden: false }, score: { folded: false, hidden: false }, "voice-levels": { folded: false, hidden: false } },
  })
  check("три графика включены в секции проекта (putSection)", enabled === 200, String(enabled))
  const page = await openForest(browser, sandbox, fixture, noFollow)
  const root = page.locator(GRAPH).first()
  await root.waitFor({ timeout: 60_000 })
  const schedule = (await waitFor(() => dumpSchedule(page), (aS) => (aS?.voices.length ?? 0) === 31, 30_000))!
  const pcm = schedule.voices.filter((v) => v.typeIndex === PCM_TYPE_INDEX)
  const audible = pcm.filter((v) => !v.muted).map((v) => v.id)
  info(`PCM-голосов ${pcm.length}, слышимых ${audible.length}, приглушённых ${pcm.length - audible.length}`)

  const canvas: Locator = root.locator("canvas")
  await root.scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  const geometry = await readCanvas(canvas)
  const rowH = geometry.cssH / 11
  check("[2] высота холста = 11 строк (10 интервалов по 0,2 баланса и по полстроки запаса), строка — целое число px", Number.isInteger(rowH) && rowH >= 14 && rowH <= 40, `холст ${geometry.cssH} px, строка ${rowH.toFixed(2)} px`)
  const plotW = Math.floor(geometry.cssW) - PLOT_LEFT - PLOT_RIGHT

  // Сводки всех PCM-голосов — с сервера, как их видит клиент (готова — ok:true, отказ — ok:false).
  const summaries: ModelJob["summaries"] = {}
  for (const v of pcm) {
    if (v.audioFilePath === "" || summaries[v.audioFilePath] !== undefined) continue
    const r = await fetch(`${sandbox.baseUrl}/api/audio/clip-summary?path=${encodeURIComponent(v.audioFilePath)}`)
    summaries[v.audioFilePath] = (await r.json()) as ModelJob["summaries"][string]
  }
  const refused = Object.values(summaries).filter((s) => s.ok !== true).length
  const model = await runModel({ schedule, summaries, audible, rowH, plotW, win: WIN })
  info(`модель: запусков ${model.launches}, кружков ${model.circles}, в окне ${WIN.startSec}–${WIN.endSec} с ${model.inView}, самый громкий средний уровень ${model.maxLevel.toFixed(4)}; отказанных клипов ${refused}`)

  const started = Date.now()
  const counted = await waitFor(async () => await root.getAttribute("data-stereo-map-circles"), (aS) => aS === String(model.inView), 240_000)
  check(`[2] data-stereo-map-circles = числу запусков слышимых голосов с готовой сводкой в окне (${model.inView})`, counted === String(model.inView) && model.inView > 20, `${counted} за ${Date.now() - started} мс`)
  // Ждём и остальные два графика: пока они считают, страница занята и жесты ниже запаздывают.
  const voicesCounted = await waitFor(async () => await page.locator("[data-overall-voice-levels]").first().getAttribute("data-voice-levels-voices"), (aS) => aS === String(audible.length), 240_000)
  check("[2] «Громкость по голосам» на той же странице посчитана (число слышимых голосов)", voicesCounted === String(audible.length), String(voicesCounted))
  await page.waitForTimeout(800)

  // --- [3] пиксели ---
  const target = model.target
  const empty = model.empty
  if (target === null || empty === null) throw new Error("модель не нашла изолированного кружка или пустого места")
  info(`цель: голос «${target.name}» (id ${target.voiceId}), точка ${target.pointIndex + 1}, старт ${target.startSec.toFixed(3)} с, баланс ${target.balanceText}, радиус ${target.r.toFixed(2)} px, заливка ${target.fill}; пустое место (${empty.x}, ${empty.y.toFixed(1)}) на ${empty.clearance.toFixed(1)} px от кружков`)
  const fillRgb = await page.evaluate((aCss) => {
    const c = document.createElement("canvas")
    c.width = 1
    c.height = 1
    const ctx = c.getContext("2d")!
    ctx.fillStyle = aCss
    ctx.fillRect(0, 0, 1, 1)
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
  }, target.fill)
  const px = await readCanvas(canvas)
  check("[3] в рассчитанном центре кружка — заливка тембра (цвет шкалы проекта)", near(pixelAt(px, target.x, target.y), fillRgb, 3), `пиксель ${pixelAt(px, target.x, target.y).join(",")}, ожидалось ${fillRgb.join(",")}`)
  check("[3] внутри кружка, на 0,6 радиуса, — та же заливка (кружок не точка)", near(pixelAt(px, target.x + 0.6 * target.r, target.y), fillRgb, 3), `пиксель ${pixelAt(px, target.x + 0.6 * target.r, target.y).join(",")}`)
  const outside = inkCount(px, target.x + target.r + 3, target.x + target.r + 5, target.y - 1, target.y + 2)
  check("[3] контроль: за краем кружка (радиус + 3 px) чернил нет", outside.ink === 0, `${outside.ink}/${outside.total}`)
  const hole = inkCount(px, empty.x - 1, empty.x + 2, empty.y - 1, empty.y + 2)
  check("[3] контроль: в рассчитанном пустом месте чернил нет", hole.ink === 0, `${hole.ink}/${hole.total} в (${empty.x}, ${empty.y.toFixed(1)})`)
  const plotInk = inkCount(px, PLOT_LEFT, px.cssW - PLOT_RIGHT, 0, px.cssH)
  check("[3] на карте в целом есть чернила (кружки нарисованы)", plotInk.ink > 500, `${plotInk.ink}/${plotInk.total}`)

  // --- [4] подсказка ---
  const box0 = await placeCanvas(page, root)
  await page.mouse.move(box0.x + target.x, box0.y + target.y)
  const tipName = page.locator(".overall-stereo-map__tooltip-name")
  await tipName.first().waitFor({ timeout: 8000 }).catch(() => undefined)
  const under = await page.evaluate(([aX, aY]) => { const el = document.elementFromPoint(aX!, aY!); return el === null ? "null" : `${el.tagName}.${el.className}` }, [box0.x + target.x, box0.y + target.y])
  info(`рамка холста в окне: (${box0.x.toFixed(1)}, ${box0.y.toFixed(1)}) ${box0.width}×${box0.height}; под курсором: ${under}; подсказок в DOM: ${await tipName.count()}`)
  const tipText = await page.evaluate(() => (document.querySelector(".overall-stereo-map__tooltip-grid") as HTMLElement | null)?.innerText ?? "")
  const compact = tipText.replace(/\s+/gu, " ")
  check("[4] подсказка над кружком: файл, баланс как у модели, уровень в dBFS",
    compact.includes("Баланс") && compact.includes(target.balanceText) && /dBFS/u.test(compact) && /\.wav/iu.test(compact), compact.slice(0, 220))
  await page.mouse.move(2, 2)

  // --- [5] клик по пустому месту перематывает ---
  const position = async (): Promise<string> => await page.locator(".track-status-bar__input input, input.track-status-bar__input").first().inputValue()
  const panel = page.locator(".point-inspector-panel").first()
  const before = await position()
  const box5 = await placeCanvas(page, root)
  await page.mouse.click(box5.x + empty.x, box5.y + empty.y)
  const after = await waitFor(position, (aP) => aP !== before, 4000)
  await page.waitForTimeout(400)
  check("[5] клик по пустому месту перематывает («Позиция» изменилась) и «Свойства точки» не открывает", after !== before && (await panel.count()) === 0, `${before} → ${after}`)

  // --- [6] общая шапка трёх графиков ---
  const GRAPHS = [
    { id: "stereo-map", block: "overall-stereo-map", stop: "overall:stereo-map", hide: "data-stereo-map-hide", stack: ".tracks-panel__stereo-map-stack", root: GRAPH },
    { id: "score", block: "overall-score", stop: "overall:score", hide: "data-score-hide", stack: ".tracks-panel__score-stack", root: "[data-overall-score]" },
    { id: "voice-levels", block: "overall-voice-levels", stop: "overall:voice-levels", hide: "data-voice-levels-hide", stack: ".tracks-panel__voice-levels-stack", root: "[data-overall-voice-levels]" },
  ] as const
  const header = (aG: (typeof GRAPHS)[number]): Locator => page.locator(`[data-block-id="${aG.block}"].tracks-panel__gtrack-header.tracks-panel__overall-header`)
  const stackDisplay = async (aG: (typeof GRAPHS)[number]): Promise<string> => await page.locator(aG.stack).first().evaluate((aEl) => getComputedStyle(aEl).display)
  const folded = async (aG: (typeof GRAPHS)[number]): Promise<boolean | undefined> =>
    ((await readSection(sandbox, projectId, "overallGraphs")) as { graphs?: Record<string, { folded?: boolean }> } | null)?.graphs?.[aG.id]?.folded

  for (const g of GRAPHS) {
    const h = header(g)
    await h.scrollIntoViewIfNeeded()
    check(`[6] ${g.id}: шапка в DOM с крючками (data-focus-stop, data-block-id, кнопка скрытия ${g.hide})`,
      (await h.count()) === 1 && (await h.getAttribute("data-focus-stop")) === g.stop && (await h.locator(`[${g.hide}]`).count()) === 1,
      `шапок ${await h.count()}, фокус ${await h.getAttribute("data-focus-stop")}`)
    const look = await h.evaluate((aEl) => {
      const css = (sel: string) => getComputedStyle(aEl.querySelector(sel) as HTMLElement)
      return {
        gripW: css(".tracks-panel__gtrack-header-stripe--grip").width,
        titleSize: css(".tracks-panel__gtrack-header-title").fontSize,
        hideRadius: css(".tracks-panel__gtrack-header-act").borderTopLeftRadius,
        hideBorder: css(".tracks-panel__gtrack-header-act").borderTopWidth,
        foldColor: css(".tracks-panel__gtrack-fold").color,
        height: getComputedStyle(aEl).height,
      }
    })
    check(`[6] ${g.id}: внутренности шапки получили стили TracksPanel (захват 10px, кегль 11px, рамка кнопки скрытия 4px/1px, цвет шеврона, высота 22px)`,
      look.gripW === "10px" && look.titleSize === "11px" && look.hideRadius === "4px" && look.hideBorder === "1px" && look.foldColor === "rgb(226, 232, 240)" && look.height === "22px",
      JSON.stringify(look))
    await h.locator(".tracks-panel__gtrack-header-title").click()
    const focusedClass = await waitFor(async () => (await h.getAttribute("class")) ?? "", (aC) => aC.includes("tracks-panel__gtrack-header--focused"), 3000)
    check(`[6] ${g.id}: нажатие на шапку переносит на график фокус клавиатуры`, focusedClass.includes("tracks-panel__gtrack-header--focused"), focusedClass)
    // Свёртка: стопка скрыта, состояние записано в проект; повтор — развёрнута, график перерисован.
    await h.locator(".tracks-panel__gtrack-fold").click()
    const hiddenStack = await waitFor(() => stackDisplay(g), (aD) => aD === "none", 4000)
    const foldedStored = await waitFor(() => folded(g), (aF) => aF === true, 15_000)
    check(`[6] ${g.id}: свёртка прячет стопку графика и пишет folded=true в проект`, hiddenStack === "none" && foldedStored === true, `display ${hiddenStack}, folded ${foldedStored}`)
    await h.locator(".tracks-panel__gtrack-fold").click()
    const shownStack = await waitFor(() => stackDisplay(g), (aD) => aD !== "none", 4000)
    const unfoldedStored = await waitFor(() => folded(g), (aF) => aF === false, 15_000)
    check(`[6] ${g.id}: повторное нажатие разворачивает стопку и пишет folded=false`, shownStack !== "none" && unfoldedStored === false, `display ${shownStack}, folded ${unfoldedStored}`)
    // Захват: нажатие и сдвиг начинают перетаскивание блока (подсвеченный класс на шапке), Escape/отпускание — конец.
    const grip = (await h.locator(".tracks-panel__gtrack-header-stripe--grip").boundingBox())!
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 14, { steps: 4 })
    const draggingClass = await waitFor(async () => (await h.getAttribute("class")) ?? "", (aC) => aC.includes("audio-page__track--dragging"), 3000)
    const dragging = draggingClass.includes("audio-page__track--dragging")
    await page.mouse.up()
    check(`[6] ${g.id}: нажатие на захват и сдвиг начинают перетаскивание блока (класс audio-page__track--dragging на шапке)`, dragging, String(await h.getAttribute("class")))
    await page.waitForTimeout(300)
  }
  // Свёртка и разворот стереокарты не оставили холст пустым: центр кружка по-прежнему залит.
  await root.scrollIntoViewIfNeeded()
  await page.waitForTimeout(600)
  const px2 = await readCanvas(canvas)
  check("[6] после свёртки и разворота карта перерисована (центр кружка снова в заливке тембра)", near(pixelAt(px2, target.x, target.y), fillRgb, 3), `пиксель ${pixelAt(px2, target.x, target.y).join(",")}`)

  // Скрытие: график уходит в список скрытых; для стереокарты возврат из списка возвращает те же кружки.
  for (const g of [GRAPHS[1], GRAPHS[2]]) {
    await header(g).locator(`[${g.hide}]`).click()
    await page.locator(g.root).first().waitFor({ state: "detached", timeout: 10_000 })
    const listed = await hiddenItems(page)
    check(`[6] ${g.id}: глаз шапки убирает график, а в «Скрытых дорожках» он появляется`, (await page.locator(g.root).count()) === 0 && listed.some((aT) => aT.includes(TITLES[g.id])), `список: ${listed.join(" | ")}`)
  }
  await header(GRAPHS[0]).scrollIntoViewIfNeeded()
  await header(GRAPHS[0]).locator(`[${GRAPHS[0].hide}]`).click()
  await root.waitFor({ state: "detached", timeout: 10_000 })
  const listedMap = await hiddenItems(page)
  check("[6] stereo-map: глаз шапки убирает график, а в «Скрытых дорожках» он появляется", (await page.locator(GRAPH).count()) === 0 && listedMap.some((aT) => aT.includes(TITLES["stereo-map"])), `список: ${listedMap.join(" | ")}`)
  const hiddenStored = await waitFor(
    async () => (await readSection(sandbox, projectId, "overallGraphs")) as { graphs?: Record<string, { hidden?: boolean }> } | null,
    (aS) => aS?.graphs?.["stereo-map"]?.hidden === true,
    15_000,
  )
  check("[6] скрытость записана в проект (graphs[\"stereo-map\"].hidden = true)", hiddenStored?.graphs?.["stereo-map"]?.hidden === true, JSON.stringify(hiddenStored?.graphs))
  await restoreFromList(page, TITLES["stereo-map"])
  const root2 = page.locator(GRAPH).first()
  await root2.waitFor({ timeout: 30_000 })
  const recounted = await waitFor(async () => await root2.getAttribute("data-stereo-map-circles"), (aS) => aS === String(model.inView), 60_000)
  check("[6] возврат стереокарты из списка вернул те же кружки (число в окне прежнее)", recounted === String(model.inView), String(recounted))

  // --- [7] клик по кружку ---
  await page.waitForTimeout(700)
  const canvas2 = root2.locator("canvas")
  const box = await placeCanvas(page, root2)
  const geometry2 = await readCanvas(canvas2)
  check("[7] контроль: после возврата геометрия карты прежняя (холст той же высоты и ширины)", geometry2.cssH === geometry.cssH && geometry2.cssW === geometry.cssW, `${geometry2.cssW}×${geometry2.cssH} против ${geometry.cssW}×${geometry.cssH}`)
  await page.mouse.move(box.x + target.x, box.y + target.y)
  await page.mouse.click(box.x + target.x, box.y + target.y)
  const identity = await waitFor(async () => ((await panel.count()) === 0 ? "" : await panel.locator(".point-inspector-panel__identity").innerText().catch(() => "")), (aT) => aT !== "", 8000)
  const pointNumber = (await panel.count()) === 0 ? null : await panel.locator("[data-point-number]").getAttribute("data-point-number").catch(() => null)
  check("[7] клик по кружку открывает «Свойства точки» на ЕГО точке запуска (номер точки и голос)",
    pointNumber === String(target.pointIndex + 1) && (target.name === "" || identity.includes(target.name)), `точка ${pointNumber} (ожидалась ${target.pointIndex + 1}), «${identity.slice(0, 80)}»`)
  const selVoice = await root2.getAttribute("data-selected-voice")
  const selPoint = await root2.getAttribute("data-selected-point")
  check("[7] корень карты отражает выбор (data-selected-voice/-point)", selVoice === String(target.voiceId) && selPoint === String(target.pointIndex), `голос ${selVoice}, точка ${selPoint}`)
  const ring = await waitFor(async () => inkCount(await readCanvas(canvas2), target.x + target.r + 1, target.x + target.r + 4, target.y - 1, target.y + 2), (aI) => aI.ink > 0, 8000)
  check("[7] у выбранного кружка нарисовано яркое кольцо выбора (на радиус + 2 px от центра)", ring.ink > 0, `${ring.ink}/${ring.total}`)
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-stereo-map", "стерео-карта: скрыта по умолчанию и в списке скрытых, кружки по запускам, заливка тембра, подсказка, клик по кружку открывает точку, клик по пустому перематывает, общая шапка трёх графиков")
