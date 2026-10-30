// pcm-viz PCV2.10 — замок T-173 (QA-I96; PCV-D17, владелец п. 12, 14): PCM-голос в частотных режимах не рисуется.
// Заведён из пробы PCV2.6 (probe-pcv26-no-freq-line.ts) — та же сверка, порт свой.
//
// Дорожка владельца — «Meditative voice + 26Nature» в «Базе»: линия клипа (0 Гц) была прижата к низу графика с
// точками запусков на ней. Сверка не «где-то пусто», а «смешанная дорожка рисуется РОВНО как Meditative одна»:
// две дорожки одной высоты и режима, обе не первые в стопке, — холсты побайтно сравниваются. То же в «Биениях»
// (там 0 Гц клипа ещё и растягивал ось до нуля). Дорожка из одного 26Nature в «Базе» — подпись «нет частоты».
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-freq-no-clip.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  binauralVoice, firstOpen, forestSandbox, geometryOf, inkCount, laneCanvas, openForest, pcmVoice, putSection, readCanvas, scheduleVoices,
  volumeLane, waitFor, type CanvasPixels,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3435)
const WIN = { startSec: 0, endSec: 420 }
const H = 160

const lane = (aId: number, aVoiceIds: number[], aMode: "base" | "beat"): Record<string, unknown> =>
  ({ id: aId, voiceIds: aVoiceIds, mode: aMode, modes: [aMode], modeHeights: { [aMode]: H }, hidden: false })

/** Число пикселей, где два холста одного размера расходятся больше порога видимости (~8/255). */
function pixelDiff(aA: CanvasPixels, aB: CanvasPixels): { differ: number; total: number } {
  if (aA.data.length !== aB.data.length) return { differ: -1, total: 0 }
  let differ = 0
  for (let i = 0; i < aA.data.length; i += 4) {
    const d = Math.max(Math.abs(aA.data[i]! - aB.data[i]!), Math.abs(aA.data[i + 1]! - aB.data[i + 1]!), Math.abs(aA.data[i + 2]! - aB.data[i + 2]!))
    if (d > 8) differ += 1
  }
  return { differ, total: aA.data.length / 4 }
}

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-freq-no-clip-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const meditative = binauralVoice(voices)
  const clip = pcmVoice(voices, "26Nature.wav")
  const lanes = [
    volumeLane(1, meditative.id), // первая в стопке — у остальных нет оси времени сверху
    lane(2, [meditative.id, clip.id], "base"),
    lane(3, [meditative.id], "base"),
    lane(4, [clip.id], "base"),
    lane(5, [meditative.id, clip.id], "beat"),
    lane(6, [meditative.id], "beat"),
  ]
  const lanesStatus = await putSection(sandbox, projectId, "gtrackLanes", { lanes })
  const viewStatus = await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })
  check("раскладка и окно записаны в проект песочницы", lanesStatus === 200 && viewStatus === 200, `${lanesStatus}/${viewStatus}`)

  const page: Page = await openForest(browser, sandbox, fixture)
  await waitFor(() => scheduleVoices(page), (aV) => aV.length > 0, 60_000)
  await laneCanvas(page, 6).waitFor({ timeout: 30_000 })
  await page.mouse.move(2, 2)
  await page.waitForTimeout(2500)

  const [mixedBase, aloneBase, clipBase, mixedBeat, aloneBeat] = await Promise.all([2, 3, 4, 5, 6].map((aId) => readCanvas(laneCanvas(page, aId))))
  info(`холсты ${mixedBase!.cssW}×${mixedBase!.cssH} css, dpr ${mixedBase!.dpr}`)

  const g = geometryOf(mixedBase!, WIN)
  const bottom = inkCount(mixedBase!, 48, mixedBase!.cssW - 10, g.y0 - 5, g.y0 + 5)
  check("«База», Meditative + 26Nature: у нижнего края нет линии клипа", bottom.ink === 0, `чернил ${bottom.ink}/${bottom.total}`)
  const base = pixelDiff(mixedBase!, aloneBase!)
  check("«База»: смешанная дорожка рисуется ровно как Meditative одна", base.differ === 0, `расходятся ${base.differ}/${base.total} пикс.`)
  const curve = inkCount(aloneBase!, 48, aloneBase!.cssW - 10, 12, aloneBase!.cssH - 12)
  check("кривая Meditative на месте (контроль: холсты не пусты)", curve.ink > 500, `чернил ${curve.ink}`)
  const beat = pixelDiff(mixedBeat!, aloneBeat!)
  check("«Биения»: смешанная дорожка рисуется ровно как Meditative одна (ось не тянется к 0)", beat.differ === 0, `расходятся ${beat.differ}/${beat.total} пикс.`)

  const clipInk = inkCount(clipBase!, 48, clipBase!.cssW - 10, 12, clipBase!.cssH - 12)
  const caption = await page.locator(`.gtrack-view[data-gtrack-lane="4"] [data-gtrack-no-plot]`).textContent({ timeout: 2000 }).catch(() => null)
  check("«База» из одного 26Nature: графика нет, подпись «нет частоты»", clipInk.ink === 0 && caption !== null && caption.includes("нет частоты"), `чернил ${clipInk.ink}, подпись «${caption ?? "—"}»`)
  const otherCaptions = await page.locator("[data-gtrack-no-plot]").count()
  check("подпись — только на этой дорожке", otherCaptions === 1, `подписей ${otherCaptions}`)
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-freq-no-clip", "PCM-голос не рисуется в «Базе» и «Биениях»; пустой частотный график говорит почему")
