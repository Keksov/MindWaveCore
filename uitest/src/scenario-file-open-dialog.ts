// Полоса T-66, третий сценарий: диалог «Открыть файл» под воротами предупреждений (console-gate).
//
// ОТКУДА ВЗЯЛСЯ. 2026-08-29 владелец увидел глазами в dev-консоли «[Vue warn]: Extraneous non-emits
// event listeners (keydown)…» от FileOpenDialog → PanelWindow — а полоса T-66 его НЕ ловила, потому
// что ни один из двух её сценариев диалог открытия файла не открывает. Ровно та граница гарантии,
// о которой предупреждал VWG4.1: «видно то, что мы проходим». Этот сценарий добавляет диалог в
// «то, что мы проходим».
//
// НАХОДКА ЗАКРЫТА УДАЛЕНИЕМ: владелец 2026-08-29 — «Ctrl+S в диалоге открытия файла не требуется,
// удали его». Слушатель @keydown снят с FileOpenDialog целиком, предупреждения больше нет, полоса
// зелёная. Сценарий остаётся в полосе как замок F-0051: вернись слушатель (или любой другой
// сквозной атрибут/слушатель на Teleport-корень PanelWindow) — ворота снова уронят прогон.
//
// ЧТО ПРОВЕРЯЕТ САМ СЦЕНАРИЙ — только механику, и она обязана быть зелёной на любой сборке:
//   1. Меню → Файл → Открыть… (настоящий жест владельца, тот же путь, что в scenario-f0043)
//      открывает панель обозревателя.
//   2. Крестик титлбара закрывает панель (покрывается и размонтирование).
//   3. Ошибок страницы нет.
//
// ПРЕДУПРЕЖДЕНИЯ — НЕ ЗДЕСЬ. Их стерегут ворота console-gate.ts, которые каждый прогон получает
// через импорт sandbox.ts (VWG-D4). На warn-сборке (полоса T-66) само открытие диалога рендерит
// PanelWindow с лишним слушателем — ворота валят прогон, хотя все проверки ниже прошли.
//
// Запуск: node src/scenario-file-open-dialog.ts [--headed]   (раннер node, не bun)
import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3378)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sandbox = await startSandboxServer({ port: PORT })
const browser = await chromium.launch({ headless: !headed })
const pageErrors: string[] = []

try {
  const page: Page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  page.on("pageerror", (aError) => pageErrors.push(`pageerror: ${String(aError)}`))

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) {
    throw new Error("нет фикстур в песочнице")
  }
  await preloadFixture(page, fixture)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 60_000 })

  // [1] Настоящий жест владельца: Меню → Файл → Открыть… (иконки вместо подписей — не зависят от языка).
  await page.locator(".audio-page__menu-file").first().click({ timeout: 15_000 })
  await page.locator('.app-menu-list .q-item:has(i:text-is("insert_drive_file"))').first().click({ timeout: 15_000 })
  await page.locator('.app-menu-list .q-item:has(i:text-is("folder_open"))').first().click({ timeout: 15_000 })
  const panel = page.locator(".file-open-panel")
  await panel.waitFor({ timeout: 25_000 })
  check("диалог «Открыть файл» открылся жестом Меню → Файл → Открыть…", await panel.isVisible())

  // [2] Закрытие крестиком титлбара — размонтирование тоже под воротами.
  const host = page.locator(".panel-window:has(.file-open-panel)").first()
  await host.locator('.panel-window__titlebar .q-btn:has(i:text-is("close"))').first().click({ timeout: 15_000 })
  await panel.waitFor({ state: "hidden", timeout: 15_000 })
  check("диалог закрылся крестиком титлбара", !(await panel.isVisible().catch(() => false)))

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "\nscenario-file-open-dialog: OK" : `\nscenario-file-open-dialog: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
