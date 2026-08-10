// F-0013 (владелец, 2026-08-10): «через меню настройки удалить проект и кеш … кстати, в UI после
// этого журнал продолжает отображаться … подвинуть точку и быстро выйти … открыть файл — точка
// передвинута правильно, но журнал пуст».
//
// Сценарий проходит ЭТОТ жест целиком, настоящими кликами по настоящему UI, и смотрит на три
// стороны сразу: что показывает панель журнала, что лежит в логе на диске и что осталось после
// перезапуска клиента. Быстрый выход воспроизводится ЗАКРЫТИЕМ КОНТЕКСТА браузера (как T-16), а не
// паузой: окно «журнал долетел, файл нет» должно создаваться конструкцией.
//
// Запуск: node src/scenario-delete-project-journal.ts [--headed]
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn, countsOf } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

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
  console.log("\n[2] Меню → Настройки → «Кеш» → удалить проект")
  await page.locator('button[aria-expanded]:has(i:text-is("history"))').first().click().catch(() => undefined)
  await page.waitForTimeout(600)
  const journalRowsBefore = await page.locator(".undo-journal-panel__list .q-item").count()
  info(`строк в панели журнала до удаления: ${journalRowsBefore}`)

  // Меню приложения → Настройки (пункт открывает диалог с подсистемами; «Кеш» — первая).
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

  // ---------- 3. Правка ПОСЛЕ удаления ----------
  console.log("\n[3] правка после удаления проекта")
  const valueAfterDelete = "303"
  await cell.fill(valueAfterDelete)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.waitForTimeout(2500)
  const written = id === null ? null : await chainOf(id)
  info(`цепочка после правки: коммитов ${written?.commits}, дельт ${written?.deltas}, main=${String(written?.main).slice(0, 14)}`)

  // ---------- 4. Быстрый выход и повторное открытие ----------
  console.log("\n[4] быстрый выход (контекст закрыт) и повторное открытие")
  await context.close()
  await sleep(1500)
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
  check("правка ПОСЛЕ удаления проекта видна в файле", fileValue === valueAfterDelete, `в файле ${fileValue}, ожидалось ${valueAfterDelete}`)

  // F-0013, главное: сессия не остаётся БЕЗ журнала. История до удаления унесена сознательно (о
  // чём пользователя предупредили), но всё, что он делает ПОСЛЕ, обязано снова писаться: журнал
  // переукореняется базовым снимком, а не молча уходит в никуда и не пишет осиротевший коммит,
  // который при открытии утащит весь сегмент в карантин.
  check("журнал переукоренился: на сервере снова есть база и правка, сделанная после удаления",
    (written?.deltas ?? 0) >= 1 && (written?.commits ?? 0) >= 2,
    `коммитов ${written?.commits}, дельт ${written?.deltas} (ожидалось >=2 и >=1: база + правка после удаления)`)
  check("журнал после перезапуска показывает правку, сделанную после удаления", rowsAfterRestart >= 2, `строк ${rowsAfterRestart}`)

  // Ни одного карантинного файла: осиротевших коммитов быть не должно (подпись инцидента).
  const logDir = join(sandbox.sandboxDir, "localappdata", "KKSoundCore", "projects")
  const quarantined: string[] = []
  for (const projectDir of await readdir(logDir).catch(() => [] as string[])) {
    for (const name of await readdir(join(logDir, projectDir, "undo-log")).catch(() => [] as string[])) {
      if (name.includes(".broken")) quarantined.push(`${projectDir}/${name}`)
    }
  }
  check("ни один сегмент журнала не ушёл в карантин", quarantined.length === 0, quarantined.join(", "))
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
