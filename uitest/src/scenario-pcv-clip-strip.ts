// pcm-viz PCV2.10 — замок T-175 (QA-I96; PCV-D15, владелец п. 14): «Полоса клипов» на смешанной дорожке по умолчанию,
// выключение пишется на диск и переживает перезапуск сервера.
//
// Раскладка — как у владельца (п. 12): две смешанные дорожки «Meditative + клип» в «Базе» БЕЗ поля clipStrip (так
// выглядит каждая раскладка, сохранённая до PCV2.9) и бинауральная первой. Проверки:
//   1. полоса есть у обеих смешанных дорожек (строка на PCM-голос), у бинауральной нет (контроль);
//   2. в полосе блоки клипа закрашены; в поле осей — имя файла (PCV-D23, с PCV3.10), промежуток между ним и осью пуст
//      (контроль: блоки не рисуются где попало);
//   3. клик по блоку выделяет точку запуска 26Nature (data-selected-* полосы — пропс из хранилища);
//   4. выключение в меню вида у дорожки 2 убирает её полосу и пишет clipStrip:false; у дорожки 3 поля нет;
//   5. после перезапуска сервера у дорожки 2 полосы нет (переключатель «выкл»), у дорожки 3 — есть (контроль: выкл
//      отличим от «полос нет вообще»).
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-clip-strip.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  binauralVoice, clipSummary, closeMenu, firstOpen, forestSandbox, inkCount, laneCanvas, openForest, pcmVoice, putSection, readCanvas,
  readSection, restartForest, volumeLane, waitFor,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { openLaneFormAt } from "./lane-form-kit.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3437)
const WIN = { startSec: 60, endSec: 130 }
// Поля области построения графика дорожки (GTRACK_AXIS_MARGIN: left 46, right 8) — геометрия, а не подбор.
const MARGIN = { left: 46, right: 8 }

const mixed = (aId: number, aVoiceIds: number[]): Record<string, unknown> =>
  ({ id: aId, voiceIds: aVoiceIds, mode: "base", modes: ["base"], modeHeights: { base: 160 }, hidden: false })
