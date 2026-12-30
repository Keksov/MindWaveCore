// F-0030 — сколько НЕПРАВДЫ владелец видит на спектре после правки и как долго.
//
// Предыдущие измерения шли по данным: звук после правки различается на 99.8% файла, а графику
// объявлено два окна изменения, и два тайла остались жить с дореактными значениями. Здесь тот же
// вопрос задаётся ЭКРАНУ: пиксели канвы после правки сравниваются с пикселями честного пересчёта
// того же самого содержимого в той же геометрии.
//
// Как получается «честный пересчёт»: сервер гасится и поднимается заново, страница перезагружается —
// ни один кэш (ни клиентский, ни серверный в памяти) не переживает этого, и картинка рисуется из
// того, что есть на диске под НОВЫМ содержимым. Разница двух картинок — ровно то, что показано
// неправдой.
//
// Мера — по СТОЛБЦАМ канвы: столбец есть момент времени, поэтому «доля неверных столбцов» читается
// как «доля времени, показанная неверно», и сразу видно, ГДЕ именно.
//
// Контроль обязателен: два чтения одной и той же неизменной картинки обязаны совпасть до пикселя.
// Без него любая разница могла бы оказаться дрожью самой меры.
//
// QA-I09 (замок с 2026-10-22): «после правки график не просто перерисовывается, а меняется». Сравнение
// с честным пересчётом одно его не держит: если правка не дошла вовсе (не зафиксировалась, ушла не в
// тот голос), картинка «до», картинка «после» и пересчёт совпадают — и проверка проходила бы сама
// собой. Поэтому ещё две: честный пересчёт ЗАМЕТНО отличается от картинки до правки (предпосылка —
// правка вправду меняет спектр), и экран сразу после правки ЗАМЕТНО отличается от картинки до неё.
// Вместе со сравнением с пересчётом это и ловит три дефекта, из которых правило родилось: плитка из
// кэша с до-правочными пикселями (JF8.4), блюр, не снятый с пересчитанного фрагмента (JF8.3, блюр
// рисуется на этой же канве — ctx.filter), и неснятое зерно поверх резкого фрагмента.
//
// Запуск: node src/probe-spectrum-stale-pixels.ts [--headed]
import { stat } from "node:fs/promises"
import { tmpdir } from "node:os"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer, uiDiagTrail, type SandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { createRenderWatch } from "./ui-diag-trail.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3382)
const CANVAS = "canvas.spectrogram-view__canvas"

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

let sandbox: SandboxServer = await startSandboxServer({ port: PORT })
const fixture = sandbox.fixturePaths[0]!

/** Ждать, пока серверный след затихнет — «рендер закончился». */
let logMark = 0
const renderIsLive = createRenderWatch()
const waitQuiet = async (aQuietMs = 6000, aMaxMs = 120_000): Promise<void> => {
  const deadline = Date.now() + aMaxMs
  let lastActivity = Date.now()
  for (;;) {
    const lines = (await uiDiagTrail.readText()).split("\n")
    const rendering = renderIsLive(lines.slice(logMark))
    const fresh = lines.slice(logMark).filter((aLine) => /source acquire|acquireMs|chunk |patch solo|tile warm/u.test(aLine))
    logMark = lines.length
    if (rendering || fresh.length > 0) lastActivity = Date.now()
    if (Date.now() - lastActivity >= aQuietMs || Date.now() > deadline) return
    await sleep(500)
  }
}

interface Shot {
  readonly width: number
  readonly height: number
  /** По одной подписи на столбец пикселей: столбец — это момент времени. */
  readonly columns: readonly number[]
  /** Сами пиксели (base64 RGBA): без них видно ЕСТЬ ли разница, но не видно, ВИДНА ли она глазу. */
  readonly pixels: string
}

/**
 * Снимок КАРТИНКИ, а не данных: читается то же самое, что видит глаз. Подпись столбца — сумма
 * байтов с чередующимся весом (простая свёртка, которой хватает: нас интересует «столбец другой»,
 * а не «насколько»).
 */
