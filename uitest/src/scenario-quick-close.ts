// T-16 — замок находки F-0006 (shadow-head-replay, SHR1.1): быстрое закрытие после жеста не должно
// оставлять жест серым redo-хвостом, когда файл — наша же последняя запись.
//
// Механизм дефекта: журнальный коммит — быстрый POST (дебаунс 250 мс + pagehide-флаш), запись файла —
// круг из четырёх стадий (~600 мс), умирающий вместе с окном. Быстрое закрытие попадает в окно
// «журнал долетел, файл нет»; при открытии файл побеждает (JF7.10/QA-I06), и жест остаётся серым.
// Починка SHR-D1: если тень (SM3.1) доказывает, что файл байт-в-байт равен нашей последней записи
// (matchesSource=true — снаружи не трогали), недописанный хвост доигрывается до refs.head, а
// лечащая автозапись доводит файл (QA-I03).
//
// Окно гонки создаётся КОНСТРУКЦИЕЙ, не темпом (SHR-D3): page.route обрывает
// /api/audio/editor/save, журнальные POST-ы проходят. Премисы проверяются явно и обязаны быть
// зелёными и ДО починки: коммит жеста в цепочке на сервере, файл не сдвинулся, matchesSource=true.
// Красные до починки — ровно две проверки: «точка на новом месте» и «файл сошёлся» (плюс курсор).
//
// БАРЬЕР ФАЗЫ 1 (TSR2.1, 2026-08-26). Перекрытие маршрута — жест обвязки, и он имеет право
// случиться ТОЛЬКО когда запись фазы 1 уже легла на диск. Раньше «файл довезён до V1» была обычной
// проверкой с потолком 12 с: в серийном прогоне под нагрузкой раунд записи фазы 1 (fetch document ->
// patch -> save) не успевал за этот потолок, обвязка шла дальше, вешала route — и добивала ещё
// летящий save фазы 1. Улика в логе: «оборвано 2» вместо «оборвано 1»; дальше программа честно
// отрабатывала своё же правило JF1.2 (неудавшаяся запись ждёт следующей правки), и падали три
// проверки подряд на верном поведении. Теперь это барьер: не взят — фазы 2 и 3 не запускаются вовсе,
// потому что замок в этом случае не проверяется, а имитируется. Потолок барьера — страховка от
// зависания ночного прогона, а не порог качества; сколько ждали на самом деле, барьер печатает
// каждым прогоном (замер зелёного одиночного прогона 2026-08-26: запись легла за ~0.55 с после
// «auto-write fires»).
//
// Запуск: node src/scenario-quick-close.ts [--headed]
import { readFile } from "node:fs/promises"

import { chromium, type BrowserContext, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn, countsOf } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const WAIT_MS = 12_000
/**
 * Потолок БАРЬЕРА фазы 1 — страховка от зависания ночного прогона, а не мера качества записи.
 * Здоровому раунду записи он никогда не мешает (замер: ~0.55 с), а серийная нагрузка растягивает
 * раунд на неизвестную величину — известно лишь, что 12 с ей мало. Поэтому потолок взят заведомо
 * выше любой наблюдавшейся задержки, а НАСТОЯЩЕЕ время ожидания печатается каждым прогоном: если
 * замер поползёт к потолку, это видно в логе, а не подгоняется вслепую.
 */
const WRITE_BARRIER_MS = 120_000

/** Барьер не взят: обвязка обязана остановиться, а не имитировать замок на недоделанной премисе. */
class BarrierNotMet extends Error {}

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const round3 = (aValue: number): number => Math.round(aValue * 1000) / 1000

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

/** Серверная сторона журнала — те же эндпоинты, которыми пользуется клиент (project-api). */
const projectId = async (): Promise<string> => {
  const res = await fetch(`${sandbox.baseUrl}/api/projects/open`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: fixture }),
  })
  if (!res.ok) throw new Error(`projects/open: ${res.status}`)
  return ((await res.json()) as { id: string }).id
}
const undoChain = async (aId: string): Promise<{ deltas: number; head: string | null; main: string | null }> => {
  const res = await fetch(`${sandbox.baseUrl}/api/projects/undo-log?id=${encodeURIComponent(aId)}&from=main`)
  if (!res.ok) return { deltas: 0, head: null, main: null }
  const data = (await res.json()) as { commits: { type: string }[]; refs: { head: string | null; main: string | null } }
  return { deltas: data.commits.filter((aC) => aC.type === "delta").length, head: data.refs.head, main: data.refs.main }
}
const shadowMatches = async (aId: string): Promise<boolean> => {
  const res = await fetch(`${sandbox.baseUrl}/api/projects/shadow?id=${encodeURIComponent(aId)}`)
  if (!res.ok) return false
  const data = (await res.json()) as { matchesSource?: boolean }
  return data.matchesSource === true
}

