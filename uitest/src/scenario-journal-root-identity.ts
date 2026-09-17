// Замок инвариантов QA-I28 (корень журнала живёт в пространстве id своих дельт) и QA-I29 (окно
// тревожит пользователя только о том, что он сделал) — сценарий находки F-0019.
//
// Владелец, 2026-08-11 (wakeup.gnaural): «После повторного запуска программы, внизу всплывает тостер
// с сообщением "Журнал не смог применить этот шаг: он записан для другого состояния трека. Состояние
// не изменено — трек цел." и журнал пуст».
//
// Юнит T-27 держит правило на композабле. Здесь — ЖИВОЙ путь целиком, потому что дефект виден только
// через НАСТОЯЩИЙ перезапуск: в самой сессии журнал работает, а мёртвым оказывается на следующем
// запуске. Урок QA-I27 («зелёный юнит ничего не говорит о жесте») ровно про такие случаи.
//
// Условие, при котором дефект рождается, воспроизводится конструкцией, а не ожиданием: журнал
// проекта СНОСИТСЯ, а тень остаётся — так у владельца и вышло после чистки в приёмке A1. Тогда
// базовый снимок, снятый до пересадки идентификаторов тенью, становится КОРНЕМ лога.
//
// Запуск: node src/scenario-journal-root-identity.ts [--headed]
import { readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { projectDirFor } from "./project-dir.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const SETTLE_MS = 1500
const PORT = Number(process.env.MW_UITEST_PORT ?? 3379)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

// FR-D8 (изъятие, 2026-08-12): этот сценарий РАЗРУШИТЕЛЕН — он сносит журнал проекта и/или
// перезаписывает исходный файл, чтобы воспроизвести условие находки. На корпусе это уничтожило бы
// накопленную дистанцию, которую владелец решил копить (решение от 2026-08-11), поэтому
// MW_SANDBOX_DIR здесь снимается СОЗНАТЕЛЬНО: сценарий всегда работает в своей одноразовой песочнице,
// даже когда его запускает корпусный раннер.
if (process.env.MW_SANDBOX_DIR !== undefined) {
  console.log("[сценарий] снимаю MW_SANDBOX_DIR: нужна одноразовая песочница, корпус трогать нельзя")
  delete process.env.MW_SANDBOX_DIR
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `root-identity-${Date.now()}-${process.pid}`)
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir })
let browser: Browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]
// NP4.4: каталог проекта — ПО ЛИЧНОСТИ открытого файла. Прежний «первый по алфавиту» с приходом
// заготовки noname (NP3.2) стал указывать на неё: журнала у неё нет, и мера давала ноль.
// sandbox пересоздаётся по ходу сценария (рестарты), поэтому корень берём у ЖИВОГО sandbox.
const projectDir = async (): Promise<string | null> => projectDirFor(sandbox.sandboxDir, fixture)

/** Точки корневого снимка и первой дельты — та самая мера, которой был поставлен диагноз. */
const logIdentity = async (): Promise<{ snapshot: string[]; delta: string[]; commits: number }> => {
  const dir = await projectDir()
  if (dir === null) return { snapshot: [], delta: [], commits: 0 }
  const names = (await readdir(join(dir, "undo-log")).catch(() => [] as string[])).filter((aName) => aName.endsWith(".jsonl")).sort()
  const commits: { type: string; payload: Record<string, unknown> }[] = []
  for (const name of names) {
    const text = await readFile(join(dir, "undo-log", name), "utf8").catch(() => "")
    for (const line of text.split(/\r?\n/)) {
      if (line.trim() !== "") commits.push(JSON.parse(line) as { type: string; payload: Record<string, unknown> })
    }
  }
  const snapshot = commits.find((aCommit) => aCommit.type === "snapshot")
  const delta = commits.find((aCommit) => aCommit.type === "delta")
  const snapIds: string[] = []
  const schedule = snapshot?.payload?.schedule as { voices?: { entries?: { pointId?: string; endPointId?: string }[] }[] } | undefined
  for (const voice of schedule?.voices ?? []) {
    for (const entry of voice.entries ?? []) {
      if (entry.pointId !== undefined) snapIds.push(entry.pointId)
      if (entry.endPointId !== undefined) snapIds.push(entry.endPointId)
    }
  }
  const deltaIds: string[] = []
  for (const voice of (delta?.payload?.voices as { points?: { id: string }[] }[] | undefined) ?? []) {
    for (const point of voice.points ?? []) deltaIds.push(point.id)
  }
  return { snapshot: snapIds, delta: deltaIds, commits: commits.length }
}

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
/** Текст тостера ищем по подстроке — формулировка i18n может меняться, повод для показа нет. */
const refusalToastVisible = async (aPage: Page): Promise<boolean> =>
  (await aPage.locator('.q-notification:has-text("не смог применить")').count()) > 0

