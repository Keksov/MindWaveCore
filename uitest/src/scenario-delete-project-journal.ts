// F-0013 (владелец, 2026-08-10): «через меню настройки удалить проект и кеш … кстати, в UI после
// этого журнал продолжает отображаться … подвинуть точку и быстро выйти … открыть файл — точка
// передвинута правильно, но журнал пуст».
//
// Сценарий проходит ЭТОТ жест целиком, настоящими кликами по настоящему UI, и смотрит на три
// стороны сразу: что показывает панель журнала, что лежит в логе на диске и что осталось после
// перезапуска клиента. Быстрый выход воспроизводится ЗАКРЫТИЕМ КОНТЕКСТА браузера (как T-16), а не
// паузой: окно «журнал долетел, файл нет» должно создаваться конструкцией.
//
// editor-tabs ET-D26 (слово владельца 2026-10-28: «Вкладка закрывается»): удаление проекта ОТКРЫТОГО файла
// закрывает его вкладку (ET-D15). Правка «после удаления» поэтому идёт в ПОВТОРНО ОТКРЫТЫЙ файл: F-0013 —
// «сессия не остаётся без журнала» — стережётся на повторном открытии (шаг 2б).
//
// Запуск: node src/scenario-delete-project-journal.ts [--headed]
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn, countsOf } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"
import { withdrawSandboxDirEnv } from "./uitest-env.ts"
import { projectsRootOf } from "./project-dir.ts"

const headed = process.argv.includes("--headed")
/** Пауза между правкой и закрытием окна. 0 = «быстро закрываю программу» из отчёта владельца. */
const closeAfterMs = Number(process.argv.find((a) => a.startsWith("--close-after="))?.slice("--close-after=".length) ?? 2500)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

// Этот сценарий УДАЛЯЕТ ПРОЕКТ — в этом его предмет (F-0013). На корпусе он уносит накопленную
// дистанцию и оставляет файл вне посева, а откат корпуса, отматывающий файл по журналу, после этого
// не сходится ни у него, ни у всех следующих тестов — так и случилось 2026-08-12. Основную защиту
// держит раннер (`corpusSafe: false` в tests.json), здесь — вторая: запуск руками с выставленной
// HK_SANDBOX_DIR не должен обходить её.
if (withdrawSandboxDirEnv()) {
  console.log("[сценарий] снимаю HK_SANDBOX_DIR: сценарий удаляет проект, корпус ему давать нельзя")
}

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

/** Серверная сторона журнала — те же эндпоинты, что у клиента. */
const projectId = async (): Promise<string | null> => {
  const res = await fetch(`${sandbox.baseUrl}/api/projects/open`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: fixture }),
  })
  return res.ok ? ((await res.json()) as { id: string }).id : null
}
const chainOf = async (aId: string): Promise<{ commits: number; deltas: number; main: string | null }> => {
  const res = await fetch(`${sandbox.baseUrl}/api/projects/undo-log?id=${encodeURIComponent(aId)}&from=main`)
  if (!res.ok) return { commits: 0, deltas: 0, main: null }
  const data = (await res.json()) as { commits: { type: string }[]; refs: { main: string | null } }
  return { commits: data.commits.length, deltas: data.commits.filter((c) => c.type === "delta").length, main: data.refs.main }
}
/** Журнал ГЛАЗАМИ ВЛАДЕЛЬЦА: что реально лежит на диске, без единого запроса к серверу. */
const diskJournal = async (): Promise<{ projects: number; deltas: number; quarantined: string[] }> => {
  const root = projectsRootOf(sandbox.sandboxDir)
  const dirs = await readdir(root).catch(() => [] as string[])
  let deltas = 0
  const quarantined: string[] = []
  for (const dir of dirs) {
    for (const name of await readdir(join(root, dir, "undo-log")).catch(() => [] as string[])) {
      if (name.includes(".broken")) quarantined.push(`${dir}/${name}`)
      if (!name.endsWith(".jsonl")) continue
      const text = await readFile(join(root, dir, "undo-log", name), "utf8").catch(() => "")
      for (const line of text.split("\n")) {
        if (line.trim() !== "" && (JSON.parse(line) as { type?: string }).type === "delta") deltas += 1
      }
    }
  }
  return { projects: dirs.length, deltas, quarantined }
}

