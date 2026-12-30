// Замок инварианта QA-I07 (правка снаружи становится записью журнала) на самом суровом его случае —
// сценарий находки F-0021.
//
// Владелец, 2026-08-12 (приёмка A4): «ForestMeditaion. Добавил пару точек. В журнале что-то было.
// Закрыл программу. Заменил gnaural файл на копию из бекапа. Открыл программу. Журнал пуст».
//
// Копия из бэкапа отличалась от текущего файла не только точками, но и `<loops>` — свойством
// РАСПИСАНИЯ. Приём внешней правки подменял только точки, ворота «шаг обязан воспроизвести файл
// точь-в-точь» не сходились, и журнал отбрасывался целиком. Молча.
//
// Сценарий проходит этот жест настоящим приложением: правки, НАСТОЯЩИЙ перезапуск с подменой файла
// между сессиями, затем проверка того, что владелец видит глазами — журнал не пуст, а отмена
// возвращает и точки, и число повторов.
//
// Запуск: node src/scenario-external-replace-journal.ts [--headed]
import { copyFile, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const SETTLE_MS = 1500
const PORT = uitestPort(3381)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

// FR-D8 (изъятие, 2026-08-12): этот сценарий РАЗРУШИТЕЛЕН — он сносит журнал проекта и/или
// перезаписывает исходный файл, чтобы воспроизвести условие находки. На корпусе это уничтожило бы
// накопленную дистанцию, которую владелец решил копить (решение от 2026-08-11), поэтому
// HK_SANDBOX_DIR здесь снимается СОЗНАТЕЛЬНО: сценарий всегда работает в своей одноразовой песочнице,
// даже когда его запускает корпусный раннер.
if (withdrawSandboxDirEnv()) {
  console.log("[сценарий] снимаю HK_SANDBOX_DIR: нужна одноразовая песочница, корпус трогать нельзя")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `external-replace-${Date.now()}-${process.pid}`)
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir })
let browser: Browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]
const backupPath = join(sandboxDir, "backup.gnaural")

const openApp = async (): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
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
const editAndLeave = async (aPage: Page, aRow: string, aValue: string, aNext: string): Promise<void> => {
  await cell(aPage, aRow).fill(aValue)
  await cell(aPage, aRow).press("Enter")
  await cell(aPage, aNext).click()
  await aPage.waitForTimeout(SETTLE_MS)
}
const fileFreqs = async (): Promise<string[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aMatch) => aMatch[1]!)
}
const fileLoops = async (): Promise<string> =>
  (await readFile(fixture, "utf8")).match(/<loops>(\d+)<\/loops>/)?.[1] ?? "?"
const waitFileValue = async (aIndex: number, aValue: string, aTimeoutMs = 10_000): Promise<string[]> => {
  const deadline = Date.now() + aTimeoutMs
  let freqs = await fileFreqs()
  while (Date.now() < deadline && freqs[aIndex] !== aValue) {
    await new Promise((aResolve) => setTimeout(aResolve, 200))
    freqs = await fileFreqs()
  }
  return freqs
}
const restart = async (): Promise<void> => {
  await browser.close()
  await sandbox.stop()
  await new Promise((aResolve) => setTimeout(aResolve, 1500))
  sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
  browser = await chromium.launch({ headless: !headed })
}

