// FR2.2 (forest-run): разовый ПРОГРЕВ кэшей корпуса перед серией.
//
// Первый рендер Forest (31 голос, 30 wav-фонов) занимает минуты, а сценарии живут секунды и
// гасят сервер — без прогрева ни один open спектрограммы не ЗАВЕРШАЕТСЯ, и протокол остаётся без
// серверных вердиктов (warm/localized/full). Кэши (audio-render, chunk, overview) живут в
// localappdata корпуса и переживают прогоны; откат возвращает файл к посевным байтам, поэтому
// прогретый рендер по отпечатку содержимого валиден для каждого следующего теста.
//
// Запуск: node src/corpus-warmup.ts [--deadline=SEC] [--headed]
import { readFile, stat } from "node:fs/promises"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { serverDir, startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const deadlineSec = Number(
  process.argv.find((aArg) => aArg.startsWith("--deadline="))?.slice("--deadline=".length) ?? 600,
)
const uiDiagPath = join(serverDir, "var", "ui-diag.log")

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

const gnauralPath = await corpusGnauralPath()
const startOffset = await stat(uiDiagPath).then((aS) => aS.size, () => 0)

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on("pageerror", (aError) => console.log(`[warmup][pageerror] ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, gnauralPath)
  console.log(`[warmup] фикстура открыта, ждём завершения серверного open (до ${deadlineSec}с)`)

  // Готовность = серверная строка завершённого open (…total=…) ПОСЛЕ нашего офсета. Клиентский
  // reset мог усечь файл — тогда читаем с нуля.
  const deadline = Date.now() + deadlineSec * 1000
  let done: string | null = null
  while (Date.now() < deadline && done === null) {
    const buf = await readFile(uiDiagPath).catch(() => null)
    if (buf !== null) {
      const from = startOffset <= buf.byteLength ? startOffset : 0
      const text = buf.subarray(from).toString("utf8")
      const m = text.match(/^.*server \| open solo=.*total=.*$/m)
      if (m !== null) done = m[0]
    }
    if (done === null) await sleep(2000)
  }
  if (done === null) {
    console.error(`[warmup] НЕ ДОЖДАЛИСЬ завершения open за ${deadlineSec}с — смотри ${uiDiagPath} и ${sandbox.serverLogPath}`)
    process.exit(1)
  }
  console.log(`[warmup] готово: ${done.trim().slice(0, 160)}`)
  // Дать дописаться хвостовым обзорным тайлам, чтобы кэш был максимально тёплым.
  await page.waitForTimeout(3000)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
