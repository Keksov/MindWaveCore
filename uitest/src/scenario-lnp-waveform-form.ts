// lane-panel LNP4.1 (LNP-D8, LNP-D9) — характеристика формы «Параметры волны» ДО и ПОСЛЕ её выделения в чистый вид.
//
// LNP4.1 выносит форму волны из q-dialog TracksPanel в чистый вид «снимок → действие» с правилом поведения «не
// меняется». Своего сценария у диалога не было — этот замок снимает поведение, которое было: он обязан быть зелёным
// на сборке ДО выделения и остаться зелёным ПОСЛЕ. Свидетели — то, что видит человек (подписи, доступность пунктов,
// нажатая кнопка шкалы), и сохранённые настройки волны (localStorage `<префикс>tracks-waveform` — умолчание редактора,
// PR-D13). Проверки (своё расписание на два тональных голоса — стерео):
//   [0] шестерёнка общей волны: окно «Параметры: Общая волна», пункты «Оба канала | Левый | Правый», «Применить к
//       обоим каналам» включено, «Левый»/«Правый» недоступны;
//   [1] dB на «Оба канала» пишет группу «Оба» (both.scale), каналы не трогает;
//   [2] связь выключена — «Левый»/«Правый» доступны, контролы «Оба канала» инертны; на «Левом» шкала своя (lin), dB
//       пишет только канал 0;
//   [3] связь снова включена — «Левый»/«Правый» недоступны, link сохранён;
//   [4] закрыть и открыть заново — на «Оба канала» нажата dB (значение группы живо);
//   [5] шестерёнка соло-волны полосы: окно «Параметры: <голос>: Волна», один пункт «Моно», без «Применить к обоим»;
//       dB пишет стиль полосы, общие группы волны не меняются; после переоткрытия dB нажата.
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
const DIALOG = ".tracks-panel__wf-settings"
const PREFS_KEY = `${viewKeyPrefix()}tracks-waveform`

interface DialogView {
  readonly title: string
  readonly nav: { readonly label: string; readonly disabled: boolean; readonly active: boolean }[]
  readonly link: boolean | null
  readonly pressed: string
  readonly scaleDisabled: boolean
}
interface Prefs { readonly scales?: string[]; readonly link?: boolean; readonly both?: { readonly scale?: string } }

const dialogView = async (aPage: Page): Promise<DialogView | null> => await aPage.evaluate((aDialog) => {
  const root = document.querySelector<HTMLElement>(aDialog)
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
}, DIALOG)
const prefs = async (aPage: Page): Promise<Prefs> => await aPage.evaluate((aKey) => {
  try { return JSON.parse(localStorage.getItem(aKey) ?? "{}") as Prefs } catch { return {} }
}, PREFS_KEY)
const dialog = (aPage: Page): Locator => aPage.locator(DIALOG).first()
const navItem = (aPage: Page, aLabel: string): Locator => dialog(aPage).locator(".tracks-panel__wf-settings-nav .q-item", { hasText: aLabel }).first()
const scaleButton = (aPage: Page, aLabel: string): Locator => dialog(aPage).locator(".q-btn-toggle .q-btn", { hasText: aLabel }).first()
const linkToggle = (aPage: Page): Locator => dialog(aPage).locator(".q-toggle", { hasText: "Применить к обоим каналам" }).first()
const closeDialog = async (aPage: Page): Promise<void> => {
  await dialog(aPage).locator('button[aria-label="Закрыть"]').first().click()
  await aPage.locator(DIALOG).first().waitFor({ state: "detached", timeout: 5_000 })
}
const openOverall = async (aPage: Page): Promise<DialogView> => {
  await aPage.locator(`${ACTIVE_PANEL_SELECTOR} button[aria-label="Настройки отображения волны"]`).first().click()
  await dialog(aPage).waitFor({ timeout: 5_000 })
  return (await waitUntil(async () => await dialogView(aPage), (aV) => aV !== null && aV.nav.length > 0, 5_000)).value!
}

