// gtrack-mode-eye ME1.1 (ME-D1..ME-D4) — приёмочная проба глаза на графиках расписания.
// Владелец 2026-09-04: «Добавить иконку-глаз в каждый тип графика. Сейчас эта иконка есть только у
// волны и спекра внутри трека. Нужно чтобы она была в каждом графике — Базовая Частота, Частота
// биения, Баланс и Громкость».
//
// Проверяет живой DOM и живые КЛИКИ в собранном приложении:
//   1. глаз есть у КАЖДОГО графика расписания (все четыре режима), и вообще у всех на экране;
//   2. он в правом верхнем углу графика — там же, где у соло-волны/спектра (ME-D1);
//   3. клик по глазу убирает ИМЕННО этот график, соседние графики дорожки остаются (ME-D2);
//   4. чекбокс этого режима в выпадашке гаснет — глаз и чекбокс двигают одно состояние (ME-D2);
//   5. возврат чекбоксом возвращает график с ПРЕЖНЕЙ высотой, а не дефолтной;
//   6. кнопка не отбирает жесты канвы: клик рядом с ней ничего не прячет и не даёт ошибок (R2);
//   7. глаз на последнем графике уводит дорожку в «Скрытые дорожки», возврат оттуда работает (ME-D3).
//
// Запуск: node src/probe-gtrack-mode-eye.ts   (нужен свежий `bun run build` в MindWaveCore/ui)
import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { closeLaneForm, openLaneForm } from "./lane-form-kit.ts"
import { viewKey } from "./hosts.ts"
import { startSandboxServer } from "./sandbox.ts"

const checks: Array<{ name: string; ok: boolean; detail: string }> = []
function check(name: string, ok: boolean, detail = ""): void {
  checks.push({ name, ok, detail })
  console.log(`${ok ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${name}${detail ? `  — ${detail}` : ""}`)
}

const LANE_BAR = ".tracks-panel__gtrack-header:not(.tracks-panel__overall-header)"
const MODE_NAMES = ["Базовая частота", "Частота биений", "Громкость", "Баланс"] as const

