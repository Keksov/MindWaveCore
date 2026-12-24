// spectrum-stale-tail SST2.1 (F-0168, F-0169; SST-D5…SST-D7, SST-D11) — ЗАМОК устаревшего хвоста спектра и немого отказа.
//
// Что было сломано (найдено замком SCA3.1, 2026-12-24):
//   F-0168: правка частоты точки сдвигает фазу её голоса до конца файла, а страница и кэш сервера считали устаревшим
//           только участок правки. Конец графика оставался прежним: в phase, uphase, pitch и reassign — всегда, в
//           обычном режиме — как только рядом звучит второй голос (меняются биения);
//   F-0169: файл отказался открыться, сервер прислал причину, а на экране стояло «Выберите аудиофайл…» (WAV) или не было
//           ничего (.gnaural).
//
// Раунды:
//   [1] два голоса 200+220 Гц, правится СРЕДНЯЯ точка первого, все пять режимов данных: картинка после правки целиком
//       совпадает с картинкой после перезапуска сервера (один перезапуск на все режимы), а её конец — за участком
//       правки — изменился. Правка +15,35 Гц на двух отрезках по 10 с — 153,5 оборота: полоборота даёт наибольший сдвиг,
//       целое число оборотов не сдвинуло бы ничего, и раунд прошёл бы сам;
//   [2] контроль: правка ГРОМКОСТИ местная — сервер называет устаревшим только её участок, страница просит только его;
//   [3] 24-битный WAV и .gnaural, который короче окна анализа: причина на экране — вместо «Выберите аудиофайл…» и в
//       рамках общих графиков; следующий хороший файл её убирает;
//   [4] быстрый перебор файлов и две правки подряд: отменённые открытия текста отказа не оставляют ни на миг.
//
// Мера [1] — как у T-45, T-153 и T-233: пиксели канвы, по ВЕЛИЧИНЕ расхождения (порог видимости 8/255).
// Режим данных кладётся в хранилище окна до его открытия (ключ «Параметров» общего спектра).
// На коде до SST1.1 и SST1.2 красны [1] и [3]; [2] и [4] зелёные и там.
//
// Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui. Звук не запускается.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-spectrum-stale-tail.ts [--headed] [--rounds=1,2,3,4]
// (часть раундов — для разбора; замком считается только полный прогон, и частичный в конце так и называется).
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type BrowserContext, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import {
  ACTIVE_PANEL_SELECTOR, check, editBaseFreq, finish, frameDrawn, gnauralXml, hourglasses, info, newRunMark, openAppWindow,
  openTrackEditor, removeOwnSandbox, say, sleep, startTrail, waitUntil,
} from "./et-scenario-kit.ts"
import { viewKey } from "./hosts.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3487)
const roundsArg = process.argv.find((aArg) => aArg.startsWith("--rounds="))?.slice("--rounds=".length)
const rounds = new Set((roundsArg ?? "1,2,3,4").split(","))
const MODES = ["magnitude", "phase", "uphase", "pitch", "reassign"] as const
const RATE = 44100
const VISIBLE_DELTA = 8
const CANVAS = `${ACTIVE_PANEL_SELECTOR} canvas.spectrogram-view__canvas`
const REFUSAL = `${ACTIVE_PANEL_SELECTOR} [data-graph-refusal]`
const REFUSAL_START = "Не удалось показать графики: "
const NO_FILE_HINT = "Выберите аудиофайл"

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const runMark = newRunMark()
const sandboxDir = join(tmpdir(), "mindwave-uitest", `spectrum-stale-tail-${Date.now()}-${process.pid}`)
let sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const trail = await startTrail()
const browser = await chromium.launch({ headless: !headed })

// ── файлы ───────────────────────────────────────────────────────────────────────────────────────

/** Свой сдвиг частот у каждого файла: рендер холодный, а не из кэша прошлого прогона. */
const freshShift = (): number => Math.round(Math.random() * 500) / 100
type Entry = readonly [number, number, number]
const writeGnaural = async (aStem: string, aVoices: readonly (readonly Entry[])[]): Promise<string> => {
  const path = join(sandbox.filesDir, `${aStem}-${runMark}.gnaural`)
  await writeFile(path, gnauralXml(aStem, aVoices.map((aEntries, aIndex) => ({ name: `${aStem}-${aIndex}`, entries: aEntries }))), "utf8")
  return path
}

