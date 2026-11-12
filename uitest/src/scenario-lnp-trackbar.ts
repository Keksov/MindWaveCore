// lane-panel LNP3.1 (LNP-D1, LNP-D7) — трекбар после панели «Параметры дорожек».
//
// Владелец (пп. 2, 5.2, 6): «меню-глаз и шестерёнка с трекбара уходят, клик по имени дорожки открывает её в панели»;
// клик по имени — настройка программы, по умолчанию «открывать панель»; выключено — только выбор.
// Проверки (points.gnaural: две тональные дорожки, «uitest voice A» и «uitest voice B»):
//   [1] в барах дорожек нет каретки меню-глаза и шестерёнки «Настройки дорожки»; кнопка «Скрыть» есть;
//   [2] панель закрыта → клик по имени дорожки B открывает панель, в ней выбрана B;
//   [3] панель открыта → клик по имени A переключает выбор на A;
//   [4] настройка выключена (Настройки → «Внешний вид» → «Дорожки»): клик по имени B при закрытой панели её НЕ открывает,
//       но выбор переезжает (открытая кнопкой панель показывает B); при открытой панели клик по A переключает на A;
//   [5] тяга за цветную полосу (SI1.1) по-прежнему меняет порядок дорожек — имя-кнопка её не задела.
// До LNP3.1 падает [1] (каретка и шестерёнка на месте), [2]–[4] (клик по имени ничего не делает).
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-lnp-trackbar.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { check, finish, info, waitUntil } from "./et-scenario-kit.ts"
import { viewKeyPrefix } from "./hosts.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3459)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lnp-trackbar-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

const BARS = ".tracks-panel__gtrack-header[data-gtrack-lane-bar]"
const panelButton = (aPage: Page): Locator => aPage.locator('button[aria-label="Параметры дорожек"]').first()
const panelOpen = async (aPage: Page): Promise<boolean> => (await panelButton(aPage).getAttribute("aria-expanded")) === "true"
const barOf = (aPage: Page, aVoice: string): Locator => aPage.locator(BARS, { hasText: aVoice }).first()
const nameOf = (aPage: Page, aVoice: string): Locator => barOf(aPage, aVoice).locator(".tracks-panel__gtrack-header-title--lane").first()
const selectedRow = async (aPage: Page): Promise<string> =>
  (await aPage.locator(".lane-panel__row--selected .lane-panel__label").first().textContent().catch(() => null))?.trim() ?? ""
const barOrder = async (aPage: Page): Promise<string[]> => await aPage.evaluate((aSel) =>
  [...document.querySelectorAll<HTMLElement>(aSel)].map((aEl) => (aEl.querySelector(".tracks-panel__gtrack-header-title")?.textContent ?? "").trim()), BARS)

async function closePanel(aPage: Page): Promise<void> {
  if (await panelOpen(aPage)) await panelButton(aPage).click()
  await waitUntil(async () => await panelOpen(aPage), (aV) => !aV, 5_000)
}

