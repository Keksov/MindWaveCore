// SI1.1 (lane-side-icons, SI-D4) — приёмочная проба в СОБРАННОМ приложении. Владелец 2026-09-04:
// «драг-дотс должны переехать в трекбар и отображаться тремя выпуклыми точками на цветной полоске,
// которая должна стать более широкой».
//
// Проверяет живой DOM и живой ЖЕСТ, а не свою копию вёрстки:
//   1. полоска трека шире прежних 4px и несёт три точки с тенью (выпуклость);
//   2. общие бары (волна/спектр) НЕ грипы — их полоска осталась прежней;
//   3. шеститочечного грипа в левой колонке графика больше нет;
//   4. атрибут графиков data-gtrack-lane не размножился (на нём стоят пробы f0041/seek-any-graph);
//   5. драг ЗА ПОЛОСКУ реально переставляет дорожки;
//   6. нажатие на полоску по-прежнему фокусирует дорожку (AH2.1, риск R3);
//   7. свёрнутая дорожка — тоже цель переноса (у неё нет графика, только бар).
//
// Запуск: node src/probe-si11-stripe-grip.ts   (нужен свежий `bun run build` в MindWaveCore/ui)
import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"

const checks: Array<{ name: string; ok: boolean; detail: string }> = []
function check(name: string, ok: boolean, detail = ""): void {
  checks.push({ name, ok, detail })
  console.log(`${ok ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${name}${detail ? `  — ${detail}` : ""}`)
}

const LANE_BAR = ".tracks-panel__gtrack-header:not(.tracks-panel__overall-header)"

/** Порядок ВИДИМЫХ дорожек — по идентификаторам на барах, а не по подписям (имена могут совпасть). */
const laneOrder = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-gtrack-lane-bar]")].map(
      (el) => el.dataset.gtrackLaneBar ?? "?",
    ),
  )

