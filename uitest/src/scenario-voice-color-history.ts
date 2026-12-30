// Замок плана docs/voice-color-history (шаг VCH2.1, VCH-D1…D4; находка F-0146, инвариант QA-I119).
//
// Владелец 2026-12-15 (треб. 1), «Баг»: «Смена цвета голоса не должна трогать историю правок — так же, как «Без звука»
// (решение LCL-D7).»
//
// Что было: правка точки голоса A (110 → 150), затем цвет голоса B из формы дорожки — и вся история правок файла
// стиралась: перечитанный дамп (сервер подмешивает цвет из секции проекта) по подписи модели не совпадал ни с базой, ни
// с текущим — «buildModel: FULL REBUILD — history dropped, point ids re-minted»; Ctrl+Z ничего не делал, после
// перезагрузки «OPEN: journal REFUSED — no chain state matches the file». «Без звука» историю не трогал.
//
// Раскладка: свой файл (имя с отметкой прогона), три голоса A (100@0, 110@100, 120@400), B (200…), C (300…); по дорожке
// на голос. Ожидания — по УСЛОВИЮ (файл, дамп, след), не паузой.
//   [0] правка точки A@100 110 → 150 в «Параметрах точки», Enter — запись легла (A@100 = 150 в файле);
//   [1] контроль: «Без звука» B, Ctrl+Z — A=110, Ctrl+Y — A=150, «Без звука» B снят;
//   [2] цвет голоса B из пикера на точке голоса в форме дорожки B — в дампе выбранный цвет, и он же — на холсте дорожки
//       B (пиксели кривой этого цвета; до смены их нет);
//   [3] в следе после цвета нет «FULL REBUILD» и «journal REFUSED», шагов журнала по-прежнему 1;
//   [4] Ctrl+Z — A=110, цвет B в дампе и на холсте прежний новый; Ctrl+Y — A=150;
//   [5] перезагрузка страницы — журнал принят («journal ADOPTED», шагов 1, без «REFUSED»), Ctrl+Z — A=110.
// До VCH1.1/VCH1.2 падают [3]–[5]; [0]–[2] зелёные (новый цвет доезжал до экрана — через полную перестройку).
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-voice-color-history.ts [--headed]
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { findVertex, laneCanvases } from "./canvas-drag.ts"
import { check, finish, info, newRunMark, sleep, waitUntil } from "./et-scenario-kit.ts"
import { viewKey } from "./hosts.ts"
import { LANE_FORM, closeLaneForm, openLaneFormAt } from "./lane-form-kit.ts"
import { readCanvas } from "./pcm-clip-kit.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3478)
const GEOMETRY = { durationSec: 400 }
const PALETTE_CELL = 10

const runMark = newRunMark()
const stem = `vch-${runMark}`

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
const sandboxDir = join(tmpdir(), "mindwave-uitest", `voice-color-history-${Date.now()}-${process.pid}`)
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
  [...aD.values()].map((aV) => `${aV.id}:muted=${aV.muted},color=${aV.color},@100=${aV.bases[1]}`).join("; ")
const aAt100 = async (): Promise<number | undefined> => (await dump()).get(0)?.bases[1]

const toHex = (aCss: string): string => {
  const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)/u.exec(aCss)
  return rgb === null ? `<${aCss}>` : `#${[rgb[1], rgb[2], rgb[3]].map((aP) => Number(aP).toString(16).padStart(2, "0")).join("")}`
}
const bgOf = async (aLocator: Locator): Promise<string> =>
  toHex(await aLocator.first().evaluate((aEl) => getComputedStyle(aEl).backgroundColor).catch(() => "нет"))

/** Цвет на холсте дорожки: сколько пикселей совпадают с ним (±6 на канал — сглаживание линий; приём scenario-lane-color). */
async function pixelsOf(aLane: number, aHex: string): Promise<number> {
  const px = await readCanvas(laneCanvases(page).nth(aLane))
  const want = [1, 3, 5].map((aI) => Number.parseInt(aHex.slice(aI, aI + 2), 16))
  let n = 0
  for (let o = 0; o < px.data.length; o += 4) {
    if (Math.abs(px.data[o]! - want[0]!) <= 6 && Math.abs(px.data[o + 1]! - want[1]!) <= 6 && Math.abs(px.data[o + 2]! - want[2]!) <= 6) n += 1
  }
  return n
}

const laneBlock = (aPage: Page, aLane: number): Locator =>
  aPage.locator(".tracks-panel__lane-block").filter({ has: aPage.locator(".tracks-panel__gtrack-header") }).nth(aLane)
