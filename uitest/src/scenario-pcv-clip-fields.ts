// T-178 (QA-I98) — замок pcm-viz PCV2.16 (PCV-D20, владелец п. 17): набор полей точки клипа, на байтовой копии Forest.
// Заведён из пробы PCV2.15 (probe-pcv215-clip-fields.ts) без изменения мер; красный на коде до PCV2.14.
//
// «Время запуска, громкость, L, R, баланс. Базовой частоты и биений нет — движок их у клипа не читает. Сверху —
// имя файла, длина клипа и сколько он звучит до следующей точки (обрезан ли).»
//
// Раскладка (окно 40..220 с): дорожка 1 — «Громкость» бинаурального голоса (первая, с осью времени); 2 — тот же
// голос в «Базе»; 3 — 26Nature в «Клипах».
//
//   [1] клик по блоку 26Nature (точка 4): полей «Базовая частота» и «Частота биений» нет, время/громкость/L/R есть;
//       сведение — «sounds», в тексте файл, сколько звучит и длина клипа — числа модели (min(клип, отрезок)),
//       «обрезан»;
//   [2] правка времени точки клипа (+1 с, уход фокуса): в расписании, перечитанном с сервера после записи, время
//       сдвинулось, а базовая частота и биения точки — те же, что до правки;
//   [3] тональная точка: форма прежняя — обе частоты есть, сведения нет;
//   [4] Shift+клик по следующей вершине 26Nature — таблица: у строк клипа вместо частот «—», громкость — поля.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-clip-fields.ts [--headed]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  binauralVoice, clipSummary, firstOpen, forestSandbox, geometryOf, laneCanvas, meanVol, openForest, pcmVoice, putSection, readCanvas,
  volumeLane, waitFor,
} from "./pcm-clip-kit.ts"
import { corpusGnauralPath } from "./corpus-seed.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3443)
const WIN = { startSec: 40, endSec: 220 }
const fmt = (aSec: number): string => String(Math.round(aSec * 100) / 100) // formatClipSec

const lane = (aId: number, aVoiceIds: number[], aMode: string): Record<string, unknown> =>
  ({ id: aId, voiceIds: aVoiceIds, mode: aMode, modes: [aMode], modeHeights: { [aMode]: 160 }, hidden: false })

