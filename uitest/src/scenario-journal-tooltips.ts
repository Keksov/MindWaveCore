// Замок QA-I42 (владелец 2026-08-20: «Любая операция, попадающая в журнал, должна иметь осмысленный
// тултип. Для операций над голосом название операции лучше переименовать из "Правка" в "Свойства
// голоса"»). Шаг VNC7.1 плана docs/voice-name-commit; вырос из приёмочной пробы требований 4 и 5
// (правило контура 7: приёмочная проба — это будущий тест).
//
// Делит требование с юнит-замком T-56 по границе «что каждый из них может доказать»:
//   * T-56 (юнит) — ИСЧЕРПЫВАЮЩЕ: ни один вид операции не остался без тултипа, у статичных есть
//     текст в обеих локалях, «дельтовые» и правда несут дельту. Экрана он не видит.
//   * этот сценарий — ЖИВОЙ ПУТЬ: тултип действительно доезжает до экрана при наведении, и в нём
//     стоят те значения, которые владелец только что набрал. Видит пять видов из восемнадцати —
//     столько операций умещается в один прогон.
//
// Блоки: [A] переименование голоса — титул «Свойства голоса» + «Название: "старое" → "новое"»;
// [B] «Моно» — та же строка титула, тултип «Моно: выкл → вкл»; [C] свойства расписания — тултип
// несёт набранное название (после SPC2.2 шаг один на фиксацию); [D] контроль — точечный шаг
// объясняется по-прежнему своей дельтой и НЕ несёт строк голоса.
//
// Ожидания — по условию, не по времени (F-0001): спутник «История трека» — удалённый источник и
// отстаёт от модели (память track-history-panel-lags-model), поэтому строки ждутся появлением.
//
// Запуск: node src/scenario-journal-tooltips.ts [--headed]   (раннер node, не bun)
// Порт: HK_UITEST_PORT (по умолчанию 3397 — свой, F-0001; 3393…3396 заняты T-52/T-53/T-54/T-55).
import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const PORT = uitestPort(3397)
const headed = process.argv.includes("--headed")

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

/** Ждёт условия (максимум aTimeoutMs) и возвращает последнее прочитанное значение. */
const pollUntil = async <T>(aRead: () => Promise<T>, aOk: (aV: T) => boolean, aTimeoutMs = 15_000): Promise<T> => {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const value = await aRead()
    if (aOk(value) || Date.now() >= deadline) return value
    await sleep(200)
  }
}

