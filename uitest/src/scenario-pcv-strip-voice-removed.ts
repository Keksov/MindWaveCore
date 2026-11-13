// pcm-viz PCV3.14 (PCV-D24, F-0117, QA-I104) — снятый с дорожки тональный голос не уносит клипы; с lane-panel LNP5.3
// (LNP-D24) они остаются В ГРАФИКЕ полосы, а «Полосы клипов» у аудиополосы нет.
//
// Владелец 2026-11-04: «если убрать бинуриальный голос, то вместе с ним исчезает график pcm клипов, если выбраны клипы,
// то их нужно продолжать показывать». Раскладка на копии Forest, окно 60–130 с:
//   дорожка 1 — смешанная «Meditative + 26Nature» в «Базе»: полоса по умолчанию;
//   дорожка 2 — «Клипы» одного 26Nature (контроль: клипы видны режимом — полосы по умолчанию нет);
//   дорожка 3 — раскладка со снимка владельца 2026-11-04 (п. 24): Meditative + 00…05Nature, 21Nature в «Базовой частоте
//   + Частоте биений + Громкости» — в «Громкости» у PCM-голосов капсулы, и PCV-D24 полосу после снятия гасил.
// Жест владельца: шестерёнка «Настройки дорожки» → «Голоса» → снять галку бинаурального голоса (дорожки 1 и 3). С lane-panel LNP3.1
// диалога нет: тот же блок «Голоса» — в форме дорожки панели «Параметры дорожек» (клик по имени дорожки), та же галка состава.
// Владелец 2026-11-14 (план lane-panel, п. 15): «зачем такой дорожке Полоса клипов, когда она сам и есть полоса клипов?»;
// на конфликт с п. 24 выбрано «Клипы остаются в графике»: у аудиополосы полосы клипов нет, а если клипы на ней нигде не
// видны, она сама получает режим «Клипы» (LNP-D24).
// Проверки:
//   [0] до: у дорожки 1 полоса есть, у дорожки 2 — нет;
//   [1] жест сработал: в раскладке дорожка 1 — только 26Nature, режимы «База + Клипы», поле clipStrip не записано;
//   [2] после: у дорожки 1 полосы клипов нет, а в её графике «Клипы» закрашен блок запуска 26Nature;
//   [3] контроль после: у дорожки 2 полосы по-прежнему нет;
//   [4] дорожка 3: бинауральный снят — режимы прежние («Громкость» показывает клипы капсулами), полосы нет, поле не
//       записано, на графике «Громкости» капсулы есть.
// До PCV3.13 падал [2]: умолчание включало полосу только у смешанной дорожки, а «База» PCM не рисует (PCV-D17).
// До LNP5.3 падают [1], [2] и [4]: «Клипы» не добавлялись, полоса оставалась (PCV-D24, PCV-D25).
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-strip-voice-removed.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  binauralVoice, clipSummary, firstOpen, forestSandbox, inkCount, laneCanvas, openForest, pcmVoice, putSection, readCanvas, waitFor,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { closeLaneForm, openLaneFormOf } from "./lane-form-kit.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3456)
const WIN = { startSec: 60, endSec: 130 }
// Поля области построения (GTRACK_AXIS_MARGIN) — геометрия кода, а не подбор.
const MARGIN = { left: 46, right: 8 }

const lane = (aId: number, aVoiceIds: number[], aMode: string, aModes: string[] = [aMode]): Record<string, unknown> =>
  ({ id: aId, voiceIds: aVoiceIds, mode: aMode, modes: aModes, modeHeights: Object.fromEntries(aModes.map((aM) => [aM, 120])), hidden: false })
// Холст графика режима дорожки: графики стопки идут в каноническом порядке режимов (GTRACK_MODES).
const MODE_ORDER = ["base", "beat", "clips", "volume", "balance"]
const modeCanvas = (aPage: Page, aLaneId: number, aModes: readonly string[], aMode: string) =>
  aPage.locator(`.gtrack-view[data-gtrack-lane="${aLaneId}"] canvas.gtrack-view__canvas`).nth(MODE_ORDER.filter((aM) => aModes.includes(aM)).indexOf(aMode))