const cellValue = async (aPage: import("playwright").Page): Promise<string> =>
  aPage.locator('td[data-step-field="baseFreq"][data-step-row="0:1"] input').first().inputValue()

const baseline = await countsOf(fixture)
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const page = await context.newPage()
  const warnings: string[] = []
  page.on("console", (aMessage) => {
    if (aMessage.type() === "warning" || aMessage.type() === "error") warnings.push(aMessage.text())
  })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2000)

  // ---------- 1. Правки: журнал наполняется ----------
  console.log("\n[1] правки — журнал наполняется")
  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row="0:1"] input').first().waitFor({ timeout: 15_000 })
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:1"] input').first()
  for (const value of ["301", "302"]) {
    await cell.fill(value)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.waitForTimeout(1500)
  }
  const id = await projectId()
  check("1: проект открыт", id !== null, String(id))
  const before = id === null ? null : await chainOf(id)
  info(`цепочка до удаления: коммитов ${before?.commits}, дельт ${before?.deltas}`)
  check("1: журнал на сервере наполнен (премиса)", (before?.deltas ?? 0) >= 2, JSON.stringify(before))

  // ---------- 2. Удаление проекта ЧЕРЕЗ UI — жест владельца ----------
  console.log("\n[2] Меню → Настройки → «Проекты» → удалить проект")
  await page.locator('button[aria-expanded]:has(i:text-is("history"))').first().click().catch(() => undefined)
  await page.waitForTimeout(600)
  const journalRowsBefore = await page.locator(".undo-journal-panel__list .q-item").count()
  info(`строк в панели журнала до удаления: ${journalRowsBefore}`)

  // Меню приложения → Настройки (пункт открывает диалог с подсистемами; «Проекты» — первая).
  await page.locator('button:has-text("Меню"), .q-btn:has-text("Меню")').first().click().catch(() => undefined)
  await page.waitForTimeout(500)
  await page.locator('.q-item:has-text("Настройки"), .q-menu :text("Настройки")').first().click().catch(() => undefined)
  await page.waitForTimeout(1200)
  const deleteBtn = page.locator('button[aria-label="Удалить проект"]').first()
  const canDelete = (await deleteBtn.count()) > 0
  check("2: в настройках есть кнопка «Удалить проект» (премиса)", canDelete)
  if (canDelete) {
    await deleteBtn.click()
    await page.waitForTimeout(600)
    // Подтверждение Quasar-диалога.
    await page.locator('.q-dialog button:has-text("OK"), .q-dialog button:has-text("Ок"), .q-dialog .q-btn--flat').last().click().catch(() => undefined)
    await page.waitForTimeout(2000)
  }
  // Закрыть диалог настроек.
  await page.keyboard.press("Escape")
  await page.waitForTimeout(800)

  const afterDelete = id === null ? null : await chainOf(id)
  info(`цепочка после удаления: коммитов ${afterDelete?.commits}, дельт ${afterDelete?.deltas}`)
  const journalRowsAfter = await page.locator(".undo-journal-panel__list .q-item").count()
  const editRowsAfter = await page.locator('.undo-journal-panel__list .q-item:has-text("Правка")').count()
  info(`строк в панели журнала после удаления: ${journalRowsAfter} (из них правок: ${editRowsAfter})`)

  // Требование владельца (2026-08-10): удаление проекта у ОТКРЫТОГО файла уносит и текущую историю
  // — предупредив об этом заранее. Значит панель обязана очиститься сразу, а не показывать строки,
  // за которыми уже ничего нет.
  check("после удаления проекта история сессии убрана из панели", editRowsAfter === 0,
    `строк-правок осталось ${editRowsAfter} из ${journalRowsBefore} до удаления`)

  // ---------- 2б. Вкладка удалённого проекта закрыта (ET-D15), файл открывают снова (ET-D26) ----------
  console.log("\n[2б] удаление проекта закрыло вкладку файла; файл открывают снова")
  const pathKeyOf = (aPath: string): string => aPath.replace(/\\/g, "/").toLowerCase()
  const tabsAfterDelete = await page.$$eval("[data-editor-tab]", (aEls) => aEls.map((aEl) => aEl.getAttribute("data-tab-path") ?? ""))
  check("2б: вкладки файла удалённого проекта больше нет (ET-D15)",
    !tabsAfterDelete.some((aPath) => pathKeyOf(aPath) === pathKeyOf(fixture)), JSON.stringify(tabsAfterDelete))
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2000)
  if (!(await cell.isVisible().catch(() => false))) {
    await page.locator('button:has(i:text-is("edit_note"))').first().click()
  }
  await cell.waitFor({ timeout: 15_000 })

  // ---------- 3. Правка ПОСЛЕ удаления ----------
  console.log("\n[3] правка после удаления проекта (в повторно открытом файле)")
  const valueAfterDelete = "303"
  await cell.fill(valueAfterDelete)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  info(`пауза перед закрытием: ${closeAfterMs} мс`)
  await page.waitForTimeout(closeAfterMs)

  // ---------- 3-бис. Выход через меню ОБЯЗАН дождаться записи ----------
  // Требование владельца (F-0014): «если в момент закрытия программы не закончилась запись журнала
  // на диск, то надо дождаться окончания записи и только потом выйти». Проверяем это буквально:
  // подменяем __appcoreExit (в проде его ставит AppCore) на отметку времени, жмём Меню → Выход и
  // смотрим, что было на ДИСКЕ к моменту, когда программа собралась гаснуть.
  console.log("\n[3-бис] Меню → Выход: к моменту выхода журнал уже на диске?")
  // Окно ожидания создаётся КОНСТРУКЦИЕЙ, а не темпом (урок T-16): запись журнала намеренно
  // задерживается на 2 секунды, и мы смотрим, ждал ли её выход. Без починки выход гасил окно
  // мгновенно, и на диске не оставалось ничего — ровно то, что описал владелец.
  const APPEND_STALL_MS = 2000
  await page.route("**/api/projects/undo-log/append", async (aRoute) => {
    await new Promise((aResolve) => setTimeout(aResolve, APPEND_STALL_MS))
    await aRoute.continue()
  })
  await page.evaluate(() => {
    ;(window as unknown as { __appcoreExit?: () => void; __exitAt?: number }).__appcoreExit = () => {
      ;(window as unknown as { __exitAt?: number }).__exitAt = Date.now()
    }
  })
  // Ещё одна правка — теперь её запись гарантированно «в полёте».
  const lastValue = "304"
  await cell.fill(lastValue)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  // Зовём ИМЕННО тот хук, который теперь зовёт AppCore, получив WM_CLOSE от крестика (Alt+F4 и
  // системное меню приходят туда же). Владелец: «крестик это самое главное» — значит и проверять
  // надо путь крестика, а не только пункт меню.
  const hookPresent = await page.evaluate(
    () => typeof (window as unknown as { __appcoreRequestExit?: () => void }).__appcoreRequestExit === "function",
  )
  check("страница отвечает на запрос закрытия от AppCore (window.__appcoreRequestExit)", hookPresent)
  const clickedAt = Date.now()
  await page.evaluate(() => (window as unknown as { __appcoreRequestExit?: () => void }).__appcoreRequestExit?.())
  const exitFired = await page
    .waitForFunction(() => (window as unknown as { __exitAt?: number }).__exitAt !== undefined, undefined, { timeout: 20_000 })
    .then(() => true, () => false)
  const waitedMs = Date.now() - clickedAt
  const atExit = await diskJournal()
  info(`выход сработал через ${waitedMs} мс после клика; на диске: проектов ${atExit.projects}, дельт ${atExit.deltas}`)
  check("выход ДОЖДАЛСЯ записи (не погасил окно мгновенно)", exitFired && waitedMs >= APPEND_STALL_MS - 300,
    `ждал ${waitedMs} мс при задержке записи ${APPEND_STALL_MS} мс`)
  check("к моменту выхода правка уже на диске", atExit.projects >= 1 && atExit.deltas >= 1,
    `проектов ${atExit.projects}, дельт ${atExit.deltas}`)
  await page.unroute("**/api/projects/undo-log/append")

  // ---------- 4. Быстрый выход и повторное открытие ----------
  console.log("\n[4] быстрый выход (контекст закрыт) и повторное открытие")
  await context.close()
  await sleep(1500)

  // ВАЖНО: смотрим на ДИСК, а не через /api/projects/open — этот запрос сам создаёт проект и
  // замаскировал бы ровно то, о чём сообщил владелец: «в папке проектов даже не появляется новой
  // папки с текущим проектом». Поэтому измеряем то же, что видел он.
  const written = await diskJournal()
  info(`на диске после закрытия: проектов ${written.projects}, дельт в журнале ${written.deltas}`)
  const page2 = await (await browser.newContext({ viewport: { width: 1700, height: 1000 } })).newPage()
  await page2.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page2.waitForTimeout(1000)
  await preloadFixture(page2, fixture)
  await page2.waitForTimeout(3000)
  await page2.locator('button[aria-expanded]:has(i:text-is("history"))').first().click().catch(() => undefined)
  await page2.waitForTimeout(1200)
  const rowsAfterRestart = await page2.locator(".undo-journal-panel__list .q-item").count()
  const fileValue = (/<entry\b[^>]*\/>\s*<entry\b[^>]*basefreq="([^"]*)"/.exec(await readFile(fixture, "utf8")) ?? [])[1] ?? "?"
  info(`после перезапуска: строк журнала ${rowsAfterRestart}, значение в файле ${fileValue}`)

  // ---------- Замки ----------
  console.log("\n[замки]")
  check("правка ПОСЛЕ удаления проекта видна в файле", fileValue === lastValue, `в файле ${fileValue}, ожидалось ${lastValue} (последняя правка сессии)`)

  // F-0013, главное: сессия не остаётся БЕЗ журнала. История до удаления унесена сознательно (о
  // чём пользователя предупредили), но всё, что он делает ПОСЛЕ, обязано снова писаться: журнал
  // переукореняется базовым снимком, а не молча уходит в никуда и не пишет осиротевший коммит,
  // который при открытии утащит весь сегмент в карантин.
  check("после закрытия на диске есть папка проекта и правка в журнале",
    written.projects >= 1 && written.deltas >= 1,
    `проектов ${written.projects}, дельт ${written.deltas} — владелец сообщил, что папка не появляется вовсе`)
  check("журнал после перезапуска показывает правку, сделанную после удаления", rowsAfterRestart >= 2, `строк ${rowsAfterRestart}`)

  // Ни одного карантинного файла: осиротевших коммитов быть не должно (подпись инцидента).
  check("ни один сегмент журнала не ушёл в карантин", written.quarantined.length === 0, written.quarantined.join(", "))
  info(`ВСЕ предупреждения клиента (${warnings.length}): ${warnings.slice(-8).join(" || ").slice(0, 600)}`)
  info(`песочница: ${sandbox.sandboxDir}`)
  const orphanWarn = warnings.filter((w) => w.includes("graft boundary"))
  check("клиент не бросил синхронизацию молча (нет warn «graft boundary»)", orphanWarn.length === 0,
    orphanWarn.slice(0, 2).join(" | "))
  await checkInvariantIn(fixture, check, baseline, "точки целы (QA-I14)")
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(`\nscenario-delete-project-journal: ${failures === 0 ? "OK" : `${failures} FAIL`}`)
process.exit(failures === 0 ? 0 : 1)
