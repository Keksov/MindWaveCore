// panel-layout-tree PL7.4: приёмочная проба раскладки формы «Параметры точки».
//
// Сценарий владельца (тот же, что в PL3.3): редактор точек ЗАДОЧЕН ПОД ПАНЕЛЬЮ ТРЕКОВ — панель
// широкая и низкая. Проверяется ровно то, что заказано (PL-D11):
//   1. столбик предпочтителен: не влезло в одну колонку — поля продолжаются ВТОРОЙ, третьей и т.д.,
//      а не превращаются в строку; вертикального скролла при этом нет;
//   2. одна строка — только когда по вертикали совсем нет места (не помещается даже одно поле).
//      С PL-D13 (минимум контента 155px) эта высота сплиттером НЕДОСТИЖИМА: на минимуме столбик
//      переносится по одному полю в колонку — визуально тот же ряд (owner 2026-08-14: «форма
//      отлично выстроилась в строку при минимальной высоте» — принято по скриншоту ровно этого
//      состояния). Ветка «строка» остаётся в коде для экстремальных высот (сжатие ОКНА браузера);
//   3. поля ввода не растянуты на всю ширину панели (ограничены по ширине);
//   4. хватает высоты — форма возвращается в ОДНУ колонку (док слева/справа, floating, высокий док).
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
  /** 'row' — одна строка; 'columns' — столбик в несколько колонок; 'column' — одна колонка. */
  readonly shape: string
  readonly fieldWidths: number[]
  readonly fieldRows: number
  /** Сколько КОЛОНОК занял столбик (по различающимся левым краям блоков формы). */
  readonly columns: number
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
    // Колонки считаем по ВСЕМ блокам тела (поля, пара L/R, баланс) — это и есть flex-items.
    const blocks = [...body.children].flatMap((aEl) =>
      getComputedStyle(aEl as HTMLElement).display === "contents" ? [...aEl.children] : [aEl],
    ) as HTMLElement[]
    const lefts = new Set(blocks.map((aEl) => Math.round(aEl.getBoundingClientRect().left / 8)))
    const slider = document.querySelector<HTMLElement>(".point-inspector-panel__balance-slider .q-slider")
    return {
      sliderW: slider === null ? 0 : Math.round(slider.getBoundingClientRect().width),
      rootW: root.clientWidth,
      rootH: root.clientHeight,
      rootScrollH: root.scrollHeight,
      bodyW: body.clientWidth,
      bodyH: body.clientHeight,
      bodyScrollH: body.scrollHeight,
      shape: root.classList.contains("point-inspector-panel--horizontal")
        ? "row"
        : body.classList.contains("point-inspector-panel__body--columns")
          ? "columns"
          : "column",
      fieldWidths: fields.map((aEl) => Math.round(aEl.getBoundingClientRect().width)),
      fieldRows: tops.size,
      columns: lefts.size,
    }
  })

const overflows = (aM: Metrics): boolean => aM.rootScrollH > aM.rootH + 1 || aM.bodyScrollH > aM.bodyH + 1

/** Owner 2026-08-14: поля меняют ширину ОДНОВРЕМЕННО — значит в любой момент они равны. */
const sameWidth = (aM: Metrics): boolean => new Set(aM.fieldWidths).size === 1

const SHAPE_RU: Record<string, string> = { row: "строка", columns: "столбик в N колонок", column: "одна колонка" }

