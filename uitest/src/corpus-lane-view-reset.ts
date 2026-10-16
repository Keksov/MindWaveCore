// Разовая починка состояния ВИДА в корпусе (QS3.1, 2026-08-17).
//
// Откат корпуса (corpus-rollback) возвращает файл и журнал, но НЕ секции проекта: настройки вида
// дорожки переживают прогоны. Первый заход нового сценария T-35 оставил у первой дорожки снятое
// «Gnaural расписание», и следующий за ним T-38 упал на своём предусловии («кривые показаны»).
// Сам сценарий с тех пор прибирает за собой, но состояние, накопленное ДО этого, надо вернуть
// один раз руками — этим скриптом.
//
// Запуск: HK_SANDBOX_DIR=<...>/uitest/corpus/forest node src/corpus-lane-view-reset.ts
import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, await corpusGnauralPath())
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2500)

  const curves = (): Promise<number> => page.locator(".tracks-panel__gtrack-inline").count()
  const scheduleOn = (): Promise<boolean> =>
    page.evaluate(() => {
      const head = document.querySelector<HTMLElement>(".lane-view__head--schedule")
      if (head === null) return false
      return head.classList.contains("q-checkbox--truthy")
        || head.querySelector(".q-checkbox__inner--truthy") !== null
        || head.querySelector('[aria-checked="true"]') !== null
    })

  await page.locator(".tracks-panel__gtrack-header .lane-view__caret").first().click()
  await page.locator(".lane-view__menu").waitFor({ timeout: 10_000 })
  console.log(`до починки: «Gnaural расписание»=${await scheduleOn()}, кривых ${await curves()}`)
  if (!(await scheduleOn())) {
    await page.locator(".lane-view__head--schedule").first().click()
    await page.waitForTimeout(1000)
  }
  const ok = await scheduleOn()
  await page.keyboard.press("Escape")
  await page.waitForTimeout(2500) // секция проекта пишется с дебаунсом
  console.log(`после починки: «Gnaural расписание»=${ok}, кривых ${await curves()}`)
  process.exitCode = ok ? 0 : 1
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
