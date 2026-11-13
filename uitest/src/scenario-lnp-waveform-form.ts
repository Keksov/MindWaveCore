// lane-panel LNP4.1/LNP4.2 (LNP-D8, LNP-D9, LNP-D23) — формы общей волны и общего спектра.
//
// LNP4.1 выделил форму «Параметры волны» в чистый вид без изменения поведения: замок снят на сборке ДО выделения и
// остался зелёным после (проверки [1]–[3], [5] — то же поведение формы). LNP4.2 перенёс вход: шестерёнка заголовка
// общей волны / общего спектра открывает панель «Параметры полос» на своей строке, справа — та же форма; повторное
// нажатие панель закрывает. Свидетели — то, что видит человек (выбранная строка, пункты, доступность, нажатая кнопка
// шкалы), и сохранённые настройки (localStorage `<префикс>tracks-waveform` — умолчание редактора, PR-D13).
// Проверки (своё расписание на два тональных голоса — стерео):
//   [0] шестерёнка общей волны: панель открыта, выбрана строка «Общая волна», справа форма волны: «Оба канала | Левый |
//       Правый», «Применить к обоим каналам» включено, «Левый»/«Правый» недоступны;
//   [1] dB на «Оба канала» пишет группу «Оба» (both.scale), каналы не трогает;
//   [2] связь выключена — «Левый»/«Правый» доступны, контролы «Оба канала» инертны; на «Левом» шкала своя (lin), dB
//       пишет только канал 0;
//   [3] связь снова включена — «Левый»/«Правый» недоступны, link сохранён;
//   [4] повторное нажатие шестерёнки закрывает панель; ещё раз — открывает, на «Оба канала» нажата dB;
//   [5] шестерёнка соло-волны полосы — по-прежнему диалог: «Параметры: <голос>: Волна», один «Моно», без связи; шкала
//       пишет стиль полосы, общие группы не меняются; после переоткрытия значение то же (LNP-D11);
//   [6] шестерёнка общего спектра: панель на строке «Общий спектр», справа форма спектра;
//   [7] отсоединённое окно: строка «Общая волна» показывает форму; lin на «Оба канала» в РЕБЁНКЕ пишет настройки
//       ГЛАВНОГО окна.
// До LNP4.2 падает [0]: шестерёнка общей волны открывала отдельный диалог, панель не открывалась.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-lnp-waveform-form.ts [--headed]
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { ACTIVE_PANEL_SELECTOR, check, finish, gnauralXml, info, waitUntil } from "./et-scenario-kit.ts"
import { viewKeyPrefix } from "./hosts.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3463)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lnp-waveform-form-${Date.now()}-${process.pid}`)
const filesDir = join(sandboxDir, "files", "LnpWave")
await mkdir(filesDir, { recursive: true })
const fixture = join(filesDir, "lnp-wave.gnaural")
await writeFile(fixture, gnauralXml("lnp wave", [
  { name: "WaveVoiceA", entries: [[20, 150, 4], [20, 170, 6]] },
  { name: "WaveVoiceB", entries: [[20, 90, 3], [20, 110, 5]] },
]), "utf8")
const sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser: Browser = await chromium.launch({ headless: !headed })

const BARS = ".tracks-panel__gtrack-header[data-gtrack-lane-bar]"
const WAVE_FORM = '[data-lane-panel-overall-form="wave"]'
const SPECTRUM_FORM = '[data-lane-panel-overall-form="spectrum"]'
const DIALOG = ".tracks-panel__wf-settings"
const WAVE_GEAR = `${ACTIVE_PANEL_SELECTOR} button[aria-label="Настройки отображения волны"]`
const SPECTRUM_GEAR = `${ACTIVE_PANEL_SELECTOR} [data-focus-stop="overall:spectrum"] button.tracks-panel__gtrack-header-gear`
const PREFS_KEY = `${viewKeyPrefix()}tracks-waveform`

interface FormView {
  readonly title: string
  readonly nav: { readonly label: string; readonly disabled: boolean; readonly active: boolean }[]
  readonly link: boolean | null
  readonly pressed: string
  readonly scaleDisabled: boolean
}
interface Prefs { readonly scales?: string[]; readonly link?: boolean; readonly both?: { readonly scale?: string } }

