// pcm-viz PCV3.10 (PCV-D23, владелец пп. 21–22) — имя файла клипа слева от оси Y, а не на клипе.
//
// «Не нужно писать название аудио файла на его клипе. Названия файлов нужно писать слева от оси Y и обрезать, если не
// влезает (полное имя в тултипе).» Раскладка на копии Forest, окно 60–130 с:
//   дорожка 1 — «Громкость» бинаурального голоса (контроль стопки);
//   дорожка 2 — смешанная «Meditative + 26Nature» в «Базе»: над ней «Полоса клипов» в одну строку;
//   дорожка 3 — «Клипы» одного 26Nature;
//   дорожка 4 — «Клипы» всех 30 PCM-голосов, низкая: имена не влезают — строка «+N»;
//   «Партитура» включается из «Скрытых дорожек».
// Проверки:
//   [1] полоса: на блоке запуска 26Nature нет пикселей цвета прежней подписи (#e2e8f0), в поле строки слева от оси —
//       чернила имени, промежуток между полем и осью пуст (контроль: блоки не вылезают влево); наведение на имя —
//       подсказка «26Nature.wav» (Forest-имена в поле 46 px обрезаны); наведение на блок — подсказка клипа с именем;
//   [2] «Клипы» одного голоса: на блоке нет цвета подписи; в поле на середине высоты (там, где была средняя подпись
//       громкости) — имя; наведение — подсказка «26Nature.wav»;
//   [3] «Клипы» 30 голосов: внизу столбика — строка «+N», её подсказка перечисляет несколько разных .wav;
//   [4] партитура: в строках нет цвета подписи; наведение на поле строки 26Nature — подсказка «26Nature.wav».
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-clip-names.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  PCM_TYPE_INDEX, binauralVoice, clipSummary, firstOpen, forestSandbox, inkCount, laneCanvas, openForest, pcmVoice, putSection,
  readCanvas, volumeLane, waitFor, type CanvasPixels,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3455)
const WIN = { startSec: 60, endSec: 130 }
// Поля области построения (GTRACK_AXIS_MARGIN: left 46, right 8) и промежуток имени до оси (CLIP_NAME_GAP_PX 5) —
// геометрия кода, а не подбор: поле имени — [0, 41), промежуток — [41, 46).
const MARGIN = { left: 46, right: 8 }
const NAME_FIELD_RIGHT = MARGIN.left - 5
// Цвет прежней подписи на блоке (CLIP_LABEL_COLOR до PCV-D23) — его на блоках быть не должно.
const OLD_LABEL_RGB = [0xe2, 0xe8, 0xf0]
const HIDDEN_BUTTON = 'button[aria-label="Скрытые полосы"]'

const lane = (aId: number, aVoiceIds: number[], aMode: string, aHeight: number): Record<string, unknown> =>
  ({ id: aId, voiceIds: aVoiceIds, mode: aMode, modes: [aMode], modeHeights: { [aMode]: aHeight }, hidden: false })
const stripOf = (aPage: Page, aLaneId: number): Locator => aPage.locator(`[data-clip-strip-lane="${aLaneId}"]`)

/** Пиксели цвета прежней подписи (до порога видимости ~8/255) в прямоугольнике. */
function oldLabelPixels(aPx: CanvasPixels, aX0: number, aX1: number, aY0: number, aY1: number): number {
  let n = 0
  for (let y = Math.round(aY0); y < Math.round(aY1); y += 1) {
    for (let x = Math.round(aX0); x < Math.round(aX1); x += 1) {
      const o = (Math.round(y * aPx.dpr) * aPx.w + Math.round(x * aPx.dpr)) * 4
      const d = Math.max(...OLD_LABEL_RGB.map((c, i) => Math.abs(aPx.data[o + i]! - c)))
      if (d <= 8) n += 1
    }
  }
  return n
}

/** Холст в окне просмотра: мышь адресует ВЬЮПОРТ, поэтому сначала прокрутка. */
async function place(aPage: Page, aCanvas: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  await aCanvas.scrollIntoViewIfNeeded()
  await aPage.waitForTimeout(300)
  return (await aCanvas.boundingBox())!
}

