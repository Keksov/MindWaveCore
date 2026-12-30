// РАЗОВЫЙ пробник SA2.2 (SA-D4, вторая половина): на КОПИИ корпусной дорожки собранный WAV
// байт-в-байт равен честному полному рендеру той же ревизии.
//
// Как: правка → фоновая подготовка СОБИРАЕТ WAV (след «wav СОБРАН…») → sha256; затем сервер
// гасится, собранный файл удаляется, сервер поднимается над той же песочницей (свежая сессия — без
// рецепта) и открытие синтезирует тот же контент ЧЕСТНО («ОТРЕНДЕРЕН ЗАНОВО») в тот же путь кэша
// (имя = отпечаток содержимого) → sha256 сравнивается.
//
// Диагностический, в tests.json не идёт: юнит SA-D4 держит правило в каждом прогоне, корпусная
// сверка — разовая (см. план wav-splice-assembly).
// Запуск: node src/probe-sa22-splice-compare.ts
import { createHash } from "node:crypto"
import { copyFile, mkdir, readFile, rm } from "node:fs/promises"
import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer, uiDiagTrail, type SandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { createRenderWatch } from "./ui-diag-trail.ts"

const PORT = uitestPort(3386)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const bigDir = join(tmpdir(), "mindwave-uitest", `splice-cmp-${Date.now()}-${process.pid}`)
await mkdir(join(bigDir, "files"), { recursive: true })
await copyFile(
  join(import.meta.dirname, "..", "corpus", "forest", "files", "ForestMeditation", "ForestMeditation.gnaural"),
  join(bigDir, "files", "ForestMeditation.gnaural"),
)
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
const fixture = sandbox.fixturePaths[0]!
const renderCacheDir = join(bigDir, "localappdata", "KKSoundCore", "cache", "audio-render")

let logMark = 0
const takeTrail = async (): Promise<string[]> => {
  const text = await uiDiagTrail.readText()
  const lines = text.slice(0, text.lastIndexOf("\n") + 1).split("\n")
  lines.pop() // только завершённые строки: гонка с дозаписью теряла обрезанный хвост
  if (lines.length < logMark) logMark = 0
  const fresh = lines.slice(logMark)
  logMark = lines.length
  return fresh
}
const waitTrail = async (aPattern: RegExp, aMaxMs: number): Promise<string | null> => {
  const deadline = Date.now() + aMaxMs
  while (Date.now() < deadline) {
    for (const line of await takeTrail()) {
      const match = aPattern.exec(line)
      if (match !== null) return match[1] ?? line
    }
    await sleep(500)
  }
  return null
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
const sha256 = async (aPath: string): Promise<string> =>
  createHash("sha256").update(await readFile(aPath)).digest("hex")

const browser = await chromium.launch({ headless: true })
try {
  await takeTrail()
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  console.log("=== 1. Открытие, правка, ждём сборку ===")
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await waitQuiet()

  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 25_000 })
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.waitFor({ timeout: 25_000 })
  const was = await cell.inputValue()
  await cell.fill(String(Math.round((Number(was) + 23) * 1000) / 1000))
  await cell.press("Enter")

  const assembledName = await waitTrail(/wav СОБРАН из прошлого WAV \+ куска solo=mix.*файл=(\S+)/u, 120_000)
  check("след сказал «wav СОБРАН…» для mix", assembledName !== null, "сборки не случилось")
  if (assembledName === null) throw new Error("nothing to compare")
  await waitQuiet()

  const assembledPath = join(renderCacheDir, assembledName)
  check("собранный файл лежит в кэше", existsSync(assembledPath), assembledPath)
  const assembledSha = await sha256(assembledPath)
  console.log(`  собранный: ${assembledName} sha256=${assembledSha.slice(0, 16)}…`)

  console.log("=== 2. Гасим сервер, удаляем собранный WAV, поднимаемся заново — честный синтез ===")
  await page.close()
  await sandbox.stop()
  await rm(assembledPath, { force: true })
  await sleep(1000)
  sandbox = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
  await takeTrail()
  const page2 = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await page2.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page2.waitForTimeout(1000)
  await preloadFixture(page2, fixture)
  const resynth = await waitTrail(/wav ОТРЕНДЕРЕН ЗАНОВО solo=mix.*файл=(\S+)/u, 240_000)
  await waitQuiet()
  check("тот же контент синтезирован честно в тот же путь", resynth === assembledName, `синтезирован: ${resynth}`)
  const fullSha = existsSync(assembledPath) ? await sha256(assembledPath) : "<нет файла>"
  console.log(`  полный рендер: sha256=${fullSha.slice(0, 16)}…`)
  check("СБОРКА БАЙТ-В-БАЙТ РАВНА ПОЛНОМУ РЕНДЕРУ (SA-D4, корпус)", fullSha === assembledSha,
    `собранный ${assembledSha.slice(0, 16)} != полный ${fullSha.slice(0, 16)}`)
  await page2.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
console.log(failures === 0 ? "probe-sa22-splice-compare: OK" : `probe-sa22-splice-compare: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
