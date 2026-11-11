// pcm-viz PCV2.9 (PCV-D15, «Полоса клипов») — проба полосы клипов над графиками дорожки, на байтовой копии Forest.
//
// Раскладка: дорожка 1 — «Громкость» бинаурального голоса (первая в стопке: у остальных нет оси времени сверху);
// дорожка 2 — бинауральный + 26Nature в «Базе» БЕЗ поля clipStrip (умолчание «смешанная дорожка с PCM» = полоса
// есть); дорожка 3 — один 26Nature в «Клипах» (умолчание: полосы нет — её клипы и так режим). Окно — 60..130 с.
//
//   [1] полоса есть ровно у дорожки 2 (одна строка — один PCM-голос); у дорожек 1 и 3 её нет (контроль);
//   [2] высота строки — высота строки текста подписи 10px sans-serif + отступ 4px сверху и снизу (мерит браузер);
//   [3] выравнивание: холст полосы той же ширины и на том же x, что холст графика дорожки; левее области построения
//       (поля осей) и правее неё пусто;
//   [4] в окне звучания запуска 26Nature полоса закрашена (блок во всю строку); на дорожке 3 (без полосы) такого
//       холста нет, а на самой дорожке 2 «База» графика PCM-линии не несёт (контроль: ничего лишнего в графике);
//   [5] подсказка над блоком — та же, что у капсулы: файл 26Nature.wav и «N/всего» точки запуска;
//   [6] клик по полю осей ничего не выделяет (контроль), клик по блоку выделяет точку запуска: голос 26Nature и
//       индекс точки по дампу движка (читается с data-selected-* полосы — это пропс, пришедший из хранилища);
//   [7] меню: у бинауральной дорожки строки «Полоса клипов» нет; у дорожки 2 она есть и включена, у дорожки 3 есть и
//       выключена; выключение у дорожки 2 убирает полосу и пишет clipStrip:false в секцию проекта (у остальных
//       дорожек поля нет); включение возвращает полосу и пишет clipStrip:true.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/probe-pcv29-clip-strip.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  binauralVoice, clipSummary, closeMenu, firstOpen, forestSandbox, inkCount, laneCanvas, openForest, pcmVoice, putSection, readCanvas,
  readSection, volumeLane, waitFor, type CanvasPixels,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { openLaneFormAt } from "./lane-form-kit.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3434)
const WIN = { startSec: 60, endSec: 130 }
// Поля области построения графика дорожки (GTRACK_AXIS_MARGIN: left 46, right 8) — геометрия, а не подбор.
const MARGIN = { left: 46, right: 8 }
// Подпись блока: шрифт и отступ из pcm-clip-draw.ts (CLIP_LABEL_FONT, CLIP_LABEL_PAD_PX).
const LABEL_FONT = "10px sans-serif"
const LABEL_PAD = 4

const lane = (aId: number, aVoiceIds: number[], aMode: string): Record<string, unknown> =>
  ({ id: aId, voiceIds: aVoiceIds, mode: aMode, modes: [aMode], modeHeights: { [aMode]: 160 }, hidden: false })

const stripOf = (aPage: Page, aLaneId: number) => aPage.locator(`[data-clip-strip-lane="${aLaneId}"]`)
const stripCanvas = (aPage: Page, aLaneId: number) => stripOf(aPage, aLaneId).locator("canvas")