/** Моно-WAV с тоном; 24-битный воркер не читает. */
const toneWav = (aSec: number, aHz: number, aBits: 16 | 24): Buffer => {
  const frames = Math.round(aSec * RATE)
  const size = aBits / 8
  const out = Buffer.alloc(44 + frames * size)
  out.write("RIFF", 0, "latin1")
  out.writeUInt32LE(36 + frames * size, 4)
  out.write("WAVEfmt ", 8, "latin1")
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(RATE, 24)
  out.writeUInt32LE(RATE * size, 28)
  out.writeUInt16LE(size, 32)
  out.writeUInt16LE(aBits, 34)
  out.write("data", 36, "latin1")
  out.writeUInt32LE(frames * size, 40)
  for (let k = 0; k < frames; k += 1) {
    out.writeIntLE(Math.round(0.5 * Math.sin((2 * Math.PI * aHz * k) / RATE) * (2 ** (aBits - 1) - 1)), 44 + k * size, size)
  }
  return out
}

// ── окно и картинка ─────────────────────────────────────────────────────────────────────────────

/** Окно с этими «Параметрами» общего спектра; неназванное — умолчания программы. */
const contextWith = async (aSettings: Readonly<Record<string, unknown>>): Promise<BrowserContext> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(({ aKey, aValue }: { aKey: string; aValue: string }) => localStorage.setItem(aKey, aValue), {
    aKey: viewKey("spectrogram-channel-overrides"),
    aValue: JSON.stringify({ 0: null, 1: null, both: aSettings }),
  })
  return context
}

/** Обмен страницы с сервером, кроме плиток (их тексты — мегабайты). */
let received: string[] = []
let sent: string[] = []
const inWindow = async (aContext: BrowserContext, aRun: (aPage: Page) => Promise<void>): Promise<void> => {
  received = []
  sent = []
  const win = await openAppWindow(browser, sandbox, {
    context: aContext,
    beforeGoto: (aPage) => aPage.on("websocket", (aSocket) => {
      aSocket.on("framereceived", (aFrame) => {
        const text = String(aFrame.payload)
        if (text.length < 4000) received.push(text)
      })
      aSocket.on("framesent", (aFrame) => sent.push(String(aFrame.payload)))
    }),
  })
  try {
    await aRun(win.page)
    check("ошибок страницы нет", win.errors.length === 0, win.errors.slice(0, 3).join(" | "))
  } finally {
    await win.page.close().catch(() => undefined)
  }
}

/** Открыть файл той же точкой, что диалог открытия (selectExternalPath), и не ждать графиков. */
const openFile = async (aPage: Page, aPath: string, aKind: "wav" | "gnaural"): Promise<void> => {
  const opened = await waitUntil(
    async () => await aPage.evaluate(({ path, kind }) => {
      type AudioStore = { selectExternalPath(aP: string, aKind: string): void; displayFilePath: string | null }
      const app = (document.querySelector("#q-app") as { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, AudioStore> } } } } } | null)?.__vue_app__
      const store = app?.config.globalProperties.$pinia?._s.get("audio")
      if (store === undefined) return false
      if (store.displayFilePath !== path) store.selectExternalPath(path, kind)
      return store.displayFilePath === path
    }, { path: aPath, kind: aKind }),
    (aOk) => aOk, 30_000, 100)
  if (!opened.ok) throw new Error(`файл не открылся в редакторе: ${aPath}`)
}

interface Shot { readonly width: number; readonly height: number; readonly pixels: Buffer }
/** Пиксели первой канвы спектра активной панели. */
const shoot = async (aPage: Page): Promise<Shot> => {
  const raw = await aPage.evaluate((aSelector) => {
    const canvas = document.querySelector<HTMLCanvasElement>(aSelector)
    const ctx = canvas?.getContext("2d") ?? null
    if (canvas === null || ctx === null || canvas.width === 0 || canvas.height === 0) return { width: 0, height: 0, pixels: "" }
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let binary = ""
    for (let i = 0; i < data.length; i += 1) binary += String.fromCharCode(data[i]!)
    return { width: canvas.width, height: canvas.height, pixels: btoa(binary) }
  }, CANVAS)
  return { width: raw.width, height: raw.height, pixels: Buffer.from(raw.pixels, "base64") }
}

/** Картинка устоялась: нарисована, значков загрузки нет, три снимка подряд одинаковы. */
const settled = async (aPage: Page, aWhat: string): Promise<Shot> => {
  let last: Shot = { width: 0, height: 0, pixels: Buffer.alloc(0) }
  let same = 0
  const done = await waitUntil(async () => {
    const ready = await frameDrawn(aPage) && await hourglasses(aPage) === 0 &&
      await aPage.locator(`${ACTIVE_PANEL_SELECTOR} .spectrogram-view__fetching`).count() === 0
    const next = await shoot(aPage)
    same = ready && next.pixels.length > 0 && next.pixels.equals(last.pixels) ? same + 1 : 0
    last = next
    return same
  }, (aSame) => aSame >= 3, 60_000, 400)
  check(`${aWhat}: спектр нарисован`, done.ok, `канва ${last.width}×${last.height}`)
  return last
}