/** Форма волны внутри `aRoot` (панель — её обёртка, диалог соло-волны — его карточка). */
const formView = async (aPage: Page, aRoot: string): Promise<FormView | null> => await aPage.evaluate((aSel) => {
  const root = document.querySelector<HTMLElement>(aSel)
  if (root === null) return null
  const linkEl = [...root.querySelectorAll<HTMLElement>(".q-toggle")].find((aEl) => (aEl.textContent ?? "").includes("Применить к обоим каналам"))
  const toggleButtons = [...root.querySelectorAll<HTMLElement>(".q-btn-toggle .q-btn")]
  return {
    title: (root.querySelector(".text-subtitle1")?.textContent ?? "").trim(),
    nav: [...root.querySelectorAll<HTMLElement>(".tracks-panel__wf-settings-nav .q-item")].map((aEl) => ({
      label: (aEl.textContent ?? "").trim(),
      disabled: aEl.classList.contains("disabled") || aEl.getAttribute("aria-disabled") === "true",
      active: aEl.classList.contains("tracks-panel__wf-settings-nav--active"),
    })),
    link: linkEl === undefined ? null : linkEl.getAttribute("aria-checked") === "true",
    pressed: toggleButtons.filter((aEl) => aEl.getAttribute("aria-pressed") === "true").map((aEl) => (aEl.textContent ?? "").trim()).join("|"),
    scaleDisabled: toggleButtons.length > 0 && toggleButtons.every((aEl) => aEl.hasAttribute("disabled") || aEl.classList.contains("disabled")),
  }
}, aRoot)
const waitForm = async (aPage: Page, aRoot: string, aPred: (aV: FormView) => boolean = (aV) => aV.nav.length > 0): Promise<FormView> =>
  (await waitUntil(async () => await formView(aPage, aRoot), (aV) => aV !== null && aPred(aV), 10_000)).value ?? { title: "", nav: [], link: null, pressed: "", scaleDisabled: false }
const prefs = async (aPage: Page): Promise<Prefs> => await aPage.evaluate((aKey) => {
  try { return JSON.parse(localStorage.getItem(aKey) ?? "{}") as Prefs } catch { return {} }
}, PREFS_KEY)
const selectedRow = async (aPage: Page): Promise<string> =>
  (await aPage.locator(".lane-panel__row--selected").first().getAttribute("data-lane-panel-row").catch(() => null)) ?? ""
const navItem = (aPage: Page, aRoot: string, aLabel: string): Locator => aPage.locator(`${aRoot} .tracks-panel__wf-settings-nav .q-item`, { hasText: aLabel }).first()
const scaleButton = (aPage: Page, aRoot: string, aLabel: string): Locator => aPage.locator(`${aRoot} .q-btn-toggle .q-btn`, { hasText: aLabel }).first()
const linkToggle = (aPage: Page, aRoot: string): Locator => aPage.locator(`${aRoot} .q-toggle`, { hasText: "Применить к обоим каналам" }).first()
const closeDialog = async (aPage: Page): Promise<void> => {
  await aPage.locator(`${DIALOG} button[aria-label="Закрыть"]`).first().click()
  await aPage.locator(DIALOG).first().waitFor({ state: "detached", timeout: 5_000 })
}

