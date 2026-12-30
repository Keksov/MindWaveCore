// Замок находки F-0031 — ЖИВОЙ путь целиком, на файле с ВЫКЛЮЧЕННОЙ обёрткой.
//
// Владелец, 2026-08-18: «Добавил точку и вышел из программы, снова вошел. Запись в журнале есть,
// точки на графике нет. При попытке undo получаю сообщение "Журнал не смог применить этот шаг: он
// записан для другого состояния трека. Состояние не изменено — трек цел."».
//
// Тождество точек хранится в разной раскладке в зависимости от <mindwave_cyclic> (JF-D16): под
// обёрткой id последней точки едет в endPointId последней записи, без обёртки у каждой точки своя
// запись. Писатель научился обеим раскладкам 2026-08-03, читатель (rebasePointIds) остался на
// цикличной — и при выключенной обёртке пропускал КАЖДЫЙ голос, не пересадив ни одного id, а
// отчитывался успехом. Дальше корень журнала пере-прикалывался в свежем пространстве id, дельты
// адресовали несуществующие точки, и отмена умирала.
//
// Юнит (GnauralCore f0031-shadow-rebase-wrap.test.ts) держит правило на модели. Здесь — жест
// целиком, потому что дефект виден ТОЛЬКО на следующем запуске: в самой сессии всё работает
// (урок QA-I27). Полярность важна: файлы БЕЗ тега целы, ломается ровно новая возможность — тумблер
// «Циклическое расписание» переводил любой файл в битое состояние одним щелчком.
//
// Запуск: node src/scenario-shadow-rebase-wrap.ts [--headed]
import { readdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { findVertex, laneCanvases, laneDurationSecFromFile } from "./canvas-drag.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { projectsRootOf } from "./project-dir.ts"

const headed = process.argv.includes("--headed")
const SETTLE_MS = 1500
const PORT = uitestPort(3381)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

// FR-D8, как в scenario-journal-root-identity: сценарий ПРАВИТ исходный файл (выключает обёртку),
// поэтому на корпусе ему делать нечего — всегда своя одноразовая песочница.
if (withdrawSandboxDirEnv()) {
  console.log("[сценарий] снимаю HK_SANDBOX_DIR: фикстура правится, корпус трогать нельзя")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `rebase-wrap-${Date.now()}-${process.pid}`)
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir })
let browser: Browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
const projectsRoot = projectsRootOf(sandboxDir)

/** Первый голос файла — на нём и работаем; второй не трогаем вовсе. */
const firstVoiceXml = (aXml: string): string => aXml.slice(aXml.indexOf("<voice>"), aXml.indexOf("</voice>"))
const entryCount = async (): Promise<number> =>
  [...firstVoiceXml(await readFile(fixture, "utf8")).matchAll(/<entry\b/gu)].length
const freqs = async (): Promise<string[]> =>
  [...firstVoiceXml(await readFile(fixture, "utf8")).matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/gu)].map((aM) => aM[1]!)

const waitEntryCount = async (aWanted: number, aTimeoutMs = 12_000): Promise<number> => {
  const deadline = Date.now() + aTimeoutMs
  let n = await entryCount()
  while (Date.now() < deadline && n !== aWanted) {
    await new Promise((aResolve) => setTimeout(aResolve, 200))
    n = await entryCount()
  }
  return n
}

interface Shadow {
  schedule: { voices: { id: number; entries: { pointId?: string; endPointId?: string }[] }[] }
}
const readShadow = async (): Promise<Shadow | null> => {
  for (const d of await readdir(projectsRoot).catch(() => [] as string[])) {
    const raw = await readFile(join(projectsRoot, d, "schedule-shadow.json"), "utf8").catch(() => null)
    if (raw !== null) return JSON.parse(raw) as Shadow
  }
  return null
}
/** Идентификаторы точек первого голоса — наблюдать их можно только через тень: в файле их нет. */
const shadowIds = async (): Promise<string[]> => {
  const s = await readShadow()
  if (s === null) return []
  const v = s.schedule.voices[0]
  if (v === undefined) return []
  const ids = v.entries.map((aE) => aE.pointId).filter((aId): aId is string => aId !== undefined)
  const tail = v.entries[v.entries.length - 1]?.endPointId
  if (tail !== undefined) ids.push(tail)
  return ids
}