const errors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Панель «Параметры дорожек» — плавающей справа, как её поставил бы человек: по умолчанию она открывается поверх стека и
  // перехватывала бы клик по имени соседней дорожки.
  await context.addInitScript((aPrefix: string) => {
    localStorage.setItem(aPrefix + "panel-track-list-mode", "floating")
    localStorage.setItem(aPrefix + "panel-track-list-float", JSON.stringify({ x: 1180, y: 140, w: 500, h: 720 }))
  }, viewKeyPrefix())
  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await barOf(page, "uitest voice B").waitFor({ timeout: 30_000 })

  // [1] Бар дорожки.
  const bar = await page.evaluate((aSel) => {
    const bars = [...document.querySelectorAll<HTMLElement>(aSel)]
    return {
      bars: bars.length,
      carets: bars.filter((aB) => aB.querySelector(".lane-view__caret") !== null).length,
      settingsGears: bars.filter((aB) => [...aB.querySelectorAll(".q-icon")].some((aI) => (aI.textContent ?? "").trim() === "settings")).length,
      hides: bars.filter((aB) => aB.querySelector(".lane-view__eye") !== null).length,
    }
  }, BARS)
  check("[1] в барах нет каретки меню-глаза и шестерёнки «Настройки дорожки», кнопка «Скрыть» есть",
    bar.bars === 2 && bar.carets === 0 && bar.settingsGears === 0 && bar.hides === 2, JSON.stringify(bar))

  // [2] Закрытая панель → клик по имени открывает её на этой дорожке.
  await closePanel(page)
  await nameOf(page, "uitest voice B").click()
  const opened = await waitUntil(async () => await panelOpen(page), (aV) => aV, 5_000)
  check("[2] клик по имени при закрытой панели открыл панель «Параметры дорожек»", opened.ok)
  const selB = await waitUntil(async () => await selectedRow(page), (aV) => aV.includes("uitest voice B"), 5_000)
  check("[2] в панели выбрана эта дорожка", selB.ok, selB.value)

  // [3] Открытая панель → клик по другому имени переключает выбор.
  await nameOf(page, "uitest voice A").click()
  const selA = await waitUntil(async () => await selectedRow(page), (aV) => aV.includes("uitest voice A"), 5_000)
  check("[3] при открытой панели клик по имени A переключил выбор", selA.ok, selA.value)

  // [4] Настройка выключена.
  await closePanel(page)
  await page.locator('button:has-text("Меню")').first().click({ timeout: 15_000 })
  await page.locator('.q-item:has-text("Настройки")').first().click({ timeout: 15_000 })
  await page.locator('.q-item:has-text("Внешний вид")').first().click({ timeout: 15_000 })
  const flag = page.locator('[data-lane-flag="name-click-opens-panel"] .q-toggle').first()
  await flag.waitFor({ timeout: 15_000 })
  check("ПРЕДУСЛОВИЕ: настройка «Клик по имени дорожки открывает панель» включена по умолчанию", (await flag.getAttribute("aria-checked")) === "true")
  await flag.click()
  await page.keyboard.press("Escape")
  await page.waitForTimeout(500)
  await closePanel(page)
  await nameOf(page, "uitest voice B").click()
  await page.waitForTimeout(1200)
  check("[4] выключено: клик по имени при закрытой панели её не открыл", !(await panelOpen(page)))
  await panelButton(page).click()
  const selOff = await waitUntil(async () => await selectedRow(page), (aV) => aV.includes("uitest voice B"), 5_000)
  check("[4] но выбор переехал: открытая кнопкой панель показывает B", selOff.ok, selOff.value)
  await nameOf(page, "uitest voice A").click()
  const selOffA = await waitUntil(async () => await selectedRow(page), (aV) => aV.includes("uitest voice A"), 5_000)
  check("[4] при открытой панели клик по имени A переключил выбор", selOffA.ok, selOffA.value)
  await closePanel(page)

  // [5] Тяга за цветную полосу меняет порядок.
  const before = await barOrder(page)
  info(`порядок до: ${JSON.stringify(before)}`)
  const grip = await barOf(page, before[0]!.includes("voice A") ? "uitest voice A" : "uitest voice B").locator(".tracks-panel__gtrack-header-stripe--grip").boundingBox()
  const target = await page.locator(BARS).nth(1).boundingBox()
  if (grip === null || target === null) throw new Error("нет геометрии полосы или второго бара")
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 8, { steps: 3 })
  await page.mouse.move(grip.x + grip.width / 2, target.y + target.height / 2, { steps: 10 })
  await page.mouse.up()
  const after = await waitUntil(async () => await barOrder(page), (aO) => aO[0] !== before[0], 5_000)
  check("[5] тяга за цветную полосу поменяла порядок дорожек", after.ok, `${JSON.stringify(before)} → ${JSON.stringify(after.value)}`)

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-lnp-trackbar", "трекбар: без меню-глаза и шестерёнки; клик по имени — выбор в панели и, по настройке, её открытие")
