// ЗАМОК T-181 (QA-I99) — pcm-viz PCV3.6: «Громкость по голосам» (PCV-D11): скрыта по умолчанию, поток, подсказка, клик, сверка с настоящим звуком. Заведён из пробы PCV3.4 (probe-pcv34-voice-levels.ts) без
// изменения мер; красный на коде до PCV3.1. Ниже — шапка пробы.
//
// pcm-viz PCV3.4 (PCV-D9, PCV-D11) — проба общего графика «Громкость по голосам», на байтовой копии Forest.
//
// «Громкость по голосам: поток — верхний контур = суммарный уровень PCM-слоя в dBFS (сумма мощностей голосов,
// некогерентное сложение), внутри — слои голосов толщиной по доле мощности. Уровни — из модели (PCV-D4), уже
// сверенной с движком. Нижняя граница шкалы — вывод шага.»
//
//   [1] по умолчанию графика на экране нет, а в списке «Скрытые дорожки» он есть; возврат из списка показывает его и
//       пишет `graphs["voice-levels"]` в секцию проекта `overallGraphs`;
//   [2] включённый секцией проекта (`putSection`) график: `data-voice-levels-voices` = числу неприглушённых PCM-голосов
//       (30 у Forest), нижняя граница — из данных (кратна 10 дБ), высота холста = строка на 10 дБ, в потоке есть чернила;
//   [3] ВЕРХНИЙ КОНТУР СОВПАДАЕТ СО ЗВУКОМ: ручка `solo-levels` (PCV3.3) отдаёт слышимый RMS по вёдрам 50 мс настоящего
//       соло-рендера движка для ровно этого набора голосов; модель («числа страницы»: суммарная мощность в центре ведра
//       50 мс) считается ПРОДАКШЕН-функциями (pcm-voice-levels.ts, pcm-clip-events.ts, gtrack-model.ts), подключёнными из
//       GnauralCore, а не переписанными здесь. Два набора голосов и две песочницы:
//         · РЕАЛЬНЫЙ Forest — ОДИН голос (21Nature) и ВЕСЬ микс PCM. Сетка ведра рендера (от нуля расписания) не совпадает с
//           сеткой ведра клипа (от кадра запуска, у 21Nature запуски на 104,892 с и т. д.), а слышимый RMS (без среднего
//           ведра, ведро — период 20 Гц) зависит от положения окна, поэтому замок PCV1.3, считавший на сетке клипа, здесь
//           буквально не переносится: расхождение одного голоса измеряется и ПЕЧАТАЕТСЯ, порога у него нет;
//         · ВЫРАВНЕННАЯ копия Forest — точки запуска PCM-голосов сдвинуты на кратные 50 мс (куммулятивные начала округлены):
//           сетки совпадают, и ОДИН голос обязан сходиться с движком тесно (медиана ≤ 0,02 дБ, 95-й ≤ 0,15 дБ выше 64 LSB —
//           допуск PCV1.3 в дБ: ½ LSB от 64 LSB ≈ 0,07 дБ плюс ступеньки громкости в 16 кадров, с запасом вдвое); ВЕСЬ микс —
//           остаток уже только от некогерентной суммы (перекрёстные члены коррелированных клипов);
//       ВЕСЬ микс: медиана |Δ дБ| меньше 1 дБ — порог ПРЕДЛОЖЕН ревьюеру, не выведен;
//   [4] подсказка: наведение на слой показывает голос, его уровень и долю; клик по слою открывает «Свойства точки»
//       голоса из подсказки; клик над контуром перематывает.
//
// Модель считает bun (проба идёт под node, а `../protocol` без расширения node не разрешает): та же проба, запущенная с
// `--model <вход> <выход>` под bun.exe рабочего пространства — отдельного файла нет.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-voice-levels.ts [--headed]
import { spawnSync } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"

import type { Locator, Page } from "playwright"

const MODEL_AT = process.argv.indexOf("--model")

