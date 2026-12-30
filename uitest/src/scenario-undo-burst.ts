// T-15 — приёмка undo-save-race (USR4.1) как постоянный замок, по прямому указанию владельца
// (2026-08-06): «сценарий, который будет делать ровно то, о чём ты просишь меня через UI … возможно,
// имеет смысл добавить fuzz в рамках этого теста».
//
// Часть A — дословно живой чек-лист приёмки: групповой шаг степперами (▲, Alt+▲, ▼, снятая галочка,
// ▲), затем отмены ПОДРЯД, БЕЗ ПАУЗ — ровно окно гонки F-0004: перезагрузка собственного сохранения
// прилетает, когда курсор уже сдвинут. Потом так же подряд — повторы.
//
// Часть B — сеяный фазз по ТОМУ ЖЕ жестовому алфавиту (степперы, галочки, пачки отмен/повторов со
// случайными микропаузами). Оракулы сознательно НЕ переизобретают логику шага (память
// call-the-real-function-in-probes), а держат то, что обязано быть истинным при ЛЮБОЙ
// последовательности:
//   СХОДИМОСТЬ — в покое файл на диске равен таблице (write-through, QA-I03): ровно тот класс
//     расхождений «состояние против файла», которым были F-0002 и F-0004;
//   QA-I14 — точки упорядочены, их число не меняется (оракул общий, с поправкой на цикличность);
//   ВОЗВРАТ — отмена «до упора» возвращает исходные значения (QA-I04), и файл следом;
//   и ошибок страницы нет (QA-I13).
//
// Запуск: node src/scenario-undo-burst.ts [--seed=N] [--actions=N] [--headed]
//
// ПРО SEED, ЧЕСТНО. Он задаёт последовательность генератора, но НЕ гарантирует повтор прогона:
// часть решений читает состояние UI (выключен ли степпер, отцепилась ли строка под курсором), а оно
// зависит от темпа — и ветка меняет дальнейший расход генератора. Измерено: один и тот же seed дал
// две разные последовательности. Поэтому seed — точка отсчёта, а воспроизводимость держится на
// ПОЛНОМ ЖУРНАЛЕ ЖЕСТОВ, который печатается в конце ЛЮБОГО прогона: по нему падение
// восстанавливается руками. Делать фазз детерминированным «через силу» (фиксировать ветки) значит
// перестать проверять то, ради чего он нужен.
import { readFile } from "node:fs/promises"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn, countsOf } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const arg = (aName: string, aFallback: number): number => {
  const found = process.argv.find((aA) => aA.startsWith(`--${aName}=`))
  return found === undefined ? aFallback : Number(found.split("=")[1])
}
const SEED = arg("seed", 20260806)
const ACTIONS = arg("actions", 36)
const WAIT_MS = 12_000

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const round3 = (aValue: number): number => Math.round(aValue * 1000) / 1000