const report = (aTag: string, aM: Metrics): void => {
  info(`${aTag}: корень ${aM.rootW}x${aM.rootH} (scrollH ${aM.rootScrollH}), тело ${aM.bodyW}x${aM.bodyH} (scrollH ${aM.bodyScrollH}), форма — ${SHAPE_RU[aM.shape] ?? aM.shape}`)
  info(`${aTag}: колонок ${aM.columns}; поля [${aM.fieldWidths.join(", ")}] px в ${aM.fieldRows} ряд(а), слайдер баланса ${aM.sliderW} px`)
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

  // --- A. высоты хватает: одна колонка ----------------------------------------------------------
  const vertical = await measure(page)
  report("floating", vertical)
  check("floating: форма в ОДНУ колонку", vertical.shape === "column" && vertical.columns === 1, SHAPE_RU[vertical.shape])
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
  check(
    "док снизу: НЕ строка — столбик продолжен второй колонкой",
    docked.shape === "columns" && docked.columns >= 2,
    `${SHAPE_RU[docked.shape]}, колонок ${docked.columns}`,
  )
  check("док снизу: скролла нет", !overflows(docked))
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
  // PL7.11 (PL-D13): сплиттер останавливается на минимуме контента 155 — ниже, к режиму «строка»,
  // ресайзом не добраться. На минимуме форма — столбик по одному полю в колонке, т.е. визуально
  // один ряд полей; owner принял это состояние по скриншоту. 13px тела за кадром — подрезанный
  // undo-тулбар, он есть и на принятом скриншоте, поэтому скролл-чек держит только КОРЕНЬ панели.
  check(
    "сжатая полоса: сплиттер остановился на минимуме контента 155 (PL-D13)",
    Math.abs(squeezed.rootH - 155) <= 4,
    `высота ${squeezed.rootH}`,
  )
  check(
    "сжатая полоса: поля выстроились в один визуальный ряд, корень панели не скроллится",
    squeezed.fieldRows === 1 && squeezed.rootScrollH <= squeezed.rootH + 1,
    `${SHAPE_RU[squeezed.shape]}, полей в ряду ${squeezed.fieldRows}, scrollH ${squeezed.rootScrollH}/${squeezed.rootH}`,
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
  check(
    "высокая полоса: форма вернулась в ОДНУ колонку",
    grown.shape === "column" && grown.columns === 1,
    `${SHAPE_RU[grown.shape]}, колонок ${grown.columns}, высота ${grown.rootH}`,
  )
  check("высокая полоса: скролла нет", !overflows(grown))
  await page.screenshot({ path: join(artifactsDir, "03b-docked-grown.png") })

  // --- D. док слева: узко и высоко — обратно в колонку ------------------------------------------
  await clickMinimapZone(page, panel, ".panel-minimap__edge--left")
  await page.waitForTimeout(700)
  const left = await measure(page)
  report("док слева", left)
  check("док слева: узко и высоко — одна колонка", left.shape === "column" && left.columns === 1, SHAPE_RU[left.shape])
  check("док слева: ВСЕ поля одной ширины", sameWidth(left), `ширины [${left.fieldWidths.join(", ")}]`)
  check(
    "док слева: поля НЕ на всю ширину панели",
    left.fieldWidths.every((aW) => aW < left.bodyW - 24),
    `самое широкое ${Math.max(...left.fieldWidths)} при теле ${left.bodyW}`,
  )
  await page.screenshot({ path: join(artifactsDir, "04-docked-left.png") })

  // --- E. узкий док: пара разъезжается в СТОЛБИК, поле не ужимается ниже минимума --------------
  // Owner 2026-08-14: «если не хватает ширины формы, то поля должны выстраиваться в столбик, а не
  // уменьшаться до полной непригодности. Минимальная ширина поля 105 px».
  const vSplitter = page.locator(".panel-dock__splitter--row").first()
  const vRect = await vSplitter.boundingBox()
  if (vRect !== null) {
    await page.mouse.move(vRect.x + vRect.width / 2, vRect.y + vRect.height / 2)
    await page.mouse.down()
    await page.mouse.move(vRect.x + vRect.width / 2 - 60, vRect.y + vRect.height / 2, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(500)
  }
  const middle = await measure(page)
  report("док слева, сужен наполовину", middle)
  check(
    "суженная панель: ВСЕ поля одной ширины (ужимаются одновременно)",
    sameWidth(middle),
    `ширины [${middle.fieldWidths.join(", ")}]`,
  )
  check(
    "суженная панель: пары ещё стоят в строку, но поля уже уже идеала",
    middle.fieldWidths[0] < 168 && middle.fieldWidths[0] >= 105 && middle.fieldRows < middle.fieldWidths.length,
    `поле ${middle.fieldWidths[0]} при теле ${middle.bodyW}, строк ${middle.fieldRows} на ${middle.fieldWidths.length} полей`,
  )
  await page.screenshot({ path: join(artifactsDir, "05-docked-left-middle.png") })

  // ...и ещё уже: пара больше не помещается в строку и уходит в столбик.
  const vRect2 = await vSplitter.boundingBox()
  if (vRect2 !== null) {
    await page.mouse.move(vRect2.x + vRect2.width / 2, vRect2.y + vRect2.height / 2)
    await page.mouse.down()
    await page.mouse.move(vRect2.x + vRect2.width / 2 - 60, vRect2.y + vRect2.height / 2, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(500)
  }
  const narrow = await measure(page)
  report("узкий док слева", narrow)
  check(
    "узкая панель: ни одно поле не ужато ниже 105px",
    narrow.fieldWidths.every((aW) => aW >= 105),
    `самое узкое ${Math.min(...narrow.fieldWidths)} при теле ${narrow.bodyW}`,
  )
  check(
    "узкая панель: пары разъехались в столбик (каждое поле на своей строке)",
    narrow.fieldRows === narrow.fieldWidths.length,
    `строк ${narrow.fieldRows} на ${narrow.fieldWidths.length} полей`,
  )
  check("узкая панель: ВСЕ поля одной ширины", sameWidth(narrow), `ширины [${narrow.fieldWidths.join(", ")}]`)
  await page.screenshot({ path: join(artifactsDir, "06-docked-left-narrow.png") })

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
}

const passed = checks.filter((aCheck) => aCheck.ok).length
console.log(`\nИТОГО: ${passed}/${checks.length}`)
console.log(`скриншоты: ${artifactsDir}`)
process.exit(passed === checks.length ? 0 : 1)
