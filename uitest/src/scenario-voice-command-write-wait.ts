// Замок плана docs/voice-command-write-wait (шаг VCW2.1, VCW-D1…D4; находка F-0143, инвариант QA-I117).
//
// Владелец 2026-12-10 (треб. 2), «Баг: щелчок ждёт запись»: «Команда дожидается конца идущей записи и применяется. Цвет
// голоса и соло (Shift+S) чинятся так же.»
//
// Что было: правка точки + Enter, через 250 мс уходит автозапись. Щелчок «Без звука» в доли секунды, пока она идёт,
// пропадал молча: панель звала сброс правок, сброс отвечал «занято» (след «file NOT written: нечем или занято …
// saving=true»), модель оставалась грязной — и панель выходила, не подав команду. Иконка прежняя, голос не заглушён,
// сообщения нет. Так же — цвет голоса из формы дорожки и соло Shift+S.
//
// Раскладка: свой файл (имя с отметкой прогона), три голоса A (100@0, 110@100, 120@400), B (200…), C (300…); по дорожке
// на голос. Окно записи — детерминированное: ответ на чтение документа записи (GET /api/audio/editor?path=…) задержан
// маршрутом Playwright на 2 с и до конца жеста (жест на медленной машине длиннее 2 с, LMX7.5); задерживается только первый GET после взвода — GET автозаписи правки.
// Каждый раунд: «Параметры точки» на A@100, база +1, Enter; ждём УСЛОВИЯ (не паузы): в следе «auto-write fires» и
// задержанный GET на маршруте — и тогда настоящий жест команды:
//   [1] щелчок «Без звука» в баре дорожки B — после записи иконка volume_off, в дампе сервера muted B = true, правка
//       точки A в файле;
//   [2] цвет голоса B из формы дорожки (свотч голоса, клетка палитры, «ОК») — цвет в дампе, правка точки в файле;
//   [3] щелчок по полоске дорожки A (фокус дорожки) и Shift+S — в дампе C (был не заглушён) и B заглушены, A — нет;
//   [4] в каждом раунде: команда подана, пока запись держала GET (предусловие окна); в следе «нечем или занято …
//       saving=true» и «file written»; запись секции voiceState ушла ПОСЛЕ ответа на запись файла (команда ждала, а не
//       обогнала запись). Строк конфликта в следе нет, ошибок страницы нет.
// До VCW1.1 падают [1]–[3] (иконка и дамп прежние) и [4] о записи секции (её нет — команда брошена).
//
// Шаг VCW3.2 (VCW-D5/VCW-D6). Владелец 2026-12-15 (треб. 3, приёмка VCW2.2): «Двойной = туда и обратно» — второй щелчок,
// поданный, пока первый ждёт запись, отменяет первый. Раунды двойного жеста (оба жеста — пока запись держит GET):
//   [5] два щелчка «Без звука» дорожки B (B до раунда звучит): после первого иконка volume_off (команда видна, пока
//       ждёт), после второго — volume_up; после записи в дампе muted B = false, иконка volume_up;
//   [6] Shift+S дважды на дорожке A (все звучат до раунда): после первого иконки B и C volume_off; после записи ни один
//       голос не заглушён — в дампе и на иконках.
// Готовность раунда — ответ на запись секции voiceState (не пауза): итог «как было» истинен и до записи, поэтому
// проверять его можно только ПОСЛЕ того, как пачка записана. До VCW3.1 падают [5] и [6] (иконка после первого щелчка
// прежняя; два щелчка — два «заглушить», двойной Shift+S оставляет соло), [1]–[4] зелёные.
//
// План docs/track-editor-mute-wait, шаг TMW2.1 (TMW-D1; находка F-0147). Владелец 2026-12-16: «Баг: как кнопка
// дорожки» — галка «Без звука» «Редактора трека» считается от «записанное + ждущее», как кнопка дорожки. Редактор
// открыт на дорожке B, жест — пока запись держит GET:
//   [7] два щелчка галки: после первого галка включена (и кнопка B volume_off), после второго — выключена (volume_up);
//       после записи в дампе muted B = false, галка выключена, кнопка B volume_up;
//   [8] один щелчок КНОПКИ «Без звука» дорожки B: сразу после него галка включена; после записи muted B = true, галка
//       включена.
// До TMW1.1 падают [7] и [8] (галка до конца записи показывает дамп; два щелчка галки — два «заглушить»), [1]–[6] зелёные.
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-voice-command-write-wait.ts [--headed]
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { findVertex, laneCanvases, type VertexHit } from "./canvas-drag.ts"
import { check, finish, info, newRunMark, sleep, waitUntil } from "./et-scenario-kit.ts"
import { LANE_BARS, LANE_FORM, closeLaneForm, openLaneFormAt } from "./lane-form-kit.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3476)
const GEOMETRY = { durationSec: 400 }
const GET_DELAY_MS = 2000
/** Дольше GET не держат и ради незаконченного жеста: предусловие «пока запись держала GET» тогда честно красное. */
const GET_DELAY_MAX_MS = 8000
const PALETTE_CELL = 10

