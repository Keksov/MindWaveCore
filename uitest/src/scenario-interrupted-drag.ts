// JPI4.1 — второй симптом F-0003: «при откате график не менялся с первого раза, а только со второго».
//
// Гипотеза (записана в план как гипотеза, не как причина): драг открывает транзакцию в
// beginPointDrag и закрывает её только по pointerup, а у GTrackView нет обработчиков
// pointercancel/lostpointercapture. Если браузер отберёт захват — жест до конца не дойдёт,
// транзакция останется открытой, и ТОГДА undo, redo и откат журнала перестают работать все сразу и
// МОЛЧА: у каждого из них первой строкой стоит `if (m.inTransaction) return`.
//
// Здесь захват отбирается честным событием pointercancel, а дальше измеряется, что стало с журналом.
// Решает измерение: в следе видно, есть ли у «drag BEGIN» парный «drag END» и появилась ли строка
// «rollback REFUSED».
//
// Запуск: node src/scenario-interrupted-drag.ts [--headed]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { findVertex, laneCanvases, laneDurationSecFromFile } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3377)
const DIAG_LOG = join(import.meta.dirname, "..", "..", "server", "var", "ui-diag.log")

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lostcap-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
// Масштаб оси времени — из файла, а не числом: см. пояснение в canvas-drag.ts (зашитые 60 с на
// корпусе давали полный обход канвы на каждом захвате).
const GEOMETRY = { durationSec: await laneDurationSecFromFile(fixture) }
console.log(`  · длительность дорожки по файлу: ${GEOMETRY.durationSec.toFixed(1)} с`)

const fileFreqs = async (): Promise<string[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aM) => aM[1]!)
}