/** След сервера и страницы молчит 2,5 с: правка доведена до конца. */
const trailQuiet = async (): Promise<void> => {
  const quiet = { at: Date.now(), lines: trail.mark() }
  await waitUntil(async () => {
    await trail.pump()
    if (trail.mark() !== quiet.lines) { quiet.lines = trail.mark(); quiet.at = Date.now() }
    return Date.now() - quiet.at
  }, (aMs) => aMs >= 2500, 60_000, 200)
}

interface Delta { readonly columns: number; readonly max: number }
/** Насколько картинки различаются в столбцах правее доли aFrom: столбцов с видимым расхождением и наибольшее. */
const delta = (aLeft: Shot, aRight: Shot, aFrom = 0): Delta => {
  if (aLeft.width !== aRight.width || aLeft.height !== aRight.height) return { columns: Number.NaN, max: Number.NaN }
  const columns = new Set<number>()
  let max = 0
  for (let i = 0; i < aLeft.pixels.length; i += 1) {
    const x = (i >> 2) % aLeft.width
    if (i % 4 === 3 || x < aFrom * aLeft.width) continue
    const d = Math.abs(aLeft.pixels[i]! - aRight.pixels[i]!)
    if (d > max) max = d
    if (d >= VISIBLE_DELTA) columns.add(x)
  }
  return { columns: columns.size, max }
}
const show = (aDelta: Delta, aShot: Shot): string => `заметно иных столбцов ${aDelta.columns} из ${aShot.width}, наибольшее ${aDelta.max}/255`

const refusals = async (aPage: Page): Promise<string[]> =>
  (await aPage.locator(REFUSAL).allInnerTexts()).map((aText) => aText.trim())

const round = async (aId: string, aTitle: string, aRun: () => Promise<void>): Promise<void> => {
  if (!rounds.has(aId)) return
  say(`══ [${aId}] ${aTitle}`)
  try {
    await aRun()
  } catch (aError) {
    check(`[${aId}] раунд дошёл до конца`, false, String(aError))
  }
}