// ── режим bun: модель (продакшен-функции) ───────────────────────────────────────────────────────────────────────────────
if (MODEL_AT >= 0) {
  const job = JSON.parse(await readFile(process.argv[MODEL_AT + 1]!, "utf8")) as {
    schedule: { totalTimeSec: number; overallVolL: number; overallVolR: number; stereoSwap: boolean; cyclic?: boolean; voices: { id: number; typeIndex: number; entries: unknown[] }[] }
    summaries: Record<string, unknown>
    mix: number[]
    single: number
    buckets: number
    bucketSec: number
  }
  const { segmentsToPoints } = await import("../../../GnauralCore/ui/composables/gtrack-model.ts")
  const { clipShapeFromSummary } = await import("../../../GnauralCore/ui/composables/pcm-clip-events.ts")
  const levels = await import("../../../GnauralCore/ui/composables/pcm-voice-levels.ts")
  const schedule = job.schedule
  const master = levels.voiceLevelMaster(schedule)
  const sourcesOf = (aIds: readonly number[]) =>
    schedule.voices.filter((v) => aIds.includes(v.id)).map((v) => {
      const voice = v as unknown as { id: number; audioFilePath: string; entries: never[] }
      return {
        voiceId: voice.id,
        points: segmentsToPoints(voice.entries, schedule.cyclic ?? true),
        shape: clipShapeFromSummary(job.summaries[voice.audioFilePath] as never),
      }
    })
  const amp = (aPower: ArrayLike<number>): number[] => Array.from(aPower as ArrayLike<number>, (p) => Math.sqrt(p))
  const measures = (aIds: readonly number[]) => {
    const sources = sourcesOf(aIds)
    const win = { startSec: 0, endSec: job.buckets * job.bucketSec }
    const a = levels.voiceTotalPower(sources, win, job.buckets, master)
    return { voices: sources.length, a: amp(a) }
  }
  const mix = measures(job.mix)
  const single = measures([job.single])
  const floor = levels.voiceLevelsFloorDb(sourcesOf(job.mix), schedule.totalTimeSec, master)
  const { writeFileSync } = await import("node:fs")
  writeFileSync(process.argv[MODEL_AT + 2]!, JSON.stringify({ floor, master, mix, single }))
  process.exit(0)
}

// ── режим node: проба ────────────────────────────────────────────────────────────────────────────────────────────────────
const { chromium } = await import("playwright")
const { check, finish, info, say } = await import("./et-scenario-kit.ts")
const { PCM_TYPE_INDEX, firstOpen, forestSandbox, inkCount, openForest, putSection, readCanvas, readSection, waitFor } = await import("./pcm-clip-kit.ts")
const { uitestPort, withdrawSandboxDirEnv } = await import("./uitest-env.ts")
const { corpusGnauralPath } = await import("./corpus-seed.ts")

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3450)
const GRAPH = "[data-overall-voice-levels]"
const HIDDEN_BUTTON = 'button[aria-label="Скрытые полосы"]'
const GRAPH_TITLE = "Громкость по голосам"
const PLOT_LEFT = 46 // GTRACK_AXIS_MARGIN.left
const PLOT_RIGHT = 8 // GTRACK_AXIS_MARGIN.right
const LSB = 1 / 32768

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-voice-levels-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })
const noFollow = async (aPage: Page): Promise<void> => {
  // «Показывать выбранную точку» выключена: иначе выбор точки сдвигает окно графиков.
  await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
  // LNP-D6 (lane-panel LNP1.1): выпадашка «Скрытые» в тулбаре — по настройке, умолчание выкл; сценарий читает её список.
  await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-lane-hidden-toolbar-dropdown", "true") })
}

interface DumpVoice { id: number; typeIndex: number; muted: boolean; description: string; audioFilePath: string; entries: unknown[] }
interface DumpSchedule { totalTimeSec: number; overallVolL: number; overallVolR: number; stereoSwap: boolean; cyclic?: boolean; voices: DumpVoice[] }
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

