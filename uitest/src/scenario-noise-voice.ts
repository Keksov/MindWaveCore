// noise-voice NV5.1 (QA-I131, T-245) — ЗАМОК: ЛЮБОЕ ПОЛЕ «ШУМА» ДОХОДИТ ИЗ ЛЮБОГО МЕСТА ПРАВКИ ДО ФАЙЛА И ДО ЗВУКА.
//
// Владелец, 2026-12: «цвета устраивают, движение нужно сделать параметром, скорость волны тоже сделай параметром».
//
// ЧЕМ МЕРЯЕТСЯ ЗВУК. Тем, что сервер песочницы отдаёт на GET /api/audio/file. Слышим только «Шум», поэтому его поля
// измеряются из звука, а не сверяются с файлом (measure): цвет — наклон спектра, дБ на октаву (белый 0, розовый −3,
// коричневый −6); ширина — сходство ушей; движение — на сколько дБ плавают низ и верх спектра (громкость — оба,
// яркость — только верх); уши — сходство волн левого и правого.
//
//   [1] создание: переключатели цвета, движения и ушей и поля движения, скорости и ширины есть только у «Шума»; частот и
//       «Моно» у него нет;
//   [2] панель точки: форма 340×520 без прокрутки, частот нет, подсказка скорости называет секунды; правка — в файле и в звуке;
//   [3] таблица: столбцов частоты нет, общее поле меняет обе точки;
//   [4] отсоединённое окно «Параметры точки»: правка доехала до файла;
//   [5] редактор дорожки: цвет, вид движения и уши меняются у готового голоса, кривые целы, звук другой; Ctrl+Z вернул;
//   [6] полоса: «Движение», «Скорость движения» и «Ширина» предлагаются только полосе с «Шумом», и в отсоединённой панели
//       тоже; точка на каждой кривой тянется мышью — файл, звук и спектр (строка заплатки в следе) сменились; Ctrl+Z вернул;
//   [7] после повторного открытия файла всё на месте.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-noise-voice.ts [--headed] [--shots=<папка>]
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertexToTime, findVertex } from "./canvas-drag.ts"
import { check, finish, gnauralXml, info, newRunMark, openAppWindow, pressWindowKey, removeOwnSandbox, say, startTrail, waitUntil } from "./et-scenario-kit.ts"
import { waitFileContent } from "./file-wait.ts"
import { closeLaneForm, openLaneFormOf } from "./lane-form-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const shotsDir = process.argv.find((aArg) => aArg.startsWith("--shots="))?.slice("--shots=".length)
const PORT = uitestPort(3501)
const GEOMETRY = { durationSec: 60 }

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
if (shotsDir !== undefined) await mkdir(shotsDir, { recursive: true })
const runMark = newRunMark()
const sandboxDir = join(tmpdir(), "mindwave-uitest", `noise-voice-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })

/** Бинауральный голос молчит (громкость 0): в звуке файла — только «Шум». */
const writeFixture = async (aStem: string): Promise<string> => {
  const path = join(sandbox.filesDir, `${aStem}-${runMark}.gnaural`)
  const xml = gnauralXml(aStem, [{ name: `Bin-${runMark}`, entries: [[30, 210, 5], [30, 210, 5]] }])
  await writeFile(path, xml.replace(/volume_left="0\.5" volume_right="0\.5"/gu, 'volume_left="0" volume_right="0"'), "utf8")
  return path
}

// ── файл ────────────────────────────────────────────────────────────────────────────────────────

interface NoiseInFile {
  /** «цвет вид уши». */
  readonly own: string
  /** «движение/скорость/ширина» каждой точки. */
  readonly points: readonly string[]
  readonly volumes: string
  readonly frequencies: string
}
const attributes = (aVoice: string, aName: string): string[] => [...aVoice.matchAll(new RegExp(` ${aName}="([^"]*)"`, "gu"))].map((aM) => aM[1]!)
const noiseIn = (aXml: string | null): NoiseInFile | null => {
  const voice = [...(aXml ?? "").matchAll(/<voice>[\s\S]*?<\/voice>/gu)].map((aM) => aM[0]).find((aV) => /<type>8<\/type>/u.test(aV))
  if (voice === undefined) return null
  const tag = (aName: string): string => new RegExp(`<mindwave_noise_${aName}>([^<]*)<`, "u").exec(voice)?.[1] ?? "—"
  const [flow, rate, width] = ["flow", "flow_rate", "width"].map((aName) => attributes(voice, `mindwave_noise_${aName}`))
  return {
    own: [tag("color"), tag("flow_kind"), tag("flow_ears")].join(" "),
    points: [...voice.matchAll(/<entry\b/gu)].map((_, aI) => [flow![aI], rate![aI], width![aI]].join("/")),
    volumes: [...attributes(voice, "volume_left"), ...attributes(voice, "volume_right")].join("/"),
    frequencies: [...new Set([...attributes(voice, "basefreq"), ...attributes(voice, "beatfreq")])].join("/"),
  }
}
const waitNoise = async (aPath: string, aOk: (aNoise: NoiseInFile) => boolean): Promise<NoiseInFile> => {
  const xml = await waitFileContent(aPath, (aXml) => { const n = noiseIn(aXml); return n !== null && aOk(n) }, 20_000)
  return noiseIn(xml) ?? { own: "голоса нет", points: [], volumes: "", frequencies: "" }
}
const waitPoints = async (aPath: string, aPoints: string): Promise<string> => (await waitNoise(aPath, (aN) => aN.points.join(" ") === aPoints)).points.join(" ")
const waitOwn = async (aPath: string, aOwn: string): Promise<NoiseInFile> => await waitNoise(aPath, (aN) => aN.own === aOwn)