const muteBtn = (aPage: Page, aLane: number): Locator =>
  laneBlock(aPage, aLane).locator(".tracks-panel__gtrack-header-act").filter({ has: aPage.locator('i:text-is("volume_up"), i:text-is("volume_off")') }).first()
const voiceSwatch = (aPage: Page, aVoiceId: number): Locator =>
  aPage.locator(`${LANE_FORM} [data-lane-form-voice="${aVoiceId}"] .lane-form__voice-color .color-swatch`)
const baseField = (aPage: Page): Locator => aPage.locator(".point-inspector-panel").first().locator('[data-step-field="baseFreq"] input').first()

const pageErrors: string[] = []
const page = await browser.newPage({ viewport: { width: 1600, height: 1300 } })
page.on("pageerror", (aError) => pageErrors.push(String(aError)))
// «Показывать выбранную точку» выключена: выбор точки иначе сдвигает окно графиков, и найденные координаты вершин уплывают.
await page.addInitScript((aKey) => { localStorage.setItem(aKey, "false") }, viewKey("follow-viewport"))
const cursor = createUiDiagCursor(sandbox.uiDiagTrail)
const takeJournal = async (): Promise<string[]> => (await cursor.take()).filter((aL) => aL.includes("[journal]"))
/** Последнее «steps=N» в строках следа — счёт шагов истории, который печатает сам слой дорожек. */
const lastSteps = (aLines: readonly string[]): number | null => {
  for (let i = aLines.length - 1; i >= 0; i -= 1) {
    const m = /\bsteps=(\d+)/u.exec(aLines[i]!)
    if (m !== null) return Number(m[1])
  }
  return null
}

/** Ctrl+Z / Ctrl+Y мимо полей ввода (Escape и щелчок по пустому верху окна снимают фокус поля). */
async function undoKey(aKey: "ControlOrMeta+z" | "ControlOrMeta+y"): Promise<void> {
  await page.keyboard.press("Escape")
  await page.mouse.click(800, 8)
  await page.keyboard.press(aKey)
}
const fileA = async (aWant: number, aMs = 10_000): Promise<{ readonly ok: boolean; readonly value: number | undefined }> =>
  await waitUntil(aAt100, (aV) => aV === aWant, aMs)

