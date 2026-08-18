// Вопрос владельца (2026-08-18): «если отредактировать график, дождаться полного рендера спектра,
// выйти из программы, зайти снова и открыть файл, то спектр начинает считываться заново целиком?»
//
// Это ПРОБНИК: он ничего не утверждает, он проделывает ровно этот сценарий и печатает свидетелей в
// одном временном порядке:
//   * след сервера (source acquire / open ... acquireMs / analysisMs / chunk ...) — что делал бэкенд;
//   * состав дискового кэша ДО и ПОСЛЕ перезапуска — что появилось заново;
//   * стенные часы каждого шага.
//
// Ключ к ответу — не время на глаз, а СОСТАВ кэша: если после перезапуска на неизменном файле
// появляются НОВЫЕ .tileblob, значит спектр считается заново; если только читаются старые, значит
// заново делается что-то другое (например, пере-рендер источника), а спектр берётся с диска.
//
// Перезапуск ЧЕСТНЫЙ: сервер гасится и поднимается заново над ТОЙ ЖЕ песочницей, поэтому кэш
// (LOCALAPPDATA внутри песочницы) переживает его ровно так же, как при выходе из программы.
//
// Запуск: node src/probe-spectrum-restart-cache.ts [--headed]
//   MW_SANDBOX_DIR=<...>/uitest/corpus/forest node src/probe-spectrum-restart-cache.ts   (на корпусе)
import { readdir, readFile, stat } from "node:fs/promises"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { serverDir, startSandboxServer, type SandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3381)
const LOG_PATH = join(serverDir, "var", "ui-diag.log")

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))
const stamp = (): string => new Date().toISOString().slice(11, 23)

// --big: тот же сценарий на КОПИИ корпусной дорожки (1494 с). Копия, а не сам корпус: корпус —
// общая песочница прогонов, и правка в нём переживает этот пробник (откат делает только corpus-runner).
let sandbox: SandboxServer
if (process.argv.includes("--big")) {
  const { copyFile, mkdir } = await import("node:fs/promises")
  const { tmpdir } = await import("node:os")
  const bigDir = join(tmpdir(), "mindwave-uitest", `spectrum-big-${Date.now()}-${process.pid}`)
  await mkdir(join(bigDir, "files"), { recursive: true })
  await copyFile(
    join(import.meta.dirname, "..", "corpus", "forest", "files", "ForestMeditation", "ForestMeditation.gnaural"),
    join(bigDir, "files", "ForestMeditation.gnaural"),
  )
  sandbox = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
} else {
  sandbox = await startSandboxServer({ port: PORT })
}
const fixture = sandbox.fixturePaths[0]!
const cacheDir = join(sandbox.sandboxDir, "localappdata", "KKSoundCore", "cache")

interface CacheShot {
  readonly tiles: Set<string>
  readonly wavs: Set<string>
  readonly tileBytes: number
}

const shot = async (): Promise<CacheShot> => {
  const readDirSafe = async (aName: string): Promise<string[]> =>
    await readdir(join(cacheDir, aName)).catch(() => [])
  const tiles = await readDirSafe("spectrogram-overview")
  let tileBytes = 0
  for (const name of tiles) {
    tileBytes += (await stat(join(cacheDir, "spectrogram-overview", name)).catch(() => null))?.size ?? 0
  }
  return { tiles: new Set(tiles), wavs: new Set(await readDirSafe("audio-render")), tileBytes }
}

const realWavs = (aShot: CacheShot): string[] => [...aShot.wavs].filter((aName) => !aName.startsWith("."))

const diffShot = (aBefore: CacheShot, aAfter: CacheShot): string => {
  const newTiles = [...aAfter.tiles].filter((aName) => !aBefore.tiles.has(aName))
  const goneTiles = [...aBefore.tiles].filter((aName) => !aAfter.tiles.has(aName))
  const newWavs = realWavs(aAfter).filter((aName) => !aBefore.wavs.has(aName))
  return `тайлов ${aBefore.tiles.size} → ${aAfter.tiles.size} (новых ${newTiles.length}, исчезло ${goneTiles.length}), `
    + `WAV ${realWavs(aBefore).length} → ${realWavs(aAfter).length} (новых ${newWavs.length})`
}

/** Строки серверного следа, появившиеся после прошлой отметки. */
let logMark = 0
const takeTrail = async (): Promise<string[]> => {
  const lines = (await readFile(LOG_PATH, "utf8").catch(() => "")).split("\n")
  const fresh = lines.slice(logMark)
  logMark = lines.length
  return fresh.filter((aLine) =>
    /source acquire|acquireMs|chunk (render|disk-hit|reuse)|patch solo|background render/u.test(aLine))
}

/** Ждать, пока серверный след ЗАТИХНЕТ: это и есть «полный рендер закончился». */
const waitQuiet = async (aQuietMs = 8000, aMaxMs = 240_000): Promise<string[]> => {
  const collected: string[] = []
  const deadline = Date.now() + aMaxMs
  let lastActivity = Date.now()
  while (Date.now() < deadline) {
    const fresh = await takeTrail()
    if (fresh.length > 0) {
      collected.push(...fresh)
      lastActivity = Date.now()
    } else if (Date.now() - lastActivity >= aQuietMs) {
      break
    }
    await sleep(500)
  }
  return collected
}