// ── звук ────────────────────────────────────────────────────────────────────────────────────────

const FFT = 4096
/** Спектр мощности окна Ханна: БПФ по основанию 2. */
function powerSpectrum(aSamples: Float64Array): Float64Array {
  const re = Float64Array.from(aSamples, (aV, aI) => aV * (0.5 - 0.5 * Math.cos((2 * Math.PI * aI) / FFT)))
  const im = new Float64Array(FFT)
  for (let i = 1, j = 0; i < FFT; i += 1) {
    let bit = FFT >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) [re[i], re[j]] = [re[j]!, re[i]!]
  }
  for (let len = 2; len <= FFT; len <<= 1) {
    for (let k = 0; k < len / 2; k += 1) {
      const c = Math.cos((-2 * Math.PI * k) / len)
      const s = Math.sin((-2 * Math.PI * k) / len)
      for (let i = k; i < FFT; i += len) {
        const o = i + len / 2
        const x = re[o]! * c - im[o]! * s
        const y = re[o]! * s + im[o]! * c
        re[o] = re[i]! - x
        im[o] = im[i]! - y
        re[i] = re[i]! + x
        im[i] = im[i]! + y
      }
    }
  }
  return Float64Array.from({ length: FFT / 2 }, (_, aI) => re[aI]! ** 2 + im[aI]! ** 2)
}
const mean = (aValues: readonly number[]): number => aValues.reduce((aSum, aV) => aSum + aV, 0) / aValues.length
const similarity = (aLeft: ArrayLike<number>, aRight: ArrayLike<number>): number => {
  let ll = 0
  let rr = 0
  let lr = 0
  const [ml, mr] = [mean(Array.from(aLeft)), mean(Array.from(aRight))]
  for (let i = 0; i < aLeft.length; i += 1) {
    const [l, r] = [aLeft[i]! - ml, aRight[i]! - mr]
    ll += l * l
    rr += r * r
    lr += l * r
  }
  return lr / Math.sqrt(ll * rr)
}