/** Сырые точки голоса из расписания стора (дамп движка): время и частоты. */
const rawEntries = async (aPage: Page, aVoiceId: number): Promise<{ startSec: number; baseFreqStart: number; beatFreqHalfStart: number }[]> =>
  await aPage.evaluate((aId) => {
    type Store = { gnauralSchedule: { voices: { id: number; entries: { startSec: number; baseFreqStart: number; beatFreqHalfStart: number }[] }[] } | null }
    const root = document.querySelector("#q-app") as { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } } | null
    const v = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.gnauralSchedule?.voices.find((x) => x.id === aId)
    return (v?.entries ?? []).map((e) => ({ startSec: e.startSec, baseFreqStart: e.baseFreqStart, beatFreqHalfStart: e.beatFreqHalfStart }))
  }, aVoiceId)

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-clip-fields-${Date.now()}-${process.pid}`)
// [2] без этого слаб: у клипов Forest частоты нулевые, и «0 → 0» прошло бы и при обнулении. В копии корпуса
// четвёртой точке 26Nature — ненулевые база и биения (файл хранит полные биения; в дампе — половина).
const corpus = await corpusGnauralPath()
const xml = await readFile(corpus, "utf8")
let at = xml.indexOf("<description>26Nature.wav</description>")
for (let k = 0; k < 4; k += 1) at = xml.indexOf("<entry ", at + 1)
const entryEnd = xml.indexOf("/>", at)
const patchedEntry = xml.slice(at, entryEnd).replace('basefreq="0" beatfreq="0"', 'basefreq="123.5" beatfreq="7.25"')
if (patchedEntry === xml.slice(at, entryEnd)) throw new Error("точка 4 26Nature не та, что ждали: " + xml.slice(at, entryEnd))
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir, { [basename(corpus)]: Buffer.from(xml.slice(0, at) + patchedEntry + xml.slice(entryEnd), "utf8") })
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const long = pcmVoice(voices, "26Nature.wav")
  const clipSec = (await clipSummary(sandbox, long.audioFilePath)).durationSec ?? 0
  const li = long.entries.findIndex((aE) => Math.abs(aE.startSec - 123.968) < 0.01)
  const launch = long.entries[li]!
  const playSec = Math.min(clipSec, launch.durationSec)
  info(`26Nature: точка ${li + 1} на ${launch.startSec.toFixed(3)} с, отрезок ${launch.durationSec.toFixed(3)} с, клип ${clipSec.toFixed(3)} с → звучит ${playSec.toFixed(3)} с`)
  const bi = binaural.entries.findIndex((aE, aI) => aI > 0 && aE.startSec > WIN.startSec + 5 && aE.startSec + aE.durationSec < WIN.endSec - 2)

  const lanes = [volumeLane(1, binaural.id), lane(2, [binaural.id], "base"), lane(3, [long.id], "clips")]
  const status = [await putSection(sandbox, projectId, "gtrackLanes", { lanes }), await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })]
  check("раскладка и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  const page: Page = await openForest(browser, sandbox, fixture, async (aPage) => {
    await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
  })
  for (const id of [1, 2, 3]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await page.mouse.move(2, 2)
  await page.waitForTimeout(4000)

  const panel = page.locator(".point-inspector-panel").first()
  const field = (aName: string) => panel.locator(`[data-step-field="${aName}"] input`)
  const clipInfo = panel.locator("[data-point-clip-info]")
  const clickAt = async (aLaneId: number, aSec: number, aValue: number, aShift = false): Promise<void> => {
    const c = laneCanvas(page, aLaneId)
    await c.scrollIntoViewIfNeeded()
    const g = geometryOf(await readCanvas(c), WIN)
    const box = (await c.boundingBox())!
    if (aShift) await page.keyboard.down("Shift")
    await page.mouse.click(box.x + g.timeToX(aSec), box.y + g.yOf(aValue))
    if (aShift) await page.keyboard.up("Shift")
  }

  // --- [1] набор полей точки клипа ---
  // Точка открывается кликом по ВЕРШИНЕ, а не по блоку: клик по блоку стережёт T-177, а этот замок обязан
  // краснеть только за набор полей (PCV-D20).
  await clickAt(3, launch.startSec, meanVol(launch))
  await field("timeSec").waitFor({ timeout: 10_000 })
  // Окно свойств — плавающее поверх дорожек: увести вниз (пристыкуется), чтобы клики по графикам шли в графики.
  const title = page.locator(".panel-window", { has: panel }).locator(".panel-window__drag").first()
  const tb = (await title.boundingBox())!
  await page.mouse.move(tb.x + 40, tb.y + tb.height / 2)
  await page.mouse.down()
  await page.mouse.move(tb.x + 40, tb.y + tb.height / 2 + 300, { steps: 8 })
  await page.mouse.move(tb.x + 40, 760, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(800)
  check("[1] открыта точка запуска 26Nature", (await panel.locator("[data-point-number]").getAttribute("data-point-number")) === String(li + 1))
  const counts = [await field("baseFreq").count(), await field("beatFreq").count(), await field("timeSec").count(), await field("volL").count(), await field("volR").count()]
  check("[1] у точки клипа нет полей «Базовая частота» и «Частота биений»; время, L, R есть", counts.join("/") === "0/0/1/1/1", counts.join("/"))
  const kind = await waitFor(async () => await clipInfo.getAttribute("data-clip-kind").catch(() => null), (aK) => aK === "sounds", 10_000)
  const text = await clipInfo.innerText().catch(() => "")
  check("[1] сведение: клип звучит (сводка пришла)", kind === "sounds", String(kind))
  check("[1] сведение: файл, сколько звучит и длина клипа — числа модели, «обрезан»",
    text.includes("26Nature.wav") && text.includes(fmt(playSec)) && text.includes(fmt(clipSec)) && text.includes("обрезан"), text)

  // --- [2] правка времени не трогает частоты ---
  const before = (await rawEntries(page, long.id))[li]!
  check("[2] контроль: у точки клипа в копии ненулевые частоты (база 123,5, биения/2 3,625)", before.baseFreqStart === 123.5 && before.beatFreqHalfStart === 3.625, `база ${before.baseFreqStart}, биения/2 ${before.beatFreqHalfStart}`)
  const newTime = Math.round((launch.startSec + 1) * 1000) / 1000
  await field("timeSec").click()
  await page.keyboard.press("ControlOrMeta+A")
  await page.keyboard.type(String(newTime))
  await page.keyboard.press("Tab")
  const after = await waitFor(async () => (await rawEntries(page, long.id))[li], (aE) => aE !== undefined && Math.abs(aE.startSec - newTime) < 0.01, 20_000)
  check("[2] время точки клипа сдвинулось (расписание перечитано после записи)", after !== undefined && Math.abs(after.startSec - newTime) < 0.01, `${before.startSec} → ${after?.startSec}`)
  check("[2] базовая частота и биения точки клипа не изменились",
    after !== undefined && after.baseFreqStart === before.baseFreqStart && after.beatFreqHalfStart === before.beatFreqHalfStart,
    `база ${before.baseFreqStart} → ${after?.baseFreqStart}, биения/2 ${before.beatFreqHalfStart} → ${after?.beatFreqHalfStart}`)

  // --- [3] тональная точка: форма прежняя ---
  const base = laneCanvas(page, 2)
  await base.scrollIntoViewIfNeeded()
  const bpx = await readCanvas(base)
  const g2 = geometryOf(bpx, WIN)
  const vx = g2.timeToX(binaural.entries[bi]!.startSec)
  const ys: number[] = []
  for (let y = 12; y < bpx.cssH - 12; y += 1) {
    const o = (Math.round(y * bpx.dpr) * bpx.w + Math.round(vx * bpx.dpr)) * 4
    if (Math.max(Math.abs(bpx.data[o]! - 15), Math.abs(bpx.data[o + 1]! - 23), Math.abs(bpx.data[o + 2]! - 42)) > 40) ys.push(y)
  }
  const bb = (await base.boundingBox())!
  await page.mouse.click(bb.x + vx, bb.y + (ys[0]! + ys[ys.length - 1]!) / 2)
  await waitFor(async () => await panel.locator("[data-point-number]").getAttribute("data-point-number"), (aN) => aN === String(bi + 1), 5000)
  const tonal = [await field("baseFreq").count(), await field("beatFreq").count(), await clipInfo.count()]
  check("[3] тональная точка: обе частоты есть, сведения о клипе нет", tonal.join("/") === "1/1/0", tonal.join("/"))

  // --- [4] таблица: у строк клипа частот нет ---
  await clickAt(3, newTime, meanVol(launch))
  await waitFor(async () => await panel.locator("[data-point-number]").getAttribute("data-point-number"), (aN) => aN === String(li + 1), 5000)
  const next = long.entries[li + 1]!
  await clickAt(3, next.startSec, meanVol(next), true)
  const dashes = await waitFor(async () => await panel.locator("[data-pcm-no-freq]").count(), (aN) => aN > 0, 5000)
  const volInputs = await panel.locator('td[data-step-field="volL"] input').count()
  const freqInputs = await panel.locator('td[data-step-field="baseFreq"] input, td[data-step-field="beatFreq"] input').count()
  check("[4] таблица строк клипа: вместо частот «—», полей частот нет, громкость — поля", dashes === 2 * volInputs && volInputs >= 2 && freqInputs === 0, `«—» ${dashes}, строк ${volInputs}, полей частот ${freqInputs}`)

  await page.close()
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-pcv-clip-fields", "у точки клипа свой набор полей и сведение; правка не трогает частоты; тональная точка — прежняя форма; в таблице «—»")
