// Замок инварианта QA-I32 (внешнее изменение во время работы видно на экране) — сценарий F-0023.
//
// Владелец, 2026-08-12: «Я переместил точку, дождался перерисовки спектра, не выходя из программы
// перезаписал файл из бекапа — программа этого не заметила, если не ошибаюсь, то раньше она
// отслеживала внешние изменения gnaural файла во время работы».
//
// Измерено пробником: заметила. Наблюдатель сработал, расписание перечиталось, подмена записана в
// журнал — но открытая панель редактора осталась ПУСТОЙ, потому что полная пересборка модели чеканит
// дорожкам новые id, а цель редактора держала старый. Со стороны это неотличимо от «не заметила».
//
// Сценарий проходит жест целиком, без перезапусков: правка → внешняя перезапись файла при работающей
// программе → проверка того, что видно на экране.
//
// Запуск: node src/scenario-live-external-change.ts [--headed] [--rename]
import { copyFile, readFile, rename, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
// Как именно владелец «перезаписал файл из бекапа», мы не знаем: копированием поверх или заменой
// (переименованием). Для fs.watch это РАЗНЫЕ события, поэтому пробник умеет оба.
const mode = process.argv.includes("--rename") ? "rename" : "copy"
const PORT = Number(process.env.MW_UITEST_PORT ?? 3385)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

// Сценарий ПЕРЕЗАПИСЫВАЕТ .gnaural снаружи — на корпусе это правка файла посева, а рядом остаётся
// backup.gnaural (2026-08-12 он и обнаружился в корне корпуса). Основную защиту держит раннер
// (`corpusSafe: false` в tests.json), здесь — вторая, на случай запуска руками.
if (process.env["MW_SANDBOX_DIR"] !== undefined) {
  console.log("[сценарий] снимаю MW_SANDBOX_DIR: сценарий перезаписывает файл снаружи, корпус ему давать нельзя")
  delete process.env["MW_SANDBOX_DIR"]
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `live-external-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
// sandbox.sandboxDir, а не sandboxDir: песочница — единственный, кто знает, где реально поднялась
// (см. FR-D8). Сейчас, со снятой переменной, это наш временный каталог.
const backupPath = join(sandbox.sandboxDir, "backup.gnaural")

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
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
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
  info(`перезагрузок расписания: ${reloads.length - reloadsBefore}; строк в таблице: ${tableAfter.length}`)

  check("наблюдатель заметил внешнюю перезапись — расписание перечитано",
    reloads.length > reloadsBefore, `перезагрузок: ${reloads.length - reloadsBefore}`)
  check("открытая таблица редактора пошла ЗА ФАЙЛОМ, а не опустела (QA-I32)",
    tableAfter.length > 0 && tableAfter[0] === fileAfter[0],
    `в таблице ${tableAfter.slice(0, 3).join(", ") || "(пусто)"}; в файле ${fileAfter.slice(0, 3).join(", ")}`)
  const journalled = journalLines.slice(journalBefore).some((aLine) => aLine.includes("external change journaled"))
  check("подмена записана в журнал — у неё есть видимый след (QA-I07)", journalled)
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  // На корпусе файл — общее достояние прогонов, и сценарий обязан вернуть его как было: иначе
  // следующий откат увидит чужой sha256 и объявит находку на пустом месте (FR-D6).
  await copyFile(backupPath, fixture).catch(() => undefined)
}

console.log(failures === 0 ? "scenario-live-external-change: OK" : `scenario-live-external-change: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
