// FR2.2 (forest-run): разовый ПРОГРЕВ кэшей корпуса перед серией.
//
// Первый рендер Forest (31 голос, 30 wav-фонов) занимает минуты, а сценарии живут секунды и
// гасят сервер — без прогрева ни один open спектрограммы не ЗАВЕРШАЕТСЯ, и протокол остаётся без
// серверных вердиктов (warm/localized/full). Кэши (audio-render, chunk, overview) живут в
// localappdata корпуса и переживают прогоны; откат возвращает файл к посевным байтам, поэтому
// прогретый рендер по отпечатку содержимого валиден для каждого следующего теста.
//
// Запуск: node src/corpus-warmup.ts [--deadline=SEC] [--headed]
import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const deadlineSec = Number(
  process.argv.find((aArg) => aArg.startsWith("--deadline="))?.slice("--deadline=".length) ?? 600,
)

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

const gnauralPath = await corpusGnauralPath()
// Отметка до старта песочницы: файла ещё может не быть — это ноль (GCY3.3, ui-diag-trail.ts).
const startOffset = await uiDiagTrail.size()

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
  // reset мог усечь файл — тогда читаем с нуля (так срезает uiDiagTrail.since). Файла нет — отказ:
  // песочница доказала, что след пишется сюда, и ждать до срока строки из пропавшего файла незачем.
  const deadline = Date.now() + deadlineSec * 1000
  let done: string | null = null
  while (Date.now() < deadline && done === null) {
    const text = (await uiDiagTrail.since(startOffset)).toString("utf8")
    const m = text.match(/^.*server \| open solo=.*total=.*$/m)
    if (m !== null) done = m[0]
    if (done === null) await sleep(2000)
  }
  if (done === null) {
    console.error(`[warmup] НЕ ДОЖДАЛИСЬ завершения open за ${deadlineSec}с — смотри ${uiDiagTrail.path} и ${sandbox.serverLogPath}`)
    process.exit(1)
  }
  console.log(`[warmup] готово: ${done.trim().slice(0, 160)}`)
  // Дать дописаться хвостовым обзорным тайлам, чтобы кэш был максимально тёплым.
  await page.waitForTimeout(3000)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