try {
  // ══ [1] ═══════════════════════════════════════════════════════════════════════════════════════
  await round("1", "правка из середины: график верен до конца файла в каждом режиме", async () => {
    // Правка точки 0:1 меняет отрезки 0–20 с из 40; хвост — последние 45 % холста (с 22-й секунды).
    const TAIL = 0.55
    const runs = new Map<string, { readonly path: string; readonly context: BrowserContext; before?: Shot; after?: Shot }>()
    for (const data of MODES) {
      const shift = freshShift()
      const path = await writeGnaural(`sst-${data}`, [
        [[10, 200 + shift, 4], [10, 200 + shift, 4], [10, 200 + shift, 4], [10, 200 + shift, 4]],
        [[10, 220 + shift, 6], [10, 220 + shift, 6], [10, 220 + shift, 6], [10, 220 + shift, 6]],
      ])
      const run = { path, context: await contextWith({ data }) } as { path: string; context: BrowserContext; before?: Shot; after?: Shot }
      runs.set(data, run)
      await inWindow(run.context, async (page) => {
        await preloadFixture(page, path)
        await settled(page, `[1] ${data}, до правки`)
        await openTrackEditor(page)
        run.before = await settled(page, `[1] ${data}, до правки, редактор открыт`)
        await editBaseFreq(page, "0:1", (200 + shift + 15.35).toFixed(2), "0:2")
        await waitUntil(async () => received.some((aText) => aText.includes('"patchedWindows"')), (aOk) => aOk, 60_000, 100)
        await trailQuiet()
        run.after = await settled(page, `[1] ${data}, после правки`)
      })
    }
    await sandbox.stop()
    sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
    for (const [data, run] of runs) {
      let fresh: Shot | undefined
      await inWindow(run.context, async (page) => {
        await preloadFixture(page, run.path)
        await settled(page, `[1] ${data}, после перезапуска`)
        await openTrackEditor(page)
        fresh = await settled(page, `[1] ${data}, после перезапуска, редактор открыт`)
      })
      await run.context.close()
      if (run.before === undefined || run.after === undefined || fresh === undefined) throw new Error("снимков нет")
      const premise = delta(run.before, fresh, TAIL)
      check(`[1] ${data}, предпосылка: честный пересчёт меняет конец графика`, premise.columns > 20, show(premise, fresh))
      const truth = delta(run.after, fresh)
      check(`[1] ${data}: после правки весь график — как после перезапуска (F-0168)`, truth.columns === 0, show(truth, fresh))
    }
  })

  // ══ [2] ═══════════════════════════════════════════════════════════════════════════════════════
  await round("2", "контроль: правка громкости остаётся местной", async () => {
    const shift = freshShift()
    // 12 отрезков по 10 с; правка точки 0:1 — отрезки 0–20 с из 120.
    const steady = (aBase: number, aBeat: number): Entry[] => Array.from({ length: 12 }, () => [10, aBase + shift, aBeat] as const)
    const path = await writeGnaural("sst-volume", [steady(200, 4), steady(220, 6)])
    const context = await contextWith({})
    await inWindow(context, async (page) => {
      await preloadFixture(page, path)
      await openTrackEditor(page)
      await settled(page, "[2] до правки")
      const [mark, sentMark] = [received.length, sent.length]
      const cell = page.locator('td[data-step-field="volL"][data-step-row="0:1"] input').first()
      await cell.fill("0.9")
      await cell.press("Enter")
      await page.locator('td[data-step-field="volL"][data-step-row="0:2"] input').first().click()
      const answer = await waitUntil(async () => received.slice(mark).find((aText) => aText.includes('"patchedWindows"')) ?? "", (aText) => aText !== "", 60_000, 100)
      await trailQuiet()
      await settled(page, "[2] после правки")
      const windows = answer.ok ? (JSON.parse(answer.value) as { patchedWindows: { startSec: number; endSec: number }[] }).patchedWindows : []
      const reach = Math.max(-1, ...windows.map((aWindow) => aWindow.endSec))
      check("[2] сервер назвал устаревшим только участок правки", reach > 15 && reach < 25, JSON.stringify(windows))
      const asked = sent.slice(sentMark).filter((aText) => aText.includes('"spectrogram:get-tile"'))
        .map((aText) => JSON.parse(aText) as { timeStartSec: number; timeEndSec: number })
      const latest = Math.max(-1, ...asked.map((aTile) => aTile.timeStartSec))
      check("[2] страница просит плитки только этого участка", asked.length > 0 && latest < 25, `плиток ${asked.length}, самая поздняя начинается на ${latest.toFixed(1)} с из 120`)
    })
    await context.close()
  })

  // ══ [3] ═══════════════════════════════════════════════════════════════════════════════════════
  await round("3", "файл отказался открыться: причина на экране", async () => {
    const bad = join(sandbox.filesDir, `sst-24bit-${runMark}.wav`)
    const good = join(sandbox.filesDir, `sst-good-${runMark}.wav`)
    await writeFile(bad, toneWav(2, 440, 24))
    await writeFile(good, toneWav(2, 440 + freshShift(), 16))
    const context = await contextWith({})
    const panelText = async (aPage: Page): Promise<string> => await aPage.locator(ACTIVE_PANEL_SELECTOR).first().innerText()
    await inWindow(context, async (page) => {
      await openFile(page, bad, "wav")
      const refused = await waitUntil(async () => received.find((aText) => aText.includes("24-bit")) ?? "", (aText) => aText !== "", 30_000, 100)
      check("[3] предпосылка: сервер прислал причину", refused.ok, refused.value.slice(0, 200))
      const shown = await waitUntil(async () => await refusals(page), (aTexts) => aTexts.length > 0, 10_000, 100)
      check("[3] WAV: причина на экране (F-0169)", shown.value.length === 1 && shown.value[0]!.startsWith(REFUSAL_START) && shown.value[0]!.includes("24-bit"), JSON.stringify(shown.value))
      check("[3] WAV: просьбы выбрать файл нет", !(await panelText(page)).includes(NO_FILE_HINT))
      await openFile(page, good, "wav")
      await settled(page, "[3] хороший WAV")
      check("[3] хороший WAV убрал отказ", (await refusals(page)).length === 0, JSON.stringify(await refusals(page)))
    })
    await context.close()

    // .gnaural: расписание показано, а звука (0,1 с) меньше окна анализа — отказ в рамках общих графиков.
    const short = await writeGnaural("sst-short", [[[0.1, 200 + freshShift(), 4]]])
    const long = await writeGnaural("sst-long-enough", [[[10, 200 + freshShift(), 4], [10, 210, 4]]])
    const wide = await contextWith({ window: 16384 })
    await wide.addInitScript(({ aKey }: { aKey: string }) => {
      const now = JSON.parse(localStorage.getItem(aKey) ?? "{}") as Record<string, unknown>
      localStorage.setItem(aKey, JSON.stringify({ ...now, window: 16384 }))
    }, { aKey: viewKey("spectrogram-settings") })
    await inWindow(wide, async (page) => {
      await openFile(page, short, "gnaural")
      const refused = await waitUntil(async () => received.find((aText) => aText.includes("audio too short")) ?? "", (aText) => aText !== "", 30_000, 100)
      check("[3] предпосылка: анализ короткого .gnaural отказал", refused.ok, refused.value.slice(0, 200))
      const shown = await waitUntil(async () => await refusals(page), (aTexts) => aTexts.length >= 2, 10_000, 100)
      check("[3] .gnaural: причина в рамках общей волны и общего спектра (F-0169)",
        shown.value.length === 2 && shown.value.every((aText) => aText.includes(REFUSAL_START) && aText.includes("audio too short")), JSON.stringify(shown.value))
      await page.screenshot({ path: join(import.meta.dirname, "..", "artifacts", "sst-refusal-gnaural.png") }).catch(() => undefined)
      await openFile(page, long, "gnaural")
      await settled(page, "[3] хороший .gnaural")
      check("[3] хороший .gnaural убрал отказ", (await refusals(page)).length === 0, JSON.stringify(await refusals(page)))
    })
    await wide.close()
  })

  // ══ [4] ═══════════════════════════════════════════════════════════════════════════════════════
  await round("4", "перебор файлов и две правки подряд: ложного отказа нет", async () => {
    const paths: string[] = []
    for (let k = 0; k < 4; k += 1) paths.push(await writeGnaural(`sst-quick-${k}`, [[[150, 200 + freshShift(), 4], [150, 210, 4], [150, 200, 4], [150, 205, 4]]]))
    const context = await contextWith({})
    await inWindow(context, async (page) => {
      // Следить — с первого своего файла: стартовый noname лежит вне папки, разрешённой песочнице, и отказ ему верен.
      await openFile(page, paths[0]!, "gnaural")
      await openTrackEditor(page)
      await settled(page, "[4] первый файл")
      await page.evaluate((aStart) => {
        const seen: string[] = []
        Object.assign(window, { __sstRefusals: seen })
        new MutationObserver(() => {
          for (const node of document.querySelectorAll<HTMLElement>("[data-graph-refusal]")) seen.push(node.innerText)
          if (document.body.innerText.includes(aStart)) seen.push("текст отказа")
        }).observe(document.body, { subtree: true, childList: true, characterData: true })
      }, REFUSAL_START.trim())
      for (const path of [...paths.slice(1), paths[0]!, paths[3]!]) {
        await openFile(page, path, "gnaural")
        await sleep(150)
      }
      await openTrackEditor(page)
      await settled(page, "[4] последний файл")
      await editBaseFreq(page, "0:1", "215.35", "0:2")
      await sleep(250)
      await editBaseFreq(page, "0:1", "221.7", "0:2")
      await trailQuiet()
      await settled(page, "[4] после двух правок подряд")
      // Чей отказ: запрос → файл. Отменённые открытия отвечают «open cancelled by client» — это не отказ файла.
      const opened = new Map(sent.filter((aText) => aText.includes('"spectrogram:open"'))
        .map((aText) => JSON.parse(aText) as { requestId: string; filePath: string }).map((aOpen) => [aOpen.requestId, aOpen.filePath]))
      for (const text of received.filter((aText) => aText.includes('"spectrogram:error"') && !aText.includes("open cancelled by client"))) {
        const reply = JSON.parse(text) as { requestId: string; error: string }
        info(`отказ сервера: «${reply.error}» на ${opened.get(reply.requestId) ?? reply.requestId}`)
      }
      const cancels = sent.filter((aText) => aText.includes('"spectrogram:cancel-open"')).length
      check("[4] предпосылка: открытия отменялись", cancels > 0, `отмен ${cancels}`)
      const seen = await page.evaluate(() => (window as unknown as { __sstRefusals: string[] }).__sstRefusals)
      check("[4] текст отказа не появлялся ни на миг (SST-D7)", seen.length === 0, JSON.stringify([...new Set(seen)].slice(0, 3)))
    })
    await context.close()
  })
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  await sleep(300)
  await removeOwnSandbox(sandboxDir, "spectrum-stale-tail-")
}
if (roundsArg !== undefined) finish("scenario-spectrum-stale-tail", `ЧАСТИЧНЫЙ ПРОГОН, раунды ${roundsArg}: замком не считается`)
info("полный прогон")
finish("scenario-spectrum-stale-tail", "после правки график верен до конца файла в каждом режиме, причина отказа видна, ложных отказов нет")