/** Первая точка голоса 0 из ФАЙЛА — то, что write-through довёз до диска. */
const fileVal = async (): Promise<number> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  const m = voice.match(/<entry\b[^>]*\bbasefreq="([\d.]+)"/)
  return m === null ? Number.NaN : Number(m[1])
}

const pageErrors: string[] = []
const openEditor = async (aContext: BrowserContext): Promise<Page> => {
  const page = await aContext.newPage()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(1500)
  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row]').first().waitFor({ timeout: 10_000 })
  return page
}
const cellVal = async (aPage: Page): Promise<number> => {
  const raw = await aPage
    .locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input')
    .first()
    .inputValue({ timeout: 2500 })
    .catch(() => "")
  return raw === "" ? Number.NaN : Number(raw)
}
const waitCond = async (aPage: Page, aCond: () => Promise<boolean>, aMs = WAIT_MS): Promise<boolean> => {
  const deadline = Date.now() + aMs
  while (Date.now() < deadline) {
    if (await aCond()) return true
    await aPage.waitForTimeout(150)
  }
  return aCond()
}
/** То же ожидание, но с ЗАМЕРОМ: барьер обязан говорить, сколько он ждал на самом деле. */
const waitTimed = async (
  aPage: Page,
  aCond: () => Promise<boolean>,
  aMs: number,
): Promise<{ ok: boolean; ms: number }> => {
  const startedAt = Date.now()
  const ok = await waitCond(aPage, aCond, aMs)
  return { ok, ms: Date.now() - startedAt }
}

