// QS4.3 — замок: раскладка панелей это свойство ФАЙЛА, она переживает перезапуск и не уезжает в
// сам файл.
//
// Две половины, которых нет ни у одной пробы:
//   1. Жесты раскладки НЕ ПИШУТ в исходный .gnaural. Раскладка — первое, что программа пишет сама,
//      без всякой правки документа (PL6.1: авто-запись при открытом файле), и пишет она рядом, в
//      секцию проекта. Свидетель — sha256 исходника: он обязан быть тем же байт-в-байт после
//      перестановки панелей.
//   2. Раскладка файла переживает ПЕРЕЗАПУСК окна. probe-panel-dock проверяет переключение A→B→A
//      внутри одной сессии, где та же раскладка лежит и в глобальном ключе localStorage. Здесь
//      между «разложил» и «проверил» стоит reload, а порядок открытия после него — B, потом A:
//      к моменту проверки глобальным умолчанием является раскладка B, поэтому раскладка A может
//      прийти только из секции её собственного проекта.
//
// Своя песочница обязательна (corpusSafe: false в tests.json): нужны ДВА разных .gnaural, а в
// корпусе Forest файл один.
//
// Запуск: node src/scenario-panel-layout-per-file.ts [--headed]
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { clickMinimapZone, rectOf } from "./panel-gestures.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

// Корпус этому сценарию не даётся (в нём один файл) — но если переменную выставили руками, снимаем
// её сами: вторая защита поверх corpusSafe, как в scenario-live-external-change.
if (withdrawSandboxDirEnv()) {
  console.log("[сценарий] снимаю HK_SANDBOX_DIR: нужны два разных .gnaural, в корпусе файл один")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `panel-layout-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixtureA = sandbox.fixturePaths[0]
const fixtureB = sandbox.fixturePaths[1]

const sha = async (aPath: string): Promise<string> =>
  createHash("sha256").update(await readFile(aPath)).digest("hex").slice(0, 16)

const errors: string[] = []
try {
  if (fixtureA === undefined || fixtureB === undefined) {
    check("в песочнице есть два .gnaural", false, `фикстур: ${sandbox.fixturePaths.length}`)
    throw new Error("нечего сравнивать: нужны два файла")
  }
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 } })
  // Стартовое дерево задаётся явно (как в probe-panel-dock, шаг 12): одного признака «docked» мало —
  // в дереве ячейки нет, пока её туда не поместили, и панель просто не появится в доке.
  // Гард «сидировано один раз»: initScript выполняется при КАЖДОЙ навигации, и без него
  // перезагрузка возвращала бы стартовое дерево вместо накопленного.
  await context.addInitScript((aKeyPrefix: string) => {
    if (localStorage.getItem("mw-scenario-seeded") !== null) return
    localStorage.setItem("mw-scenario-seeded", "1")
    localStorage.setItem(
      `${aKeyPrefix}panel-layout`,
      JSON.stringify({
        v: 1,
        root: {
          kind: "split",
          axis: "row",
          sizePx: null,
          children: [
            { kind: "cell", panelId: "tracks", sizePx: null },
            { kind: "cell", panelId: "undo-journal", sizePx: 320 },
          ],
        },
      }),
    )
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "docked")
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-open`, "1")
  }, viewKeyPrefix())
  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(String(aError)))

  const tracksCell = page.locator(".panel-dock__cell--tracks")
  const journalCell = page.locator('[data-panel-cell="undo-journal"]')
  const dockJournal = async (aZone: string): Promise<void> => {
    await clickMinimapZone(page, journalCell.locator(".panel-window"), aZone)
    await page.waitForTimeout(900)
  }
  /** Раскладка глазами пользователя: журнал снизу или справа от дорожек. */
  const journalPlacement = async (aPage: Page): Promise<"снизу" | "справа" | "иначе"> => {
    const j = await rectOf(journalCell)
    const t = await rectOf(tracksCell)
    if (j.y > t.y + t.h / 2) return "снизу"
    if (j.x > t.x + t.w / 2) return "справа"
    return "иначе"
  }
  const openFile = async (aPath: string): Promise<void> => {
    await preloadFixture(page, aPath)
    await page.waitForTimeout(3000)
  }

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await tracksCell.waitFor({ timeout: 30_000 })
  await journalCell.locator(".panel-window").waitFor({ timeout: 15_000 })

  // --- 1. Файл A: журнал вниз ---------------------------------------------------------------------
  await openFile(fixtureA)
  const shaA = await sha(fixtureA)
  info(`sha256 файла A до жестов: ${shaA}`)
  await dockJournal(".panel-minimap__edge--bottom")
  check("A: журнал перевешен ПОД дорожки", (await journalPlacement(page)) === "снизу",
    await journalPlacement(page))
  await page.waitForTimeout(2500)
  check("жесты раскладки не тронули исходный .gnaural (sha256 тот же)", (await sha(fixtureA)) === shaA)

  // --- 2. Файл B: журнал вправо -------------------------------------------------------------------
  await openFile(fixtureB)
  await dockJournal(".panel-minimap__edge--right")
  check("B: журнал перевешен СПРАВА от дорожек", (await journalPlacement(page)) === "справа",
    await journalPlacement(page))
  await page.waitForTimeout(2500)

  // --- 3. Перезапуск окна ---------------------------------------------------------------------------
  await page.reload({ waitUntil: "load" })
  await tracksCell.waitFor({ timeout: 30_000 })
  await journalCell.locator(".panel-window").waitFor({ timeout: 15_000 })
  await page.waitForTimeout(1200)

  // Сначала B: его раскладка совпадает с глобальным умолчанием, и это НЕ доказательство — это
  // подготовка: после него глобальное умолчание точно «справа».
  await openFile(fixtureB)
  check("после перезапуска B открылся со своей раскладкой (журнал справа)",
    (await journalPlacement(page)) === "справа", await journalPlacement(page))

  // А вот теперь A: глобальное умолчание сейчас «справа», и «снизу» может прийти только из его
  // собственной секции проекта.
  await openFile(fixtureA)
  const placementA = await journalPlacement(page)
  check(
    "после перезапуска A открылся со СВОЕЙ раскладкой (журнал снизу, хотя умолчание — справа)",
    placementA === "снизу",
    placementA,
  )
  check("исходник A не тронут и после перезапуска", (await sha(fixtureA)) === shaA)
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-panel-layout-per-file: OK" : `scenario-panel-layout-per-file: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
