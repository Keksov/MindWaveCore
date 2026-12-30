// F-0004 — развести МОДЕЛЬ и ОТОБРАЖЕНИЕ.
//
// Замок T-03 падает примерно в половине прогонов: после второй отмены строка 1 отстаёт ровно на тот
// шаг, который отменялся, а строка 0 возвращается верно. Но T-03 смотрит только в ТАБЛИЦУ, поэтому
// по нему нельзя сказать, ошибается модель или показ.
//
// Здесь после каждой отмены снимаются ТРИ независимых показания:
//   таблица сразу      — то, что видит T-03;
//   файл на диске      — куда write-through донёс состояние модели;
//   таблица через 3 с  — сходится ли показ позже (тогда это отставание показа, а не потеря шага).
//
// Проба ничего не утверждает про причину: она печатает три колонки, и расхождение между ними и есть
// ответ. Повторяется несколько раз, потому что дефект плавающий.
//
// Запуск: node src/probe-f0004-group-undo.ts [--runs=N] [--headed]
import { readFile } from "node:fs/promises"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const RUNS = Number(process.argv.find((aA) => aA.startsWith("--runs="))?.split("=")[1] ?? 3)
const WAIT_MS = 10_000
const round3 = (aValue: number): number => Math.round(aValue * 1000) / 1000

let mismatches = 0
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

/** Базовые частоты первого голоса из файла — состояние МОДЕЛИ, донесённое write-through. */
const fileFreqs = async (): Promise<number[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aM) => Number(aM[1]))
}

const runOnce = async (aRun: number): Promise<void> => {
  console.log(`\n===== прогон ${aRun} =====`)
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } })
  const page: Page = await context.newPage()
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2000)
  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row]').first().waitFor({ timeout: 15_000 })

  const ROWS = ["0:0", "0:1", "0:2"] as const
  const cell = (aRow: string): Locator =>
    page.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()
  const rowCheckbox = (aRow: string): Locator =>
    page.locator(`tr:has(td[data-step-field="baseFreq"][data-step-row="${aRow}"]) .q-checkbox`).first()
  const tableValues = async (): Promise<number[]> => {
    const out: number[] = []
    for (const r of ROWS) out.push(Number(await cell(r).inputValue()))
    return out
  }
  const waitTable = async (aExpected: readonly (number | null)[]): Promise<number[]> => {
    const deadline = Date.now() + WAIT_MS
    let last = await tableValues()
    while (Date.now() < deadline) {
      last = await tableValues()
      if (aExpected.every((aV, aI) => aV === null || last[aI] === aV)) return last
      await page.waitForTimeout(150)
    }
    return last
  }
  const stepperHead = page.locator("th:has(.point-table__stepper)").first()
  const stepUp = stepperHead.locator('button:has(i:text-is("keyboard_arrow_up"))')
  const stepDown = stepperHead.locator('button:has(i:text-is("keyboard_arrow_down"))')
  const blur = (): Promise<void> => page.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })

  const initial = await tableValues()
  info(`начальные: ${initial.join(", ")}`)

  // Тот же жестовый ряд, что в T-03.
  await rowCheckbox(ROWS[0]).click()
  await rowCheckbox(ROWS[1]).click()
  await page.waitForTimeout(300)
  await stepUp.click()
  await waitTable([round3(initial[0]! + 0.1), round3(initial[1]! + 0.1), null])
  await stepUp.click({ modifiers: ["Alt"] })
  await waitTable([round3(initial[0]! + 1.1), round3(initial[1]! + 1.1), null])
  await stepDown.click()
  await waitTable([round3(initial[0]! + 1.0), round3(initial[1]! + 1.0), null])
  await rowCheckbox(ROWS[1]).click()
  await page.waitForTimeout(200)
  await stepUp.click()
  await waitTable([round3(initial[0]! + 1.1), null, null])
  await blur()
  await page.waitForTimeout(process.argv.includes("--fast") ? 300 : 2500)
  info(`перед отменами: таблица ${(await tableValues()).join(", ")}; файл ${(await fileFreqs()).join(", ")}`)

  const expected: number[][] = [
    [round3(initial[0]! + 1.0), round3(initial[1]! + 1.0)],
    [round3(initial[0]! + 1.1), round3(initial[1]! + 1.1)],
    [round3(initial[0]! + 0.1), round3(initial[1]! + 0.1)],
    [initial[0]!, initial[1]!],
  ]

  for (const [i, want] of expected.entries()) {
    await page.keyboard.press("ControlOrMeta+z")
    const table = await waitTable([want[0]!, want[1]!, null])
    const file = await fileFreqs()
    // --fast: отмены идут подряд, как в T-03. Пауза между ними — единственное отличие пробы от
    // замка, поэтому она же и есть проверяемая гипотеза: дефект живёт в гонке с недописанным
    // write-through предыдущей отмены.
    await page.waitForTimeout(process.argv.includes("--fast") ? 0 : 3000)
    const tableLater = await tableValues()
    const fileLater = await fileFreqs()

    const okTable = table[0] === want[0] && table[1] === want[1]
    const okLater = tableLater[0] === want[0] && tableLater[1] === want[1]
    const okFile = file[0] === want[0] && file[1] === want[1]
    const okFileLater = fileLater[0] === want[0] && fileLater[1] === want[1]
    const mark = okTable && okFile ? "ок" : "РАСХОЖДЕНИЕ"
    if (!okTable || !okFileLater) mismatches += 1
    console.log(
      `  отмена ${i + 1}: ждали ${want.join(", ")} | таблица ${table.slice(0, 2).join(", ")}`
      + ` | файл ${file.slice(0, 2).join(", ")} | таблица+3с ${tableLater.slice(0, 2).join(", ")}`
      + ` | файл+3с ${fileLater.slice(0, 2).join(", ")}  ${mark}`,
    )
    if (!okTable || !okFileLater) {
      info(`диагноз этого шага: таблица${okTable ? " верна" : " ОТСТАЁТ"}, `
        + `файл${okFile ? " верен" : " ОТСТАЁТ"}, через 3 с таблица${okLater ? " сошлась" : " НЕ сошлась"}, `
        + `файл${okFileLater ? " сошёлся" : " НЕ сошёлся"}`)
    }
  }
  // Дать следу долететь: journalDiag копит строки и шлёт их с дебаунсом 250 мс, а в --fast контекст
  // закрывается сразу после последней отмены. Без этой паузы хвост трассировки теряется — и
  // «строк нет» читается как «вызовов не было». Темп самих отмен пауза не меняет.
  await page.waitForTimeout(4000)
  const settled = await fileFreqs()
  info(`файл через 4 с после последней отмены: ${settled.slice(0, 2).join(", ")}`)

  // Один из выходов runAutoWrite молчит в следе: приостановка из-за конфликта файла (JF1.2).
  // Если он поднят, write-through стоит до решения владельца — и это ровно наблюдаемая картина
  // «таблица верна, файл заморожен». Смотрим, есть ли диалог.
  const conflict = page.locator('text=Файл изменён снаружи')
  const hasConflict = await conflict.count() > 0
  info(`диалог «Файл изменён снаружи»: ${hasConflict ? "ПОДНЯТ" : "нет"}`)
  if (pageErrors.length > 0) info(`ошибки страницы: ${pageErrors.join(" | ")}`)
  await context.close()
}

try {
  for (let i = 1; i <= RUNS; i += 1) await runOnce(i)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(`\nprobe-f0004-group-undo: расхождений ${mismatches} за ${RUNS} прогонов`)
process.exit(0)
