// JF6.2 (journal-first, JF-D16): владелец не нашёл переключатель «Циклическое расписание» в UI.
// Сценарий отвечает измерением, а не рассуждением: открыть «Меню» → «Файл», убедиться, что пункт
// есть, кликнуть его и проверить, что документ переключился и в журнале появилась своя запись.
// Запуск: node src/scenario-cyclic-menu.ts [--headed]
import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")

let failures = 0
function check(aName: string, aOk: boolean, aDetail = ""): void {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) {
    failures += 1
  }
}

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, sandbox.fixturePaths[0])
  await page.waitForTimeout(1500)

  const openFileSubmenu = async (): Promise<void> => {
    await page.locator(".audio-page__menu-file button, button.audio-page__menu-file").first().click()
    await page.waitForTimeout(300)
    await page.locator('.q-item:has-text("Файл")').first().click()
    await page.waitForTimeout(400)
  }

  await openFileSubmenu()
  const item = page.locator('.q-item:has-text("Циклическое расписание")').first()
  const visible = await item.isVisible().catch(() => false)
  check("пункт «Циклическое расписание» есть в Меню → Файл", visible)
  if (!visible) {
    const menuText = await page.locator(".q-menu").allInnerTexts().catch(() => [])
    console.log("  что видно в открытых меню:", JSON.stringify(menuText))
  }

  if (visible) {
    const iconBefore = await item.locator("i").first().innerText().catch(() => "?")
    check("по умолчанию расписание циклическое (галочка стоит)", iconBefore.trim() === "check_box", `иконка=${iconBefore.trim()}`)

    await item.click()
    await page.waitForTimeout(1200)

    await openFileSubmenu()
    const iconAfter = await page.locator('.q-item:has-text("Циклическое расписание")').first()
      .locator("i").first().innerText().catch(() => "?")
    check("после клика флаг снят", iconAfter.trim() === "check_box_outline_blank", `иконка=${iconAfter.trim()}`)
    await page.keyboard.press("Escape")
    await page.waitForTimeout(300)

    // Журнал операций: переключение обязано быть отдельной записью, а не молчаливой правкой.
    await page.locator('button[aria-label="Журнал операций"]').first().click()
    await page.waitForTimeout(1000)
    const journalText = await page.locator("body").innerText()
    check("в журнале появилась запись «Цикличность расписания»", journalText.includes("Цикличность расписания"))
  }

  check("нет ошибок страницы", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
}

process.exit(failures === 0 ? 0 : 1)