/** Текст тостера ищем по подстроке: формулировка i18n может меняться, повод для показа — нет. */
const refusalToastVisible = async (aPage: Page): Promise<boolean> =>
  (await aPage.locator('.q-notification:has-text("не смог применить")').count()) > 0

const openApp = async (): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const page = await context.newPage()
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(3000)
  await laneCanvases(page).first().waitFor({ timeout: 25_000 })
  return page
}
const restart = async (): Promise<void> => {
  await browser.close()
  await sandbox.stop()
  await new Promise((aResolve) => setTimeout(aResolve, 1500))
  sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
  browser = await chromium.launch({ headless: !headed })
}

/** «Параметры точки» + прицел на вершину: голый клик по вершине — это выбор точки. */
const targetVertex = async (aPage: Page, aTimeSec: number): Promise<boolean> => {
  await aPage.locator('button[aria-expanded]:has(i:text-is("adjust"))').first().click()
  await aPage.waitForTimeout(800)
  const canvas = laneCanvases(aPage).first()
  const box = await canvas.boundingBox()
  if (box === null) return false
  const durationSec = await laneDurationSecFromFile(fixture)
  const hit = await findVertex(aPage, canvas, aTimeSec, { durationSec })
  if (hit === null) return false
  await aPage.mouse.click(box.x + hit.x, box.y + hit.y)
  await aPage.waitForTimeout(800)
  info(`форма нацелена на вершину: ${hit.timeLabel} ${hit.baseLabel}`)
  return (await aPage.locator('span[data-step-field="timeSec"] input').count()) > 0
}
const addPointRight = (aPage: Page): Locator =>
  aPage.locator('.point-inspector-panel button:has(i:text-is("add"))').first()

