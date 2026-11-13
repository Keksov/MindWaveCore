// lane-panel LNP3.3 (LNP-D14, LNP-D15, LNP-D16) — замечания владельца на PAUSE LNP3.2 (план, п. 9).
//
// Владелец: «1. Две панели имеют одинаковое название 2. Блок управления параметрами дорожки сейчас отображается в самом
// низу списка. При большом числе дорожек его не видно 3. Список голосов … может быть очень большим, его нужно убрать в
// listbox со скролом 4. … кнопка вылезает за рамку диалога, блок редактор нужно оформить красиво, добавить подсказки к
// кнопкам». Проверки (своё расписание на 30 тональных голосов — по дорожке на голос):
//   [1] у открытых панелей нет одинаковых заголовков: область редактора — «Дорожки», новая панель — «Параметры дорожек»;
//   [2] УЗКАЯ панель (420px): список сверху, не выше 40% тела, прокручивается сам; форма выбранной дорожки под ним — на
//       экране без прокрутки чего-либо; тело панели целиком не прокручивается;
//   [3] блок «Голоса» формы — список ограниченной высоты (≤ 220px) со своей прокруткой; «Удалить дорожку» — в форме;
//   [4] ШИРОКАЯ панель (900px): список и форма рядом, у каждой колонки своя прокрутка, форма начинается вверху;
//   [5] «Свойства проекта» узкие и низкие (280×420): колесо над формой докручивает до раздела «Редактор», все варианты
//       «Перенос точек» и «Шкала базовой частоты» внутри рамки со всех сторон, заголовок окна на месте; у каждого
//       варианта подсказка; строка под переключателем называет, что делает выбранный вариант.
//   [6] (LNP3.4, LNP-D17, п. 10: «по умолчанию вообще не отображать эту область. Показывать только тогда, когда выбрана
//       реальная дорожка») — пока дорожка не выбрана (и при выбранной строке общего графика без формы; у «Общей волны»
//       и «Общего спектра» форма есть с LNP4.2 — область есть) правой области нет,
//       заглушки «Выберите дорожку слева…» нет, список занимает всё тело — и в узкой, и в широкой панели; выбор дорожки
//       область показывает.
// До LNP3.3 падают [1] (обе «Дорожки» — старые локали), [2] (форма под списком за краем), [3] (голоса без своей
// прокрутки), [4] (прокручивалось всё тело), [5] (у панели не было прокрутки — нижняя рамка резала варианты; подсказок
// и строки не было). По ширине варианты помещались и раньше — «вылезает за рамку» на снимке владельца было про низ.
// До LNP3.4 падает [6] — область с заглушкой рисовалась всегда, список в узкой панели был сжат до 40% впустую.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-lnp-pause-remarks.ts [--headed]
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { check, finish, gnauralXml, info, waitUntil, type VoiceSpec } from "./et-scenario-kit.ts"
import { viewKeyPrefix } from "./hosts.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3460)
const VOICES = 30

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lnp-pause-remarks-${Date.now()}-${process.pid}`)
const filesDir = join(sandboxDir, "files", "LnpRemarks")
await mkdir(filesDir, { recursive: true })
const fixture = join(filesDir, "lnp-remarks.gnaural")
const voices: VoiceSpec[] = Array.from({ length: VOICES }, (_, aI) => ({
  name: `remark voice ${String(aI).padStart(2, "0")}`,
  entries: [[30, 100 + aI * 7, 4], [30, 140 + aI * 7, 6]],
}))
await writeFile(fixture, gnauralXml("lnp remarks", voices), "utf8")
const sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser: Browser = await chromium.launch({ headless: !headed })

const BARS = ".tracks-panel__gtrack-header[data-gtrack-lane-bar]"
const listButton = (aPage: Page) => aPage.locator('button[aria-label="Параметры полос"]').first()
const propsButton = (aPage: Page) => aPage.locator('button[aria-label="Свойства проекта"]').first()

interface Box { top: number; bottom: number; left: number; right: number; height: number; scrollH: number; clientH: number }

/** Раскладка панели «Параметры дорожек»: прямоугольники и прокрутки колонок, тела и голосов формы. */
const lanePanelLayout = async (aPage: Page) => await aPage.evaluate(() => {
  const box = (aSel: string): Box | null => {
    const el = document.querySelector<HTMLElement>(aSel)
    if (el === null) return null
    const r = el.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, scrollH: el.scrollHeight, clientH: el.clientHeight }
  }
  return {
    body: box(".lane-panel__body"),
    list: box(".lane-panel__list"),
    detail: box(".lane-panel__detail"),
    voicesHead: box("[data-lane-form-voices] .lane-view__block-head"),
    voiceList: box("[data-lane-form-voice-list]"),
    removeLane: box(".lane-form__remove-lane"),
    detailScrollTop: document.querySelector<HTMLElement>(".lane-panel__detail")?.scrollTop ?? -1,
    listScrollTop: document.querySelector<HTMLElement>(".lane-panel__list")?.scrollTop ?? -1,
  }
})

/** Страница с плавающей панелью заданной ширины (localStorage до загрузки) и загруженным расписанием. */
async function openWith(aFloat: { x: number; y: number; w: number; h: number }, aPanelId: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(([aPrefix, aId, aBox]: [string, string, string]) => {
    localStorage.setItem(`${aPrefix}panel-${aId}-mode`, "floating")
    localStorage.setItem(`${aPrefix}panel-${aId}-float`, aBox)
  }, [viewKeyPrefix(), aPanelId, JSON.stringify(aFloat)] as [string, string, string])
  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await waitUntil(async () => await page.locator(BARS).count(), (aN) => aN >= VOICES, 30_000)
  return page
}

async function openLanePanel(aPage: Page): Promise<void> {
  if ((await listButton(aPage).getAttribute("aria-expanded")) !== "true") await listButton(aPage).click()
  await aPage.locator("[data-lane-panel]").first().waitFor({ timeout: 5_000 })
  await aPage.waitForTimeout(300)
}

/** [6] Без выбранной дорожки правой области нет и список занимает всё тело. */
async function checkListOnly(aPage: Page, aWhere: string): Promise<void> {
  const l = await lanePanelLayout(aPage)
  const pick = await aPage.locator("[data-lane-panel]").first().textContent() ?? ""
  info(`${aWhere}, без выбора: ${JSON.stringify({ body: l.body, list: l.list, detail: l.detail })}`)
  const b = l.body, li = l.list
  check(`[6] ${aWhere}: без выбранной дорожки правой области нет, заглушки нет`,
    l.detail === null && !pick.includes("Выберите дорожку"), JSON.stringify({ detail: l.detail, hasPick: pick.includes("Выберите дорожку") }))
  check(`[6] ${aWhere}: список занимает всё тело панели`,
    b !== null && li !== null && li.height >= b.height - 2 && li.left <= b.left + 1 && li.right >= b.right - 1,
    JSON.stringify({ body: b, list: li }))
}

async function openLanePanelOnFirstLane(aPage: Page): Promise<void> {
  await openLanePanel(aPage)
  await aPage.locator("[data-lane-panel-row^='lane:']").first().click()
  await aPage.locator("[data-lane-form-voices]").first().waitFor({ timeout: 5_000 })
  await aPage.waitForTimeout(300)
}

const errors: string[] = []
try {
  // ── узкая панель ─────────────────────────────────────────────────────────────────────────────
  const narrow = await openWith({ x: 1240, y: 60, w: 420, h: 760 }, "track-list")
  info(`баров дорожек: ${await narrow.locator(BARS).count()}`)
  await openLanePanel(narrow)
  await checkListOnly(narrow, "узкая")
  const overallRow = narrow.locator("[data-lane-panel-row]:not([data-lane-panel-row^='lane:'])").first()
  if (await overallRow.count() > 0) {
    const overallId = (await overallRow.getAttribute("data-lane-panel-row")) ?? ""
    await overallRow.click()
    await narrow.waitForTimeout(300)
    // LNP4.2 (LNP-D9, LNP-D17): у «Общей волны» и «Общего спектра» форма есть — область появляется; у прочих общих
    // графиков формы нет — области нет.
    const hasForm = overallId === "overall-wave" || overallId === "overall-spectrum"
    check(`[6] узкая: выбрана строка общего графика — ${hasForm ? "область с его формой (LNP4.2)" : "правой области нет"}`,
      ((await lanePanelLayout(narrow)).detail !== null) === hasForm, overallId)
  } else info("строк общих графиков нет — шаг [6] про общий график пропущен")
  await openLanePanelOnFirstLane(narrow)
  check("[6] узкая: выбор дорожки показывает область формы", (await lanePanelLayout(narrow)).detail !== null)

  // [1] Заголовки открытых панелей.
  const titles = await narrow.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".panel-window__title")].map((aEl) => (aEl.textContent ?? "").trim()))
  const duplicates = titles.filter((aT, aI) => titles.indexOf(aT) !== aI)
  check("[1] у открытых панелей нет одинаковых заголовков; есть «Дорожки» и «Параметры дорожек»",
    duplicates.length === 0 && titles.includes("Трекбар") && titles.includes("Параметры полос"), JSON.stringify(titles))

  // [2] Узкая панель: список сверху со своей прокруткой, форма на экране.
  const n = await lanePanelLayout(narrow)
  info(`узкая: ${JSON.stringify(n)}`)
  const nb = n.body!, nl = n.list!, nd = n.detail!, nh = n.voicesHead
  check("[2] узкая: список над формой (столбик)", nl.bottom <= nd.top + 1 && Math.abs(nl.left - nd.left) < 2, `список ${nl.top}–${nl.bottom}, форма с ${nd.top}`)
  check("[2] узкая: список не выше 40% тела и прокручивается сам",
    nl.height <= nb.height * 0.4 + 2 && nl.scrollH > nl.clientH + 50, `тело ${nb.height}, список ${nl.height}, прокрутка ${nl.scrollH}/${nl.clientH}`)
  check("[2] узкая: тело панели целиком не прокручивается", nb.scrollH <= nb.clientH + 1, `${nb.scrollH}/${nb.clientH}`)
  check("[2] узкая: блок «Голоса» формы на экране без прокрутки",
    nh !== null && nh.top >= nd.top - 1 && nh.bottom <= nb.bottom && n.detailScrollTop === 0 && n.listScrollTop === 0,
    JSON.stringify({ head: nh, body: nb.bottom }))

  // [3] Голоса — своя прокрутка.
  const vl = n.voiceList
  check("[3] «Голоса» — список ≤ 220px со своей прокруткой (30 голосов)",
    vl !== null && vl.height <= 222 && vl.scrollH > vl.clientH + 100, JSON.stringify(vl))
  if (vl !== null) {
    await narrow.locator("[data-lane-form-voice-list] [data-lane-form-voice]").last().scrollIntoViewIfNeeded()
    const afterScroll = await lanePanelLayout(narrow)
    check("[3] прокрутка голосов не двигает список дорожек", afterScroll.listScrollTop === 0, `listScrollTop ${afterScroll.listScrollTop}`)
  }
  check("[3] «Удалить дорожку» — в форме", n.removeLane !== null)
  await narrow.context().close()

  // ── широкая панель ───────────────────────────────────────────────────────────────────────────
  const wide = await openWith({ x: 760, y: 60, w: 900, h: 760 }, "track-list")
  await openLanePanel(wide)
  await checkListOnly(wide, "широкая")
  await openLanePanelOnFirstLane(wide)
  const w = await lanePanelLayout(wide)
  info(`широкая: ${JSON.stringify(w)}`)
  const wb = w.body!, wl = w.list!, wd = w.detail!
  check("[4] широкая: список и форма рядом, форма начинается вверху", wd.left >= wl.right - 1 && Math.abs(wd.top - wb.top) < 2,
    `список ${wl.left}–${wl.right}, форма с ${wd.left}, верх ${wd.top}/${wb.top}`)
  check("[4] широкая: список прокручивается сам, тело — нет", wl.scrollH > wl.clientH + 50 && wb.scrollH <= wb.clientH + 1,
    `список ${wl.scrollH}/${wl.clientH}, тело ${wb.scrollH}/${wb.clientH}`)
  await wide.context().close()

  // ── «Свойства проекта»: узкая и НИЗКАЯ панель ───────────────────────────────────────────────
  // На снимке владельца вариант «Логарифмическая» резала НИЖНЯЯ рамка: форма выше панели, а прокрутки у панели не было.
  // Жест человека — колесо над формой; scrollIntoView не годится (он прокрутил бы и overflow:hidden-окно панели).
  const props = await openWith({ x: 1300, y: 60, w: 280, h: 420 }, "schedule-props")
  if ((await propsButton(props).getAttribute("aria-expanded")) !== "true") await propsButton(props).click()
  const section = props.locator("[data-schedule-props-editor]").first()
  await section.waitFor({ state: "attached", timeout: 5_000 })
  const winBox = await props.locator(".panel-window", { has: section }).first().boundingBox()
  if (winBox === null) throw new Error("окна «Свойств проекта» нет")
  await props.mouse.move(winBox.x + winBox.width / 2, winBox.y + winBox.height / 2)
  for (let i = 0; i < 6; i += 1) {
    await props.mouse.wheel(0, 400)
    await props.waitForTimeout(80)
  }
  await props.waitForTimeout(300)
  const fit = await props.evaluate(() => {
    const win = document.querySelector<HTMLElement>("[data-schedule-props-editor]")?.closest<HTMLElement>(".panel-window")
    const w = win?.getBoundingClientRect()
    const title = win?.querySelector<HTMLElement>(".panel-window__titlebar")?.getBoundingClientRect()
    const buttons = [...document.querySelectorAll<HTMLElement>("[data-editor-setting] .q-btn")].map((aB) => {
      const r = aB.getBoundingClientRect()
      return { text: (aB.textContent ?? "").trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom }
    })
    return { win: { left: w?.left ?? 0, right: w?.right ?? 0, top: w?.top ?? 0, bottom: w?.bottom ?? 0 }, titleTop: title?.top ?? -1, buttons }
  })
  info(`свойства: ${JSON.stringify(fit)}`)
  check("[5] колесо докрутило форму до «Редактора»: все варианты внутри рамки панели 280×420 со всех сторон",
    fit.buttons.length === 4 && fit.buttons.every((aB) => aB.left >= fit.win.left - 0.5 && aB.right <= fit.win.right + 0.5
      && aB.top >= fit.win.top - 0.5 && aB.bottom <= fit.win.bottom + 0.5), JSON.stringify(fit))
  check("[5] заголовок панели остался на месте (прокручивается форма, а не окно)", Math.abs(fit.titleTop - fit.win.top) < 2,
    `${fit.titleTop} / ${fit.win.top}`)
  const tooltips: string[] = []
  for (const label of ["Через соседа", "В пределах соседей", "Логарифмическая", "Линейная"]) {
    await props.mouse.move(1, 1)
    await props.waitForTimeout(250)
    await props.locator(`[data-editor-setting] .q-btn:has-text("${label}")`).first().hover()
    const tip = await waitUntil(async () => (await props.locator(".q-tooltip").last().textContent().catch(() => null))?.trim() ?? "",
      (aT) => aT.length > 10, 3_000)
    tooltips.push(`${label}: ${tip.value}`)
  }
  check("[5] у каждого варианта есть подсказка", tooltips.every((aT) => aT.split(": ")[1]!.length > 10), JSON.stringify(tooltips))
  const hint = props.locator('[data-editor-setting-hint="point-drag-mode"]').first()
  const hintBefore = (await hint.textContent())?.trim() ?? ""
  await props.locator('[data-editor-setting="point-drag-mode"] .q-btn:has-text("В пределах соседей")').first().click()
  const hintAfter = await waitUntil(async () => (await hint.textContent())?.trim() ?? "", (aT) => aT !== hintBefore, 3_000)
  check("[5] строка под переключателем называет выбранный вариант",
    hintBefore.includes("мимо соседней") && hintAfter.value.includes("между соседними"), `${hintBefore} → ${hintAfter.value}`)
  await props.locator('[data-editor-setting="point-drag-mode"] .q-btn:has-text("Через соседа")').first().click()
  await props.context().close()

  check("ошибок страницы нет", errors.length === 0, errors.join(" | "))
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-lnp-pause-remarks", "замечания PAUSE LNP3.2: имена панелей, раскладка, голоса, раздел «Редактор»")