interface Heard {
  /** Наклон спектра, дБ на октаву. */
  readonly slope: number
  /** Сходство ушей: 1 — одинаковы, 0 — независимы. */
  readonly ears: number
  /** На сколько дБ плавают низ (100–800 Гц) и верх (3–10 кГц). */
  readonly low: number
  readonly high: number
  /** Размах низа у точки на 30-й секунде: с 25-й по 35-ю. */
  readonly around30: number
  /** Сходство волн левого и правого уха (по верху). */
  readonly waves: number
  /** Сколько волн прошло за измеренные 40 с (по низу): половина переходов через середину. */
  readonly count: number
}
/** Измерить звук файла в середине: 40 с, начиная с 10-й. */
const measure = async (aPath: string): Promise<Heard> => {
  const response = await fetch(`${sandbox.baseUrl}/api/audio/file?path=${encodeURIComponent(aPath)}&format=wav&singleLoop=1`)
  if (!response.ok) throw new Error(`звук не отдан: ${response.status} ${await response.text()}`)
  const wav = Buffer.from(await response.arrayBuffer())
  const rate = wav.readUInt32LE(24)
  if (wav.readUInt16LE(22) !== 2 || wav.readUInt16LE(34) !== 16) throw new Error("ждали стерео, 16 бит")
  const data = wav.indexOf("data", 12, "latin1") + 8
  const channel = (aC: number): Float64Array => Float64Array.from({ length: 40 * rate }, (_, aI) => wav.readInt16LE(data + (10 * rate + aI) * 4 + aC * 2))
  const sides = [channel(0), channel(1)]
  const bin = (aHz: number): number => Math.round((aHz * FFT) / rate)
  const bands = sides.map((aSide) => {
    const [low, high, octaveLow, octaveHigh]: number[][] = [[], [], [], []]
    for (let at = 0; at + FFT <= aSide.length; at += FFT) {
      const power = powerSpectrum(aSide.subarray(at, at + FFT))
      const band = (aFrom: number, aTo: number): number => mean(Array.from(power.subarray(bin(aFrom), bin(aTo))))
      low!.push(band(100, 800))
      high!.push(band(3000, 10_000))
      octaveLow!.push(band(250, 500))
      octaveHigh!.push(band(4000, 8000))
    }
    return { low: low!, high: high!, octaveLow: octaveLow!, octaveHigh: octaveHigh! }
  })
  const db = (aRatio: number): number => 10 * Math.log10(aRatio)
  const smooth = (aValues: readonly number[]): number[] => aValues.slice(2, -2).map((_, aI) => mean(aValues.slice(aI, aI + 5)))
  const swing = (aValues: readonly number[]): number => {
    const sorted = smooth(aValues).sort((aA, aB) => aA - aB)
    return db(sorted[Math.floor(sorted.length * 0.95)]! / sorted[Math.floor(sorted.length * 0.05)]!)
  }
  const crossings = (aValues: readonly number[]): number => {
    const middle = mean(aValues)
    return aValues.filter((aV, aI) => aI > 0 && aV > middle !== aValues[aI - 1]! > middle).length
  }
  const [left, right] = bands as [typeof bands[0], typeof bands[0]]
  if (mean(left.low) < 1) throw new Error("тишина — мерить нечего")
  return {
    slope: db(mean(left.octaveHigh) / mean(left.octaveLow)) / 4,
    ears: similarity(sides[0]!, sides[1]!),
    low: swing(left.low),
    high: swing(left.high),
    around30: swing(left.low.slice(Math.round((15 * rate) / FFT), Math.round((25 * rate) / FFT))),
    waves: similarity(smooth(left.high), smooth(right.high)),
    count: crossings(smooth(left.low).map(Math.log)) / 2,
  }
}
const heardText = (aH: Heard): string => `наклон ${aH.slope.toFixed(1)} дБ/окт, уши ${aH.ears.toFixed(2)}, низ ±${aH.low.toFixed(1)} (у 30 с ±${aH.around30.toFixed(1)}), верх ±${aH.high.toFixed(1)} дБ, волны ${aH.waves.toFixed(2)}, их ${aH.count}`
const near = (aSeen: number, aWant: number, aTolerance: number): boolean => Math.abs(aSeen - aWant) <= aTolerance

// ── экран ───────────────────────────────────────────────────────────────────────────────────────

const shot = async (aPage: Page, aName: string): Promise<void> => {
  if (shotsDir !== undefined) await aPage.screenshot({ path: join(shotsDir, `${aName}.png`) })
}
const laneIds = async (aPage: Page): Promise<string[]> =>
  await aPage.evaluate(() => [...document.querySelectorAll("[data-gtrack-lane-bar]")].map((aEl) => aEl.getAttribute("data-gtrack-lane-bar") ?? ""))