const shoot = async (aPage: Page): Promise<Shot> =>
  await aPage.evaluate((aSelector) => {
    const canvas = document.querySelector(aSelector) as HTMLCanvasElement | null
    if (canvas === null) return { width: 0, height: 0, columns: [] }
    const ctx = canvas.getContext("2d")
    if (ctx === null) return { width: 0, height: 0, columns: [] }
    const { width, height } = canvas
    const data = ctx.getImageData(0, 0, width, height).data
    const columns: number[] = []
    for (let x = 0; x < width; x += 1) {
      let acc = 0
      for (let y = 0; y < height; y += 1) {
        const i = (y * width + x) * 4
        acc = (acc + data[i]! * 7 + data[i + 1]! * 13 + data[i + 2]! * 17 + y) % 2147483647
      }
      columns.push(acc)
    }
    let binary = ""
    for (let i = 0; i < data.length; i += 1) binary += String.fromCharCode(data[i]!)
    return { width, height, columns, pixels: btoa(binary) }
  }, CANVAS)

/**
 * НАСКОЛЬКО картинки различаются, а не только различаются ли. Без этого «столбец не совпал» врёт в
 * обе стороны: разница в один уровень из 255 неотличима глазом, но точным сравнением считается
 * неправдой. Порог видимости взят с запасом — 8 уровней (3%) заметны на градиенте спектра.
 */
const VISIBLE_DELTA = 8
const pixelDelta = (aLeft: Shot, aRight: Shot): {
  readonly maxDelta: number
  readonly meanDelta: number
  readonly visibleColumns: number
} => {
  const left = Buffer.from(aLeft.pixels, "base64")
  const right = Buffer.from(aRight.pixels, "base64")
  const width = aLeft.width
  let maxDelta = 0
  let sum = 0
  let counted = 0
  const visible = new Set<number>()
  for (let i = 0; i + 3 < Math.min(left.length, right.length); i += 4) {
    const d = Math.max(
      Math.abs(left[i]! - right[i]!),
      Math.abs(left[i + 1]! - right[i + 1]!),
      Math.abs(left[i + 2]! - right[i + 2]!),
    )
    if (d > maxDelta) maxDelta = d
    sum += d
    counted += 1
    if (d >= VISIBLE_DELTA) visible.add(Math.floor(i / 4) % width)
  }
  return { maxDelta, meanDelta: counted === 0 ? 0 : sum / counted, visibleColumns: visible.size }
}

const diffColumns = (aLeft: Shot, aRight: Shot): { readonly count: number; readonly ranges: string[] } => {
  const count = aLeft.columns.filter((aValue, aIndex) => aValue !== aRight.columns[aIndex]).length
  const ranges: string[] = []
  let start = -1
  for (let x = 0; x <= aLeft.columns.length; x += 1) {
    const differs = x < aLeft.columns.length && aLeft.columns[x] !== aRight.columns[x]
    if (differs && start < 0) start = x
    if (!differs && start >= 0) {
      ranges.push(`${start}-${x - 1}`)
      start = -1
    }
  }
  return { count, ranges }
}

const openFile = async (aPage: Page): Promise<void> => {
  await aPage.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await aPage.waitForTimeout(1000)
  await preloadFixture(aPage, fixture)
  await aPage.locator(CANVAS).first().waitFor({ timeout: 30_000 })
}