const runMark = newRunMark()
const stem = `vcw-${runMark}`

const entry = (aDur: number, aBase: number): string =>
  `<entry duration="${aDur}" basefreq="${aBase}" beatfreq="4" volume_left="0.5" volume_right="0.5"/>\n`
const voiceXml = (aId: number, aName: string, aBase: number): string =>
  `<voice>\n<description>${aName}</description>\n<id>${aId}</id>\n<type>0</type>\n<voice_state>0</voice_state>\n<voice_hide>0</voice_hide>\n<voice_mute>0</voice_mute>\n<voice_mono>0</voice_mono>\n<entrycount>3</entrycount>\n<entries>\n` +
  entry(100, aBase) + entry(300, aBase + 10) + entry(0, aBase + 20) + `</entries>\n</voice>\n`
const seedXml =
  `<?xml version="1.0" encoding="UTF-8"?>\n<!-- See Gnaural documentation -->\n<schedule>\n<gnaural_version>1.0.20110606</gnaural_version>\n` +
  `<title>${stem}</title>\n<schedule_description>t</schedule_description>\n<author>t</author>\n<totaltime>400</totaltime>\n<voicecount>3</voicecount>\n<totalentrycount>9</totalentrycount>\n<loops>1</loops>\n<overallvolume_left>1</overallvolume_left>\n<overallvolume_right>1</overallvolume_right>\n<stereoswap>0</stereoswap>\n` +
  voiceXml(0, "A", 100) + voiceXml(1, "B", 200) + voiceXml(2, "C", 300) + `</schedule>\n`

if (withdrawSandboxDirEnv()) info("снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `voice-command-write-wait-${Date.now()}-${process.pid}`)
const file = join(sandboxDir, "files", stem, `${stem}.gnaural`)
// Посев — до старта: песочница без копии фикстур требует .gnaural на месте.
await mkdir(join(sandboxDir, "files", stem), { recursive: true })
await writeFile(file, seedXml, "utf8")
const sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser: Browser = await chromium.launch({ headless: !headed })

/** Голос по дампу сервера: сервер подмешивает в него секцию voiceState (то, что видит владелец), точки — разбор движком. */
interface DumpVoice { readonly id: number; readonly muted: boolean; readonly color: string | null; readonly bases: readonly number[] }
async function dump(): Promise<Map<number, DumpVoice>> {
  const res = await fetch(`${sandbox.baseUrl}/api/audio/schedule?path=${encodeURIComponent(file)}`)
  const data = (await res.json()) as { voices: { id: number; muted?: unknown; color?: unknown; entries: { baseFreqStart: number }[] }[] }
  return new Map(data.voices.map((aV) => [aV.id, {
    id: aV.id,
    muted: aV.muted === true,
    color: typeof aV.color === "string" ? aV.color.toLowerCase() : null,
    bases: aV.entries.map((aE) => aE.baseFreqStart),
  }]))
}
const showDump = (aD: Map<number, DumpVoice>): string =>
  [...aD.values()].map((aV) => `${aV.id}:muted=${aV.muted},color=${aV.color},A@100=${aV.bases[1]}`).join("; ")

const toHex = (aCss: string): string => {
  const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)/u.exec(aCss)
  return rgb === null ? `<${aCss}>` : `#${[rgb[1], rgb[2], rgb[3]].map((aP) => Number(aP).toString(16).padStart(2, "0")).join("")}`
}
const bgOf = async (aLocator: Locator): Promise<string> =>
  toHex(await aLocator.first().evaluate((aEl) => getComputedStyle(aEl).backgroundColor).catch(() => "нет"))

