// Регрессионный замок находки F-0002 (фича point-edit-commit, шаг PEC1.1).
//
// PEC-D3: сверяем `.gnaural` НА ДИСКЕ, а не поле ввода. Во время дефекта экран показывает
// правильное значение — проверка поля этот класс дефектов не видит в принципе.
// PEC-D4: замок написан ДО починки и обязан падать на текущем коде — иначе он ничего не сторожит.
//
// Проверяет:
//   A. три правки одной ячейки через Enter БЕЗ ухода фокуса — в файле последнее значение;
//   B. правка уходом фокуса (контроль, работает и сегодня);
//   C. групповой шаг ▲ (контрольная группа PEC-D5 — он исправен, починка не должна его сломать);
//   D. серия 555→777→666→888→999 — файл не откатывает уже записанное значение (аномалия (b));
//   E. PEC-D6 — повторный Enter ТЕМ ЖЕ значением не создаёт лишнего шага журнала.
//
// Запуск: node src/scenario-point-edit-commit.ts [--headed]
import { readFile } from "node:fs/promises"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const SETTLE_MS = 1500

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) {
    failures += 1
  }
}

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Плавающие панели иначе перехватывают клики по тулбару (UF4.1).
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
  const page: Page = await context.newPage()
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))

  const fixture = sandbox.fixturePaths[0]
  /** Базовые частоты ПЕРВОГО голоса прямо из файла — единственная надёжная истина (PEC-D3). */
  const fileFreqs = async (): Promise<string[]> => {
    const xml = await readFile(fixture, "utf8")
    const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
    return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aMatch) => aMatch[1])
  }
  /** Ждём УСЛОВИЯ, а не времени (урок F-0001): файл догоняет — значит проверка честная. */
  const waitFileValue = async (aIndex: number, aValue: string, aTimeoutMs = 8000): Promise<string[]> => {
    const deadline = Date.now() + aTimeoutMs
    let freqs = await fileFreqs()
    while (Date.now() < deadline && freqs[aIndex] !== aValue) {
      await page.waitForTimeout(200)
      freqs = await fileFreqs()
    }
    return freqs
  }

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2500)
  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first().waitFor({ timeout: 10_000 })

  const cell = (aRow: string): Locator =>
    page.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()
  const rowCheckbox = (aRow: string): Locator =>
    page.locator(`tr:has(td[data-step-field="baseFreq"][data-step-row="${aRow}"]) .q-checkbox`).first()
  const journalRows = async (): Promise<number> =>
    page.locator(".undo-journal-panel__list .q-item").count()

  // Журнал открываем для проверки E (число шагов).
  await page.locator('button[aria-expanded]:has(i:text-is("history"))').first().click()
  await page.waitForTimeout(1000)

  // --- A. три правки одной ячейки через Enter, фокус НЕ покидает поле --------------------
  console.log("\n[A] три правки одной ячейки через Enter, не покидая поле")
  await cell("0:0").fill("420")
  await cell("0:0").press("Enter")
  let freqs = await waitFileValue(0, "420")
  check("первая правка через Enter дошла до файла", freqs[0] === "420", `в файле ${freqs.join(", ")}`)

  await cell("0:0").fill("310")
  await cell("0:0").press("Enter")
  freqs = await waitFileValue(0, "310")
  check("ВТОРАЯ правка через Enter дошла до файла", freqs[0] === "310", `в файле ${freqs.join(", ")} — правка повисла непринятой`)

  await cell("0:0").fill("250")
  await cell("0:0").press("Enter")
  freqs = await waitFileValue(0, "250")
  check("ТРЕТЬЯ правка через Enter дошла до файла", freqs[0] === "250", `в файле ${freqs.join(", ")}`)

  // --- B. контроль: правка уходом фокуса ------------------------------------------------
  console.log("\n[B] контроль — правка уходом фокуса (работает и до починки)")
  await cell("0:1").fill("505")
  await cell("0:2").click()
  freqs = await waitFileValue(1, "505")
  check("правка уходом фокуса дошла до файла", freqs[1] === "505", `в файле ${freqs.join(", ")}`)

  // --- C. контрольная группа: групповой шаг (PEC-D5) ------------------------------------
  console.log("\n[C] контрольная группа — групповой шаг ▲ (должен остаться исправным)")
  const beforeStep = await fileFreqs()
  await rowCheckbox("0:0").click()
  await page.waitForTimeout(300)
  const stepUp = page.locator("th:has(.point-table__stepper)").first().locator('button:has(i:text-is("keyboard_arrow_up"))')
  await stepUp.click()
  await page.waitForTimeout(SETTLE_MS)
  await stepUp.click()
  const expectedAfterStep = String(Math.round((Number(beforeStep[0]) + 0.2) * 1000) / 1000)
  freqs = await waitFileValue(0, expectedAfterStep)
  check("два клика группового шага дошли до файла", freqs[0] === expectedAfterStep, `в файле ${freqs[0]}, ожидалось ${expectedAfterStep}`)
  await rowCheckbox("0:0").click()
  await page.waitForTimeout(300)

  // --- D. запись не откатывает уже сохранённое значение (аномалия (b)) -------------------
  // Инвариант формулируется по ИСТОРИИ файла, а не по итогу: значение точки, однажды побывавшее в
  // файле, не имеет права вернуться туда после того, как его сменило другое. Именно так выглядела
  // аномалия: 0:1 прошла 555 → 777 → снова 555.
  console.log("\n[D] запись не воскрешает раннее значение точки")
  const series: readonly (readonly [string, string])[] = [
    ["0:1", "555"], ["0:1", "777"], ["0:2", "666"], ["0:2", "888"], ["0:1", "999"],
  ]
  const history: Record<number, string[]> = { 1: [], 2: [] }
  const noteFile = async (): Promise<void> => {
    const now = await fileFreqs()
    for (const index of [1, 2]) {
      const seen = history[index]
      if (seen[seen.length - 1] !== now[index]) {
        seen.push(now[index])
      }
    }
  }
  await noteFile()
  for (const [row, value] of series) {
    await cell(row).fill(value)
    await cell(row).press("Enter")
    await page.waitForTimeout(SETTLE_MS)
    await noteFile()
  }
  await cell("0:0").click()                    // общий уход фокуса — всё висящее обязано долететь
  await page.waitForTimeout(SETTLE_MS)
  await noteFile()
  freqs = await waitFileValue(1, "999")
  for (const index of [1, 2]) {
    const seen = history[index]
    const revisited = seen.filter((aValue, aAt) => seen.indexOf(aValue) !== aAt)
    check(`точка 0:${index}: файл не возвращался к уже смещённому значению`,
      revisited.length === 0,
      `история файла: ${seen.join(" → ")}`)
  }
  check("после серии правок точка 0:1 держит ПОСЛЕДНЕЕ значение", freqs[1] === "999", `в файле ${freqs.join(", ")}`)
  check("после серии правок точка 0:2 держит ПОСЛЕДНЕЕ значение", freqs[2] === "888", `в файле ${freqs.join(", ")}`)

  // --- E. повторный Enter тем же значением не плодит шагов (PEC-D6) ---------------------
  // Меряем ТОЛЬКО после того, как всё висящее долетело: иначе запоздалый шаг чужой правки
  // засчитается как лишний, и проверка будет падать по чужой вине.
  console.log("\n[E] повторный Enter ТЕМ ЖЕ значением не создаёт лишнего шага")
  await cell("0:0").click()
  await page.waitForTimeout(SETTLE_MS * 2)
  const settled = await fileFreqs()
  const rowsBefore = await journalRows()
  await cell("0:1").fill(settled[1])
  await cell("0:1").press("Enter")
  await page.waitForTimeout(SETTLE_MS)
  await cell("0:1").press("Enter")
  await page.waitForTimeout(SETTLE_MS)
  await cell("0:0").click()
  await page.waitForTimeout(SETTLE_MS * 2)
  const rowsAfter = await journalRows()
  check(`правка тем же значением (${settled[1]}) не добавила записей в журнал`, rowsAfter === rowsBefore, `было ${rowsBefore}, стало ${rowsAfter}`)

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
  console.log(`\nитоговый файл: ${(await fileFreqs()).join(", ")}`)
  // JPI3.1 (JPI-D4): общий оракул QA-I14 — точки упорядочены и не размножились. Стоит в КАЖДОМ
  // сценарии, а не только в своём: порча модели молчалива, и ловить её должен любой прогон.
  await checkInvariantIn(sandbox.fixturePaths[0], check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-point-edit-commit: OK" : `scenario-point-edit-commit: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