try {
  // --- сессия 1: работаем, копия «бэкапа» снимается ДО правок --------------------------------
  console.log("[сессия 1] снимаем бэкап, правим")
  await copyFile(fixture, backupPath)
  const page1 = await openApp()
  const before = await fileFreqs()
  const loopsBefore = await fileLoops()
  info(`бэкап снят: первая точка ${before[0]}, loops=${loopsBefore}`)

  await editAndLeave(page1, "0:0", "321", "0:1")
  await editAndLeave(page1, "0:1", "654", "0:2")
  const edited = await waitFileValue(1, "654")
  check("правки дошли до файла", edited[0] === "321" && edited[1] === "654", `в файле ${edited.join(", ")}`)

  // --- подмена файла между сессиями ------------------------------------------------------------
  // Бэкап отличается И точками (они не правлены), И свойством расписания — ровно как у владельца,
  // где копия несла другой <loops>. Второе и есть то, на чём приём внешней правки ломался.
  console.log("\n[подмена] кладём копию из бэкапа с другим <loops> — программа закрыта")
  await restart()
  const backupXml = await readFile(backupPath, "utf8")
  const loopsChanged = String(Number(loopsBefore) + 1)
  await writeFile(fixture, backupXml.replace(/<loops>\d+<\/loops>/, `<loops>${loopsChanged}</loops>`))
  check("подменённый файл отличается и точками, и свойством расписания",
    (await fileFreqs())[0] === before[0] && (await fileLoops()) === loopsChanged,
    `первая точка ${(await fileFreqs())[0]}, loops=${await fileLoops()}`)

  // --- сессия 2: то, что владелец видит глазами -------------------------------------------------
  console.log("\n[сессия 2] открываем — журнал обязан пережить подмену")
  const page2 = await openApp()
  const errors2: string[] = []
  page2.on("pageerror", (aError) => errors2.push(String(aError)))
  await page2.waitForTimeout(SETTLE_MS)

  await page2.locator('button[aria-expanded]:has(i:text-is("history"))').first().click()
  await page2.waitForTimeout(1200)
  const rows = await page2.locator(".undo-journal-panel__list .q-item").count()
  info(`записей в журнале после подмены: ${rows}`)
  check("журнал не пуст: подмена стала записью, а не концом истории (QA-I07)", rows > 0, `строк: ${rows}`)

  // Отмена внешней записи обязана вернуть ОБА изменения — и точки, и свойство расписания.
  await page2.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await page2.keyboard.press("ControlOrMeta+z")
  const undone = await waitFileValue(0, "321")
  check("отмена внешней подмены возвращает точки, которые были до неё",
    undone[0] === "321" && undone[1] === "654",
    `в файле ${undone.slice(0, 2).join(", ")}`)
  check("отмена возвращает и свойство расписания", (await fileLoops()) === loopsBefore,
    `loops=${await fileLoops()}, ожидалось ${loopsBefore}`)
  check("ошибок страницы нет", errors2.length === 0, errors2.join(" | "))

  // --- фаза 2 (F-0022): подмена копией, СОВПАДАЮЩЕЙ с записанным состоянием ---------------------
  // Владелец, 2026-08-12: «Перемещения есть в журнале, но они серые, активно только "Исходное
  // состояние"… хронологически undo должно отменить замену файла, а потом перемещение точки».
  // Копия из архива равна состоянию, которое журнал уже знает (позиция 0), и раньше это читалось как
  // «курсор стоит здесь»: правки уезжали в повтор. Для НАШЕЙ перемотки так и надо; для чужих байтов —
  // нет, подмена случилась ПОСЛЕ правок.
  console.log("\n[фаза 2] кладём точную копию из бэкапа — она совпадает с записанным состоянием")
  const loopsBeforeRevert = await fileLoops()
  const freqsBeforeRevert = await fileFreqs()
  await restart()
  await copyFile(backupPath, fixture)
  const page3 = await openApp()
  const errors3: string[] = []
  page3.on("pageerror", (aError) => errors3.push(String(aError)))
  await page3.waitForTimeout(SETTLE_MS)
  await page3.locator('button[aria-expanded]:has(i:text-is("history"))').first().click()
  await page3.waitForTimeout(1200)
  const rowsAfterRevert = await page3.locator(".undo-journal-panel__list .q-item").count()
  // Число записей тут НЕ показатель: подмена пишется шагом поверх head, а брошенный хвост повтора
  // (внешний шаг прошлой фазы) уходит в ветку — итог тем же числом строк. Показатель — СЕРЫЕ строки:
  // класс --undone носят записи ПОЗЖЕ курсора, и жалоба владельца была именно про них («перемещения
  // серые, активно только "Исходное состояние"»). После подмены серых быть не должно: курсор наверху.
  const undoneRows = await page3.locator(".undo-journal-panel__row--undone").count()
  info(`записей в журнале: ${rowsAfterRevert}, из них серых (отменённых): ${undoneRows}`)
  check("подмена записанным состоянием стала записью, а не перемоткой курсора в начало (F-0022)",
    undoneRows === 0, `серых строк: ${undoneRows} — курсор уехал в прошлое вместо новой записи`)

  await page3.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await page3.keyboard.press("ControlOrMeta+z")
  await waitFileValue(0, freqsBeforeRevert[0]!)
  check("первая отмена отменяет ЗАМЕНУ файла — возвращается состояние, которое было до неё",
    (await fileFreqs())[0] === freqsBeforeRevert[0] && (await fileLoops()) === loopsBeforeRevert,
    `первая точка ${(await fileFreqs())[0]} (ожидалось ${freqsBeforeRevert[0]}), loops=${await fileLoops()} (ожидалось ${loopsBeforeRevert})`)

  await page3.keyboard.press("ControlOrMeta+z")
  await waitFileValue(1, "654")
  check("вторая отмена идёт дальше по хронологии — к правкам точек",
    (await fileFreqs())[1] === "654",
    `в файле ${(await fileFreqs()).slice(0, 2).join(", ")}`)
  check("ошибок страницы во второй фазе нет", errors3.length === 0, errors3.join(" | "))
  await checkInvariantIn(sandbox.fixturePaths[0], check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-external-replace-journal: OK" : `scenario-external-replace-journal: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
