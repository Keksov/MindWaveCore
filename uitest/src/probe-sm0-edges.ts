// SM0.1 — измерение, а не замок: как приложение ведёт себя СЕГОДНЯ на краях, которые затронет
// теневая модель. Прежде чем переносить источник истины, надо знать, что именно мы переносим.
//
// Края (по плану shadow-model, раздел 4):
//   E1 — файл правили СНАРУЖИ, пока программа была закрыта;
//   E2 — каталога проекта нет вовсе (новая машина, вычищенный LOCALAPPDATA);
//   E3 — файл переименован: проект опознаётся по пути, значит прежний осиротеет;
//   E4 — открыт другой файл: журналы не должны пересекаться.
//
// Проба ПЕЧАТАЕТ наблюдения. Проверок здесь мало и только на то, что обязано держаться при любом
// исходе: страница без ошибок, файл не испорчен, порядок точек цел (QA-I14).
//
// Запуск: node src/probe-sm0-edges.ts [--headed]
import { copyFile, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, laneCanvases } from "./canvas-drag.ts"
import { projectDirFor } from "./project-dir.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { checkScheduleInvariant } from "./schedule-invariant.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)
const GEOMETRY = { durationSec: 60 }
const SETTLE_MS = 1600

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const observe = (aWhat: string, aValue: string): void => console.log(`  ИЗМЕРЕНО: ${aWhat} = ${aValue}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `sm0-${Date.now()}-${process.pid}`)
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

const projectsRoot = join(sandboxDir, "localappdata", "KKSoundCore", "projects")

const freqsOf = async (aPath: string): Promise<string[]> => {
  const xml = await readFile(aPath, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aM) => aM[1]!)
}

const listProjects = async (): Promise<string[]> => {
  const { readdir } = await import("node:fs/promises")
  return (await readdir(projectsRoot).catch(() => [] as string[])).sort()
}
// NP4.4: берёт АБСОЛЮТНЫЙ каталог проекта (адресуется по личности открытого файла), а не имя из
// позиции в readdir. `null` — «проекта у этого файла нет», законный исход фаз E2/E3.
const commitsOf = async (aProjectDir: string | null): Promise<{ type: string; kind: string }[]> => {
  if (aProjectDir === null) return []
  const raw = await readFile(join(aProjectDir, "undo-log", "seg-00000001.jsonl"), "utf8").catch(() => "")
  return raw.split("\n").filter((aL) => aL.trim() !== "").map((aL) => {
    // Вид шага лежит либо в payload.step.kind, либо прямо в payload.kind — читаем оба, иначе
    // измерение молча покажет ноль там, где записи есть (поймано на первом же прогоне: Ctrl+Z
    // откатил внешнюю правку, а счётчик external выдал 0).
    const c = JSON.parse(aL) as { type: string; payload?: { step?: { kind?: string }; kind?: string } }
    return { type: c.type, kind: c.payload?.step?.kind ?? c.payload?.kind ?? "-" }
  })
}

const journalRows = (aPage: Page): Locator => aPage.locator(".undo-journal-panel__list .q-item")

const pageErrors: string[] = []
const openApp = async (aPath: string): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(() => {
    localStorage.setItem("mindwave-panel-undo-journal-mode", "floating")
    localStorage.setItem("mindwave-panel-undo-journal-float", JSON.stringify({ x: 1120, y: 110, w: 460, h: 830 }))
  })
  const page = await context.newPage()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  page.on("console", (aMessage) => {
    const text = aMessage.text()
    if (text.includes("[undo-diag]") || text.includes("[undo-log]")) info(`консоль: ${text.slice(0, 180)}`)
  })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, aPath)
  await page.waitForTimeout(3500)
  await laneCanvases(page).first().waitFor({ timeout: 25_000 })
  const journalButton = page.locator('button:has(i:text-is("history"))').first()
  if (await journalButton.count() > 0) {
    await journalButton.click()
    await page.waitForTimeout(1200)
  }
  return page
}

/** Полный перезапуск: браузер и бэкенд гасятся, поднимаются поверх того же каталога. */
const restart = async (): Promise<void> => {
  await browser.contexts().at(-1)?.close().catch(() => undefined)
  await sandbox.stop()
  await new Promise((aResolve) => setTimeout(aResolve, 1200))
  sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
}

try {
  // ============================ E1: внешняя правка XML ============================
  console.log("\n=== E1: файл правили СНАРУЖИ, пока программа была закрыта ===")
  let page = await openApp(fixture)
  await dragVertex(page, laneCanvases(page).first(), 25, 18, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS + 800)
  const afterEdit = await freqsOf(fixture)
  observe("файл после правки в редакторе", afterEdit.join(", "))
  observe("строк журнала", String(await journalRows(page).count()))
  await restart()

  // Правка снаружи: меняем частоту ПЕРВОЙ точки прямо в XML.
  const xml = await readFile(fixture, "utf8")
  await writeFile(fixture, xml.replace(/basefreq="140"/, 'basefreq="777"'))
  observe("файл после правки снаружи", (await freqsOf(fixture)).join(", "))

  page = await openApp(fixture)
  // NP4.4: коммиты читаем у проекта ИМЕННО ЭТОГО файла. Прежний `projects1[0]` брал первый по
  // алфавиту и с приходом заготовки noname (NP3.2) показывал её пустой журнал вместо здешнего.
  // `listProjects()` ниже остаётся: там оно и задумано как наблюдение за ВСЕМ набором проектов.
  const commits1 = await commitsOf(await projectDirFor(sandboxDir, fixture))
  observe("строк журнала после переоткрытия", String(await journalRows(page).count()))
  observe("коммитов в журнале", `${commits1.length} (${commits1.map((aC) => aC.kind).join(", ")})`)
  observe("записей kind=external", String(commits1.filter((aC) => aC.kind === "external").length))
  const shownE1 = await freqsOf(fixture)
  observe("файл после переоткрытия", shownE1.join(", "))
  check("E1: внешняя правка не потеряна и не затёрта", shownE1[0] === "777", `первая точка ${shownE1[0]}`)
  check("E1: порядок точек цел", (await checkScheduleInvariant(fixture)).length === 0)

  // Отмена ПОСЛЕ внешней правки — что именно она откатит?
  await page.keyboard.press("ControlOrMeta+z")
  await page.waitForTimeout(SETTLE_MS + 1200)
  observe("файл после Ctrl+Z", (await freqsOf(fixture)).join(", "))
  check("E1: отмена не сломала порядок точек", (await checkScheduleInvariant(fixture)).length === 0)

  // ============================ E2: каталога проекта нет ============================
  console.log("\n=== E2: каталог проекта удалён (новая машина / вычищенный LOCALAPPDATA) ===")
  await restart()
  const before2 = await freqsOf(fixture)
  for (const p of await listProjects()) await rm(join(projectsRoot, p), { recursive: true, force: true })
  observe("проектов после удаления", String((await listProjects()).length))

  page = await openApp(fixture)
  observe("строк журнала", String(await journalRows(page).count()))
  observe("проектов после открытия", (await listProjects()).join(", "))
  const after2 = await freqsOf(fixture)
  check("E2: файл не тронут отсутствием проекта", after2.join(",") === before2.join(","),
    `до ${before2.join(", ")}, после ${after2.join(", ")}`)
  check("E2: порядок точек цел", (await checkScheduleInvariant(fixture)).length === 0)

  // ============================ E3: файл переименован ============================
  console.log("\n=== E3: файл переименован (тождество проекта — путь) ===")
  await dragVertex(page, laneCanvases(page).first(), 45, 38, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS + 800)
  const beforeRename = await freqsOf(fixture)
  observe("файл до переименования", beforeRename.join(", "))
  observe("проектов до переименования", (await listProjects()).join(", "))
  await restart()

  const renamed = join(sandbox.filesDir, "points-renamed.gnaural")
  await rename(fixture, renamed)
  page = await openApp(renamed)
  const projects3 = await listProjects()
  observe("проектов после открытия переименованного", projects3.join(", "))
  observe("строк журнала у переименованного", String(await journalRows(page).count()))
  const after3 = await freqsOf(renamed)
  check("E3: содержимое переименованного файла на месте", after3.join(",") === beforeRename.join(","),
    `до ${beforeRename.join(", ")}, после ${after3.join(", ")}`)
  check("E3: порядок точек цел", (await checkScheduleInvariant(renamed)).length === 0)

  // ============================ E4: другой файл ============================
  console.log("\n=== E4: открыт ДРУГОЙ файл — журналы не должны пересекаться ===")
  const second = join(sandbox.filesDir, "points-second.gnaural")
  await copyFile(renamed, second)
  await dragVertex(page, laneCanvases(page).first(), 10, 4, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS + 800)
  const rowsFirst = await journalRows(page).count()
  observe("строк журнала у первого файла", String(rowsFirst))

  await preloadFixture(page, second)
  await page.waitForTimeout(4000)
  const rowsSecond = await journalRows(page).count()
  observe("строк журнала у второго файла", String(rowsSecond))
  observe("проектов всего", (await listProjects()).join(", "))
  check("E4: у второго файла свой журнал, а не чужой", rowsSecond < rowsFirst || rowsSecond <= 1,
    `первый ${rowsFirst}, второй ${rowsSecond}`)
  check("E4: порядок точек цел в обоих файлах",
    (await checkScheduleInvariant(renamed)).length === 0 && (await checkScheduleInvariant(second)).length === 0)

  check("ошибок страницы нет ни на одном крае", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "\nprobe-sm0-edges: OK" : `\nprobe-sm0-edges: ${failures} FAIL`)
process.exit(failures === 0 ? 0 : 1)
