// reassign-wave RWV2.1 (F-0171, F-0172; RWV-D2, RWV-D6, RWV-D7) — ЗАМОК волны поверх спектра и на мини-карте.
//
// Что было сломано (найдено 2026-12-25):
//   F-0171: в данных «Переназначение» воркер отвечал на get-peaks нулём столбцов, и волны не было ни на спектре, ни на
//           мини-карте. При живой смене «Данных» на спектре до смены масштаба стояла прежняя волна — из запаса страницы;
//   F-0172: после правки громкости волна поверх спектра оставалась прежней до смены масштаба, при любых данных: запас
//           помечен окном, шириной и длиной файла, а правка ничего из этого не меняет.
//
// Раунды:
//   [1] контроль, «Частоты»: волна видна на спектре и на мини-карте, у неё форма громкости файла;
//   [2] такой же файл открыт сразу в «Переназначении»: волна та же, что в [1];
//   [3] «Частоты» → «Переназначение» живьём: мини-карта держит волну сразу, спектр — и после приближения (до него там
//       стоял бы запас, и проверка прошла бы сама);
//   [4] «Частоты», две правки громкости подряд, масштаб не трогаем: волна — как после перезапуска; пока новая не пришла,
//       стоит прежняя, пустого кадра нет;
//   [5] то же одной правкой в «Переназначении».
//
// Мера — профиль волны: сколько точек её цвета в каждом столбце канвы. Волна выкрашена в чистый пурпурный: на спектре она
// без прозрачности, и точно такого цвета в его красках нет; на мини-карте она полупрозрачна, и смотрится только верхняя
// половина канвы — выше линии спектра, у которой пурпурные края. У каждого раунда свой файл: вид волны хранится в проекте файла.
// Красны: на прежнем воркере (SPECTRUMCORE_WORKER_EXE) — [2], [3], [5]; на прежнем SpectrogramView.vue — [4], [5].
//
// Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui. Звук не запускается.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-reassign-wave.ts [--headed] [--shots=<папка>]
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type BrowserContext, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import {
  ACTIVE_PANEL_SELECTOR, check, finish, frameDrawn, gnauralXml, hourglasses, info, newRunMark, openAppWindow, openTrackEditor,
  removeOwnSandbox, say, sleep, waitUntil,
} from "./et-scenario-kit.ts"
import { viewKey } from "./hosts.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const shotsDir = process.argv.find((aArg) => aArg.startsWith("--shots="))?.slice("--shots=".length)
const PORT = uitestPort(3489)
type DataMode = "magnitude" | "reassign"
const SPECTRUM = `${ACTIVE_PANEL_SELECTOR} canvas.spectrogram-view__canvas`
const MINIMAP = "canvas.spectrogram-minimap__canvas"

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
if (shotsDir !== undefined) await mkdir(shotsDir, { recursive: true })
const runMark = newRunMark()
const sandboxDir = join(tmpdir(), "mindwave-uitest", `reassign-wave-${Date.now()}-${process.pid}`)
let sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })

// ── файлы ───────────────────────────────────────────────────────────────────────────────────────

/** Свой сдвиг частот у каждого прогона: рендер холодный, а не из кэша прошлого. */
const shift = Math.round(Math.random() * 500) / 100
/** Один голос, точки по 10 с, громкость каждой своя: у волны узнаваемая форма. */
const writeGnaural = async (aStem: string, aVolumes: readonly number[]): Promise<string> => {
  const path = join(sandbox.filesDir, `${aStem}-${runMark}.gnaural`)
  const flat = gnauralXml(aStem, [{ name: aStem, entries: aVolumes.map(() => [10, 200 + shift, 4] as const) }])
  let point = 0
  await writeFile(path, flat.replace(/volume_left="0\.5" volume_right="0\.5"/gu, () => {
    const volume = aVolumes[point++]!
    return `volume_left="${volume}" volume_right="${volume}"`
  }), "utf8")
  return path
}

// ── окно ────────────────────────────────────────────────────────────────────────────────────────