/** Драг за полоску дорожки `from` до бара дорожки `to` (обе — позиции в текущем порядке). */
async function dragStripe(page: Page, from: number, to: number): Promise<void> {
  const stripe = page.locator(`${LANE_BAR} .tracks-panel__gtrack-header-stripe--grip`).nth(from)
  const targetBar = page.locator(LANE_BAR).nth(to)
  // Память probe-drag-needs-scroll: mouse.* адресует ВЬЮПОРТ — без прокрутки жеста не происходит,
  // а проба рапортует «изменений нет».
  await stripe.scrollIntoViewIfNeeded()
  await page.waitForTimeout(300)
  const a = await stripe.boundingBox()
  const b = await targetBar.boundingBox()
  if (a === null || b === null) throw new Error(`нет геометрии: полоска=${JSON.stringify(a)} цель=${JSON.stringify(b)}`)
  const x = a.x + a.width / 2
  const y0 = a.y + a.height / 2
  const y1 = b.y + b.height / 2
  await page.mouse.move(x, y0)
  await page.mouse.down()
  for (let i = 1; i <= 12; i += 1) await page.mouse.move(x, y0 + ((y1 - y0) * i) / 12)
  await page.mouse.up()
  await page.waitForTimeout(700)
}

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const fixture = await corpusGnauralPath()

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 880 } })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.locator(LANE_BAR).first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)

  // --- 1+2. Геометрия полоски и её точек.
  const stripe = await page.evaluate((barSel) => {
    const bar = document.querySelector<HTMLElement>(barSel)
    const grip = bar?.querySelector<HTMLElement>(".tracks-panel__gtrack-header-stripe--grip") ?? null
    if (grip === null) return null
    const dots = getComputedStyle(grip, "::after")
    const overall = [
      ...document.querySelectorAll<HTMLElement>(".tracks-panel__overall-header .tracks-panel__gtrack-header-stripe"),
    ]
    return {
      width: Math.round(grip.getBoundingClientRect().width),
      barHeight: Math.round((bar as HTMLElement).getBoundingClientRect().height),
      cursor: getComputedStyle(grip).cursor,
      dotW: dots.width,
      dotColumnH: dots.height,
      tile: dots.backgroundSize,
      filter: dots.filter,
      grips: document.querySelectorAll(".tracks-panel__gtrack-header-stripe--grip").length,
      overallWidths: overall.map((el) => Math.round(el.getBoundingClientRect().width)),
      overallGrips: overall.filter((el) =>
        el.classList.contains("tracks-panel__gtrack-header-stripe--grip"),
      ).length,
    }
  }, LANE_BAR)
  check("полоска-грип есть в баре дорожки", stripe !== null, JSON.stringify(stripe))
  if (stripe !== null) {
    check(
      "полоска стала шире прежних 4px",
      stripe.width === 10,
      `${stripe.width}px (было 4px), курсор=${stripe.cursor}`,
    )
    // Три точки: колонка ровно в три плитки (плитка = точка + зазор), и она влезает в бар.
    const tileH = Number.parseFloat(stripe.tile.split(" ")[1] ?? "0")
    const colH = Number.parseFloat(stripe.dotColumnH)
    check(
      "на полоске ровно ТРИ точки",
      tileH > 0 && colH / tileH === 3,
      `колонка=${stripe.dotColumnH} плитка=${stripe.tile} → ${tileH > 0 ? colH / tileH : "?"} точки`,
    )
    check(
      "колонка точек влезает в бар",
      colH <= stripe.barHeight,
      `колонка=${colH}px, бар=${stripe.barHeight}px`,
    )
    check(
      "точки выпуклые (своя тень у каждой)",
      stripe.filter.includes("drop-shadow"),
      stripe.filter,
    )
    check(
      "общие бары волны/спектра — не грипы, полоска прежняя",
      stripe.overallGrips === 0 && stripe.overallWidths.every((w) => w === 4),
      `грипов=${stripe.overallGrips}, ширины=${stripe.overallWidths.join("/")}`,
    )
  }

  // --- 3. Шеститочечного грипа в левой колонке графика больше нет.
  const oldGrip = await page.evaluate(() => ({
    byClass: document.querySelectorAll(".gtrack-view__grip").length,
    byGlyph: [...document.querySelectorAll(".gtrack-view__side-actions .q-icon")].filter(
      (el) => (el.textContent ?? "").trim() === "drag_indicator",
    ).length,
  }))
  check(
    "грип ушёл из левой колонки графика",
    oldGrip.byClass === 0 && oldGrip.byGlyph === 0,
    `.gtrack-view__grip=${oldGrip.byClass}, иконок drag_indicator=${oldGrip.byGlyph}`,
  )

  // --- 4. data-gtrack-lane остался 1:1 с графиками: пробы f0041/seek-any-graph считают им дорожки
  //        и лезут внутрь за canvas — второй носитель атрибута сломал бы их молча.
  const attrs = await page.evaluate((barSel) => ({
    laneAttr: document.querySelectorAll("[data-gtrack-lane]").length,
    graphs: document.querySelectorAll(".tracks-panel__gtrack-over").length,
    withCanvas: [...document.querySelectorAll("[data-gtrack-lane]")].filter(
      (el) => el.querySelector("canvas.gtrack-view__canvas") !== null,
    ).length,
    barAttr: document.querySelectorAll("[data-gtrack-lane-bar]").length,
    bars: document.querySelectorAll(barSel).length,
  }), LANE_BAR)
  check(
    "data-gtrack-lane по-прежнему 1:1 с графиками (пробы целы)",
    attrs.laneAttr === attrs.graphs && attrs.withCanvas === attrs.laneAttr,
    `атрибут=${attrs.laneAttr}, графиков=${attrs.graphs}, с canvas внутри=${attrs.withCanvas}`,
  )
  check(
    "цель драга у каждого бара дорожки",
    attrs.barAttr === attrs.bars && attrs.bars >= 2,
    `баров=${attrs.bars}, с атрибутом=${attrs.barAttr}`,
  )

  // --- 6. Фокус (риск R3): нажатие на полоску фокусирует ЕЁ дорожку. Исходное состояние создаём
  //        явно — фокус уводим на соседнюю дорожку, иначе проверка прошла бы сама по себе
  //        (память assertions-that-pass-by-themselves).
  const focusedIndex = (): Promise<number> =>
    page.evaluate((barSel) =>
      [...document.querySelectorAll(barSel)].findIndex((el) =>
        el.classList.contains("tracks-panel__gtrack-header--focused"),
      ), LANE_BAR)
  await page.locator(`${LANE_BAR} .tracks-panel__gtrack-header-title`).nth(1).click()
  await page.waitForTimeout(400)
  const focusBefore = await focusedIndex()
  check("фокус уведён на вторую дорожку (исходное состояние создано)", focusBefore === 1, `фокус=${focusBefore}`)
  await page.locator(`${LANE_BAR} .tracks-panel__gtrack-header-stripe--grip`).first().click()
  await page.waitForTimeout(400)
  const focusAfter = await focusedIndex()
  check(
    "нажатие на полоску фокусирует её дорожку (AH2.1 не сломан)",
    focusAfter === 0,
    `фокус был ${focusBefore}, стал ${focusAfter}`,
  )

  // --- 5. Живой жест: драг за полоску переставляет дорожки.
  const before = await laneOrder(page)
  check("видимых дорожек хотя бы две", before.length >= 2, `порядок: ${before.join(",")}`)
  await dragStripe(page, 0, 1)
  const after = await laneOrder(page)
  check(
    "драг за полоску переставил дорожки",
    after[0] === before[1] && after[1] === before[0],
    `было ${before.join(",")} → стало ${after.join(",")}`,
  )

  // --- 7. Свёрнутая дорожка тоже принимает драг (у неё нет графика — только бар). Заодно этот
  //        второй обмен возвращает корпусу исходный порядок дорожек.
  await page.locator(`${LANE_BAR} .tracks-panel__gtrack-fold`).nth(1).click()
  await page.waitForTimeout(700)
  const foldedGraphs = await page.evaluate((barSel) => {
    const bars = [...document.querySelectorAll<HTMLElement>(barSel)]
    const bar = bars[1]
    if (bar === undefined) return null
    const id = bar.dataset.gtrackLaneBar
    return [...document.querySelectorAll<HTMLElement>("[data-gtrack-lane]")].filter(
      (el) => el.dataset.gtrackLane === id && el.getBoundingClientRect().height > 0,
    ).length
  }, LANE_BAR)
  check("вторая дорожка свёрнута — её графика на экране нет", foldedGraphs === 0, `видимых графиков: ${foldedGraphs}`)
  const beforeFolded = await laneOrder(page)
  await dragStripe(page, 0, 1)
  const afterFolded = await laneOrder(page)
  check(
    "драг на бар СВЁРНУТОЙ дорожки тоже переставляет",
    afterFolded[0] === beforeFolded[1] && afterFolded[1] === beforeFolded[0],
    `было ${beforeFolded.join(",")} → стало ${afterFolded.join(",")}`,
  )
  // Возвращаем корпус в исходный вид: развернуть дорожку, порядок уже восстановлен вторым обменом.
  await page.locator(`${LANE_BAR} .tracks-panel__gtrack-fold`).nth(0).click()
  await page.waitForTimeout(700)
  const restored = await laneOrder(page)
  check(
    "порядок дорожек в корпусе восстановлен",
    restored.join(",") === before.join(","),
    `исходный ${before.join(",")}, сейчас ${restored.join(",")}`,
  )
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const failed = checks.filter((c) => !c.ok)
console.log(`\nИтог: ${checks.length - failed.length}/${checks.length} проверок пройдено`)
if (failed.length > 0) process.exitCode = 1
