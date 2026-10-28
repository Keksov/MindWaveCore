// editor-tabs ET5.1 (ET-D11, пункт «раскладка»; ET-D5) — ЗАМОК: раскладка дока — свойство ФАЙЛА и при переходах
// между ВКЛАДКАМИ одного окна. QA-I34 (scenario-panel-layout-per-file.ts) стережёт её на ОТКРЫТИИ файла и
// после перезапуска; здесь — то, чего он не видит: ПЕРЕКЛЮЧЕНИЕ вкладок щелчком (без открытия файла).
//
//   1. вкладка A со своей раскладкой (журнал ПОД дорожками), вкладки B и C — с другой (журнал СПРАВА): щелчок по
//      вкладке применяет раскладку ЕЁ файла — A → снизу, B → справа, C → справа, снова A → снизу, снова B → справа;
//   2. одинаковое дерево не перестраивается (ET-D5): присваивание дерева дока записывает общий ключ раскладки в
//      хранилище окна; при переходе B → C (раскладки равны) этой записи НЕТ, при переходе в A (раскладка другая) — есть.
//
// КОНТРОЛИ: раскладки A и B на экране РАЗЛИЧИМЫ (иначе «применила свою» было бы истинно всегда); перед каждым
// переходом проверяется, что до щелчка стоит ЧУЖАЯ раскладка (ожидаемое «после» ложно «до»); метка на элементе
// ячейки ПЕРЕЖИВАЕТ переход между равными раскладками и ТЕРЯЕТСЯ при переходе между разными — то есть метка
// способна показать пересборку, и её сохранность при B → C означает «не перестраивалось», а не «метка не
// работает»; жесты раскладки не пишут в исходные .gnaural (sha256 до и после).
//
// Звук не запускается. Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-et-layout-per-tab.ts [--headed]
import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { clickEditorTab, preloadFixture } from "./app-driver.ts"
import { check, finish, gnauralXml, info, newRunMark, openAppWindow, say, showsMark, sleep, waitUntil } from "./et-scenario-kit.ts"
import { viewKeyPrefix } from "./hosts.ts"
import { clickMinimapZone, rectOf } from "./panel-gestures.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3426)

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const runMark = newRunMark()
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: join(tmpdir(), "mindwave-uitest", `et-layout-per-tab-${Date.now()}-${process.pid}`) })
interface Fixture { readonly stem: string; readonly path: string }
const fixtureOf = (aKey: string): Fixture => ({ stem: `etp-${aKey}-${runMark}`, path: join(sandbox.filesDir, `etp-${aKey}-${runMark}.gnaural`) })
const A = fixtureOf("alfa")
const B = fixtureOf("beta")
const C = fixtureOf("gamma")
for (const [f, base] of [[A, 140], [B, 240], [C, 340]] as const) {
  await writeFile(f.path, gnauralXml(f.stem, [{ name: f.stem, entries: [[40, base, 4], [40, base + 50, 6]] }]), "utf8")
}
const sha = async (aPath: string): Promise<string> => createHash("sha256").update(await readFile(aPath)).digest("hex").slice(0, 16)