/** Кадры обмена с сервером о графиках (без тяжёлых ответов) и время последнего. */
interface Wire { readonly received: string[]; readonly sent: string[]; readonly log: string[]; lastAt: number }
interface Win { readonly page: Page; readonly wire: Wire }

const contextWith = async (aData: DataMode): Promise<BrowserContext> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript((aSeed: Record<string, string>) => {
    for (const [key, value] of Object.entries(aSeed)) localStorage.setItem(key, value)
  }, {
    [viewKey("spectrogram-channel-overrides")]: JSON.stringify({ 0: null, 1: null, both: { data: aData } }),
    [viewKey("tracks-waveform")]: JSON.stringify({
      mode: "overlay", minimap: "overlay", colors: ["#ff00ff", "#ff00ff"], opacities: [1, 1],
      both: { scale: "linear", color: "#ff00ff", opacity: 1 },
    }),
  })
  return context
}

const inWindow = async (aData: DataMode, aPath: string, aRun: (aWin: Win) => Promise<void>): Promise<void> => {
  const context = await contextWith(aData)
  const wire: Wire = { received: [], sent: [], log: [], lastAt: Date.now() }
  const win = await openAppWindow(browser, sandbox, {
    context,
    beforeGoto: (aPage) => aPage.on("websocket", (aSocket) => {
      const keep = (aList: string[]) => (aFrame: { payload: string | Buffer }): void => {
        const text = String(aFrame.payload)
        if (!text.includes('"spectrogram:')) return
        wire.lastAt = Date.now()
        aList.push(text.slice(0, 1000))
        wire.log.push(`${wire.lastAt} ${aList === wire.sent ? "→" : "←"} ${text.slice(0, 260)}`)
      }
      aSocket.on("framereceived", keep(wire.received))
      aSocket.on("framesent", keep(wire.sent))
    }),
  })
  try {
    await preloadFixture(win.page, aPath)
    await openTrackEditor(win.page)
    await aRun({ page: win.page, wire })
    check("ошибок страницы нет", win.errors.length === 0, win.errors.slice(0, 3).join(" | "))
  } finally {
    await win.page.close().catch(() => undefined)
    await context.close().catch(() => undefined)
  }
}

// ── волна ───────────────────────────────────────────────────────────────────────────────────────

/** Точек цвета волны в каждом столбце канвы. */
interface Wave { readonly spectrum: readonly number[]; readonly minimap: readonly number[] }
const readWave = async (aPage: Page): Promise<Wave> => await aPage.evaluate(([aSpectrum, aMinimap]) => {
  const profile = (aSelector: string, aIsWave: (aR: number, aG: number, aB: number) => boolean, aPart: number): number[] => {
    const canvas = document.querySelector<HTMLCanvasElement>(aSelector)
    const ctx = canvas?.getContext("2d") ?? null
    if (canvas === null || ctx === null || canvas.width === 0 || canvas.height === 0) return []
    const data = ctx.getImageData(0, 0, canvas.width, Math.floor(canvas.height * aPart)).data
    const out = new Array<number>(canvas.width).fill(0)
    for (let i = 0; i < data.length; i += 4) {
      if (aIsWave(data[i]!, data[i + 1]!, data[i + 2]!)) out[(i >> 2) % canvas.width]! += 1
    }
    return out
  }
  return {
    spectrum: profile(aSpectrum!, (r, g, b) => r > 235 && g < 25 && b > 235, 1),
    minimap: profile(aMinimap!, (r, g, b) => r > 90 && b > 90 && g < Math.min(r, b) - 50, 0.5),
  }
}, [SPECTRUM, MINIMAP])

const drawnColumns = (aProfile: readonly number[]): number => aProfile.filter((aCount) => aCount > 0).length
const show = (aProfile: readonly number[]): string => `волна в ${drawnColumns(aProfile)} столбцах из ${aProfile.length}, наибольшая высота ${Math.max(0, ...aProfile)}`
/** Столбцов, где высота волны различается больше чем на сглаживание её краёв. */
const differing = (aLeft: readonly number[], aRight: readonly number[]): number =>
  aLeft.length !== aRight.length ? Number.NaN : aLeft.filter((aCount, aIndex) => Math.abs(aCount - aRight[aIndex]!) > 2).length

