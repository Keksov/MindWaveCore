// wav-splice-assembly SA3.1 (F-0032, SA-D5): индикатор «готовлю звук N из M» — приёмочная проба.
//
// По образцу T-43: признак меряется В DOM, а не по вере на слово (риск плана: «индикатор не должен
// стать вторым „просто логом“»). Четыре стороны правила:
//   1) в покое (правок не было) индикатора НЕТ;
//   2) после правки, пока сервер готовит звук наборов «соло», он ВИДЕН и говорит «готовлю звук…»;
//   3) он загорается ДО конца заплатки графика — то есть покрывает и синтез куска, первую половину
//      подготовки (замечание владельца на приёмке 2026-08-19: «надпись появляется не сразу, а
//      только после переделки тайлов спектра»; измерено — загоралась на +3.6 с, ровно в конце
//      заплатки, и первые секунды работы шли молча, читаясь как «выходить можно»);
//   4) по готовности всех наборов (след: background render … ГОТОВ) он ГАСНЕТ сам.
//
// Копия корпусной дорожки: на малой фикстуре подготовка мгновенна и видимость не измерить.
// Запуск: node src/probe-sound-prep-indicator.ts [--headed]
import { copyFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { createRenderWatch } from "./ui-diag-trail.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3387)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))
const stamp = (): string => new Date().toISOString().slice(11, 23)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const bigDir = join(tmpdir(), "mindwave-uitest", `sound-prep-${Date.now()}-${process.pid}`)
await mkdir(join(bigDir, "files"), { recursive: true })
await copyFile(
  await corpusGnauralPath(),
  join(bigDir, "files", "ForestMeditation.gnaural"),
)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
const fixture = sandbox.fixturePaths[0]!

// Читатель следа — только завершённые строки (урок T-48: гонка с дозаписью теряет обрезанный хвост).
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
    const fresh = lines.filter((aLine) =>
      /source acquire|acquireMs|chunk |patch solo|background render|wav /u.test(aLine))
    if (renderIsLive(lines) || fresh.length > 0) last = Date.now()
    else if (Date.now() - last >= aQuietMs) return
    await sleep(500)
  }
}

const browser = await chromium.launch({ headless: !headed })
try {
  await takeTrail()
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  const indicator = page.locator(".tracks-panel__sound-prep")

  console.log(`${stamp()} === 1. Открываем копию корпусной дорожки, ждём конца рендеров открытия ===`)
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await waitQuiet()
  // Открытие без правок тоже рендерит (холодный кэш) — но это не «подготовка после правки»:
  // scheduleBackgroundRender не зовётся, и индикатор обязан молчать. Ниже — замер в чистом покое.
  check("в покое (правок не было) индикатора НЕТ", (await indicator.count()) === 0)

  console.log(`${stamp()} === 2. Правим точку в середине дорожки ===`)
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 25_000 })
  await page.locator('td[data-step-field="baseFreq"][data-step-row^="0:"] input').first()
    .waitFor({ timeout: 25_000 })
  const rows = await page.locator('td[data-step-field="baseFreq"][data-step-row^="0:"]').count()
  const editRow = Math.min(Math.floor(rows * 0.7), rows - 2)
  const cell = page.locator(`td[data-step-field="baseFreq"][data-step-row="0:${editRow}"] input`).first()
  await cell.waitFor({ timeout: 25_000 })
  const was = await cell.inputValue()
  await cell.fill(String(Math.round((Number(was) + 21) * 1000) / 1000))
  await cell.press("Enter")
  const editAt = Date.now()

  console.log(`${stamp()} === 3. Индикатор виден во время подготовки ===`)
  let seenText = ""
  let shownAtMs = 0
  try {
    await indicator.waitFor({ state: "visible", timeout: 60_000 })
    shownAtMs = Date.now()
    seenText = (await indicator.textContent() ?? "").trim()
  } catch {
    // остаётся пустым — проверка ниже скажет FAIL
  }
  check(
    "после правки индикатор ПОЯВИЛСЯ в DOM",
    seenText !== "",
    seenText !== ""
      ? `через ${Math.round((Date.now() - editAt) / 1000)} с после правки`
      : ".tracks-panel__sound-prep так и не показался за 60 с",
  )
  check(
    "индикатор говорит «готовлю звук N из M»",
    /готовлю звук \d+ из \d+/u.test(seenText),
    `текст: «${seenText}»`,
  )

  console.log(`${stamp()} === 4. Индикатор гаснет по готовности всех наборов ===`)
  let hidden = true
  try {
    await indicator.waitFor({ state: "detached", timeout: 120_000 })
  } catch {
    hidden = false
  }
  const sinceEdit = Math.round((Date.now() - editAt) / 1000)
  check(
    "индикатор ПОГАС сам",
    hidden,
    hidden ? `через ${sinceEdit} с после правки` : `всё ещё виден через ${sinceEdit} с после правки`,
  )
  // Сверка с следом: погасание обязано означать ГОТОВ, а не таймаут или потерю сообщения.
  const trail = await takeTrail()
  const lastStates = new Map<string, string>()
  let firstPatchDoneMs: number | null = null
  for (const line of trail) {
    const match = /background render solo=(\S+) ms=\d+ состояние=(ГОТОВ|УСТАРЕЛ)/u.exec(line)
    if (match !== null) lastStates.set(match[1]!, match[2]!)
    const patch = /^(\S+) server \| patch solo=\S+ ms=\d+ ranges=/u.exec(line.trim())
    if (patch !== null && firstPatchDoneMs === null) firstPatchDoneMs = Date.parse(patch[1]!)
  }
  // Индикатор обязан гореть ВСЮ подготовку, а не её хвост: синтез куска (секунды) — это первая
  // половина той же работы, и выход в эти секунды теряет её так же. Мера — момент появления против
  // времени, когда заплатка ЗАКОНЧИЛАСЬ; до починки разрыв был +0.1 с ПОСЛЕ неё, после — секунды ДО.
  check(
    "индикатор загорелся ДО конца заплатки (покрывает и синтез куска, а не только фоновый рендер)",
    shownAtMs > 0 && firstPatchDoneMs !== null && shownAtMs < firstPatchDoneMs,
    firstPatchDoneMs === null
      ? "в следе нет строки «patch … ranges=» — сравнивать не с чем"
      : `индикатор ${((shownAtMs - firstPatchDoneMs) / 1000).toFixed(1)} с относительно конца заплатки (минус = раньше)`,
  )
  check(
    "погасание совпало с ГОТОВ всех наборов в следе",
    lastStates.size > 0 && [...lastStates.values()].every((aState) => aState === "ГОТОВ"),
    `след: ${[...lastStates].map(([aSolo, aState]) => `${aSolo}=${aState}`).join(", ") || "пусто"}`,
  )

  console.log(`${stamp()} === 5. После погасания индикатор не возвращается сам ===`)
  await sleep(4000)
  check("без новых правок индикатор снова НЕ появился", (await indicator.count()) === 0)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}

console.log(failures === 0 ? "probe-sound-prep-indicator: OK" : `probe-sound-prep-indicator: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