let diagRead = 0
const diagTail = async (): Promise<string> => {
  const all = await readFile(DIAG_LOG, "utf8").catch(() => "")
  const tail = all.slice(diagRead)
  diagRead = all.length
  return tail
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
  const lane = laneCanvases(page).first()
  await lane.waitFor({ timeout: 25_000 })

  // Сначала обычная правка — чтобы в журнале было что откатывать.
  const hit0 = await findVertex(page, lane, 25, GEOMETRY)
  if (hit0 === null) throw new Error("вершина для подготовительной правки не найдена")
  const box = await lane.boundingBox()
  if (box === null) throw new Error("канва без геометрии")
  await page.keyboard.down("Control")
  await page.mouse.move(box.x + hit0.x, box.y + hit0.y)
  await page.mouse.down()
  await page.mouse.move(box.x + hit0.x - 40, box.y + hit0.y)
  await page.mouse.move(box.x + hit0.x - 80, box.y + hit0.y)
  await page.mouse.up()
  await page.keyboard.up("Control")
  await page.waitForTimeout(2200)
  const prepared = await fileFreqs()
  info(`после подготовительной правки: ${prepared.join(", ")}`)
  await diagTail()

  // --- жест с ОТОБРАННЫМ захватом ---------------------------------------------------------------
  console.log("\n[1] драг, у которого отбирают захват (pointercancel)")
  const hit = await findVertex(page, lane, prepared.length > 1 ? 45 : 45, GEOMETRY)
  if (hit === null) throw new Error("вершина для драга не найдена")
  await page.keyboard.down("Control")
  await page.mouse.move(box.x + hit.x, box.y + hit.y)
  await page.mouse.down()
  await page.mouse.move(box.x + hit.x - 30, box.y + hit.y) // порог драга превышен, жест пошёл
  await page.waitForTimeout(300)
  // Браузер отбирает указатель: событие приходит на канву, pointerup НЕ придёт никогда.
  await lane.dispatchEvent("pointercancel", { pointerId: 1, isPrimary: true })
  await page.waitForTimeout(300)
  await page.keyboard.up("Control")
  // Мышь у Playwright осталась «нажатой» — отпускаем её ВНЕ канвы, как было бы при потере захвата.
  await page.mouse.move(box.x + box.width / 2, box.y - 200)
  await page.mouse.up()
  await page.waitForTimeout(1500)

  const tail1 = await diagTail()
  const begins = tail1.split("\n").filter((aL) => aL.includes("drag BEGIN")).length
  const ends = tail1.split("\n").filter((aL) => aL.includes("drag END") || aL.includes("drag CANCEL")).length
  info(`в следе: drag BEGIN = ${begins}, drag END/CANCEL = ${ends}`)
  // Сверка пар BEGIN/END — ДИАГНОСТИЧЕСКАЯ: она читает след, а след по умолчанию выключен
  // (JOURNAL_DIAG_ENABLED). Замок держится на проверке по файлу ниже, которая работает всегда.
  if (begins > 0) {
    check("жест с отобранным захватом всё равно закрывается (BEGIN имеет пару)", ends >= begins,
      `BEGIN=${begins}, END/CANCEL=${ends}`)
  } else {
    info("трассировка журнала выключена — сверка пар BEGIN/END пропущена (замок держится на файле)")
  }

  // --- что стало с журналом ----------------------------------------------------------------------
  console.log("\n[2] работает ли журнал после такого жеста")
  const beforeUndo = await fileFreqs()
  await page.keyboard.press("Control+z")
  await page.waitForTimeout(2500)
  const afterUndo = await fileFreqs()
  const tail2 = await diagTail()
  const refused = tail2.split("\n").filter((aL) => aL.includes("rollback REFUSED") || aL.includes("in transaction"))
  info(`файл до отмены:    ${beforeUndo.join(", ")}`)
  info(`файл после отмены: ${afterUndo.join(", ")}`)
  for (const line of refused) info(line.trim())

  check("отмена ПОСЛЕ потери захвата работает (журнал не заблокирован)",
    afterUndo.join(",") !== beforeUndo.join(","),
    afterUndo.join(",") === beforeUndo.join(",")
      ? "состояние не изменилось — похоже, транзакция осталась открытой и журнал молча отключён"
      : "")

  // --- жест, у которого ДОРОЖКА УХОДИТ из-под курсора ------------------------------------------
  // Второй способ осиротить транзакцию, и куда более вероятный на настольной мыши, чем
  // pointercancel: канва размонтируется прямо во время жеста. onBeforeUnmount у GTrackView гасит
  // кадры и наблюдатель, но drag-end НЕ шлёт — значит незакрытая транзакция вполне возможна.
  console.log("\n[3] драг, во время которого дорожка уходит из-под курсора")
  const hit3 = await findVertex(page, lane, (await fileFreqs()).length > 0 ? 10 : 10, GEOMETRY)
  if (hit3 !== null) {
    await diagTail()
    await page.keyboard.down("Control")
    await page.mouse.move(box.x + hit3.x, box.y + hit3.y)
    await page.mouse.down()
    await page.mouse.move(box.x + hit3.x + 30, box.y + hit3.y)
    await page.waitForTimeout(300)
    // Уходим с маршрута: панель дорожек размонтируется вместе с канвой, pointerup ей не достанется.
    await page.evaluate(() => { window.location.hash = "#/logs" })
    await page.waitForTimeout(1500)
    await page.mouse.up()
    await page.keyboard.up("Control")
    await page.evaluate(() => { window.location.hash = "#/audio" })
    await page.waitForTimeout(3500)

    const tail3 = await diagTail()
    const b3 = tail3.split("\n").filter((aL) => aL.includes("drag BEGIN")).length
    const e3 = tail3.split("\n").filter((aL) => aL.includes("drag END") || aL.includes("drag CANCEL")).length
    info(`в следе: drag BEGIN = ${b3}, drag END/CANCEL = ${e3}`)
    if (b3 > 0) {
      check("жест переживает размонтирование дорожки (BEGIN имеет пару)", e3 >= b3,
        `BEGIN=${b3}, END/CANCEL=${e3}`)
    } else {
      info("трассировка выключена — сверка пар пропущена")
    }

    const before3 = await fileFreqs()
    await page.keyboard.press("Control+z")
    await page.waitForTimeout(2500)
    const after3 = await fileFreqs()
    const tail4 = await diagTail()
    for (const line of tail4.split("\n").filter((aL) => aL.includes("REFUSED") || aL.includes("rollback"))) {
      info(line.trim())
    }
    info(`файл до отмены: ${before3.join(", ")}; после: ${after3.join(", ")}`)
    check("журнал работает после размонтирования во время жеста",
      after3.join(",") !== before3.join(","),
      after3.join(",") === before3.join(",") ? "состояние не изменилось — транзакция похоже осталась открытой" : "")
  } else {
    info("вершина для опыта [3] не найдена — опыт пропущен")
  }

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "\nscenario-interrupted-drag: OK" : `\nscenario-interrupted-drag: ${failures} FAIL`)
process.exit(failures === 0 ? 0 : 1)
