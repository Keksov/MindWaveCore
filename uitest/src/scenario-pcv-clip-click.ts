// T-177 (QA-I98) — замок pcm-viz PCV2.16 (PCV-D19, владелец п. 17): клик по клипу, на байтовой копии Forest.
// Заведён из пробы PCV2.14 (probe-pcv214-clip-click.ts) без изменения мер; красный на коде до PCV2.14.
//
// «Клик по блоку выделяет точку запуска этого клипа и открывает «Свойства точки» — как клик по вершине.
// Перемотка — кликом по тишине между клипами, по шкале времени и по другим графикам.»
//
// Раскладка (окно 40..220 с): дорожка 1 — «Громкость» бинаурального голоса (первая, с осью времени — не меряется);
// 2 — бинауральный + 26Nature в «Базе» (полоса клипов по умолчанию); 3 — 26Nature в «Клипах»; 4 — 26Nature в
// «Громкости» (капсулы по умолчанию); 5 — клип с тишиной после себя в окне, в «Клипах».
//
//   [1] клик по телу блока 26Nature в «Клипах» (далеко от вершины) открывает «Свойства точки» на точке запуска;
//   [2] то же по капсуле под «Громкостью»;
//   [3] то же по блоку в «Полосе клипов»;
//   [4] клик по тишине после клипа в «Клипах» перематывает (поле «Позиция» изменилось) и полей не открывает;
//   контроль: перед каждым кликом «Свойства точки» закрыты — открытие видно, а не осталось от прошлого клика.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-clip-click.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  PCM_TYPE_INDEX, binauralVoice, clipSummary, firstOpen, forestSandbox, geometryOf, laneCanvas, openForest, pcmVoice, putSection,
  readCanvas, volumeLane, waitClipUnderMouse, waitFor, type ScheduleVoice,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3442)
const WIN = { startSec: 40, endSec: 220 }