const stripOf = (aPage: Page, aLaneId: number) => aPage.locator(`[data-clip-strip-lane="${aLaneId}"]`)
const stripCanvas = (aPage: Page, aLaneId: number) => stripOf(aPage, aLaneId).locator("canvas")

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-clip-strip-${Date.now()}-${process.pid}`)
let { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const long = pcmVoice(voices, "26Nature.wav")
  const short = pcmVoice(voices, "21Nature.wav")
  const clipSec = (await clipSummary(sandbox, long.audioFilePath)).durationSec ?? 0
  check("сводка клипа 26Nature есть", clipSec > 100, `${clipSec.toFixed(3)} с`)
  const sounding = (aE: { durationSec: number }): number => Math.min(clipSec, aE.durationSec)
  const index = long.entries.findIndex((aE) => aE.startSec > WIN.startSec + 3 && aE.startSec + sounding(aE) < WIN.endSec - 3 && sounding(aE) >= 6)
  if (index < 0) throw new Error("у 26Nature нет запуска ≥ 6 с целиком в окне")
  const launch = long.entries[index]!
  info(`26Nature: запуск №${index + 1} с ${launch.startSec.toFixed(3)} с, звучит ${sounding(launch).toFixed(3)} с`)

  const lanes = [volumeLane(1, binaural.id), mixed(2, [binaural.id, long.id]), mixed(3, [binaural.id, short.id])]
  const status = [await putSection(sandbox, projectId, "gtrackLanes", { lanes }), await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })]
  check("раскладка без clipStrip и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  const page: Page = await openForest(browser, sandbox, fixture)
  for (const id of [1, 2, 3]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await stripCanvas(page, 2).waitFor({ timeout: 30_000 }).catch(() => undefined)
  await page.mouse.move(2, 2)

  // --- 1. умолчание ---
  const counts = [await stripOf(page, 1).count(), await stripOf(page, 2).count(), await stripOf(page, 3).count()]
  check("[1] полоса по умолчанию у обеих смешанных дорожек, у бинауральной нет", counts.join("/") === "0/1/1", counts.join("/"))
  if (counts[1] !== 1) throw new Error("полосы у дорожки 2 нет — дальше проверять нечего")
  check("[1] строка полосы — один PCM-голос", (await stripOf(page, 2).getAttribute("data-clip-strip-rows")) === "1")

  // --- 2. блоки в полосе ---
  const strip = stripCanvas(page, 2)
  const timeToX = (aW: number, aSec: number): number => MARGIN.left + ((aSec - WIN.startSec) / (WIN.endSec - WIN.startSec)) * (aW - MARGIN.left - MARGIN.right)
  const measure = async () => {
    const px = await readCanvas(strip)
    return {
      px,
      block: inkCount(px, timeToX(px.cssW, launch.startSec) + 3, timeToX(px.cssW, launch.startSec + sounding(launch)) - 3, 2, px.cssH - 2),
      // PCV-D23: поле имени [0, 41) — имя прижато к оси с промежутком CLIP_NAME_GAP_PX 5; промежуток [41, 46) пуст.
      name: inkCount(px, 1, MARGIN.left - 5, 0, px.cssH),
      gap: inkCount(px, MARGIN.left - 4, MARGIN.left - 1, 0, px.cssH),
    }
  }
  const m = await waitFor(measure, (aM) => aM.block.ink > aM.block.total * 0.9, 30_000)
  check("[2] блок запуска 26Nature в полосе закрашен", m.block.total > 200 && m.block.ink > m.block.total * 0.9, `${m.block.ink}/${m.block.total}`)
  check("[2] в поле осей полосы — имя файла (PCV-D23)", m.name.ink > 20, `${m.name.ink}/${m.name.total}`)
  check("[2] контроль: промежуток между именем и осью пуст", m.gap.total > 10 && m.gap.ink === 0, `${m.gap.ink}/${m.gap.total}`)

  // --- 3. клик → точка запуска ---
  const box = (await strip.boundingBox())!
  const selected = async () => ({ voice: await stripOf(page, 2).getAttribute("data-selected-voice"), point: await stripOf(page, 2).getAttribute("data-selected-point") })
  const before = await selected()
  check("[3] до клика ничего не выделено", before.voice === null && before.point === null, JSON.stringify(before))
  await page.mouse.click(box.x + timeToX(m.px.cssW, launch.startSec + sounding(launch) / 2), box.y + box.height / 2)
  const after = await waitFor(selected, (aS) => aS.voice !== null, 5000)
  check("[3] клик по блоку выделил точку запуска 26Nature", after.voice === String(long.id) && after.point === String(index), `${JSON.stringify(after)}; ожидается ${long.id}/${index}`)

  // --- 4. выключить у дорожки 2 ---
  const stripFlag = async (aLaneId: number): Promise<unknown> => {
    const section = (await readSection(sandbox, projectId, "gtrackLanes")) as { lanes?: Array<Record<string, unknown>> } | null
    const l = section?.lanes?.find((aL) => aL.id === aLaneId)
    return l === undefined ? "нет дорожки" : l.clipStrip
  }
  const menuToggle = async (aPage: Page, aLaneIndex: number) => {
    await aPage.mouse.move(2, 2)
    await openLaneFormAt(aPage, aLaneIndex)
    const toggle = aPage.locator("[data-lane-panel] .lane-view__clip-strip").first()
    await toggle.waitFor({ timeout: 5000 })
    return toggle
  }
  await (await menuToggle(page, 1)).click()
  await closeMenu(page)
  await stripOf(page, 2).waitFor({ state: "detached", timeout: 5000 }).catch(() => undefined)
  check("[4] выключение убрало полосу дорожки 2, полоса дорожки 3 на месте", (await stripOf(page, 2).count()) === 0 && (await stripOf(page, 3).count()) === 1)
  const off = await waitFor(() => stripFlag(2), (aV) => aV === false, 10_000)
  check("[4] на диске у дорожки 2 clipStrip:false", off === false, String(off))
  check("[4] у нетронутой дорожки 3 поля clipStrip нет", (await stripFlag(3)) === undefined, String(await stripFlag(3)))
  await page.close()

  // --- 5. перезапуск сервера ---
  await sandbox.stop()
  ;({ sandbox, fixture } = await restartForest(PORT, sandboxDir))
  const again = await openForest(browser, sandbox, fixture)
  for (const id of [1, 2, 3]) await laneCanvas(again, id).waitFor({ timeout: 60_000 })
  await stripCanvas(again, 3).waitFor({ timeout: 30_000 }).catch(() => undefined)
  await again.waitForTimeout(1500)
  check("[5] после перезапуска у дорожки 2 полосы нет, у дорожки 3 есть", (await stripOf(again, 2).count()) === 0 && (await stripOf(again, 3).count()) === 1,
    `${await stripOf(again, 2).count()}/${await stripOf(again, 3).count()}`)
  const toggle = await menuToggle(again, 1)
  const checked = await toggle.getAttribute("aria-checked")
  await closeMenu(again)
  check("[5] переключатель «Полоса клипов» дорожки 2 — «выкл»", checked === "false", `aria-checked=${checked}`)
  await again.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-clip-strip", "полоса клипов на смешанной дорожке по умолчанию, клик → точка, выключение переживает перезапуск")