/** График одного режима: у полосы их несколько, и стоят они в порядке режимов. */
const graphOf = (aPage: Page, aLaneId: string, aMode: string): Locator =>
  aPage.locator(`.gtrack-view[data-gtrack-lane="${aLaneId}"]`, { has: aPage.locator(".gtrack-view__label-overlay", { hasText: new RegExp(`^\\s*${aMode}`, "u") }) })
const graphNames = async (aPage: Page, aLaneId: string): Promise<string> =>
  (await aPage.locator(`.gtrack-view[data-gtrack-lane="${aLaneId}"] .gtrack-view__label-overlay`).allInnerTexts()).map((aText) => aText.trim()).join(" | ")
const modeLabels = async (aPage: Page): Promise<string[]> =>
  (await aPage.locator("[data-lane-panel] .lane-view__block--schedule .lane-view__mode-box").allInnerTexts()).map((aText) => aText.trim())
const pointPanel = (aPage: Page): Locator => aPage.locator(".point-inspector-panel").first()
const pointField = (aPage: Page, aName: string): Locator => pointPanel(aPage).locator(`[data-step-field="${aName}"]:not(td) input`)
const setField = async (aPage: Page, aName: string, aValue: number): Promise<void> => {
  await pointField(aPage, aName).fill(String(aValue))
  await pointField(aPage, aName).press("Enter")
}
const clickPoint = async (aPage: Page, aCanvas: Locator, aSec: number, aShift = false): Promise<void> => {
  await aCanvas.scrollIntoViewIfNeeded()
  const hit = await findVertex(aPage, aCanvas, aSec, GEOMETRY)
  if (hit === null) throw new Error(`точка на ${aSec} с не найдена`)
  const box = (await aCanvas.boundingBox())!
  if (aShift) await aPage.keyboard.down("Shift")
  await aPage.mouse.click(box.x + hit.x, box.y + hit.y)
  if (aShift) await aPage.keyboard.up("Shift")
  await aPage.waitForTimeout(400)
}
/** Текст подсказки приложения (AppTooltip) у этого элемента. */
const tooltipOf = async (aPage: Page, aTarget: Locator): Promise<string> => {
  await aPage.mouse.move(2, 2)
  await aTarget.hover()
  const tip = aPage.locator("div.app-tooltip").first()
  await tip.waitFor({ timeout: 5000 }).catch(() => undefined)
  const text = await tip.innerText({ timeout: 1000 }).catch(() => "")
  await aPage.mouse.move(2, 2)
  return text
}
const formOf = async (aPage: Page): Promise<{ scrolls: boolean; fields: string }> =>
  await pointPanel(aPage).evaluate((aRoot) => {
    const body = aRoot.querySelector<HTMLElement>(".point-inspector-panel__body")!
    return {
      scrolls: aRoot.scrollHeight > aRoot.clientHeight + 1 || body.scrollHeight > body.clientHeight + 1 || body.scrollWidth > body.clientWidth + 1,
      fields: [...body.querySelectorAll(".q-field__label")].map((aEl) => aEl.textContent).join(" | "),
    }
  })
const switchTo = async (aScope: Locator, aKey: string, aLabel: string): Promise<void> => {
  await aScope.locator(`[data-voice-own="${aKey}"] .q-btn`).filter({ hasText: new RegExp(`^${aLabel}$`, "u") }).click()
}