try {
  // --- сессия 1: обычная работа, чтобы появились и тень, и журнал ---------------------------
  console.log("[сессия 1] правка — рождаются тень и журнал")
  const page1 = await openApp()
  const before = await fileFreqs()
  await editAndLeave(page1, "0:0", "321", "0:1")
  await waitFileValue(0, "321")
  const dir = await projectDir()
  check("проект заведён", dir !== null, String(dir))

  // --- условие F-0019: журнал снесён, тень осталась -----------------------------------------
  console.log("\n[подготовка] сносим журнал проекта, тень оставляем — состояние владельца после чистки")
  await restart()
  if (dir !== null) await rm(join(dir, "undo-log"), { recursive: true, force: true })
  const shadowKept = (await readdir(dir ?? ".").catch(() => [] as string[])).includes("schedule-shadow.json")
  check("тень на месте, журнала нет", shadowKept, `в папке проекта: ${(await readdir(dir ?? ".").catch(() => [])).join(", ")}`)

  // --- сессия 2: первая правка укореняет журнал заново ---------------------------------------
  console.log("\n[сессия 2] правка укореняет журнал заново")
  const page2 = await openApp()
  await editAndLeave(page2, "0:1", "654", "0:2")
  await waitFileValue(1, "654")
  await page2.waitForTimeout(SETTLE_MS)

  const identity = await logIdentity()
  info(`в логе коммитов: ${identity.commits}; id в корне: ${identity.snapshot.length}; id в первой дельте: ${identity.delta.length}`)
  const shared = identity.delta.filter((aId) => identity.snapshot.includes(aId))
  check("корень журнала знает точки, которые адресует первая дельта (QA-I28)",
    identity.delta.length > 0 && shared.length > 0,
    `общих id: ${shared.length} из ${identity.delta.length}; у владельца было 0`)

  // --- сессия 3: то, что владелец увидел глазами ---------------------------------------------
  console.log("\n[сессия 3] после перезапуска — журнал и тишина")
  await restart()
  const page3 = await openApp()
  const errors3: string[] = []
  page3.on("pageerror", (aError) => errors3.push(String(aError)))
  await page3.waitForTimeout(SETTLE_MS)

  check("тостер об отказе не всплывает сам (QA-I29)", !(await refusalToastVisible(page3)))

  await page3.locator('button[aria-expanded]:has(i:text-is("history"))').first().click()
  await page3.waitForTimeout(1200)
  const rows = await page3.locator(".undo-journal-panel__list .q-item").count()
  info(`записей в журнале: ${rows}`)
  check("журнал пережил перезапуск и не пуст (QA-I28)", rows > 0, `строк: ${rows}`)

  await page3.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await page3.keyboard.press("Control+z")
  const undone = await waitFileValue(1, before[1]!)
  check("отмена после перезапуска возвращает прежнее значение",
    undone[1] === before[1],
    `в файле ${undone.join(", ")}; ожидалось вернуть вторую точку к ${before[1]}`)
  check("ошибок страницы нет", errors3.length === 0, errors3.join(" | "))
  await checkInvariantIn(sandbox.fixturePaths[0], check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-journal-root-identity: OK" : `scenario-journal-root-identity: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
