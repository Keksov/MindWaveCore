// pcm-viz PCV3.9 — ЗАМОК T-184 (QA-I100): Ctrl-тяга клипа и Ctrl+стрелки (PCV-D22, владелец пп. 19–20), на байтовой
// копии Forest.
//
// «Ctrl-cliсk по клип должен позволять его двигать как при помощи мыши так и при помощи стрелочек на клавиатуре. И это
// касается вершины на кривой тоже - Ctrl-click, потмо удерживаем Ctrl и стрелочками можно двигать узел (все направления).»
//
// Раскладка (окно 40..220 с, «Показывать выбранную точку» выключена): дорожка 1 — «Громкость» бинаурального голоса
// (первая, с осью времени — не меряется); 2 — тот же голос в «Базе»; 3 — 26Nature в «Клипах». Каждый случай — на
// свежей странице: Ctrl-клик переключает точку в выделении, и выделение прошлого случая подменило бы цель.
//
//   [1] Ctrl-тяга тела блока 26Nature (вершина — в стороне) на +60 px вправо и 25 px вверх: время точки запуска
//       сдвинулось на 60 px × (секунд на пиксель), громкость — нет; Ctrl+Z возвращает время;
//   [2] Ctrl-клик по вершине бинаурального голоса, затем при зажатом Ctrl: → ×5 и ↑ ×3. Пока Ctrl зажат, правка видна
//       на холсте; отпустили Ctrl — время +5 px, вершина на холсте выше на 3 px (пиксель оси базы); один Ctrl+Z
//       возвращает и время, и базу — правка одна. Это и место, где ловится потеря цели после перескока (проба PCV3.8:
//       удержание двигало точку на один пиксель);
//   [3] Ctrl-клик по двум соседним вершинам, Ctrl+Alt+→ — обе сдвинулись на одно и то же Δ = 10 px;
//   [4] фокус в поле «Время, с» «Свойств точки» — Ctrl+→ точку не двигает (там это переход по словам).
//
// «Не проходит ли сам по себе»: [4] — отрицательная проверка, на коде без сдвига она верна и так; смысл у неё только
// рядом с [2], где те же Ctrl+стрелки вне поля точку двигают. Остальные проверки требуют движения: без него их
// ожидания истекают по сроку.
//
// Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui. Звук не запускается.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-ctrl-nudge.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { check, finish, say } from "./et-scenario-kit.ts"
import { binauralVoice, firstOpen, forestSandbox, geometryOf, laneCanvas, openForest, pcmVoice, putSection, readCanvas, volumeLane, waitClipUnderMouse, waitFor } from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3454)
const WIN = { startSec: 40, endSec: 220 }

const lane = (aId: number, aVoiceIds: number[], aMode: string): Record<string, unknown> =>
  ({ id: aId, voiceIds: aVoiceIds, mode: aMode, modes: [aMode], modeHeights: { [aMode]: 160 }, hidden: false })

/** Сырые точки голоса из расписания стора (дамп движка после записи). */
const rawEntries = async (aPage: Page, aVoiceId: number): Promise<{ startSec: number; baseFreqStart: number; volLStart: number; volRStart: number }[]> =>
  await aPage.evaluate((aId) => {
    type E = { startSec: number; baseFreqStart: number; volLStart: number; volRStart: number }
    type Store = { gnauralSchedule: { voices: { id: number; entries: E[] }[] } | null }
    const root = document.querySelector("#q-app") as { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } } | null
    const v = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.gnauralSchedule?.voices.find((x) => x.id === aId)
    return (v?.entries ?? []).map((e) => ({ startSec: e.startSec, baseFreqStart: e.baseFreqStart, volLStart: e.volLStart, volRStart: e.volRStart }))
  }, aVoiceId)