/** mulberry32 — воспроизводимость важнее качества распределения (как в probe-f0003-repro). */
const makeRng = (aSeed: number): (() => number) => {
  let s = aSeed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rng = makeRng(SEED)
const pick = <T>(aItems: readonly T[]): T => aItems[Math.floor(rng() * aItems.length)]!

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

try {
  const page: Page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(1500)
  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row]').first().waitFor({ timeout: 10_000 })

  const ROWS = ["0:0", "0:1", "0:2"] as const
  const cell = (aRow: string): Locator =>
    page.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()
  const rowCheckbox = (aRow: string): Locator =>
    page.locator(`tr:has(td[data-step-field="baseFreq"][data-step-row="${aRow}"]) .q-checkbox`).first()
  const stepperHead = page.locator("th:has(.point-table__stepper)").first()
  const stepUp = stepperHead.locator('button:has(i:text-is("keyboard_arrow_up"))')
  const stepDown = stepperHead.locator('button:has(i:text-is("keyboard_arrow_down"))')

  // Строки таблицы живые: фазз способен довести UI до состояния, где нужной строки нет (панель
  // перерисовалась, редактор закрылся). Для сценария это НАБЛЮДЕНИЕ, а не авария: возвращаем NaN,
  // и проверка честно скажет «таблица недоступна» вместо сырого исключения Playwright.
  const tableVals = async (): Promise<number[]> => {
    const out: number[] = []
    for (const r of ROWS) {
      const raw = await cell(r).inputValue({ timeout: 2500 }).catch(() => "")
      out.push(raw === "" ? Number.NaN : Number(raw))
    }
    return out
  }
  const tableAlive = (aVals: readonly number[]): boolean => aVals.every((aV) => Number.isFinite(aV))
  /** Первые три точки голоса 0 из ФАЙЛА — то, что write-through довёз до диска. */
  const fileVals = async (): Promise<number[]> => {
    const xml = await readFile(fixture, "utf8")
    const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
    return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].slice(0, 3).map((aM) => Number(aM[1]))
  }
  const waitCond = async (aCond: () => Promise<boolean>, aMs = WAIT_MS): Promise<boolean> => {
    const deadline = Date.now() + aMs
    while (Date.now() < deadline) {
      if (await aCond()) return true
      await page.waitForTimeout(150)
    }
    return aCond()
  }
  const waitTable = async (aExpected: readonly (number | null)[]): Promise<number[]> => {
    await waitCond(async () => {
      const now = await tableVals()
      return aExpected.every((aV, aI) => aV === null || now[aI] === aV)
    })
    return tableVals()
  }
  /** Оракул сходимости: в покое файл обязан догнать таблицу (QA-I03). */
  const convergence = async (aLabel: string): Promise<void> => {
    let t: number[] = []
    let f: number[] = []
    const ok = await waitCond(async () => {
      t = await tableVals()
      f = await fileVals()
      return tableAlive(t) && t.length === f.length && t.every((aV, aI) => Math.abs(aV - f[aI]!) < 1e-9)
    })
    check(aLabel, ok, tableAlive(t)
      ? `таблица ${t.join(", ")}; файл ${f.join(", ")}`
      : `таблица недоступна (строки нет в DOM); файл ${f.join(", ")}`)
  }
  const blur = (): Promise<void> => page.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  /** Пачка нажатий ПОДРЯД — намеренно без ожиданий между ними: это и есть окно гонки. */
  const burst = async (aKey: string, aCount: number): Promise<void> => {
    await blur()
    for (let i = 0; i < aCount; i += 1) {
      await page.keyboard.press(aKey)
      await page.waitForTimeout(40) // темп быстрых пальцев, не темп теста
    }
  }

  const initial = await tableVals()
  const baseline = await countsOf(fixture)
  info(`seed=${SEED}, жестов фазза=${ACTIONS}; начальные значения: ${initial.join(", ")}`)

  // ================= Часть A: живой чек-лист приёмки, дословно =================
  console.log("\n[A] групповой шаг и отмены ПОДРЯД (чек-лист USR4.1)")
  await rowCheckbox(ROWS[0]).click()
  await rowCheckbox(ROWS[1]).click()
  await page.waitForTimeout(200)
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
  info(`после четырёх кликов: ${(await tableVals()).join(", ")}`)

  await burst("ControlOrMeta+z", 4) // отмены подряд, без пауз — окно F-0004
  const afterUndo = await waitTable([initial[0]!, initial[1]!, initial[2]!])
  check("A: 4 отмены подряд вернули таблицу к исходным", afterUndo.join(",") === initial.join(","),
    `ожидалось ${initial.join(", ")}, реально ${afterUndo.join(", ")}`)
  await convergence("A: файл сошёлся с таблицей после отмен подряд (QA-I03)")
  await checkInvariantIn(fixture, check, baseline, "A: точки целы после отмен подряд (QA-I14)")

  await burst("ControlOrMeta+y", 4) // и повторы так же, подряд
  const afterRedo = await waitTable([round3(initial[0]! + 1.1), round3(initial[1]! + 1.0), null])
  check("A: 4 повтора подряд вернули вершину линии",
    afterRedo[0] === round3(initial[0]! + 1.1) && afterRedo[1] === round3(initial[1]! + 1.0),
    `реально ${afterRedo.join(", ")}`)
  await convergence("A: файл сошёлся после повторов подряд")
  await burst("ControlOrMeta+z", 4) // назад к исходным — часть B стартует с чистого листа
  await waitTable([initial[0]!, initial[1]!, initial[2]!])
  await convergence("A: возврат к исходным перед фаззом")

  // ================= Часть B: сеяный фазз по тому же алфавиту =================
  console.log("\n[B] фазз: степперы, галочки, пачки отмен/повторов со случайными микропаузами")
  // Фазз кликает по ЖИВОЙ таблице: пачка отмен перестраивает буфер строк, и цель клика может
  // отцепиться от DOM прямо под курсором. Для робота это не авария, а несостоявшийся жест —
  // человек просто кликнул бы ещё раз. Короткий таймаут, промах глотается и логируется.
  const tryClick = async (aTarget: Locator, aOptions: Parameters<Locator["click"]>[0] = {}): Promise<boolean> => {
    try {
      await aTarget.click({ ...aOptions, timeout: 2500 })
      return true
    } catch {
      return false
    }
  }
  const actionsLog: string[] = []
  for (let i = 1; i <= ACTIONS; i += 1) {
    const kind = pick(["step", "step", "step", "toggle", "undoBurst", "undoBurst", "redoBurst", "pause"] as const)
    let label = kind as string
    if (kind === "step") {
      const button = rng() < 0.5 ? stepUp : stepDown
      const alt = rng() < 0.3
      const disabled = await button.isDisabled().catch(() => true)
      if (disabled) {
        // Ни одной отмеченной строки — степпер честно выключен; жест превращается в отметку.
        const ok = await tryClick(rowCheckbox(pick(ROWS)))
        label = ok ? "toggle (степпер был выключен)" : "toggle (промах — цель перерисовалась)"
      } else {
        const ok = await tryClick(button, alt ? { modifiers: ["Alt"] } : {})
        label = ok ? `${button === stepUp ? "▲" : "▼"}${alt ? " (Alt)" : ""}` : "step (промах)"
      }
    } else if (kind === "toggle") {
      const ok = await tryClick(rowCheckbox(pick(ROWS)))
      if (!ok) label = "toggle (промах — цель перерисовалась)"
    } else if (kind === "undoBurst") {
      const n = 1 + Math.floor(rng() * 4)
      await burst("ControlOrMeta+z", n)
      label = `undo x${n} подряд`
    } else if (kind === "redoBurst") {
      const n = 1 + Math.floor(rng() * 3)
      await burst("ControlOrMeta+y", n)
      label = `redo x${n} подряд`
    } else {
      await page.waitForTimeout(100 + Math.floor(rng() * 400))
    }
    actionsLog.push(label)
    await page.waitForTimeout(30 + Math.floor(rng() * 220)) // сеяная микропауза — гуляем по окну гонки
    // Пачка отмен перестраивает таблицу целиком, и на время перерисовки строк в DOM нет. Это
    // ПЕРЕХОДНОЕ состояние: ждём возвращения, прежде чем судить о сходимости, иначе оракул ругается
    // на отсутствие таблицы вместо расхождения значений.
    if (!tableAlive(await tableVals())) {
      let back = await waitCond(async () => tableAlive(await tableVals()), 4000)
      if (!back) {
        // ИЗМЕРЕНО: слепые клики фазза способны ЗАКРЫТЬ редактор трека (кнопка edit_note —
        // переключатель), и тогда строк нет уже не «пока перерисовывается», а совсем. Это не дефект
        // программы, а следствие того, что робот кликает вслепую: открываем заново и продолжаем.
        // Ошибок страницы при этом нет — проверено, канал pageerror чист.
        await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 4000 }).catch(() => undefined)
        back = await waitCond(async () => tableAlive(await tableVals()), 8000)
        actionsLog.push("(редактор трека переоткрыт)")
      }
      check(`B: таблица доступна после жеста ${i}`, back, `жест: ${label}`)
    }

    // Каждые 6 жестов — точка покоя: сходимость файла и целостность точек.
    if (i % 6 === 0) {
      await convergence(`B: сходимость после жеста ${i}`)
      await checkInvariantIn(fixture, check, baseline, `B: точки целы после жеста ${i} (QA-I14)`)
    }
  }

  // Возврат «до упора»: отмены пачками, пока таблица не перестанет меняться.
  console.log("\n[B] отмена до упора и сверка с исходным состоянием")
  let last = (await tableVals()).join(",")
  for (let i = 0; i < Math.ceil(ACTIONS / 2) + 6; i += 1) {
    await burst("ControlOrMeta+z", 4)
    await page.waitForTimeout(400)
    const now = (await tableVals()).join(",")
    if (now === last && now === initial.join(",")) break
    last = now
  }
  const finalTable = await waitTable([initial[0]!, initial[1]!, initial[2]!])
  check("B: отмена до упора вернула исходные значения (QA-I04)",
    finalTable.join(",") === initial.join(","),
    `ожидалось ${initial.join(", ")}, реально ${finalTable.join(", ")}; жесты: ${actionsLog.join(" | ")}`)
  await convergence("B: файл сошёлся с исходным состоянием")
  await checkInvariantIn(fixture, check, baseline, "B: точки целы в конце (QA-I14)")
  check("ошибок страницы нет за весь прогон", pageErrors.length === 0, pageErrors.join(" | "))
  // Журнал жестов печатается ВСЕГДА, а не только при падении: seed прогон не воспроизводит (см.
  // шапку), и без этого списка упавший ночной прогон нечем было бы повторить.
  console.log(`\nжесты фазза (seed=${SEED}):`)
  actionsLog.forEach((aLabel, aI) => console.log(`  ${String(aI + 1).padStart(2)}. ${aLabel}`))
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-undo-burst: OK" : `scenario-undo-burst: ${failures} FAILURES (seed=${SEED})`)
process.exit(failures === 0 ? 0 : 1)
