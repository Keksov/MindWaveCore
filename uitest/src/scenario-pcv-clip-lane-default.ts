// pcm-viz PCV2.10 — замок T-174 (QA-I96; PCV-D15, PCV-D16, владелец п. 14): дорожка, которую редактор СОЗДАЁТ для
// PCM-голоса, — клиповая («Клипы»): блоки во всю высоту, пусто после конца клипа.
//
// Жест владельца, а не засев: у 21Nature дорожки нет, голос показывается кнопкой-глазом в панели «Список треков»
// (setVoiceVisible → defaultModeForVoice). Проверки:
//   1. новая дорожка записана на диск с modes ["clips"] (а не ["volume"], как до PCV2.8);
//   2. в окне звучания 21Nature закрашено НАД кривой громкости — блок во всю высоту (капсула «Громкости» лежит под
//      кривой, и эта полоса у неё пуста: контроль — та же мера на засеянной дорожке «Громкость» того же голоса);
//   3. после конца клипа пусто и над кривой, и под ней (у «Громкости» без капсул под кривой была бы заливка).
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-clip-lane-default.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  binauralVoice, clipSummary, firstOpen, forestSandbox, geometryOf, inkCount, laneCanvas, meanVol, openForest, pcmVoice, putSection,
  readCanvas, readSection, volumeLane, waitFor,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3436)
const WIN = { startSec: 60, endSec: 130 }

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-clip-lane-default-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

