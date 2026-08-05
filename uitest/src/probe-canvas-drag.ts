// Проверка новой способности харнесса (canvas-drag): умеем ли мы вообще таскать вершину мышью.
//
// Отдельно от поиска бага: если драг не работает, воспроизведение F-0003 провалится по совершенно
// другой причине, и разбираться придётся вслепую. Здесь один простой драг через соседа и сверка по
// файлу — фикстура voice 0 = 140@0, 160@10, 200@25, 180@45, замыкание@60.
//
// Запуск: node src/probe-canvas-drag.ts [--headed]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, findVertex, laneCanvases } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3377)
const DIAG_LOG = join(import.meta.dirname, "..", "..", "server", "var", "ui-diag.log")
const GEOMETRY = { durationSec: 60 }

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `drag-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

/** Точки первого голоса из файла: время (накопленная длительность) и базовая частота. */
const filePoints = async (): Promise<{ t: number; base: number }[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  let t = 0
  return [...voice.matchAll(/<entry\b[^>]*\bduration="(-?[\d.]+)"[^>]*\bbasefreq="([\d.]+)"/g)].map((aM) => {
    const point = { t, base: Number(aM[2]) }
    t += Number(aM[1])
    return point
  })
}
const show = (aPoints: { t: number; base: number }[]): string =>
  aPoints.map((aP) => `${aP.base}@${aP.t}`).join(", ")

try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const page = await context.newPage()
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(3000)

  const lanes = laneCanvases(page)
  await lanes.first().waitFor({ timeout: 20_000 })
  check("график трека нарисован", await lanes.count() > 0, `канв: ${await lanes.count()}`)
  const lane = lanes.first()

  const before = await filePoints()
  info(`файл до драга: ${show(before)}`)

  // --- поиск вершины -----------------------------------------------------------------------
  const hit = await findVertex(page, lane, 25, GEOMETRY)
  check("вершина найдена хит-тестом приложения", hit !== null,
    hit === null ? "класс gtrack-view__canvas--point не появился ни в одной точке колонки" : `x=${hit.x.toFixed(0)} y=${hit.y.toFixed(0)} подсказка: ${hit.timeLabel} / ${hit.baseLabel}`)
  if (hit === null) throw new Error("вершина не найдена — дальше проверять нечего")

  // --- драг через соседа -------------------------------------------------------------------
  const diagBefore = (await readFile(DIAG_LOG, "utf8").catch(() => "")).length
  await dragVertex(page, lane, 25, 5, GEOMETRY)
  await page.waitForTimeout(2500)

  const after = await filePoints()
  info(`файл после драга: ${show(after)}`)
  const diagTail = (await readFile(DIAG_LOG, "utf8").catch(() => "")).slice(diagBefore)
  const crossovers = diagTail.split("\n").filter((aLine) => aLine.includes("CROSSOVER"))
  const begins = diagTail.split("\n").filter((aLine) => aLine.includes("drag BEGIN")).length
  const ends = diagTail.split("\n").filter((aLine) => aLine.includes("drag END")).length

  check("драг дошёл до модели — файл изменился", show(after) !== show(before))
  check("транзакция драга закрыта (BEGIN и END парные)", begins > 0 && begins === ends, `BEGIN=${begins} END=${ends}`)
  check("случился переход через соседа", crossovers.length > 0,
    crossovers.length > 0 ? crossovers[crossovers.length - 1]!.trim() : "строк CROSSOVER нет")
  check("точки в файле остались упорядочены по времени",
    after.every((aP, aI) => aI === 0 || aP.t >= after[aI - 1]!.t),
    show(after))
  check("число точек не изменилось", after.length === before.length, `было ${before.length}, стало ${after.length}`)
  check("сторож не сработал", !diagTail.includes("TRIPWIRE"))
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
}

console.log(failures === 0 ? "\nprobe-canvas-drag: OK" : `\nprobe-canvas-drag: ${failures} FAIL`)
process.exit(failures === 0 ? 0 : 1)
