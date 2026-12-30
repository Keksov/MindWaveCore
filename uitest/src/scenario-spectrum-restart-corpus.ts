// Перепроверка F-0029 на ТОЙ ЖЕ величине, на которой её наблюдал владелец: «отредактировать
// график, дождаться полного рендера спектра, выйти из программы, зайти снова и открыть файл — и
// спектр начинает считываться заново целиком».
//
// Почему отдельно от T-44 (probe-spectrum-restart-cache.ts): тот замок стоит на МАЛОЙ фикстуре
// (5173 кадра) и меряет состав тайлового кэша. Приёмка spectrum-tile-warm (TW4.1) провалилась
// именно на разнице масштабов: на малой фикстуре в памяти сессии лежал ВЕСЬ набор тайлов, на
// настоящей дорожке — треть, а главное, 95% времени открытия уходило вообще не на спектр, а на
// повторный синтез WAV (acquireMs/analysisMs в следе владельца: 9244/325, 6663/319, 13285/749).
// Эту часть починил план wav-splice-assembly (F-0032). Здесь проверяется, что от симптома после
// этого ничего не осталось — на копии корпусной дорожки (1494 с, 31 голос).
//
// МЕРА — не «время на глаз», а три свидетеля из одного прогона:
//   * след: чем ответил источник после перезапуска — «wav взят из кэша» / «СОБРАН» / «ОТРЕНДЕРЕН
//     ЗАНОВО», и его acquireMs против analysisMs;
//   * состав дискового кэша тайлов до и после перезапуска — сколько окон спектра посчиталось заново;
//   * стенные часы от открытия до ПОСЛЕДНЕЙ активности (следа или нового тайла) — то самое время,
//     которое человек видит как «рисуется заново».
//
// Ожидание ЧЕСТНОЕ: сначала ждём, пока работа НАЧНЁТСЯ, и только потом — пока затихнет. Прежний
// пробник на этой дорожке объявлял тишину до того, как что-либо началось (8 с терпения на файле,
// у которого один только синтез идёт 6-8 с), и мерил гонку вместо сценария.
//
// Запуск: node src/scenario-spectrum-restart-corpus.ts [--headed] [--keep-panel]
//   --keep-panel — выйти, НЕ закрывая панель редактора: геометрия вида при открытии другая, и это
//                  причина 2 (геометрия входит в ключ тайла), чинить которую владелец не решал.
import { copyFile, mkdir, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusGnauralPath } from "./corpus-seed.ts"
import { dataRootOf } from "./project-dir.ts"
import { startSandboxServer, uiDiagTrail, type SandboxServer } from "./sandbox.ts"
import { createRenderWatch, createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const keepPanel = process.argv.includes("--keep-panel")
const PORT = uitestPort(3386)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))
const stamp = (): string => new Date().toISOString().slice(11, 23)

// Копия корпусной дорожки, а не сам корпус: правка в корпусе пережила бы прогон (откат делает
// только corpus-runner), а контент-адресный кэш корпуса отдал бы готовый WAV прошлого прогона.
const bigDir = join(tmpdir(), "mindwave-uitest", `spectrum-restart-${Date.now()}-${process.pid}`)
await mkdir(join(bigDir, "files"), { recursive: true })
await copyFile(
  await corpusGnauralPath(),
  join(bigDir, "files", "ForestMeditation.gnaural"),
)
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
const fixture = sandbox.fixturePaths[0]!
const tileDir = join(dataRootOf(bigDir), "cache", "spectrogram-overview")

const tiles = async (): Promise<Set<string>> => new Set(await readdir(tileDir).catch(() => []))

/**
 * Завершённые строки следа после прошлой отметки (обрезанный хвост теряется навсегда — T-48).
 * Курсором по байтам (F-0102): полное чтение на каждом тике, со строками, которые `settle` оставляет
 * себе, держало по копии лога на строку — процесс сценария до 1,1 ГБ на логе 22 МБ.
 */
const trailCursor = createUiDiagCursor(uiDiagTrail)
const takeTrail = async (): Promise<string[]> => await trailCursor.take()

const INTERESTING = /source acquire|acquireMs|chunk (render|disk-hit|reuse)|patch solo|background render|tile warm|wav (взят|ОТРЕНДЕРЕН|дождался|СОБРАН)/u

interface Settled {
  readonly lines: string[]
  /** Момент последней активности: последняя строка следа ИЛИ появление нового тайла. */
  readonly lastActivityAt: number
  readonly started: boolean
}

/**
 * Ждать, пока работа НАЧНЁТСЯ (до aStartMs), затем — пока затихнет: ни строк следа, ни новых
 * тайлов aQuietMs подряд. Возвращает момент последней активности, поэтому измеренное время НЕ
 * включает само ожидание тишины.
 */
