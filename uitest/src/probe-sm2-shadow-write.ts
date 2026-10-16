// SM2.1 — тень пишется вместе с файлом и штампуется его хешем.
//
// Проверяется ровно то, ради чего тень заводится: после правки в каталоге проекта лежит
// schedule-shadow.json, его sourceHash совпадает с хешем `.gnaural` НА ДИСКЕ, а расписание внутри
// несёт идентификаторы точек (pointId/endPointId) — то, чего в самом файле нет и быть не может.
//
// Отдельно проверяется порядок: тень пишется ПОСЛЕ файла. Если бы наоборот, её хеш описывал бы
// прошлое содержимое, и на следующем открытии она сошла бы за устаревшую — то есть молча
// перестала бы работать, а это худший исход из возможных.
//
// Запуск: node src/probe-sm2-shadow-write.ts [--headed]
import { createHash } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, laneCanvases } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)
const GEOMETRY = { durationSec: 60 }
const SETTLE_MS = 1800

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `sm2-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
const projectsRoot = join(sandboxDir, "localappdata", "KKSoundCore", "projects")

const fileHash = async (): Promise<string> =>
  createHash("sha256").update(await readFile(fixture)).digest("hex")

interface Shadow {
  schemaVersion: number
  sourcePath: string
  sourceHash: string
  sourceBytes: number
  savedAtMs: number
  schedule: { voices: { id: number; entries: { pointId?: string; endPointId?: string }[] }[] }
}
const readShadow = async (): Promise<Shadow | null> => {
  const dirs = await readdir(projectsRoot).catch(() => [] as string[])
  for (const d of dirs) {
    const raw = await readFile(join(projectsRoot, d, "schedule-shadow.json"), "utf8").catch(() => null)
    if (raw !== null) return JSON.parse(raw) as Shadow
  }
  return null
}

try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const page = await context.newPage()
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(3500)
  await laneCanvases(page).first().waitFor({ timeout: 25_000 })

  check("до правок тени ещё нет", await readShadow() === null)

  // --- одна правка -------------------------------------------------------------------------------
  await dragVertex(page, laneCanvases(page).first(), 25, 18, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)

  const shadow = await readShadow()
  check("после правки тень появилась", shadow !== null)
  if (shadow === null) throw new Error("тени нет — дальше проверять нечего")
  info(`тень: ${shadow.schedule.voices.length} голосов, записана ${new Date(shadow.savedAtMs).toISOString()}`)

  check("тень штампована хешем файла НА ДИСКЕ", shadow.sourceHash === await fileHash(),
    `тень ${shadow.sourceHash.slice(0, 16)}…, файл ${(await fileHash()).slice(0, 16)}…`)
  check("тень знает свой исходник", shadow.sourcePath === fixture, shadow.sourcePath)
  check("размер записан", shadow.sourceBytes === (await readFile(fixture)).byteLength,
    `${shadow.sourceBytes} против ${(await readFile(fixture)).byteLength}`)

  // --- главное: в тени есть идентификаторы точек -------------------------------------------------
  const voice0 = shadow.schedule.voices[0]!
  const withIds = voice0.entries.filter((aE) => typeof aE.pointId === "string").length
  const lastEntry = voice0.entries[voice0.entries.length - 1]!
  info(`голос 0: записей ${voice0.entries.length}, из них с pointId ${withIds}`)
  check("каждая запись несёт pointId", withIds === voice0.entries.length,
    `${withIds} из ${voice0.entries.length}`)
  check("последняя точка цикла несёт endPointId", typeof lastEntry.endPointId === "string",
    String(lastEntry.endPointId))
  check("идентификаторы различны", new Set(voice0.entries.map((aE) => aE.pointId)).size === voice0.entries.length)

  // --- вторая правка: тень обновляется и остаётся согласованной ----------------------------------
  const firstHash = shadow.sourceHash
  const firstIds = voice0.entries.map((aE) => aE.pointId)
  await dragVertex(page, laneCanvases(page).first(), 45, 38, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)

  const shadow2 = await readShadow()
  check("после второй правки тень перезаписана", shadow2 !== null && shadow2.sourceHash !== firstHash)
  check("и снова совпадает с файлом", shadow2 !== null && shadow2.sourceHash === await fileHash())
  const ids2 = shadow2!.schedule.voices[0]!.entries.map((aE) => aE.pointId)
  const kept = ids2.filter((aId) => firstIds.includes(aId)).length
  info(`идентификаторов сохранилось между правками: ${kept} из ${firstIds.length}`)
  check("идентификаторы точек НЕ перечеканиваются между правками", kept >= firstIds.length - 1,
    `сохранилось ${kept} из ${firstIds.length}`)

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "\nprobe-sm2-shadow-write: OK" : `\nprobe-sm2-shadow-write: ${failures} FAIL`)
process.exit(failures === 0 ? 0 : 1)