try {
  const baseline = await countsOf(fixture)

  // ================= Фаза 1: жест доходит до файла, тень наша =================
  console.log("\n[1] штатная правка: файл и тень — наши")
  const context1 = await browser.newContext({ viewport: { width: 1600, height: 900 } })
  const page1 = await openEditor(context1)
  const initial = await cellVal(page1)
  const v1 = round3(initial + 0.1)
  const v2 = round3(initial + 0.2)
  info(`начальное значение точки 0:0 = ${initial}; V1=${v1}, V2=${v2}`)

  await page1.locator('tr:has(td[data-step-field="baseFreq"][data-step-row="0:0"]) .q-checkbox').first().click()
  await page1.waitForTimeout(200)
  const stepUp = page1.locator("th:has(.point-table__stepper)").first().locator('button:has(i:text-is("keyboard_arrow_up"))')
  await stepUp.click()
  check("1: таблица показала V1", await waitCond(page1, async () => (await cellVal(page1)) === v1), `реально ${await cellVal(page1)}`)
  // БАРЬЕР, а не просто проверка: пока запись фазы 1 не легла на диск, фазе 2 нельзя перекрывать
  // маршрут save — иначе она добьёт ещё летящую запись и замок будет проверяться на выдуманной
  // премисе (см. шапку, TSR2.1).
  const wroteV1 = await waitTimed(page1, async () => Math.abs((await fileVal()) - v1) < 1e-9, WRITE_BARRIER_MS)
  check("1: файл довезён до V1 (write-through)", wroteV1.ok,
    `файл ${await fileVal()}; ждали ${wroteV1.ms} мс из ${WRITE_BARRIER_MS} мс`)
  if (!wroteV1.ok) throw new BarrierNotMet(`запись фазы 1 не легла на диск за ${WRITE_BARRIER_MS} мс (файл ${await fileVal()}, ожидалось ${v1})`)

  const id = await projectId()
  const chainBefore = await undoChain(id)
  info(`цепочка после правки 1: deltas=${chainBefore.deltas}, head=${String(chainBefore.head).slice(0, 12)}`)

  // ================= Фаза 2: запись отрублена — «журнал долетел, файл нет» =================
  console.log("\n[2] save отрублен маршрутом; вторая правка; быстрое закрытие")
  let abortedSaves = 0
  await page1.route("**/api/audio/editor/save", (aRoute) => {
    abortedSaves += 1
    void aRoute.abort()
  })
  await stepUp.click()
  check("2: таблица показала V2", await waitCond(page1, async () => (await cellVal(page1)) === v2), `реально ${await cellVal(page1)}`)
  // ПРЕМИСЫ дефекта — обязаны быть зелёными и до починки:
  const committed = await waitCond(page1, async () => {
    const now = await undoChain(id)
    return now.deltas > chainBefore.deltas && now.head !== chainBefore.head
  })
  const chainClosed = await undoChain(id)
  check("2: коммит жеста долетел до сервера (премиса)", committed,
    `deltas ${chainBefore.deltas} -> ${chainClosed.deltas}, head ${String(chainClosed.head).slice(0, 12)}`)
  check("2: запись файла пыталась и была оборвана (премиса)", await waitCond(page1, async () => abortedSaves >= 1), `оборвано ${abortedSaves}`)
  check("2: файл остался на V1 (премиса)", Math.abs((await fileVal()) - v1) < 1e-9, `файл ${await fileVal()}`)

  await context1.close() // быстрое закрытие: недописанная запись умирает вместе с окном

  check("2: файл после закрытия всё ещё V1 (премиса)", Math.abs((await fileVal()) - v1) < 1e-9, `файл ${await fileVal()}`)
  check("2: тень описывает лежащий на диске файл (премиса ворот, matchesSource)", await shadowMatches(id))
  // Здоровая подпись — «оборвано 1»: барьер фазы 1 гарантирует, что перекрыт только save фазы 2,
  // а правок в фазе 2 ровно одна (JF1.2: неудавшаяся запись ждёт следующей правки, а её нет).
  info(`оборванных записей всего: ${abortedSaves} (здоровая подпись — 1: только save фазы 2)`)

  // ================= Фаза 3: перезапуск клиента — жест обязан вернуться сам =================
  console.log("\n[3] перезапуск клиента: точка на новом месте, файл сходится")
  const context2 = await browser.newContext({ viewport: { width: 1600, height: 900 } })
  const page2 = await openEditor(context2)

  // ЗАМОК (красный до починки): адопция сажала курсор на файл, жест оставался серым redo.
  check("3: после перезапуска точка на новом месте (перемотка к head)",
    await waitCond(page2, async () => (await cellVal(page2)) === v2), `реально ${await cellVal(page2)}, ожидалось ${v2}`)
  check("3: файл сошёлся с журналом (лечащая автозапись, QA-I03)",
    await waitCond(page2, async () => Math.abs((await fileVal()) - v2) < 1e-9), `файл ${await fileVal()}`)
  // Перемотка не имеет права переотправить шаги: число дельт в цепочке не растёт.
  const chainAfter = await undoChain(id)
  check("3: перемотка не переотправила шаги (число дельт не выросло)", chainAfter.deltas === chainClosed.deltas,
    `deltas ${chainClosed.deltas} -> ${chainAfter.deltas}`)
  await checkInvariantIn(fixture, check, baseline, "3: точки целы (QA-I14)")
  check("3: ошибок страницы нет (QA-I13)", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))

  await context2.close()
} catch (aError) {
  if (!(aError instanceof BarrierNotMet)) throw aError
  console.log(`\nБАРЬЕР НЕ ВЗЯТ: ${aError.message}`)
  console.log("Фазы 2 и 3 НЕ ЗАПУСКАЛИСЬ: перекрывать маршрут save, пока запись фазы 1 в полёте,")
  console.log("нельзя — она была бы добита обвязкой, и замок проверялся бы на выдуманной премисе.")
  console.log("Смотреть: успела ли запись вообще (ui-diag «auto-write fires» / «file written») —")
  console.log("это либо чужая нагрузка на машине, либо настоящий дефект write-through (QA-I03).")
} finally {
  await browser.close()
  await sandbox.stop()
}

if (failures > 0) {
  console.log(`\nscenario-quick-close: ${failures} FAILURES`)
  process.exit(1)
}
console.log("\nscenario-quick-close: OK")