try {
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await sleep(800)
  await preloadFixture(page, file)
  await laneCanvases(page).nth(2).waitFor({ timeout: 30_000 })
  await sleep(1500)
  info(`старт: ${showDump(await dump())}`)
  await takeJournal()

  // [0] Правка точки A@100: 110 → 150.
  const canvasA = laneCanvases(page).nth(0)
  const hit = await findVertex(page, canvasA, 100, GEOMETRY)
  if (hit === null) throw new Error("вершина A@100 не найдена")
  if (!hit.baseLabel.includes("110")) throw new Error(`вершина A@100: база «${hit.baseLabel}», ожидалась 110`)
  const boxA = (await canvasA.boundingBox())!
  await page.mouse.click(boxA.x + hit.x, boxA.y + hit.y)
  await baseField(page).waitFor({ timeout: 10_000 })
  await baseField(page).fill("150")
  await baseField(page).press("Enter")
  const a0 = await fileA(150)
  check("[0] правка точки A 110 → 150 легла в файл", a0.ok, `A@100 ${a0.value}`)

  // [1] Контроль — «Без звука» B: история цела.
  await muteBtn(page, 1).click({ timeout: 5_000 })
  const muted = await waitUntil(async () => (await dump()).get(1)?.muted, (aM) => aM === true, 10_000)
  await sleep(500) // перечитывание после секции успевает дойти до слоя дорожек (как у цвета ниже)
  await undoKey("ControlOrMeta+z")
  const u1 = await fileA(110)
  await undoKey("ControlOrMeta+y")
  const r1 = await fileA(150)
  await muteBtn(page, 1).click({ timeout: 5_000 })
  const unmuted = await waitUntil(async () => (await dump()).get(1)?.muted, (aM) => aM === false, 10_000)
  check("[1] контроль: «Без звука» B, Ctrl+Z — A=110, Ctrl+Y — A=150, «Без звука» снят",
    muted.ok && u1.ok && r1.ok && unmuted.ok, `mute ${muted.value}; Ctrl+Z → ${u1.value}; Ctrl+Y → ${r1.value}; снят ${unmuted.value === false}`)
  await sleep(500)
  const beforeColor = await takeJournal()
  const stepsBefore = lastSteps(beforeColor)
  info(`шагов до цвета (по следу): ${stepsBefore}`)

  // [2] Цвет голоса B из пикера на точке голоса в форме дорожки B.
  await openLaneFormAt(page, 1)
  await voiceSwatch(page, 1).first().waitFor({ timeout: 10_000 })
  const color0 = (await dump()).get(1)?.color ?? null
  await voiceSwatch(page, 1).first().click({ timeout: 5_000 })
  const cube = page.locator(".color-swatch__popup .q-color-picker__cube").nth(PALETTE_CELL)
  const chosen = await bgOf(cube)
  const pixelsBefore = await pixelsOf(1, chosen)
  await cube.click({ timeout: 5_000 })
  await page.locator(".color-swatch__popup button").first().click({ timeout: 5_000 })
  await page.locator(".color-swatch__popup").first().waitFor({ state: "detached", timeout: 5_000 })
  const dumped = await waitUntil(async () => (await dump()).get(1)?.color, (aC) => aC === chosen, 10_000)
  await closeLaneForm(page)
  const drawn = await waitUntil(async () => await pixelsOf(1, chosen), (aN) => aN > 0, 10_000)
  check("[2] цвет B: в дампе выбранный, на холсте дорожки B — кривая этого цвета (до смены — ни пикселя)",
    chosen.startsWith("#") && chosen !== color0 && dumped.ok && pixelsBefore === 0 && drawn.ok,
    `было ${color0}, выбран ${chosen}, в дампе ${dumped.value}; пикселей до ${pixelsBefore}, после ${drawn.value}`)

  // [3] След после цвета: ни полной перестройки, ни отказа журнала; шагов столько же.
  await sleep(1000)
  const afterColor = await takeJournal()
  for (const l of afterColor) if (/buildModel|OPEN|REFUSED|colours/u.test(l)) info(`   ${l.slice(0, 200)}`)
  const rebuild = afterColor.find((aL) => aL.includes("FULL REBUILD"))
  const refused = afterColor.find((aL) => aL.includes("journal REFUSED"))
  const stepsAfter = lastSteps(afterColor)
  check("[3] в следе после цвета нет «FULL REBUILD» и «journal REFUSED»", rebuild === undefined && refused === undefined,
    (rebuild ?? refused ?? "").slice(0, 180))
  check("[3] шагов журнала по-прежнему 1", stepsBefore === 1 && stepsAfter === 1, `до ${stepsBefore}, после ${stepsAfter}`)

  // [4] Ctrl+Z откатывает правку A, цвет B остаётся новым; Ctrl+Y возвращает.
  await undoKey("ControlOrMeta+z")
  const u2 = await fileA(110)
  const colorAfterUndo = (await dump()).get(1)?.color ?? null
  await sleep(300)
  const pixelsAfterUndo = await pixelsOf(1, chosen)
  check("[4] Ctrl+Z после цвета — A=110, цвет B новый (дамп и холст)",
    u2.ok && colorAfterUndo === chosen && pixelsAfterUndo > 0, `A@100 ${u2.value}; цвет ${colorAfterUndo}; пикселей ${pixelsAfterUndo}`)
  await undoKey("ControlOrMeta+y")
  const r2 = await fileA(150)
  check("[4] Ctrl+Y — A=150", r2.ok, `A@100 ${r2.value}`)

  // [5] Перезагрузка страницы — журнал принят, Ctrl+Z работает.
  await sleep(1000)
  await takeJournal()
  await page.reload({ waitUntil: "load" })
  await laneCanvases(page).nth(2).waitFor({ timeout: 30_000 })
  const opened = await waitUntil(async () => await takeJournal(), (aL) => aL.some((aX) => aX.includes("OPEN: after restore")), 15_000, 100)
  const openLines: string[] = [...opened.value]
  await sleep(800)
  openLines.push(...(await takeJournal()))
  for (const l of openLines) if (/OPEN/u.test(l)) info(`   ${l.slice(0, 200)}`)
  const adopted = openLines.find((aL) => aL.includes("OPEN: journal ADOPTED"))
  const refusedOnOpen = openLines.find((aL) => aL.includes("REFUSED"))
  check("[5] после перезагрузки журнал принят: «journal ADOPTED steps=1», без «REFUSED»",
    adopted !== undefined && /\bsteps=1\b/u.test(adopted) && refusedOnOpen === undefined,
    (refusedOnOpen ?? adopted ?? "строки ADOPTED нет").slice(0, 180))
  await sleep(500)
  await undoKey("ControlOrMeta+z")
  const u3 = await fileA(110)
  check("[5] Ctrl+Z после перезагрузки — A=110", u3.ok, `A@100 ${u3.value}`)
  const d5 = await dump()
  check("[5] цвет B после перезагрузки — новый", d5.get(1)?.color === chosen, showDump(d5))
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-voice-color-history", "смена цвета голоса не трогает историю правок: Ctrl+Z после цвета откатывает правку, журнал принят после перезагрузки")
