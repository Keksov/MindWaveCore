// Замок инвариантов QA-I02 (журнал переживает перезапуск) и QA-I03 (правка попадает в файл сама).
//
// Самая дорогая дыра покрытия: одиннадцать дефектов журнала (JF7.1–7.11) владелец нашёл руками,
// потому что ни один автоматический прогон не закрывал и не открывал приложение заново. Здесь
// перезапуск НАСТОЯЩИЙ — гасится и поднимается сам бэкенд поверх того же каталога песочницы
// (copyFixtures: false, иначе фикстура затёрлась бы исходной), и открывается чистый контекст
// браузера, то есть новый JS-realm без единого следа прошлой сессии.
//
// Проверяет после перезапуска: файл хранит правки; таблица показывает то же, что файл; число
// точек не изменилось (трек не «каша»); журнал на месте и РАБОТАЕТ — отмена возвращает
// предыдущее значение, а не ломает трек.
//
// Запуск: node src/scenario-restart-journal.ts [--headed]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const SETTLE_MS = 1500
const PORT = uitestPort(3377)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) {
    failures += 1
  }
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `restart-${Date.now()}-${process.pid}`)
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir })
let browser: Browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]

const voiceFreqs = async (aWhich: "first" | "second"): Promise<string[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = aWhich === "first"
    ? xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
    : xml.slice(xml.lastIndexOf("<voice>"), xml.lastIndexOf("</voice>"))
  return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aMatch) => aMatch[1])
}

/** Свежий контекст = новый JS-realm: ни памяти вкладки, ни живых сторов от прошлой сессии. */
const openApp = async (): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript((aKeyPrefix: string) => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 240, w: 800, h: 700 },
      "undo-journal": { x: 840, y: 240, w: 400, h: 480 },
      "point-inspector": { x: 1260, y: 240, w: 400, h: 480 },
      "track-list": { x: 840, y: 730, w: 400, h: 210 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-mode`, "floating")
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-float`, JSON.stringify(rect))
    }
  }, viewKeyPrefix())
  const page = await context.newPage()
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2500)
  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first().waitFor({ timeout: 15_000 })
  return page
}

const cell = (aPage: Page, aRow: string): Locator =>
  aPage.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()
const tableFreqs = async (aPage: Page): Promise<string[]> => {
  const inputs = aPage.locator('td[data-step-field="baseFreq"][data-step-row] input')
  const count = await inputs.count()
  const out: string[] = []
  for (let i = 0; i < count; i += 1) out.push(await inputs.nth(i).inputValue())
  return out
}
/** Правка с уходом фокуса — единственный путь, который сегодня надёжно фиксируется (F-0002). */
const editAndLeave = async (aPage: Page, aRow: string, aValue: string, aNext: string): Promise<void> => {
  await cell(aPage, aRow).fill(aValue)
  await cell(aPage, aRow).press("Enter")
  await cell(aPage, aNext).click()
  await aPage.waitForTimeout(SETTLE_MS)
}
const waitFileValue = async (aIndex: number, aValue: string, aTimeoutMs = 10_000): Promise<string[]> => {
  const deadline = Date.now() + aTimeoutMs
  let freqs = await voiceFreqs("first")
  while (Date.now() < deadline && freqs[aIndex] !== aValue) {
    await new Promise((aResolve) => setTimeout(aResolve, 200))
    freqs = await voiceFreqs("first")
  }
  return freqs
}

try {
  // --- сессия 1: правим -------------------------------------------------------------------
  console.log("[сессия 1] правки")
  const page1 = await openApp()
  const errors1: string[] = []
  page1.on("pageerror", (aError) => errors1.push(String(aError)))
  const before = await voiceFreqs("first")
  const pointCountBefore = (await tableFreqs(page1)).length
  info(`файл до правок: ${before.join(", ")}; строк в таблице: ${pointCountBefore}`)

  await editAndLeave(page1, "0:0", "321", "0:1")
  await editAndLeave(page1, "0:1", "654", "0:2")
  await editAndLeave(page1, "0:2", "987", "0:0")
  const edited = await waitFileValue(2, "987")
  check("правки дошли до файла БЕЗ «Сохранить» (QA-I03)",
    edited[0] === "321" && edited[1] === "654" && edited[2] === "987",
    `в файле ${edited.join(", ")}`)
  check("ошибок страницы в сессии 1 нет", errors1.length === 0, errors1.join(" | "))

  // --- перезапуск: гасим браузер И бэкенд, поднимаем поверх того же каталога ---------------
  console.log("\n[перезапуск] гасим браузер и сервер, поднимаем заново поверх той же песочницы")
  await browser.close()
  await sandbox.stop()
  await new Promise((aResolve) => setTimeout(aResolve, 1500))
  sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
  browser = await chromium.launch({ headless: !headed })

  const afterRestartFile = await voiceFreqs("first")
  check("перезапуск не тронул файл", afterRestartFile.join(",") === edited.join(","),
    `до ${edited.join(", ")}, после ${afterRestartFile.join(", ")}`)

  // --- сессия 2: проверяем ----------------------------------------------------------------
  console.log("\n[сессия 2] после перезапуска")
  const page2 = await openApp()
  const errors2: string[] = []
  page2.on("pageerror", (aError) => errors2.push(String(aError)))
  await page2.waitForTimeout(SETTLE_MS)

  const table2 = await tableFreqs(page2)
  info(`таблица после перезапуска: ${table2.join(", ")}`)
  check("таблица показывает те же значения, что файл",
    table2.slice(0, afterRestartFile.length).join(",") === afterRestartFile.join(","),
    `таблица ${table2.join(", ")}; файл ${afterRestartFile.join(", ")}`)
  check("число точек не изменилось — трек не рассыпался (QA-I02)",
    table2.length === pointCountBefore,
    `было ${pointCountBefore}, стало ${table2.length}`)

  // Журнал должен не просто отображаться, а РАБОТАТЬ: отмена возвращает предыдущее значение.
  await page2.locator('button[aria-expanded]:has(i:text-is("history"))').first().click()
  await page2.waitForTimeout(1200)
  const rows = await page2.locator(".undo-journal-panel__list .q-item").count()
  info(`записей в журнале после перезапуска: ${rows}`)
  check("журнал пережил перезапуск и не пуст (QA-I02)", rows > 0, `строк: ${rows}`)

  await page2.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  // FR3.2 (корпус Forest): ожидание — ИСХОДНОЕ значение третьей точки, снятое до правок (before),
  // а не синтетическое 200: на реальном файле отмена честно возвращала 261.873, а проверка ждала
  // литерал из фикстуры.
  await page2.keyboard.press("ControlOrMeta+z")
  const undone = await waitFileValue(2, before[2]!)
  check("отмена ПОСЛЕ перезапуска возвращает предыдущее значение, а не ломает трек",
    undone[2] === before[2],
    `в файле ${undone.join(", ")}; ожидалось вернуть третью точку к ${before[2]}`)
  const tableAfterUndo = await tableFreqs(page2)
  check("после отмены число точек по-прежнему прежнее",
    tableAfterUndo.length === pointCountBefore,
    `было ${pointCountBefore}, стало ${tableAfterUndo.length}`)
  check("ошибок страницы в сессии 2 нет", errors2.length === 0, errors2.join(" | "))
  // JPI3.1 (JPI-D4): общий оракул QA-I14 — точки упорядочены и не размножились. Стоит в КАЖДОМ
  // сценарии, а не только в своём: порча модели молчалива, и ловить её должен любой прогон.
  await checkInvariantIn(sandbox.fixturePaths[0], check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-restart-journal: OK" : `scenario-restart-journal: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