const laneBlock = (aPage: Page, aLane: number): Locator =>
  aPage.locator(".tracks-panel__lane-block").filter({ has: aPage.locator(".tracks-panel__gtrack-header") }).nth(aLane)
const muteBtn = (aPage: Page, aLane: number): Locator =>
  laneBlock(aPage, aLane).locator(".tracks-panel__gtrack-header-act").filter({ has: aPage.locator('i:text-is("volume_up"), i:text-is("volume_off")') }).first()
const muteIcon = async (aPage: Page, aLane: number): Promise<string> =>
  ((await muteBtn(aPage, aLane).locator("i").first().textContent()) ?? "").trim()
const voiceSwatch = (aPage: Page, aVoiceId: number): Locator =>
  aPage.locator(`${LANE_FORM} [data-lane-form-voice="${aVoiceId}"] .lane-form__voice-color .color-swatch`)
/** Галка «Без звука» «Редактора трека» (у дорожки B один голос — галка одна). */
const editorMute = (aPage: Page): Locator =>
  aPage.locator(".track-editor-view__voice-toggles .q-toggle").filter({ hasText: /Без звука|Mute/u }).first()
const editorMuted = async (aPage: Page): Promise<string> => (await editorMute(aPage).getAttribute("aria-checked")) ?? "нет"
const panelOf = (aPage: Page): Locator => aPage.locator(".point-inspector-panel").first()
const baseField = (aPage: Page): Locator => panelOf(aPage).locator('[data-step-field="baseFreq"] input').first()

/** Задержка ответа на чтение документа записи; задерживается только первый GET после `arm()`. */
let armed = false
let gestureEnded = false
const getDelay = { delayed: 0, done: 0 }
/** Порядок событий сети: ответ на запись файла и запросы записи секции voiceState. */
interface NetEvent { readonly kind: "file-saved" | "voice-state" | "voice-state-done"; readonly at: number; readonly body: string }
const net: NetEvent[] = []

const pageErrors: string[] = []
const page = await browser.newPage({ viewport: { width: 1600, height: 1300 } })
page.on("pageerror", (aError) => pageErrors.push(String(aError)))
page.on("request", (aReq) => {
  if (aReq.method() !== "POST" || !aReq.url().includes("/api/projects/section")) return
  const body = aReq.postData() ?? ""
  if (body.includes('"voiceState"')) net.push({ kind: "voice-state", at: Date.now(), body: body.slice(0, 200) })
})
page.on("response", (aRes) => {
  if (aRes.request().method() === "POST" && aRes.url().includes("/api/audio/editor/save")) net.push({ kind: "file-saved", at: Date.now(), body: "" })
  // VCW3.2: ответ на запись секции voiceState — готовность раундов двойного жеста ([5], [6]).
  if (aRes.request().method() === "POST" && aRes.url().includes("/api/projects/section") && (aRes.request().postData() ?? "").includes('"voiceState"')) {
    net.push({ kind: "voice-state-done", at: Date.now(), body: "" })
  }
})
// «Показывать выбранную точку» выключена: выбор точки иначе сдвигает окно графиков, и найденные координаты вершин уплывают.
await page.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
await page.route(/\/api\/audio\/editor\?/u, async (aRoute) => {
  if (!armed || aRoute.request().method() !== "GET") { await aRoute.continue(); return }
  armed = false
  getDelay.delayed += 1
  await sleep(GET_DELAY_MS)
  await waitUntil(async () => gestureEnded, (aEnded) => aEnded, GET_DELAY_MAX_MS - GET_DELAY_MS, 20)
  await aRoute.continue()
  getDelay.done += 1
})
const cursor = createUiDiagCursor(sandbox.uiDiagTrail)
const allJournal: string[] = []
const takeJournal = async (): Promise<string[]> => {
  const lines = (await cursor.take()).filter((aL) => aL.includes("[journal]"))
  allJournal.push(...lines)
  return lines
}