const renderIsLive = createRenderWatch()
const settle = async (aQuietMs = 8000, aStartMs = 90_000, aMaxMs = 600_000): Promise<Settled> => {
  const lines: string[] = []
  const t0 = Date.now()
  let known = await tiles()
  let started = false
  let lastActivityAt = Date.now()
  while (Date.now() - t0 < aMaxMs) {
    const taken = await takeTrail()
    const rendering = renderIsLive(taken)
    const fresh = taken.filter((aLine) => INTERESTING.test(aLine))
    const now = await tiles()
    const grew = [...now].some((aName) => !known.has(aName))
    known = now
    if (rendering || fresh.length > 0 || grew) {
      lines.push(...fresh)
      started = true
      lastActivityAt = Date.now()
    } else if (started && Date.now() - lastActivityAt >= aQuietMs) {
      break
    } else if (!started && Date.now() - t0 >= aStartMs) {
      break // работа так и не началась — пусть это увидит проверка, а не молчаливый «ноль»
    }
    await sleep(400)
  }
  return { lines, lastActivityAt, started }
}

const summarize = (aLines: readonly string[], aTag: string): void => {
  const kinds = new Map<string, number>()
  for (const line of aLines) {
    const key = /wav (взят|ОТРЕНДЕРЕН|СОБРАН|дождался)/u.exec(line)?.[0]
      ?? (/acquireMs/u.test(line) ? "open"
        : /chunk disk-hit/u.test(line) ? "chunk disk-hit"
        : /chunk render/u.test(line) ? "chunk render"
        : /chunk reuse/u.test(line) ? "chunk reuse"
        : /background render/u.test(line) ? "background render"
        : /tile warm/u.test(line) ? "tile warm"
        : /source acquire/u.test(line) ? "source acquire"
        : "patch")
    kinds.set(key, (kinds.get(key) ?? 0) + 1)
  }
  console.log(`  [${aTag}] строк следа: ${aLines.length} — ${[...kinds].map(([aK, aN]) => `${aK}: ${aN}`).join(", ") || "нет"}`)
  for (const line of aLines.filter((aLine) => /acquireMs|wav (взят|ОТРЕНДЕРЕН|СОБРАН)|tile warm/u.test(aLine))) {
    console.log(`    · ${line.slice(11, 185)}`)
  }
}

const openFile = async (aPage: Page): Promise<void> => {
  await aPage.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await aPage.waitForTimeout(1000)
  await preloadFixture(aPage, fixture)
}

/** Все объявившиеся наборы «соло» дошли до ГОТОВ (T-48: только ГОТОВ переживает выход). */
const BG_LINE = /background render solo=(\S+) ms=\d+ состояние=(ГОТОВ|УСТАРЕЛ)/u
const readyOf = (aLines: readonly string[]): Map<string, string> => {
  const state = new Map<string, string>()
  for (const line of aLines) {
    const match = BG_LINE.exec(line)
    if (match !== null) state.set(match[1]!, match[2]!)
  }
  return state
}

