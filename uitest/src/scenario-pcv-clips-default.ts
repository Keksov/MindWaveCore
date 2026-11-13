// pcm-viz PCV2.4 — ЗАМОК T-170 (QA-I94): капсулы клипов PCM-голоса на дорожке «Громкость».
//
// Владелец (план pcm-viz, п. 7): «Дорожка с PCM-голосом показывает клипы сразу, если вы явно не выключили;
// сохранённые раскладки не переписываются — отсутствие флага значит «включено для PCM».» П. 5: обрезка — «рваный
// край капсулы на дорожке». Предложение п. 1–2: капсула от точки на длину клипа, после конца клипа — пусто.
//
//   1. раскладка песочницы: бинауральная + 21Nature («Громкость») + 26Nature («Громкость»), обе PCM-дорожки
//      БЕЗ поля clipBand; окно 60…130 с;
//   2. 21Nature: окно звучания клипа (запуск по дампу движка, длина — по сводке) закрашено, тишина после — пусто;
//   3. 26Nature: в точках обрыва (отрезок короче клипа) правый край капсулы рваный, тело левее — ровное;
//   4. форма: у PCM-дорожки 21Nature кнопки вида клипов, горит «Капсулы»; у бинауральной кнопок и «Капсул» нет;
//   5. дорожка 4 — тот же 21Nature в «Громкости» с явно выключенными капсулами (clipBand:false, как в старой
//      раскладке): тишина закрашена обычной заливкой, в форме не горит ни одна кнопка (lane-panel LNP-D24: «Громкость
//      без капсул» — не один из трёх видов); кнопка «Капсулы» — тишина пустая, на диске у дорожки 4 clipBand:true, у
//      нетронутых дорожек 21Nature и 26Nature поля нет;
//   6. перезапуск сервера, новая страница: дорожка 4 — капсулы (выбор пережил перезапуск), в форме горит «Капсулы»;
//      26Nature — капсулы (по умолчанию).
// С lane-panel LNP5.3 (LNP-D24, п. 15) у аудиополосы нет переключателя «Капсулы на громкости»: жест выключения капсул
// (прежние шаги 4–6) заменён восстановлением явного false и кнопкой «Капсулы».
//
// КОНТРОЛИ (замок не проходит сам): «пусто после клипа» ложно при обычной заливке — шаг 5 показывает, что та
// же область закрашивается без капсул; рваный край сверяется с ровным телом той же капсулы; после перезапуска
// капсулы дорожки 4 отличимы от её прежнего «выкл», которое шаг 5 видел заливкой.
//
// Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui. Звук не запускается.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-clips-default.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  baseLane, binauralVoice, clipSummary, edgeProfile, firstOpen, forestSandbox, geometryOf, inkCount,
  laneCanvas, meanVol, openForest, pcmVoice, putSection, readCanvas, readSection, restartForest, scheduleVoices, volumeLane, waitFor,
  type ScheduleVoice,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { closeLaneForm, openLaneFormOf } from "./lane-form-kit.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3428)