if (withdrawSandboxDirEnv()) say("[проба] снимаю HK_SANDBOX_DIR: проба пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv29-clip-strip-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const long = pcmVoice(voices, "26Nature.wav")
  const clipSec = (await clipSummary(sandbox, long.audioFilePath)).durationSec ?? 0
  check("сводка клипа 26Nature есть", clipSec > 100, `${clipSec.toFixed(3)} с`)

  // Запуск 26Nature целиком в окне, звучащий ≥ 6 с: по его середине кликаем; его индекс — ответ, который читаем назад.
  const sounding = (aE: { startSec: number; durationSec: number }): number => Math.min(clipSec, aE.durationSec)
  const index = long.entries.findIndex((aE) => aE.startSec > WIN.startSec + 3 && aE.startSec + sounding(aE) < WIN.endSec - 3 && sounding(aE) >= 6)
  if (index < 0) throw new Error("у 26Nature нет запуска ≥ 6 с целиком в окне")
  const launch = long.entries[index]!
  const mid = launch.startSec + sounding(launch) / 2
  info(`26Nature: запуск №${index + 1} с ${launch.startSec.toFixed(3)} с, звучит ${sounding(launch).toFixed(3)} с; клик на ${mid.toFixed(3)} с`)

  const lanes = [volumeLane(1, binaural.id), lane(2, [binaural.id, long.id], "base"), lane(3, [long.id], "clips")]
  const status = [await putSection(sandbox, projectId, "gtrackLanes", { lanes }), await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })]
  check("раскладка и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  const page: Page = await openForest(browser, sandbox, fixture)
  for (const id of [1, 2, 3]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await stripCanvas(page, 2).waitFor({ timeout: 30_000 })
  await page.mouse.move(2, 2)

  // --- [1] полоса есть только у смешанной дорожки ---
  const counts = [await stripOf(page, 1).count(), await stripOf(page, 2).count(), await stripOf(page, 3).count()]
  check("[1] полоса: у дорожки 2 есть (умолчание «смешанная с PCM»), у 1 (бинауральной) и 3 (PCM-только) нет", counts.join("/") === "0/1/0", counts.join("/"))
  check("[1] одна строка — один PCM-голос", (await stripOf(page, 2).getAttribute("data-clip-strip-rows")) === "1")

  // --- [2] высота строки из высоты строки текста подписи ---
  const strip = stripCanvas(page, 2)
  await strip.scrollIntoViewIfNeeded()
  const expectedRowH = await page.evaluate(([aFont, aPad]) => {
    const ctx = document.createElement("canvas").getContext("2d")!
    ctx.font = aFont as string
    const m = ctx.measureText("Mg")
    return Math.ceil(m.fontBoundingBoxAscent + m.fontBoundingBoxDescent + 2 * (aPad as number))
  }, [LABEL_FONT, LABEL_PAD] as const)
  const stripBox = (await strip.boundingBox())!
  check("[2] высота полосы = строка текста подписи + отступы сверху и снизу", Math.round(stripBox.height) === expectedRowH, `${stripBox.height} px, ожидается ${expectedRowH} px`)

  // --- [3] выравнивание с графиком дорожки ---
  const graphBox = (await laneCanvas(page, 2).boundingBox())!
  check("[3] холст полосы той же ширины и на том же x, что холст графика", Math.abs(stripBox.width - graphBox.width) < 0.5 && Math.abs(stripBox.x - graphBox.x) < 0.5, `полоса x ${stripBox.x} w ${stripBox.width}, график x ${graphBox.x} w ${graphBox.width}`)
  check("[3] полоса стоит над графиком своей дорожки", stripBox.y + stripBox.height <= graphBox.y + 0.5, `низ полосы ${stripBox.y + stripBox.height}, верх графика ${graphBox.y}`)

  // --- [4] блок: закрашено в окне звучания запуска ---
  const timeToX = (aPx: CanvasPixels, aSec: number): number => MARGIN.left + ((aSec - WIN.startSec) / (WIN.endSec - WIN.startSec)) * Math.max(1, aPx.cssW - MARGIN.left - MARGIN.right)
  const measure = async () => {
    const px = await readCanvas(strip)
    const x0 = timeToX(px, launch.startSec + 0.5)
    const x1 = timeToX(px, launch.startSec + sounding(launch) - 0.5)
    return {
      px,
      block: inkCount(px, x0, x1, 2, px.cssH - 2),
      // PCV-D23 (PCV3.10): в поле осей теперь имя файла [0, 41); пустым должен быть промежуток до оси [41, 46).
      gutter: inkCount(px, MARGIN.left - 4, MARGIN.left - 1, 0, px.cssH),
      right: inkCount(px, px.cssW - MARGIN.right + 1, px.cssW, 0, px.cssH),
    }
  }
  const m = await waitFor(measure, (aM) => aM.block.ink > aM.block.total * 0.5, 60_000)
  check("[4] блок запуска 26Nature закрашен в строке полосы", m.block.total > 100 && m.block.ink > m.block.total * 0.5, `${m.block.ink}/${m.block.total}`)
  check("[3] левее области построения (поле осей) и правее неё полоса пуста — блоки не вылезают из оси времени", m.gutter.ink === 0 && m.right.ink === 0 && m.gutter.total > 10, `слева ${m.gutter.ink}/${m.gutter.total}, справа ${m.right.ink}/${m.right.total}`)
  // Контроль: тишина вне звучания (если в окне есть стык без звука) — полоса там пуста; клип 26Nature длинный, чаще всего звук сплошной.
  const sounds = long.entries.map((aE) => [aE.startSec, aE.startSec + sounding(aE)] as const).filter(([aS, aT]) => aT > WIN.startSec && aS < WIN.endSec).sort((aA, aB) => aA[0] - aB[0])
  let gap: readonly [number, number] | null = null
  for (let i = 0; i + 1 < sounds.length; i += 1) if (sounds[i + 1]![0] - sounds[i]![1] >= 3) gap = [sounds[i]![1] + 0.5, sounds[i + 1]![0] - 0.5]
  if (gap !== null) {
    const silent = inkCount(m.px, timeToX(m.px, gap[0]), timeToX(m.px, gap[1]), 0, m.px.cssH)
    check("[4] контроль: в тишине между запусками полоса пуста", silent.total > 20 && silent.ink === 0, `${silent.ink}/${silent.total}`)
  } else info("в окне нет тишины между запусками 26Nature (звук сплошной) — контроль тишиной пропущен, остаются поля осей и дорожка 3")
  const laneThreeStrips = await page.locator('[data-clip-strip-lane="3"] canvas').count()
  check("[4] контроль: у дорожки 3 («Клипы» без полосы) полосы-холста нет, хотя блоки в её графике есть", laneThreeStrips === 0 && inkCount(await readCanvas(laneCanvas(page, 3)), 48, 200, 12, 100).ink > 0)

  // --- [5] подсказка над блоком ---
  const tip = async (): Promise<string> => await page.evaluate(() => [...document.querySelectorAll(".clip-strip__tooltip-grid")].map((aG) => aG.textContent ?? "").join(" | "))
  const box = async () => (await strip.boundingBox())!
  const clickX = (await box()).x + timeToX(m.px, mid)
  const clickY = (await box()).y + stripBox.height / 2
  await page.mouse.move(clickX - 5, clickY)
  await page.mouse.move(clickX, clickY)
  const tipText = await waitFor(tip, (aT) => aT.includes("26Nature.wav"), 5000)
  check("[5] подсказка над блоком: файл 26Nature.wav и номер точки запуска", tipText.includes("26Nature.wav") && tipText.includes(`${index + 1}/`), tipText.slice(0, 160))
  await page.mouse.move(2, 2)
  const tipGone = await waitFor(tip, (aT) => aT === "", 3000)
  check("[5] контроль: курсор ушёл — подсказки нет", tipGone === "", tipGone.slice(0, 80))

  // --- [6] клик по блоку выделяет точку запуска ---
  const selected = async (): Promise<{ voice: string | null; point: string | null }> => ({
    voice: await stripOf(page, 2).getAttribute("data-selected-voice"),
    point: await stripOf(page, 2).getAttribute("data-selected-point"),
  })
  const before = await selected()
  check("[6] до клика в дорожке 2 ничего не выделено", before.voice === null && before.point === null, JSON.stringify(before))
  await page.mouse.click((await box()).x + MARGIN.left / 2, clickY) // поле осей — не блок
  await page.waitForTimeout(400)
  const afterGutter = await selected()
  check("[6] контроль: клик по полю осей полосы ничего не выделяет", afterGutter.voice === null && afterGutter.point === null, JSON.stringify(afterGutter))
  await page.mouse.click(clickX, clickY)
  const after = await waitFor(selected, (aS) => aS.voice !== null, 5000)
  check("[6] клик по блоку выделил точку запуска: голос 26Nature и индекс точки по дампу движка", after.voice === String(long.id) && after.point === String(index), `${JSON.stringify(after)}; ожидается голос ${long.id}, точка ${index}`)
  // Выделенный запуск обведён: верхняя строка пикселей блока (там рамка) изменилась против кадра ДО клика — само по себе
  // закрашенное место (контур блока) этого бы не показало.
  await page.waitForTimeout(500)
  const px1 = await readCanvas(strip)
  let changed = 0
  for (let x = Math.round(timeToX(m.px, launch.startSec)) + 3; x < Math.round(timeToX(m.px, launch.startSec + sounding(launch))) - 3; x += 1) {
    const o = (Math.floor(0.5 * px1.dpr) * px1.w + Math.round(x * px1.dpr)) * 4
    if (Math.max(Math.abs(px1.data[o]! - m.px.data[o]!), Math.abs(px1.data[o + 1]! - m.px.data[o + 1]!), Math.abs(px1.data[o + 2]! - m.px.data[o + 2]!)) > 8) changed += 1
  }
  check("[6] выделенный запуск обведён в полосе: верхний край блока изменился против кадра до клика", changed > 20, `изменилось пикселей ${changed}`)

  // --- [7] меню ---
  const menuOf = async (aLaneIndex: number): Promise<{ present: number; checked: string | null; label: string }> => {
    await page.mouse.move(2, 2)
    await openLaneFormAt(page, aLaneIndex)
    await page.locator("[data-lane-panel] .lane-view__mode-box").first().waitFor({ timeout: 5000 })
    const toggle = page.locator("[data-lane-panel] .lane-view__clip-strip")
    const present = await toggle.count()
    return { present, checked: present > 0 ? await toggle.first().getAttribute("aria-checked") : null, label: present > 0 ? ((await toggle.first().textContent()) ?? "").trim() : "" }
  }
  const menu1 = await menuOf(0)
  await closeMenu(page)
  check("[7] у бинауральной дорожки строки «Полоса клипов» нет", menu1.present === 0, String(menu1.present))
  const menu3 = await menuOf(2)
  await closeMenu(page)
  check("[7] у PCM-дорожки 3 строка есть и выключена (умолчание)", menu3.present === 1 && menu3.checked === "false", JSON.stringify(menu3))
  const menu2 = await menuOf(1)
  check("[7] у смешанной дорожки 2 строка есть, подписана «Полоса клипов» и включена", menu2.present === 1 && menu2.checked === "true" && menu2.label === "Полоса клипов", JSON.stringify(menu2))

  const stripFlag = async (aLaneId: number): Promise<unknown> => {
    const section = (await readSection(sandbox, projectId, "gtrackLanes")) as { lanes?: Array<Record<string, unknown>> } | null
    const l = section?.lanes?.find((aL) => aL.id === aLaneId)
    return l === undefined ? "нет дорожки" : l.clipStrip
  }
  await page.locator("[data-lane-panel] .lane-view__clip-strip").first().click()
  await closeMenu(page)
  await stripOf(page, 2).waitFor({ state: "detached", timeout: 5000 })
  check("[7] выключение у дорожки 2 убрало полосу", (await stripOf(page, 2).count()) === 0)
  check("[7] график дорожки 2 на месте после выключения", (await laneCanvas(page, 2).count()) === 1)
  const off = await waitFor(() => stripFlag(2), (aV) => aV === false, 10_000)
  check("[7] в секцию проекта записано clipStrip:false у дорожки 2", off === false, String(off))
  const others = [await stripFlag(1), await stripFlag(3)]
  check("[7] у остальных дорожек поля clipStrip нет (пишется только явный выбор)", others.every((aV) => aV === undefined), others.map(String).join("/"))
  await menuOf(1)
  await page.locator("[data-lane-panel] .lane-view__clip-strip").first().click()
  await closeMenu(page)
  await stripOf(page, 2).waitFor({ timeout: 5000 })
  const on = await waitFor(() => stripFlag(2), (aV) => aV === true, 10_000)
  check("[7] включение вернуло полосу и записало clipStrip:true", (await stripOf(page, 2).count()) === 1 && on === true, String(on))
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("probe-pcv29-clip-strip", "полоса клипов: умолчание для смешанной дорожки, высота строки, выравнивание, блоки, подсказка, клик → точка, меню и запись")
