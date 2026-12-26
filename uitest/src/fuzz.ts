// UF1.3 (UF-D5): слой 1 — monkey-фазз gremlins.js под Playwright против сервера в песочнице.
// Запуск: node src/fuzz.ts [--seed=N] [--duration=SEC] [--route=#/audio] [--headed] [--selftest] [--selftest-crash]
// Отчёт: artifacts/<ts>-seed<seed>/report.json + скриншоты находок. Exit 1 = есть находки.
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { isBusySaveConsoleError, watchBusySaves } from "./busy-save-watch.ts"
import { startHangClock } from "./hang-clock.ts"
import { startSandboxServer } from "./sandbox.ts"
import { checkScheduleInvariant } from "./schedule-invariant.ts"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const gremlinsDistPath = join(uitestDir, "node_modules", "gremlins.js", "dist", "gremlins.min.js")

// Известный шум, не являющийся багом приложения, глушим ОСОЗНАННО (план: риск «ложные console.error»).
const CONSOLE_ALLOWLIST: RegExp[] = []

interface Finding {
  readonly type: "pageerror" | "console.error" | "dialog" | "http" | "crash" | "hang" | "page-closed" | "invariant"
  readonly message: string
  readonly at: string
  readonly screenshot?: string
}

function parseArgs(): { seed: number; durationMs: number; route: string; headed: boolean; selftest: boolean; selftestCrash: boolean; preload: boolean } {
  const get = (aName: string): string | undefined =>
    process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")
  return {
    seed: Number(get("seed") ?? Math.floor(Math.random() * 2 ** 31)),
    durationMs: Number(get("duration") ?? 90) * 1000,
    route: get("route") ?? "#/audio",
    headed: process.argv.includes("--headed"),
    selftest: process.argv.includes("--selftest"),
    // F-0141: самопроверка ветки «страница упала» — роняет рендерер через CDP посреди первого куска.
    selftestCrash: process.argv.includes("--selftest-crash"),
    preload: !process.argv.includes("--no-preload"),
  }
}

const args = parseArgs()
const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)
const runDir = join(uitestDir, "artifacts", `${stamp}-seed${args.seed}`)
await mkdir(runDir, { recursive: true })

const findings: Finding[] = []
let screenshotCount = 0
/** JPI3.1: файл, по которому проверяется QA-I14 (внутренняя целостность — см. F-0008 ниже). */
let fixturePath: string | null = null