/** Ждём, пока значение станет ожидаемым (перерисовка идёт через персист и реактивность). */
async function waitFor<T>(read: () => Promise<T>, want: T, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const seen = await read()
    if (seen === want || Date.now() > deadline) return seen
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const fixture = await corpusGnauralPath()

const browser = await chromium.launch({ headless: true })
try {
  const page: Page = await browser.newPage({ viewport: { width: 1500, height: 880 } })
  // LNP-D6: выпадашка «Скрытые» в тулбаре — по настройке, умолчание выкл; последняя проверка читает её список.
  await page.addInitScript((aKey: string) => { localStorage.setItem(aKey, "true") }, viewKey("lane-hidden-toolbar-dropdown"))
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.locator(LANE_BAR).first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)

  // Дорожка, на которой работаем, — первая. Её id берём из бара: он есть и у свёрнутой дорожки.
  const laneId = await page.locator(LANE_BAR).first().getAttribute("data-gtrack-lane-bar")
  check("id первой дорожки прочитан", laneId !== null, `lane=${laneId}`)
  const LANE_GRAPH = `.gtrack-view[data-gtrack-lane="${laneId}"]`
  const laneGraphs = page.locator(LANE_GRAPH)
  const laneGraphCount = (): Promise<number> => laneGraphs.count()
  const barCount = (): Promise<number> => page.locator(LANE_BAR).count()

  // lane-panel LNP3.1: меню-глаза нет — форма дорожки в панели «Параметры дорожек», открывается кликом по имени в баре.
  const openMenu = async (): Promise<void> => {
    await openLaneForm(page, page.locator(LANE_BAR).first())
    await page.waitForTimeout(300)
  }
  const closeMenu = async (): Promise<void> => {
    await closeLaneForm(page)
    await page.waitForTimeout(400)
  }
  /** Какие режимы отмечены в блоке «Gnaural расписание» — по подписям строк. */
  const checkedModes = (): Promise<string[]> =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".lane-view__block--schedule .lane-view__mode-row")]
        .filter((row) => {
          const box = row.querySelector<HTMLElement>(".lane-view__mode-box")
          return box !== null &&
            (box.classList.contains("q-checkbox--truthy") || box.querySelector(".q-checkbox__inner--truthy") !== null)
        })
        .map((row) => (row.querySelector(".lane-view__mode-box")?.textContent ?? "").trim()),
    )
  /** Строку режима адресуем ПОЗИЦИЕЙ в каноническом порядке GTRACK_MODES, а не поиском по тексту:
      hasText ищет подстроку по всей строке, а строка «Громкость» несёт тумблер «Полоса баланса
      (L/R громкость)» — по слову «Баланс» находилась она же, и клик выключал уже включённое.
      Что позиция и подпись не разъехались, проверяется отдельно (порядок подписей). */
  const modeBox = (name: string) =>
    page
      .locator(".lane-view__block--schedule .lane-view__mode-row")
      .nth(MODE_NAMES.indexOf(name as (typeof MODE_NAMES)[number]))
      .locator(".lane-view__mode-box")
      .first()
  const modeRowLabels = (): Promise<string[]> =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".lane-view__block--schedule .lane-view__mode-row")].map((row) =>
        (row.querySelector(".lane-view__mode-box")?.textContent ?? "").trim(),
      ),
    )

  // --- Подготовка: у дорожки должны быть ВСЕ четыре режима. Состояние песочницы переживает
  //     прогоны, поэтому набор создаём явно, а исходный запоминаем и вернём в конце
  //     (память assertions-that-pass-by-themselves).
  await openMenu()
  const modesAtStart = await checkedModes()
  check("исходный набор режимов дорожки прочитан", modesAtStart.length > 0, modesAtStart.join(" | "))
  const rowLabels = await modeRowLabels()
  check(
    "строки режимов идут в каноническом порядке (адресация по позиции верна)",
    rowLabels.join(" | ") === MODE_NAMES.join(" | "),
    rowLabels.join(" | "),
  )
  for (const name of MODE_NAMES) {
    if (!(await checkedModes()).includes(name)) {
      await modeBox(name).click()
      await page.waitForTimeout(500)
    }
  }
  const modesAll = await checkedModes()
  check("все четыре режима включены для пробы", modesAll.length === 4, modesAll.join(" | "))
  await closeMenu()
  const graphsAll = await waitFor(laneGraphCount, 4)
  check("дорожка рисует четыре графика", graphsAll === 4, `графиков: ${graphsAll}`)

  // --- 1. Глаз есть на каждом графике дорожки, и подписи совпадают с четырьмя режимами.
  const perGraph = await page.evaluate((sel) => {
    return [...document.querySelectorAll<HTMLElement>(sel)].map((g) => {
      const btn = g.querySelector<HTMLElement>(".gtrack-view__actions .q-btn")
      const gr = g.getBoundingClientRect()
      const br = btn?.getBoundingClientRect() ?? null
      return {
        label: (g.querySelector(".gtrack-view__label-overlay")?.textContent ?? "").trim(),
        glyph: (btn?.querySelector(".q-icon")?.textContent ?? "").trim(),
        // ME-D1: правый верхний угол графика, как .waveform-view__actions (right:4px, top:2px).
        offRight: br === null ? null : Math.round(gr.right - br.right),
        offTop: br === null ? null : Math.round(br.top - gr.top),
        // R2: кнопка не должна занимать заметную долю поля графика.
        areaPct: br === null ? null : Math.round(((br.width * br.height) / (gr.width * gr.height)) * 1000) / 10,
      }
    })
  }, LANE_GRAPH)
  check(
    "у каждого из четырёх графиков есть глаз",
    perGraph.length === 4 && perGraph.every((g) => g.glyph === "visibility_off"),
    perGraph.map((g) => `${g.label || "(без подписи)"}: ${g.glyph || "нет"}`).join(" | "),
  )
  check(
    "глаза стоят у всех четырёх типов графика",
    perGraph.map((g) => g.label).join(" | ") === MODE_NAMES.join(" | "),
    perGraph.map((g) => g.label).join(" | "),
  )
  // --- 2. Геометрия ME-D1 — та же, что у соло-волны.
  check(
    "глаз прижат к правому краю графика (как у волны: right 4px)",
    perGraph.every((g) => g.offRight !== null && g.offRight >= 0 && g.offRight <= 10),
    perGraph.map((g) => `right=${g.offRight}`).join(" | "),
  )
  // У ПЕРВОГО графика стека сверху идёт ось времени (18px): там кнопка опускается под её полосу,
  // иначе накрывает последнюю метку времени. У остальных графиков оси нет — там top как у волны.
  check(
    "на графике с осью времени глаз опущен под неё, на остальных — в самом углу",
    perGraph[0]?.offTop !== null && perGraph[0]!.offTop! >= 18 && perGraph[0]!.offTop! <= 26 &&
      perGraph.slice(1).every((g) => g.offTop !== null && g.offTop >= 0 && g.offTop <= 10),
    perGraph.map((g) => `top=${g.offTop}`).join(" | "),
  )
  check(
    "кнопка занимает малую долю поля графика (R2)",
    perGraph.every((g) => g.areaPct !== null && g.areaPct < 2),
    perGraph.map((g) => `${g.areaPct}%`).join(" | "),
  )
  // Глаз есть у КАЖДОГО графика расписания на экране, не только у подопытной дорожки.
  const global = await page.evaluate(() => ({
    graphs: document.querySelectorAll(".gtrack-view").length,
    eyes: [...document.querySelectorAll(".gtrack-view__actions .q-btn .q-icon")].filter(
      (i) => (i.textContent ?? "").trim() === "visibility_off",
    ).length,
  }))
  check(
    "глаз есть у каждого графика расписания на экране",
    global.graphs > 0 && global.eyes === global.graphs,
    `графиков ${global.graphs}, глаз ${global.eyes}`,
  )

  // --- Высота второго графика делается ОТЛИЧНОЙ от остальных: иначе проверка «высота вернулась»
  //     прошла бы сама по себе на одинаковых числах.
  const laneHeights = (): Promise<number[]> =>
    page.evaluate(
      (sel) =>
        [...document.querySelectorAll<HTMLElement>(sel)].map((g) =>
          Math.round((g.closest(".tracks-panel__gtrack-inline") as HTMLElement | null)?.getBoundingClientRect().height ?? 0),
        ),
      LANE_GRAPH,
    )
  await laneGraphs.nth(1).scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  const handleBox = await page.evaluate((sel) => {
    const graph = document.querySelectorAll<HTMLElement>(sel)[1]
    const wrap = graph?.closest(".tracks-panel__gtrack-inline") as HTMLElement | null
    const handle = wrap?.nextElementSibling as HTMLElement | null
    if (handle === null || !handle.classList.contains("audio-page__spectrogram-bottom-handle")) return null
    const r = handle.getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height }
  }, LANE_GRAPH)
  if (handleBox !== null) {
    await page.mouse.move(handleBox.x + Math.min(200, handleBox.w / 2), handleBox.y + handleBox.h / 2)
    await page.mouse.down()
    for (let i = 1; i <= 10; i += 1) await page.mouse.move(handleBox.x + Math.min(200, handleBox.w / 2), handleBox.y + handleBox.h / 2 + i * 5)
    await page.mouse.up()
    await page.waitForTimeout(700)
  }
  const heightsBefore = await laneHeights()
  check(
    "график «Частота биений» имеет СВОЮ высоту (драг ручки)",
    heightsBefore.length === 4 && heightsBefore[1] !== heightsBefore[0] && heightsBefore[1] !== heightsBefore[2],
    `высоты: ${heightsBefore.join(" / ")}`,
  )

  // --- 6. R2: клик по канве рядом с кнопкой ничего не прячет (жест канвы не перехвачен).
  const nearBtn = await page.evaluate((sel) => {
    const g = document.querySelectorAll<HTMLElement>(sel)[0]
    const btn = g?.querySelector<HTMLElement>(".gtrack-view__actions .q-btn")
    if (!g || !btn) return null
    const gr = g.getBoundingClientRect()
    const br = btn.getBoundingClientRect()
    return { x: Math.round(br.left - 40), y: Math.round(br.top + br.height / 2), inGraph: br.left - 40 > gr.left }
  }, LANE_GRAPH)
  if (nearBtn !== null && nearBtn.inGraph) {
    await laneGraphs.first().scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    const spot = await page.evaluate((sel) => {
      const g = document.querySelectorAll<HTMLElement>(sel)[0]
      const btn = g?.querySelector<HTMLElement>(".gtrack-view__actions .q-btn")
      if (!g || !btn) return null
      const br = btn.getBoundingClientRect()
      return { x: Math.round(br.left - 40), y: Math.round(br.top + br.height / 2) }
    }, LANE_GRAPH)
    if (spot !== null) {
      await page.mouse.click(spot.x, spot.y)
      await page.waitForTimeout(600)
      check(
        "клик по канве в 40px от кнопки не прячет график (R2)",
        (await laneGraphCount()) === 4,
        `графиков после клика: ${await laneGraphCount()}`,
      )
    }
  }

  // --- 3. Клик по глазу графика «Частота биений» убирает именно его.
  await laneGraphs.nth(1).locator(".gtrack-view__actions .q-btn").click()
  const afterHide = await waitFor(laneGraphCount, 3)
  check("глаз убрал свой график", afterHide === 3, `графиков: ${afterHide}`)
  const labelsAfter = await page.evaluate((sel) =>
    [...document.querySelectorAll<HTMLElement>(sel)].map((g) => (g.querySelector(".gtrack-view__label-overlay")?.textContent ?? "").trim()),
    LANE_GRAPH,
  )
  check(
    "убран ИМЕННО «Частота биений», соседи остались",
    labelsAfter.join(" | ") === "Базовая частота | Громкость | Баланс",
    labelsAfter.join(" | "),
  )
  const heightsAfterHide = await laneHeights()
  check(
    "высоты оставшихся графиков не поехали",
    heightsAfterHide.join("/") === [heightsBefore[0], heightsBefore[2], heightsBefore[3]].join("/"),
    `было ${heightsBefore.join(" / ")}, стало ${heightsAfterHide.join(" / ")}`,
  )

  // --- 4. Чекбокс режима погас — глаз и чекбокс двигают одно состояние (ME-D2).
  await openMenu()
  const checkedAfterHide = await checkedModes()
  check(
    "чекбокс «Частота биений» погас, остальные три отмечены",
    !checkedAfterHide.includes("Частота биений") && checkedAfterHide.length === 3,
    checkedAfterHide.join(" | "),
  )

  // --- 5. Возврат чекбоксом: график вернулся с прежней высотой.
  await modeBox("Частота биений").click()
  await page.waitForTimeout(900)
  await closeMenu()
  const backCount = await waitFor(laneGraphCount, 4)
  check("возврат чекбоксом вернул график", backCount === 4, `графиков: ${backCount}`)
  const heightsBack = await laneHeights()
  check(
    "вернувшийся график сохранил СВОЮ высоту, а не дефолтную",
    heightsBack.join("/") === heightsBefore.join("/"),
    `было ${heightsBefore.join(" / ")}, стало ${heightsBack.join(" / ")}`,
  )

  // --- 7. ME-D3: глазом снимаем все четыре — дорожка уходит в «Скрытые дорожки».
  // Список скрытых читаем ДО скрытия: в корпусе уже лежат чужие скрытые дорожки, и возврат «первой
  // попавшейся» вернул бы чужую, а нашу оставил скрытой — корпус уехал бы молча.
  const hiddenList = async (): Promise<string[]> => {
    const btn = page.locator('button[aria-label="Скрытые полосы"]').first()
    if ((await btn.count()) === 0) return []
    await btn.click()
    await page.locator(".q-menu .q-item").first().waitFor({ timeout: 10_000 })
    const items = await page.evaluate(() =>
      [...document.querySelectorAll(".q-menu .q-item")].map((el) => (el.textContent ?? "").trim()),
    )
    await page.keyboard.press("Escape")
    await page.waitForTimeout(300)
    return items
  }
  const hiddenAtStart = await hiddenList()
  const barsBefore = await barCount()
  for (let i = 0; i < 4; i += 1) {
    const left = await laneGraphCount()
    if (left === 0) break
    await laneGraphs.first().locator(".gtrack-view__actions .q-btn").click()
    await waitFor(laneGraphCount, left - 1)
  }
  const barsAfter = await waitFor(barCount, barsBefore - 1)
  check(
    "глаз на последнем графике убрал дорожку целиком (ME-D3)",
    (await laneGraphCount()) === 0 && barsAfter === barsBefore - 1,
    `баров было ${barsBefore}, стало ${barsAfter}; графиков дорожки ${await laneGraphCount()}`,
  )
  const hiddenAfter = await hiddenList()
  // Наша запись — та, которой в списке не было до скрытия.
  const rest = hiddenAtStart.slice()
  const added: number[] = []
  hiddenAfter.forEach((item, i) => {
    const at = rest.indexOf(item)
    if (at === -1) added.push(i)
    else rest.splice(at, 1)
  })
  check(
    "в «Скрытых дорожках» появилась ИМЕННО наша запись",
    added.length === 1,
    `было ${hiddenAtStart.length}, стало ${hiddenAfter.length}; новых ${added.length}: ${added.map((i) => hiddenAfter[i]).join(" | ")}`,
  )
  await page.locator('button[aria-label="Скрытые полосы"]').first().click()
  await page.locator(".q-menu .q-item").first().waitFor({ timeout: 10_000 })
  await page.locator(".q-menu .q-item").nth(added[0] ?? 0).click()
  await page.waitForTimeout(900)
  const barsRestored = await waitFor(barCount, barsBefore)
  check(
    "возврат из «Скрытых дорожек» вернул дорожку с графиком",
    barsRestored === barsBefore && (await laneGraphCount()) >= 1,
    `баров ${barsRestored}, графиков дорожки ${await laneGraphCount()}`,
  )

  // --- Возвращаем корпус в исходный набор режимов.
  await openMenu()
  for (const name of MODE_NAMES) {
    const on = (await checkedModes()).includes(name)
    const want = modesAtStart.includes(name)
    if (on !== want) {
      await modeBox(name).click()
      await page.waitForTimeout(500)
    }
  }
  const modesRestored = await checkedModes()
  await closeMenu()
  check(
    "исходный набор режимов дорожки восстановлен",
    modesRestored.slice().sort().join(" | ") === modesAtStart.slice().sort().join(" | "),
    `было ${modesAtStart.join(" | ")}, стало ${modesRestored.join(" | ")}`,
  )

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const failed = checks.filter((c) => !c.ok)
console.log(`\nИтог: ${checks.length - failed.length}/${checks.length} проверок пройдено`)
if (failed.length > 0) process.exitCode = 1
