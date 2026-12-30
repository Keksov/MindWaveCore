// sam-voice SAM5.1 (QA-I129, T-241) — ЗАМОК: ГЛУБИНА ГОЛОСА SAM ДОХОДИТ ИЗ ЛЮБОГО МЕСТА ПРАВКИ ДО ФАЙЛА И ДО ЗВУКА.
//
// Владелец, 2026-12: «Мне нужен готовый инструмент, тогда я смогу проверить более подробно».
//
// ЧЕМ МЕРЯЕТСЯ ЗВУК. Файл с точки зрения уха — то, что отдаёт сервер песочницы на GET /api/audio/file: тот же
// рендер и тот же кэш, что у графиков и плеера. Единственный слышимый голос — SAM, а у него L и R — одна
// несущая с фазами +φ·sin Ωt и −φ·sin Ωt, φ = глубина/2. Поэтому наибольшее |L − R| за период качания равно
// 2A·sin(глубина/2), и глубина ИЗМЕРЯЕТСЯ из звука, а не сверяется с собой же (soundDepth).
//
//   [1] создание: в диалоге есть тип SAM, «Моно» у него погашено; полоса голоса открылась сразу с графиком «Глубина»
//       (SAM-D17); голос в файле — тип 7, у каждой точки глубина 90;
//       в звуке 90°;
//   [2] панель точки: поле «Глубина» есть у точки SAM и нет у бинауральной; форма SAM не выше бинауральной и без
//       прокрутки; новое число — в файле и в звуке;
//   [3] таблица: столбец есть, общее поле меняет глубину у обеих точек;
//   [4] отсоединённое окно «Параметры точки»: правка доехала до файла;
//   [5] полоса: режим «Глубина» предлагается только полосе с SAM; точка на кривой тянется мышью — файл, звук и
//       спектр (строка заплатки в следе) сменились; Ctrl+Z вернул файл и звук;
//   [6] после повторного открытия файла глубина на месте.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-sam-voice.ts [--headed] [--shots=<папка>]
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertexToTime, findVertex } from "./canvas-drag.ts"
import {
  check, finish, gnauralXml, info, newRunMark, openAppWindow, pressWindowKey, removeOwnSandbox, say, startTrail, waitUntil,
} from "./et-scenario-kit.ts"
import { waitFileContent } from "./file-wait.ts"
import { closeLaneForm, openLaneFormOf } from "./lane-form-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const shotsDir = process.argv.find((aArg) => aArg.startsWith("--shots="))?.slice("--shots=".length)
const PORT = uitestPort(3497)
const DURATION = 60
const GEOMETRY = { durationSec: DURATION }

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
if (shotsDir !== undefined) await mkdir(shotsDir, { recursive: true })
const runMark = newRunMark()
const sandboxDir = join(tmpdir(), "mindwave-uitest", `sam-voice-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })

/** Бинауральный голос молчит (громкость 0): в звуке файла — только SAM. */
const writeFixture = async (aStem: string): Promise<string> => {
  const path = join(sandbox.filesDir, `${aStem}-${runMark}.gnaural`)
  const xml = gnauralXml(aStem, [{ name: `Bin-${runMark}`, entries: [[30, 210, 5], [30, 210, 5]] }])
  await writeFile(path, xml.replace(/volume_left="0\.5" volume_right="0\.5"/gu, 'volume_left="0" volume_right="0"'), "utf8")
  return path
}

// ── файл ────────────────────────────────────────────────────────────────────────────────────────

/** Глубины точек голоса SAM из файла; `null` — такого голоса в файле нет. Точка без глубины — NaN. */
const samDepths = (aXml: string | null): number[] | null => {
  const voice = [...(aXml ?? "").matchAll(/<voice>[\s\S]*?<\/voice>/gu)].map((aM) => aM[0]).find((aV) => /<type>7<\/type>/u.test(aV))
  if (voice === undefined) return null
  return [...voice.matchAll(/<entry\b[^>]*>/gu)].map((aM) => Number(/mindwave_sam_depth="([^"]*)"/u.exec(aM[0])?.[1] ?? "NaN"))
}
const waitDepths = async (aPath: string, aOk: (aDepths: number[]) => boolean, aTimeoutMs = 20_000): Promise<number[]> =>
  samDepths(await waitFileContent(aPath, (aXml) => { const d = samDepths(aXml); return d !== null && aOk(d) }, aTimeoutMs)) ?? []

// ── звук ────────────────────────────────────────────────────────────────────────────────────────

/** Глубина, измеренная в звуке файла вокруг секунды `aSec` (окно 1 с). */
const soundDepth = async (aPath: string, aSec: number): Promise<number> => {
  const response = await fetch(`${sandbox.baseUrl}/api/audio/file?path=${encodeURIComponent(aPath)}&format=wav&singleLoop=1`)
  if (!response.ok) throw new Error(`звук не отдан: ${response.status} ${await response.text()}`)
  const wav = Buffer.from(await response.arrayBuffer())
  const rate = wav.readUInt32LE(24)
  if (wav.readUInt16LE(22) !== 2 || wav.readUInt16LE(34) !== 16) throw new Error("ждали стерео, 16 бит")
  const data = wav.indexOf("data", 12, "latin1") + 8
  let peak = 0
  let side = 0
  for (let i = Math.round((aSec - 0.5) * rate); i < Math.round((aSec + 0.5) * rate); i += 1) {
    const l = wav.readInt16LE(data + i * 4)
    const r = wav.readInt16LE(data + i * 4 + 2)
    peak = Math.max(peak, Math.abs(l), Math.abs(r))
    side = Math.max(side, Math.abs(l - r))
  }
  if (peak < 1000) throw new Error(`на ${aSec} с тишина (пик ${peak}) — мерить нечего`)
  return (2 * Math.asin(Math.min(1, side / (2 * peak))) * 180) / Math.PI
}
const near = (aSeen: number, aWant: number): boolean => Math.abs(aSeen - aWant) <= 2
/** Глубина по точкам файла на секунде `aSec`: точки через 30 с, отрезок линейный, последний идёт к первой точке. */
const depthAt = (aDepths: readonly number[], aSec: number): number => {
  const step = DURATION / aDepths.length
  const i = Math.min(aDepths.length - 1, Math.floor(aSec / step))
  const from = aDepths[i]!
  return from + ((aDepths[(i + 1) % aDepths.length]! - from) * (aSec - i * step)) / step
}
const checkSound = async (aName: string, aPath: string, aDepths: readonly number[]): Promise<void> => {
  for (const sec of [10, 40]) {
    const seen = await soundDepth(aPath, sec)
    check(`${aName}: в звуке на ${sec} с та же глубина`, near(seen, depthAt(aDepths, sec)), `измерено ${seen.toFixed(1)}°, по файлу ${depthAt(aDepths, sec).toFixed(1)}°`)
  }
}

// ── экран ───────────────────────────────────────────────────────────────────────────────────────

const shot = async (aPage: Page, aName: string): Promise<void> => {
  if (shotsDir !== undefined) await aPage.screenshot({ path: join(shotsDir, `${aName}.png`) })
}
const laneIds = async (aPage: Page): Promise<string[]> =>
  await aPage.evaluate(() => [...document.querySelectorAll("[data-gtrack-lane-bar]")].map((aEl) => aEl.getAttribute("data-gtrack-lane-bar") ?? ""))
const laneCanvasOf = (aPage: Page, aLaneId: string, aIndex: number): Locator =>
  aPage.locator(`.gtrack-view[data-gtrack-lane="${aLaneId}"] canvas.gtrack-view__canvas`).nth(aIndex)
const pointPanel = (aPage: Page): Locator => aPage.locator(".point-inspector-panel").first()
const pointField = (aPage: Page, aName: string): Locator => pointPanel(aPage).locator(`[data-step-field="${aName}"]:not(td) input`)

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
/** Высота содержимого формы точки и есть ли у неё прокрутка. */
const formSize = async (aPage: Page): Promise<{ content: number; scrolls: boolean; fields: number }> =>
  await pointPanel(aPage).evaluate((aRoot) => {
    const body = aRoot.querySelector<HTMLElement>(".point-inspector-panel__body")!
    const fields = [...body.querySelectorAll<HTMLElement>(".q-field, .q-slider")]
    const bottoms = fields.map((aEl) => aEl.getBoundingClientRect().bottom)
    return {
      content: Math.round(Math.max(...bottoms) - body.getBoundingClientRect().top),
      scrolls: aRoot.scrollHeight > aRoot.clientHeight + 1 || body.scrollHeight > body.clientHeight + 1,
      fields: body.querySelectorAll(".q-field").length,
    }
  })
const modeLabels = async (aPage: Page): Promise<string[]> =>
  (await aPage.locator("[data-lane-panel] .lane-view__block--schedule .lane-view__mode-box").allInnerTexts()).map((aText) => aText.trim())

try {
  const trail = await startTrail()
  const file = await writeFixture("sam-voice")
  const { page, context, errors } = await openAppWindow(browser, sandbox, {
    floatingPanels: { "point-inspector": { x: 1330, y: 120, w: 340, h: 500 }, "track-list": { x: 1000, y: 560, w: 600, h: 400 } },
  })
  await preloadFixture(page, file)
  await page.locator("[data-gtrack-lane-bar]").first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2500)
  const lanesBefore = await laneIds(page)

  // --- [1] создание ---
  await page.locator('.audio-page__spectrogram-header button:has(i:text-is("person_add"))').first().click()
  const confirm = page.locator('[data-testid="voice-create-confirm"]').first()
  await confirm.waitFor({ timeout: 20_000 })
  await page.locator('input[data-testid="voice-create-name"]').first().fill(`Sam-${runMark}`)
  const monoDisabled = async (): Promise<boolean> =>
    await page.locator('[data-testid="voice-create-mono"] .q-btn').first().evaluate((aEl) => aEl.classList.contains("disabled"))
  check("[1] контроль: у бинаурального «Моно» можно включить", !(await monoDisabled()))
  await page.locator('.q-field:has([data-testid="voice-create-type"])').first().click()
  await page.locator('.q-menu .q-item:has-text("(SAM)")').first().click({ timeout: 10_000 })
  check("[1] у SAM «Моно» погашено", await waitUntil(monoDisabled, (aV) => aV, 5000).then((aW) => aW.ok))
  const createFields = await page.locator('.voice-create__point [data-step-field="samDepth"] input').count()
  check("[1] в формах обеих точек есть «Глубина»", createFields === 2, `полей ${createFields}`)
  await page.waitForTimeout(300)
  await shot(page, "1-create")
  await confirm.click()
  await confirm.waitFor({ state: "detached", timeout: 20_000 })
  // Последняя точка голоса в файле своей записи не имеет: две точки — одна запись.
  let depths = await waitDepths(file, (aD) => aD.length === 1)
  check("[1] в файле голос типа 7, глубина 90", depths.join("/") === "90", depths.join("/"))
  await checkSound("[1] новый голос", file, depths)
  const samLane = (await laneIds(page)).find((aId) => !lanesBefore.includes(aId))
  if (samLane === undefined) throw new Error("дорожка нового голоса не появилась")
  const binLane = lanesBefore[0]!
  // SAM-D17: кривую глубины никто не включал — полоса открылась с ней сама.
  const depthGraph = page.locator(`.gtrack-view[data-gtrack-lane="${samLane}"]`, { has: page.locator(".gtrack-view__label-overlay", { hasText: "Глубина" }) })
  const opened = await waitUntil(async () => await depthGraph.count(), (aN) => aN === 1, 10_000)
  check("[1] полоса нового голоса SAM открылась с графиком «Глубина»", opened.ok, (await page.locator(`.gtrack-view[data-gtrack-lane="${samLane}"] .gtrack-view__label-overlay`).allInnerTexts()).join(" | "))

  // --- [2] панель точки ---
  await clickPoint(page, laneCanvasOf(page, binLane, 0), 30)
  await pointField(page, "timeSec").waitFor({ timeout: 10_000 })
  const binForm = await formSize(page)
  check("[2] у бинауральной точки поля «Глубина» нет", (await pointField(page, "samDepth").count()) === 0)
  await shot(page, "2-binaural-point")
  await clickPoint(page, laneCanvasOf(page, samLane, 0), 0)
  await pointField(page, "samDepth").waitFor({ timeout: 10_000 })
  await pointPanel(page).locator('.q-btn:has-text("Добавить точку")').click()
  depths = await waitDepths(file, (aD) => aD.length === 2)
  check("[2] «Добавить точку →»: у вставленной точки глубина кривой", depths.join("/") === "90/90", depths.join("/"))
  await clickPoint(page, laneCanvasOf(page, samLane, 0), 30)
  const samForm = await formSize(page)
  check("[2] форма точки SAM не выше бинауральной и без прокрутки", samForm.content <= binForm.content && !samForm.scrolls && !binForm.scrolls,
    `высота ${binForm.content} → ${samForm.content}, полей ${binForm.fields} → ${samForm.fields}`)
  await shot(page, "2-sam-point")
  await pointField(page, "samDepth").fill("40")
  await pointField(page, "samDepth").press("Enter")
  depths = await waitDepths(file, (aD) => aD[1] === 40)
  check("[2] глубина 40 из панели — в файле, первая точка прежняя", depths.join("/") === "90/40", depths.join("/"))
  await checkSound("[2] правка в панели", file, depths)
  await pointField(page, "samDepth").fill("500")
  await pointField(page, "samDepth").press("Enter")
  depths = await waitDepths(file, (aD) => aD[1] !== 40)
  check("[2] 500 записано как 180", depths.join("/") === "90/180", depths.join("/"))

  // --- [3] таблица ---
  await clickPoint(page, laneCanvasOf(page, samLane, 0), 0)
  await clickPoint(page, laneCanvasOf(page, samLane, 0), 30, true)
  const cells = pointPanel(page).locator('td[data-step-field="samDepth"] input')
  const cellCount = await waitUntil(async () => await cells.count(), (aN) => aN === 2, 10_000)
  check("[3] в таблице есть столбец глубины, обе строки — поля", cellCount.ok, `полей ${await cells.count()}`)
  await shot(page, "3-table")
  await pointPanel(page).locator(".point-table thead .q-checkbox").first().click()
  const bulk = pointPanel(page).locator(".point-table__bulk-input input").nth(2) // базовая, биения, глубина
  await bulk.fill("60")
  await bulk.press("Enter")
  depths = await waitDepths(file, (aD) => aD.every((aV) => aV === 60))
  check("[3] общее поле столбца: глубина 60 у обеих точек", depths.join("/") === "60/60", depths.join("/"))

  // --- [4] отсоединённое окно ---
  await clickPoint(page, laneCanvasOf(page, samLane, 0), 30)
  await pointField(page, "samDepth").waitFor({ timeout: 10_000 })
  await page.locator(".panel-window", { has: pointPanel(page) }).locator(".panel-window__dock-menu-btn").click()
  const [child] = await Promise.all([context.waitForEvent("page"), page.locator('.q-menu .q-item:has-text("Отдельное окно")').click()])
  child.on("pageerror", (aError) => errors.push(`[отдельное окно] ${String(aError)}`))
  await pointField(child, "samDepth").waitFor({ timeout: 20_000 })
  await child.waitForTimeout(500)
  await pointField(child, "samDepth").fill("120")
  await pointField(child, "samDepth").press("Enter")
  depths = await waitDepths(file, (aD) => aD[1] === 120)
  check("[4] правка из отдельного окна — в файле", depths.join("/") === "60/120", depths.join("/"))
  await shot(child, "4-detached")
  await child.close()
  await page.waitForTimeout(1000)

  // --- [5] полоса «Глубина» ---
  await openLaneFormOf(page, binLane)
  const binModes = await modeLabels(page)
  const beatBands = async (): Promise<number> => await page.locator("[data-lane-panel] .lane-view__band--beat").count()
  const binBands = await beatBands()
  await openLaneFormOf(page, samLane)
  const samModes = await modeLabels(page)
  const samBands = await beatBands()
  check("[5] тумблер полосы бита есть у бинауральной полосы и нет у SAM", binBands === 1 && samBands === 0, `${binBands} и ${samBands}`)
  check("[5] «Глубина» предлагается полосе с SAM и не предлагается другой", samModes.includes("Глубина") && !binModes.includes("Глубина"), `${binModes.join(", ")} | ${samModes.join(", ")}`)
  await shot(page, "5-lane-form")
  await page.locator(".panel-window", { has: page.locator("[data-lane-panel]") }).locator(".panel-window__dock-menu-btn").click()
  const [lanesWindow] = await Promise.all([context.waitForEvent("page"), page.locator('.q-menu .q-item:has-text("Отдельное окно")').click()])
  lanesWindow.on("pageerror", (aError) => errors.push(`[окно полос] ${String(aError)}`))
  await lanesWindow.locator("[data-lane-panel] .lane-view__block--schedule").first().waitFor({ timeout: 20_000 })
  const remoteModes = await modeLabels(lanesWindow)
  check("[5] в отсоединённой панели полос режим тоже есть", remoteModes.join() === samModes.join(), remoteModes.join(", "))
  await lanesWindow.close()
  await page.waitForTimeout(1000)
  await closeLaneForm(page)
  await depthGraph.waitFor({ timeout: 10_000 })
  const canvas = depthGraph.locator("canvas.gtrack-view__canvas")
  await canvas.scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  const hit = await findVertex(page, canvas, 30, GEOMETRY)
  if (hit === null) throw new Error("точка на кривой глубины не найдена")
  await trail.pump()
  const mark = trail.mark()
  const before = depths
  await dragVertexToTime(page, canvas, hit, 30, GEOMETRY, { dy: 40 })
  depths = await waitDepths(file, (aD) => aD.some((aV, aI) => aV !== before[aI]))
  check("[5] тяга вниз уменьшила глубину одной точки", depths.length === 2 && depths[0] === before[0] && depths[1]! < before[1]! - 10, `${before.join("/")} → ${depths.join("/")}`)
  await checkSound("[5] тяга", file, depths)
  // Именно выполненная заплатка: «patch solo=… declined: none» — сервер счёл, что звук не изменился, и спектр
  // молча остался прежним (так отвечал планировщик, не знавший глубины).
  const patched = await waitUntil(async () => { await trail.pump(); return trail.since(mark, /patch solo=\S+ ms=\d+ ranges=/u).length }, (aN) => aN > 0, 20_000)
  check("[5] спектр обновлён заплаткой", patched.ok, trail.since(mark, /patch solo=/u)[0]?.slice(0, 160) ?? "строк «patch solo=» нет")
  await shot(page, "5-depth-lane")
  await pressWindowKey(page, "ControlOrMeta+z")
  depths = await waitDepths(file, (aD) => aD.join("/") === before.join("/"))
  check("[5] Ctrl+Z вернул прежнюю глубину", depths.join("/") === before.join("/"), depths.join("/"))
  await checkSound("[5] отмена", file, depths)

  // --- [6] повторное открытие ---
  await page.reload({ waitUntil: "load" })
  await preloadFixture(page, file)
  await depthGraph.waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)
  await clickPoint(page, laneCanvasOf(page, samLane, 0), 30)
  await pointField(page, "samDepth").waitFor({ timeout: 10_000 })
  const shown = await pointField(page, "samDepth").inputValue()
  check("[6] после повторного открытия глубина точки та же, полоса «Глубина» на месте", Number(shown) === before[1], shown)
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
  info(`файл: ${file}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  await removeOwnSandbox(sandboxDir, "sam-voice-")
}
finish("scenario-sam-voice", "глубина SAM правится в диалоге, панели, таблице, отдельном окне и на кривой; файл и звук ей следуют; отмена возвращает")
