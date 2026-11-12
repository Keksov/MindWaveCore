// pcm-viz PCV3.14 (PCV-D24, F-0117, QA-I104) — снятый с дорожки тональный голос не уносит «Полосу клипов».
//
// Владелец 2026-11-04: «если убрать бинуриальный голос, то вместе с ним исчезает график pcm клипов, если выбраны клипы,
// то их нужно продолжать показывать». Раскладка на копии Forest, окно 60–130 с:
//   дорожка 1 — смешанная «Meditative + 26Nature» в «Базе»: полоса по умолчанию;
//   дорожка 2 — «Клипы» одного 26Nature (контроль: клипы видны режимом — полосы по умолчанию нет);
//   дорожка 3 — раскладка со снимка владельца 2026-11-04 (п. 24): Meditative + 00…05Nature, 21Nature в «Базовой частоте
//   + Частоте биений + Громкости» — в «Громкости» у PCM-голосов капсулы, и PCV-D24 полосу после снятия гасил.
// Жест владельца: шестерёнка «Настройки дорожки» → «Голоса» → снять галку бинаурального голоса (дорожки 1 и 3). С lane-panel LNP3.1
// диалога нет: тот же блок «Голоса» — в форме дорожки панели «Параметры дорожек» (клик по имени дорожки), та же галка состава.
// Проверки:
//   [0] до: у дорожки 1 полоса есть, у дорожки 2 — нет;
//   [1] жест сработал: в раскладке дорожка 1 — только 26Nature, поле clipStrip не записано (умолчание, а не явное «вкл»);
//   [2] после: у дорожки 1 полоса на месте, и на ней блок запуска 26Nature закрашен;
//   [3] контроль после: у дорожки 2 полосы по-прежнему нет;
//   [4] дорожка 3: полоса была, бинауральный снят — полоса на месте, по строке на каждый из 7 клипов (блоки закрашены).
// До PCV3.13 падает [2]: умолчание включало полосу только у смешанной дорожки, а «База» PCM не рисует (PCV-D17).
// До PCV3.16 падает [4]: правило PCV-D24 считало капсулы «Громкости» показом клипов и полосу гасило (п. 24).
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
  check("[1] поле clipStrip не записано (полоса — умолчание, а не явное «вкл»)", stored !== null && !("clipStrip" in stored), JSON.stringify(stored?.clipStrip))

  // --- [2] полоса на месте, блок запуска закрашен ---
  const strip = page.locator('[data-clip-strip-lane="1"] canvas')
  const count = await waitFor(async () => await strip.count(), (aN) => aN === 1, 10_000)
  check("[2] после: у дорожки 1 «Полоса клипов» по-прежнему показана", count === 1, String(count))
  if (count === 1) {
    await strip.scrollIntoViewIfNeeded()
    const timeToX = (aW: number, aSec: number): number => MARGIN.left + ((aSec - WIN.startSec) / (WIN.endSec - WIN.startSec)) * (aW - MARGIN.left - MARGIN.right)
    const px = await waitFor(async () => await readCanvas(strip), (aPx) => {
      const b = inkCount(aPx, timeToX(aPx.cssW, launch.startSec) + 3, timeToX(aPx.cssW, launch.startSec + sounding(launch)) - 3, 2, aPx.cssH - 2)
      return b.ink > b.total * 0.9
    }, 30_000)
    const block = inkCount(px, timeToX(px.cssW, launch.startSec) + 3, timeToX(px.cssW, launch.startSec + sounding(launch)) - 3, 2, px.cssH - 2)
    check("[2] после: на полосе закрашен блок запуска 26Nature", block.total > 100 && block.ink > block.total * 0.9, `${block.ink}/${block.total}`)
  }

  // --- [3] контроль ---
  check("[3] контроль после: у дорожки в «Клипах» полосы по-прежнему нет", (await stripCount(page, 2)) === 0, String(await stripCount(page, 2)))

  // --- [4] дорожка со снимка владельца: «База + Биения + Громкость», капсулы в «Громкости» ---
  await untickTonal(3)
  const stored3 = await waitFor(async () => await storedLane(page, 3), (aL) => Array.isArray(aL?.voiceIds) && !(aL.voiceIds as number[]).includes(binaural.id), 10_000)
  check("[4] жест сработал: на дорожке 3 остались только 7 клипов", (stored3?.voiceIds as number[] | undefined)?.length === ownerClips.length, JSON.stringify(stored3?.voiceIds))
  const strip3 = page.locator('[data-clip-strip-lane="3"] canvas')
  const count3 = await waitFor(async () => await strip3.count(), (aN) => aN === 1, 10_000)
  check("[4] после: у дорожки 3 «Полоса клипов» по-прежнему показана", count3 === 1, String(count3))
  if (count3 === 1) {
    await strip3.scrollIntoViewIfNeeded()
    const px3 = await waitFor(async () => await readCanvas(strip3), (aPx) => inkCount(aPx, MARGIN.left + 1, aPx.cssW - MARGIN.right, 0, aPx.cssH).ink > 500, 30_000)
    const rowH = px3.cssH / ownerClips.length
    const rowsInked = ownerClips.filter((_, aI) => inkCount(px3, 1, MARGIN.left - 6, aI * rowH + 1, (aI + 1) * rowH - 1).ink > 0).length
    check("[4] после: в полосе строка с именем на каждый из 7 клипов", rowsInked === ownerClips.length, `${rowsInked}/${ownerClips.length}, высота ${px3.cssH}`)
  }
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-strip-voice-removed", "снятый с дорожки тональный голос не уносит «Полосу клипов»")
