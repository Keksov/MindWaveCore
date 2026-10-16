// Владелец, 2026-08-12: «Я переместил точку, дождался перерисовки спектра, НЕ ВЫХОДЯ из программы
// перезаписал файл из бекапа — программа этого не заметила, раньше она отслеживала внешние изменения».
//
// В коде цепочка на месте вся: клиент шлёт audio_subscribe_schedule → сервер держит fs.watch с
// дебаунсом 300 мс → publishAudioEvent('audio_schedule_changed') → register-ws-handlers (с GCY1.4 —
// GnauralCore/ui/ws-routes.ts) →
// audio.handleScheduleChanged → loadGnauralSchedule(reason='ws-watcher'). Значит вопрос не «есть ли
// наблюдатель», а где рвётся живая цепь — и пробник ничего не утверждает, он её проходит.
//
// Запуск: node src/probe-live-external-change.ts [--headed] [--copy|--rename]
import { copyFile, readFile, rename, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
// Как именно владелец «перезаписал файл из бекапа», мы не знаем: копированием поверх или заменой
// (переименованием). Для fs.watch это РАЗНЫЕ события, поэтому пробник умеет оба.
const mode = process.argv.includes("--rename") ? "rename" : "copy"
const PORT = uitestPort(3383)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `live-external-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
const backupPath = join(sandboxDir, "backup.gnaural")

const tableFreqs = async (aPage: import("playwright").Page): Promise<string[]> => {
  const inputs = aPage.locator('td[data-step-field="baseFreq"][data-step-row] input')
  const count = await inputs.count()
  const out: string[] = []
  for (let i = 0; i < count; i += 1) out.push(await inputs.nth(i).inputValue())
  return out
}
const fileFreqs = async (): Promise<string[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aMatch) => aMatch[1]!)
}

try {
  await copyFile(fixture, backupPath)
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  const reloads: string[] = []
  const journalLines: string[] = []
  page.on("console", (aMessage) => {
    const text = aMessage.text()
    if (text.includes("schedule object replaced") || text.includes("ws-watcher")) reloads.push(text)
    if (text.includes("[journal]") || text.includes("[undo-diag]")) journalLines.push(text)
  })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2500)
  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first().waitFor({ timeout: 15_000 })

  // 1. Правка — как у владельца («переместил точку»), плюс ожидание, пока всё осядет.
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.fill("321")
  await cell.press("Enter")
  await page.locator('td[data-step-field="baseFreq"][data-step-row="0:1"] input').first().click()
  await page.waitForTimeout(4000)
  console.log(`после правки: в файле ${(await fileFreqs()).slice(0, 3).join(", ")}; в таблице ${(await tableFreqs(page)).slice(0, 3).join(", ")}`)
  const reloadsBefore = reloads.length
  const journalBefore = journalLines.length

  // 2. Внешняя перезапись файла — программа работает.
  console.log(`[внешняя перезапись, способ: ${mode}]`)
  if (mode === "rename") {
    const staging = join(sandboxDir, "staged.gnaural")
    await writeFile(staging, await readFile(backupPath, "utf8"))
    await rename(staging, fixture)
  } else {
    await copyFile(backupPath, fixture)
  }

  // 3. Ждём: дебаунс наблюдателя 300 мс + перезагрузка расписания.
  await page.waitForTimeout(8000)
  const fileAfter = await fileFreqs()
  const tableAfter = await tableFreqs(page)
  console.log(`после перезаписи: в файле ${fileAfter.slice(0, 3).join(", ")}; в таблице ${tableAfter.slice(0, 3).join(", ")}`)
  console.log(`перезагрузок расписания за это время: ${reloads.length - reloadsBefore}`)
  for (const line of reloads.slice(reloadsBefore)) console.log(`  · ${line}`)
  console.log(`строк в таблице: ${tableAfter.length}`)
  console.log("--- след клиента с момента перезаписи ---")
  for (const line of journalLines.slice(journalBefore)) console.log(`  ${line.slice(0, 200)}`)
  // Панель редактора могла просто закрыться на пересборке модели — тогда данные в порядке, а
  // «не заметила» относится к UI. Открываем её заново и смотрим, что внутри.
  const editorButton = page.locator('button:has(i:text-is("edit_note"))').first()
  await editorButton.click().catch(() => undefined)
  await page.waitForTimeout(2500)
  const tableReopened = await tableFreqs(page)
  console.log(`после повторного открытия редактора: ${tableReopened.slice(0, 3).join(", ")} (строк: ${tableReopened.length})`)

  console.log(
    tableAfter[0] === fileAfter[0]
      ? "ЗАМЕТИЛА: таблица пошла за файлом"
      : "НЕ ЗАМЕТИЛА: таблица показывает своё, файл на диске другой",
  )
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