const lane = (aId: number, aVoiceIds: number[], aMode: string): Record<string, unknown> =>
  ({ id: aId, voiceIds: aVoiceIds, mode: aMode, modes: [aMode], modeHeights: { [aMode]: 160 }, hidden: false })

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-clip-click-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const long = pcmVoice(voices, "26Nature.wav")
  const li = long.entries.findIndex((aE) => Math.abs(aE.startSec - 123.968) < 0.01)
  if (li < 0) throw new Error("нет запуска 26Nature на 123,968 с")
  info(`26Nature: точка ${li + 1} на ${long.entries[li]!.startSec.toFixed(3)} с, звучит до ${(long.entries[li]!.startSec + long.entries[li]!.durationSec).toFixed(3)} с`)

  // Клип, у которого в окне есть тишина после конца звучания (отрезок длиннее клипа на ≥ 6 с).
  let quiet: { voice: ScheduleVoice; silenceSec: number } | null = null
  for (const v of voices) {
    if (v.typeIndex !== PCM_TYPE_INDEX || quiet !== null) continue
    const sec = (await clipSummary(sandbox, v.audioFilePath)).durationSec ?? 0
    if (sec <= 0) continue
    for (const e of v.entries) {
      const end = e.startSec + sec
      if (e.durationSec > sec + 6 && end > WIN.startSec + 5 && end + 4 < WIN.endSec - 2 && e.startSec + e.durationSec > end + 4) {
        quiet = { voice: v, silenceSec: end + 3 }
        break
      }
    }
  }
  if (quiet === null) throw new Error("в окне нет клипа с тишиной после себя")
  info(`тишина: голос ${quiet.voice.id} (${quiet.voice.audioFilePath.split(/[\\/]/u).pop()}) на ${quiet.silenceSec.toFixed(3)} с`)

  const lanes = [
    volumeLane(1, binaural.id), lane(2, [binaural.id, long.id], "base"), lane(3, [long.id], "clips"),
    lane(4, [long.id], "volume"), lane(5, [quiet.voice.id], "clips"),
  ]
  const status = [await putSection(sandbox, projectId, "gtrackLanes", { lanes }), await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })]
  check("раскладка и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  // «Показывать выбранную точку» выключена: иначе выбор точки сдвигает окно графиков.
  const page: Page = await openForest(browser, sandbox, fixture, async (aPage) => {
    await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
  })
  for (const id of [1, 2, 3, 4, 5]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await page.locator('[data-clip-strip-lane="2"] canvas').waitFor({ timeout: 30_000 })
  await page.mouse.move(2, 2)
  await page.waitForTimeout(4000)

  const panel = page.locator(".point-inspector-panel").first()
  const pointNumber = async (): Promise<string | null> =>
    (await panel.count()) === 0 ? null : await panel.locator("[data-point-number]").getAttribute("data-point-number").catch(() => null)
  const identity = async (): Promise<string> => (await panel.count()) === 0 ? "" : (await panel.locator(".point-inspector-panel__identity").innerText().catch(() => ""))
  const closeInspector = async (): Promise<void> => {
    if ((await panel.count()) === 0) return
    await page.locator(".panel-window", { has: panel }).locator('button[aria-label="Закрыть"]').first().click()
    await panel.waitFor({ state: "detached", timeout: 5000 }).catch(() => undefined)
  }
  const position = async (): Promise<string> => await page.locator(".track-status-bar__input input, input.track-status-bar__input").first().inputValue()

  const clickAt = async (aCanvas: Locator, aSec: number, aValue: number): Promise<void> => {
    await aCanvas.scrollIntoViewIfNeeded()
    const px = await readCanvas(aCanvas)
    const g = geometryOf(px, WIN)
    const box = (await aCanvas.boundingBox())!
    await page.mouse.click(box.x + g.timeToX(aSec), box.y + g.yOf(aValue))
  }
  const opensLaunch = async (aTag: string, aClick: () => Promise<void>): Promise<void> => {
    await closeInspector()
    check(`${aTag} контроль: до клика «Свойства точки» закрыты`, (await panel.count()) === 0)
    await aClick()
    const n = await waitFor(pointNumber, (aN) => aN === String(li + 1), 5000)
    check(`${aTag} «Свойства точки» открыты на точке запуска 26Nature`, n === String(li + 1) && (await identity()).includes("26Nature"), `точка ${n}, «${(await identity()).slice(0, 60)}»`)
  }

  // Тело блока — середина звучания запуска, далеко от вершины (вершина на 123,97 с).
  const bodySec = 160
  {
    const c = laneCanvas(page, 3)
    await c.scrollIntoViewIfNeeded()
    const g = geometryOf(await readCanvas(c), WIN)
    const box = (await c.boundingBox())!
    await waitClipUnderMouse(page, box.x + g.timeToX(bodySec), box.y + g.yOf(0.6), "26Nature.wav")
  }
  await opensLaunch("[1] «Клипы»:", () => clickAt(laneCanvas(page, 3), bodySec, 0.6))
  // Капсула — под кривой громкости 26Nature (около 0,25): значение 0,08.
  await opensLaunch("[2] капсула под «Громкостью»:", () => clickAt(laneCanvas(page, 4), bodySec, 0.08))
  await opensLaunch("[3] «Полоса клипов»:", async () => {
    const strip = page.locator('[data-clip-strip-lane="2"] canvas')
    await strip.scrollIntoViewIfNeeded()
    const px = await readCanvas(strip)
    const g = geometryOf(px, WIN)
    const box = (await strip.boundingBox())!
    await page.mouse.click(box.x + g.timeToX(bodySec), box.y + box.height / 2)
  })

  // --- [4] тишина перематывает и полей не открывает ---
  await closeInspector()
  const before = await position()
  await clickAt(laneCanvas(page, 5), quiet.silenceSec, 0.5)
  const after = await waitFor(position, (aP) => aP !== before, 4000)
  check("[4] клик по тишине после клипа перематывает (поле «Позиция» изменилось)", after !== before, `${before} → ${after}`)
  await page.waitForTimeout(500)
  check("[4] клик по тишине «Свойства точки» не открывает", (await panel.count()) === 0)

  await page.close()
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-pcv-clip-click", "клик по блоку клипа, капсуле и полосе открывает поля точки запуска; клик по тишине перематывает")