const errors: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await waitUntil(async () => await page.locator(BARS).count(), (aN) => aN >= 2, 30_000)
  await page.locator(`${ACTIVE_PANEL_SELECTOR} button[aria-label="Настройки отображения волны"]`).first().waitFor({ timeout: 30_000 })

  // [0] Шестерёнка общей волны.
  const v0 = await openOverall(page)
  info(`открыто: ${JSON.stringify(v0)}`)
  check("[0] окно «Параметры: Общая волна»", v0.title === "Параметры: Общая волна", v0.title)
  check("[0] пункты «Оба канала | Левый | Правый», активен «Оба канала»",
    v0.nav.map((aN) => aN.label).join("|") === "Оба канала|Левый|Правый" && v0.nav[0]!.active, JSON.stringify(v0.nav))
  check("[0] «Применить к обоим каналам» включено, «Левый»/«Правый» недоступны",
    v0.link === true && v0.nav[1]!.disabled && v0.nav[2]!.disabled && !v0.nav[0]!.disabled, JSON.stringify(v0))
  check("[0] шкала — lin", v0.pressed === "lin", v0.pressed)

  // [1] dB на «Оба канала».
  await scaleButton(page, "dB").click()
  const p1 = await waitUntil(async () => await prefs(page), (aP) => aP.both?.scale === "db", 5_000)
  check("[1] dB на «Оба канала» — группа «Оба» (both.scale = db)", p1.ok, JSON.stringify(p1.value))
  check("[1] каналы не тронуты", (p1.value.scales ?? []).every((aS) => aS === "linear"), JSON.stringify(p1.value.scales))

  // [2] Связь выключена.
  await linkToggle(page).click()
  const v2 = (await waitUntil(async () => await dialogView(page), (aV) => aV !== null && aV.link === false, 5_000)).value!
  check("[2] «Левый»/«Правый» доступны", !v2.nav[1]!.disabled && !v2.nav[2]!.disabled, JSON.stringify(v2.nav))
  check("[2] контролы «Оба канала» инертны", v2.scaleDisabled, JSON.stringify(v2))
  await navItem(page, "Левый").click()
  const v2l = (await waitUntil(async () => await dialogView(page), (aV) => aV !== null && aV.nav[1]!.active, 5_000)).value!
  check("[2] на «Левом» шкала своя — lin, контролы живы", v2l.pressed === "lin" && !v2l.scaleDisabled && v2l.link === null, JSON.stringify(v2l))
  await scaleButton(page, "dB").click()
  const p2 = await waitUntil(async () => await prefs(page), (aP) => aP.scales?.[0] === "db", 5_000)
  check("[2] dB на «Левом» — только канал 0", p2.ok && p2.value.scales?.[1] === "linear" && p2.value.both?.scale === "db" && p2.value.link === false,
    JSON.stringify(p2.value))

  // [3] Связь снова включена.
  await navItem(page, "Оба канала").click()
  await linkToggle(page).click()
  const v3 = (await waitUntil(async () => await dialogView(page), (aV) => aV !== null && aV.link === true, 5_000)).value!
  check("[3] связь включена — «Левый»/«Правый» недоступны", v3.nav[1]!.disabled && v3.nav[2]!.disabled, JSON.stringify(v3.nav))
  const p3 = await waitUntil(async () => await prefs(page), (aP) => aP.link === true, 5_000)
  check("[3] link сохранён", p3.ok, JSON.stringify(p3.value))

  // [4] Переоткрытие.
  await closeDialog(page)
  const v4 = await openOverall(page)
  check("[4] после переоткрытия на «Оба канала» нажата dB", v4.pressed === "dB" && v4.nav[0]!.active, JSON.stringify(v4))
  await closeDialog(page)

  // [5] Соло-волна полосы.
  const before5 = await prefs(page)
  await page.locator('button[aria-label="Параметры полос"]').first().click()
  await page.locator("[data-lane-panel-row^='lane:'] .lane-panel__label").first().click()
  await page.locator("[data-lane-panel] .lane-view__chip").first().waitFor({ timeout: 10_000 })
  const waveChip = page.locator("[data-lane-panel] .lane-view__chip").filter({ hasText: /^Волна$/ }).first()
  if ((await waveChip.getAttribute("aria-pressed")) !== "true") await waveChip.click()
  const laneGear = page.locator(`${ACTIVE_PANEL_SELECTOR} button[aria-label="Цвет / прозрачность волны"]`).first()
  await laneGear.waitFor({ timeout: 15_000 })
  await laneGear.click()
  await dialog(page).waitFor({ timeout: 5_000 })
  const v5 = (await waitUntil(async () => await dialogView(page), (aV) => aV !== null && aV.nav.length > 0, 5_000)).value!
  info(`соло-волна: ${JSON.stringify(v5)}`)
  check("[5] окно «Параметры: <голос>: Волна»", /^Параметры: WaveVoice[AB]: Волна$/.test(v5.title), v5.title)
  check("[5] один пункт «Моно», без «Применить к обоим»", v5.nav.map((aN) => aN.label).join("|") === "Моно" && v5.link === null, JSON.stringify(v5))
  const pressedBefore = v5.pressed
  await scaleButton(page, pressedBefore === "dB" ? "lin" : "dB").click()
  const v5b = await waitUntil(async () => await dialogView(page), (aV) => aV !== null && aV.pressed !== pressedBefore, 5_000)
  check("[5] шкала соло-волны переключилась", v5b.ok, `${pressedBefore} → ${v5b.value?.pressed}`)
  await page.waitForTimeout(500)
  const after5 = await prefs(page)
  check("[5] общие группы волны не изменились", JSON.stringify(after5.scales) === JSON.stringify(before5.scales) && after5.both?.scale === before5.both?.scale,
    JSON.stringify({ before5, after5 }))
  const wanted = v5b.value?.pressed ?? ""
  await closeDialog(page)
  await laneGear.click()
  await dialog(page).waitFor({ timeout: 5_000 })
  const v5c = (await waitUntil(async () => await dialogView(page), (aV) => aV !== null && aV.nav.length > 0, 5_000)).value!
  check("[5] после переоткрытия шкала соло-волны та же", v5c.pressed === wanted, `${wanted} / ${v5c.pressed}`)
  await closeDialog(page)

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-lnp-waveform-form", "форма волны: области каналов, связь, шкала групп и соло-волна полосы — поведение до и после выделения")
