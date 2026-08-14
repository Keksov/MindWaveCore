// panel-layout-tree PL7.4: приёмочная проба раскладки формы «Параметры точки».
//
// Сценарий владельца (тот же, что в PL3.3): редактор точек ЗАДОЧЕН ПОД ПАНЕЛЬЮ ТРЕКОВ — панель
// широкая и низкая. Проверяется ровно то, что заказано:
//   1. в такой панели форма НЕ даёт вертикального скролла (колонка из семи блоков давала);
//   2. поля ввода не растянуты на всю ширину панели (ограничены по ширине);
//   3. вертикальная раскладка (док слева/справа, floating) осталась колонкой — режим переключается
//      по собственным пропорциям панели, а не глобально.
//
// Запуск: node src/probe-point-form-layout.ts [--headed]
import { mkdir } from "node:fs/promises"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { findVertex, laneCanvases } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)
const artifactsDir = join(import.meta.dirname, "..", "artifacts", `point-form-${stamp}`)

const checks: Array<{ name: string; ok: boolean }> = []
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  checks.push({ name: aName, ok: aOk })
  console.log(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail !== "" ? ` — ${aDetail}` : ""}`)
}
const info = (aText: string): void => console.log(`          ${aText}`)

interface Metrics {
  readonly rootW: number
  readonly rootH: number
  readonly rootScrollH: number
  readonly bodyW: number
  readonly bodyH: number
  readonly bodyScrollH: number
  readonly horizontal: boolean
  readonly fieldWidths: number[]
  readonly fieldRows: number
  /** Ширина дорожки слайдера «Баланс»: в ряду он схлопывается до ползунка, если ему не дать место. */
  readonly sliderW: number
}

/** Замер САМОЙ формы: скролл — это scrollHeight > clientHeight у любого её скроллера. */
const measure = async (aPage: Page): Promise<Metrics> =>
  aPage.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".point-inspector-panel")
    const body = document.querySelector<HTMLElement>(".point-inspector-panel__body")
    if (root === null || body === null) throw new Error("формы «Параметры точки» нет в DOM")
    const fields = [...document.querySelectorAll<HTMLElement>(".point-inspector-panel__body .q-field")]
    const tops = new Set(fields.map((aEl) => Math.round(aEl.getBoundingClientRect().top / 8)))
    const slider = document.querySelector<HTMLElement>(".point-inspector-panel__balance-slider .q-slider")
    return {
      sliderW: slider === null ? 0 : Math.round(slider.getBoundingClientRect().width),
      rootW: root.clientWidth,
      rootH: root.clientHeight,
      rootScrollH: root.scrollHeight,
      bodyW: body.clientWidth,
      bodyH: body.clientHeight,
      bodyScrollH: body.scrollHeight,
      horizontal: root.classList.contains("point-inspector-panel--horizontal"),
      fieldWidths: fields.map((aEl) => Math.round(aEl.getBoundingClientRect().width)),
      fieldRows: tops.size,
    }
  })

const overflows = (aM: Metrics): boolean => aM.rootScrollH > aM.rootH + 1 || aM.bodyScrollH > aM.bodyH + 1

const report = (aTag: string, aM: Metrics): void => {
  info(`${aTag}: корень ${aM.rootW}x${aM.rootH} (scrollH ${aM.rootScrollH}), тело ${aM.bodyW}x${aM.bodyH} (scrollH ${aM.bodyScrollH}), режим ${aM.horizontal ? "горизонтальный" : "вертикальный"}`)
  info(`${aTag}: поля [${aM.fieldWidths.join(", ")}] px в ${aM.fieldRows} ряд(а), слайдер баланса ${aM.sliderW} px`)
}

// PL3.2: меню панели = минимап зон докинга.
const clickMinimapZone = async (aPage: Page, aPanel: Locator, aZoneSelector: string): Promise<void> => {
  await aPanel.locator(".panel-window__dock-menu-btn").click()
  await aPage.locator(".q-menu .panel-minimap").waitFor({ timeout: 5_000 })
  await aPage.locator(`.q-menu ${aZoneSelector}`).click()
  await aPage.waitForTimeout(500)
}

await mkdir(artifactsDir, { recursive: true })
const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const page = await context.newPage()
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, sandbox.fixturePaths[0])
  await page.waitForTimeout(2500)

  // Открыть «Параметры точки» и НАЦЕЛИТЬ форму на одну точку: голый клик по вершине — это выбор
  // точки (драг открывается только под Ctrl/Shift, см. canvas-drag).
  await page.locator('button[aria-expanded]:has(i:text-is("adjust"))').first().click()
  await page.waitForTimeout(800)
  const canvas = laneCanvases(page).first()
  const box = await canvas.boundingBox()
  if (box === null) throw new Error("канвы дорожки нет")
  const hit = await findVertex(page, canvas, 60, { durationSec: 600 })
  if (hit === null) throw new Error("вершина не найдена — форма останется пустой")
  await page.mouse.click(box.x + hit.x, box.y + hit.y)
  await page.waitForTimeout(800)
  const form = page.locator('span[data-step-field="timeSec"] input').first()
  await form.waitFor({ timeout: 10_000 })
  check("форма нацелена на одну точку", (await form.count()) === 1, hit.timeLabel)

  const panel = page.locator('.panel-window:has(.point-inspector-panel)')

  // --- A. вертикальная раскладка: панель плавает узкой и высокой -------------------------------
  const vertical = await measure(page)
  report("floating", vertical)
  check("floating: раскладка вертикальная (колонка)", !vertical.horizontal)
  check(
    "floating: поля НЕ на всю ширину панели",
    vertical.fieldWidths.every((aW) => aW < vertical.bodyW - 24),
    `самое широкое ${Math.max(...vertical.fieldWidths)} при теле ${vertical.bodyW}`,
  )
  await page.screenshot({ path: join(artifactsDir, "01-floating.png") })

  // --- B. сценарий владельца: док ПОД дорожками -------------------------------------------------
  await clickMinimapZone(page, panel, ".panel-minimap__cell--tracks .panel-minimap__cell-zone--bottom")
  await page.waitForTimeout(600)
  const cell = page.locator('[data-panel-cell="point-inspector"]')
  check("панель задочена под дорожками", (await cell.count()) === 1)
  const docked = await measure(page)
  report("док снизу (320px)", docked)
  check("док снизу: раскладка горизонтальная", docked.horizontal)
  check("док снизу: формы хватает высоты — вертикального скролла нет", !overflows(docked))
  check(
    "док снизу: поля НЕ растянуты на всю ширину панели",
    docked.fieldWidths.every((aW) => aW < docked.bodyW / 3),
    `самое широкое ${Math.max(...docked.fieldWidths)} при теле ${docked.bodyW}`,
  )
  check(
    "док снизу: слайдер «Баланс» остался управляемым (не схлопнулся до ползунка)",
    docked.sliderW >= 100,
    `дорожка ${docked.sliderW} px`,
  )
  await page.screenshot({ path: join(artifactsDir, "02-docked-bottom.png") })

  // --- C. та же панель, сжатая сплиттером до низкой полосы --------------------------------------
  const splitter = page.locator(".panel-dock__splitter--column").last()
  const sRect = await splitter.boundingBox()
  if (sRect !== null) {
    await page.mouse.move(sRect.x + sRect.width / 2, sRect.y + sRect.height / 2)
    await page.mouse.down()
    await page.mouse.move(sRect.x + sRect.width / 2, sRect.y + sRect.height / 2 + 180, { steps: 10 })
    await page.mouse.up()
    await page.waitForTimeout(500)
  }
  const squeezed = await measure(page)
  report("док снизу, сжат сплиттером", squeezed)
  check(
    "сжатая полоса: скролла по-прежнему нет",
    !overflows(squeezed),
    `высота ${squeezed.rootH}, нужно ${squeezed.rootScrollH}`,
  )
  await page.screenshot({ path: join(artifactsDir, "03-docked-squeezed.png") })

  // --- C2. та же панель, растянутая обратно: колонка возвращается сама ---------------------------
  // Возврат идёт по ВЫСОТЕ (ширина осталась прежней) — это вторая ветка переключателя.
  const sRect2 = await splitter.boundingBox()
  if (sRect2 !== null) {
    await page.mouse.move(sRect2.x + sRect2.width / 2, sRect2.y + sRect2.height / 2)
    await page.mouse.down()
    await page.mouse.move(sRect2.x + sRect2.width / 2, sRect2.y + sRect2.height / 2 - 420, { steps: 12 })
    await page.mouse.up()
    await page.waitForTimeout(600)
  }
  const grown = await measure(page)
  report("док снизу, растянут обратно", grown)
  check("высокая полоса: раскладка вернулась в колонку", !grown.horizontal, `высота ${grown.rootH}`)
  check("высокая полоса: скролла нет и в колонке", !overflows(grown))
  await page.screenshot({ path: join(artifactsDir, "03b-docked-grown.png") })

  // --- D. док слева: узко и высоко — обратно в колонку ------------------------------------------
  await clickMinimapZone(page, panel, ".panel-minimap__edge--left")
  await page.waitForTimeout(700)
  const left = await measure(page)
  report("док слева", left)
  check("док слева: раскладка вернулась в колонку", !left.horizontal)
  check(
    "док слева: поля НЕ на всю ширину панели",
    left.fieldWidths.every((aW) => aW < left.bodyW - 24),
    `самое широкое ${Math.max(...left.fieldWidths)} при теле ${left.bodyW}`,
  )
  await page.screenshot({ path: join(artifactsDir, "04-docked-left.png") })

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
}

const passed = checks.filter((aCheck) => aCheck.ok).length
console.log(`\nИТОГО: ${passed}/${checks.length}`)
console.log(`скриншоты: ${artifactsDir}`)
process.exit(passed === checks.length ? 0 : 1)
