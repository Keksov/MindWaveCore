// UF4.4 (UF-D11): сценарный слой — детерминированная проверка чек-листа приёмки фичи
// «групповой шаг» (docs/point-inspector-group-step, PGS3.1): отметить >=2 точки; ▲ в заголовке
// «Базовая частота» — +0.1 у всех отмеченных; Alt+клик — +1; ▼ — −0.1; снятая галочка исключает
// строку; один клик = один undo. Пункт чек-листа про «Автосохранение»/«Применить» устарел:
// JF3.4/JF3.5 удалили их — правка применяется сразу (проверять нечего).
// Запуск: node src/probe-f0004-mirror.ts [--headed]
import { readFile } from "node:fs/promises"
import { join } from "node:path"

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

  /** Третий канал: шаги, которые журнал реально записал (каталог проекта в песочнице). */
  const journalCommits = async (): Promise<void> => {
    const { readdir } = await import("node:fs/promises")
    const root = join(sandbox.sandboxDir, "localappdata", "KKSoundCore", "projects")
    for (const d of await readdir(root).catch(() => [] as string[])) {
      const raw = await readFile(join(root, d, "undo-log", "seg-00000001.jsonl"), "utf8").catch(() => "")
      if (raw === "") continue
      const lines = raw.split("\n").filter((aL) => aL.trim() !== "")
      console.log(`    шагов в журнале: ${lines.length}`)
      for (const [i, l] of lines.entries()) {
        // Вид и дельта лежат либо в payload.step, либо прямо в payload — читаем оба. На этом же
        // месте я уже ошибся дважды: парсер молча показывал нули там, где данные есть.
        const c = JSON.parse(l) as { type: string; payload?: Record<string, unknown> }
        const st = (c.payload?.step ?? c.payload) as
          { kind?: string; voices?: { voiceId?: number; points?: { id?: string }[] }[] } | undefined
        const perVoice = (st?.voices ?? []).map((v) => `голос ${v.voiceId}: ${v.points?.length ?? 0} т.`).join("; ")
        console.log(`      ${i}: ${c.type} kind=${st?.kind ?? "-"} ${perVoice === "" ? "(без точечной дельты)" : perVoice}`)
      }
    }
  }

  /** Второй канал: базовые частоты первого голоса из ФАЙЛА на диске. */
  const fileFreqs = async (): Promise<number[]> => {
    const xml = await readFile(sandbox.fixturePaths[0], "utf8")
    const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
    return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aM) => Number(aM[1]))
  }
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
    const ok = expected.every((aValue, aIndex) => aValue === null || now[aIndex] === aValue)
    check(
      `отмена ${i + 1} из 4`,
      ok,
      `ожидалось ${expected.map((aValue) => (aValue === null ? "*" : aValue)).join(", ")}, реально ${now.join(", ")}`,
    )
    // F-0004, шаг 1: в МОМЕНТ расхождения снимаем два остальных канала. T-03 видит только таблицу,
    // и по нему нельзя сказать, отстаёт показ или ошибается состояние. Досъём делается ТОЛЬКО при
    // падении, чтобы ничем не менять ход прогона в остальных случаях.
    if (!ok) {
      // Шаги журнала снимаются С ДИСКА, а не трассировкой: со включённым следом дефект перестаёт
      // воспроизводиться (3 прогона из 3 зелёные) — инструментовка меняет темп. Серверный журнал
      // пишется сам, наблюдение бесплатное.
      await journalCommits()
      const fileNow = await fileFreqs()
      await page.waitForTimeout(4000)
      const tableLater = await values()
      const fileLater = await fileFreqs()
      console.log(`  ДОСЪЁМ на отмене ${i + 1}:`)
      console.log(`    таблица сразу : ${now.join(", ")}`)
      console.log(`    файл сразу    : ${fileNow.join(", ")}`)
      console.log(`    таблица +4с   : ${tableLater.join(", ")}`)
      console.log(`    файл +4с      : ${fileLater.join(", ")}`)
      const want = expected.map((aV) => (aV === null ? "*" : aV)).join(", ")
      console.log(`    ждали         : ${want}`)
      console.log(`    ВЫВОД: таблица ${tableLater.every((aV, aI) => expected[aI] === null || aV === expected[aI]) ? "СОШЛАСЬ позже — отставание показа" : "НЕ сошлась даже позже"}`)
    }
  }
  check(
    "4 клика = 4 undo: все значения вернулись к начальным",
    now.every((aValue, aIndex) => aValue === initial[aIndex]),
    `ожидалось ${initial.join(", ")}, реально ${now.join(", ")}`,
  )
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
  // Урок ретракции: закрытие контекста обрывает незавершённый write-through. Даём ему покой.
  await page.waitForTimeout(4000)
  console.log(`  файл в покое: ${(await fileFreqs()).join(", ")}`)
  // F-0004, шаг 2: что записали ЧЕТЫРЕ КЛИКА — журнал append-only, отмены его не стирают, поэтому
  // читать можно в самом конце. Гипотеза: шаг ▼ покрывает не обе отмеченные строки, а одну.
  // Читаем ЗДЕСЬ, а не перед отменами: пауза перед ними гасит сам дефект (проверено — 3 из 3 зелёные).
  console.log("  --- что записали клики ---")
  await journalCommits()
  // JPI3.1 (JPI-D4): общий оракул QA-I14 — точки упорядочены и не размножились. Стоит в КАЖДОМ
  // сценарии, а не только в своём: порча модели молчалива, и ловить её должен любой прогон.
  await checkInvariantIn(sandbox.fixturePaths[0], check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "probe-f0004-mirror: OK" : `probe-f0004-mirror: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