/** Текст подсказки после наведения в точку (CSS-пиксели холста); "" — подсказки нет. */
async function tooltipAt(aPage: Page, aCanvas: Locator, aSelector: string, aX: number, aY: number, aMs = 3000): Promise<string> {
  await aPage.mouse.move(2, 2)
  await aPage.waitForTimeout(150)
  const box = await place(aPage, aCanvas)
  await aPage.mouse.move(box.x + aX, box.y + aY)
  const read = async (): Promise<string> => await aPage.evaluate((aSel) => (document.querySelector(aSel) as HTMLElement | null)?.innerText ?? "", aSelector)
  return await waitFor(read, (aT) => aT !== "", aMs)
}

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-clip-names-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const long = pcmVoice(voices, "26Nature.wav")
  const pcm = voices.filter((aV) => aV.typeIndex === PCM_TYPE_INDEX)
  const clipSec = (await clipSummary(sandbox, long.audioFilePath)).durationSec ?? 0
  check("сводка клипа 26Nature есть", clipSec > 100, `${clipSec.toFixed(3)} с`)
  const sounding = (aE: { durationSec: number }): number => Math.min(clipSec, aE.durationSec)
  const launch = long.entries.find((aE) => aE.startSec > WIN.startSec + 3 && aE.startSec + sounding(aE) < WIN.endSec - 3 && sounding(aE) >= 6)
  if (launch === undefined) throw new Error("у 26Nature нет запуска ≥ 6 с целиком в окне")
  info(`26Nature: запуск с ${launch.startSec.toFixed(3)} с, звучит ${sounding(launch).toFixed(3)} с`)

  const lanes = [
    volumeLane(1, binaural.id),
    lane(2, [binaural.id, long.id], "base", 120),
    lane(3, [long.id], "clips", 160),
    lane(4, pcm.map((aV) => aV.id), "clips", 90),
  ]
  const status = [await putSection(sandbox, projectId, "gtrackLanes", { lanes }), await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })]
  check("раскладка и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  // LNP-D6 (lane-panel LNP1.1): выпадашка «Скрытые» в тулбаре — по настройке, умолчание выкл; сценарий читает её список.
  const page = await openForest(browser, sandbox, fixture, async (aPage) => {
    await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-lane-hidden-toolbar-dropdown", "true") })
  })
  for (const id of [1, 2, 3, 4]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await stripOf(page, 2).locator("canvas").waitFor({ timeout: 30_000 })
  await page.mouse.move(2, 2)
  const timeToX = (aW: number, aSec: number): number => MARGIN.left + ((aSec - WIN.startSec) / (WIN.endSec - WIN.startSec)) * (aW - MARGIN.left - MARGIN.right)

  // --- [1] полоса клипов ---
  const strip = stripOf(page, 2).locator("canvas")
  const stripPx = await waitFor(async () => await readCanvas(strip), (aPx) => {
    const b = inkCount(aPx, timeToX(aPx.cssW, launch.startSec) + 3, timeToX(aPx.cssW, launch.startSec + sounding(launch)) - 3, 2, aPx.cssH - 2)
    return b.ink > b.total * 0.9
  }, 30_000)
  const blockX0 = timeToX(stripPx.cssW, launch.startSec)
  const blockX1 = timeToX(stripPx.cssW, launch.startSec + sounding(launch))
  check("[1] полоса: на блоке запуска 26Nature нет подписи (цвета #e2e8f0)", oldLabelPixels(stripPx, blockX0, blockX1, 0, stripPx.cssH) === 0,
    `${oldLabelPixels(stripPx, blockX0, blockX1, 0, stripPx.cssH)} px`)
  const stripField = inkCount(stripPx, 1, NAME_FIELD_RIGHT, 0, stripPx.cssH)
  check("[1] полоса: в поле строки слева от оси — имя (чернила)", stripField.ink > 20, `${stripField.ink}/${stripField.total}`)
  const stripGap = inkCount(stripPx, NAME_FIELD_RIGHT + 1, MARGIN.left - 1, 0, stripPx.cssH)
  check("[1] контроль: промежуток между полем и осью пуст", stripGap.total > 10 && stripGap.ink === 0, `${stripGap.ink}/${stripGap.total}`)
  const stripTip = await tooltipAt(page, strip, ".clip-strip__tooltip-name", NAME_FIELD_RIGHT / 2, stripPx.cssH / 2)
  check("[1] полоса: наведение на имя — подсказка с полным именем", stripTip.trim() === "26Nature.wav", `«${stripTip}»`)
  const stripClipTip = await tooltipAt(page, strip, ".clip-strip__tooltip-name", (blockX0 + blockX1) / 2, stripPx.cssH / 2)
  check("[1] полоса: подсказка самого клипа по-прежнему называет файл", stripClipTip.includes("26Nature.wav"), `«${stripClipTip}»`)

  // --- [2] «Клипы» одного голоса ---
  const one = laneCanvas(page, 3)
  await place(page, one)
  await page.mouse.move(2, 2)
  const onePx = await waitFor(async () => await readCanvas(one), (aPx) => {
    const b = inkCount(aPx, timeToX(aPx.cssW, launch.startSec) + 3, timeToX(aPx.cssW, launch.startSec + sounding(launch)) - 3, 20, aPx.cssH - 20)
    return b.ink > b.total * 0.5
  }, 30_000)
  const x0 = timeToX(onePx.cssW, launch.startSec)
  const x1 = timeToX(onePx.cssW, launch.startSec + sounding(launch))
  check("[2] «Клипы»: на блоке нет подписи (цвета #e2e8f0)", oldLabelPixels(onePx, x0, x1, 0, onePx.cssH) === 0, `${oldLabelPixels(onePx, x0, x1, 0, onePx.cssH)} px`)
  const mid = onePx.cssH / 2
  // Прежняя средняя подпись громкости короткая и прижата к оси; обрезанное имя занимает поле до левого края — его
  // чернила есть и в левой половине поля [1, 20), где подписи значения нет.
  const oneField = inkCount(onePx, 1, NAME_FIELD_RIGHT / 2, mid - 5, mid + 5)
  check("[2] «Клипы»: в поле на середине высоты — имя до левой половины поля (чернила)", oneField.ink > 0, `${oneField.ink}/${oneField.total}`)
  const oneTip = await tooltipAt(page, one, ".gtrack-view__tooltip-name", NAME_FIELD_RIGHT / 2, mid)
  check("[2] «Клипы»: наведение на имя — подсказка с полным именем", oneTip.trim() === "26Nature.wav", `«${oneTip}»`)

  // --- [3] «Клипы» 30 голосов: «+N» внизу столбика ---
  const many = laneCanvas(page, 4)
  const manyBox = await place(page, many)
  let more = ""
  for (let y = manyBox.height - 2; y > manyBox.height / 2 && more === ""; y -= 2) {
    const tip = await tooltipAt(page, many, ".gtrack-view__tooltip-name", NAME_FIELD_RIGHT / 2, y, 400)
    if (tip.split("\n").filter((aL) => aL.trim() !== "").length > 1) more = tip
  }
  const hidden = more.split("\n").map((aL) => aL.trim()).filter((aL) => aL !== "")
  const known = new Set(pcm.map((aV) => aV.audioFilePath.split(/[\\/]/u).pop()))
  check("[3] «Клипы» 30 голосов: подсказка «+N» перечисляет несколько разных файлов Forest",
    hidden.length >= 2 && hidden.length < pcm.length && new Set(hidden).size === hidden.length && hidden.every((aN) => known.has(aN)),
    `${hidden.length}: ${hidden.slice(0, 4).join(", ")}${hidden.length > 4 ? ", …" : ""}`)

  // --- [4] партитура ---
  await page.mouse.move(2, 2)
  await page.locator(HIDDEN_BUTTON).first().click()
  await page.locator(".q-menu .q-item", { hasText: "Партитура" }).first().click()
  const score = page.locator("[data-overall-score] canvas").first()
  await score.waitFor({ timeout: 30_000 })
  const rowH = stripPx.cssH // строка партитуры — строка полосы (measureClipRowHeight)
  const k = pcm.findIndex((aV) => aV.id === long.id)
  await place(page, score)
  await page.mouse.move(2, 2)
  const scorePx = await waitFor(async () => await readCanvas(score), (aPx) => inkCount(aPx, MARGIN.left + 1, aPx.cssW - MARGIN.right, 0, pcm.length * rowH).ink > 1000, 30_000)
  const scoreLabels = oldLabelPixels(scorePx, MARGIN.left, scorePx.cssW - MARGIN.right, 0, pcm.length * rowH)
  check("[4] партитура: в строках нет подписи (цвета #e2e8f0)", scoreLabels === 0, `${scoreLabels} px`)
  const scoreTip = await tooltipAt(page, score, ".overall-score__tooltip-name", NAME_FIELD_RIGHT / 2, k * rowH + rowH / 2)
  check(`[4] партитура: наведение на поле строки 26Nature (№${k + 1}) — подсказка с полным именем`, scoreTip.trim() === "26Nature.wav", `«${scoreTip}»`)
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-clip-names", "имя файла клипа слева от оси Y, обрезанное, полное в подсказке; на блоках имени нет")
