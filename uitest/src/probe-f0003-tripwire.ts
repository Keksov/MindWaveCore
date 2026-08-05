// F-0003, проверка ОРАКУЛА (не программы): ловит ли journalTripwire то самое повреждение,
// которое владелец получил живьём?
//
// Улика — настоящий ForestMeditation.gnaural, записанный приложением через write-through: голос 0
// содержит 74 записи вместо 36, то есть два полных РАЗНЫХ состояния одного голоса, склеенных подряд
// и не отсортированных по времени. Здесь этот файл открывается НАСТОЯЩИМ приложением (серверный
// парсер + клиентская модель, ничего не переписано в пробнике — память call-the-real-function),
// а затем в server/var/ui-diag.log проверяется строка TRIPWIRE.
//
// Смысл: замок для F-0003 будет стоить работы (драг по канве в харнессе не умеет никто), но САМ
// оракул обязан отрабатывать уже сейчас — иначе ни сценарий, ни фазз повреждение не увидят.
//
// Запуск: node src/probe-f0003-tripwire.ts [--headed]
import { copyFile, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3377)
// Улика лежит в evidence/, а НЕ в fixtures/ — всё, что в fixtures, песочница копирует в каждый
// прогон, и повреждённый файл стал бы мишенью для чужих сценариев и фазза.
const EVIDENCE = join(import.meta.dirname, "..", "evidence", "f0003-ForestMeditation-corrupt.gnaural")
const DIAG_LOG = join(import.meta.dirname, "..", "..", "server", "var", "ui-diag.log")

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0003-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })

try {
  const target = join(sandbox.filesDir, "ForestMeditation-corrupt.gnaural")
  await copyFile(EVIDENCE, target)

  const diagBefore = (await readFile(DIAG_LOG, "utf8").catch(() => "")).length

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const page = await context.newPage()
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, target)
  await page.waitForTimeout(4000)

  const diagTail = (await readFile(DIAG_LOG, "utf8").catch(() => "")).slice(diagBefore)
  const tripwire = diagTail.split("\n").filter((aLine) => aLine.includes("TRIPWIRE"))
  const openLines = diagTail.split("\n").filter((aLine) => aLine.includes("OPEN: after restore"))

  check("сторож сработал на открытии повреждённого файла", tripwire.length > 0,
    tripwire.length > 0 ? tripwire[0]!.trim() : "строки TRIPWIRE в ui-diag.log нет")
  check("сторож сработал ровно один раз (не флудит)", tripwire.length === 1, `строк: ${tripwire.length}`)
  for (const line of openLines) console.log(`  · ${line.trim()}`)

  // Инвариант QA-I14 читается и прямо из файла — та же проверка без всякого приложения.
  const xml = await readFile(target, "utf8")
  const voice0 = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  const durations = [...voice0.matchAll(/<entry\b[^>]*\bduration="(-?[\d.]+)"/g)].map((aM) => Number(aM[1]))
  const negatives = durations.filter((aD) => aD < 0)
  check("в файле есть отрицательная длительность — след склейки", negatives.length > 0,
    `отрицательных: ${negatives.length}, значения: ${negatives.join(", ")}; всего записей: ${durations.length}`)

  check("ошибок страницы нет — повреждение молчаливое", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
}

console.log(failures === 0 ? "\nprobe-f0003-tripwire: OK" : `\nprobe-f0003-tripwire: ${failures} FAIL`)
process.exit(failures === 0 ? 0 : 1)