let shotNo = 0
/** Графики устоялись: нарисованы, значков загрузки нет, обмен о графиках молчит секунду, три чтения подряд одинаковы. */
const settled = async (aWin: Win, aWhat: string): Promise<Wave> => {
  let last: Wave = { spectrum: [], minimap: [] }
  let same = 0
  const done = await waitUntil(async () => {
    const ready = Date.now() - aWin.wire.lastAt > 1000 && await frameDrawn(aWin.page) && await hourglasses(aWin.page) === 0 &&
      await aWin.page.locator(`${ACTIVE_PANEL_SELECTOR} .spectrogram-view__fetching`).count() === 0
    const next = await readWave(aWin.page)
    same = ready && next.spectrum.length > 0 && JSON.stringify(next) === JSON.stringify(last) ? same + 1 : 0
    last = next
    return same
  }, (aSame) => aSame >= 3, 60_000, 200)
  check(`${aWhat}: графики нарисованы`, done.ok)
  info(`${aWhat}: спектр — ${show(last.spectrum)}; мини-карта — ${show(last.minimap)}`)
  if (shotsDir !== undefined) await aWin.page.screenshot({ path: join(shotsDir, `${String(++shotNo).padStart(2, "0")}-${aWhat.replace(/[^\p{L}\d]+/gu, "-")}.png`) })
  return last
}

const zoomIn = async (aPage: Page): Promise<void> => {
  await aPage.locator('button:has(i:text-is("zoom_in"))').first().click({ timeout: 15_000 })
}

/** «Параметры» общего спектра → «Данные». */
const chooseData = async (aPage: Page, aLabel: RegExp): Promise<void> => {
  await aPage.locator('[data-focus-stop="overall:spectrum"] button.tracks-panel__gtrack-header-gear').first().click({ timeout: 20_000 })
  const panel = aPage.locator('[data-lane-panel-overall-form="spectrum"]')
  await panel.waitFor({ timeout: 15_000 })
  const label = aPage.locator(".spectrogram-fields__label", { hasText: /^(Данные|Алгоритм)$/u })
  const field = panel.locator(".spectrogram-fields__field").filter({ has: label }).first()
  if (!(await field.isVisible())) {
    await panel.locator(".q-expansion-item--collapsed").filter({ has: label }).locator(".q-expansion-item__container > .q-item").first().click()
  }
  await field.locator(".q-select").click({ timeout: 15_000 })
  await aPage.locator(".q-menu .q-item").filter({ hasText: aLabel }).first().click({ timeout: 15_000 })
  await aPage.locator('.panel-window:has([data-lane-panel-overall-form]) .panel-window__titlebar .q-btn:has(i:text-is("close"))').first().click({ timeout: 15_000 })
  await panel.waitFor({ state: "detached" })
}

const typeVolume = async (aPage: Page, aValue: string): Promise<void> => {
  const cell = aPage.locator('td[data-step-field="volL"][data-step-row="0:1"] input').first()
  await cell.fill(aValue)
  await cell.press("Enter")
}