/** Вершина по времени на дорожке; подсказка вершины обязана назвать ожидаемую базу (не та дорожка — не пройдёт). */
async function vertex(aLane: number, aTimeSec: number, aBase: number): Promise<VertexHit & { readonly px: number; readonly py: number }> {
  const canvas = laneCanvases(page).nth(aLane)
  const hit = await findVertex(page, canvas, aTimeSec, GEOMETRY)
  if (hit === null) throw new Error(`вершина ${aTimeSec} с на дорожке ${aLane} не найдена`)
  if (!hit.baseLabel.includes(String(aBase))) throw new Error(`вершина ${aTimeSec} с на дорожке ${aLane}: база «${hit.baseLabel}», ожидалась ${aBase}`)
  const box = (await canvas.boundingBox())!
  return { ...hit, px: box.x + hit.x, py: box.y + hit.y }
}

let base = 110
interface Round {
  /** Команда подана, пока запись держала GET (предусловие окна). */
  readonly inWindow: boolean
  readonly detail: string
  readonly journal: readonly string[]
  readonly firstVoiceStateAfterSave: boolean | null
}

/**
 * Раунд: правка точки A (база +1, Enter); когда в следе «auto-write fires» и GET записи встал на маршруте — жест
 * `aGesture`; затем ждём отпуска GET, «file written» и условия `aApplied` (потолок — страховка, не порог).
 */
async function round(aLabel: string, aGesture: () => Promise<void>, aApplied: () => Promise<boolean>): Promise<Round> {
  await takeJournal() // отметка: дальше — только строки раунда
  const netFrom = net.length
  const delayedBefore = getDelay.delayed
  const doneBefore = getDelay.done
  armed = true
  gestureEnded = false
  base += 1
  await baseField(page).fill(String(base))
  await baseField(page).press("Enter")
  const tEnter = Date.now()
  const journal: string[] = []
  const fired = await waitUntil(async () => {
    journal.push(...(await takeJournal()))
    return journal.some((aL) => aL.includes("auto-write fires")) && getDelay.delayed === delayedBefore + 1
  }, (aOk) => aOk, 10_000, 20)
  if (!fired.ok) throw new Error(`${aLabel}: автозапись не стартовала или её GET не встал на маршруте (задержанных ${getDelay.delayed - delayedBefore})`)
  const tFired = Date.now() - tEnter
  await aGesture()
  const tGesture = Date.now() - tEnter
  const heldAtGesture = getDelay.done === doneBefore
  gestureEnded = true
  await waitUntil(async () => getDelay.done, (aN) => aN === doneBefore + 1, 10_000)
  const written = await waitUntil(async () => {
    journal.push(...(await takeJournal()))
    return journal.some((aL) => aL.includes("file written"))
  }, (aOk) => aOk, 15_000, 40)
  const applied = await waitUntil(aApplied, (aOk) => aOk, 15_000, 100)
  await sleep(500)
  journal.push(...(await takeJournal()))
  const events = net.slice(netFrom)
  const iSaved = events.findIndex((aE) => aE.kind === "file-saved")
  const iVoice = events.findIndex((aE) => aE.kind === "voice-state")
  info(`${aLabel}: Enter → auto-write fires и GET на маршруте за ${tFired} мс, жест кончился через ${tGesture} мс; запись держала GET в конце жеста: ${heldAtGesture}; file written: ${written.ok}; применено за ${applied.ms} мс: ${applied.ok}; сеть: ${events.map((aE) => aE.kind).join(" → ") || "—"}`)
  for (const l of journal) if (/auto-write fires|file |занято/u.test(l)) info(`   ${l.slice(0, 170)}`)
  return {
    inWindow: heldAtGesture,
    detail: `жест через ${tGesture} мс после Enter, GET отпущен после жеста: ${heldAtGesture}`,
    journal,
    firstVoiceStateAfterSave: iVoice < 0 ? null : iSaved >= 0 && iSaved < iVoice,
  }
}

