// Замок плана docs/live-edit-reload (шаг LER2.1, LER-D1…D3; находка F-0134, инвариант QA-I112).
//
// Владелец 2026-11-26 (треб. 3), «Баг» на вопрос: «правка времени точки в форме сразу после другой правки сдвигает чужую
// точку и портит журнал, так что откат не возвращается к началу».
//
// Что было: перезагрузка после НАШЕЙ записи, пришедшая при открытой живой правке формы (PCV-D18), шла веткой «post-save
// REBASE»: модель — по дампу (без набранного), идентичности точек — позиционно из модели, где набранное время уже
// переставило точку через соседей. Enter формы двигал ЧУЖУЮ точку, журнал сервера расходился с моделью, повторное
// открытие заводило шаг «запись мимо журнала», откат не возвращал файл к базе.
//
// Раскладка: свой файл (имя с отметкой прогона), два голоса — A (точки 100@0, 110@100, 120@400) и B (200@0, 210@100,
// 220@200, 230@300, 240@400); по дорожке на голос (умолчание для тональных голосов).
// Жест (настоящий, мышью и клавиатурой): щелчок по вершине A на 100 с — «Параметры точки»; база 133, Enter — шаг, через
// 250 мс уходит автозапись. Сразу щелчок по вершине B на 100 с (форма переезжает на неё), щелчок в поле «Время»; в окне
// между стартом записи и её перезагрузкой набирается «350» (фокус в поле — живая правка открыта, точка уже за 200 и 300);
// ждём по следу ui-diag строку перезагрузки ЭТОЙ записи; Enter.
//   [1] предусловие — по следу, а не по паузе: после шага A «live BEGIN» формы стоит РАНЬШЕ строки перезагрузки записи
//       шага A, «live END» между ними нет, один инстанс. Окно не поймано — повтор с базы (новый файл, задержка набора
//       подстраивается по следу), всего до 4 попыток; затем КРАСНЫЙ «окно не поймано», а не пропуск;
//   [2] двинулась точка B, начатая в форме (база 210: 100 → 350), точка 300 с (база 230) на месте — по дампу сервера;
//       голос A — правка A на месте;
//   [3] журнал сервера согласован: у каждого шага сторона «до» = состояние цепочки перед ним (id, значения, индекс);
//   [4] перезагрузка страницы — без шага unlogged-write, файл не переписан;
//   [5] Ctrl+Z по числу шагов — файл = посев байт в байт.
// До LER1.1 падают [2]–[5] (Enter двигает точку 300 с; журнал несогласован; повторное открытие — unlogged-write).
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-live-edit-reload.ts [--headed]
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
const PORT = uitestPort(3471)
const GEOMETRY = { durationSec: 400 }
const MAX_ATTEMPTS = 4 // первая + до трёх повторов с базы
/** Ответ на запись придерживается: без этого окно — десяток мс, и на медленной машине набор мимо него (CI macOS, LMX7.7). */
const SAVE_HOLD_MS = 700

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

if (withdrawSandboxDirEnv()) info("снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `live-edit-reload-${Date.now()}-${process.pid}`)
const filesDir = join(sandboxDir, "files")

/** Файл попытки: свой каталог и имя (повтор «с базы» — новый файл, не откат прежнего). */
async function seedFile(aAttempt: number): Promise<{ file: string; seed: string }> {
  const stem = `ler-${runMark}-${aAttempt}`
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

interface JPoint { readonly id: string; readonly timeSec: number; readonly baseFreq: number; readonly beatFreqHalf: number; readonly volL: number; readonly volR: number }
interface JCommit {
  readonly cid: string
  readonly type: string
  readonly payload: {
    readonly kind?: string
    readonly schedule?: { voices: { id: number; entries: { pointId?: string; startSec: number; baseFreqStart: number; beatFreqHalfStart: number; volLStart: number; volRStart: number }[] }[] }
    readonly voices?: { voiceId: number; points?: { id: string; before: JPoint | null; beforeIndex: number | null; after: JPoint | null; afterIndex: number | null }[] }[]
  }
}
/** Основная цепочка журнала песочницы, от снимка к голове. */
async function journalCommits(aFile: string): Promise<JCommit[]> {
  const open = await fetch(`${sandbox.baseUrl}/api/projects/open`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: aFile }) })
  const id = ((await open.json()) as { id: string }).id
  const log = (await (await fetch(`${sandbox.baseUrl}/api/projects/undo-log?id=${encodeURIComponent(id)}&from=main`)).json()) as { commits: JCommit[] }
  return [...log.commits].reverse()
}
const kinds = (aCommits: readonly JCommit[]): string[] => aCommits.map((aC) => aC.type === "snapshot" ? "snapshot" : String(aC.payload.kind))

