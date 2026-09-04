// SI2.1/SI3.1/SI4.1 (lane-side-icons, SI-D3/SI-D5) — приёмочная проба переезда иконок дорожки из
// левой колонки графика в ТРЕКБАР. Владелец 2026-09-04:
//   «Иконка "отображать в общем спектре/волне" должна переехать в трекбар и располагаться левее
//    шестерёнки настроек трека; Mute переезжает в трекбар левее от тоггл кнопки трека.
//    Таким образом, весь левый бар трека становится чистым от иконок».
//
// Проверяет живой DOM и живые КЛИКИ в собранном приложении:
//   1. mute стоит в баре между полоской и шевроном сворачивания (SI2.1);
//   2. клик по нему реально переключает состояние дорожки — и туда, и обратно;
//   3. в левой колонке графика иконки звука больше нет;
//   4. (SI3.1) иконка общего микса стоит в баре левее шестерёнки настроек и работает кликом;
//   5. (SI4.1) левой колонки графика нет вовсе.
// Пункты 4–5 включаются автоматически, когда соответствующий шаг сделан: до него проба сообщает
// «шаг не сделан» и не считает это провалом.
//
// Запуск: node src/probe-si-trackbar-icons.ts   (нужен свежий `bun run build` в MindWaveCore/ui)
import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"

const checks: Array<{ name: string; ok: boolean; detail: string }> = []
function check(name: string, ok: boolean, detail = ""): void {
  checks.push({ name, ok, detail })
  console.log(`${ok ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${name}${detail ? `  — ${detail}` : ""}`)
}
function skip(name: string, why: string): void {
  console.log(`ПРОПУСК  ${name}  — ${why}`)
}

const LANE_BAR = ".tracks-panel__gtrack-header:not(.tracks-panel__overall-header)"

/** Глиф иконки внутри кнопки бара (q-btn рисует <i class="q-icon">имя</i>). */
const GLYPH = (el: Element): string => (el.querySelector(".q-icon")?.textContent ?? "").trim()

