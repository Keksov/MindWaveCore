// Замок плана docs/live-edit-write-wait (шаг LWW2.1, LWW-D1…D3; находка F-0136, инвариант QA-I114).
//
// Владелец 2026-12-06 (треб. 2), «Баг: ждать конца правки»: «Файл никогда не получает недонабранное значение: запись,
// заставшая открытую правку поля к моменту сборки файла, ждёт её конца (как сейчас делает автозапись до старта).»
//
// Что было: автозапись правки A ушла (250 мс после Enter) и ждёт документ (GET /api/audio/editor). В это время в форме
// «Параметры точки» другой точки набирают время «150» по пути к «125» — живая правка (PCV-D18) держит открытую
// транзакцию. Документ пришёл, и патч строился из модели с недонабранным 150: в файл ложилось 150, которого нет в
// журнале; Enter довозил 125 второй записью. Закрыть программу между ними — повторное открытие заводило «запись мимо
// журнала».
//
// Раскладка: свой файл (имя с отметкой прогона), два голоса — A (100@0, 110@100, 120@400) и B (200@0, 210@100, 220@200,
// 230@300, 240@400); по дорожке на голос.
// Жест (настоящий, мышью и клавиатурой): ответ на чтение документа задержан маршрутом Playwright на 2 с (только
// первый запрос после взвода — запись шага A). Щелчок по вершине A на 100 с — «Параметры точки», база 133, Enter — шаг,
// через 250 мс уходит автозапись и встаёт на задержанном GET. Через 300 мс после Enter — щелчок по вершине B на 100 с
// (форма переезжает на неё), щелчок в поле «Время», Ctrl+A, набор «150» БЕЗ Enter.
//   [1] предусловие — по следу ui-diag: «auto-write fires» стоит РАНЬШЕ «live BEGIN», «live END» между ними нет, GET
//       записи задержан маршрутом; не поймано — повтор с базы (новый файл), до 3 попыток, затем КРАСНЫЙ;
//   [2] задержанная запись кончилась (её строка в следе), файл на диске — прежнее время точки B (100 с, по дампу
//       сервера) и прежняя база A; строка следа называет причину отсрочки;
//   [3] Ctrl+A, «125», Enter — файл: точка B на 125 с, правка A (133) на месте;
//   [4] повторное открытие — без шага unlogged-write, файл не переписан.
// До LWW1.1 падает [2] (в файле 150) — и [2] о строке следа.
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-live-edit-write-wait.ts [--headed]
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { findVertex, laneCanvases, type VertexHit } from "./canvas-drag.ts"
import { check, finish, info, newRunMark, sleep, waitUntil } from "./et-scenario-kit.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { createUiDiagCursor, type UiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3473)
const GEOMETRY = { durationSec: 400 }
const MAX_ATTEMPTS = 3 // первая + до двух повторов с базы
const GET_DELAY_MS = 2000
const TYPE_AFTER_MS = 300

const runMark = newRunMark()

const entry = (aDur: number, aBase: number, aBeat: number): string =>
  `<entry duration="${aDur}" basefreq="${aBase}" beatfreq="${aBeat}" volume_left="0.5" volume_right="0.5"/>\n`
const voiceXml = (aId: number, aName: string, aEntries: readonly string[]): string =>
  `<voice>\n<description>${aName}</description>\n<id>${aId}</id>\n<type>0</type>\n<voice_state>0</voice_state>\n<voice_hide>0</voice_hide>\n<voice_mute>0</voice_mute>\n<voice_mono>0</voice_mono>\n<entrycount>${aEntries.length}</entrycount>\n<entries>\n` +
  aEntries.join("") + `</entries>\n</voice>\n`