const decodeF32 = (aB64: string): Float32Array => {
  const bytes = Buffer.from(aB64, "base64")
  return new Float32Array(new Uint8Array(bytes).buffer, 0, Math.floor(bytes.length / 4))
}
interface SoloLevelsBody { pending?: boolean; bucketCount: number; durationSec: number; bucketFrames: number; sampleRate: number; rmsB64: string }
// score-levels-wait SLW-D2 (F-0144): рендер дольше срока ожидания сервера — ответ «ещё считается» (`pending`); тот же
// набор спрашивается снова (повтор присоединяется к идущему рендеру), как это делает стор партитуры.
const soloLevels = async (aSandbox: { baseUrl: string }, aFixture: string, aSolo: readonly number[]): Promise<Float32Array> => {
  const url = `${aSandbox.baseUrl}/api/audio/solo-levels?path=${encodeURIComponent(aFixture)}&solo=${aSolo.join(",")}`
  for (;;) {
    const response = await fetch(url)
    if (response.status !== 200) throw new Error(`solo-levels ${response.status}: ${await response.text()}`)
    const body = (await response.json()) as SoloLevelsBody
    if (body.pending !== true) return decodeF32(body.rmsB64)
  }
}

interface Stat { n: number; median: number; p95: number; max: number; onlyRender: number; onlyModel: number }
/** |Δ дБ| между моделью и рендером по вёдрам, где ОБА выше порога амплитуды; вёдра, где выше только один, — отдельно. */
function deltaStats(aRender: Float32Array, aModel: readonly number[], aMinAmp: number): Stat {
  const d: number[] = []
  let onlyRender = 0
  let onlyModel = 0
  for (let i = 0; i < Math.min(aRender.length, aModel.length); i += 1) {
    const r = aRender[i]!
    const m = aModel[i]!
    if (r > aMinAmp && m > aMinAmp) d.push(Math.abs(20 * Math.log10(m / r)))
    else if (r > aMinAmp) onlyRender += 1
    else if (m > aMinAmp) onlyModel += 1
  }
  d.sort((x, y) => x - y)
  const at = (aQ: number): number => (d.length === 0 ? Number.NaN : d[Math.min(d.length - 1, Math.floor(aQ * d.length))]!)
  return { n: d.length, median: at(0.5), p95: at(0.95), max: d.length === 0 ? Number.NaN : d[d.length - 1]!, onlyRender, onlyModel }
}
const fmt = (aS: Stat): string => `вёдер ${aS.n}, медиана ${aS.median.toFixed(4)} дБ, 95-й ${aS.p95.toFixed(4)} дБ, максимум ${aS.max.toFixed(3)} дБ; только рендер выше порога ${aS.onlyRender}, только модель ${aS.onlyModel}`