const sandbox = await startSandboxServer({ port: PORT })
const browser = await chromium.launch({ headless: !headed })
const pageErrors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript((aKeyPrefix: string) => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 180, w: 800, h: 780 },
      "track-history": { x: 830, y: 60, w: 400, h: 440 },
      // Блок [C] читает ГЛАВНЫЙ журнал: спутник трека — это главный журнал, отфильтрованный на
      // голоса трека (filterStepsForVoices), а шаг свойств расписания голосов не трогает и в
      // спутнике не появляется вовсе. Заодно оба места рендера тултипа оказываются под замком.
      "undo-journal": { x: 830, y: 510, w: 400, h: 450 },
      "schedule-props": { x: 1250, y: 180, w: 400, h: 560 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-mode`, "floating")
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-float`, JSON.stringify(rect))
    }
  }, viewKeyPrefix())
  const page: Page = await context.newPage()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  page.on("console", (aM) => {
    if (aM.type() === "error" && !aM.text().startsWith("Failed to load resource")) pageErrors.push(aM.text())
  })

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
  const monoToggle = firstBody.locator('.q-toggle:has-text("Моно")')
  const baseCell = view.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await baseCell.waitFor({ timeout: 10_000 })

  // Спутник трека (блоки [A],[B],[D]) и главный «Журнал операций» (блок [C]) — в DOM ДВЕ панели
  // журнала, обе оборачивают одну форму, поэтому скоуп обязателен (урок T-08).
  const historyBody = page.locator(".track-history-dialog__body")
  const journalRows = historyBody.locator(".undo-journal-panel__list .q-item")
  const rowsWith = (aText: string): Locator => journalRows.filter({ hasText: aText })
  // Спутник — ТОЖЕ panel-window с той же формой внутри, поэтому главный журнал адресуется
  // исключением спутника, а не «первым подходящим» (на этом сценарий уже один раз обманулся).
  const mainJournal = page.locator(".panel-window:has(.undo-journal-panel):not(:has(.track-history-dialog__body))")
  const journalToggle = page.locator('button[aria-expanded]:has(i:text-is("history"))').first()
  // Кнопка — переключатель: если панель уже открыта, клик её закрыл бы. Открываем по СОСТОЯНИЮ.
  if ((await mainJournal.count()) === 0) {
    await journalToggle.click({ timeout: 15_000 })
    await pollUntil(async () => await mainJournal.count(), (aN) => aN > 0)
  }
  check("главный «Журнал операций» открыт (в нём живут шаги документа)", (await mainJournal.count()) > 0)
  const mainRowsWith = (aText: string): Locator =>
    mainJournal.locator(".undo-journal-panel__list .q-item").filter({ hasText: aText })
  /** Текст тултипа наведённой строки; курсор сперва уводится, чтобы не читать предыдущий. */
  const tipOf = async (aRow: Locator): Promise<string> => {
    await page.mouse.move(5, 5)
    await pollUntil(async () => await page.locator(".undo-journal-panel__tip-head").count(), (aN) => aN === 0, 3000)
    await aRow.hover()
    const heads = page.locator(".undo-journal-panel__tip-head")
    await pollUntil(async () => await heads.count(), (aN) => aN > 0, 5000)
    return (await heads.allInnerTexts()).join(" | ")
  }

  // Контрольный точечный шаг — он же материал блока [D].
  const editedBase = String(Number(await baseCell.inputValue()) + 5)
  await baseCell.fill(editedBase)
  await baseCell.press("Enter")

  // --- [A] переименование голоса -----------------------------------------------------------------
  console.log("\n[A] переименование голоса: титул «Свойства голоса» + «Название: старое → новое»")
  const origName = await nameInput.inputValue()
  const newName = "имя из замка"
  await nameInput.click()
  await nameInput.fill(newName)
  await page.keyboard.press("Enter")

  const renameRow = rowsWith(newName).first()
  const renameSeen = await pollUntil(async () => await renameRow.count(), (aN) => aN > 0)
  check("строка переименования появилась в журнале", renameSeen > 0)
  const renameTitle = (await renameRow.innerText().catch(() => "")).replace(/\s+/gu, " ").trim()
  check(
    "операция над голосом титулуется «Свойства голоса», а не общей «Правкой»",
    renameTitle.includes("Свойства голоса"),
    `строка=«${renameTitle}»`,
  )
  const renameTip = await tipOf(renameRow)
  check(
    "тултип переименования несёт СТАРОЕ и НОВОЕ имя",
    renameTip.includes("Название") && renameTip.includes(origName) && renameTip.includes(newName),
    `тултип=«${renameTip}», ожидались «${origName}» и «${newName}»`,
  )

  // --- [B] «Моно» --------------------------------------------------------------------------------
  console.log("\n[B] тумблер «Моно»: тултип «Моно: выкл → вкл»")
  const voiceRows = rowsWith("Свойства голоса")
  const voiceRowsBefore = await voiceRows.count()
  await monoToggle.click()
  const voiceRowsAfter = await pollUntil(async () => await voiceRows.count(), (aN) => aN > voiceRowsBefore)
  check("строка «Моно» появилась в журнале", voiceRowsAfter > voiceRowsBefore, `строк голоса: ${voiceRowsBefore} → ${voiceRowsAfter}`)
  const monoTip = await tipOf(voiceRows.first()) // сортировка «новые сверху»: mono свежее переименования
  check(
    "тултип «Моно» показывает переключение, а не пустоту",
    monoTip.includes("Моно") && monoTip.includes("вкл"),
    `тултип=«${monoTip}»`,
  )

  // --- [C] свойства расписания -------------------------------------------------------------------
  console.log("\n[C] свойства расписания: тултип несёт набранное название")
  // NP3.5 (NP-D10): у КНОПКИ подпись теперь audio.projectPropsTitle «Свойства проекта». Ярлык
  // ВИДА ШАГА журнала (audio.undoKind_schedule-props) при этом остался «Свойства расписания» —
  // им ниже и ищется строка, и переименовывать его владелец не просил.
  await page.locator('button[aria-label="Свойства проекта"]').first().click({ timeout: 15_000 })
  const propsPanel = page.locator(".panel-window:has(.schedule-props__body)")
  await propsPanel.waitFor({ timeout: 15_000 })
  const titleInput = propsPanel.locator('label:has-text("Название") input').first()
  await titleInput.waitFor({ timeout: 10_000 })
  const origTitle = await titleInput.inputValue()
  const newTitle = "название из замка"
  await titleInput.click()
  await titleInput.fill(newTitle)
  await titleInput.press("Enter")

  /** Что журнал показывает сейчас — деталь для падений: «строки нет» без списка не диагностируется. */
  const dumpRows = async (aScope: Locator): Promise<string> =>
    (await aScope.locator(".undo-journal-panel__list .q-item").allInnerTexts().catch(() => []))
      .map((aT) => aT.replace(/\s+/gu, " ").trim()).join(" || ")

  const propsRow = mainRowsWith("Свойства расписания").first()
  const propsSeen = await pollUntil(async () => await propsRow.count(), (aN) => aN > 0)
  check(
    "строка свойств расписания появилась в журнале",
    propsSeen > 0,
    propsSeen > 0 ? "" : `поле=«${await titleInput.inputValue()}»; главный журнал: ${await dumpRows(mainJournal)}`,
  )
  const propsTip = await tipOf(propsRow)
  check(
    "тултип свойств расписания несёт старое и новое значение поля",
    propsTip.includes(newTitle) && propsTip.includes(origTitle),
    `тултип=«${propsTip}», ожидались «${origTitle}» и «${newTitle}»`,
  )

  // --- [D] контроль: точечный шаг объясняется своей дельтой --------------------------------------
  console.log("\n[D] контроль: точечный шаг объясняется дельтой и не несёт строк голоса")
  // «Правка точ» ловит и единственное, и множественное число («Правка точек»: правка 0:0 на
  // цикличном расписании зеркалит точку замыкания), но не общую «Правку».
  const pointRow = rowsWith("Правка точ").first()
  const pointSeen = await pollUntil(async () => await pointRow.count(), (aN) => aN > 0)
  check("строка правки точки на месте", pointSeen > 0)
  const pointTip = await tipOf(pointRow)
  check(
    "точечный тултип не пуст и не подмешал строки голоса",
    pointTip.length > 0 && !pointTip.includes("Название") && !pointTip.includes("Моно"),
    `тултип=«${pointTip}»`,
  )

  check("ошибок страницы нет (QA-I13)", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
} catch (error) {
  console.error(`СЦЕНАРИЙ СЛОМАЛСЯ (отказ харнеса): ${String(error)}`)
  failures += 1
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "\nscenario-journal-tooltips: OK" : `\nscenario-journal-tooltips: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