function checkTrail(aTag: string, aRound: Round): void {
  check(`${aTag} предусловие: команда подана, пока запись держала документ`, aRound.inWindow, aRound.detail)
  const busy = aRound.journal.find((aL) => aL.includes("file NOT written: нечем или занято") && aL.includes("saving=true"))
  check(`${aTag} след: сброс команды застал запись («нечем или занято … saving=true»)`, busy !== undefined, busy?.slice(0, 140) ?? "строки нет")
  check(`${aTag} след: запись легла («file written»)`, aRound.journal.some((aL) => aL.includes("file written")))
  check(`${aTag} запись секции voiceState ушла после ответа на запись файла (команда ждала запись)`, aRound.firstVoiceStateAfterSave === true,
    aRound.firstVoiceStateAfterSave === null ? "записи секции нет — команда не подана" : aRound.firstVoiceStateAfterSave ? "" : "секция обогнала файл")
}

try {
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await sleep(800)
  await preloadFixture(page, file)
  await laneCanvases(page).nth(2).waitFor({ timeout: 30_000 })
  await sleep(1500)
  const d0 = await dump()
  const icons0 = [await muteIcon(page, 0), await muteIcon(page, 1), await muteIcon(page, 2)]
  check("контроль: три дорожки, все голоса звучат (иконки и дамп), своего цвета нет",
    (await page.locator(LANE_BARS).count()) === 3 && icons0.every((aI) => aI === "volume_up") && [...d0.values()].every((aV) => !aV.muted),
    `иконки ${icons0.join(",")}; ${showDump(d0)}`)

  // «Параметры точки» на A@100 — и окно увести вниз, под дорожки (плавающее, оно лежит поверх баров).
  const hitA = await vertex(0, 100, 110)
  await page.mouse.click(hitA.px, hitA.py)
  await baseField(page).waitFor({ timeout: 10_000 })
  const title = page.locator(".panel-window", { has: panelOf(page) }).locator(".panel-window__drag").first()
  const tb = await title.boundingBox()
  if (tb !== null) {
    await page.mouse.move(tb.x + 40, tb.y + tb.height / 2)
    await page.mouse.down()
    await page.mouse.move(tb.x + 40, tb.y + tb.height / 2 + 300, { steps: 8 })
    await page.mouse.move(tb.x + 40, 1150, { steps: 8 })
    await page.mouse.up()
  }
  await page.mouse.move(5, 5)
  const onA = await waitUntil(async () => Number(await baseField(page).inputValue()), (aV) => aV === 110, 5000)
  if (!onA.ok) throw new Error(`форма не на точке A (база ${onA.value})`)

  // [1] «Без звука» дорожки B во время записи.
  const r1 = await round("[1]", async () => { await muteBtn(page, 1).click({ timeout: 5_000 }) },
    async () => (await muteIcon(page, 1)) === "volume_off" && (await dump()).get(1)?.muted === true)
  const d1 = await dump()
  const icon1 = await muteIcon(page, 1)
  check("[1] щелчок «Без звука» B во время записи: иконка volume_off, в дампе muted B = true",
    icon1 === "volume_off" && d1.get(1)?.muted === true, `иконка ${icon1}; ${showDump(d1)}`)
  check("[1] правка точки A в файле", d1.get(0)?.bases[1] === base, `A@100 ${d1.get(0)?.bases[1]}, набрано ${base}`)
  checkTrail("[4] раунд [1]", r1)

  // [2] Цвет голоса B из формы дорожки B во время записи. Форма открыта ДО правки: жест в окне — только пикер.
  await openLaneFormAt(page, 1)
  await voiceSwatch(page, 1).first().waitFor({ timeout: 10_000 })
  const color0 = (await dump()).get(1)?.color ?? null
  let chosen = ""
  const r2 = await round("[2]", async () => {
    await voiceSwatch(page, 1).first().click({ timeout: 5_000 })
    // Цвет берётся с клетки палитры: свотч голоса перекрасится, только когда команда применится — после записи.
    const cube = page.locator(".color-swatch__popup .q-color-picker__cube").nth(PALETTE_CELL)
    chosen = await bgOf(cube)
    await cube.click({ timeout: 5_000 })
    await page.locator(".color-swatch__popup button").first().click({ timeout: 5_000 })
    await page.locator(".color-swatch__popup").first().waitFor({ state: "detached", timeout: 5_000 })
  }, async () => (await dump()).get(1)?.color === chosen)
  const d2 = await dump()
  check("[2] цвет голоса B из формы дорожки во время записи — в дампе выбранный",
    chosen.startsWith("#") && chosen !== color0 && d2.get(1)?.color === chosen, `было ${color0}, выбран ${chosen}; ${showDump(d2)}`)
  check("[2] правка точки A в файле", d2.get(0)?.bases[1] === base, `A@100 ${d2.get(0)?.bases[1]}, набрано ${base}`)
  checkTrail("[4] раунд [2]", r2)
  await closeLaneForm(page)
  // Выбор дорожки в панели снял выбор точки — «Параметры точки» снова на A@100 (окно осталось внизу).
  const hitA3 = await vertex(0, 100, base)
  await page.mouse.click(hitA3.px, hitA3.py)
  await page.mouse.move(5, 5)
  const backOnA = await waitUntil(async () => Number(await baseField(page).inputValue().catch(() => "NaN")), (aV) => aV === base, 10_000)
  if (!backOnA.ok) throw new Error(`форма не вернулась на точку A (база ${backOnA.value})`)

  // [3] Shift+S на дорожке A во время записи: C (звучит) и B (заглушён в [1]) — заглушены, A — нет.
  const before3 = await dump()
  check("[3] предусловие: C звучит, A звучит", before3.get(2)?.muted === false && before3.get(0)?.muted === false, showDump(before3))
  const r3 = await round("[3]", async () => {
    // Фокус дорожки A — щелчок по пустому месту её графика (у верхнего края, между вершинами 100 и 400 с): так фокус
    // уходит из поля «Параметров точки». Полоска-ручка фокус поля не снимает — Shift+S ушёл бы в поле.
    const boxA = (await laneCanvases(page).nth(0).boundingBox())!
    await page.mouse.click(boxA.x + boxA.width * 0.62, boxA.y + 6)
    await page.locator(LANE_BARS).nth(0).and(page.locator(".tracks-panel__gtrack-header--focused")).waitFor({ timeout: 3_000 })
    await page.keyboard.press("Shift+S")
  }, async () => {
    const d = await dump()
    return d.get(2)?.muted === true && d.get(1)?.muted === true && d.get(0)?.muted === false
  })
  const d3 = await dump()
  const icons3 = [await muteIcon(page, 0), await muteIcon(page, 1), await muteIcon(page, 2)]
  check("[3] Shift+S на A во время записи: в дампе B и C заглушены, A — нет; иконки так же",
    d3.get(0)?.muted === false && d3.get(1)?.muted === true && d3.get(2)?.muted === true && icons3.join(",") === "volume_up,volume_off,volume_off",
    `иконки ${icons3.join(",")}; ${showDump(d3)}`)
  check("[3] правка точки A в файле", d3.get(0)?.bases[1] === base, `A@100 ${d3.get(0)?.bases[1]}, набрано ${base}`)
  checkTrail("[4] раунд [3]", r3)

  // ── VCW3.2: двойной жест за время ожидания записи — «туда и обратно» (VCW-D5) ──
  const icons = async (): Promise<string> => [await muteIcon(page, 0), await muteIcon(page, 1), await muteIcon(page, 2)].join(",")
  /** Исходное раундов двойного жеста — все звучат. Вернуть заглушённые ВНЕ записи (запись не идёт — команда сразу). */
  async function allAudible(aLabel: string): Promise<void> {
    for (const lane of [0, 1, 2]) if ((await muteIcon(page, lane)) === "volume_off") await muteBtn(page, lane).click({ timeout: 5_000 })
    const ok = await waitUntil(async () => [...(await dump()).values()].every((aV) => !aV.muted) && (await icons()) === "volume_up,volume_up,volume_up",
      (aOk) => aOk, 15_000, 100)
    if (!ok.ok) throw new Error(`${aLabel}: исходное «все звучат» не установилось: иконки ${await icons()}; ${showDump(await dump())}`)
  }
  /** «Параметры точки» снова на A@100: щелчок по пустому месту графика (раунд [3]) снял выбор точки. */
  async function formOnA(): Promise<void> {
    const hit = await vertex(0, 100, base)
    await page.mouse.click(hit.px, hit.py)
    await page.mouse.move(5, 5)
    const on = await waitUntil(async () => Number(await baseField(page).inputValue().catch(() => "NaN")), (aV) => aV === base, 10_000)
    if (!on.ok) throw new Error(`форма не вернулась на точку A (база ${on.value})`)
  }
  const voiceStateDoneSince = (aFrom: number) => async (): Promise<boolean> => net.slice(aFrom).some((aE) => aE.kind === "voice-state-done")

  // [5] «Без звука» B дважды во время записи: после первого иконка volume_off, после записи B звучит.
  await allAudible("[5]")
  await formOnA()
  let mid5 = ""
  let after5 = ""
  const net5 = net.length
  const r5 = await round("[5]", async () => {
    await muteBtn(page, 1).click({ timeout: 5_000 })
    mid5 = await muteIcon(page, 1)
    await muteBtn(page, 1).click({ timeout: 5_000 })
    after5 = await muteIcon(page, 1)
  }, voiceStateDoneSince(net5))
  const d5 = await dump()
  const icon5 = await muteIcon(page, 1)
  check("[5] после ПЕРВОГО щелчка «Без звука» B (запись ещё идёт) иконка volume_off — ждущая команда видна",
    mid5 === "volume_off", `иконка между щелчками ${mid5}, после второго ${after5}`)
  check("[5] два щелчка «Без звука» B во время записи — туда и обратно: после записи в дампе muted B = false, иконка volume_up",
    d5.get(1)?.muted === false && icon5 === "volume_up", `иконка ${icon5}; ${showDump(d5)}`)
  check("[5] правка точки A в файле", d5.get(0)?.bases[1] === base, `A@100 ${d5.get(0)?.bases[1]}, набрано ${base}`)
  checkTrail("[4] раунд [5]", r5)

  // [6] Shift+S дважды на A во время записи: после первого B и C заглушены на иконках, после записи — никто.
  await allAudible("[6]")
  await formOnA()
  let mid6 = ""
  let after6 = ""
  const net6 = net.length
  const r6 = await round("[6]", async () => {
    // Фокус дорожки A — как в [3]: щелчок по пустому месту её графика уводит фокус из поля «Параметров точки».
    const boxA = (await laneCanvases(page).nth(0).boundingBox())!
    await page.mouse.click(boxA.x + boxA.width * 0.62, boxA.y + 6)
    await page.locator(LANE_BARS).nth(0).and(page.locator(".tracks-panel__gtrack-header--focused")).waitFor({ timeout: 3_000 })
    await page.keyboard.press("Shift+S")
    mid6 = await icons()
    await page.keyboard.press("Shift+S")
    after6 = await icons()
  }, voiceStateDoneSince(net6))
  const d6 = await dump()
  const icons6 = await icons()
  check("[6] после ПЕРВОГО Shift+S (запись ещё идёт) иконки A,B,C = volume_up,volume_off,volume_off — ждущее соло видно",
    mid6 === "volume_up,volume_off,volume_off", `между нажатиями ${mid6}, после второго ${after6}`)
  check("[6] Shift+S дважды во время записи — туда и обратно: после записи ни один голос не заглушён (дамп и иконки)",
    [...d6.values()].every((aV) => !aV.muted) && icons6 === "volume_up,volume_up,volume_up",
    `иконки ${icons6}; ${showDump(d6)}; запись секции после жеста: ${(await voiceStateDoneSince(net6)()) ? "была" : "не было"}`)
  check("[6] правка точки A в файле", d6.get(0)?.bases[1] === base, `A@100 ${d6.get(0)?.bases[1]}, набрано ${base}`)
  checkTrail("[4] раунд [6]", r6)

  // ── TMW2.1 (F-0147): галка «Без звука» «Редактора трека» — тот же переключатель, что кнопка дорожки ──
  await allAudible("[7]")
  await formOnA()
  await laneBlock(page, 1).locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 10_000 })
  await editorMute(page).waitFor({ timeout: 15_000 })
  const both = async (): Promise<string> => `галка ${await editorMuted(page)}, кнопка ${await muteIcon(page, 1)}`
  check("[7] предусловие: «Редактор трека» открыт на B, B звучит — галка выключена, кнопка volume_up",
    (await both()) === "галка false, кнопка volume_up", await both())

  // [7] Галка редактора дважды во время записи — туда и обратно.
  let mid7 = ""
  let after7 = ""
  const net7 = net.length
  const r7 = await round("[7]", async () => {
    await editorMute(page).click({ timeout: 5_000 })
    mid7 = await both()
    await editorMute(page).click({ timeout: 5_000 })
    after7 = await both()
  }, voiceStateDoneSince(net7))
  const d7 = await dump()
  const end7 = await both()
  check("[7] после ПЕРВОГО щелчка галки (запись ещё идёт) галка включена, кнопка B volume_off",
    mid7 === "галка true, кнопка volume_off", mid7)
  check("[7] после ВТОРОГО щелчка галки (запись ещё идёт) галка выключена, кнопка B volume_up",
    after7 === "галка false, кнопка volume_up", after7)
  check("[7] два щелчка галки во время записи — туда и обратно: после записи muted B = false, галка выключена, кнопка volume_up",
    d7.get(1)?.muted === false && end7 === "галка false, кнопка volume_up", `${end7}; ${showDump(d7)}`)
  check("[7] правка точки A в файле", d7.get(0)?.bases[1] === base, `A@100 ${d7.get(0)?.bases[1]}, набрано ${base}`)
  checkTrail("[4] раунд [7]", r7)

  // [8] Кнопка дорожки B во время записи — галка редактора не расходится с ней.
  await allAudible("[8]")
  await formOnA()
  check("[8] предусловие: галка выключена, кнопка volume_up", (await both()) === "галка false, кнопка volume_up", await both())
  let mid8 = ""
  const net8 = net.length
  const r8 = await round("[8]", async () => {
    await muteBtn(page, 1).click({ timeout: 5_000 })
    mid8 = await both()
  }, voiceStateDoneSince(net8))
  const d8 = await dump()
  const end8 = await both()
  check("[8] сразу после щелчка КНОПКИ «Без звука» B (запись ещё идёт) галка редактора включена, как кнопка",
    mid8 === "галка true, кнопка volume_off", mid8)
  check("[8] после записи muted B = true, галка включена, кнопка volume_off",
    d8.get(1)?.muted === true && end8 === "галка true, кнопка volume_off", `${end8}; ${showDump(d8)}`)
  check("[8] правка точки A в файле", d8.get(0)?.bases[1] === base, `A@100 ${d8.get(0)?.bases[1]}, набрано ${base}`)
  checkTrail("[4] раунд [8]", r8)

  const conflicts = allJournal.filter((aL) => /mtime разошёлся|конфликт/u.test(aL))
  check("[4] строк конфликта в следе нет", conflicts.length === 0, conflicts[0]?.slice(0, 160) ?? "")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-voice-command-write-wait", "«Без звука», цвет голоса и Shift+S, поданные во время автозаписи, дождались её и применились; двойной щелчок «Без звука» и двойной Shift+S за время записи — туда и обратно; галка «Без звука» «Редактора трека» — так же и не расходится с кнопкой дорожки; правка точки в файле, конфликта нет")
