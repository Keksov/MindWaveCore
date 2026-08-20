// VNC5.1 (F-0027, требование владельца 4, 2026-08-20): живой прогон тултипа переименования.
// «В журнале нужно отображать тултип у записи Правка: название "старое" -> "новое"».
//
// Жест: правка точки (контрольный шаг с точечным тултипом) -> переименование голоса (Enter) ->
// наведение на строки журнала в спутнике «История трека» -> у voice-name строки тултип обязан
// нести оба имени, у точечной — таблицу Было/Стало, как раньше.
//
// Диагностический пробник, не замок: exit 0 = тултип показан и несёт оба имени, exit 1 = нет,
// exit 2 = отказ харнеса. Запуск: node src/probe-voice-name-tooltip.ts [--headed]
// Порт: MW_UITEST_PORT (по умолчанию 3396 — свой, F-0001).
import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const PORT = Number(process.env.MW_UITEST_PORT ?? 3396)
const headed = process.argv.includes("--headed")

let exitCode = 2
const sandbox = await startSandboxServer({ port: PORT })
const browser = await chromium.launch({ headless: !headed })
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(() => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 200, w: 820, h: 760 },
      "track-history": { x: 860, y: 60, w: 400, h: 900 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`mindwave-panel-${panelId}-mode`, "floating")
      localStorage.setItem(`mindwave-panel-${panelId}-float`, JSON.stringify(rect))
    }
  })
  const page = await context.newPage()
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)

  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  const view = page.locator(".track-editor-view")
  await view.waitFor({ timeout: 15_000 })
  const firstBody = view.locator(".track-editor-view__voice-body").first()
  if (!(await firstBody.isVisible().catch(() => false))) {
    await view.locator(".q-expansion-item").first().locator(".q-item").first().click()
  }
  await firstBody.waitFor({ timeout: 10_000 })
  const nameInput = firstBody.locator("input").first()
  const baseCell = view.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await baseCell.waitFor({ timeout: 10_000 })

  // Контрольный точечный шаг + переименование.
  const editedBase = String(Number(await baseCell.inputValue()) + 5)
  await baseCell.fill(editedBase)
  await baseCell.press("Enter")
  const origName = await nameInput.inputValue()
  const newName = "tooltip probe name"
  await nameInput.click()
  await nameInput.fill(newName)
  await page.keyboard.press("Enter")

  // Строка voice-name в спутнике: подпись строки = label шага (новое имя). Спутник — удалённый
  // источник и отстаёт от модели (память track-history-panel-lags-model) — ждём появления строки.
  const historyBody = page.locator(".track-history-dialog__body")
  const renameRow = historyBody.locator(`.undo-journal-panel__list .q-item:has-text("${newName}")`).first()
  await renameRow.waitFor({ timeout: 15_000 })

  await renameRow.hover()
  const tip = page.locator(".undo-journal-panel__tip-head")
  await tip.first().waitFor({ timeout: 5000 })
  const tipText = (await tip.allInnerTexts()).join(" | ")
  console.log(`тултип строки переименования: «${tipText}»`)
  const ok = tipText.includes(origName) && tipText.includes(newName) && tipText.includes("Название")
  console.log(ok
    ? `ОК: тултип несёт оба имени («${origName}» -> «${newName}»)`
    : `НЕ ОК: ожидались «${origName}» и «${newName}»`)

  // Контроль: у точечного шага тултип остался прежним (таблица Было/Стало, не имя).
  await page.mouse.move(10, 10)
  await page.waitForTimeout(400)
  // «Правка точ» ловит и единственное, и множественное («Правка точек»: правка 0:0 на цикличном
  // расписании зеркалит точку замыкания, pc=2), но не общую «Правку» переименования.
  const pointRow = historyBody.locator('.undo-journal-panel__list .q-item:has-text("Правка точ")').first()
  let pointOk = true
  if ((await pointRow.count()) > 0) {
    await pointRow.hover()
    await page.locator(".undo-journal-panel__tip-head").first().waitFor({ timeout: 5000 })
    const pointTip = (await page.locator(".undo-journal-panel__tip-head").allInnerTexts()).join(" | ")
    pointOk = !pointTip.includes("Название")
    console.log(`тултип точечного шага: «${pointTip}» — ${pointOk ? "без строки имени, ОК" : "НЕ ОК: несёт имя"}`)
  } else {
    console.log("точечная строка не найдена (пропущен контроль)")
    pointOk = false
  }

  exitCode = ok && pointOk ? 0 : 1
} catch (error) {
  console.error(`ПРОБНИК СЛОМАЛСЯ: ${String(error)}`)
  exitCode = 2
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
console.log(`probe-voice-name-tooltip: exit ${exitCode}`)
process.exit(exitCode)
