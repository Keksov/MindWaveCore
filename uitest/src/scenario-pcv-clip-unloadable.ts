// pcm-viz PCV2.4 — ЗАМОК T-171 (QA-I94): клип, который движок не загрузит, — штриховка на дорожке и ровно одна
// ошибка в «Проблемах расписания»; обрезки в панель не идут.
//
// Владелец (план pcm-viz, п. 5): «Рваный край капсулы на дорожке, в панель «Проблемы» обрезки не идут. В панель идёт
// только «движок не загрузит файл» (ошибка). Панель не забивается 70 строками.» PCV-D6: «Клип, который движок не
// загрузит, — штриховка на всю длину отрезка.»
//
//   1. в КОПИИ Forest 23Nature.wav подменён 24-битным (движок: «WAV file is not 16-bit (bits=24)»);
//   2. раскладка: бинауральная + 23Nature («Громкость») + 26Nature («Громкость», у него в окне обрезки); окно 60…130 с;
//   3. 23Nature: под кривой диагональная штриховка, над кривой пусто;
//   4. «Проблемы расписания»: ровно одна строка «движок не загрузит аудиофайл» про 23Nature.wav со словами движка,
//      иконка ошибки; ни одной строки про 26Nature и его обрезки.
//
// КОНТРОЛИ: дорожка 4 — тот же 23Nature в «Громкости» с явно выключенными капсулами (clipBand:false, как в старой
// раскладке): обычная заливка, профиль плоский; кнопка «Капсулы» её формы (lane-panel LNP-D24: у аудиополосы
// переключателя «Капсулы на громкости» больше нет) — и штриховка есть: мера штриховки отличает её от заливки; обрезки 26Nature в окне есть (по дампу движка) — их отсутствие
// в панели что-то значит; до клика панели в доке нет.
//
// Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui. Звук не запускается.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-clip-unloadable.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  baseLane, binauralVoice, clipSummary, firstOpen, forestSandbox, geometryOf, hatchRatio, inkCount,
  laneCanvas, meanVol, openForest, pcmVoice, putSection, readCanvas, volumeLane, waitFor, wav24,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { closeLaneForm, openLaneFormOf } from "./lane-form-kit.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3429)