/**
 * Согласованность цепочки (как пробник триажа consistency.ts, без модели редактора — node не грузит модули GnauralCore):
 * состояние голосов — из снимка (точка = начало entry с её pointId); у каждой точки дельты со стороной «до» эта сторона
 * обязана совпасть с точкой того же id в состоянии (время и значения) и стоять на её индексе; затем дельта применяется
 * так же, как applyPointsDeltaSide (тронутые id вынимаются, «после» встают на свои индексы).
 */
function journalIssues(aCommits: readonly JCommit[]): string[] {
  const issues: string[] = []
  const snap = aCommits[0]
  if (snap === undefined || snap.type !== "snapshot" || snap.payload.schedule === undefined) return ["цепочка начинается не со снимка"]
  const state = new Map<number, JPoint[]>()
  for (const v of snap.payload.schedule.voices) {
    state.set(v.id, v.entries.map((aE) => ({ id: String(aE.pointId), timeSec: aE.startSec, baseFreq: aE.baseFreqStart, beatFreqHalf: aE.beatFreqHalfStart, volL: aE.volLStart, volR: aE.volRStart })))
  }
  const near = (aA: number, aB: number): boolean => Math.abs(aA - aB) < 1e-9
  const same = (aA: JPoint, aB: JPoint): boolean =>
    near(aA.timeSec, aB.timeSec) && near(aA.baseFreq, aB.baseFreq) && near(aA.beatFreqHalf, aB.beatFreqHalf) && near(aA.volL, aB.volL) && near(aA.volR, aB.volR)
  for (const c of aCommits.slice(1)) {
    for (const d of c.payload.voices ?? []) {
      if (!Array.isArray(d.points)) continue
      const pts = state.get(d.voiceId)
      if (pts === undefined) { issues.push(`${c.cid} v${d.voiceId}: голоса нет`); continue }
      for (const p of d.points) {
        if (p.before === null) continue
        const i = pts.findIndex((aQ) => aQ.id === p.id)
        if (i < 0) { issues.push(`${c.cid} v${d.voiceId} ${p.id}: «до» нет в цепочке`); continue }
        if (!same(pts[i]!, p.before)) issues.push(`${c.cid} v${d.voiceId} ${p.id}: «до» ${p.before.baseFreq}@${p.before.timeSec} ≠ цепочка ${pts[i]!.baseFreq}@${pts[i]!.timeSec}`)
        if (p.beforeIndex !== null && p.beforeIndex !== i) issues.push(`${c.cid} v${d.voiceId} ${p.id}: индекс «до» ${p.beforeIndex} ≠ цепочка ${i}`)
      }
      const touched = new Set(d.points.map((aP) => aP.id))
      const rest = pts.filter((aQ) => !touched.has(aQ.id))
      const placed = d.points
        .filter((aP) => aP.after !== null && aP.afterIndex !== null)
        .sort((aX, aY) => aX.afterIndex! - aY.afterIndex!)
      for (const p of placed) rest.splice(Math.max(0, Math.min(p.afterIndex!, rest.length)), 0, p.after!)
      state.set(d.voiceId, rest)
    }
  }
  return issues
}

