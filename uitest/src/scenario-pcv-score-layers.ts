// ЗАМОК T-180 (QA-I99) — pcm-viz PCV3.6: слои партитуры по ручке уровней (PCV-D21): две кривые, анализов под слои нет, вытеснений нет. Заведён из пробы PCV3.3 (probe-pcv33-layers.ts) без
// изменения мер; красный на коде до PCV3.1. Ниже — шапка пробы.
//
// pcm-viz PCV3.3 (PCV-D10, PCV-D21, владелец п. 18) — проба слоёв партитуры, на байтовой копии Forest.
//
// «Отдельная ручка уровней: сервер рендерит набор голосов тем же движком и тем же кэшем рендеров, но отдаёт только
// RMS по вёдрам и не держит анализ в памяти: место в лимите 6 не занимает.»
//
//   [1] партитура показана (секция проекта) — у неё две кривые слоёв: клипы микса и прочие голоса микса
//       (data-score-levels = pcm+others), нижняя граница оси — из данных;
//   [2] в полосе уровней (низ холста партитуры) кривые нарисованы — чернила есть; выше полосы, в поле осей, пусто;
//   [3] ни одного анализа спектрограммы под наборы слоёв (журнал сервера: строк `open solo=<набор слоя>` нет) и ни
//       одного вытеснения анализа (`analysis evicted`) за время пробы;
//   [4] ручка напрямую: тот же набор клипов — 200, вёдер ≈ длительность петли / 50 мс; повтор — тот же отпечаток;
//       пустой набор — 400.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-score-layers.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import { PCM_TYPE_INDEX, firstOpen, forestSandbox, inkCount, openForest, putSection, readCanvas, waitFor } from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3449)

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-score-layers-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

/** Голоса расписания из стора аудио (дамп движка с секцией голосов проекта: muted — глушение проекта). */
const dumpVoices = async (aPage: Page): Promise<{ id: number; typeIndex: number; muted: boolean }[]> =>
  (await aPage.evaluate(() => {
    type Store = { gnauralSchedule: { voices: { id: number; typeIndex: number; muted: boolean }[]; totalTimeSec: number } | null }
    const root = document.querySelector("#q-app") as { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } } | null
    return (root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.gnauralSchedule?.voices ?? []).map((v) => ({ id: v.id, typeIndex: v.typeIndex, muted: v.muted }))
  }))

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const status = await putSection(sandbox, projectId, "overallGraphs", {
    wave: false, spectrum: false, waveHidden: false, spectrumHidden: false, graphs: { score: { folded: false, hidden: false } },
  })
  check("партитура включена в секции проекта", status === 200, String(status))

  const mark = await sandbox.uiDiagTrail.size()
  const page: Page = await openForest(browser, sandbox, fixture)
  const score = page.locator("[data-overall-score]")
  await score.waitFor({ timeout: 60_000 })
  const all = await waitFor(() => dumpVoices(page), (aV) => aV.length === 31, 30_000)
  // Наборы слоёв так, как их понимает решение: микс без приглушённых (исключений из микса копия не содержит).
  const pcmSet = all.filter((v) => v.typeIndex === PCM_TYPE_INDEX && !v.muted).map((v) => v.id).sort((a, b) => a - b)
  const otherSet = all.filter((v) => v.typeIndex !== PCM_TYPE_INDEX && !v.muted).map((v) => v.id).sort((a, b) => a - b)
  info(`слой клипов: ${pcmSet.length} голосов, прочие: ${otherSet.length} (${otherSet.join(",")}); приглушённых: ${all.filter((v) => v.muted).length}`)

  // --- [1] две кривые ---
  const started = Date.now()
  const levels = await waitFor(async () => await score.getAttribute("data-score-levels"), (aS) => aS === "pcm+others", 240_000)
  check("[1] у партитуры две кривые слоёв: клипы и прочие", levels === "pcm+others", `${levels} за ${Date.now() - started} мс`)
  const floor = Number(await score.getAttribute("data-score-levels-floor"))
  check("[1] нижняя граница оси уровней — из данных (кратна 10 дБ, не выше −10)", Number.isFinite(floor) && floor <= -10 && floor % 10 === 0, String(floor))

  // --- [2] чернила в полосе уровней ---
  await score.scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  const px = await readCanvas(score.locator("canvas"))
  // Высота строки — из самой партитуры: холст = (строки + наибольшее число клипов + строки уровней) × строка.
  const rowsN = Number(await score.getAttribute("data-score-rows"))
  const maxN = Number(await score.getAttribute("data-score-max-count"))
  const rowH = px.cssH / (rowsN + maxN + (-floor / 10))
  info(`строка ${rowH.toFixed(2)} px (${rowsN} строк, ${maxN} клипов, ${-floor / 10} строк уровней)`)
  const bandH = (-floor / 10) * rowH
  const band = inkCount(px, 47, px.cssW - 9, px.cssH - bandH + 2, px.cssH - 1)
  check("[2] в полосе уровней кривые нарисованы", band.ink > 200, `${band.ink}/${band.total}`)

  // --- [3] анализов под слои нет, вытеснений нет ---
  const lines = (await sandbox.uiDiagTrail.since(mark)).toString("utf8").split("\n")
  const opens = lines.filter((l) => l.includes("server | open solo=")).map((l) => /open solo=(\S+)/u.exec(l)?.[1] ?? "")
  const layerKeys = new Set([pcmSet.join(","), otherSet.join(",")])
  const layerOpens = opens.filter((s) => layerKeys.has(s))
  check("[3] ни одного анализа спектрограммы под наборы слоёв", layerOpens.length === 0, `открытия: ${[...new Set(opens)].join(" | ") || "(нет)"}`)
  const evictions = lines.filter((l) => l.includes("analysis evicted")).length
  check("[3] ни одного вытеснения анализа", evictions === 0, String(evictions))

  // --- [4] ручка напрямую ---
  const url = (aSolo: readonly number[]): string => `${sandbox.baseUrl}/api/audio/solo-levels?path=${encodeURIComponent(fixture)}&solo=${aSolo.join(",")}`
  const r1 = await fetch(url(pcmSet))
  const b1 = (await r1.json()) as { bucketCount: number; durationSec: number; revision: string; solo: number[] }
  check("[4] ручка: набор клипов — 200, вёдер ≈ длительность / 50 мс", r1.status === 200 && Math.abs(b1.bucketCount - Math.ceil(b1.durationSec / 0.05)) <= 1,
    `${r1.status}, вёдер ${b1.bucketCount}, ${b1.durationSec.toFixed(3)} с`)
  const t0 = Date.now()
  const b2 = (await (await fetch(url(pcmSet))).json()) as { revision: string }
  check("[4] повтор — тот же отпечаток рендера", b2.revision === b1.revision, `${Date.now() - t0} мс`)
  const r3 = await fetch(`${sandbox.baseUrl}/api/audio/solo-levels?path=${encodeURIComponent(fixture)}&solo=`)
  check("[4] пустой набор — 400 (у рендера он значил бы весь микс)", r3.status === 400, String(r3.status))

  await page.close()
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-pcv-score-layers", "партитура: две кривые слоёв по ручке уровней, анализов под слои нет, вытеснений нет")