if (withdrawSandboxDirEnv()) say("[проба] снимаю HK_SANDBOX_DIR: проба пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-ctrl-nudge-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const long = pcmVoice(voices, "26Nature.wav")
  const li = long.entries.findIndex((aE) => Math.abs(aE.startSec - 123.968) < 0.01)
  const bi = binaural.entries.findIndex((aE, aI) => aI > 0 && aE.startSec > WIN.startSec + 5 && aE.startSec + aE.durationSec < WIN.endSec - 20)
  const lanes = [volumeLane(1, binaural.id), lane(2, [binaural.id], "base"), lane(3, [long.id], "clips")]
  const status = [await putSection(sandbox, projectId, "gtrackLanes", { lanes }), await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })]
  check("раскладка и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  // Каждый случай — на свежей странице: Ctrl-клик переключает точку в выделении (GT10.42), и выделение прошлого
  // случая сняло бы или добавило вершину там, где проверяется своё.
  let page: Page | null = null
  const fresh = async (): Promise<void> => {
    await page?.close()
    const opened = await openForest(browser, sandbox, fixture, async (aPage) => {
      await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
    })
    for (const id of [1, 2, 3]) await laneCanvas(opened, id).waitFor({ timeout: 60_000 })
    await opened.mouse.move(2, 2)
    await opened.waitForTimeout(3000)
    page = opened
  }
  const p = (): Page => page!

  const geo = async (aCanvas: Locator) => {
    await aCanvas.scrollIntoViewIfNeeded()
    const px = await readCanvas(aCanvas)
    return { px, g: geometryOf(px, WIN), box: (await aCanvas.boundingBox())!, secPerPx: (WIN.endSec - WIN.startSec) / Math.max(1, px.cssW - 46 - 8) }
  }
  /** Середина закрашенного столбца на x — вершина «Базы» (линия базы посреди полосы биений). */
  const vertexY = (aPx: Awaited<ReturnType<typeof geo>>["px"], aX: number): number => {
    const ys: number[] = []
    for (let y = 12; y < aPx.cssH - 12; y += 1) {
      const o = (Math.round(y * aPx.dpr) * aPx.w + Math.round(aX * aPx.dpr)) * 4
      if (Math.max(Math.abs(aPx.data[o]! - 15), Math.abs(aPx.data[o + 1]! - 23), Math.abs(aPx.data[o + 2]! - 42)) > 40) ys.push(y)
    }
    return ys.length === 0 ? Number.NaN : (ys[0]! + ys[ys.length - 1]!) / 2
  }
  const ctrlClick = async (aX: number, aY: number): Promise<void> => {
    await p().keyboard.down("ControlOrMeta")
    await p().mouse.click(aX, aY)
    await p().keyboard.up("ControlOrMeta")
  }
  const undo = async (): Promise<void> => {
    await p().mouse.move(2, 2)
    await p().keyboard.press("ControlOrMeta+z")
  }

  // --- [1] Ctrl-тяга тела блока ---
  await fresh()
  {
    const clip = await geo(laneCanvas(p(), 3))
    const before = (await rawEntries(p(), long.id))[li]!
    const x0 = clip.box.x + clip.g.timeToX(160) // тело блока; вершина — на 123,97 с
    const y0 = clip.box.y + clip.g.yOf(0.6)
    await waitClipUnderMouse(p(), x0, y0, "26Nature.wav")
    await p().keyboard.down("ControlOrMeta")
    await p().mouse.move(x0, y0)
    await p().mouse.down()
    for (let i = 1; i <= 10; i += 1) await p().mouse.move(x0 + 6 * i, y0 - 2.5 * i)
    await p().mouse.up()
    await p().keyboard.up("ControlOrMeta")
    const expected = before.startSec + 60 * clip.secPerPx
    const after = await waitFor(async () => (await rawEntries(p(), long.id))[li]!, (aE) => Math.abs(aE.startSec - before.startSec) > 0.05, 20_000)
    check("[1] Ctrl-тяга тела блока двинула запуск на 60 px по времени", Math.abs(after.startSec - expected) < 2 * clip.secPerPx, `${before.startSec.toFixed(3)} → ${after.startSec.toFixed(3)} (ожидалось ${expected.toFixed(3)}, пиксель ${clip.secPerPx.toFixed(3)} с)`)
    // waitFor по сроку отдаёт последнее значение, а не падает: без движения «громкость та же» и «Ctrl+Z вернул» верны
    // сами по себе (красный прогон до PCV3.8) — поэтому они засчитываются только при сдвиге.
    const moved1 = Math.abs(after.startSec - before.startSec) > 0.05
    check("[1] громкость запуска не тронута (тяга блока — только время)", moved1 && after.volLStart === before.volLStart && after.volRStart === before.volRStart, `L ${before.volLStart} → ${after.volLStart}, R ${before.volRStart} → ${after.volRStart}`)
    await undo()
    const back = await waitFor(async () => (await rawEntries(p(), long.id))[li]!.startSec, (aT) => Math.abs(aT - before.startSec) < 0.01, 20_000)
    check("[1] Ctrl+Z вернул время запуска", moved1 && Math.abs(back - before.startSec) < 0.01, `${back.toFixed(3)}`)
  }

  // --- [2] Ctrl-клик вершины и Ctrl+стрелки ---
  await fresh()
  const base = await geo(laneCanvas(p(), 2))
  const vx = base.g.timeToX(binaural.entries[bi]!.startSec)
  const vy = vertexY(base.px, vx)
  {
    const before = (await rawEntries(p(), binaural.id))[bi]!
    await ctrlClick(base.box.x + vx, base.box.y + vy)
    await p().waitForTimeout(300)
    const shotBefore = await readCanvas(laneCanvas(p(), 2))
    await p().keyboard.down("ControlOrMeta")
    for (let i = 0; i < 5; i += 1) await p().keyboard.press("ArrowRight")
    for (let i = 0; i < 3; i += 1) await p().keyboard.press("ArrowUp")
    await p().waitForTimeout(400)
    const shotDuring = await readCanvas(laneCanvas(p(), 2))
    let changed = 0
    for (let k = 0; k < shotBefore.data.length; k += 4) if (Math.abs(shotBefore.data[k]! - shotDuring.data[k]!) > 8) changed += 1
    check("[2] пока Ctrl зажат: точка на холсте уже сдвинута", changed > 20, `${changed} пикс.`)
    await p().keyboard.up("ControlOrMeta")
    const expectedT = before.startSec + 5 * base.secPerPx
    const after = await waitFor(async () => (await rawEntries(p(), binaural.id))[bi]!, (aE) => Math.abs(aE.startSec - before.startSec) > 0.05, 20_000)
    check("[2] отпустили Ctrl — время +5 px", Math.abs(after.startSec - expectedT) < 1.5 * base.secPerPx, `${before.startSec.toFixed(3)} → ${after.startSec.toFixed(3)} (ожидалось ${expectedT.toFixed(3)})`)
    check("[2] база выросла (↑ ×3)", after.baseFreqStart > before.baseFreqStart, `${before.baseFreqStart} → ${after.baseFreqStart}`)
    // Шаг — пиксель ОСИ: вершина на холсте поднялась на 3 px (ось базы — та, что нарисована; меряется по картинке).
    await p().waitForTimeout(500)
    const moved = await geo(laneCanvas(p(), 2))
    const vyAfter = vertexY(moved.px, moved.g.timeToX(after.startSec))
    check("[2] вершина на холсте поднялась на 3 px", Math.abs(vy - vyAfter - 3) <= 1, `y ${vy.toFixed(1)} → ${vyAfter.toFixed(1)}`)
    await undo()
    const back = await waitFor(async () => (await rawEntries(p(), binaural.id))[bi]!, (aE) => Math.abs(aE.startSec - before.startSec) < 0.01, 20_000)
    check("[2] один Ctrl+Z вернул и время, и базу — правка одна", after.baseFreqStart > before.baseFreqStart && Math.abs(after.startSec - before.startSec) > 0.05 && Math.abs(back.startSec - before.startSec) < 0.01 && back.baseFreqStart === before.baseFreqStart, `${back.startSec.toFixed(3)} / ${back.baseFreqStart}`)
  }

  // --- [3] две вершины, Ctrl+Alt+→ ---
  await fresh()
  {
    const before = await rawEntries(p(), binaural.id)
    const gv = await geo(laneCanvas(p(), 2))
    const x1 = gv.g.timeToX(binaural.entries[bi]!.startSec)
    const x2 = gv.g.timeToX(binaural.entries[bi + 1]!.startSec)
    await ctrlClick(gv.box.x + x1, gv.box.y + vertexY(gv.px, x1))
    await ctrlClick(gv.box.x + x2, gv.box.y + vertexY(gv.px, x2))
    await p().waitForTimeout(300)
    await p().keyboard.down("ControlOrMeta")
    await p().keyboard.press("Alt+ArrowRight")
    await p().keyboard.up("ControlOrMeta")
    const after = await waitFor(async () => await rawEntries(p(), binaural.id), (aE) => Math.abs(aE[bi]!.startSec - before[bi]!.startSec) > 0.05, 20_000)
    const d1 = after[bi]!.startSec - before[bi]!.startSec
    const d2 = after[bi + 1]!.startSec - before[bi + 1]!.startSec
    check("[3] обе выделенные вершины сдвинулись на одно Δ = 10 px", Math.abs(d1 - d2) < 0.002 && Math.abs(d1 - 10 * gv.secPerPx) < 1.5 * gv.secPerPx, `Δ ${d1.toFixed(3)} / ${d2.toFixed(3)} (ожидалось ${(10 * gv.secPerPx).toFixed(3)})`)
    await undo()
    await waitFor(async () => (await rawEntries(p(), binaural.id))[bi]!.startSec, (aT) => Math.abs(aT - before[bi]!.startSec) < 0.01, 20_000)
  }

  // --- [4] в поле ввода Ctrl+→ точку не двигает ---
  await fresh()
  {
    const gv = await geo(laneCanvas(p(), 2))
    const x1 = gv.g.timeToX(binaural.entries[bi]!.startSec)
    await p().mouse.click(gv.box.x + x1, gv.box.y + vertexY(gv.px, x1)) // обычный клик — «Свойства точки»
    const timeInput = p().locator('.point-inspector-panel [data-step-field="timeSec"] input').first()
    await timeInput.waitFor({ timeout: 10_000 })
    const before = (await rawEntries(p(), binaural.id))[bi]!
    await timeInput.click()
    await p().keyboard.press("ControlOrMeta+ArrowRight")
    await p().keyboard.press("ControlOrMeta+ArrowRight")
    await p().keyboard.press("Tab")
    await p().waitForTimeout(3000)
    const after = (await rawEntries(p(), binaural.id))[bi]!
    check("[4] в поле ввода Ctrl+→ точку не двигает", Math.abs(after.startSec - before.startSec) < 0.001, `${before.startSec} → ${after.startSec}`)
  }
  await (page as Page | null)?.close() // присваивается в fresh() — сужение TS этого не видит
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-pcv-ctrl-nudge", "Ctrl-тяга блока — время запуска; Ctrl+стрелки — пиксельный сдвиг выделения, одна правка на удержание Ctrl")
