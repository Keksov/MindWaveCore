// ЗАМОК T-179 (QA-I99) — pcm-viz PCV3.6: партитура (PCV-D10, PCV-D9): нет без PCM, скрыта по умолчанию, включение и перезапуск, клик → точка, тяга блока по времени и её отмена, тишина перематывает. Заведён из пробы PCV3.2 (probe-pcv32-score.ts) без
// изменения мер; красный на коде до PCV3.1. Ниже — шапка пробы.
//
// pcm-viz PCV3.2 (PCV-D9, PCV-D10, PCV-D19, владелец п. 8, 13, 14) — проба общего графика «Партитура», на байтовой копии Forest.
//
// «Новые графики существуют, только если в расписании есть PCM-голос; по умолчанию скрыты, включаются из списка
// скрытых, включённость запоминается как у волны и спектра.» «Тащить точку запуска по времени прямо в строке.»
// «Клик по блоку открывает «Свойства точки» на его точке запуска; клик по тишине перематывает.»
//
// Песочница — копия Forest плюс тональный points.gnaural (фикстура харнесса `uitest/fixtures/points.gnaural`: два
// бинауральных голоса, PCM-голосов нет) в той же папке: без PCM-голоса партитуры в проекте быть не должно.
//
//   [0] проект без PCM-голосов (points.gnaural): `[data-overall-score]` нет, в списке «Скрытые дорожки» «Партитуры»
//       нет (по умолчанию она скрыта, значит, при сломанной «доступности» она бы там была — проверка различает);
//       контроль: проект загрузился (два тональных голоса в расписании, дорожки на экране);
//   [1] Forest: партитуры по умолчанию нет на экране, а в списке «Скрытые дорожки» она есть;
//   [2] возврат из списка показывает партитуру со строкой на каждый PCM-голос расписания (их 30 у Forest);
//   [3] включённость пережила перезапуск сервера (секция проекта `overallGraphs`, карта `graphs`);
//   [4] клик по блоку 26Nature открывает «Свойства точки» на точке запуска; зеркало выбора на корне партитуры;
//   [5] перетаскивание блока вправо двигает время ЭТОЙ точки в расписании (перечитанном с сервера) на ожидаемое
//       число секунд, соседи не тронуты; ОДИН клик «Отменить» в инспекторе возвращает исходное время;
//   [6] клик по тишине в строке перематывает (поле «Позиция» изменилось) и «Свойства точки» не открывает.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-score.ts [--headed]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  PCM_TYPE_INDEX, binauralVoice, clipSummary, firstOpen, forestSandbox, inkCount, laneCanvas, openForest, pcmVoice, putSection, readCanvas,
  readSection, restartForest, scheduleVoices, volumeLane, waitFor,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3448)
const WIN = { startSec: 40, endSec: 220 }
const PLOT_LEFT = 46 // GTRACK_AXIS_MARGIN.left
const PLOT_RIGHT = 8 // GTRACK_AXIS_MARGIN.right
const SCORE = "[data-overall-score]"
const HIDDEN_BUTTON = 'button[aria-label="Скрытые полосы"]'

const lane = (aId: number, aVoiceIds: number[], aMode: string): Record<string, unknown> =>
  ({ id: aId, voiceIds: aVoiceIds, mode: aMode, modes: [aMode], modeHeights: { [aMode]: 160 }, hidden: false })

/** Сырые точки голоса из расписания стора (дамп движка): время начала каждой. */
const rawStarts = async (aPage: Page, aVoiceId: number): Promise<number[]> =>
  await aPage.evaluate((aId) => {
    type Store = { gnauralSchedule: { voices: { id: number; entries: { startSec: number }[] }[] } | null }
    const root = document.querySelector("#q-app") as { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } } | null
    const v = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.gnauralSchedule?.voices.find((x) => x.id === aId)
    return (v?.entries ?? []).map((e) => e.startSec)
  }, aVoiceId)

