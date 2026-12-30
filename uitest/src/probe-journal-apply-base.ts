// FR3.2 (forest-run): пробник красной проверки T-08 «откат по записи журнала меняет состояние».
//
// На корпусе (журнал с ветками, 57+ коммитов) «Применить» по строке «Исходное состояние» молча не
// меняет файл, а на синтетике (мелкий журнал) тот же жест работал. Кандидаты: (а) чекаут глубокого
// пути требует снапшота-якоря и отказывает тостом «Откат невозможен…» (гейты
// undoJournalCheckoutNoSnapshot/Mismatch); (б) молчаливый сбой. Пробник кликает и печатает всё:
// файл до/после, тосты, консольные ошибки, refs.
//
// Запуск: node src/probe-journal-apply-base.ts [--headed]
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const sha = (aBuf: Uint8Array): string => createHash("sha256").update(aBuf).digest("hex").slice(0, 12)

const gnauralPath = await corpusGnauralPath()
const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const consoleErrors: string[] = []
  page.on("pageerror", (aError) => consoleErrors.push(`pageerror: ${String(aError)}`))
  page.on("console", (aMessage) => {
    if (aMessage.type() === "error" && !aMessage.text().startsWith("Failed to load resource")) {
      consoleErrors.push(aMessage.text())
    }
  })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, gnauralPath)
  await page.waitForTimeout(2000)

  // --panel-first: открыть журнал ДО правки (как T-08 — панель живёт через вилку от базы и
  // пере-рендер строк; гипотеза класса F-0002 — строка/обработчик протухают).
  if (process.argv.includes("--panel-first")) {
    await page.locator('button[aria-label="Журнал операций"]').first().click()
    await page.waitForTimeout(1000)
    console.log("[probe] журнал открыт ДО правки")
  }

  // Правка как в T-08: базовая частота точки 0:0 через таблицу редактора трека.
  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first().waitFor({ timeout: 15_000 })
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  const before = await cell.inputValue()
  await cell.fill("333")
  if (process.argv.includes("--enter")) await cell.press("Enter")
  await page.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await page.waitForTimeout(1500)
  // --undo-redo: прелюдия T-08 — Ctrl+Z затем Ctrl+Y перед перемоткой (гипотеза: цикл
  // отмена/повтор ломает последующий «Применить» к «Исходному состоянию»).
  if (process.argv.includes("--undo-redo")) {
    await page.keyboard.press("ControlOrMeta+z")
    await page.waitForTimeout(1200)
    await page.keyboard.press("ControlOrMeta+y")
    await page.waitForTimeout(1500)
    console.log(`[probe] прелюдия: Ctrl+Z + Ctrl+Y выполнены`)
  }
  const shaEdited = sha(await readFile(gnauralPath))
  console.log(`[probe] правка ${before} -> 333 в файле, sha=${shaEdited}`)

  // Журнал: клик по «Исходное состояние» -> «Применить» (кнопка — переключатель: при
  // --panel-first панель уже открыта, второй клик её закрыл бы).
  if (!process.argv.includes("--panel-first")) {
    await page.locator('button[aria-label="Журнал операций"]').first().click()
    await page.waitForTimeout(1000)
  }
  // --floating: целиться в плавающий «Журнал операций» (как T-08 после скоупа); по умолчанию —
  // первый попавшийся в DOM (обычно «История трека» редактора, у неё свой :source).
  const scope = process.argv.includes("--floating")
    ? page.locator('.panel-window:has(.panel-window__title:text("Журнал операций"))')
    : page
  const baseRow = scope.locator('.undo-journal-panel__list .q-item:has-text("Исходное состояние")').first()
  console.log(`[probe] строк «Исходное состояние» всего: ${await page.locator('.undo-journal-panel__list .q-item:has-text("Исходное состояние")').count()}; в скоупе: ${await scope.locator('.undo-journal-panel__list .q-item:has-text("Исходное состояние")').count()}`)
  await baseRow.click()
  await page.waitForTimeout(800)
  const applyItem = page.locator('.q-item:has-text("откатить состояние к этой записи")').first()
  console.log(`[probe] пункт «Применить» найден: ${(await applyItem.count()) > 0}; aria-disabled=${await applyItem.getAttribute("aria-disabled")}; class=${await applyItem.getAttribute("class")}`)
  await applyItem.click()
  await page.waitForTimeout(3500)

  // Тосты Quasar (q-notification) — гейты чекаута говорят именно ими.
  const toasts = await page.locator(".q-notification").allInnerTexts().catch(() => [] as string[])
  const shaAfter = sha(await readFile(gnauralPath))
  const cellAfter = await cell.inputValue().catch(() => "?")
  console.log(`\n===================== НАБЛЮДЕНИЕ =====================`)
  console.log(`файл: до применения ${shaEdited}, после ${shaAfter} (${shaEdited === shaAfter ? "НЕ ИЗМЕНИЛСЯ" : "изменился"})`)
  console.log(`поле 0:0: ${cellAfter} (правили на 333, исходное ${before})`)
  console.log(`тосты: ${toasts.length === 0 ? "нет" : toasts.map((aT) => aT.replace(/\s+/g, " ")).join(" | ")}`)
  console.log(`консольные ошибки: ${consoleErrors.length === 0 ? "нет" : consoleErrors.slice(0, 5).join(" | ")}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