const pageErrors: string[] = []
async function openPage(aFile: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  // «Показывать выбранную точку» выключена: выбор точки иначе сдвигает окно графиков, и найденные координаты вершин уплывают.
  await page.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
  await page.route("**/api/audio/editor/save", async (aRoute) => {
    const response = await aRoute.fetch()
    await sleep(SAVE_HOLD_MS)
    await aRoute.fulfill({ response }).catch(() => undefined) // страницу уже закрыли
  })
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

type Outcome =
  | { readonly kind: "caught"; readonly reload: string }
  | { readonly kind: "early"; readonly detail: string } // правка открылась ДО старта записи — запись отложена
  | { readonly kind: "late"; readonly detail: string } // перезагрузка пришла ДО правки
  | { readonly kind: "none"; readonly detail: string }

/**
 * Предусловие по следу. Шаг A — первая «edit committed» после отметки; его запись — «file written atStep=<шаг A>»;
 * перезагрузка этой записи — первая после неё строка ветки post-save («BEHIND»/«REBASE»/«REFUSED») или «markSaved».
 * Окно поймано, если «live BEGIN» стоит после шага A и раньше перезагрузки, а «live END» между ними нет.
 */
function judge(aLines: readonly TrailLine[]): Outcome {
  const a = aLines.find((aL) => aL.what.startsWith("edit committed"))
  if (a === undefined) return { kind: "none", detail: "шага A в следе нет" }
  const own = aLines.filter((aL) => aL.inst === a.inst)
  const stepA = /step=(\S+)/u.exec(a.what)?.[1] ?? ""
  const iA = own.indexOf(a)
  const iWritten = own.findIndex((aL, i) => i > iA && aL.what.startsWith("file written") && aL.what.includes(`atStep=${stepA}`))
  const iBegin = own.findIndex((aL, i) => i > iA && aL.what.startsWith("live BEGIN"))
  if (iWritten < 0) {
    const postponed = own.some((aL, i) => i > iA && aL.what.startsWith("auto-write postponed"))
    return postponed ? { kind: "early", detail: "запись шага A отложена (правка открылась раньше)" } : { kind: "none", detail: "записи шага A в следе нет" }
  }
  const iReload = own.findIndex((aL, i) => i > iWritten && (aL.what.startsWith("buildModel: post-save") || aL.what.startsWith("buildModel: skip — dump equals the EDITED")))
  if (iReload < 0) return { kind: "none", detail: "перезагрузки записи шага A в следе нет" }
  if (iBegin < 0 || iBegin > iReload) return { kind: "late", detail: `перезагрузка (#${own[iReload]!.n}) раньше правки` }
  const iEnd = own.findIndex((aL, i) => i > iBegin && aL.what.startsWith("live END"))
  if (iEnd >= 0 && iEnd < iReload) return { kind: "late", detail: "правка закрылась до перезагрузки" }
  const pre = own.slice(iA, iBegin)
  if (pre.some((aL) => aL.what.startsWith("auto-write postponed")) && !own.slice(iA, iBegin).some((aL) => aL.what.startsWith("auto-write fires"))) {
    return { kind: "early", detail: "правка открылась до старта записи" }
  }
  return { kind: "caught", reload: `#${own[iBegin]!.n} live BEGIN → #${own[iReload]!.n} ${own[iReload]!.what.slice(0, 160)}` }
}

/** Ждём строку перезагрузки записи шага A (или явный исход) по курсору следа. */
async function awaitReload(aCursor: UiDiagCursor, aAll: TrailLine[], aTimeoutMs = 15_000): Promise<Outcome> {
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

async function blurAll(aPage: Page): Promise<void> {
  await aPage.mouse.move(5, 5)
  await aPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}

/** Одна попытка жеста на свежем файле. Возвращает исход по следу и страницу (окно поймано — открытой, после Enter). */
async function attempt(aFile: string, aDelayMs: number): Promise<{ outcome: Outcome; page: Page }> {
  const page = await openPage(aFile)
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
  // Координаты вершины B — заранее (поиск мышью долгий; окно ловится за доли секунды). Окно свойств уведено — проверим.
  const hitB = await vertex(page, 1, 100, 210)
  await page.mouse.move(5, 5)
  const onA = await waitUntil(async () => Number(await formField(page, "baseFreq").inputValue()), (aV) => aV === 110, 5000)
  if (!onA.ok) throw new Error(`форма не на точке A (база ${onA.value})`)

  const cursor = createUiDiagCursor(sandbox.uiDiagTrail)
  await cursor.take() // отметка: дальше — только строки этой попытки
  const all: TrailLine[] = []

  // Правка A: база 133, Enter — шаг; автозапись уйдёт через 250 мс.
  const baseA = formField(page, "baseFreq")
  await baseA.fill("133")
  await baseA.press("Enter")
  const t0 = Date.now()
  // Форма — на точку B (щелчок по вершине), фокус — в поле «Время», всё выделено.
  await page.mouse.click(hitB.px, hitB.py)
  const onB = await waitUntil(async () => Number(await formField(page, "baseFreq").inputValue()), (aV) => aV === 210, 3000)
  if (!onB.ok) throw new Error(`форма не переехала на точку B (база ${onB.value})`)
  const timeB = formField(page, "timeSec")
  await timeB.click()
  await page.keyboard.press("ControlOrMeta+A")
  const wait = aDelayMs - (Date.now() - t0)
  if (wait > 0) await sleep(wait)
  await page.keyboard.type("350") // живая правка: «3», «35», «350» — точка уже за 200 и 300
  info(`набор «350» через ${Date.now() - t0} мс после Enter (цель ${aDelayMs} мс)`)
  const outcome = await awaitReload(cursor, all)
  if (outcome.kind === "caught") {
    await timeB.press("Enter")
  }
  return { outcome, page }
}

try {
  let delay = 500
  let caught: { page: Page; reload: string } | null = null
  for (let n = 1; n <= MAX_ATTEMPTS && caught === null; n += 1) {
    if (n > 1) current = await seedFile(n)
    info(`попытка ${n}: ${current.file}, задержка набора ${delay} мс`)
    const { outcome, page } = await attempt(current.file, delay)
    if (outcome.kind === "caught") {
      caught = { page, reload: outcome.reload }
      break
    }
    info(`попытка ${n}: окно не поймано — ${outcome.kind}: ${outcome.detail}`)
    await page.close()
    delay = outcome.kind === "early" ? delay + 80 : outcome.kind === "late" ? Math.max(150, delay - 60) : delay
  }
  check("[1] окно поймано: живая правка открыта ДО перезагрузки записи шага A и не закрыта до неё (один инстанс)", caught !== null,
    caught === null ? `окно не поймано за ${MAX_ATTEMPTS} попыток` : caught.reload)
  if (caught === null) throw new Error("окно не поймано — дальше мерить нечего")
  info(`след: ${caught.reload}`)
  let page = caught.page
  const { file, seed } = current

  // [2] Файл по дампу сервера.
  await settledSha(file)
  const ptsB = await dumpPts(file, 1)
  const ptsA = await dumpPts(file, 0)
  check("[2] двинулась точка B, начатая в форме (210: 100 → 350); 300 с (230) на месте",
    samePts(ptsB, [{ base: 200, t: 0 }, { base: 220, t: 200 }, { base: 230, t: 300 }, { base: 210, t: 350 }, { base: 240, t: 400 }]), show(ptsB))
  check("[2] голос A: правка A на месте (133@100)", samePts(ptsA, [{ base: 100, t: 0 }, { base: 133, t: 100 }, { base: 120, t: 400 }]), show(ptsA))

  // [3] Журнал сервера согласован.
  const commits = await journalCommits(file)
  const issues = journalIssues(commits)
  check("[3] журнал сервера согласован: «до» каждого шага = состояние цепочки", issues.length === 0, issues.slice(0, 3).join("; "))
  info(`журнал: ${JSON.stringify(kinds(commits))}`)

  // [4] Перезагрузка страницы.
  const beforeReopen = sha(await readFile(file))
  await page.close()
  page = await openPage(file)
  await sleep(1500)
  const reopened = await journalCommits(file)
  check("[4] перезагрузка страницы: шага unlogged-write нет", !kinds(reopened).includes("unlogged-write"), JSON.stringify(kinds(reopened)))
  check("[4] перезагрузка страницы: файл не переписан", (await settledSha(file, 1500)) === beforeReopen)

  // [5] Ctrl+Z по числу шагов — до посева.
  const undoSteps = reopened.length - 1
  for (let i = 0; i < undoSteps; i += 1) {
    await blurAll(page)
    await page.keyboard.press("ControlOrMeta+z")
    await sleep(1200)
  }
  const back = await settledSha(file, 3000)
  check(`[5] Ctrl+Z ×${undoSteps} до базы: файл = посев байт в байт`, back === sha(seed), `${back} против ${sha(seed)}; B ${show(await dumpPts(file, 1))}`)
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "))
  await page.close()
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-live-edit-reload", "живая правка формы в окне перезагрузки после записи: двинулась своя точка, журнал согласован, повторное открытие без unlogged-write, откат до посева байт в байт")