interface ModelOut {
  floor: number | null
  master: { l: number; r: number }
  mix: { voices: number; a: number[] }
  single: { voices: number; a: number[] }
}
interface Comparison {
  readonly pcmCount: number
  readonly mix: number[]
  readonly single: DumpVoice
  readonly buckets: number
  readonly renderSingle: Float32Array
  readonly renderMix: Float32Array
  readonly model: ModelOut
}
/** Рендер движка (solo-levels) и модель (продакшен-функции под bun) для одного голоса (21Nature) и для всех неприглушённых PCM-голосов. */
async function compareWithEngine(aTag: string, aSandbox: { baseUrl: string }, aFixture: string, aSchedule: DumpSchedule): Promise<Comparison> {
  const pcm = aSchedule.voices.filter((v) => v.typeIndex === PCM_TYPE_INDEX)
  const mix = pcm.filter((v) => !v.muted).map((v) => v.id).sort((a, b) => a - b)
  const summaries: Record<string, unknown> = {}
  for (const v of pcm) {
    if (summaries[v.audioFilePath] !== undefined) continue
    const r = await fetch(`${aSandbox.baseUrl}/api/audio/clip-summary?path=${encodeURIComponent(v.audioFilePath)}`)
    summaries[v.audioFilePath] = await r.json()
  }
  const single = pcm.find((v) => !v.muted && v.audioFilePath.endsWith("\\21Nature.wav")) ?? pcm.find((v) => !v.muted)!
  const t0 = Date.now()
  const renderSingle = await soloLevels(aSandbox, aFixture, [single.id])
  const renderMix = await soloLevels(aSandbox, aFixture, mix)
  info(`[${aTag}] одиночный голос «${single.description}» (id ${single.id}); solo-levels: ${renderSingle.length} и ${renderMix.length} вёдер за ${Date.now() - t0} мс`)
  const buckets = renderMix.length
  await mkdir(sandboxDir, { recursive: true })
  const inFile = join(sandboxDir, `model-${aTag}-in.json`)
  const outFile = join(sandboxDir, `model-${aTag}-out.json`)
  await writeFile(inFile, JSON.stringify({ schedule: aSchedule, summaries, mix, single: single.id, buckets, bucketSec: 0.05 }))
  const bunExe = fileURLToPath(new URL("../../server/bun.exe", import.meta.url))
  const t1 = Date.now()
  const run = spawnSync(bunExe, [fileURLToPath(import.meta.url), "--model", inFile, outFile], { encoding: "utf8", timeout: 300_000, maxBuffer: 64 * 1024 * 1024 })
  if (run.status !== 0) throw new Error(`модель (bun) упала: ${run.status} ${run.stderr}${run.stdout}`)
  const model = JSON.parse(await readFile(outFile, "utf8")) as ModelOut
  info(`[${aTag}] модель (bun, продакшен-функции) за ${Date.now() - t1} мс; голосов в миксе ${model.mix.voices}; общая громкость L/R ${model.master.l}/${model.master.r}`)
  return { pcmCount: pcm.length, mix, single, buckets, renderSingle, renderMix, model }
}

/** Копия XML Forest, где у PCM-голосов (type 2) начала точек округлены до кратных 50 мс (длительности — разности округлённых начал). */
function alignPcmVoices(aXml: string): { xml: string; changed: number } {
  let changed = 0
  const xml = aXml.replace(/<voice>[\s\S]*?<\/voice>/gu, (block) => {
    if (!/<type>2<\/type>/u.test(block)) return block
    const durations = [...block.matchAll(/<entry duration="([^"]+)"/gu)].map((m) => Math.round(Number(m[1]) * 1000))
    let acc = 0
    let prev = 0
    const aligned = durations.map((d) => {
      acc += d
      const a = Math.round(acc / 50) * 50
      const out = a - prev
      prev = a
      return out
    })
    let k = 0
    return block.replace(/(<entry duration=")([^"]+)(")/gu, (_m, p1: string, p2: string, p3: string) => {
      const ms = aligned[k]!
      k += 1
      if (Math.round(Number(p2) * 1000) !== ms) changed += 1
      return `${p1}${ms / 1000}${p3}`
    })
  })
  return { xml, changed }
}

