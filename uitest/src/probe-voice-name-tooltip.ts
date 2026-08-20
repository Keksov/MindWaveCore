// VNC5.1 + VNC6.1 (F-0027, требования владельца 4 и 5, 2026-08-20): живой прогон тултипов журнала.
// Req 4: «В журнале нужно отображать тултип у записи Правка: название "старое" -> "новое"».
// Req 5: «Любая операция … осмысленный тултип. Для операций над голосом название операции лучше
// переименовать из "Правка" в "Свойства голоса"».
//
// Жест: правка точки (контроль точечного тултипа) -> переименование голоса (Enter) -> тумблер
// «Моно» -> наведение на строки журнала в спутнике «История трека». Ожидается: строки голоса
// титулуются «Свойства голоса»; тултип имени несёт оба имени; тултип mono — «Моно: выкл → вкл»;
// точечный тултип не задет.
//
// Диагностический пробник, не замок: exit 0 = все ожидания сошлись, exit 1 = нет,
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

  // VNC6.1 (req 5): строка переименования титулуется «Свойства голоса», не общим «Правка».
  const renameTitle = ((await renameRow.innerText()).replace(/\s+/gu, " ")).trim()
  const titleOk = renameTitle.includes("Свойства голоса")
  console.log(`титул строки переименования: «${renameTitle}» — ${titleOk ? "«Свойства голоса», ОК" : "НЕ ОК: ожидались «Свойства голоса»"}`)

  await renameRow.hover()
  const tip = page.locator(".undo-journal-panel__tip-head")
  await tip.first().waitFor({ timeout: 5000 })
  const tipText = (await tip.allInnerTexts()).join(" | ")
  console.log(`тултип строки переименования: «${tipText}»`)
  const ok = tipText.includes(origName) && tipText.includes(newName) && tipText.includes("Название")
  console.log(ok
    ? `ОК: тултип несёт оба имени («${origName}» -> «${newName}»)`
    : `НЕ ОК: ожидались «${origName}» и «${newName}»`)

  // VNC6.1 (req 5): тумблер «Моно» — строка «Свойства голоса» с тултипом «Моно: выкл → вкл».
  await page.mouse.move(10, 10)
  await page.waitForTimeout(400)
  const monoToggle = firstBody.locator('.q-toggle:has-text("Моно")')
  await monoToggle.click()
  // Новейшая строка — mono-шаг (сортировка «новые сверху»); ждём, когда спутник его догонит:
  // строк «Свойства голоса» станет две (rename + mono).
  const voiceRows = historyBody.locator('.undo-journal-panel__list .q-item:has-text("Свойства голоса")')
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline && (await voiceRows.count()) < 2) {
    await page.waitForTimeout(200)
  }
  let monoOk = false
  if ((await voiceRows.count()) >= 2) {
    const monoRow = voiceRows.first() // новые сверху: mono свежее rename
    await monoRow.hover()
    await page.locator(".undo-journal-panel__tip-head").first().waitFor({ timeout: 5000 })
    const monoTip = (await page.locator(".undo-journal-panel__tip-head").allInnerTexts()).join(" | ")
    monoOk = monoTip.includes("Моно") && monoTip.includes("вкл")
    console.log(`тултип mono-строки: «${monoTip}» — ${monoOk ? "ОК" : "НЕ ОК: ожидалось «Моно: выкл → вкл»"}`)
  } else {
    console.log("mono-строка не догнала спутника за 15с — НЕ ОК")
  }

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

  exitCode = ok && titleOk && monoOk && pointOk ? 0 : 1
} catch (error) {
  console.error(`ПРОБНИК СЛОМАЛСЯ: ${String(error)}`)
  exitCode = 2
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
console.log(`probe-voice-name-tooltip: exit ${exitCode}`)
process.exit(exitCode)
