// Замок F-0104 (план docs/loopback-guard-patch-temp, шаг LGT3.1, гвард QA-I81): временный кусок заплатки
// спектрограммы не переживает ни свою надобность, ни свой процесс.
//
// Находка (триаж 2026-10-17): правка точки на корпусной дорожке синтезирует кусок изменённого отрезка
// (~97 МБ на набор «соло») во временный каталог %TEMP%\ir82-patch-*, кусок публикуется в кэш кусков, а
// временный оригинал остаётся до закрытия сокета; сервер, убитый по PID при открытом браузере (так
// перезапускает дев-наблюдатель `bun run dev`, GCY-D30, и так умирает процесс при сбое), оставлял каталог
// навсегда — к 2026-10-17 их было 864, 2,4 ГБ. Исправление (LGT-D4…D7): кусок синтезируется в каталоге
// ПРОЦЕССА под корнем данных хоста (`cache/spectrogram-chunk-temp/<pid>-<момент создания>`), опубликованный
// кусок не держит оригинал, а каталоги процессов, которых больше нет, подбирает следующий старт.
//
// МЕРА — три свидетеля из одного прогона:
//   [A] во время заплатки кусок действительно лежал в каталоге процесса под корнем данных — страховка от
//       холостого прогона: без неё «временных кусков нет» было бы истинно само по себе (правка без синтеза,
//       кусок из кэша, кусок не там);
//   [B] когда звук всех наборов ГОТОВ, в каталоге процесса нет ни одного куска, а опубликованный — в кэше
//       кусков (LGT-D4);
//   [C] сервер убит по PID (`sandbox.stop()` — `taskkill /T /F`, браузер открыт): каталог убитого процесса
//       остался (предпосылка — иначе подбирать нечего), сервер поднят снова НА ТОЙ ЖЕ песочнице, и
//       каталога убитого процесса больше нет (LGT-D7);
//   [D] за весь прогон в %TEMP% не появилось ни одного нового ir82-patch-* (LGT-D5).
//
// Копия корпусной дорожки, как у T-48: на малой фикстуре кусок мал и синтезируется мгновенно, а в корпусе
// голос 0 замьючен проектом — правка неслышима, синтеза нет. Значение правки уникально на прогон: кэш
// кусков контент-адресный, и повтор того же значения отдал бы кусок с диска без синтеза.
//
// Запуск: node src/scenario-patch-temp-cleanup.ts [--headed]
import { copyFile, mkdir, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusGnauralPath } from "./corpus-seed.ts"
import { dataRootOf } from "./project-dir.ts"
import { startSandboxServer, uiDiagTrail, type SandboxServer } from "./sandbox.ts"
import { createRenderWatch, createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3384)

const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))
const stamp = (): string => new Date().toISOString().slice(11, 23)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const list = async (aDir: string): Promise<string[]> => await readdir(aDir).catch(() => [] as string[])
const systemTemp = tmpdir()
const tempPatchDirs = async (): Promise<Set<string>> =>
  new Set((await list(systemTemp)).filter((aName) => aName.startsWith("ir82-patch-")))
const tempBefore = await tempPatchDirs()

// Копия корпусной дорожки (см. шапку).
const bigDir = join(systemTemp, "mindwave-uitest", `patch-temp-${Date.now()}-${process.pid}`)
await mkdir(join(bigDir, "files"), { recursive: true })
await copyFile(await corpusGnauralPath(), join(bigDir, "files", "ForestMeditation.gnaural"))
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
const fixture = sandbox.fixturePaths[0]!
const chunkTempRoot = join(dataRootOf(bigDir), "cache", "spectrogram-chunk-temp")
const chunkCacheDir = join(dataRootOf(bigDir), "cache", "spectrogram-chunks")

/** Куски в каталогах процессов: `<процесс>/<ir82-patch-…>` для каждого. */
const tempChunks = async (): Promise<string[]> => {
  const found: string[] = []
  for (const owner of await list(chunkTempRoot)) {
    for (const dir of await list(join(chunkTempRoot, owner))) found.push(`${owner}/${dir}`)
  }
  return found
}