const errors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(([aPrefix]: [string]) => {
    localStorage.setItem(`${aPrefix}panel-track-list-mode`, "floating")
    localStorage.setItem(`${aPrefix}panel-track-list-float`, JSON.stringify({ x: 1060, y: 60, w: 600, h: 820 }))
  }, [viewKeyPrefix()] as [string])
  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await waitUntil(async () => await page.locator(BARS).count(), (aN) => aN >= 2, 30_000)
  await page.locator(WAVE_GEAR).first().waitFor({ timeout: 30_000 })

  // [0] Шестерёнка общей волны → панель на строке «Общая волна».
  await page.locator(WAVE_GEAR).first().click()
  const v0 = await waitForm(page, WAVE_FORM)
  info(`открыто: ${JSON.stringify(v0)}`)
  check("[0] панель открыта на строке «Общая волна», справа форма волны", (await selectedRow(page)) === "overall-wave" && v0.nav.length > 0,
    `${await selectedRow(page)}; ${JSON.stringify(v0.nav)}`)
  check("[0] отдельного диалога волны нет", (await page.locator(DIALOG).count()) === 0)
  check("[0] пункты «Оба канала | Левый | Правый», активен «Оба канала»",
    v0.nav.map((aN) => aN.label).join("|") === "Оба канала|Левый|Правый" && v0.nav[0]?.active === true, JSON.stringify(v0.nav))
  check("[0] «Применить к обоим каналам» включено, «Левый»/«Правый» недоступны",
    v0.link === true && v0.nav[1]?.disabled === true && v0.nav[2]?.disabled === true && v0.nav[0]?.disabled === false, JSON.stringify(v0))
  check("[0] шкала — lin", v0.pressed === "lin", v0.pressed)

  // [1] dB на «Оба канала».
  await scaleButton(page, WAVE_FORM, "dB").click()
  const p1 = await waitUntil(async () => await prefs(page), (aP) => aP.both?.scale === "db", 5_000)
  check("[1] dB на «Оба канала» — группа «Оба» (both.scale = db)", p1.ok, JSON.stringify(p1.value))
  check("[1] каналы не тронуты", (p1.value.scales ?? []).every((aS) => aS === "linear"), JSON.stringify(p1.value.scales))

  // [2] Связь выключена.
  await linkToggle(page, WAVE_FORM).click()
  const v2 = await waitForm(page, WAVE_FORM, (aV) => aV.link === false)
  check("[2] «Левый»/«Правый» доступны", v2.nav[1]?.disabled === false && v2.nav[2]?.disabled === false, JSON.stringify(v2.nav))
  check("[2] контролы «Оба канала» инертны", v2.scaleDisabled, JSON.stringify(v2))
  await navItem(page, WAVE_FORM, "Левый").click()
  const v2l = await waitForm(page, WAVE_FORM, (aV) => aV.nav[1]?.active === true)
  check("[2] на «Левом» шкала своя — lin, контролы живы", v2l.pressed === "lin" && !v2l.scaleDisabled && v2l.link === null, JSON.stringify(v2l))
  await scaleButton(page, WAVE_FORM, "dB").click()
  const p2 = await waitUntil(async () => await prefs(page), (aP) => aP.scales?.[0] === "db", 5_000)
  check("[2] dB на «Левом» — только канал 0", p2.ok && p2.value.scales?.[1] === "linear" && p2.value.both?.scale === "db" && p2.value.link === false,
    JSON.stringify(p2.value))

  // [3] Связь снова включена.
  await navItem(page, WAVE_FORM, "Оба канала").click()
  await linkToggle(page, WAVE_FORM).click()
  const v3 = await waitForm(page, WAVE_FORM, (aV) => aV.link === true)
  check("[3] связь включена — «Левый»/«Правый» недоступны", v3.nav[1]?.disabled === true && v3.nav[2]?.disabled === true, JSON.stringify(v3.nav))
  const p3 = await waitUntil(async () => await prefs(page), (aP) => aP.link === true, 5_000)
  check("[3] link сохранён", p3.ok, JSON.stringify(p3.value))

  // [4] Повторное нажатие закрывает, ещё одно — открывает.
  await page.locator(WAVE_GEAR).first().click()
  const closed = await waitUntil(async () => await page.locator("[data-lane-panel]").count(), (aN) => aN === 0, 5_000)
  check("[4] повторное нажатие шестерёнки закрыло панель", closed.ok, String(closed.value))
  await page.locator(WAVE_GEAR).first().click()
  const v4 = await waitForm(page, WAVE_FORM)
  check("[4] снова открыта — на «Оба канала» нажата dB", v4.pressed === "dB" && v4.nav[0]?.active === true, JSON.stringify(v4))

  // [5] Соло-волна полосы — диалог (LNP-D11).
  const before5 = await prefs(page)
  await page.locator("[data-lane-panel-row^='lane:'] .lane-panel__label").first().click()
  await page.locator("[data-lane-panel] .lane-view__chip").first().waitFor({ timeout: 10_000 })
  const waveChip = page.locator("[data-lane-panel] .lane-view__chip").filter({ hasText: /^Волна$/ }).first()
  if ((await waveChip.getAttribute("aria-pressed")) !== "true") await waveChip.click()
  const laneGear = page.locator(`${ACTIVE_PANEL_SELECTOR} button[aria-label="Цвет / прозрачность волны"]`).first()
  await laneGear.waitFor({ timeout: 15_000 })
  await laneGear.click()
  const v5 = await waitForm(page, DIALOG)
  info(`соло-волна: ${JSON.stringify(v5)}`)
  check("[5] диалог «Параметры: <голос>: Волна»", /^Параметры: WaveVoice[AB]: Волна$/.test(v5.title), v5.title)
  check("[5] один пункт «Моно», без «Применить к обоим»", v5.nav.map((aN) => aN.label).join("|") === "Моно" && v5.link === null, JSON.stringify(v5))
  const pressedBefore = v5.pressed
  await scaleButton(page, DIALOG, pressedBefore === "dB" ? "lin" : "dB").click()
  const v5b = await waitForm(page, DIALOG, (aV) => aV.pressed !== pressedBefore)
  check("[5] шкала соло-волны переключилась", v5b.pressed !== pressedBefore && v5b.pressed !== "", `${pressedBefore} → ${v5b.pressed}`)
  await page.waitForTimeout(500)
  const after5 = await prefs(page)
  check("[5] общие группы волны не изменились", JSON.stringify(after5.scales) === JSON.stringify(before5.scales) && after5.both?.scale === before5.both?.scale,
    JSON.stringify({ before5, after5 }))
  await closeDialog(page)
  await laneGear.click()
  const v5c = await waitForm(page, DIALOG)
  check("[5] после переоткрытия шкала соло-волны та же", v5c.pressed === v5b.pressed, `${v5b.pressed} / ${v5c.pressed}`)
  await closeDialog(page)

  // [6] Шестерёнка общего спектра.
  await page.locator(SPECTRUM_GEAR).first().click()
  const spectrum = await waitUntil(async () => await page.locator(`${SPECTRUM_FORM} .spectrum-overrides`).count(), (aN) => aN === 1, 15_000)
  check("[6] шестерёнка общего спектра — панель на строке «Общий спектр», справа форма спектра",
    spectrum.ok && (await selectedRow(page)) === "overall-spectrum", await selectedRow(page))

  // [7] Отсоединённое окно.
  await page.locator('[data-lane-panel-row="overall-wave"] .lane-panel__label').first().click()
  await waitForm(page, WAVE_FORM)
  const panelWindow = page.locator(".panel-window:has([data-lane-panel])")
  await panelWindow.locator(".panel-window__dock-menu-btn").click()
  await page.locator(".q-menu .panel-minimap").waitFor({ timeout: 5_000 })
  const [child] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('.q-menu .q-item:has-text("Отдельное окно")').click(),
  ])
  child.on("pageerror", (aError) => errors.push(`[ребёнок] pageerror: ${String(aError)}`))
  await child.waitForLoadState()
  await child.locator('[data-lane-panel-row="overall-wave"] .lane-panel__label').first().click({ timeout: 20_000 })
  const v7 = await waitForm(child, WAVE_FORM)
  check("[7] ребёнок: строка «Общая волна» показывает форму волны", v7.nav.length === 3 && v7.pressed === "dB", JSON.stringify(v7))
  await scaleButton(child, WAVE_FORM, "lin").click()
  const p7 = await waitUntil(async () => await prefs(page), (aP) => aP.both?.scale === "linear", 10_000)
  check("[7] lin в ребёнке записал настройки главного окна (both.scale = linear)", p7.ok, JSON.stringify(p7.value))

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-lnp-waveform-form", "формы общей волны и спектра в панели, соло-волна полосы — диалог, отсоединённое окно")