const stripCount = async (aPage: Page, aLaneId: number): Promise<number> => await aPage.locator(`[data-clip-strip-lane="${aLaneId}"] canvas`).count()

/** Сохранённая дорожка из раскладки браузера (ключ раскладки хоста, один файл в песочнице). */
async function storedLane(aPage: Page, aLaneId: number): Promise<Record<string, unknown> | null> {
  return await aPage.evaluate((aId) => {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)!
      if (!key.endsWith("gtrack-lanes")) continue
      const byFile = JSON.parse(localStorage.getItem(key)!) as Record<string, Array<Record<string, unknown>>>
      for (const lanes of Object.values(byFile)) {
        const found = lanes.find((aL) => aL.id === aId)
        if (found !== undefined) return found
      }
    }
    return null
  }, aLaneId)
}

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-strip-voice-removed-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const long = pcmVoice(voices, "26Nature.wav")
  const desc = String((binaural as unknown as { description?: string }).description ?? "").trim()
  const clipSec = (await clipSummary(sandbox, long.audioFilePath)).durationSec ?? 0
  const sounding = (aE: { durationSec: number }): number => Math.min(clipSec, aE.durationSec)
  const launch = long.entries.find((aE) => aE.startSec > WIN.startSec + 3 && aE.startSec + sounding(aE) < WIN.endSec - 3 && sounding(aE) >= 6)
  if (launch === undefined) throw new Error("у 26Nature нет запуска ≥ 6 с целиком в окне")
  const ownerClips = ["00", "01", "02", "03", "04", "05", "21"].map((aN) => pcmVoice(voices, `${aN}Nature.wav`))
  info(`бинауральный #${binaural.id} «${desc}», 26Nature #${long.id}: запуск с ${launch.startSec.toFixed(3)} с, звучит ${sounding(launch).toFixed(3)} с`)

  const status = [
    await putSection(sandbox, projectId, "gtrackLanes", { lanes: [
      lane(1, [binaural.id, long.id], "base"),
      lane(2, [long.id], "clips"),
      lane(3, [binaural.id, ...ownerClips.map((aV) => aV.id)], "base", ["base", "beat", "volume"]),
    ] }),
    await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null }),
  ]
  check("раскладка и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  const page = await openForest(browser, sandbox, fixture)
  for (const id of [1, 2, 3]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await page.locator('[data-clip-strip-lane="1"] canvas').waitFor({ timeout: 30_000 })
  check("[0] до: у смешанной дорожки в «Базе» есть «Полоса клипов»", (await stripCount(page, 1)) === 1, String(await stripCount(page, 1)))
  check("[0] до: у дорожки в «Клипах» полосы нет", (await stripCount(page, 2)) === 0, String(await stripCount(page, 2)))

  await page.locator('[data-clip-strip-lane="3"] canvas').waitFor({ timeout: 30_000 })
  check("[0] до: у дорожки со снимка владельца есть «Полоса клипов»", (await stripCount(page, 3)) === 1, String(await stripCount(page, 3)))

  // --- жест владельца: форма дорожки (бывшие «Настройки дорожки») → «Голоса» → снять галку бинаурального голоса ---
  const untickTonal = async (aLaneId: number): Promise<void> => {
    await page.locator(`[data-gtrack-lane-bar="${aLaneId}"]`).first().scrollIntoViewIfNeeded()
    await openLaneFormOf(page, aLaneId)
    const box = page.locator(`[data-lane-panel] [data-lane-form-voice="${binaural.id}"] .lane-form__voice-box`).first()
    await box.waitFor({ timeout: 10_000 })
    await box.click()
    await closeLaneForm(page)
  }
  await untickTonal(1)

  const stored = await waitFor(async () => await storedLane(page, 1), (aL) => Array.isArray(aL?.voiceIds) && (aL.voiceIds as number[]).length === 1, 10_000)
  check("[1] жест сработал: на дорожке 1 остался только 26Nature", JSON.stringify(stored?.voiceIds) === JSON.stringify([long.id]), JSON.stringify(stored?.voiceIds))
  check("[1] режимы дорожки 1 — «База + Клипы» (клипы остались в графике, LNP-D24)", JSON.stringify(stored?.modes) === JSON.stringify(["base", "clips"]), JSON.stringify(stored?.modes))
  check("[1] поле clipStrip не записано", stored !== null && !("clipStrip" in stored), JSON.stringify(stored?.clipStrip))

  // --- [2] полосы клипов нет, блок запуска закрашен в графике «Клипы» ---
  const count = await waitFor(async () => await stripCount(page, 1), (aN) => aN === 0, 10_000)
  check("[2] после: у аудиополосы 1 «Полосы клипов» нет", count === 0, String(count))
  const clips1 = modeCanvas(page, 1, ["base", "clips"], "clips")
  await clips1.waitFor({ timeout: 30_000 })
  await clips1.scrollIntoViewIfNeeded()
  const timeToX = (aW: number, aSec: number): number => MARGIN.left + ((aSec - WIN.startSec) / (WIN.endSec - WIN.startSec)) * (aW - MARGIN.left - MARGIN.right)
  const blockOf = (aPx: Awaited<ReturnType<typeof readCanvas>>) =>
    inkCount(aPx, timeToX(aPx.cssW, launch.startSec) + 3, timeToX(aPx.cssW, launch.startSec + sounding(launch)) - 3, 20, aPx.cssH - 20)
  const px = await waitFor(async () => await readCanvas(clips1), (aPx) => blockOf(aPx).ink > blockOf(aPx).total * 0.9, 30_000)
  const block = blockOf(px)
  check("[2] после: в графике «Клипы» дорожки 1 закрашен блок запуска 26Nature", block.total > 100 && block.ink > block.total * 0.9, `${block.ink}/${block.total}`)

  // --- [3] контроль ---
  check("[3] контроль после: у дорожки в «Клипах» полосы по-прежнему нет", (await stripCount(page, 2)) === 0, String(await stripCount(page, 2)))

  // --- [4] дорожка со снимка владельца: «База + Биения + Громкость», капсулы в «Громкости» ---
  await untickTonal(3)
  const stored3 = await waitFor(async () => await storedLane(page, 3), (aL) => Array.isArray(aL?.voiceIds) && !(aL.voiceIds as number[]).includes(binaural.id), 10_000)
  check("[4] жест сработал: на дорожке 3 остались только 7 клипов", (stored3?.voiceIds as number[] | undefined)?.length === ownerClips.length, JSON.stringify(stored3?.voiceIds))
  check("[4] режимы дорожки 3 прежние («Громкость» показывает клипы капсулами), поле clipStrip не записано",
    JSON.stringify(stored3?.modes) === JSON.stringify(["base", "beat", "volume"]) && stored3 !== null && !("clipStrip" in stored3),
    `${JSON.stringify(stored3?.modes)} clipStrip=${JSON.stringify(stored3?.clipStrip)}`)
  const count3 = await waitFor(async () => await stripCount(page, 3), (aN) => aN === 0, 10_000)
  check("[4] после: у аудиополосы 3 «Полосы клипов» нет", count3 === 0, String(count3))
  // Капсулы — умолчание PCM-полосы (PCV-D5): выключает их только явное clipBand:false. Чернила холста тут не годятся —
  // линия громкости сама даёт их столько же.
  check("[4] капсулы «Громкости» не выключены (clipBand не false) — клипы видны в графике", stored3 !== null && stored3.clipBand !== false, JSON.stringify(stored3?.clipBand))
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-strip-voice-removed", "снятый с дорожки тональный голос не уносит «Полосу клипов»")