async function record(aPage: Page | null, aType: Finding["type"], aMessage: string): Promise<void> {
  let screenshot: string | undefined
  if (aPage !== null && screenshotCount < 20) {
    screenshotCount += 1
    screenshot = `finding-${String(findings.length + 1).padStart(3, "0")}.png`
    try {
      await aPage.screenshot({ path: join(runDir, screenshot), timeout: 5000 })
    } catch {
      screenshot = undefined
    }
  }
  findings.push({ type: aType, message: aMessage.slice(0, 2000), at: new Date().toISOString(), screenshot })
  console.log(`[finding] ${aType}: ${aMessage.slice(0, 200).replace(/\s+/g, " ")}`)
}

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !args.headed })
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } })
  await context.addInitScript({ path: gremlinsDistPath })
  const page = await context.newPage()

  page.on("pageerror", (aError) => {
    void record(page, "pageerror", String(aError))
  })
  page.on("console", (aMessage) => {
    if (aMessage.type() !== "error") {
      return
    }
    const text = aMessage.text()
    // Сетевые 4xx/5xx браузер дублирует в консоль — их ловит канал http/финдинги ниже.
    if (text.startsWith("Failed to load resource")) {
      return
    }
    if (isBusySaveConsoleError(text) || CONSOLE_ALLOWLIST.some((aPattern) => aPattern.test(text))) {
      return
    }
    void record(page, "console.error", text)
  })
  page.on("dialog", (aDialog) => {
    void record(null, "dialog", `${aDialog.type()}: ${aDialog.message()}`)
    void aDialog.dismiss().catch(() => {})
  })
  const busySaves = watchBusySaves(page)
  page.on("response", (aResponse) => {
    if (aResponse.status() < 500) return
    void busySaves.take(aResponse).then(async (aTaken) => {
      if (!aTaken) await record(page, "http", `${aResponse.status()} ${aResponse.request().method()} ${aResponse.url()}`)
    })
  })
  // F-0141: упавшая страница НЕ закрыта (isClosed() === false), но любой её вызов — goto,
  // waitForTimeout — бросает «Page crashed». Флаг нужен, чтобы цикл кусков остановился, а не
  // вылетел необработанным исключением мимо отчёта.
  let pageCrashed = false
  page.on("crash", () => {
    pageCrashed = true
    void record(null, "crash", "page crashed")
  })
  // Detach-панели открывают дочерние окна — для слоя 1 просто закрываем, это не ошибка.
  context.on("page", (aPopup) => {
    if (aPopup !== page) {
      void aPopup.close().catch(() => {})
    }
  })

  const targetUrl = `${sandbox.baseUrl}/${args.route}`
  await page.goto(targetUrl, { waitUntil: "load" })
  await page.waitForTimeout(1500)

  // UF1.4: фаззить пустой редактор почти бесполезно — предзагружаем фикстуру из песочницы тем же
  // действием стора, что и диалог открытия (selectExternalPath, FB3.2). Доступ к Pinia — через
  // публичный $pinia прод-сборки.
  if (args.preload) {
    const fixture = sandbox.fixturePaths[0]
    if (fixture === undefined) {
      throw new Error("нет фикстур в песочнице")
    }
    await preloadFixture(page, fixture)
    console.log(`[fuzz] фикстура открыта: ${fixture}`)
    fixturePath = fixture
    // JPI3.1: сколько точек у каждого голоса ДО жестов — вместе с цикличностью. Без неё сравнение
    // врёт: снятый флаг цикла добавляет по записи в КАЖДЫЙ голос (JF-D16), и безобидный клик по
    // флажку выглядит как размножение точек. Именно так этот оракул дал ложную находку на seed 55501.
    //
    // F-0008 (2026-08-07, seed 1912291156): сравнение с базой в ОБЕЗЬЯНЬЕМ слое несостоятельно
    // целиком — гремлины дотягиваются до легальных жестов, меняющих число точек (обычный клик по
    // вершине открывает диалог точки GT10.25, а там «Удалить узел» и «Добавить узел»). Файл после
    // такого удаления аккуратен: порядок цел, шапка сходится — испорченным его считала только база.
    // Поэтому обезьяний слой проверяет ВНУТРЕННЮЮ целостность файла (порядок времени, счётчик
    // шапки, неотрицательные длительности) — подпись F-0003 ловится порядком (отрицательная
    // длительность на шве склейки). Сравнение с базой остаётся сценарному слою, где жесты
    // управляемы и точки покоя известны (T-03/T-11/T-15/T-16 передают countsOf-базу).
    await page.waitForTimeout(2000)
    await page.screenshot({ path: join(runDir, "initial-state.png"), timeout: 5000 }).catch(() => {})
  }

  if (args.selftest) {
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error("uitest-selftest-error")
      }, 500)
    })
  }
  if (args.selftestCrash) {
    const cdp = await context.newCDPSession(page)
    setTimeout(() => void cdp.send("Page.crash").catch(() => {}), 3000)
  }

  // Фазз чанками по 15с: если гремлин увёл страницу с маршрута или разрушил контекст (реальная
  // навигация), возвращаемся и продолжаем; seed чанка = seed + индекс (воспроизводимость).
  const CHUNK_MS = 15_000
  const deadline = Date.now() + args.durationMs
  let chunkIndex = 0
  while (Date.now() < deadline && !pageCrashed) {
    const chunkMs = Math.min(CHUNK_MS, deadline - Date.now())
    const chunkSeed = args.seed + chunkIndex
    chunkIndex += 1
    // F-0152: срок «страница не ответила» не тратится, пока стоит вся машина (hang-clock.ts).
    const hangClock = startHangClock(chunkMs + 20_000, "uitest-hang")
    try {
      await Promise.race([
        page.evaluate(
          ({ seed, durationMs }) =>
            new Promise<string>((aResolve, aReject) => {
              const g = (window as never as { gremlins: typeof import("gremlins.js") }).gremlins
              const horde = g.createHorde({
                randomizer: new g.Chance(seed),
                species: [
                  g.species.clicker({
                    canClick: (aElement: Element) => {
                      const text = ((aElement as HTMLElement).innerText ?? "").trim().toLowerCase()
                      // Не даём гремлинам закрыть приложение через пункт меню.
                      return text !== "выход" && text !== "exit"
                    },
                  }),
                  g.species.formFiller(),
                  g.species.typer(),
                  g.species.scroller(),
                ],
                mogwais: [g.mogwais.alert(), g.mogwais.gizmo({ maxErrors: 1000 })],
                strategies: [g.strategies.distribution({ delay: 25, nb: Math.ceil(durationMs / 25) })],
              })
              setTimeout(() => horde.stop(), durationMs)
              horde.unleash().then(() => aResolve("done"), aReject)
            }),
          { seed: chunkSeed, durationMs: chunkMs },
        ),
        hangClock.expired,
      ])
    } catch (error) {
      const message = String(error)
      if (message.includes("uitest-hang")) {
        await record(page, "hang", `страница не ответила за ${chunkMs / 1000 + 20}с (chunk seed ${chunkSeed})`)
        break
      }
      if (pageCrashed) {
        // Находку «crash» уже записал обработчик события; страница мертва — дальше фаззить нечем.
        console.log(`[fuzz] страница упала (chunk seed ${chunkSeed}), фазз остановлен`)
        break
      }
      if (page.isClosed()) {
        await record(null, "page-closed", `chunk seed ${chunkSeed}: ${message}`)
        break
      }
      // Контекст разрушен реальной навигацией — возвращаемся на маршрут и продолжаем.
      console.log(`[fuzz] контекст прерван (chunk seed ${chunkSeed}), возвращаюсь на ${args.route}`)
      // Страница может упасть и здесь, между проверкой флага и паузой: пауза не должна бросать.
      await page.goto(targetUrl, { waitUntil: "load" }).catch(() => {})
      await page.waitForTimeout(1000).catch(() => {})
    } finally {
      hangClock.stop()
      if (hangClock.stoodMs() > 0) console.log(`[fuzz] машина стояла или была занята целиком ${hangClock.stoodMs()} мс (chunk seed ${chunkSeed}) — в срок страницы не засчитано`)
    }
    if (!pageCrashed && !page.url().includes(args.route)) {
      await page.goto(targetUrl, { waitUntil: "load" }).catch(() => {})
      await page.waitForTimeout(500).catch(() => {})
    }
    // JPI3.1 (JPI-D4): оракул QA-I14 после каждого куска. До F-0003 этот слой умел находить только
    // ошибки страницы, а порча модели молчалива — гремлины её порождали, но никто не смотрел.
    // Проверяем по ФАЙЛУ: write-through уже донёс туда всё, что натворили жесты.
    if (fixturePath !== null) {
      const violations = await checkScheduleInvariant(fixturePath)
      for (const v of violations) {
        await record(page, "invariant", `QA-I14 нарушен (кусок ${chunkIndex}, seed ${chunkSeed}): ${v.message}`)
      }
      if (violations.length > 0) break // дальше фаззить бессмысленно — состояние уже испорчено
    }
  }

  if (!pageCrashed) for (const stuck of await busySaves.settle()) await record(page, "http", stuck)

  if (!page.isClosed()) {
    await page.screenshot({ path: join(runDir, "final-state.png"), timeout: 5000 }).catch(() => {})
  }
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

const report = {
  seed: args.seed,
  durationSec: args.durationMs / 1000,
  route: args.route,
  selftest: args.selftest,
  startedAt: stamp,
  serverLog: sandbox.serverLogPath,
  sandboxDir: sandbox.sandboxDir,
  findingCount: findings.length,
  findings,
}
await writeFile(join(runDir, "report.json"), JSON.stringify(report, null, 2))
console.log(`\n[fuzz] seed=${args.seed} находок: ${findings.length}; отчёт: ${join(runDir, "report.json")}`)
process.exit(findings.length > 0 ? 1 : 0)