/** Каждые 40 мс — в скольких столбцах спектра стоит волна; отдаёт наименьшее и число замеров. */
const watchBlank = async (aPage: Page): Promise<() => Promise<{ readonly least: number; readonly samples: number }>> => {
  await aPage.evaluate((aSelector) => {
    const state = { least: Number.POSITIVE_INFINITY, samples: 0, timer: 0 }
    ;(window as unknown as { __waveWatch: typeof state }).__waveWatch = state
    state.timer = window.setInterval(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(aSelector)
      const ctx = canvas?.getContext("2d") ?? null
      if (canvas === null || ctx === null || canvas.width === 0) { state.least = 0; return }
      // Волна симметрична относительно середины графика: полосы вокруг неё довольно, чтобы увидеть пустой кадр.
      const top = Math.max(0, Math.floor(canvas.height / 2) - 12)
      const data = ctx.getImageData(0, top, canvas.width, 24).data
      const columns = new Set<number>()
      for (let i = 0; i < data.length; i += 4) {
        if (data[i]! > 235 && data[i + 1]! < 25 && data[i + 2]! > 235) columns.add((i >> 2) % canvas.width)
      }
      state.least = Math.min(state.least, columns.size)
      state.samples += 1
    }, 40)
  }, SPECTRUM)
  return async () => await aPage.evaluate(() => {
    const state = (window as unknown as { __waveWatch: { least: number; samples: number; timer: number } }).__waveWatch
    window.clearInterval(state.timer)
    return { least: state.least, samples: state.samples }
  })
}

const round = async (aId: string, aTitle: string, aRun: () => Promise<void>): Promise<void> => {
  say(`══ [${aId}] ${aTitle}`)
  try {
    await aRun()
  } catch (aError) {
    check(`[${aId}] раунд дошёл до конца`, false, String(aError))
  }
}