const browser = await chromium.launch({ headless: !headed })
try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 } })
  // Стартовое дерево задаётся явно (как у QA-I34): дорожки и журнал в доке; журнал справа. Гард «засеяно один раз»:
  // initScript идёт на каждой навигации и без него перезапись возвращала бы стартовое дерево вместо накопленного.
  await context.addInitScript((aKeyPrefix: string) => {
    // Счётчик записей в хранилище окна: на каждой навигации заново (страница одна — навигация одна).
    const w = window as unknown as { __lsWrites: string[] }
    w.__lsWrites = []
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (aKey: string, aValue: string): void {
      w.__lsWrites.push(aKey)
      original.call(this, aKey, aValue)
    }
    if (localStorage.getItem("et-layout-seeded") !== null) return
    localStorage.setItem("et-layout-seeded", "1")
    localStorage.setItem(`${aKeyPrefix}panel-layout`, JSON.stringify({
      v: 1,
      root: {
        kind: "split", axis: "row", sizePx: null,
        children: [
          { kind: "cell", panelId: "tracks", sizePx: null },
          { kind: "cell", panelId: "undo-journal", sizePx: 320 },
        ],
      },
    }))
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "docked")
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-open`, "1")
  }, viewKeyPrefix())
  const { page, errors } = await openAppWindow(browser, sandbox, { context })
  const tracksCell = page.locator(".panel-dock__cell--tracks")
  const journalCell = page.locator('[data-panel-cell="undo-journal"]')
  await tracksCell.waitFor({ timeout: 30_000 })
  await journalCell.locator(".panel-window").waitFor({ timeout: 15_000 })

  type Placement = "снизу" | "справа" | "иначе"
  /** Раскладка глазами пользователя: журнал снизу или справа от дорожек (геометрия ячеек, не ключ хранилища). */
  const placement = async (aPage: Page): Promise<Placement> => {
    const journal = await rectOf(journalCell)
    const tracks = await rectOf(tracksCell)
    if (journal.y > tracks.y + tracks.h / 2) return "снизу"
    if (journal.x > tracks.x + tracks.w / 2) return "справа"
    return "иначе"
  }
  const dockJournal = async (aZone: string): Promise<void> => {
    await clickMinimapZone(page, journalCell.locator(".panel-window"), aZone)
    await sleep(500) // анимация перестройки дока: условия на её конец нет, проверки ниже ждут по условию
  }
  const open = async (aFixture: Fixture): Promise<void> => {
    await preloadFixture(page, aFixture.path)
    await waitUntil(() => showsMark(page, aFixture.stem), (aOk) => aOk, 60_000)
  }
  const shaA = { before: await sha(A.path), after: "" }

  say("── подготовка: у A журнал снизу, у B и C — справа")
  await open(A)
  await dockJournal(".panel-minimap__edge--bottom")
  const aDocked = await waitUntil(() => placement(page), (aP) => aP === "снизу", 15_000, 150)
  check("A: журнал перевешен ПОД дорожки", aDocked.ok, aDocked.value)
  await sleep(2500) // авто-запись раскладки в секцию проекта (PL6.1) — условия на неё нет; дальше проверка по условию переключения
  await open(B)
  await dockJournal(".panel-minimap__edge--right")
  const bDocked = await waitUntil(() => placement(page), (aP) => aP === "справа", 15_000, 150)
  check("B: журнал перевешен СПРАВА", bDocked.ok, bDocked.value)
  await sleep(2500)
  await open(C)
  await dockJournal(".panel-minimap__edge--right")
  const cDocked = await waitUntil(() => placement(page), (aP) => aP === "справа", 15_000, 150)
  check("C: журнал перевешен СПРАВА (равная раскладка с B)", cDocked.ok, cDocked.value)
  await sleep(2500)

  // ── 1. переключение щелчком применяет раскладку файла вкладки ────────────────────────────────
  say("── 1. щелчок по вкладке применяет раскладку ЕЁ файла")
  const layoutWrites = async (): Promise<number> => await page.evaluate((aKey) =>
    (window as unknown as { __lsWrites: string[] }).__lsWrites.filter((aWritten) => aWritten === aKey).length, `${viewKeyPrefix()}panel-layout`)
  /** Переход щелчком; aSame — раскладка у обеих вкладок равна. Возвращает число записей ключа раскладки за переход. */
  const switchTo = async (aFixture: Fixture, aExpect: Placement, aLabel: string, aSame = false): Promise<number> => {
    const before = await placement(page)
    const writesBefore = await layoutWrites()
    await clickEditorTab(page, aFixture.path)
    const shown = await waitUntil(() => showsMark(page, aFixture.stem), (aOk) => aOk, 30_000)
    const applied = await waitUntil(() => placement(page), (aP) => aP === aExpect, 15_000, 100)
    await sleep(400) // запись раскладки идёт следом за применением: условия на её отсутствие нет
    check(aSame
      ? `${aLabel}: раскладка та же («${aExpect}») и до, и после (у обеих вкладок равная)`
      : `${aLabel}: до щелчка стояла чужая раскладка («${before}»), после — своя («${aExpect}»)`,
      (aSame ? before === aExpect : before !== aExpect) && shown.ok && applied.ok, `до: ${before}; после: ${applied.value} (за ${applied.ms} мс)`)
    return (await layoutWrites()) - writesBefore
  }
  const writesAB = await switchTo(A, "снизу", "щелчок по A")
  const writesBA = await switchTo(B, "справа", "щелчок по B")
  check("КОНТРОЛЬ счётчика: переходы между РАЗНЫМИ раскладками (A, B) записывают ключ раскладки — счётчик способен считать",
    writesAB > 0 && writesBA > 0, `записей: A ${writesAB}, B ${writesBA}`)
  // ── 2. равное дерево не перестраивается ─────────────────────────────────────────────────────
  const writesBC = await switchTo(C, "справа", "щелчок по C", true)
  check("B → C (раскладки равны): дерево дока не присваивалось — записей ключа раскладки нет (ET-D5)", writesBC === 0, `записей: ${writesBC}`)
  const writesCA = await switchTo(A, "снизу", "щелчок по A")
  check("C → A (раскладки разные): дерево присвоено — запись есть", writesCA > 0, `записей: ${writesCA}`)
  await switchTo(B, "справа", "возврат на B")
  await switchTo(A, "снизу", "возврат на A")

  // ── жесты раскладки не писали в исходные файлы ─────────────────────────────────────────────
  shaA.after = await sha(A.path)
  check("жесты раскладки и переходы не тронули исходный .gnaural A (sha256 тот же)", shaA.before === shaA.after, `${shaA.before} → ${shaA.after}`)
  info("раскладки на экране: A — снизу, B и C — справа (проверялась геометрия ячеек; ключ раскладки хранилища только считался по записям)")
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
finish("scenario-et-layout-per-tab", "каждая вкладка применяет раскладку своего файла при переключении; равное дерево не перестраивается")