/** Ждём, пока глиф кнопки в первом баре станет ожидаемым (состояние летает на сервер и обратно). */
async function waitGlyph(page: Page, selector: string, want: string, ms = 25_000): Promise<string> {
  const deadline = Date.now() + ms
  let seen = ""
  for (;;) {
    seen = await page.evaluate(
      ([barSel, btnSel]) => {
        const bar = document.querySelector<HTMLElement>(barSel!)
        const btn = bar?.querySelector<HTMLElement>(btnSel!) ?? null
        return btn === null ? "НЕТ КНОПКИ" : (btn.querySelector(".q-icon")?.textContent ?? "").trim()
      },
      [LANE_BAR, selector],
    )
    if (seen === want || Date.now() > deadline) return seen
    await page.waitForTimeout(400)
  }
}

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const fixture = await corpusGnauralPath()

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 880 } })
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.locator(LANE_BAR).first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)

  // --- 1. Порядок в баре: полоска → mute → шеврон … → микс → шестерёнка.
  const bar = await page.evaluate((barSel) => {
    const el = document.querySelector<HTMLElement>(barSel)
    if (el === null) return null
    const glyph = (n: Element): string => (n.querySelector(".q-icon")?.textContent ?? "").trim()
    const btns = [...el.querySelectorAll<HTMLElement>(".q-btn")]
    const find = (names: string[]): HTMLElement | null => btns.find((b) => names.includes(glyph(b))) ?? null
    const stripe = el.querySelector<HTMLElement>(".tracks-panel__gtrack-header-stripe")
    const mute = find(["volume_up", "volume_off"])
    const fold = find(["expand_more", "chevron_right"])
    const mix = find(["graphic_eq"])
    const gear = find(["settings"])
    const x = (n: HTMLElement | null): number | null => (n === null ? null : Math.round(n.getBoundingClientRect().left))
    return {
      glyphs: btns.map(glyph),
      stripeRight: stripe === null ? null : Math.round(stripe.getBoundingClientRect().right),
      muteLeft: x(mute),
      foldLeft: x(fold),
      mixLeft: x(mix),
      gearLeft: x(gear),
      muteChip: mute?.className.includes("tracks-panel__gtrack-header-act") ?? false,
    }
  }, LANE_BAR)
  check("бар дорожки прочитан", bar !== null, JSON.stringify(bar))
  if (bar !== null) {
    check(
      "mute стоит в трекбаре",
      bar.muteLeft !== null,
      `кнопки бара: ${bar.glyphs.join(" | ")}`,
    )
    check(
      "mute левее тогл-кнопки трека (шеврона) и правее полоски",
      bar.muteLeft !== null && bar.foldLeft !== null && bar.stripeRight !== null &&
        bar.muteLeft < bar.foldLeft && bar.muteLeft >= bar.stripeRight,
      `полоска.право=${bar.stripeRight} mute.лево=${bar.muteLeft} шеврон.лево=${bar.foldLeft}`,
    )
    check("mute оформлен как остальные действия бара (чип LS4.3)", bar.muteChip)

    // --- 4. SI3.1: иконка общего микса левее шестерёнки.
    if (bar.mixLeft === null) {
      skip("иконка общего микса в трекбаре левее шестерёнки", "шаг SI3.1 ещё не сделан")
    } else {
      check(
        "иконка общего микса в трекбаре левее шестерёнки настроек",
        bar.gearLeft !== null && bar.mixLeft < bar.gearLeft,
        `микс.лево=${bar.mixLeft} шестерёнка.лево=${bar.gearLeft}`,
      )
    }
  }

  // --- 3. Левая колонка графика: звука там больше нет.
  const column = await page.evaluate(() => {
    const cols = [...document.querySelectorAll<HTMLElement>(".gtrack-view__side-actions")]
    const glyphs = cols.flatMap((c) => [...c.querySelectorAll(".q-icon")].map((i) => (i.textContent ?? "").trim()))
    return { columns: cols.length, glyphs }
  })
  check(
    "иконки звука в левой колонке графика нет",
    !column.glyphs.includes("volume_up") && !column.glyphs.includes("volume_off"),
    `иконок в колонке: ${column.glyphs.length === 0 ? "нет" : column.glyphs.join(", ")}`,
  )
  // --- 5. SI4.1: колонки нет вовсе.
  if (column.columns > 0) {
    skip("левая колонка графика убрана целиком", `шаг SI4.1 ещё не сделан (колонок: ${column.columns}, в них: ${column.glyphs.join(", ") || "пусто"})`)
  } else {
    check("левая колонка графика убрана целиком — бар чист от иконок", true)
  }

  // --- 2. Живой клик: mute переключается туда и обратно. Исходное состояние ЧИТАЕМ, а не
  //        предполагаем (корпус переживает прогоны), и обязательно возвращаем в конце.
  const muteBtn = page.locator(`${LANE_BAR} .q-btn`).filter({ has: page.locator('i.q-icon:text-is("volume_up")') }).first()
  const muteBtnAny = page
    .locator(`${LANE_BAR} .q-btn`)
    .filter({ has: page.locator('i.q-icon:text-is("volume_up"), i.q-icon:text-is("volume_off")') })
    .first()
  const startGlyph = await page.evaluate(
    (barSel) => {
      const el = document.querySelector<HTMLElement>(barSel)
      const btns = el === null ? [] : [...el.querySelectorAll<HTMLElement>(".q-btn")]
      const g = (n: Element): string => (n.querySelector(".q-icon")?.textContent ?? "").trim()
      return btns.map(g).find((s) => s === "volume_up" || s === "volume_off") ?? "?"
    },
    LANE_BAR,
  )
  check("исходное состояние mute прочитано", startGlyph === "volume_up" || startGlyph === "volume_off", startGlyph)
  const wanted = startGlyph === "volume_up" ? "volume_off" : "volume_up"
  await muteBtnAny.scrollIntoViewIfNeeded()
  await muteBtnAny.click()
  const flipped = await waitGlyph(page, ".q-btn", wanted)
  check(
    "клик по mute в баре переключил состояние дорожки",
    flipped === wanted,
    `было ${startGlyph} → ожидали ${wanted}, стало ${flipped}`,
  )
  await muteBtnAny.click()
  const restored = await waitGlyph(page, ".q-btn", startGlyph)
  check(
    "повторный клик вернул состояние (корпус не испорчен)",
    restored === startGlyph,
    `вернулось ${restored}, было ${startGlyph}`,
  )
  void muteBtn

  // --- SI3.1: живой клик по иконке микса, если она уже в баре.
  const mixInBar = await page.locator(`${LANE_BAR} .q-btn`).filter({ has: page.locator('i.q-icon:text-is("graphic_eq")') }).count()
  if (mixInBar === 0) {
    skip("клик по иконке микса в баре", "шаг SI3.1 ещё не сделан")
  } else {
    const mixBtn = page.locator(`${LANE_BAR} .q-btn`).filter({ has: page.locator('i.q-icon:text-is("graphic_eq")') }).first()
    const mixColor = (): Promise<string> =>
      page.evaluate((barSel) => {
        const el = document.querySelector<HTMLElement>(barSel)
        const btns = el === null ? [] : [...el.querySelectorAll<HTMLElement>(".q-btn")]
        const g = (n: Element): string => (n.querySelector(".q-icon")?.textContent ?? "").trim()
        const btn = btns.find((b) => g(b) === "graphic_eq")
        return btn === undefined ? "?" : getComputedStyle(btn).color
      }, LANE_BAR)
    const colorBefore = await mixColor()
    await mixBtn.scrollIntoViewIfNeeded()
    await mixBtn.click()
    await page.waitForTimeout(900)
    const colorAfter = await mixColor()
    check(
      "клик по иконке микса меняет её состояние",
      colorBefore !== colorAfter && colorBefore !== "?" && colorAfter !== "?",
      `цвет ${colorBefore} → ${colorAfter}`,
    )
    await mixBtn.click()
    await page.waitForTimeout(900)
    check("повторный клик вернул состояние микса", (await mixColor()) === colorBefore, `вернулось ${await mixColor()}`)
  }

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const failed = checks.filter((c) => !c.ok)
console.log(`\nИтог: ${checks.length - failed.length}/${checks.length} проверок пройдено`)
if (failed.length > 0) process.exitCode = 1