try {
  // --- условие находки: обёртка ВЫКЛЮЧЕНА ---------------------------------------------------
  console.log("[подготовка] выключаю обёртку — тумблер «Циклическое расписание» пишет в файл этот тег")
  const original = await readFile(fixture, "utf8")
  await writeFile(fixture, original.replace(
    "<stereoswap>0</stereoswap>",
    "<stereoswap>0</stereoswap>\n  <mindwave_cyclic>0</mindwave_cyclic>",
  ))
  check("в файле <mindwave_cyclic>0</mindwave_cyclic>",
    (await readFile(fixture, "utf8")).includes("<mindwave_cyclic>0</mindwave_cyclic>"))

  // --- сессия 1: «Добавил точку» --------------------------------------------------------------
  console.log("\n[сессия 1] добавляю точку — рождаются тень и журнал")
  const page1 = await openApp()
  const errors1: string[] = []
  page1.on("pageerror", (aError) => errors1.push(String(aError)))
  const entriesBefore = await entryCount()
  info(`записей в первом голосе до правки: ${entriesBefore}`)
  check("вершина найдена и форма нацелена", await targetVertex(page1, 10))
  check("«Добавить точку справа» доступна", await addPointRight(page1).isEnabled())
  await addPointRight(page1).click()
  const entriesAfter = await waitEntryCount(entriesBefore + 1)
  check("точка добавлена и дошла до файла", entriesAfter === entriesBefore + 1, `${entriesBefore} -> ${entriesAfter}`)
  await page1.waitForTimeout(SETTLE_MS)
  const idsBefore = await shadowIds()
  const freqsBefore = await freqs()
  info(`идентификаторов в тени: ${idsBefore.length} (${idsBefore.map((aId) => aId.slice(-5)).join(", ")})`)
  check("тень записана и несёт идентификаторы", idsBefore.length > 0)
  check("ошибок страницы в первой сессии нет", errors1.length === 0, errors1.join(" | "))

  // --- перезапуск: «вышел из программы, снова вошёл» --------------------------------------------
  console.log("\n[перезапуск] гаснет бэкенд и браузер, поднимаются поверх той же песочницы")
  await restart()
  const page2 = await openApp()
  const errors2: string[] = []
  page2.on("pageerror", (aError) => errors2.push(String(aError)))
  await page2.waitForTimeout(SETTLE_MS)

  check("файл перезапуском не тронут", (await freqs()).join(",") === freqsBefore.join(","),
    `${freqsBefore.join(", ")} -> ${(await freqs()).join(", ")}`)
  check("тостер об отказе не всплывает сам (QA-I29)", !(await refusalToastVisible(page2)))

  console.log("\n[журнал] «Запись в журнале есть» — она обязана быть и обязана РАБОТАТЬ")
  await page2.locator('button[aria-expanded]:has(i:text-is("history"))').first().click()
  await page2.waitForTimeout(1200)
  const rows = await page2.locator(".undo-journal-panel__list .q-item").count()
  info(`записей в журнале: ${rows}`)
  check("журнал пережил перезапуск и не пуст", rows > 0, `строк: ${rows}`)
  // И закрыть: плавающее окно журнала перекрывает «Параметры точки», и клик по «Добавить точку
  // справа» ниже уходит в его пустое место. Поймано прогоном — Playwright честно сказал, кто
  // перехватывает указатель.
  await page2.locator('button[aria-expanded]:has(i:text-is("history"))').first().click()
  await page2.waitForTimeout(800)

  // --- то, на чём владелец и получил тостер ------------------------------------------------------
  console.log("\n[отмена] здесь у владельца всплывал тостер, а трек оставался как был")
  await page2.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await page2.keyboard.press("ControlOrMeta+z")
  const undone = await waitEntryCount(entriesBefore)
  check("ОТМЕНА ПОСЛЕ ПЕРЕЗАПУСКА УБИРАЕТ ДОБАВЛЕННУЮ ТОЧКУ", undone === entriesBefore,
    `записей ${entriesAfter} -> ${undone}, ожидалось ${entriesBefore}`)
  await page2.waitForTimeout(SETTLE_MS)
  check("тостер об отказе не всплыл и на отмену", !(await refusalToastVisible(page2)))

  // --- мера механизма: пересадка идентификаторов ДЕЙСТВИТЕЛЬНО состоялась -------------------------
  // Тень на диске СЕЙЧАС — ещё первой сессии, и читать её здесь бессмысленно: она совпадёт сама с
  // собой хоть с починкой, хоть без неё. Так и вышло на прогоне ДО починки — проверка прошла при
  // мёртвой отмене (5 из 5 общих). Поэтому сначала правка ВТОРОЙ сессии, которая перепишет тень её
  // собственными идентификаторами, и только потом сравнение: если пересадка не состоялась, вторая
  // сессия живёт в свежечеканенном пространстве и общих id не будет НИ ОДНОГО — ровно то, что
  // измерено у владельца (0 из 53).
  console.log("\n[пространство id] правка второй сессии переписывает тень — теперь есть что сравнивать")
  const beforeSecondEdit = await entryCount()
  check("вершина найдена и форма нацелена (вторая сессия)", await targetVertex(page2, 0))
  await addPointRight(page2).click()
  const afterSecondEdit = await waitEntryCount(beforeSecondEdit + 1)
  check("правка второй сессии дошла до файла", afterSecondEdit === beforeSecondEdit + 1,
    `${beforeSecondEdit} -> ${afterSecondEdit}`)
  await page2.waitForTimeout(SETTLE_MS)
  const idsAfter = await shadowIds()
  const shared = idsAfter.filter((aId) => idsBefore.includes(aId)).length
  info(`общих идентификаторов с первой сессией: ${shared} из ${idsAfter.length}`)
  check("модель живёт в ТОМ ЖЕ пространстве идентификаторов, что и до перезапуска", shared > 0,
    `общих ${shared} из ${idsAfter.length}; у владельца было 0 из 53`)

  check("ошибок страницы нет", errors2.length === 0, errors2.join(" | "))
  await checkInvariantIn(fixture, check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "\nscenario-shadow-rebase-wrap: OK" : `\nscenario-shadow-rebase-wrap: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