const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await openFile(page)
  await waitQuiet()

  const before = await shoot(page)
  check("спектр отрисован: канва не пустая", before.width > 0 && before.columns.length > 0,
    `канва ${before.width}×${before.height}`)
  info(`канва ${before.width}×${before.height}, столбцов ${before.columns.length}`)

  // КОНТРОЛЬ меры: два чтения неизменной картинки обязаны совпасть до пикселя.
  const beforeAgain = await shoot(page)
  check("контроль меры: повторное чтение той же картинки совпадает",
    diffColumns(before, beforeAgain).count === 0,
    `разошлось столбцов ${diffColumns(before, beforeAgain).count}`)

  // --- Правка --------------------------------------------------------------------------------
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 20_000 })
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.waitFor({ timeout: 20_000 })
  const was = await cell.inputValue()
  const now = String(Math.round((Number(was) + 17) * 1000) / 1000)
  await cell.fill(now)
  await cell.press("Enter")
  // Панель редактора закрывается: сравнивать надо в ТОЙ ЖЕ геометрии, в которой файл откроется
  // заново, иначе разница окажется про ширину канвы, а не про содержимое.
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 20_000 })
  await waitQuiet()
  info(`правка ${was} → ${now}`)

  // Несколько снимков: лечится ли картинка сама со временем (достройка кэша F-0029 освежает
  // серверную память через ~2.5 с после затишья — но клиенту об этом никто не сообщает).
  const samples: Array<{ readonly label: string; readonly shot: Shot }> = []
  samples.push({ label: "сразу после правки", shot: await shoot(page) })
  await sleep(10_000)
  samples.push({ label: "через 10 с", shot: await shoot(page) })
  await sleep(20_000)
  samples.push({ label: "через 30 с", shot: await shoot(page) })

  const changed = diffColumns(before, samples[0]!.shot)
  info(`правка изменила на экране столбцов: ${changed.count} из ${before.columns.length}`)

  // --- Честный пересчёт: гасим сервер и страницу, поднимаем заново ------------------------------
  await page.close()
  await sandbox.stop()
  await sleep(1500)
  sandbox = await startSandboxServer({ port: PORT, sandboxDir: sandbox.sandboxDir, copyFixtures: false })
  const page2 = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await openFile(page2)
  await waitQuiet()
  const truth = await shoot(page2)

  check("картинка правды снята в той же геометрии",
    truth.width === before.width && truth.height === before.height,
    `было ${before.width}×${before.height}, стало ${truth.width}×${truth.height}`)

  console.log("")
  for (const { label, shot } of samples) {
    const d = diffColumns(shot, truth)
    const p = pixelDelta(shot, truth)
    const percent = shot.columns.length === 0 ? 0 : Math.round((100 * d.count) / shot.columns.length)
    console.log(`  ${label}: отличается столбцов ${d.count} из ${shot.columns.length} (${percent}%), ` +
      `из них ЗАМЕТНО глазу ${p.visibleColumns}; расхождение цвета: наибольшее ${p.maxDelta}/255, среднее ${p.meanDelta.toFixed(2)}/255`)
  }

  // QA-I09: правка обязана менять картинку — и в правде, и на экране (см. шапку).
  const editEffect = pixelDelta(before, truth)
  check(
    "предпосылка: правка заметно меняет спектр — честный пересчёт отличается от картинки до правки (QA-I09)",
    editEffect.visibleColumns > 0,
    `заметно иных столбцов ${editEffect.visibleColumns} из ${before.columns.length}, наибольшее ${editEffect.maxDelta}/255`,
  )
  const screenEffect = pixelDelta(before, samples[0]!.shot)
  check(
    "экран после правки заметно изменился, а не только перерисован (QA-I09)",
    screenEffect.visibleColumns > 0,
    `заметно иных столбцов ${screenEffect.visibleColumns} из ${before.columns.length}, наибольшее ${screenEffect.maxDelta}/255`,
  )

  const last = diffColumns(samples[samples.length - 1]!.shot, truth)
  const first = diffColumns(samples[0]!.shot, truth)
  // Утверждение делается по ЗАМЕТНОМУ расхождению, а не по точному равенству: спектр считается в
  // плавающей точке, и последние разряды не обязаны совпадать бит в бит после пересчёта. Неправдой
  // считается только то, что видно глазу.
  const firstPixels = pixelDelta(samples[0]!.shot, truth)
  check(
    "после правки экран показывает то же, что честный пересчёт (F-0030)",
    firstPixels.visibleColumns === 0,
    `заметно неверных столбцов ${firstPixels.visibleColumns} из ${samples[0]!.shot.columns.length}, ` +
    `наибольшее расхождение цвета ${firstPixels.maxDelta}/255`,
  )
  check(
    "картинка не лечится сама: через 30 с столько же неправды, сколько сразу",
    last.count === first.count,
    `сразу ${first.count}, через 30 с ${last.count}`,
  )
  await page2.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}

console.log(failures === 0 ? "probe-spectrum-stale-pixels: OK" : `probe-spectrum-stale-pixels: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
