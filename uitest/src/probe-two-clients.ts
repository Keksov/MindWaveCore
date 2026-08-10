// Что установлено измерением по журналу владельца (сессия 2026-08-10 17:15–17:18 UTC):
//
//  * трасса ОДНА и монотонна — в неё писало одно окно;
//  * это окно НЕ породило ни одной правки: нет ни «edit committed» в момент жеста, ни «journal
//    queue» (отправка шагов на сервер), ни «auto-write fires», ни «file written»;
//  * при этом серверный журнал вырос на 14 записей с согласованной цепочкой before/after, а файл
//    менялся (mtime и размер росли);
//  * на каждую такую правку окно делало buildModel: FULL REBUILD → restoreFromProject → повторное
//    усыновление журнала, а дамп в диффе ВПЕРЕДИ модели (в файле уже новое значение, в модели ещё
//    старое);
//  * правки шли парами по двум точкам поочерёдно (qmsnhml44-n и -o, beatFreqHalf +0.05 каждые 3–4 с)
//    — это и есть «вторая точка подряд».
//
// Единственный производственный писатель серверного журнала — POST /api/projects/undo-log/append
// (server.ts:1786), то есть коммиты пришли по HTTP от КЛИЕНТА. Отсюда гипотеза: клиентов было два,
// и у второго трасса выключена (иначе его строки лежали бы в том же файле).
//
// Пробник проверяет саму механику: два окна на ОДНОМ файле, правит первое — что делает второе.
// Ожидание гипотезы: у наблюдающего окна на каждую чужую правку FULL REBUILD → OPEN → ADOPTED,
// без queue/auto-write — ровно форма журнала владельца.
//
// Запуск: node src/probe-two-clients.ts [--headed]
import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { serverDir, startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const LOG_PATH = join(serverDir, "var", "ui-diag.log")

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const fixture = await corpusGnauralPath()
const startOffset = await readFile(LOG_PATH).then((aBuf) => aBuf.byteLength, () => 0)

const openClient = async (aLabel: string): Promise<Page> => {
  const page = await browser.newPage({ viewport: { width: 1500, height: 880 } })
  page.on("pageerror", (aError) => console.log(`[${aLabel}][pageerror] ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(15_000) // реальный ForestMeditation: разбор + первый рендер
  return page
}

const browser = await chromium.launch({ headless: !headed })
try {
  console.log("[probe] окно A (будет править)…")
  const pageA = await openClient("A")
  console.log("[probe] окно B (только смотрит)…")
  const pageB = await openClient("B")
  await pageB.waitForTimeout(3000)

  await pageA.locator('button:has(i:text-is("edit_note"))').first().click()
  await pageA.locator('td[data-step-field="baseFreq"][data-step-row="0:1"] input').first().waitFor({ timeout: 20_000 })

  // Жест владельца: две точки по очереди, шаг за шагом, с паузой ~3 с.
  const gestures: readonly [string, string][] = [["0:1", "301"], ["0:2", "302"], ["0:1", "303"], ["0:2", "304"]]
  for (const [row, value] of gestures) {
    console.log(`[probe] A правит точку ${row} -> ${value}`)
    const cell = pageA.locator(`td[data-step-field="baseFreq"][data-step-row="${row}"] input`).first()
    await cell.fill(value)
    await pageA.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await pageA.waitForTimeout(3000)
  }
  await pageB.waitForTimeout(10_000)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const buf = await readFile(LOG_PATH).catch(() => Buffer.alloc(0))
const from = startOffset <= buf.byteLength ? startOffset : 0
console.log("\n===================== СЛЕД =====================")
for (const line of buf.subarray(from).toString("utf8").split("\n")) {
  if (line.includes("[journal]") || line.includes("UI session start")) console.log(line.slice(0, 200))
}
console.log("================================================")