/** Строки списка «Скрытые дорожки» (кнопки нет — список пуст). */
const hiddenItems = async (aPage: Page): Promise<string[]> => {
  const button = aPage.locator(HIDDEN_BUTTON).first()
  if ((await button.count()) === 0) return []
  await button.click()
  await aPage.locator(".q-menu .q-item").first().waitFor({ timeout: 10_000 })
  const items = await aPage.evaluate(() => [...document.querySelectorAll(".q-menu .q-item")].map((aEl) => (aEl.textContent ?? "").trim()))
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(300)
  return items
}

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-score-${Date.now()}-${process.pid}`)
const pointsFixture = join(import.meta.dirname, "..", "fixtures", "points.gnaural")
let { sandbox, fixture } = await forestSandbox(PORT, sandboxDir, { [basename(pointsFixture)]: await readFile(pointsFixture) })
const pointsPath = join(sandboxDir, "files", "ForestMeditation", basename(pointsFixture))
const browser = await chromium.launch({ headless: !headed })
const noFollow = async (aPage: Page): Promise<void> => {
  // «Показывать выбранную точку» выключена: иначе выбор точки сдвигает окно графиков.
  await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
  // LNP-D6 (lane-panel LNP1.1): выпадашка «Скрытые» в тулбаре — по настройке, умолчание выкл; сценарий читает её список.
  await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-lane-hidden-toolbar-dropdown", "true") })
}

try {
  // --- [0] проект без PCM-голосов ---
  {
    const page = await openForest(browser, sandbox, pointsPath, noFollow)
    const voices = await waitFor(() => scheduleVoices(page), (aV) => aV.length > 0, 60_000)
    const lanes = await waitFor(async () => await page.locator(".gtrack-view[data-gtrack-lane]").count(), (aN) => aN > 0, 60_000)
    check("[0] контроль: points.gnaural загружен — два тональных голоса, дорожки на экране",
      voices.length === 2 && voices.every((aV) => aV.typeIndex !== PCM_TYPE_INDEX) && lanes > 0, `голосов ${voices.length}, PCM ${voices.filter((aV) => aV.typeIndex === PCM_TYPE_INDEX).length}, дорожек ${lanes}`)
    await page.waitForTimeout(1500)
    const items = await hiddenItems(page)
    check("[0] проект без PCM-голосов: партитуры на экране нет", (await page.locator(SCORE).count()) === 0)
    check("[0] проект без PCM-голосов: в «Скрытых дорожках» нет «Партитуры»", !items.some((aT) => aT.includes("Партитура")), `список: ${items.join(" | ") || "(пуст)"}`)
    await page.close()
  }

  // --- Forest: раскладка и окно ---
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const long = pcmVoice(voices, "26Nature.wav")
  const pcmVoices = voices.filter((aV) => aV.typeIndex === PCM_TYPE_INDEX)
  const rowIndex = pcmVoices.findIndex((aV) => aV.id === long.id)
  const clipSec = (await clipSummary(sandbox, long.audioFilePath)).durationSec ?? 0
  const li = long.entries.findIndex((aE) => Math.abs(aE.startSec - 123.968) < 0.01)
  if (li < 0 || li + 1 >= long.entries.length) throw new Error("нет запуска 26Nature на 123,968 с")
  const launch = long.entries[li]!
  const playSec = Math.min(clipSec, launch.durationSec)
  const gapToNext = long.entries[li + 1]!.startSec - launch.startSec
  info(`PCM-голосов ${pcmVoices.length}; 26Nature — строка ${rowIndex + 1}, запуск ${li + 1} на ${launch.startSec.toFixed(3)} с, звучит ${playSec.toFixed(3)} с, до следующей точки ${gapToNext.toFixed(3)} с`)

  const status = [
    await putSection(sandbox, projectId, "gtrackLanes", { lanes: [volumeLane(1, binaural.id), lane(2, [long.id], "clips")] }),
    await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null }),
  ]
  check("раскладка и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  // --- [1] по умолчанию партитуры нет, в списке скрытых она есть ---
  let page = await openForest(browser, sandbox, fixture, noFollow)
  for (const id of [1, 2]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await page.mouse.move(2, 2)
  await page.waitForTimeout(3000)
  check("[1] по умолчанию партитуры на экране нет", (await page.locator(SCORE).count()) === 0)
  const listed = await hiddenItems(page)
  check("[1] в «Скрытых дорожках» партитура есть", listed.some((aT) => aT.includes("Партитура")), `список: ${listed.join(" | ")}`)

  // --- [2] возврат из списка ---
  await page.locator(HIDDEN_BUTTON).first().click()
  await page.locator(".q-menu .q-item", { hasText: "Партитура" }).first().click()
  await page.locator(SCORE).first().waitFor({ timeout: 30_000 })
  const rowsAttr = await page.locator(SCORE).first().getAttribute("data-score-rows")
  check(`[2] партитура показана: строка на каждый PCM-голос расписания (${pcmVoices.length})`, rowsAttr === String(pcmVoices.length) && pcmVoices.length === 30, `data-score-rows=${rowsAttr}`)
  const scoreMax = async (aP: Page): Promise<number> => Number(await aP.locator(SCORE).first().getAttribute("data-score-max-count").catch(() => "0"))
  const maxCount = await waitFor(() => scoreMax(page), (aN) => aN > 0, 120_000)
  check("[2] кривая «сколько клипов звучит» появилась (сводки пришли)", maxCount > 0, `наибольшее число клипов ${maxCount}`)
  const stored = await waitFor(
    async () => (await readSection(sandbox, projectId, "overallGraphs")) as { graphs?: { score?: { hidden?: boolean } } } | null,
    (aS) => aS?.graphs?.score?.hidden === false,
    15_000,
  )
  check("[2] в секции проекта `overallGraphs` карта `graphs`: партитура не скрыта", stored?.graphs?.score?.hidden === false, JSON.stringify(stored))
  await page.close()

  // --- [3] перезапуск сервера ---
  await sandbox.stop()
  ;({ sandbox, fixture } = await restartForest(PORT, sandboxDir))
  page = await openForest(browser, sandbox, fixture, noFollow)
  for (const id of [1, 2]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await page.locator(SCORE).first().waitFor({ timeout: 60_000 })
  const rowsAfter = await page.locator(SCORE).first().getAttribute("data-score-rows")
  check("[3] после перезапуска сервера партитура всё ещё показана, строк столько же", rowsAfter === String(pcmVoices.length), `data-score-rows=${rowsAfter}`)
  await waitFor(() => scoreMax(page), (aN) => aN > 0, 120_000)

  // --- геометрия партитуры: корень, холст, строки ---
  const canvas: Locator = page.locator(`${SCORE} canvas`).first()
  /** Страничные координаты точки (время, строка); холст прокручивается так, чтобы точка была на экране. */
  const pointAt = async (aSec: number, aRow: number): Promise<{ x: number; y: number }> => {
    await canvas.scrollIntoViewIfNeeded()
    const read = async (): Promise<{ x: number; y: number }> => {
      const box = (await canvas.boundingBox())!
      const rows = Number(await page.locator(SCORE).first().getAttribute("data-score-rows"))
      const max = await scoreMax(page)
      // PCV3.3: под кривой — полоса уровней слоёв, строка на 10 дБ (data-score-levels-floor; нет — полосы нет).
      const floorAttr = await page.locator(SCORE).first().getAttribute("data-score-levels-floor")
      const levelRows = floorAttr === null ? 0 : -Number(floorAttr) / 10
      const rowH = box.height / (rows + max + levelRows)
      const plotW = Math.floor(box.width) - PLOT_LEFT - PLOT_RIGHT
      return { x: box.x + PLOT_LEFT + ((aSec - WIN.startSec) / (WIN.endSec - WIN.startSec)) * plotW, y: box.y + (aRow + 0.5) * rowH }
    }
    let p = await read()
    // Окно свойств пристыковывается к низу (y ≈ 760) — рабочая зона над ним; цель ставим в её верхнюю треть.
    if (p.y < 150 || p.y > 600) {
      await page.evaluate((aDelta) => { (document.querySelector(".tracks-panel__scroll") as HTMLElement).scrollTop += aDelta }, p.y - 350)
      await page.waitForTimeout(300)
      p = await read()
    }
    return p
  }
  const panel = page.locator(".point-inspector-panel").first()
  const pointNumber = async (): Promise<string | null> =>
    (await panel.count()) === 0 ? null : await panel.locator("[data-point-number]").getAttribute("data-point-number").catch(() => null)
  const position = async (): Promise<string> => await page.locator(".track-status-bar__input input, input.track-status-bar__input").first().inputValue()

  // Блок 26Nature должен быть ПРИХОДОМ сводки закрашен — клик по нему попадает только в готовый блок.
  const midSec = launch.startSec + playSec / 2
  // F-0176 (триаж 2026-12-26): точка пересчитывается на КАЖДОМ чтении. Сводки приходят по одной, холст растёт, и страница
  // прокручивается: снятая один раз координата указывала мимо блока до конца срока.
  const painted = await waitFor(async () => {
    const mid = await pointAt(midSec, rowIndex)
    const px = await readCanvas(canvas)
    const x = mid.x - (await canvas.boundingBox())!.x
    const y = mid.y - (await canvas.boundingBox())!.y
    return inkCount(px, x - 2, x + 2, y - 2, y + 2)
  }, (aI) => aI.ink > 0, 60_000)
  check("контроль: блок 26Nature в партитуре закрашен (сводка пришла)", painted.ink > 0, `${painted.ink}/${painted.total}`)

  // --- [6] (до клика по блоку: пока «Свойства точки» закрыты) клик по тишине перематывает ---
  // 26Nature звучит в окне почти сплошь (блоки по 67 с), поэтому тишину ищем по строкам ВСЕХ PCM-голосов: первая
  // строка, где в окне есть секунда не ближе 1 с к звучанию любого запуска (длины клипов — из сводок сервера).
  let quietSec = -1
  let quietRow = -1
  for (const [row, voice] of pcmVoices.entries()) {
    const sec = (await clipSummary(sandbox, voice.audioFilePath)).durationSec ?? 0
    if (!(sec > 0)) continue
    const sounding: [number, number][] = voice.entries.map((aE) => [aE.startSec, aE.startSec + Math.min(sec, aE.durationSec)])
    for (let t = WIN.startSec + 10; t < WIN.endSec - 10 && quietSec < 0; t += 1) {
      if (sounding.every(([a, b]) => t < a - 1 || t > b + 1)) { quietSec = t; quietRow = row }
    }
    if (quietSec >= 0) break
  }
  if (quietSec < 0) throw new Error("в окне нет тишины ни в одной строке партитуры")
  info(`тишина: строка ${quietRow + 1} на ${quietSec} с`)
  const beforePos = await position()
  const quiet = await pointAt(quietSec, quietRow)
  await page.mouse.click(quiet.x, quiet.y)
  const afterPos = await waitFor(position, (aP) => aP !== beforePos, 4000)
  check("[6] клик по тишине в строке перематывает (поле «Позиция» изменилось)", afterPos !== beforePos, `${beforePos} → ${afterPos} (клик на ${quietSec} с, строка ${quietRow + 1})`)
  await page.waitForTimeout(500)
  check("[6] клик по тишине «Свойства точки» не открывает", (await panel.count()) === 0)

  // --- [4] клик по блоку ---
  const body = await pointAt(midSec, rowIndex)
  await page.mouse.click(body.x, body.y)
  const opened = await waitFor(pointNumber, (aN) => aN === String(li + 1), 8000)
  const identity = (await panel.count()) === 0 ? "" : await panel.locator(".point-inspector-panel__identity").innerText().catch(() => "")
  check("[4] клик по блоку 26Nature: «Свойства точки» открыты на точке запуска", opened === String(li + 1) && identity.includes("26Nature"), `точка ${opened}, «${identity.slice(0, 60)}»`)
  const rootVoice = await page.locator(SCORE).first().getAttribute("data-selected-voice")
  const rootPoint = await page.locator(SCORE).first().getAttribute("data-selected-point")
  check("[4] корень партитуры отражает выбор (data-selected-voice/-point)", rootVoice === String(long.id) && rootPoint === String(li), `голос ${rootVoice}, точка ${rootPoint}`)

  // Окно свойств плавающее поверх дорожек: увести вниз (пристыкуется), чтобы жест тяги шёл в партитуру.
  const title = page.locator(".panel-window", { has: panel }).locator(".panel-window__drag").first()
  const tb = (await title.boundingBox())!
  await page.mouse.move(tb.x + 40, tb.y + tb.height / 2)
  await page.mouse.down()
  await page.mouse.move(tb.x + 40, tb.y + tb.height / 2 + 300, { steps: 8 })
  await page.mouse.move(tb.x + 40, 760, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(800)

  // --- [5] перетаскивание блока ---
  const startsBefore = await rawStarts(page, long.id)
  const original = startsBefore[li]!
  const box0 = (await canvas.boundingBox())!
  // Ширина области построения — как в OverallScoreView: целая часть clientWidth минус поля.
  const secPerPx = (WIN.endSec - WIN.startSec) / (Math.floor(box0.width) - PLOT_LEFT - PLOT_RIGHT)
  // Сдвиг — вправо, не дальше половины отрезка до следующей точки (зажим соседом тут не предмет проверки).
  const dx = Math.max(12, Math.min(60, Math.floor(0.5 * gapToNext / secPerPx)))
  const expected = original + dx * secPerPx
  // Целые пиксели: сдвиг указателя ровно dx px, как бы браузер ни округлял дробные координаты.
  const grabAt = await pointAt(midSec, rowIndex)
  const grab = { x: Math.round(grabAt.x), y: Math.round(grabAt.y) }
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x + Math.floor(dx / 2), grab.y, { steps: 6 })
  await page.mouse.move(grab.x + dx, grab.y, { steps: 6 })
  await page.mouse.up()
  const moved = await waitFor(async () => (await rawStarts(page, long.id))[li]!, (aS) => Math.abs(aS - original) > 0.05, 20_000)
  check("[5] перетаскивание блока двинуло время ЭТОЙ точки в расписании на ожидаемое", Math.abs(moved - expected) < 0.05, `было ${original.toFixed(3)}, стало ${moved.toFixed(3)}, ожидалось ${expected.toFixed(3)} (сдвиг ${dx} px)`)
  const startsMoved = await rawStarts(page, long.id)
  check("[5] остальные точки голоса на местах", startsMoved.every((aS, aI) => aI === li || Math.abs(aS - startsBefore[aI]!) < 0.001), startsMoved.slice(li - 1, li + 3).map((aS) => aS.toFixed(3)).join(" / "))

  const undo = panel.locator('button[aria-label="Отменить"]')
  check("контроль: перед «Отменить» время сдвинуто, кнопка доступна", Math.abs(moved - original) > 0.05 && (await undo.isEnabled()), `сдвиг ${(moved - original).toFixed(3)} с`)
  await undo.click() // ровно ОДИН клик
  const restored = await waitFor(async () => (await rawStarts(page, long.id))[li]!, (aS) => Math.abs(aS - original) < 0.01, 20_000)
  check("[5] один клик «Отменить» в инспекторе вернул исходное время точки", Math.abs(restored - original) < 0.01, `${moved.toFixed(3)} → ${restored.toFixed(3)} (было ${original.toFixed(3)})`)

  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-score", "партитура: нет без PCM, скрыта по умолчанию и в списке скрытых, 30 строк, переживает перезапуск, клик открывает поля точки, тяга двигает время одним шагом, тишина перематывает")
