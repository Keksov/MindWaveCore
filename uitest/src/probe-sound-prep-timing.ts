// РАЗОВЫЙ диагностический пробник (замечание владельца на приёмке SA5.1, 2026-08-19):
// «надпись в шапке Общей волны появляется не сразу, а только после переделки тайлов спектра».
//
// Ничего не утверждает — строит ВРЕМЕННУЮ ШКАЛУ одной правки: момент Enter, каждая серверная
// строка следа с её временем, момент появления индикатора в DOM и момент его исчезновения. По ней
// видно, СОВПАДАЕТ ли появление индикатора с концом заплатки графика (гипотеза) или с чем-то ещё.
//
// Запуск: node src/probe-sound-prep-timing.ts [--headed]
import { copyFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { openLaneFormAt } from "./lane-form-kit.ts"
import { createRenderWatch } from "./ui-diag-trail.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3388)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

const bigDir = join(tmpdir(), "mindwave-uitest", `prep-timing-${Date.now()}-${process.pid}`)
await mkdir(join(bigDir, "files"), { recursive: true })
await copyFile(
  join(import.meta.dirname, "..", "corpus", "forest", "files", "ForestMeditation", "ForestMeditation.gnaural"),
  join(bigDir, "files", "ForestMeditation.gnaural"),
)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
const fixture = sandbox.fixturePaths[0]!

let logMark = 0
const takeTrail = async (): Promise<string[]> => {
  const text = await uiDiagTrail.readText()
  const lines = text.slice(0, text.lastIndexOf("\n") + 1).split("\n")
  lines.pop()
  if (lines.length < logMark) logMark = 0
  const fresh = lines.slice(logMark)
  logMark = lines.length
  return fresh
}
const renderIsLive = createRenderWatch()
const waitQuiet = async (aQuietMs = 8000, aMaxMs = 300_000): Promise<void> => {
  const deadline = Date.now() + aMaxMs
  let last = Date.now()
  while (Date.now() < deadline) {
    const lines = await takeTrail()
    const fresh = lines.filter((aLine) => /server \|/u.test(aLine))
    if (renderIsLive(lines) || fresh.length > 0) last = Date.now()
    else if (Date.now() - last >= aQuietMs) return
    await sleep(500)
  }
}

interface Mark { readonly atMs: number; readonly what: string }
const marks: Mark[] = []

const browser = await chromium.launch({ headless: !headed })
try {
  await takeTrail()
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  const indicator = page.locator(".tracks-panel__sound-prep")

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await waitQuiet()
  await takeTrail()

  // Второй набор «соло» — как у владельца (микс + дорожка).
  await openLaneFormAt(page, 0, 25_000)
  await page.locator("[data-lane-panel]").waitFor({ timeout: 10_000 })
  const chip = page.locator("[data-lane-panel] .lane-view__chip").filter({ hasText: /^Волна$/u }).first()
  if (!((await chip.getAttribute("class")) ?? "").includes("bg-primary")) await chip.click()
  await page.keyboard.press("Escape")
  await waitQuiet()
  await takeTrail()

  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 25_000 })
  await page.locator('td[data-step-field="baseFreq"][data-step-row^="0:"] input').first().waitFor({ timeout: 25_000 })
  const rows = await page.locator('td[data-step-field="baseFreq"][data-step-row^="0:"]').count()
  const cell = page.locator(`td[data-step-field="baseFreq"][data-step-row="0:${Math.min(Math.floor(rows * 0.7), rows - 2)}"] input`).first()
  const was = await cell.inputValue()
  await cell.fill(String(Math.round((Number(was) + 19) * 1000) / 1000))
  await cell.press("Enter")
  const t0 = Date.now()
  marks.push({ atMs: t0, what: "ПРАВКА (Enter)" })

  // Опрос DOM чаще, чем что-либо успевает произойти на сервере.
  let shown = false
  let hidden = false
  const deadline = Date.now() + 180_000
  while (Date.now() < deadline) {
    for (const line of await takeTrail()) {
      const match = /^(\S+) server \| (.+)$/u.exec(line.trim())
      if (match === null) continue
      const what = match[2]!
      if (!/chunk |patch solo|background render|wav |source acquire|tile warm/u.test(what)) continue
      marks.push({ atMs: Date.parse(match[1]!), what: `след: ${what.slice(0, 110)}` })
    }
    const present = (await indicator.count()) > 0
    if (present && !shown) {
      shown = true
      marks.push({ atMs: Date.now(), what: `ИНДИКАТОР ПОЯВИЛСЯ («${((await indicator.textContent()) ?? "").trim()}»)` })
    }
    if (!present && shown && !hidden) {
      hidden = true
      marks.push({ atMs: Date.now(), what: "ИНДИКАТОР ПОГАС" })
    }
    if (hidden && Date.now() - t0 > 20_000) break
    await sleep(100)
  }

  console.log(`\n=== ШКАЛА ОДНОЙ ПРАВКИ (секунды от Enter) ===`)
  for (const mark of marks.sort((aL, aR) => aL.atMs - aR.atMs)) {
    console.log(`  +${((mark.atMs - t0) / 1000).toFixed(2).padStart(6)} с  ${mark.what}`)
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