try {
  const trail = await startTrail()
  const file = await writeFixture("noise-voice")
  const { page, context, errors } = await openAppWindow(browser, sandbox, {
    floatingPanels: { "point-inspector": { x: 1330, y: 120, w: 340, h: 520 }, "track-list": { x: 1000, y: 560, w: 600, h: 400 } },
  })
  await preloadFixture(page, file)
  await page.locator("[data-gtrack-lane-bar]").first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2500)
  const lanesBefore = await laneIds(page)

  // --- [1] создание ---
  await page.locator('.audio-page__spectrogram-header button:has(i:text-is("person_add"))').first().click()
  const confirm = page.locator('[data-testid="voice-create-confirm"]').first()
  await confirm.waitFor({ timeout: 20_000 })
  const dialog = page.locator(".voice-create__body").first()
  await page.locator('input[data-testid="voice-create-name"]').first().fill(`Noise-${runMark}`)
  const switches = dialog.locator("[data-voice-own]")
  const fieldsIn = async (aName: string): Promise<number> => await dialog.locator(`.voice-create__point [data-step-field="${aName}"] input`).count()
  check("[1] контроль: у бинаурального переключателей нет, частоты есть", (await switches.count()) === 0 && (await fieldsIn("baseFreq")) === 2)
  await dialog.locator('.q-field:has([data-testid="voice-create-type"])').first().click()
  await page.locator(".q-menu .q-item").filter({ hasText: /^Шум$/u }).first().click({ timeout: 10_000 })
  const three = await waitUntil(async () => await switches.count(), (aN) => aN === 3, 5000)
  check("[1] у «Шума» три переключателя: цвет, что движется, уши", three.ok, (await switches.allInnerTexts()).join(" | ").replace(/\n/gu, " "))
  const counts = [await fieldsIn("noiseFlow"), await fieldsIn("noiseFlowRate"), await fieldsIn("noiseWidth"), await fieldsIn("baseFreq"), await fieldsIn("beatFreq")]
  check("[1] в формах обеих точек движение, скорость, ширина; частот нет", counts.join() === "2,2,2,0,0", counts.join())
  const mono = dialog.locator('[data-testid="voice-create-mono"]')
  const monoTip = await tooltipOf(page, mono.locator(".."))
  check("[1] «Моно» погашено, подсказка говорит почему", (await mono.locator(".q-btn.disabled").count()) === 2 && monoTip.includes("ширина 0 %"), monoTip)
  await shot(page, "1-create")
  await switchTo(dialog, "noiseColor", "белый")
  await confirm.click()
  await confirm.waitFor({ state: "detached", timeout: 20_000 })
  const created = await waitNoise(file, (aN) => aN.points.length === 1)
  check("[1] в файле «Шум» с выбранным цветом, умолчаниями точки и нулевыми частотами",
    `${created.own} ${created.points.join(" ")} ${created.frequencies}` === "white both common 0/7.5/100 0", JSON.stringify(created))
  let heard = await measure(file)
  check("[1] в звуке белый шум, уши независимы, движения нет", near(heard.slope, 0, 0.5) && near(heard.ears, 0, 0.05) && heard.low < 2 && heard.high < 2, heardText(heard))
  const noiseLane = (await laneIds(page)).find((aId) => !lanesBefore.includes(aId))
  if (noiseLane === undefined) throw new Error("дорожка нового голоса не появилась")
  const opened = await waitUntil(async () => await graphNames(page, noiseLane), (aN) => aN.split(" | ").length === 3, 10_000)
  check("[1] полоса нового «Шума» открылась с движением, шириной и громкостью", /^Движение.*\| Ширина.*\| Громкость/u.test(opened.value), opened.value)
  const canvas = graphOf(page, noiseLane, "Громкость").locator("canvas.gtrack-view__canvas")

  // --- [2] панель точки ---
  await clickPoint(page, canvas, 0)
  await pointField(page, "noiseFlow").waitFor({ timeout: 10_000 })
  await pointPanel(page).locator('.q-btn:has-text("Добавить точку")').click()
  check("[2] «Добавить точку →»: у вставленной точки значения кривых", (await waitPoints(file, "0/7.5/100 0/7.5/100")) === "0/7.5/100 0/7.5/100")
  await clickPoint(page, canvas, 30)
  const form = await formOf(page)
  check("[2] форма 340×520 без прокрутки, частот нет", !form.scrolls && !/Гц/u.test(form.fields) && (await pointField(page, "baseFreq").count()) === 0, form.fields)
  await shot(page, "2-point")
  await setField(page, "noiseFlowRate", 12)
  const rateTip = await tooltipOf(page, pointField(page, "noiseFlowRate"))
  check("[2] подсказка скорости называет секунды", rateTip.includes("5 с"), rateTip)
  await setField(page, "noiseWidth", 0)
  await setField(page, "noiseFlow", 500)
  let points = await waitPoints(file, "0/7.5/100 100/12/0")
  check("[2] скорость 12, ширина 0 и движение 500 → 100 из панели — в файле, первая точка прежняя", points === "0/7.5/100 100/12/0", points)

  // --- [3] таблица ---
  await clickPoint(page, canvas, 0)
  await clickPoint(page, canvas, 30, true)
  const heads = pointPanel(page).locator(".point-table thead tr").first().locator("th")
  const table = await waitUntil(async () => (await heads.allInnerTexts()).join("|").replace(/keyboard_arrow_\w+|\n/gu, ""), (aT) => aT.includes("Ширина"), 10_000)
  check("[3] в таблице столбцы движения, скорости и ширины, частот нет", /Движение.*Скорость.*Ширина/u.test(table.value) && !table.value.includes("Гц"), table.value)
  await shot(page, "3-table")
  await pointPanel(page).locator(".point-table thead .q-checkbox").first().click()
  const bulk = pointPanel(page).locator(".point-table__bulk-input input")
  for (const [index, value] of [[0, "100"], [1, "30"], [2, "50"]] as const) {
    await bulk.nth(index).fill(value)
    await bulk.nth(index).press("Enter")
  }
  points = await waitPoints(file, "100/30/50 100/30/50")
  check("[3] общие поля столбцов меняют обе точки", points === "100/30/50 100/30/50", points)
  heard = await measure(file)
  check("[3] в звуке: уши похожи наполовину, низ и верх плавают, верх сильнее", heard.ears > 0.4 && heard.ears < 0.9 && heard.low > 3.5 && heard.high > heard.low + 5 && heard.waves > 0.8, heardText(heard))

  // --- [4] отсоединённое окно ---
  await clickPoint(page, canvas, 30)
  await pointField(page, "noiseWidth").waitFor({ timeout: 10_000 })
  await page.locator(".panel-window", { has: pointPanel(page) }).locator(".panel-window__dock-menu-btn").click()
  const [child] = await Promise.all([context.waitForEvent("page"), page.locator('.q-menu .q-item:has-text("Отдельное окно")').click()])
  child.on("pageerror", (aError) => errors.push(`[отдельное окно] ${String(aError)}`))
  await pointField(child, "noiseWidth").waitFor({ timeout: 20_000 })
  await child.waitForTimeout(500)
  for (const [name, value] of [["noiseFlow", 90], ["noiseFlowRate", 28], ["noiseWidth", 80]] as const) await setField(child, name, value)
  points = await waitPoints(file, "100/30/50 90/28/80")
  check("[4] движение, скорость и ширина из отдельного окна — в файле", points === "100/30/50 90/28/80", points)
  await shot(child, "4-detached")
  await child.close()
  await page.waitForTimeout(1000)

  // --- [5] редактор дорожки ---
  await page.locator(`[data-gtrack-lane-bar="${noiseLane}"] button:has(i:text-is("edit_note"))`).first().click({ timeout: 15_000 })
  const editor = page.locator(".track-editor-view").first()
  await editor.locator('[data-voice-own="noiseColor"]').waitFor({ timeout: 20_000 })
  const colorTip = await tooltipOf(page, editor.locator('.voice-own-fields__row:has([data-voice-own="noiseColor"]) .text-caption'))
  check("[5] у цвета есть подсказка", colorTip.includes("коричневый"), colorTip)
  await shot(page, "5-editor")
  const before = await waitOwn(file, "white both common")
  await switchTo(editor, "noiseColor", "коричневый")
  const brown = await waitOwn(file, "brown both common")
  check("[5] новый цвет в файле, кривые и громкость целы", brown.own === "brown both common" && brown.points.join() === before.points.join() && brown.volumes === before.volumes, JSON.stringify(brown))
  heard = await measure(file)
  check("[5] в звуке коричневый", near(heard.slope, -6, 1), heardText(heard))
  await switchTo(editor, "noiseFlowKind", "громкость")
  check("[5] вид движения в файле", (await waitOwn(file, "brown loudness common")).own === "brown loudness common")
  heard = await measure(file)
  check("[5] в звуке низ и верх плавают одинаково, волна общая", heard.low > 3.5 && near(heard.high, heard.low, 1.5) && heard.waves > 0.8, heardText(heard))
  await switchTo(editor, "noiseFlowEars", "своё в каждом")
  check("[5] уши в файле", (await waitOwn(file, "brown loudness separate")).own === "brown loudness separate")
  heard = await measure(file)
  check("[5] в звуке у каждого уха своя волна", Math.abs(heard.waves) < 0.4, heardText(heard))
  await switchTo(editor, "noiseFlowKind", "яркость")
  await waitOwn(file, "brown brightness separate")
  heard = await measure(file)
  // Коричневый у 3 кГц ещё несёт остаток низа, который «Яркость» не трогает, — оттого верх плавает меньше своих 12 дБ.
  check("[5] «Яркость»: верх плавает, низ — нет", heard.high > 4.5 && heard.low < 2.5, heardText(heard))
  await shot(page, "5-editor-after")
  await pressWindowKey(page, "ControlOrMeta+z")
  await pressWindowKey(page, "ControlOrMeta+z")
  check("[5] две отмены вернули вид движения и уши", (await waitOwn(file, "brown loudness common")).own === "brown loudness common")
  // Розовый — ещё и для раздела [6]: отмена открыла спектр, уже лежавший готовым, и первая правка после неё считается
  // целиком, без заплатки (так у любого свойства голоса); новый цвет даёт спектр, от которого заплатки идут.
  await switchTo(editor, "noiseColor", "розовый")
  check("[5] после отмен цвет снова меняется, третий цвет в файле", (await waitOwn(file, "pink loudness common")).own === "pink loudness common")
  heard = await measure(file)
  check("[5] в звуке розовый", near(heard.slope, -3, 0.5), heardText(heard))

  // --- [6] кривые на полосе ---
  const CURVES = ["Движение", "Скорость движения", "Ширина"]
  await openLaneFormOf(page, lanesBefore[0]!)
  const binModes = await modeLabels(page)
  await openLaneFormOf(page, noiseLane)
  const noiseModes = await modeLabels(page)
  check("[6] три режима предлагаются полосе с «Шумом» и не предлагаются другой",
    CURVES.every((aMode) => noiseModes.includes(aMode) && !binModes.includes(aMode)), `${binModes.join(", ")} | ${noiseModes.join(", ")}`)
  await shot(page, "6-lane-form")
  await page.locator(".panel-window", { has: page.locator("[data-lane-panel]") }).locator(".panel-window__dock-menu-btn").click()
  const [lanesWindow] = await Promise.all([context.waitForEvent("page"), page.locator('.q-menu .q-item:has-text("Отдельное окно")').click()])
  lanesWindow.on("pageerror", (aError) => errors.push(`[окно полос] ${String(aError)}`))
  await lanesWindow.locator("[data-lane-panel] .lane-view__block--schedule").first().waitFor({ timeout: 20_000 })
  const remoteModes = await modeLabels(lanesWindow)
  check("[6] в отсоединённой панели полос — те же режимы", remoteModes.join() === noiseModes.join(), remoteModes.join(", "))
  await lanesWindow.locator("[data-lane-panel] .lane-view__block--schedule .lane-view__mode-box").nth(noiseModes.indexOf("Скорость движения")).click()
  const rateShown = await waitUntil(async () => await graphOf(page, noiseLane, "Скорость движения").count(), (aN) => aN === 1, 10_000)
  check("[6] скорость включена из отдельного окна — график на полосе", rateShown.ok, await graphNames(page, noiseLane))
  await lanesWindow.close()
  await page.waitForTimeout(1000)
  await closeLaneForm(page)

  // Третья точка, на 45-й секунде: тяга точки на 30-й меняет кривую до 45-й, а не до конца, — и видно, докуда идёт заплатка.
  await clickPoint(page, canvas, 30)
  await pointField(page, "noiseFlow").waitFor({ timeout: 10_000 })
  await pointPanel(page).locator('.q-btn:has-text("Добавить точку")').click()
  const start = "100/30/50 90/28/80 95/29/65"
  check("[6] новая точка встала на кривые", (await waitPoints(file, start)) === start)
  const base = await measure(file)
  info(`до тяги: ${heardText(base)}`)
  for (const [mode, index, dy, differs] of [
    ["Движение", 0, 60, (aH: Heard) => aH.around30 < base.around30 - 1],
    ["Скорость движения", 1, 60, (aH: Heard) => aH.count < base.count - 2],
    ["Ширина", 2, 60, (aH: Heard) => aH.ears > base.ears + 0.1],
  ] as const) {
    const graph = graphOf(page, noiseLane, mode).locator("canvas.gtrack-view__canvas")
    await graph.scrollIntoViewIfNeeded()
    await page.waitForTimeout(500)
    const hit = await findVertex(page, graph, 30, GEOMETRY)
    if (hit === null) throw new Error(`точка на кривой «${mode}» не найдена`)
    await trail.pump()
    const mark = trail.mark()
    await dragVertexToTime(page, graph, hit, 30, GEOMETRY, { dy })
    const dragged = await waitNoise(file, (aN) => aN.points.join(" ") !== start)
    const values = (dragged.points[1] ?? "").split("/").map(Number)
    const was = [90, 28, 80]
    check(`[6] «${mode}»: тяга вниз уменьшила одно поле одной точки`,
      dragged.points[0] === "100/30/50" && dragged.points[2] === "95/29/65" && values.length === 3 && values.every((aV, aI) => aI === index ? aV < was[aI]! * 0.9 : aV === was[aI]), dragged.points.join(" "))
    heard = await measure(file)
    check(`[6] «${mode}»: звук ей следует`, differs(heard), heardText(heard))
    const patched = await waitUntil(async () => { await trail.pump(); return trail.since(mark, /patch solo=\S+ ms=\d+ ranges=/u).length }, (aN) => aN > 0, 20_000)
    const line = trail.since(mark, /patch solo=\S+ ms=\d+ ranges=/u)[0] ?? ""
    // NV-D25: положение волны копится, поэтому правка скорости меняет звук до конца записи; прочие — до соседней точки.
    const until = Math.max(...[...(/ranges=(\S+)/u.exec(line)?.[1] ?? "").matchAll(/(\d+)\+(\d+)/gu)].map((aM) => Number(aM[1]) + Number(aM[2]))) / 44_100
    check(`[6] «${mode}»: спектр обновлён заплаткой ${index === 1 ? "до конца записи" : "до соседней точки"}`,
      patched.ok && (index === 1 ? until >= 60 : until >= 45 && until < 47), `до ${until.toFixed(1)} с; ${line.slice(0, 160) || trail.since(mark, /patch solo=/u)[0]?.slice(0, 160)}`)
    await shot(page, `6-curve-${index}`)
    await pressWindowKey(page, "ControlOrMeta+z")
    points = await waitPoints(file, start)
    check(`[6] «${mode}»: Ctrl+Z вернул`, points === start, points)
  }
  heard = await measure(file)
  check("[6] после отмен звук прежний", near(heard.low, base.low, 0.1) && near(heard.ears, base.ears, 0.01) && heard.count === base.count, heardText(heard))

  // --- [7] повторное открытие ---
  await page.reload({ waitUntil: "load" })
  await preloadFixture(page, file)
  await canvas.waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)
  await clickPoint(page, canvas, 30)
  await pointField(page, "noiseFlow").waitFor({ timeout: 10_000 })
  const shown = await Promise.all(["noiseFlow", "noiseFlowRate", "noiseWidth"].map(async (aName) => await pointField(page, aName).inputValue()))
  check("[7] после повторного открытия значения точки те же", shown.join("/") === "90/28/80", shown.join("/"))
  check("[7] графики полосы те же", (await graphNames(page, noiseLane)).split(" | ").length === 4, await graphNames(page, noiseLane))
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
  info(`файл: ${file}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  await removeOwnSandbox(sandboxDir, "noise-voice-")
}
finish("scenario-noise-voice", "поля «Шума» правятся в диалоге, панели, таблице, отдельном окне, редакторе дорожки и на кривых полосы; файл и звук им следуют; отмена возвращает")