// [A] наблюдатель: кусок синтезируется секунды (корпус, ~97 МБ), опрос раз в 150 мс его застаёт.
const seenTempChunks = new Set<string>()
let watching = true
const watcher = (async () => {
  while (watching) {
    for (const chunk of await tempChunks()) seenTempChunks.add(chunk)
    await sleep(150)
  }
})()

const trailCursor = createUiDiagCursor(uiDiagTrail)
const takeTrail = async (): Promise<string[]> => await trailCursor.take()

/** Ждать, пока след затихнет: рендеры открытия закончились (образец T-48). */
const renderIsLive = createRenderWatch()
const waitQuiet = async (aQuietMs = 8000, aMaxMs = 300_000): Promise<void> => {
  const deadline = Date.now() + aMaxMs
  let lastActivity = Date.now()
  while (Date.now() < deadline) {
    const lines = await takeTrail()
    const fresh = lines.filter((aLine) =>
      /source acquire|acquireMs|chunk |patch solo|background render|wav (взят|ОТРЕНДЕРЕН|дождался|СОБРАН)/u.test(aLine))
    if (renderIsLive(lines) || fresh.length > 0) lastActivity = Date.now()
    else if (Date.now() - lastActivity >= aQuietMs) return
    await sleep(500)
  }
}

const BG_LINE = /^(\S+) server \| background render solo=(\S+) ms=\d+ состояние=(ГОТОВ|УСТАРЕЛ)/u
const PATCH_LINE = /server \| patch solo=\S+ ms=\d+ ranges=/u
const CHUNK_RENDER_LINE = /server \| chunk render \d+-\d+ ms=\d+/u

