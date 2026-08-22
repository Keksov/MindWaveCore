// F-0039, проверка починки: маркер поверхности теперь едет ПРОПОМ и обязан быть в DOM на хроме.
//
// Два вопроса, оба решающие:
//   [1] data-hotkey-surface стоит на .panel-window (до починки был null — атрибут терялся на
//       <Teleport>-корне PanelWindow, о чём Vue и предупреждал в дев-сборке);
//   [2] Escape с фокусом на ХРОМЕ (титлбар) закрывает панель. До починки фокус на хроме давал
//       поверхность null, то есть главную, и Escape редактора там был мёртв.
//
// Запуск: node src/probe-f0039-surface-fix.ts   (раннер node, не bun)
import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const say = (aText: string): void => console.log(aText)

const sandbox = await startSandboxServer({})
const browser = await chromium.launch({ headless: true })
const warns: string[] = []

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await page.addInitScript(() => {
    localStorage.setItem("mindwave-panel-track-editor-mode", "floating")
    localStorage.setItem("mindwave-panel-track-editor-float", JSON.stringify({ x: 20, y: 200, w: 820, h: 700 }))
  })
  page.on("console", (aMsg) => {
    if (aMsg.type() === "warning" && aMsg.text().includes("hotkey-surface")) warns.push(aMsg.text().slice(0, 100))
  })

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await preloadFixture(page, fixture)
  await page.waitForTimeout(1500)

  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 5000 })
  const view = page.locator(".track-editor-view")
  await view.waitFor({ timeout: 10_000 })
  await page.waitForTimeout(400)

  const panelWin = page.locator(".panel-window:has(.track-editor-view)")
  const onPanel = await panelWin.getAttribute("data-hotkey-surface")
  const onView = await view.getAttribute("data-hotkey-surface")
  say(`[1] маркер в DOM: у .panel-window ${JSON.stringify(onPanel)} | у .track-editor-view ${JSON.stringify(onView)}`)
  say(`    предупреждений про hotkey-surface в консоли: ${warns.length}${warns[0] === undefined ? "" : ` — ${warns[0]}`}`)

  // Фокус на ХРОМЕ: клик по заголовку. Именно здесь до починки поверхность становилась null.
  await panelWin.locator(".panel-window__title").click()
  await page.waitForTimeout(300)
  const focus = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    return {
      cls: el?.className?.toString().slice(0, 50) ?? "(нет)",
      surface: el?.closest<HTMLElement>("[data-hotkey-surface]")?.dataset.hotkeySurface ?? null,
      // ГДЕ он: внутри панели редактора или вообще снаружи? Это и различает две причины.
      insidePanel: el?.closest(".panel-window:has(.track-editor-view)") !== null && el?.closest(".panel-window") !== null,
      owner: el?.closest("button,.q-btn")?.textContent?.trim().slice(0, 30)
        ?? el?.parentElement?.className?.toString().slice(0, 50) ?? "(нет)",
    }
  })
  say(`[2] после клика по заголовку: фокус ${focus.cls} | поверхность ${JSON.stringify(focus.surface)}`)
  say(`    фокус внутри панели редактора? ${focus.insidePanel} | владелец фокуса: ${focus.owner}`)
  await page.keyboard.press("Escape")
  await page.waitForTimeout(700)
  const closed = (await page.locator(".track-editor-view").count()) === 0
  say(`    Escape с фокусом на хроме: панель ${closed ? "ЗАКРЫЛАСЬ" : "НЕ ЗАКРЫЛАСЬ"}`)
} finally {
  await browser.close()
  await sandbox.stop()
}