let aligned: Awaited<ReturnType<typeof forestSandbox>> | null = null
try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  // Одна дорожка «Базовая частота» со ВСЕМИ голосами: клик по слою ищет ближайшую видимую дорожку с голосом (onScoreSelectPoint),
  // в умолчательной раскладке она могла бы голоса не показывать; PCM-голос в частотных режимах не рисуется (PCV-D17) — дорожка дешёвая.
  const lanesStatus = await putSection(sandbox, projectId, "gtrackLanes", {
    lanes: [{ id: 1, voiceIds: voices.map((v) => v.id), mode: "base", modes: ["base"], hidden: false }],
  })
  check("раскладка (одна дорожка со всеми голосами) записана в проект песочницы", lanesStatus === 200, String(lanesStatus))

  // --- [1] по умолчанию графика нет, в списке скрытых он есть; возврат пишет секцию проекта ---
  {
    const page = await openForest(browser, sandbox, fixture, noFollow)
    await waitFor(() => dumpSchedule(page), (aS) => (aS?.voices.length ?? 0) === 31, 60_000)
    await page.locator(".gtrack-view[data-gtrack-lane]").first().waitFor({ timeout: 60_000 })
    await page.mouse.move(2, 2)
    await page.waitForTimeout(3000)
    check("[1] по умолчанию графика «Громкость по голосам» на экране нет", (await page.locator(GRAPH).count()) === 0)
    const listed = await hiddenItems(page)
    check("[1] в «Скрытых дорожках» он есть", listed.some((aT) => aT.includes(GRAPH_TITLE)), `список: ${listed.join(" | ")}`)
    await page.locator(HIDDEN_BUTTON).first().click()
    await page.locator(".q-menu .q-item", { hasText: GRAPH_TITLE }).first().click()
    await page.locator(GRAPH).first().waitFor({ timeout: 30_000 })
    check("[1] возврат из списка показал график", (await page.locator(GRAPH).count()) === 1)
    const stored = await waitFor(
      async () => (await readSection(sandbox, projectId, "overallGraphs")) as { graphs?: Record<string, { hidden?: boolean }> } | null,
      (aS) => aS?.graphs?.["voice-levels"]?.hidden === false,
      15_000,
    )
    check("[1] секция проекта `overallGraphs`: карта `graphs` хранит «voice-levels» нескрытым", stored?.graphs?.["voice-levels"]?.hidden === false, JSON.stringify(stored))
    await page.close()
  }

  // --- [2] график, включённый секцией проекта ---
  const status = await putSection(sandbox, projectId, "overallGraphs", {
    wave: false, spectrum: false, waveHidden: false, spectrumHidden: false, graphs: { "voice-levels": { folded: false, hidden: false } },
  })
  check("график включён в секции проекта (putSection)", status === 200, String(status))
  const page = await openForest(browser, sandbox, fixture, noFollow)
  const root = page.locator(GRAPH).first()
  await root.waitFor({ timeout: 60_000 })
  const schedule = (await waitFor(() => dumpSchedule(page), (aS) => (aS?.voices.length ?? 0) === 31, 30_000))!
  const pcm = schedule.voices.filter((v) => v.typeIndex === PCM_TYPE_INDEX)
  const mix = pcm.filter((v) => !v.muted).map((v) => v.id).sort((a, b) => a - b)
  info(`PCM-голосов ${pcm.length}, неприглушённых ${mix.length}, приглушённых ${pcm.length - mix.length}; master L/R ${schedule.overallVolL}/${schedule.overallVolR}, swap ${schedule.stereoSwap}, петля ${schedule.totalTimeSec} с`)
  const started = Date.now()
  const counted = await waitFor(async () => await root.getAttribute("data-voice-levels-voices"), (aS) => aS === String(mix.length), 240_000)
  check(`[2] data-voice-levels-voices = числу неприглушённых PCM-голосов (${mix.length}; Forest — 30)`, counted === String(mix.length) && mix.length === 30, `${counted} за ${Date.now() - started} мс`)
  const floor = Number(await root.getAttribute("data-voice-levels-floor"))
  check("[2] нижняя граница шкалы — из данных (кратна 10 дБ, не выше −10)", Number.isFinite(floor) && floor <= -10 && floor % 10 === 0, String(floor))

  const canvas: Locator = root.locator("canvas")
  await root.scrollIntoViewIfNeeded()
  await page.waitForTimeout(800)
  const px = await readCanvas(canvas)
  const rowH = px.cssH / (-floor / 10)
  check("[2] высота холста = строка на каждые 10 дБ (целое число строк)", Number.isInteger(rowH) && rowH >= 14 && rowH <= 40, `холст ${px.cssH} px, строка ${rowH.toFixed(2)} px, строк ${-floor / 10}`)
  const plotW = Math.floor(px.cssW) - PLOT_LEFT - PLOT_RIGHT
  const stream = inkCount(px, PLOT_LEFT, px.cssW - PLOT_RIGHT, 0, px.cssH)
  check("[2] в потоке есть чернила (слои нарисованы)", stream.ink > 2000, `${stream.ink}/${stream.total}`)

  // --- [3] верхний контур против настоящего звука: реальный Forest ---
  const real = await compareWithEngine("реальный", sandbox, fixture, schedule)
  const buckets = real.buckets
  check("[3] нижняя граница страницы = нижней границе продакшен-функции на тех же входах", real.model.floor === floor, `страница ${floor}, функция ${real.model.floor}`)
  check("[3] вёдра рендера и модели на одной сетке (50 мс)", real.renderSingle.length === buckets && real.model.mix.a.length === buckets, `${real.renderSingle.length}/${real.renderMix.length}/${real.model.mix.a.length}`)
  const floorAmp = Math.pow(10, floor / 20)
  const wellAbove = 64 * LSB // выше — шум квантования 16 бит ≤ 0,8 % (0,07 дБ)
  info(`реальный Forest, ОДИН голос (сетки ведра рендера и клипа не совпадают — порога нет), выше порога границы: ${fmt(deltaStats(real.renderSingle, real.model.single.a, floorAmp))}`)
  info(`реальный Forest, ОДИН голос, выше 64 LSB (−66 дБ): ${fmt(deltaStats(real.renderSingle, real.model.single.a, wellAbove))}`)
  const mixA = deltaStats(real.renderMix, real.model.mix.a, floorAmp)
  info(`реальный Forest, ВЕСЬ микс, выше 64 LSB (−66 дБ): ${fmt(deltaStats(real.renderMix, real.model.mix.a, wellAbove))}`)
  check("[3] реальный Forest, ВЕСЬ микс: медиана |Δ дБ| верхнего контура (числа страницы) против рендера микса меньше 1 дБ (порог — предложение ревьюеру)",
    mixA.n > 1000 && mixA.median < 1, fmt(mixA))

  // --- [4] подсказка, клик по слою, клик над контуром ---
  await root.scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  const box = (await canvas.boundingBox())!
  const px2 = await readCanvas(canvas)
  const inkAt = (aX: number, aY: number): boolean => inkCount(px2, aX, aX + 1, aY, aY + 1).ink > 0
  const bottomY = px2.cssH - 3
  const columns: number[] = []
  for (let x = PLOT_LEFT + 4; x < PLOT_LEFT + plotW - 4; x += 1) if (inkAt(x, bottomY)) columns.push(x)
  check("[4] контроль: поток доходит до дна шкалы хотя бы в сотне столбцов", columns.length > 100, `${columns.length} из ${plotW}`)
  const layerX = columns[Math.floor(columns.length / 3)]!
  // Над контуром: столбец, где у самого верха холста чернил нет (контур ниже нуля дБ), середина потока.
  const quietX = columns.find((x, i) => i > columns.length / 2 && !inkAt(x, 1) && !inkAt(x, 2)) ?? -1
  info(`слой — столбец ${layerX}, «над контуром» — столбец ${quietX}`)

  const tipName = page.locator(".overall-voice-levels__tooltip-name")
  await page.mouse.move(box.x + layerX, box.y + bottomY)
  await tipName.first().waitFor({ timeout: 8000 })
  const name = (await tipName.first().innerText()).trim()
  const tipText = await page.evaluate(() => (document.querySelector(".overall-voice-levels__tooltip-grid") as HTMLElement | null)?.innerText ?? "")
  check("[4] подсказка над слоем: голос, время, уровень в dBFS и доля мощности в процентах",
    name !== "" && /dBFS/u.test(tipText) && /%/u.test(tipText) && tipText.includes("Доля мощности"), `«${name}» | ${tipText.replace(/\s+/gu, " ").slice(0, 160)}`)

  const position = async (): Promise<string> => await page.locator(".track-status-bar__input input, input.track-status-bar__input").first().inputValue()
  const panel = page.locator(".point-inspector-panel").first()
  if (quietX > 0) {
    const before = await position()
    await page.mouse.click(box.x + quietX, box.y + 1)
    const after = await waitFor(position, (aP) => aP !== before, 4000)
    await page.waitForTimeout(400)
    check("[4] клик над контуром (тишина) перематывает и «Свойства точки» не открывает", after !== before && (await panel.count()) === 0, `${before} → ${after}`)
  } else {
    check("[4] клик над контуром: нашлось место без чернил у верха холста", false, "все столбцы потока доходят до верха")
  }

  await page.mouse.move(box.x + layerX, box.y + bottomY)
  await page.mouse.click(box.x + layerX, box.y + bottomY)
  const identity = await waitFor(async () => ((await panel.count()) === 0 ? "" : await panel.locator(".point-inspector-panel__identity").innerText().catch(() => "")), (aT) => aT !== "", 8000)
  const pointNumber = (await panel.count()) === 0 ? null : await panel.locator("[data-point-number]").getAttribute("data-point-number").catch(() => null)
  check("[4] клик по слою открывает «Свойства точки» ЭТОГО голоса (имя из подсказки)", pointNumber !== null && (name.startsWith("#") || identity.includes(name)), `голос «${name}», точка ${pointNumber}, «${identity.slice(0, 80)}»`)
  await page.close()

  // --- [3б] выровненная копия Forest: сетки ведра рендера и клипа совпадают ---
  const corpus = await corpusGnauralPath()
  const { xml, changed } = alignPcmVoices(await readFile(corpus, "utf8"))
  const dir2 = `${sandboxDir}-aligned`
  aligned = await forestSandbox(PORT + 1, dir2, { [basename(corpus)]: Buffer.from(xml, "utf8") })
  const page2 = await openForest(browser, aligned.sandbox, aligned.fixture, noFollow)
  const schedule2 = (await waitFor(() => dumpSchedule(page2), (aS) => (aS?.voices.length ?? 0) === 31, 60_000))!
  await page2.close()
  const offGrid = schedule2.voices.filter((v) => v.typeIndex === PCM_TYPE_INDEX).flatMap((v) => (v.entries as { startSec: number }[]).map((e) => Math.abs(e.startSec / 0.05 - Math.round(e.startSec / 0.05)))).filter((x) => x > 1e-6).length
  check("[3б] контроль: в выровненной копии начала всех запусков PCM-голосов лежат на сетке 50 мс", offGrid === 0 && changed > 100, `изменено длительностей ${changed}, вне сетки ${offGrid}`)
  const tight = await compareWithEngine("выровненный", aligned.sandbox, aligned.fixture, schedule2)
  const floor2Amp = Math.pow(10, (tight.model.floor ?? -100) / 20)
  const single2 = deltaStats(tight.renderSingle, tight.model.single.a, wellAbove)
  info(`выровненный Forest, ОДИН голос, выше порога границы: ${fmt(deltaStats(tight.renderSingle, tight.model.single.a, floor2Amp))}`)
  let maxAbsLsb = 0
  for (let i = 0; i < tight.buckets; i += 1) maxAbsLsb = Math.max(maxAbsLsb, Math.abs(tight.renderSingle[i]! - tight.model.single.a[i]!) / LSB)
  info(`выровненный Forest, ОДИН голос, выше 64 LSB (−66 дБ): ${fmt(single2)}; наибольшая |рендер − модель| = ${maxAbsLsb.toFixed(2)} LSB`)
  check("[3б] ОДИН голос (21Nature) на выровненной копии: модель совпадает с рендером движка тесно — медиана |Δ| ≤ 0,02 дБ и 95-й процентиль ≤ 0,15 дБ выше 64 LSB",
    single2.n > 200 && single2.median <= 0.02 && single2.p95 <= 0.15, fmt(single2))
  const mix2 = deltaStats(tight.renderMix, tight.model.mix.a, floor2Amp)
  info(`выровненный Forest, ВЕСЬ микс, выше 64 LSB (−66 дБ): ${fmt(deltaStats(tight.renderMix, tight.model.mix.a, wellAbove))}`)
  check("[3б] выровненный Forest, ВЕСЬ микс: медиана |Δ дБ| меньше 1 дБ (остаток — некогерентная сумма; порог — предложение ревьюеру)", mix2.n > 1000 && mix2.median < 1, fmt(mix2))
} finally {
  await browser.close()
  await aligned?.sandbox.stop()
  await sandbox.stop()
}
finish("scenario-pcv-voice-levels", "поток уровней PCM-голосов: скрыт по умолчанию, из списка возвращается, контур против solo-levels")