try {
  const SHAPE = [0.5, 0.1, 0.4, 0.2]
  let whole: Wave | undefined
  let near: Wave | undefined

  await round("1", "контроль: «Частоты», волна на спектре и на мини-карте", async () => {
    await inWindow("magnitude", await writeGnaural("rwv-magnitude", SHAPE), async (win) => {
      whole = await settled(win, "[1] «Частоты»")
      check("[1] волна поверх спектра", drawnColumns(whole.spectrum) > whole.spectrum.length * 0.8, show(whole.spectrum))
      check("[1] волна на мини-карте", drawnColumns(whole.minimap) > whole.minimap.length * 0.8, show(whole.minimap))
      const heights = whole.spectrum.filter((aCount) => aCount > 0).sort((a, b) => a - b)
      check("[1] предпосылка: у волны есть форма", heights[Math.floor(heights.length * 0.9)]! > 2 * heights[Math.floor(heights.length * 0.1)]!, `высоты ${heights[0]}…${heights.at(-1)}`)
      await zoomIn(win.page)
      near = await settled(win, "[1] «Частоты», ближе")
      check("[1] предпосылка: приближение меняет волну", differing(whole.spectrum, near.spectrum) > 100, `иных столбцов ${differing(whole.spectrum, near.spectrum)}`)
    })
  })

  const like = (aName: string, aGot: readonly number[], aWant: readonly number[] | undefined): void => {
    const columns = differing(aGot, aWant ?? [])
    check(aName, drawnColumns(aGot) > 0 && columns === 0, `иных столбцов ${columns} из ${aGot.length}; ${show(aGot)}`)
  }

  await round("2", "файл открыт сразу в «Переназначении»", async () => {
    await inWindow("reassign", await writeGnaural("rwv-reassign", SHAPE), async (win) => {
      const got = await settled(win, "[2] «Переназначение»")
      like("[2] волна поверх спектра — как в «Частотах» (F-0171)", got.spectrum, whole?.spectrum)
      like("[2] волна на мини-карте — как в «Частотах» (F-0171)", got.minimap, whole?.minimap)
    })
  })

  await round("3", "живая смена «Частоты» → «Переназначение»", async () => {
    await inWindow("magnitude", await writeGnaural("rwv-switch", SHAPE), async (win) => {
      await settled(win, "[3] до смены")
      const mark = win.wire.sent.length
      await chooseData(win.page, /^Переназначение$/u)
      const asked = await waitUntil(async () => win.wire.sent.slice(mark).some((aText) => aText.includes('"data":"reassign"')), (aOk) => aOk, 20_000, 100)
      check("[3] предпосылка: страница попросила «Переназначение»", asked.ok)
      const switched = await settled(win, "[3] после смены")
      like("[3] мини-карта держит волну (F-0171)", switched.minimap, whole?.minimap)
      await zoomIn(win.page)
      const closer = await settled(win, "[3] после смены, ближе")
      like("[3] после приближения волна поверх спектра на месте (F-0171)", closer.spectrum, near?.spectrum)
    })
  })

  // Правки: прогон до правки и после, затем один перезапуск сервера на оба раунда и сверка с честной картинкой.
  const edited = new Map<string, { readonly data: DataMode; readonly path: string; readonly before: Wave; readonly after: Wave }>()
  for (const [id, data, values, title] of [
    ["4", "magnitude", ["0.3", "0.1"], "«Частоты»: две правки громкости подряд, масштаб прежний"],
    ["5", "reassign", ["0.1"], "«Переназначение»: правка громкости, масштаб прежний"],
  ] as const) {
    await round(id, title, async () => {
      const path = await writeGnaural(`rwv-edit-${data}`, [0.5, 0.5, 0.5])
      await inWindow(data, path, async (win) => {
        const before = await settled(win, `[${id}] до правки`)
        const stop = await watchBlank(win.page)
        const from = win.wire.log.length
        for (const value of values) {
          const mark = win.wire.received.length
          await typeVolume(win.page, value)
          const opened = await waitUntil(async () => win.wire.received.slice(mark).some((aText) => aText.includes('"spectrogram:opened"')), (aOk) => aOk, 30_000, 20)
          check(`[${id}] громкость ${value}: сервер переоткрыл графики`, opened.ok)
        }
        const after = await settled(win, `[${id}] после правки`)
        const blank = await stop()
        // Одна и та же волна (анализ и ширина графика) спрашивается один раз на каждый ответ открытия этого анализа.
        const idOf = (aText: string): string => /"analysisId":"([^"]+)"/u.exec(aText)?.[1] ?? ""
        const askedOnce = new Set<string>()
        let requests = 0
        let extra = 0
        for (const line of win.wire.log.slice(from)) {
          if (line.includes('"spectrogram:opened"')) for (const key of askedOnce) { if (key.startsWith(idOf(line))) askedOnce.delete(key) }
          if (!line.includes('"spectrogram:get-peaks"')) continue
          const key = `${idOf(line)}|${/"buckets":(\d+)/u.exec(line)?.[1]}`
          requests += 1
          if (askedOnce.has(key)) extra += 1
          askedOnce.add(key)
        }
        if (shotsDir !== undefined) await writeFile(join(shotsDir, `wire-${id}.txt`), win.wire.log.join("\n"))
        check(`[${id}] одну волну страница дважды не просит`, requests > 0 && extra === 0, `запросов ${requests}, повторных ${extra}`)
        if (drawnColumns(before.spectrum) > 0) {
          check(`[${id}] пока новая волна не пришла, стоит прежняя: пустого кадра нет`, blank.samples > 10 && blank.least > before.spectrum.length * 0.8, `замеров ${blank.samples}, наименьшее — ${blank.least} столбцов`)
        }
        edited.set(id, { data, path, before, after })
      })
    })
  }
  await sandbox.stop()
  sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
  for (const [id, run] of edited) {
    await round(id, "сверка с тем же файлом после перезапуска сервера", async () => {
      await inWindow(run.data, run.path, async (win) => {
        const fresh = await settled(win, `[${id}] после перезапуска`)
        const premise = differing(run.before.spectrum, fresh.spectrum)
        check(`[${id}] предпосылка: правка меняет волну`, drawnColumns(fresh.spectrum) > 0 && premise > 100, `иных столбцов ${premise} из ${fresh.spectrum.length}`)
        like(`[${id}] волна поверх спектра после правки — как после перезапуска (F-0172)`, run.after.spectrum, fresh.spectrum)
        like(`[${id}] волна на мини-карте после правки — как после перезапуска`, run.after.minimap, fresh.minimap)
      })
    })
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  await sleep(300)
  await removeOwnSandbox(sandboxDir, "reassign-wave-")
}
finish("scenario-reassign-wave", "волна строится по звуку: одна при любых данных спектра и обновляется вслед за правкой")