const browser = await chromium.launch({ headless: !headed })
try {
  await takeTrail() // отметка: прошлые строки к делу не относятся
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })

  console.log(`${stamp()} === 1. Открываем копию корпусной дорожки и ждём конца рендеров открытия ===`)
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await waitQuiet()

  console.log(`${stamp()} === 2. Правим точку в середине дорожки — заплатка синтезирует кусок ===`)
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 25_000 })
  await page.locator('td[data-step-field="baseFreq"][data-step-row^="0:"] input').first().waitFor({ timeout: 25_000 })
  const rows = await page.locator('td[data-step-field="baseFreq"][data-step-row^="0:"]').count()
  // Не первая точка (кусок = весь файл) и не последняя (QA-I01, no-op) — как у T-48.
  const editRow = Math.min(Math.floor(rows * 0.7), rows - 2)
  const cell = page.locator(`td[data-step-field="baseFreq"][data-step-row="0:${editRow}"] input`).first()
  await cell.waitFor({ timeout: 25_000 })
  const was = await cell.inputValue()
  const delta = 5 + (process.pid % 13) + (Date.now() % 7) / 10
  await cell.fill(String(Math.round((Number(was) + delta) * 1000) / 1000))
  await cell.press("Enter")
  console.log(`${stamp()}   правка 0:${editRow} (${was} → +${delta})`)

  // Ждём: заплатка прошла, все объявившиеся наборы «соло» ГОТОВ, след молчит ≥ 6 с (образец T-48).
  const lastState = new Map<string, string>()
  let patched = false
  let chunkRenders = 0
  const deadline = Date.now() + 300_000
  let lastLineAt = Date.now()
  while (Date.now() < deadline) {
    let sawNew = false
    for (const line of await takeTrail()) {
      if (CHUNK_RENDER_LINE.test(line)) chunkRenders += 1
      if (PATCH_LINE.test(line)) {
        patched = true
        sawNew = true
      }
      const match = BG_LINE.exec(line.trim())
      if (match === null) continue
      sawNew = true
      lastState.set(match[2]!, match[3]!)
    }
    if (sawNew) lastLineAt = Date.now()
    const states = [...lastState.values()]
    if (patched && states.length > 0 && states.every((aState) => aState === "ГОТОВ") && Date.now() - lastLineAt >= 6000) break
    await sleep(250)
  }
  const statesText = [...lastState].map(([aSolo, aState]) => `${aSolo}=${aState}`).join(", ") || "не объявлялись"
  console.log(`${stamp()}   заплатка: ${patched ? "прошла" : "НЕ ПРОШЛА"}; синтезов куска: ${chunkRenders}; наборы: ${statesText}`)

  console.log(`\n${stamp()} === [A] кусок синтезировался в каталоге процесса под корнем данных ===`)
  check(
    "правка прошла заплаткой и синтезировала кусок (иначе временным кускам неоткуда взяться)",
    patched && chunkRenders > 0,
    `заплатка ${patched ? "да" : "нет"}, строк «chunk render»: ${chunkRenders}`,
  )
  check(
    "во время заплатки кусок лежал в cache/spectrogram-chunk-temp/<процесс>/ корня данных хоста",
    seenTempChunks.size > 0,
    seenTempChunks.size > 0 ? [...seenTempChunks].join(", ") : `в ${chunkTempRoot} за прогон не появилось ни одного куска`,
  )

  console.log(`\n${stamp()} === [B] звук ГОТОВ — временного куска нет, опубликованный в кэше ===`)
  check(
    "звук всех наборов «соло» доведён до ГОТОВ (иначе уборка мерилась бы посреди работы)",
    lastState.size > 0 && [...lastState.values()].every((aState) => aState === "ГОТОВ"),
    `наборы: ${statesText}`,
  )
  const leftAfterPatch = await tempChunks()
  check(
    "после заплатки в каталоге процесса нет ни одного временного куска (LGT-D4)",
    leftAfterPatch.length === 0,
    leftAfterPatch.length === 0 ? "" : `остались: ${leftAfterPatch.join(", ")}`,
  )
  const cached = (await list(chunkCacheDir)).filter((aName) => aName.endsWith(".wav"))
  check("опубликованный кусок лежит в кэше кусков", cached.length > 0, `кусков в кэше: ${cached.length}`)

  console.log(`\n${stamp()} === [C] сервер убит по PID при открытом браузере, поднят снова на той же песочнице ===`)
  const killedPid = sandbox.pid
  await sandbox.stop() // taskkill /PID … /T /F — как дев-наблюдатель и как сбой: dispose не зовётся
  const leftByKilled = await list(chunkTempRoot)
  console.log(`${stamp()}   убит pid=${String(killedPid)}; в ${chunkTempRoot}: ${leftByKilled.join(", ") || "пусто"}`)
  check(
    "убитый процесс оставил свой каталог (предпосылка: иначе подбирать нечего и [C] прошёл бы сам собой)",
    leftByKilled.length > 0,
    leftByKilled.length > 0 ? "" : "каталогов процессов нет — смерть по PID ничего не оставила",
  )
  sandbox = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
  // Подбор идёт на старте модуля без ожидания — ждём условие, а не время.
  const reapDeadline = Date.now() + 60_000
  let stillThere = leftByKilled
  while (Date.now() < reapDeadline) {
    const now = new Set(await list(chunkTempRoot))
    stillThere = leftByKilled.filter((aName) => now.has(aName))
    if (stillThere.length === 0) break
    await sleep(250)
  }
  check(
    "новый старт убрал каталоги убитого процесса (LGT-D7)",
    leftByKilled.length > 0 && stillThere.length === 0,
    stillThere.length === 0 ? "" : `через 60 с остались: ${stillThere.join(", ")}`,
  )
  await page.close()
} finally {
  watching = false
  await watcher
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}

console.log(`\n${stamp()} === [D] %TEMP% не тронут ===`)
const tempAfter = await tempPatchDirs()
const newTemp = [...tempAfter].filter((aName) => !tempBefore.has(aName))
check(
  "за прогон в %TEMP% не появилось ни одного ir82-patch-* (LGT-D5)",
  newTemp.length === 0,
  newTemp.length === 0 ? "" : `новые: ${newTemp.join(", ")}`,
)

console.log(failures === 0 ? "scenario-patch-temp-cleanup: OK" : `scenario-patch-temp-cleanup: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
