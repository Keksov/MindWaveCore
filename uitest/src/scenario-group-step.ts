// UF4.4 (UF-D11): сценарный слой — детерминированная проверка чек-листа приёмки фичи
// «групповой шаг» (docs/point-inspector-group-step, PGS3.1): отметить >=2 точки; ▲ в заголовке
// «Базовая частота» — +0.1 у всех отмеченных; Alt+клик — +1; ▼ — −0.1; снятая галочка исключает
// строку; один клик = один undo. Пункт чек-листа про «Автосохранение»/«Применить» устарел:
// JF3.4/JF3.5 удалили их — правка применяется сразу (проверять нечего).
// Запуск: node src/scenario-group-step.ts [--headed]
import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")

/** Ждём УСЛОВИЯ, а не времени. Применение правки асинхронно (журнал → модель → файл → таблица);
 *  фиксированная пауза давала ложные падения под нагрузкой — находка F-0001, отвергнута при
 *  триаже как дефект теста. Чувствительность сохранена: настоящая потеря шага даёт таймаут и FAIL. */
const WAIT_MS = 10_000

let failures = 0
function check(aName: string, aOk: boolean, aDetail = ""): void {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) {
    failures += 1
  }
}

const round3 = (aValue: number): number => Math.round(aValue * 1000) / 1000

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, sandbox.fixturePaths[0])
  await page.waitForTimeout(1500)

  // Таблица «Редактор трека» первой дорожки (тот же PointTableView, что и в панели «Параметры
  // точки»; групповой шаг живёт в общем компоненте).
  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row]').first().waitFor({ timeout: 10_000 })

  const ROWS = ["0:0", "0:1", "0:2"] as const
  const cell = (aRow: string): Locator =>
    page.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()
  const rowCheckbox = (aRow: string): Locator =>
    page.locator(`tr:has(td[data-step-field="baseFreq"][data-step-row="${aRow}"]) .q-checkbox`).first()
  // «Базовая частота» — первый столбец со степперами (PGS-D6: время степперов не имеет).
  const stepperHead = page.locator("th:has(.point-table__stepper)").first()
  const stepUp = stepperHead.locator('button:has(i:text-is("keyboard_arrow_up"))')
  const stepDown = stepperHead.locator('button:has(i:text-is("keyboard_arrow_down"))')

  const values = async (): Promise<number[]> => {
    const result: number[] = []
    for (const row of ROWS) {
      result.push(Number(await cell(row).inputValue()))
    }
    return result
  }
  /** Крутится, пока значения не станут ожидаемыми (null — «любое»), затем возвращает то, что есть. */
  const waitValues = async (aExpected: readonly (number | null)[]): Promise<number[]> => {
    const deadline = Date.now() + WAIT_MS
    let last = await values()
    while (Date.now() < deadline) {
      last = await values()
      if (aExpected.every((aValue, aIndex) => aValue === null || last[aIndex] === aValue)) {
        return last
      }
      await page.waitForTimeout(150)
    }
    return last
  }

  const initial = await values()
  console.log(`начальные значения ${ROWS.join(", ")}: ${initial.join(", ")}`)

  // Кнопки шага должны быть выключены, пока ничего не отмечено (:disable="!anyChecked").
  check("степпер выключен без отмеченных строк", await stepUp.isDisabled())

  // 1. Отмечаем две строки.
  await rowCheckbox(ROWS[0]).click()
  await rowCheckbox(ROWS[1]).click()
  await page.waitForTimeout(200)
  check("степпер включился после отметки", !(await stepUp.isDisabled()))

  // 2. ▲ — +0.1 у обеих отмеченных, третья не тронута.
  await stepUp.click()
  let now = await waitValues([round3(initial[0] + 0.1), round3(initial[1] + 0.1), initial[2]])
  check("▲: строка 0 +0.1", now[0] === round3(initial[0] + 0.1), `ожидалось ${round3(initial[0] + 0.1)}, реально ${now[0]}`)
  check("▲: строка 1 +0.1", now[1] === round3(initial[1] + 0.1), `ожидалось ${round3(initial[1] + 0.1)}, реально ${now[1]}`)
  check("▲: неотмеченная строка 2 не изменилась", now[2] === initial[2], `реально ${now[2]}`)

  // 3. Alt+▲ — крупный шаг +1.
  await stepUp.click({ modifiers: ["Alt"] })
  now = await waitValues([round3(initial[0] + 1.1), round3(initial[1] + 1.1), null])
  check("Alt+▲: строка 0 +1", now[0] === round3(initial[0] + 1.1), `реально ${now[0]}`)
  check("Alt+▲: строка 1 +1", now[1] === round3(initial[1] + 1.1), `реально ${now[1]}`)

  // 4. ▼ — −0.1.
  await stepDown.click()
  now = await waitValues([round3(initial[0] + 1.0), round3(initial[1] + 1.0), null])
  check("▼: строка 0 −0.1", now[0] === round3(initial[0] + 1.0), `реально ${now[0]}`)
  check("▼: строка 1 −0.1", now[1] === round3(initial[1] + 1.0), `реально ${now[1]}`)

  // 5. Снятая галочка исключает строку из шага.
  await rowCheckbox(ROWS[1]).click()
  await page.waitForTimeout(200)
  await stepUp.click()
  now = await waitValues([round3(initial[0] + 1.1), null, null])
  check("после снятия галочки: строка 0 шагнула", now[0] === round3(initial[0] + 1.1), `реально ${now[0]}`)
  check("после снятия галочки: строка 1 не тронута", now[1] === round3(initial[1] + 1.0), `реально ${now[1]}`)

  // 6. Один клик = один undo (QA-I04): 4 клика назад проходят ТЕ ЖЕ промежуточные состояния в
  // обратном порядке и возвращают все строки к начальным. Каждое состояние ждём отдельно —
  // иначе теряется различие «шаг не записался» и «отмена ещё не дорисовалась».
  const blur = () => page.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) {
      active.blur()
    }
  })
  const undoSteps: readonly (readonly (number | null)[])[] = [
    [round3(initial[0] + 1.0), round3(initial[1] + 1.0), null],
    [round3(initial[0] + 1.1), round3(initial[1] + 1.1), null],
    [round3(initial[0] + 0.1), round3(initial[1] + 0.1), null],
    [initial[0], initial[1], null],
  ]
  for (let i = 0; i < undoSteps.length; i += 1) {
    await blur()
    await page.keyboard.press("ControlOrMeta+z")
    now = await waitValues(undoSteps[i])
    const expected = undoSteps[i]
    check(
      `отмена ${i + 1} из 4`,
      expected.every((aValue, aIndex) => aValue === null || now[aIndex] === aValue),
      `ожидалось ${expected.map((aValue) => (aValue === null ? "*" : aValue)).join(", ")}, реально ${now.join(", ")}`,
    )
  }
  check(
    "4 клика = 4 undo: все значения вернулись к начальным",
    now.every((aValue, aIndex) => aValue === initial[aIndex]),
    `ожидалось ${initial.join(", ")}, реально ${now.join(", ")}`,
  )
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
  // JPI3.1 (JPI-D4): общий оракул QA-I14 — точки упорядочены и не размножились. Стоит в КАЖДОМ
  // сценарии, а не только в своём: порча модели молчалива, и ловить её должен любой прогон.
  await checkInvariantIn(sandbox.fixturePaths[0], check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-group-step: OK" : `scenario-group-step: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
