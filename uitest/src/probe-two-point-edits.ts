// Владелец 2026-08-10: «после изменения параметров у второй точки подряд, кажется, происходит
// полная перерисовка спектра — вместе с блюром кадра появляются песочные часы и график спектра
// пропадает».
//
// В логе его сессии видно 12 строк «buildModel: FULL REBUILD — history dropped, point ids
// re-minted» на 14 правок, причём дамп в них отстаёт от модели на один шаг (в файле 2.05, база и
// текущее — 2.1). Полная пересборка модели роняет историю и заново открывает файл — отсюда часы и
// исчезающий спектр. Строк самой автозаписи в следе НЕТ ни одной: на момент такта модель считала
// себя чистой.
//
// Этот пробник ничего не утверждает: он делает ДВЕ правки разных точек подряд, как владелец, и
// печатает след целиком — кто пишет файл, какая перезагрузка приходит и в какую ветку buildModel
// она попадает.
//
// Запуск: node src/probe-two-point-edits.ts [--headed] [--gap=800]
import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { serverDir, startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const gapMs = Number(process.argv.find((a) => a.startsWith("--gap="))?.slice("--gap=".length) ?? 800)
const LOG_PATH = join(serverDir, "var", "ui-diag.log")

const useCorpus = process.argv.includes("--corpus")
const { corpusDir, corpusGnauralPath } = await import("./corpus-seed.ts")
const sandbox = useCorpus
  ? await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
  : await startSandboxServer()
const fixture = useCorpus ? await corpusGnauralPath() : sandbox.fixturePaths[0]!
const startOffset = await readFile(LOG_PATH).then((b) => b.byteLength, () => 0)

const freqsOf = async (): Promise<string[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((m) => m[1]!)
}

const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on("pageerror", (aError) => console.log(`[probe][pageerror] ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  // На корпусе (реальный ForestMeditation, 63 КБ, 31 голос) первичный разбор и рендер занимают
  // секунды — правка поверх недогруженного состояния измеряла бы не то.
  await page.waitForTimeout(useCorpus ? 15_000 : 3000)

  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row="0:1"] input').first().waitFor({ timeout: 15_000 })

  const editRow = async (aRow: string, aValue: string): Promise<void> => {
    const cell = page.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()
    await cell.fill(aValue)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  }

  // Жест владельца: правка параметра одной точки, потом СРАЗУ второй. Третья — чтобы увидеть,
  // накапливается ли эффект.
  const values = ["311", "322", "333"]
  for (let i = 0; i < values.length; i += 1) {
    console.log(`[probe] правка ${i + 1}: точка 0:${i + 1} -> ${values[i]} (пауза ${gapMs} мс)`)
    await editRow(`0:${i + 1}`, values[i]!)
    await page.waitForTimeout(gapMs)
  }
  await page.waitForTimeout(useCorpus ? 12_000 : 6000)

  console.log(`[probe] частоты в файле: ${(await freqsOf()).slice(0, 4).join(", ")}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const buf = await readFile(LOG_PATH).catch(() => Buffer.alloc(0))
const from = startOffset <= buf.byteLength ? startOffset : 0
console.log("\n===================== СЛЕД =====================")
for (const line of buf.subarray(from).toString("utf8").split("\n")) {
  if (line.trim() !== "") console.log(line.slice(0, 220))
}
console.log("================================================")