const WIN = { startSec: 60, endSec: 130 }
const BAD_CLIP = "23Nature.wav"
const REAL_CLIP = "26Nature.wav"

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-clip-unloadable-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir, { [BAD_CLIP]: wav24() })
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено при 24-битной подмене", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const bad = pcmVoice(voices, BAD_CLIP)
  const real = pcmVoice(voices, REAL_CLIP)
  const badSummary = await clipSummary(sandbox, bad.audioFilePath)
  const realClip = (await clipSummary(sandbox, real.audioFilePath)).durationSec ?? 0
  const reason = badSummary.reason ?? ""
  check("движок отказал в 23Nature (сводка ok:false с его словами)", badSummary.ok === false && reason.includes("16-bit"), reason.slice(0, 80))
  const truncations = real.entries.filter((aE) => aE.durationSec > 0 && aE.durationSec < realClip - 0.05 && aE.startSec + aE.durationSec > WIN.startSec && aE.startSec + aE.durationSec < WIN.endSec)
  check("[контроль] у 26Nature в окне есть обрезки по дампу движка", truncations.length >= 1, String(truncations.length))
  const seg = bad.entries.find((aE) => aE.startSec <= 70 && aE.startSec + aE.durationSec >= 120)
  if (seg === undefined) throw new Error("у 23Nature нет отрезка, покрывающего 70…120 с")
  info(`23Nature: отрезок ${seg.startSec.toFixed(2)}…${(seg.startSec + seg.durationSec).toFixed(2)} с, громкость ${meanVol(seg).toFixed(3)}`)

  const lanesStatus = await putSection(sandbox, projectId, "gtrackLanes", { lanes: [baseLane(1, binaural.id), volumeLane(2, bad.id), volumeLane(3, real.id), { ...volumeLane(4, bad.id), clipBand: false }] })
  const viewStatus = await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })
  check("раскладка и окно записаны в проект песочницы", lanesStatus === 200 && viewStatus === 200, `${lanesStatus}/${viewStatus}`)

  const page = await openForest(browser, sandbox, fixture)
  await laneCanvas(page, 2).waitFor({ timeout: 60_000 })
  const measureHatch = async (aPage: Page, aLaneId = 2): Promise<{ ratio: number; above: { ink: number; total: number } }> => {
    const px = await readCanvas(laneCanvas(aPage, aLaneId))
    const g = geometryOf(px, WIN)
    const x0 = g.timeToX(70)
    const x1 = g.timeToX(120)
    const vMax = Math.max(meanVol(seg), 0.05)
    return {
      ratio: hatchRatio(px, x0, x1, g.yOf(Math.min(meanVol(seg), 0.2) * 0.55), g.y0 - 2),
      above: inkCount(px, x0, x1, g.yOf(Math.min(1, vMax + 0.25)), g.yOf(vMax + 0.05)),
    }
  }
  const hatched = await waitFor(() => measureHatch(page), (aM) => aM.ratio >= 1.5, 60_000)
  check("[3] 23Nature: под кривой диагональная штриховка (острота профиля (x+y) mod 6 ≥ 1.5)", hatched.ratio >= 1.5, `острота ${hatched.ratio.toFixed(2)}`)
  check("[3] над кривой пусто", hatched.above.ink === 0, `${hatched.above.ink}/${hatched.above.total}`)

  // Контроль меры: дорожка 4 — капсулы явно выключены (clipBand:false) — обычная заливка (профиль плоский); кнопка
  // «Капсулы» её формы — штриховка есть.
  await laneCanvas(page, 4).waitFor({ timeout: 60_000 })
  await laneCanvas(page, 4).scrollIntoViewIfNeeded()
  const plain = await waitFor(() => measureHatch(page, 4), (aM) => aM.ratio > 0 && aM.ratio < 1.15, 10_000)
  check("[контроль] капсулы выключены (дорожка 4, clipBand:false) — штриховки нет, обычная заливка", plain.ratio > 0 && plain.ratio < 1.15, `острота ${plain.ratio.toFixed(2)}`)
  await openLaneFormOf(page, 4)
  await page.locator("[data-lane-panel] .lane-form__clip-view button", { hasText: "Капсулы" }).first().click()
  await closeLaneForm(page)
  await laneCanvas(page, 4).scrollIntoViewIfNeeded()
  const again = await waitFor(() => measureHatch(page, 4), (aM) => aM.ratio >= 1.5, 10_000)
  check("[контроль] «Капсулы» в форме дорожки 4 — штриховка появилась", again.ratio >= 1.5, `острота ${again.ratio.toFixed(2)}`)

  // --- 4. «Проблемы расписания» ---
  const badge = page.locator('[aria-label="Проблемы расписания"]')
  const cell = page.locator('[data-panel-cell="lint-problems"]')
  check("[контроль] до клика панели проблем в доке нет", (await cell.count()) === 0)
  await badge.waitFor({ timeout: 10_000 })
  await badge.click()
  await cell.waitFor({ timeout: 10_000 })
  await page.waitForTimeout(500)
  const rows = cell.locator(".lint-problems__body > .q-list > .q-item")
  const messages = await rows.locator(".lint-problems__msg").allTextContents()
  const unloadable = messages.filter((aM) => aM.includes("движок не загрузит аудиофайл"))
  check("[4] ровно одна строка «движок не загрузит аудиофайл»", unloadable.length === 1, `${unloadable.length} из ${messages.length}`)
  check("[4] строка про 23Nature.wav и со словами движка", unloadable.length === 1 && unloadable[0]!.includes(BAD_CLIP) && unloadable[0]!.includes(reason), (unloadable[0] ?? "").slice(0, 160))
  const icon = await rows.filter({ hasText: "движок не загрузит аудиофайл" }).locator(".q-icon").first().textContent()
  check("[4] строка — ошибка (иконка error)", (icon ?? "").trim() === "error", String(icon))
  check("[4] про 26Nature и обрезки строк нет", !messages.some((aM) => aM.includes(REAL_CLIP)), `строк ${messages.length}`)
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-clip-unloadable", "незагружаемый клип — штриховка и одна ошибка в «Проблемах», обрезки в панель не идут")
