// lint-problems-panel LP1.3 — приёмочная проба панели «Проблемы расписания» (бывшие BK3/BK4/BK5).
//
// Что проверяется реальными жестами в собранном приложении:
//   1. Бейдж проблем в шапке «Треков» виден и несёт счётчик диагностик (26 на фикстуре).
//   2. Бейдж ОТКРЫВАЕТ стандартное окно @panel: ячейка дока появляется там, где её не было,
//      PanelWindow в неё телепортирован, справа от дорожек, шириной 340.
//   3. BK3: клик по строке НЕ закрывает список и наводит на ТУ САМУЮ точку. Выделение вершины
//      живёт только на канве (DOM-признака нет), поэтому меряем канву: суммы яркости по колонкам
//      до и после клика и центр тяжести изменений. Проблема у точки 0 подсвечивает начало
//      дорожки, следующая за ней проблема у точки 42 — конец. Это ответ на «подсветилось ГДЕ
//      НАДО», а не на «что-то перерисовалось».
//   4. Escape закрывает список; следующее звено цепочки (closeInspector) гасит ЦЕЛЬ инспекции,
//      а не окно, — цели нет, поэтому окно инспектора остаётся (замер, не ожидание).
//   5. Док вниз через меню титлбара и перезагрузка: место панели переживает и жест, и reload.
//   6. BK4: у кластера нулевых сегментов появилась кнопка; исправление снимает строку, Ctrl+Z
//      возвращает её.
//   7. BK5: кнопка открывает ДИАЛОГ вариантов — у стыка цикла их три, у нечинибельного правила
//      один («скрыть»); зеркальный фикс снимает строку.
//   8. BK5: скрытие переживает перезагрузку и переоткрытие файла, «Вернуть» возвращает строку, а
//      бейдж при нуле видимых проблем сереет и показывает число скрытых, а не исчезает.
//
// Фикстура (LP-D17) лежит в fixtures/lint/ и копируется в песочницу ЭТОЙ пробой. В общий
// fixtures/ её класть нельзя: sandbox.copyFixtures перекладывает оттуда всё подряд по алфавиту, а
// fixturePaths[0] — цель правок у слоя 2 и у probe-panel-dock; «driving-triplets» встал бы перед
// «points» и молча переадресовал бы чужие тесты.
//
// Запуск: node src/probe-lint-problems.ts   (раннер node, не bun — chromium.launch под bun виснет)
import { copyFile } from "node:fs/promises"
import { basename, join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { clickMinimapZone, rectOf } from "./panel-gestures.ts"
import { startSandboxServer } from "./sandbox.ts"

const checks: Array<{ name: string; ok: boolean; detail: string }> = []
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  checks.push({ name: aName, ok: aOk, detail: aDetail })
  console.log(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail !== "" ? ` — ${aDetail}` : ""}`)
}

const LINT_FIXTURE = join(import.meta.dirname, "..", "fixtures", "lint", "driving-triplets.gnaural")

const sandbox = await startSandboxServer({})
const browser = await chromium.launch({ headless: true })
try {
  const fixture = join(sandbox.filesDir, basename(LINT_FIXTURE))
  await copyFile(LINT_FIXTURE, fixture)

  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.locator(".panel-dock__cell--tracks").waitFor({ timeout: 30_000 })
  await preloadFixture(page, fixture)
  await page.waitForTimeout(1500)

  const badge = page.locator('[aria-label="Проблемы расписания"]')
  const cell = page.locator('[data-panel-cell="lint-problems"]')

  check("бейдж проблем виден", (await badge.count()) === 1)
  const badgeText = (await badge.locator(".q-badge").innerText().catch(() => "")).trim()
  check("счётчик на бейдже = 26", badgeText === "26", `текст «${badgeText}»`)

  // Предусловие явно: панель ЗАКРЫТА до жеста (иначе проверка «открылась» истинна сама по себе).
  check("до клика ячейки панели в доке нет", (await cell.count()) === 0)

  await badge.click()
  await page.waitForTimeout(600)
  check("после клика ячейка панели в доке есть", (await cell.count()) === 1)
  check("PanelWindow телепортирован в ячейку", (await cell.locator(".panel-window").count()) === 1)

  // Только ВИДИМЫЕ строки: у раздела скрытых свои .q-item, и общий селектор смешал бы их.
  const rows = cell.locator(".lint-problems__body > .q-list > .q-item")
  check("строк проблем в списке = 26", (await rows.count()) === 26, `${await rows.count()}`)

  const tracks = page.locator(".panel-dock__cell--tracks")
  let cellRect = await rectOf(cell)
  const tracksRect = await rectOf(tracks)
  check(
    "панель справа от дорожек",
    cellRect.x >= tracksRect.x + tracksRect.w - 1,
    `x=${Math.round(cellRect.x)} против правого края дорожек ${Math.round(tracksRect.x + tracksRect.w)}`,
  )
  check("ширина ≈340", Math.abs(cellRect.w - 340) <= 3, `${Math.round(cellRect.w)}`)

  // --- LP1.2: клик по строке НЕ закрывает список и по-прежнему наводит на ТУ САМУЮ точку -------
  // Выделение вершины живёт только на канве (DOM-признака у него нет), поэтому меряем канву:
  // суммарная яркость по КОЛОНКАМ до и после клика, центр тяжести изменений — по оси времени.
  // Это отвечает не на «что-то поменялось», а на «поменялось ТАМ, где стоит проблемная точка».
  const columnSums = async (): Promise<number[]> =>
    page.evaluate(() => {
      const c = document.querySelectorAll("canvas.gtrack-view__canvas")[0] as HTMLCanvasElement
      const ctx = c.getContext("2d")
      if (ctx === null) return []
      const { width, height } = c
      const d = ctx.getImageData(0, 0, width, height).data
      const cols = new Array<number>(width).fill(0)
      for (let x = 0; x < width; x += 1) {
        let sum = 0
        for (let y = 0; y < height; y += 1) {
          const i = (y * width + x) * 4
          sum += (d[i] ?? 0) + (d[i + 1] ?? 0) + (d[i + 2] ?? 0)
        }
        cols[x] = sum
      }
      return cols
    })

  /** Центр тяжести изменений между двумя снимками, в долях ширины (null — изменений нет). */
  const changeCentroid = (aBefore: number[], aAfter: number[]): { at: number; mass: number } | null => {
    let mass = 0
    let weighted = 0
    for (let x = 0; x < Math.min(aBefore.length, aAfter.length); x += 1) {
      const delta = Math.abs((aAfter[x] ?? 0) - (aBefore[x] ?? 0))
      mass += delta
      weighted += delta * x
    }
    return mass === 0 ? null : { at: weighted / mass / aBefore.length, mass }
  }

  // Курсор с канвы — иначе подсветка наведения подмешается в замер.
  await page.mouse.move(5, 5)
  await page.waitForTimeout(300)
  const baseCols = await columnSums()
  check("канва первой дорожки читается", baseCols.length > 100, `${baseCols.length} колонок`)

  // Строка 2 — zero-run у точки 0 (самое НАЧАЛО голоса): подсветка обязана лечь слева.
  await rows.nth(2).click()
  await page.mouse.move(5, 5)
  await page.waitForTimeout(400)
  const afterStart = await columnSums()
  const cStart = changeCentroid(baseCols, afterStart)
  check(
    "клик по проблеме у точки 0 подсветил НАЧАЛО дорожки",
    cStart !== null && cStart.at < 0.25,
    cStart === null ? "канва не изменилась вовсе" : `центр изменений на ${(cStart.at * 100).toFixed(1)}% ширины`,
  )
  check("список ОСТАЛСЯ открыт после клика (суть BK3)", (await cell.count()) === 1)

  // Строка 0 — loop-click у точки 42 (перед КОНЦОМ): центр тяжести обязан уехать вправо.
  await rows.nth(0).click()
  await page.mouse.move(5, 5)
  await page.waitForTimeout(400)
  const afterEnd = await columnSums()
  const cEnd = changeCentroid(afterStart, afterEnd)
  check(
    "клик по проблеме у точки 42 перенёс подсветку в КОНЕЦ дорожки",
    cEnd !== null && cEnd.at > 0.6,
    cEnd === null ? "канва не изменилась вовсе" : `центр изменений на ${(cEnd.at * 100).toFixed(1)}% ширины`,
  )
  check("список всё ещё открыт", (await cell.count()) === 1)

  // Escape: первым закрывается список проблем, инспектор точки остаётся (порядок цепочки прежний).
  // NP4.2: панель инспектора переименована — audio.gtrackPointDialog «Параметры точки» →
  // «Свойства точки». Тумблер тулбара по-прежнему адресуем ПОДПИСЬЮ: это и есть та кнопка, по
  // которой жмёт владелец, и её имя должно быть тем самым.
  const inspectorBtn = page.locator('[aria-label="Свойства точки"]').locator("visible=true").first()
  await inspectorBtn.click()
  await page.waitForTimeout(400)
  // А вот САМО ОКНО ищем по содержимому, а не по заголовку (NP4.4). Заголовок инспектора
  // вычисляемый: к подписи приклеивается имя голоса, а в режиме таблицы он целиком другой
  // (audio.gtrackMultiSelected) — `:has-text(<подпись>)` держался на том, что проба не входит в
  // эти режимы. Тот же приём уже применён к этой панели в probe-point-form-layout.ts и к панели
  // свойств в scenario-journal-tooltips.ts.
  const inspectorWindow = page.locator(".panel-window:has(.point-inspector-panel)")
  check("инспектор точки открыт (предусловие цепочки Escape)", (await inspectorWindow.count()) === 1)

  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)
  check("Escape закрыл список проблем", (await cell.count()) === 0)
  check("инспектор точки при этом остался", (await inspectorWindow.count()) === 1)

  // Второй Escape: следующее звено цепочки — closeInspector — гасит ЦЕЛЬ ИНСПЕКЦИИ (guard
  // inspectorMode !== 'none'), а не окно панели. Цели у нас нет (выделение на канве её не ставит,
  // это делает только двойной клик по вершине), поэтому звено молчит и окно остаётся. Замеряем это
  // как есть: поведение звена LP1.2 не трогал, и «окно закроется» было ожиданием пробы, не контрактом.
  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)
  check("второй Escape окно инспектора не трогает (гасит цель, а её нет)", (await inspectorWindow.count()) === 1)

  // Возвращаем список для остальных проверок.
  await badge.click()
  await page.waitForTimeout(500)
  check("бейдж открыл список снова", (await cell.count()) === 1)

  // Док вниз через меню титлбара.
  await clickMinimapZone(
    page,
    cell.locator(".panel-window"),
    ".panel-minimap__cell--tracks .panel-minimap__cell-zone--bottom",
  )
  cellRect = await rectOf(cell)
  const tracksNow = await rectOf(tracks)
  check(
    "после минимапа панель ПОД дорожками",
    cellRect.y > tracksNow.y,
    `y=${Math.round(cellRect.y)} > ${Math.round(tracksNow.y)}`,
  )

  // Перезагрузка: место дока пережило.
  await page.reload({ waitUntil: "load" })
  await page.locator(".panel-dock__cell--tracks").waitFor({ timeout: 30_000 })
  await preloadFixture(page, fixture)
  await page.waitForTimeout(1200)
  const cellAfter = page.locator('[data-panel-cell="lint-problems"]')
  const okAfter = (await cellAfter.count()) === 1
  check("после reload панель на месте", okAfter)
  if (okAfter) {
    const r = await rectOf(cellAfter)
    const t = await rectOf(page.locator(".panel-dock__cell--tracks"))
    check("после reload она всё ещё под дорожками", r.y > t.y, `y=${Math.round(r.y)} > ${Math.round(t.y)}`)
  }
  // --- 6. BK4: схлопывание кластера нулевых сегментов ------------------------------------------
  const badgeCount = async (): Promise<string> => (await badge.locator(".q-badge").innerText()).trim()
  const dialog = page.locator(".lint-fix-dialog")
  const dialogOptions = dialog.locator(".q-list .q-item")
  const openPanel = async (): Promise<void> => {
    // Панель переживает reload, поэтому открываем ПО СОСТОЯНИЮ: слепой клик закрыл бы открытую.
    if ((await cell.count()) === 0) {
      await badge.click()
      await page.waitForTimeout(600)
    }
  }
  await openPanel()
  check("исходно 26 проблем", (await badgeCount()) === "26", await badgeCount())
  // Чинибельны loop-click (3) + zero-run (20); три degenerate-tail — без автофикса.
  const fixable = cell.locator('.lint-problems__body > .q-list > .q-item button:has-text("Исправить")')
  check("кнопок «Исправить…» — 23 из 26", (await fixable.count()) === 23, `${await fixable.count()}`)

  const zeroRunRow = rows.filter({ hasText: "возле точки 0" }).first()
  check("строка про кластер у точки 0 есть", (await zeroRunRow.count()) === 1)
  await zeroRunRow.locator("button").click()
  await page.waitForTimeout(400)
  check("диалог у zero-run: два варианта (схлопнуть / скрыть)", (await dialogOptions.count()) === 2, `${await dialogOptions.count()}`)
  await dialogOptions.nth(0).click()
  await page.waitForTimeout(800)
  check("после схлопывания 25", (await badgeCount()) === "25", await badgeCount())
  check("строка про точку 0 ушла", (await rows.filter({ hasText: "возле точки 0" }).count()) === 0)

  // Хоткей висит на окне (surfaces: MAIN_SURFACE), поэтому переводить фокус кликом не нужно —
  // и НЕЛЬЗЯ: к этому месту панель уже стоит внизу, и клик по прежним координатам дорожек не
  // попадает никуда.
  await page.keyboard.press("ControlOrMeta+z")
  await page.waitForTimeout(800)
  check("Ctrl+Z вернул 26", (await badgeCount()) === "26", await badgeCount())

  // --- 7. BK5: диалог вариантов у стыка цикла --------------------------------------------------
  await openPanel()
  const seamRow = rows.filter({ hasText: "не совпадает с началом" }).first()
  await seamRow.locator("button").click()
  await page.waitForTimeout(400)
  check("диалог у loop-click: три варианта", (await dialogOptions.count()) === 3, `${await dialogOptions.count()}`)
  const seamOptions = (await dialogOptions.allInnerTexts()).join(" | ").replace(/\s+/g, " ")
  check(
    "оба направления шва названы",
    seamOptions.includes("Подтянуть конец к началу") && seamOptions.includes("Подтянуть начало к концу"),
    seamOptions.slice(0, 100),
  )
  await dialogOptions.nth(1).click() // зеркальный: начало → к концу
  await page.waitForTimeout(800)
  check("зеркальный фикс снял строку (26 → 25)", (await badgeCount()) === "25", await badgeCount())

  // --- 8. BK5: скрытие, его стойкость и бейдж при нуле видимых ---------------------------------
  const tailRow = rows.filter({ hasText: "нулевой длительности (" }).first()
  const tailLabel = (await tailRow.locator("button").innerText()).trim()
  check("у нечинибельной строки кнопка «Скрыть…»", tailLabel.startsWith("Скрыть"), tailLabel)
  await tailRow.locator("button").click()
  await page.waitForTimeout(400)
  check("у нечинибельного правила единственный вариант", (await dialogOptions.count()) === 1, `${await dialogOptions.count()}`)
  await dialogOptions.nth(0).click()
  await page.waitForTimeout(800)
  const hiddenCount = await badgeCount()
  check("скрытие убрало строку из видимых", Number(hiddenCount) < 25, `25 → ${hiddenCount}`)
  check("появился раздел скрытых", (await cell.locator(".lint-problems__hidden").count()) === 1)

  await page.reload({ waitUntil: "load" })
  await page.locator(".panel-dock__cell--tracks").waitFor({ timeout: 30_000 })
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2000)
  check("скрытие пережило перезагрузку", (await badgeCount()) === hiddenCount, `${hiddenCount} → ${await badgeCount()}`)
  await openPanel()
  check("раздел скрытых на месте после reload", (await cell.locator(".lint-problems__hidden").count()) === 1)
  await cell.locator(".lint-problems__hidden .q-item").first().click()
  await page.waitForTimeout(400)
  await cell.locator('.lint-problems__hidden button:has-text("Вернуть")').first().click()
  await page.waitForTimeout(800)
  check("«Вернуть» подняло строку обратно", (await badgeCount()) === "25", await badgeCount())

  // Скрываем всё подряд: бейдж — единственная дорога к панели, он обязан остаться.
  for (let guard = 0; guard < 40; guard += 1) {
    if ((await rows.count()) === 0) break
    await rows.nth(0).locator("button").click()
    await page.waitForTimeout(250)
    const opts = await dialogOptions.count()
    await dialogOptions.nth(opts - 1).click() // «Скрыть» всегда последний вариант
    await page.waitForTimeout(300)
  }
  check("видимых строк не осталось", (await rows.count()) === 0, `${await rows.count()}`)
  check("бейдж НЕ исчез при нуле видимых", (await badge.count()) === 1)
  const badgeClass = (await badge.locator(".q-badge").getAttribute("class")) ?? ""
  check("бейдж серый", badgeClass.includes("bg-grey"), badgeClass.includes("bg-grey") ? "" : badgeClass)
  check("на бейдже число скрытых", (await badgeCount()) === "25", await badgeCount())
} finally {
  await browser.close()
  await sandbox.stop()
}

const failed = checks.filter((c) => !c.ok)
console.log(`\nИТОГ: ${checks.length - failed.length}/${checks.length} прошло`)
process.exit(failed.length === 0 ? 0 : 1)