const WIN = { startSec: 60, endSec: 130 }

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-clips-default-${Date.now()}-${process.pid}`)
let { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const short = pcmVoice(voices, "21Nature.wav")
  const long = pcmVoice(voices, "26Nature.wav")
  const shortClip = (await clipSummary(sandbox, short.audioFilePath)).durationSec ?? 0
  const longClip = (await clipSummary(sandbox, long.audioFilePath)).durationSec ?? 0
  check("сводки клипов есть", shortClip > 4 && longClip > 100, `21Nature ${shortClip.toFixed(3)} с, 26Nature ${longClip.toFixed(3)} с`)

  // Запуск 21Nature в окне, после которого тишина длиннее 10 с; обрывы 26Nature в окне.
  const launch = short.entries.find((aE) => aE.startSec > WIN.startSec + 2 && aE.startSec + shortClip + 10 < Math.min(WIN.endSec, aE.startSec + aE.durationSec))
  if (launch === undefined) throw new Error("у 21Nature нет запуска с тишиной после в окне")
  const tears = long.entries
    .map((aE, aI) => ({ aE, aI, endSec: aE.startSec + aE.durationSec }))
    .filter((aT) => aT.aE.durationSec > 0 && aT.aE.durationSec < longClip - 0.05 && aT.endSec > WIN.startSec + 2 && aT.endSec < WIN.endSec - 2)
  info(`21Nature: запуск ${launch.startSec.toFixed(3)} с, клип ${shortClip.toFixed(3)} с; обрывы 26Nature: ${tears.map((aT) => aT.endSec.toFixed(3)).join(", ")}`)
  check("в окне есть обрывы 26Nature по дампу движка", tears.length >= 1, String(tears.length))
  const soundEnd = launch.startSec + shortClip
  const silenceEnd = Math.min(WIN.endSec, launch.startSec + launch.durationSec)
  const nextOfLaunch = short.entries[short.entries.indexOf(launch) + 1]!
  /** Средняя громкость отрезка запуска в момент t — линейно к следующей точке (правило движка). */
  const volAt = (aSec: number): number =>
    meanVol(launch) + (meanVol(nextOfLaunch) - meanVol(launch)) * ((aSec - launch.startSec) / launch.durationSec)

  const lanesStatus = await putSection(sandbox, projectId, "gtrackLanes", { lanes: [baseLane(1, binaural.id), volumeLane(2, short.id), volumeLane(3, long.id), { ...volumeLane(4, short.id), clipBand: false }] })
  const viewStatus = await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })
  check("раскладка без clipBand и окно записаны в проект песочницы", lanesStatus === 200 && viewStatus === 200, `${lanesStatus}/${viewStatus}`)

  /** 21Nature: окно звучания и тишина после — под кривой с запасом (ни линия, ни её пунктир сюда не попадают). */
  const measureShort = async (aPage: Page, aLaneId = 2): Promise<{ sounding: { ink: number; total: number }; silent: { ink: number; total: number } }> => {
    const px = await readCanvas(laneCanvas(aPage, aLaneId))
    const g = geometryOf(px, WIN)
    // Под НИЖНЕЙ точкой кривой на замеряемом участке (громкость идёт линейно к следующей точке) — иначе пунктир
    // кривой опускается в полосу замера.
    const yTop = g.yOf(Math.min(meanVol(launch), volAt(silenceEnd)) * 0.6)
    const yBot = g.y0 - 2
    return {
      sounding: inkCount(px, g.timeToX(launch.startSec + 0.3), g.timeToX(soundEnd - 0.3), yTop, yBot),
      silent: inkCount(px, g.timeToX(soundEnd + 0.4), g.timeToX(silenceEnd - 0.4), yTop, yBot),
    }
  }
  /** 26Nature: размах правого края у каждого обрыва и ровность тела 41…50 px левее. */
  const measureTears = async (aPage: Page, aVoice: ScheduleVoice): Promise<Array<{ at: number; edge: number; body: number; rows: number; max: number; xEnd: number }>> => {
    const px = await readCanvas(laneCanvas(aPage, 3))
    const g = geometryOf(px, WIN)
    return tears.map((aT) => {
      const next = aVoice.entries[aT.aI + 1]!
      const xEnd = Math.floor(g.timeToX(aT.endSec))
      const yTop = g.yOf(meanVol(next) * 0.55)
      const edge = edgeProfile(px, xEnd - 10, xEnd - 1, yTop, g.y0 - 2)
      const body = edgeProfile(px, xEnd - 50, xEnd - 41, yTop, g.y0 - 2)
      return { at: aT.endSec, edge: edge.range, body: body.range, rows: Math.min(edge.rows, body.rows), max: edge.max, xEnd }
    })
  }
  const tornOk = (aT: { edge: number; body: number; rows: number; max: number; xEnd: number }): boolean =>
    aT.rows >= 12 && aT.edge >= 2 && aT.body <= 1 && aT.max >= aT.xEnd - 3 && aT.max <= aT.xEnd - 1

  // --- 2–4. Первое открытие с раскладкой ---
  const page = await openForest(browser, sandbox, fixture)
  await laneCanvas(page, 2).waitFor({ timeout: 60_000 })
  await laneCanvas(page, 3).waitFor({ timeout: 60_000 })
  // Ждём ПРИХОДА капсул (тишина опустела), а не закрашенного звучания: до прихода сводки звучание закрашено
  // и обычной заливкой — такое ожидание сняло бы замер раньше капсул.
  const first = await waitFor(() => measureShort(page), (aM) => aM.silent.ink === 0 && aM.sounding.ink > aM.sounding.total * 0.5, 60_000)
  check("[2] капсула по умолчанию: окно звучания 21Nature закрашено", first.sounding.ink > first.sounding.total * 0.5, `${first.sounding.ink}/${first.sounding.total}`)
  check("[2] после конца клипа под кривой — пусто", first.silent.total > 500 && first.silent.ink === 0, `${first.silent.ink}/${first.silent.total}`)
  const torn = await waitFor(() => measureTears(page, long), (aM) => aM.every(tornOk), 30_000)
  for (const t of torn) {
    check(`[3] обрыв 26Nature ${t.at.toFixed(3)} с: правый край рваный у x обрыва, тело ровное`, tornOk(t), `размах края ${t.edge}, тела ${t.body}, строк ${t.rows}, край ${t.max} при x ${t.xEnd}`)
  }

  // --- 4. Форма: у аудиополосы кнопки вида клипов (LNP-D24), у бинауральной — нет ---
  const CLIP_VIEW = "[data-lane-panel] .lane-form__clip-view button"
  const pressedOf = async (aPage: Page): Promise<string> =>
    (await aPage.locator(`${CLIP_VIEW}[aria-pressed="true"]`).allTextContents()).map((aT) => aT.trim()).join("|")
  await page.mouse.move(2, 2)
  await openLaneFormOf(page, 2)
  await page.locator(CLIP_VIEW).first().waitFor({ timeout: 10_000 })
  const views = (await page.locator(CLIP_VIEW).allTextContents()).map((aT) => aT.trim())
  const pressed2 = await pressedOf(page)
  check("[4] у PCM-дорожки 21Nature кнопки «Блоки | Капсулы | Скрыть», горит «Капсулы»", views.join("|") === "Блоки|Капсулы|Скрыть" && pressed2 === "Капсулы", `${views.join("|")}; горит «${pressed2}»`)
  await closeLaneForm(page)
  await openLaneFormOf(page, 1)
  await page.waitForTimeout(400)
  const binauralViews = await page.locator(CLIP_VIEW).count()
  const binauralClips = await page.locator("[data-lane-panel] .lane-view__band--clips").count()
  check("[4] у бинауральной дорожки ни кнопок вида клипов, ни «Капсул»", binauralViews === 0 && binauralClips === 0, `кнопок ${binauralViews}, капсул ${binauralClips}`)
  await closeLaneForm(page)

  // --- 5. Дорожка 4: явно выключенные капсулы восстановлены; кнопка «Капсулы» их включает ---
  await laneCanvas(page, 4).waitFor({ timeout: 60_000 })
  await laneCanvas(page, 4).scrollIntoViewIfNeeded()
  const off = await waitFor(() => measureShort(page, 4), (aM) => aM.silent.ink > aM.silent.total * 0.9, 30_000)
  check("[5] капсулы дорожки 4 выключены (clipBand:false) — тишина закрашена обычной заливкой (контроль «пусто после клипа»)", off.silent.ink > off.silent.total * 0.9, `${off.silent.ink}/${off.silent.total}`)
  await openLaneFormOf(page, 4)
  await page.locator(CLIP_VIEW).first().waitFor({ timeout: 10_000 })
  const pressed4 = await pressedOf(page)
  check("[5] в форме дорожки 4 не горит ни одна кнопка («Громкость» без капсул — не один из трёх видов)", pressed4 === "", `горит «${pressed4}»`)
  await page.locator(CLIP_VIEW, { hasText: "Капсулы" }).first().click()
  await closeLaneForm(page)
  await laneCanvas(page, 4).scrollIntoViewIfNeeded()
  const on4 = await waitFor(() => measureShort(page, 4), (aM) => aM.silent.ink === 0 && aM.sounding.ink > aM.sounding.total * 0.5, 30_000)
  check("[5] «Капсулы» — после конца клипа на дорожке 4 пусто, звучание закрашено", on4.silent.ink === 0 && on4.sounding.ink > on4.sounding.total * 0.5, `тишина ${on4.silent.ink}/${on4.silent.total}, звучание ${on4.sounding.ink}/${on4.sounding.total}`)
  type StoredLane = { id: number; clipBand?: boolean }
  const stored = await waitFor(
    async () => (await readSection(sandbox, projectId, "gtrackLanes")) as { lanes?: StoredLane[] } | null,
    (aS) => aS?.lanes?.find((aL) => aL.id === 4)?.clipBand === true,
    15_000,
  )
  const lane2 = stored?.lanes?.find((aL) => aL.id === 2)
  const lane3 = stored?.lanes?.find((aL) => aL.id === 3)
  const lane4 = stored?.lanes?.find((aL) => aL.id === 4)
  check("[5] на диске у дорожки 4 clipBand:true", lane4?.clipBand === true, JSON.stringify(lane4))
  check("[5] у нетронутых дорожек 21Nature и 26Nature поля clipBand нет",
    lane2 !== undefined && !("clipBand" in lane2) && lane3 !== undefined && !("clipBand" in lane3), `${JSON.stringify(lane2)} ${JSON.stringify(lane3)}`)
  await page.close()

  // --- 6. Перезапуск ---
  await sandbox.stop()
  ;({ sandbox, fixture } = await restartForest(PORT, sandboxDir))
  const again = await openForest(browser, sandbox, fixture)
  await laneCanvas(again, 2).waitFor({ timeout: 60_000 })
  await laneCanvas(again, 3).waitFor({ timeout: 60_000 })
  const voicesAfter = await waitFor(() => scheduleVoices(again), (aV) => aV.length > 0, 60_000)
  const longAfter = pcmVoice(voicesAfter, "26Nature.wav")
  const tornAfter = await waitFor(() => measureTears(again, longAfter), (aM) => aM.every(tornOk), 60_000)
  check("[6] после перезапуска 26Nature — капсулы по умолчанию (рваные края на месте)", tornAfter.every(tornOk), tornAfter.map((aT) => `${aT.edge}/${aT.body}`).join(", "))
  await laneCanvas(again, 4).waitFor({ timeout: 60_000 })
  await laneCanvas(again, 4).scrollIntoViewIfNeeded()
  const afterShort = await waitFor(() => measureShort(again, 4), (aM) => aM.silent.ink === 0 && aM.sounding.ink > aM.sounding.total * 0.5, 60_000)
  check("[6] после перезапуска дорожка 4 — с капсулами: после конца клипа пусто", afterShort.silent.ink === 0 && afterShort.sounding.ink > afterShort.sounding.total * 0.5, `тишина ${afterShort.silent.ink}/${afterShort.silent.total}`)
  await again.mouse.move(2, 2)
  await openLaneFormOf(again, 4)
  await again.locator(CLIP_VIEW).first().waitFor({ timeout: 10_000 })
  const pressedAfter = await pressedOf(again)
  check("[6] в форме дорожки 4 горит «Капсулы»", pressedAfter === "Капсулы", `горит «${pressedAfter}»`)
  await closeLaneForm(again)
  await again.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-clips-default", "капсулы клипов по умолчанию, рваный край обрезки, выбор «Капсулы» переживает перезапуск")