const browser = await chromium.launch({ headless: !headed })
try {
  await takeTrail()
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })

  console.log(`${stamp()} === 1. Первое открытие корпусной дорожки (холодный кэш) ===`)
  const t1 = Date.now()
  await openFile(page)
  const s1 = await settle()
  const tiles1 = await tiles()
  console.log(`  до последней активности: ${((s1.lastActivityAt - t1) / 1000).toFixed(1)} с; тайлов в кэше: ${tiles1.size}`)
  summarize(s1.lines, "первое открытие")
  check(
    "спектр действительно рисовался: после первого открытия в кэше есть тайлы",
    tiles1.size > 0,
    tiles1.size > 0 ? "" : "тайлов 0 — сценарий не довёл дело до спектра, остальные меры бессмысленны",
  )

  console.log(`${stamp()} === 2. Правим точку в середине и ждём ПОЛНОГО рендера (сценарий владельца) ===`)
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 30_000 })
  await page.locator('td[data-step-field="baseFreq"][data-step-row^="0:"] input').first().waitFor({ timeout: 30_000 })
  const rows = await page.locator('td[data-step-field="baseFreq"][data-step-row^="0:"]').count()
  // Точка на ~70% длины — как правил владелец (697 с и 766 с из 1494 с). Правка ПЕРВОЙ точки
  // обесценивает звук с нулевого кадра: кусок заплатки = весь файл, и сборка перестаёт отличаться
  // от пере-синтеза (урок T-48). Значение уникально на прогон: кэш контент-адресный.
  const editRow = Math.min(Math.floor(rows * 0.7), rows - 2)
  const cell = page.locator(`td[data-step-field="baseFreq"][data-step-row="0:${editRow}"] input`).first()
  await cell.waitFor({ timeout: 30_000 })
  const was = await cell.inputValue()
  const delta = 7 + (process.pid % 11)
  await cell.fill(String(Math.round((Number(was) + delta) * 1000) / 1000))
  await cell.press("Enter")
  const t2 = Date.now()
  const s2 = await settle()
  console.log(`  правка 0:${editRow} (${was} → +${delta}); до последней активности: ${((s2.lastActivityAt - t2) / 1000).toFixed(1)} с`)
  summarize(s2.lines, "после правки")
  const states = readyOf(s2.lines)
  console.log(`  состояние наборов «соло» на момент выхода: ${[...states].map(([aK, aV]) => `${aK}=${aV}`).join(", ") || "не объявлялись"}`)
  const patched = s2.lines.some((aLine) => /patch solo=\S+ ms=\d+ ranges=/u.test(aLine))
  check(
    "правка прошла путём заплатки (случай владельца)",
    patched,
    patched ? "" : "ни одной строки «patch solo=… ranges=…» — правка пошла другим путём",
  )
  check(
    "звук ВСЕХ наборов доведён до ГОТОВ до выхода (иначе меряется «вышел раньше времени», а не F-0029)",
    states.size > 0 && [...states.values()].every((aState) => aState === "ГОТОВ"),
    `состояния: ${[...states].map(([aK, aV]) => `${aK}=${aV}`).join(", ") || "нет"}`,
  )

  if (!keepPanel) {
    console.log(`${stamp()} === 2б. Закрываем панель редактора: выходим в той геометрии, в которой откроемся ===`)
    const t2b = Date.now()
    await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 30_000 })
    const s2b = await settle(8000, 20_000)
    console.log(`  перерисовка в геометрии открытия: ${s2b.started ? `${((s2b.lastActivityAt - t2b) / 1000).toFixed(1)} с` : "нечего было пересчитывать"}`)
  }
  const tiles2 = await tiles()
  console.log(`  тайлов в кэше перед выходом: ${tiles2.size}`)

  console.log(`${stamp()} === 3. Выходим из программы ===`)
  await page.close()
  await sandbox.stop()
  await sleep(1500)

  console.log(`${stamp()} === 4. Заходим снова и открываем ТОТ ЖЕ файл ===`)
  sandbox = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
  await takeTrail()
  const page2 = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  const t3 = Date.now()
  await openFile(page2)
  const s3 = await settle()
  const tiles3 = await tiles()
  const openSec = (s3.lastActivityAt - t3) / 1000
  console.log(`  до последней активности: ${openSec.toFixed(1)} с`)
  summarize(s3.lines, "после перезапуска")
  await page2.close()

  const newTiles = [...tiles3].filter((aName) => !tiles2.has(aName)).length
  const resynth = s3.lines.filter((aLine) => /wav ОТРЕНДЕРЕН ЗАНОВО/u.test(aLine))
  const fromCache = s3.lines.filter((aLine) => /wav (взят из кэша|СОБРАН)/u.test(aLine))
  const acquire = [...s3.lines.join("\n").matchAll(/acquireMs=(\d+) analysisMs=(\d+)/gu)]
    .map((aMatch) => ({ acquire: Number(aMatch[1]), analysis: Number(aMatch[2]) }))
  const acquireMax = acquire.length === 0 ? 0 : Math.max(...acquire.map((aEach) => aEach.acquire))
  const analysisMax = acquire.length === 0 ? 0 : Math.max(...acquire.map((aEach) => aEach.analysis))

  console.log(`\n${stamp()} === ОТВЕТ (${keepPanel ? "панель редактора осталась открытой — причина 2 в игре" : "геометрия выхода = геометрия открытия"}) ===`)
  console.log(`  открытие после перезапуска до последней активности: ${openSec.toFixed(1)} с`)
  console.log(`  источник: пере-синтезов ${resynth.length}, из кэша/сборкой ${fromCache.length}; acquireMs max=${acquireMax}, analysisMs max=${analysisMax}`)
  console.log(`  тайлов спектра посчитано ЗАНОВО: ${newTiles} (в кэше было ${tiles2.size}, стало ${tiles3.size})`)

  check(
    "источник НЕ пере-синтезируется: WAV правки пережил выход (симптом F-0029 на 95% был об этом)",
    resynth.length === 0,
    resynth.length === 0 ? "" : `${resynth.length} строк «wav ОТРЕНДЕРЕН ЗАНОВО»: ${resynth[0]?.slice(11, 140)}`,
  )
  // Утверждение о тайлах — только при СОВПАДАЮЩЕЙ геометрии, как в T-44: геометрия входит в ключ
  // тайла (причина 2), чинить её владелец не решал, и требовать нуля от --keep-panel значило бы
  // держать вечно красный тест не по своему предмету.
  if (!keepPanel) {
    check(
      "спектр не пересчитывается заново: ни одного нового тайла (причина 1 на НАСТОЯЩЕЙ дорожке)",
      newTiles === 0,
      newTiles === 0 ? "" : `посчитано заново ${newTiles} — унаследованные в памяти окна не доехали на диск`,
    )
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}

console.log(failures === 0 ? "scenario-spectrum-restart-corpus: OK" : `scenario-spectrum-restart-corpus: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