const seedXmlFor = (aStem: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!-- See Gnaural documentation -->\n<schedule>\n<gnaural_version>1.0.20110606</gnaural_version>\n` +
  `<title>${aStem}</title>\n<schedule_description>t</schedule_description>\n<author>t</author>\n<totaltime>400</totaltime>\n<voicecount>2</voicecount>\n<totalentrycount>8</totalentrycount>\n<loops>1</loops>\n<overallvolume_left>1</overallvolume_left>\n<overallvolume_right>1</overallvolume_right>\n<stereoswap>0</stereoswap>\n` +
  voiceXml(0, "A", [entry(100, 100, 4), entry(300, 110, 4), entry(0, 120, 4)]) +
  voiceXml(1, "B", [entry(100, 200, 4), entry(100, 210, 4), entry(100, 220, 4), entry(100, 230, 4), entry(0, 240, 4)]) +
  `</schedule>\n`

interface Pt { readonly base: number; readonly t: number }
const show = (aPts: readonly Pt[]): string => aPts.map((aP) => `${aP.base}@${aP.t}`).join(", ")
const samePts = (aA: readonly Pt[], aB: readonly Pt[]): boolean =>
  aA.length === aB.length && aA.every((aP, i) => Math.abs(aP.base - aB[i]!.base) < 0.01 && Math.abs(aP.t - aB[i]!.t) < 0.001)
const sha = (aBytes: string | Buffer): string => createHash("sha256").update(aBytes).digest("hex").slice(0, 12)

const SEED_A: readonly Pt[] = [{ base: 100, t: 0 }, { base: 110, t: 100 }, { base: 120, t: 400 }]
const SEED_B: readonly Pt[] = [{ base: 200, t: 0 }, { base: 210, t: 100 }, { base: 220, t: 200 }, { base: 230, t: 300 }, { base: 240, t: 400 }]

if (withdrawSandboxDirEnv()) info("снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `live-edit-write-wait-${Date.now()}-${process.pid}`)
const filesDir = join(sandboxDir, "files")

/** Файл попытки: свой каталог и имя (повтор «с базы» — новый файл, не откат прежнего). */
async function seedFile(aAttempt: number): Promise<{ file: string; seed: string }> {
  const stem = `lww-${runMark}-${aAttempt}`
  const file = join(filesDir, stem, `${stem}.gnaural`)
  const seed = seedXmlFor(stem)
  await mkdir(join(filesDir, stem), { recursive: true })
  await writeFile(file, seed, "utf8")
  return { file, seed }
}

// Посев первой попытки — до старта: песочница без копии фикстур требует .gnaural на месте.
let current = await seedFile(1)
const sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser: Browser = await chromium.launch({ headless: !headed })

/** Точки голоса по дампу сервера (настоящий разбор файла движком). */
async function dumpPts(aFile: string, aVoiceId: number): Promise<Pt[]> {
  const res = await fetch(`${sandbox.baseUrl}/api/audio/schedule?path=${encodeURIComponent(aFile)}`)
  const data = (await res.json()) as { voices: { id: number; entries: { startSec: number; baseFreqStart: number }[] }[] }
  const voice = data.voices.find((aV) => aV.id === aVoiceId)
  return voice === undefined ? [] : voice.entries.map((aE) => ({ base: aE.baseFreqStart, t: aE.startSec }))
}
/** Файл перестал меняться (автозапись с дебаунсом): sha после тишины aQuietMs. */
async function settledSha(aFile: string, aQuietMs = 2500, aTimeoutMs = 30_000): Promise<string> {
  const deadline = Date.now() + aTimeoutMs
  let last = sha(await readFile(aFile))
  let since = Date.now()
  while (Date.now() < deadline) {
    await sleep(250)
    const cur = sha(await readFile(aFile))
    if (cur !== last) { last = cur; since = Date.now() } else if (Date.now() - since >= aQuietMs) return cur
  }
  return last
}
/** Виды шагов основной цепочки журнала песочницы, от снимка к голове. */
async function journalKinds(aFile: string): Promise<string[]> {
  const open = await fetch(`${sandbox.baseUrl}/api/projects/open`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: aFile }) })
  const id = ((await open.json()) as { id: string }).id
  const log = (await (await fetch(`${sandbox.baseUrl}/api/projects/undo-log?id=${encodeURIComponent(id)}&from=main`)).json()) as { commits: { type: string; payload: { kind?: string } }[] }
  return [...log.commits].reverse().map((aC) => aC.type === "snapshot" ? "snapshot" : String(aC.payload.kind))
}

/**
 * Задержка ответа на чтение документа (GET /api/audio/editor?path=…; запись — /api/audio/editor/save — не трогается).
 * Задерживается только первый запрос после `arm()`: это GET записи шага A.
 */
interface GetDelay { arm(): void; readonly delayed: number; readonly done: number }
async function installGetDelay(aPage: Page): Promise<GetDelay> {
  let armed = false
  const state = { delayed: 0, done: 0 }
  await aPage.route(/\/api\/audio\/editor\?/u, async (aRoute) => {
    if (!armed || aRoute.request().method() !== "GET") { await aRoute.continue(); return }
    armed = false
    state.delayed += 1
    await sleep(GET_DELAY_MS)
    await aRoute.continue()
    state.done += 1
  })
  return {
    arm: () => { armed = true },
    get delayed() { return state.delayed },
    get done() { return state.done },
  }
}

const pageErrors: string[] = []
async function openPage(aFile: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  // «Показывать выбранную точку» выключена: выбор точки иначе сдвигает окно графиков, и найденные координаты вершин уплывают.
  await page.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await sleep(800)
  await preloadFixture(page, aFile)
  await laneCanvases(page).nth(1).waitFor({ timeout: 30_000 })
  await sleep(1500)
  return page
}
const panelOf = (aPage: Page): Locator => aPage.locator(".point-inspector-panel").first()
const formField = (aPage: Page, aField: string): Locator => panelOf(aPage).locator(`[data-step-field="${aField}"] input`).first()

/** Вершина по времени на дорожке голоса; подсказка вершины обязана назвать ожидаемую базу (не та дорожка — не пройдёт). */
async function vertex(aPage: Page, aLane: number, aTimeSec: number, aBase: number): Promise<VertexHit & { readonly px: number; readonly py: number }> {
  const canvas = laneCanvases(aPage).nth(aLane)
  const hit = await findVertex(aPage, canvas, aTimeSec, GEOMETRY)
  if (hit === null) throw new Error(`вершина ${aTimeSec} с на дорожке ${aLane} не найдена`)
  if (!hit.baseLabel.includes(String(aBase))) throw new Error(`вершина ${aTimeSec} с на дорожке ${aLane}: база «${hit.baseLabel}», ожидалась ${aBase}`)
  const box = (await canvas.boundingBox())!
  return { ...hit, px: box.x + hit.x, py: box.y + hit.y }
}

interface TrailLine { readonly n: number; readonly inst: string; readonly what: string }
const parseTrail = (aRaw: readonly string[]): TrailLine[] => aRaw.flatMap((aL) => {
  const m = /^#(\d+)\/(\w+)\s+\d+ms \[journal\] (.*)$/u.exec(aL)
  return m === null ? [] : [{ n: Number(m[1]), inst: m[2]!, what: m[3]! }]
})
const DEFER_LINE = "file NOT written: открылась правка, пока ждали документ"

type Outcome =
  | { readonly kind: "caught"; readonly detail: string; readonly end: TrailLine }
  | { readonly kind: "early" | "late" | "none"; readonly detail: string }

/**
 * Предусловие по следу. Шаг A — первая «edit committed» после отметки; за ней «auto-write fires» (запись шага A, её
 * GET задержан); окно поймано, если «live BEGIN» стоит после «auto-write fires», «live END» между ними нет, и исход
 * записи («file written» / «file NOT written…») пришёл после «live BEGIN». Возвращает строку исхода записи.
 */
function judge(aLines: readonly TrailLine[]): Outcome {
  const a = aLines.find((aL) => aL.what.startsWith("edit committed"))
  if (a === undefined) return { kind: "none", detail: "шага A в следе нет" }
  const own = aLines.filter((aL) => aL.inst === a.inst)
  const iA = own.indexOf(a)
  const iFires = own.findIndex((aL, i) => i > iA && aL.what.startsWith("auto-write fires"))
  const iBegin = own.findIndex((aL, i) => i > iA && aL.what.startsWith("live BEGIN"))
  const iEnd = own.findIndex((aL, i) => i > iFires && (aL.what.startsWith("file written") || aL.what.startsWith("file NOT written")))
  if (iBegin >= 0 && (iFires < 0 || iBegin < iFires)) return { kind: "early", detail: "правка открылась до старта записи (запись отложена до старта)" }
  if (iFires < 0 || iEnd < 0) return { kind: "none", detail: "исхода записи шага A в следе ещё нет" }
  if (iBegin < 0 || iBegin > iEnd) return { kind: "late", detail: `запись кончилась (#${own[iEnd]!.n}) раньше правки` }
  const iLiveEnd = own.findIndex((aL, i) => i > iBegin && aL.what.startsWith("live END"))
  if (iLiveEnd >= 0 && iLiveEnd < iEnd) return { kind: "late", detail: "правка закрылась до исхода записи" }
  return { kind: "caught", detail: `#${own[iFires]!.n} auto-write fires → #${own[iBegin]!.n} live BEGIN → #${own[iEnd]!.n} ${own[iEnd]!.what.slice(0, 140)}`, end: own[iEnd]! }
}
async function awaitWriteEnd(aCursor: UiDiagCursor, aAll: TrailLine[], aTimeoutMs = 15_000): Promise<Outcome> {
  const deadline = Date.now() + aTimeoutMs
  let out: Outcome = { kind: "none", detail: "след молчит" }
  while (Date.now() < deadline) {
    aAll.push(...parseTrail(await aCursor.take()))
    out = judge(aAll)
    if (out.kind !== "none") return out
    await sleep(40)
  }
  return out
}

/** Одна попытка жеста на свежем файле. Окно поймано — страница открыта, правка «150» не закрыта. */
async function attempt(aFile: string): Promise<{ outcome: Outcome; page: Page; delay: GetDelay }> {
  const page = await openPage(aFile)
  const delay = await installGetDelay(page)
  const hitA = await vertex(page, 0, 100, 110)
  // Окно свойств — плавающее, поверх графиков: открыть на A и увести вниз, под дорожки.
  await page.mouse.click(hitA.px, hitA.py)
  const panel = panelOf(page)
  await panel.waitFor({ timeout: 10_000 }).catch(async () => {
    await page.locator('button:has(i:text-is("adjust"))').first().click({ timeout: 10_000 })
  })
  await formField(page, "baseFreq").waitFor({ timeout: 10_000 })
  const title = page.locator(".panel-window", { has: panel }).locator(".panel-window__drag").first()
  const tb = await title.boundingBox()
  if (tb !== null) {
    await page.mouse.move(tb.x + 40, tb.y + tb.height / 2)
    await page.mouse.down()
    await page.mouse.move(tb.x + 40, tb.y + tb.height / 2 + 300, { steps: 8 })
    await page.mouse.move(tb.x + 40, 760, { steps: 8 })
    await page.mouse.up()
  }
  // Координаты вершины B — заранее (поиск мышью долгий). Окно свойств уведено — проверим.
  const hitB = await vertex(page, 1, 100, 210)
  await page.mouse.move(5, 5)
  const onA = await waitUntil(async () => Number(await formField(page, "baseFreq").inputValue()), (aV) => aV === 110, 5000)
  if (!onA.ok) throw new Error(`форма не на точке A (база ${onA.value})`)

  const cursor = createUiDiagCursor(sandbox.uiDiagTrail)
  await cursor.take() // отметка: дальше — только строки этой попытки
  const all: TrailLine[] = []

  // Правка A: база 133, Enter — шаг; автозапись уйдёт через 250 мс и встанет на задержанном GET.
  delay.arm()
  const baseA = formField(page, "baseFreq")
  await baseA.fill("133")
  await baseA.press("Enter")
  const t0 = Date.now()
  await sleep(TYPE_AFTER_MS)
  // Форма — на точку B (щелчок по вершине), фокус — в поле «Время», всё выделено, набор «150» без Enter.
  await page.mouse.click(hitB.px, hitB.py)
  const onB = await waitUntil(async () => Number(await formField(page, "baseFreq").inputValue()), (aV) => aV === 210, 3000)
  if (!onB.ok) throw new Error(`форма не переехала на точку B (база ${onB.value})`)
  const timeB = formField(page, "timeSec")
  await timeB.click()
  await page.keyboard.press("ControlOrMeta+A")
  await page.keyboard.type("150")
  info(`набор «150» кончился через ${Date.now() - t0} мс после Enter; задержанных GET: ${delay.delayed}, отпущенных: ${delay.done}`)
  const outcome = await awaitWriteEnd(cursor, all)
  return { outcome, page, delay }
}

try {
  let caught: { page: Page; detail: string; end: TrailLine; delay: GetDelay } | null = null
  for (let n = 1; n <= MAX_ATTEMPTS && caught === null; n += 1) {
    if (n > 1) current = await seedFile(n)
    info(`попытка ${n}: ${current.file}`)
    const { outcome, page, delay } = await attempt(current.file)
    if (outcome.kind === "caught" && delay.delayed === 1) {
      caught = { page, detail: outcome.detail, end: outcome.end, delay }
      break
    }
    info(`попытка ${n}: окно не поймано — ${outcome.kind}: ${outcome.detail}; задержанных GET ${delay.delayed}`)
    await page.close()
  }
  check("[1] окно поймано: запись шага A стартовала, её GET задержан, правка «150» открыта до исхода записи и не закрыта",
    caught !== null, caught === null ? `окно не поймано за ${MAX_ATTEMPTS} попыток` : caught.detail)
  if (caught === null) throw new Error("окно не поймано — дальше мерить нечего")
  let page = caught.page
  const { file } = current

  // [2] Задержанная запись кончилась — файл прежний (недонабранного 150 нет), строка следа с причиной.
  await waitUntil(async () => caught!.delay.done, (aV) => aV === 1, 10_000)
  await sleep(1000) // исход записи уже в следе; дать долететь POST, если бы он был
  const ptsB = await dumpPts(file, 1)
  const ptsA = await dumpPts(file, 0)
  check("[2] пока правка открыта — в файле прежнее время точки B (100 с), недонабранного 150 нет", samePts(ptsB, SEED_B), show(ptsB))
  check("[2] пока правка открыта — голос A в файле прежний (запись отложена целиком)", samePts(ptsA, SEED_A), show(ptsA))
  check("[2] строка следа называет причину отсрочки", caught.end.what.startsWith(DEFER_LINE), caught.end.what.slice(0, 160))

  // [3] Enter с «125».
  const timeB = formField(page, "timeSec")
  await page.keyboard.press("ControlOrMeta+A")
  await page.keyboard.type("125")
  await timeB.press("Enter")
  await settledSha(file)
  const healedB = await dumpPts(file, 1)
  const healedA = await dumpPts(file, 0)
  check("[3] Enter(125): точка B в файле на 125 с",
    samePts(healedB, [{ base: 200, t: 0 }, { base: 210, t: 125 }, { base: 220, t: 200 }, { base: 230, t: 300 }, { base: 240, t: 400 }]), show(healedB))
  check("[3] Enter(125): правка A (133@100) в файле", samePts(healedA, [{ base: 100, t: 0 }, { base: 133, t: 100 }, { base: 120, t: 400 }]), show(healedA))
  const kindsBefore = await journalKinds(file)
  info(`журнал: ${JSON.stringify(kindsBefore)}`)

  // [4] Повторное открытие.
  const beforeReopen = sha(await readFile(file))
  await page.close()
  page = await openPage(file)
  await sleep(1500)
  const reopened = await journalKinds(file)
  check("[4] повторное открытие: шага unlogged-write нет", !reopened.includes("unlogged-write"), JSON.stringify(reopened))
  check("[4] повторное открытие: файл не переписан", (await settledSha(file, 1500)) === beforeReopen)
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "))
  await page.close()
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-live-edit-write-wait", "правка поля, открытая пока запись ждёт документ: файл не получил недонабранное, Enter довёз итог одной записью, повторное открытие без unlogged-write")