type StoredLane = { id: number; voiceIds: number[]; modes?: string[] }
const storedLanes = async (aProjectId: string): Promise<StoredLane[]> =>
  (((await readSection(sandbox, aProjectId, "gtrackLanes")) as { lanes?: StoredLane[] } | null)?.lanes ?? [])

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const short = pcmVoice(voices, "21Nature.wav")
  const shortClip = (await clipSummary(sandbox, short.audioFilePath)).durationSec ?? 0
  check("сводка клипа 21Nature есть", shortClip > 4, `${shortClip.toFixed(3)} с`)
  const launch = short.entries.find((aE) => aE.startSec > WIN.startSec + 2 && aE.startSec + shortClip + 10 < Math.min(WIN.endSec, aE.startSec + aE.durationSec))
  if (launch === undefined) throw new Error("у 21Nature нет запуска с тишиной после в окне")
  const next = short.entries[short.entries.indexOf(launch) + 1]!
  const volAt = (aSec: number): number => meanVol(launch) + (meanVol(next) - meanVol(launch)) * ((aSec - launch.startSec) / launch.durationSec)
  const soundEnd = launch.startSec + shortClip
  const silenceEnd = Math.min(WIN.endSec, launch.startSec + launch.durationSec)
  const curveTop = Math.max(volAt(launch.startSec), volAt(silenceEnd))
  info(`21Nature: запуск ${launch.startSec.toFixed(3)} с, клип ${shortClip.toFixed(3)} с, громкость до ${curveTop.toFixed(3)}`)
  check("полоса над кривой есть (громкость 21Nature ниже 0,8)", curveTop < 0.8, curveTop.toFixed(3))

  // У 21Nature нет ни одной дорожки: глаз создаёт новую только голосу без дорожек (setVoiceVisible). Поэтому контроль
  // меры («Громкость» того же голоса) — не здесь, а после жеста, на той же дорожке, переведённой в «Громкость».
  const lanes = [volumeLane(1, binaural.id)]
  const status = [await putSection(sandbox, projectId, "gtrackLanes", { lanes }), await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })]
  check("раскладка без дорожки 21Nature и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  const page: Page = await openForest(browser, sandbox, fixture)
  await laneCanvas(page, 1).waitFor({ timeout: 60_000 })
  check("до жеста у 21Nature дорожки нет", (await storedLanes(projectId)).every((aL) => !aL.voiceIds.includes(short.id)))

  // --- Жест: панель «Параметры дорожек» → «Голоса без дорожки» → «+ Дорожка» у 21Nature ---
  // lane-panel LNP2.3 (LNP-D3): строка голоса с глазом ушла вместе со «Списком треков»; дорожку голосу без дорожки даёт
  // «+ Дорожка» в группе «Голоса без дорожки» — тот же сеттер (addLaneForVoice, режим по голосу, PCV-D16).
  await page.locator('button[aria-expanded]:has(i:text-is("queue_music"))').first().click()
  const row = page.locator("[data-lane-panel-orphan]", { hasText: "21Nature" }).first()
  await row.waitFor({ timeout: 10_000 })
  await row.locator(".lane-panel__add-lane").first().click()
  const created = await waitFor(async () => (await storedLanes(projectId)).find((aL) => aL.voiceIds.length === 1 && aL.voiceIds[0] === short.id), (aL) => aL !== undefined, 10_000)
  check("[1] «+ Дорожка» создала дорожку 21Nature, и она записана с режимом «Клипы»", created !== undefined && JSON.stringify(created.modes) === '["clips"]', JSON.stringify(created ?? null))
  if (created === undefined) throw new Error("дорожка 21Nature не создана")
  await page.keyboard.press("Escape")
  await page.mouse.move(2, 2)

  const measure = async (aLaneId: number) => {
    const px = await readCanvas(laneCanvas(page, aLaneId))
    const g = geometryOf(px, WIN)
    const above = [g.yOf(0.97), g.yOf(curveTop + 0.08)] as const
    const below = [g.yOf(Math.min(volAt(launch.startSec), volAt(silenceEnd)) * 0.6), g.y0 - 2] as const
    const sound = [g.timeToX(launch.startSec + 0.3), g.timeToX(soundEnd - 0.3)] as const
    const silence = [g.timeToX(soundEnd + 0.4), g.timeToX(silenceEnd - 0.4)] as const
    return {
      soundAbove: inkCount(px, sound[0], sound[1], above[0], above[1]),
      silenceAbove: inkCount(px, silence[0], silence[1], above[0], above[1]),
      silenceBelow: inkCount(px, silence[0], silence[1], below[0], below[1]),
    }
  }
  await laneCanvas(page, created.id).waitFor({ timeout: 30_000 })
  const blocks = await waitFor(() => measure(created.id), (aM) => aM.soundAbove.ink > aM.soundAbove.total * 0.9 && aM.silenceBelow.ink === 0, 60_000)
  check("[2] окно звучания закрашено и над кривой — блок во всю высоту", blocks.soundAbove.total > 200 && blocks.soundAbove.ink > blocks.soundAbove.total * 0.9, `${blocks.soundAbove.ink}/${blocks.soundAbove.total}`)
  check("[3] после конца клипа — пусто над кривой", blocks.silenceAbove.total > 200 && blocks.silenceAbove.ink === 0, `${blocks.silenceAbove.ink}/${blocks.silenceAbove.total}`)
  check("[3] после конца клипа — пусто под кривой (обычной заливки громкости нет)", blocks.silenceBelow.total > 200 && blocks.silenceBelow.ink === 0, `${blocks.silenceBelow.ink}/${blocks.silenceBelow.total}`)

  // Контроль меры [2]: та же дорожка, переведённая в «Громкость» (капсулы лежат под кривой) — полоса над кривой пуста.
  // Страница закрывается ДО засева: открытая страница пишет раскладку сама и могла бы перезаписать засев.
  await page.close()
  await new Promise((aResolve) => setTimeout(aResolve, 1500))
  await putSection(sandbox, projectId, "gtrackLanes", { lanes: [volumeLane(1, binaural.id), volumeLane(created.id, short.id)] })
  const control = await openForest(browser, sandbox, fixture)
  await laneCanvas(control, created.id).waitFor({ timeout: 60_000 })
  await control.mouse.move(2, 2)
  const pxc = async () => {
    const px = await readCanvas(laneCanvas(control, created.id))
    const g = geometryOf(px, WIN)
    return {
      above: inkCount(px, g.timeToX(launch.startSec + 0.3), g.timeToX(soundEnd - 0.3), g.yOf(0.97), g.yOf(curveTop + 0.08)),
      silent: inkCount(px, g.timeToX(soundEnd + 0.4), g.timeToX(silenceEnd - 0.4), g.yOf(Math.min(volAt(launch.startSec), volAt(silenceEnd)) * 0.6), g.y0 - 2),
    }
  }
  const capsule = await waitFor(pxc, (aM) => aM.silent.ink === 0, 60_000)
  check("[2] контроль: у «Громкости» с капсулами та же полоса над кривой пуста", capsule.above.ink === 0, `${capsule.above.ink}/${capsule.above.total}`)
  await control.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-clip-lane-default", "дорожка PCM-голоса из панели голосов — «Клипы»: блоки во всю высоту, пусто после клипа")