const summarize = (aLines: readonly string[], aTag: string): void => {
  const kinds = new Map<string, number>()
  for (const line of aLines) {
    const key = /source acquire/u.test(line) ? "source acquire"
      : /acquireMs/u.test(line) ? "open"
      : /chunk disk-hit/u.test(line) ? "chunk disk-hit"
      : /chunk render/u.test(line) ? "chunk render"
      : /chunk reuse/u.test(line) ? "chunk reuse"
      : /background render/u.test(line) ? "background render"
      : "patch"
    kinds.set(key, (kinds.get(key) ?? 0) + 1)
  }
  const summary = [...kinds].map(([aKey, aCount]) => `${aKey}: ${aCount}`).join(", ")
  console.log(`  [${aTag}] строк следа: ${aLines.length} — ${summary === "" ? "нет" : summary}`)
  for (const line of aLines.filter((aLine) => /acquireMs/u.test(aLine))) {
    console.log(`    · ${line.slice(11, 175)}`)
  }
}

const openFile = async (aPage: Page): Promise<void> => {
  await aPage.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await aPage.waitForTimeout(1000)
  await preloadFixture(aPage, fixture)
}

const browser = await chromium.launch({ headless: !headed })
try {
  await takeTrail() // отметка: всё, что было в логе раньше, к делу не относится
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })

  console.log(`${stamp()} === 1. Открываем файл (холодный старт) ===`)
  const shot0 = await shot()
  const t1 = Date.now()
  await openFile(page)
  const trail1 = await waitQuiet()
  console.log(`  открытие и рендер заняли ${Math.round((Date.now() - t1) / 1000)} с`)
  summarize(trail1, "открытие")
  const shot1 = await shot()
  console.log(`  кэш: ${diffShot(shot0, shot1)}`)
  // Без этого замок ПРОХОДИТ САМ СОБОЙ: если приложение вообще не показало спектр (так вышло на
  // корпусной дорожке — она открывается без спектральной полосы), тайлов не появится ни на первом
  // открытии, ни после перезапуска, и «ноль пересчитанных» будет означать «ничего не считалось».
  check(
    "спектр вообще считался: после первого открытия в кэше есть тайлы",
    shot1.tiles.size > 0,
    `тайлов ${shot1.tiles.size} — сценарий не довёл дело до спектра, остальные проверки бессмысленны`,
  )

  console.log(`${stamp()} === 2. Правим точку и ждём ПОЛНОГО рендера ===`)
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 20_000 })
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.waitFor({ timeout: 20_000 })
  const was = await cell.inputValue()
  const now = String(Math.round((Number(was) + 17) * 1000) / 1000)
  const t2 = Date.now()
  await cell.fill(now)
  await cell.press("Enter")
  const trail2 = await waitQuiet()
  console.log(`  правка ${was} → ${now}; пересчёт занял ${Math.round((Date.now() - t2) / 1000)} с`)
  // --same-view: закрыть панель редактора и дать спектру перерисоваться в ТОЙ ЖЕ геометрии, в
  // которой файл открывается заново. Тайл ключуется геометрией вида (zoom + ширина канвы), поэтому
  // без этого шага после перезапуска пересчитываются тайлы, которых для новой правки просто не было.
  if (process.argv.includes("--same-view")) {
    await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 20_000 })
    const quiet = await waitQuiet()
    console.log(`  панель редактора закрыта, спектр перерисован в геометрии открытия (${quiet.length} строк следа)`)
  }
  summarize(trail2, "после правки")
  const shot2 = await shot()
  console.log(`  кэш: ${diffShot(shot1, shot2)}`)

  console.log(`${stamp()} === 3. Выходим из программы (гасим страницу и сервер) ===`)
  await page.close()
  await sandbox.stop()
  await sleep(1500)

  console.log(`${stamp()} === 4. Заходим снова и открываем ТОТ ЖЕ файл ===`)
  sandbox = await startSandboxServer({ port: PORT, sandboxDir: sandbox.sandboxDir, copyFixtures: false })
  await takeTrail()
  const page2 = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  const t3 = Date.now()
  await openFile(page2)
  const trail3 = await waitQuiet()
  console.log(`  открытие после перезапуска заняло ${Math.round((Date.now() - t3) / 1000)} с`)
  summarize(trail3, "после перезапуска")
  const shot3 = await shot()
  console.log(`  кэш: ${diffShot(shot2, shot3)}`)

  const newTiles = [...shot3.tiles].filter((aName) => !shot2.tiles.has(aName)).length
  const newWavs = realWavs(shot3).filter((aName) => !shot2.wavs.has(aName)).length
  console.log(`\n${stamp()} === ОТВЕТ ===`)
  console.log(`  тайлов спектра посчитано ЗАНОВО после перезапуска: ${newTiles}`)
  console.log(`  источников (WAV) отрендерено заново: ${newWavs}`)
  // --- Замок T-44 (TW1.1) -----------------------------------------------------------------------
  // Утверждение делается ТОЛЬКО при совпадающей геометрии вида: причина 2 (геометрия входит в ключ
  // тайла) чинить не решено, и требовать от неё нуля значит держать вечно красный тест не по своему
  // предмету.
  await page2.close()
  if (process.argv.includes("--same-view")) {
    check(
      "после перезапуска спектр НЕ пересчитывается: ни одного нового тайла (F-0029, причина 1)",
      newTiles === 0,
      `посчитано заново ${newTiles} — значит унаследованные в памяти окна на диск не попали`,
    )
    check(
      "источник не пере-рендерен: кэш готового WAV пережил перезапуск",
      newWavs === 0,
      `отрендерено заново ${newWavs}`,
    )
  } else {
    console.log("  (без --same-view утверждений нет: это диагностический прогон)")
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}

console.log(failures === 0 ? "probe-spectrum-restart-cache: OK" : `probe-spectrum-restart-cache: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
