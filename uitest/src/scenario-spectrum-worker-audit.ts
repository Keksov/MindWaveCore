// spectrumcore-audit-fixes SCA3.1 (F-0163…F-0166; SCA-D2…SCA-D9) — ЗАМОК четырёх дефектов воркера спектра через экран.
//
// Что было сломано (аудит SpectrumCore 2026-12-24):
//   F-0163: значения режима pitch считались на весь файл при открытии, и правка точки до графика не доходила;
//   F-0164: путь файла читался в кодовой странице системы — WAV и FLAC с русским именем спектра не показывали;
//   F-0165: в режиме reassign частота исправлялась только для трёх окон, у остальных картинка была как без него;
//   F-0166: WAV, который воркер отверг, оставался занят, пока жив воркер: ни переименовать, ни заменить.
//
// Раунды:
//   [1] pitch: правка несущей проходит ЗАПЛАТКОЙ (строка следа — предпосылка), график заметно меняется и совпадает с
//       графиком того же файла после перезапуска сервера — честным пересчётом. Правится ПОСЛЕДНЯЯ точка: правка из
//       середины сдвигает фазу всего звука после себя, а страница перезапрашивает только участок правки (IR-D14: модуль
//       спектра от фазы не зависит); у pitch хвост от фазы немного зависит и отличался бы от пересчёта — это решает
//       сервер, а не воркер, и сюда не входит;
//   [2] WAV и FLAC в папке с русским именем: спектр нарисован, сообщения об ошибке нет;
//   [3] тон в WAV, окно bharris: линия в reassign не толще половины линии обычного режима;
//   [4] 24-битный WAV: воркер отказал и назвал причину (ответ сервера странице), файл на диске переименовывается, а
//       воркер сервера песочницы жив. На экране причины сейчас нет — остаётся «Выберите аудиофайл».
//
// Мера [1] — как у T-45 и T-153: пиксели канвы, по ВЕЛИЧИНЕ расхождения (порог видимости 8/255), а не побайтно.
// Параметры спектра кладутся в хранилище окна до его открытия (ключ «Параметров» общего спектра); жест смены
// параметров держит T-153. На воркере до SCA1.1…SCA1.4 (копия exe через SPECTRUMCORE_WORKER_EXE) красны все четыре.
//
// Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui. Звук не запускается.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-spectrum-worker-audit.ts [--headed] [--rounds=1,2,3,4]
// (часть раундов — для разбора; замком считается только полный прогон, и частичный в конце так и называется).
import { spawnSync } from "node:child_process"
import { copyFile, mkdir, rename, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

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
const PORT = uitestPort(3485)
const roundsArg = process.argv.find((aArg) => aArg.startsWith("--rounds="))?.slice("--rounds=".length)
const rounds = new Set((roundsArg ?? "1,2,3,4").split(","))
const WORKER_NAME = "SpectrumCoreFftwWorkerProbe.exe"
const RATE = 44100
const VISIBLE_DELTA = 8
const CANVAS = `${ACTIVE_PANEL_SELECTOR} canvas.spectrogram-view__canvas`
const SPECTRUM_FIXTURES = resolve(import.meta.dirname, "..", "..", "..", "SpectrumCore", "tests", "fixtures")

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const workerExe = process.env.SPECTRUMCORE_WORKER_EXE ?? ""
say(`[сценарий] воркер: ${workerExe === "" ? "по умолчанию (вшитая копия хоста)" : `SPECTRUMCORE_WORKER_EXE=${workerExe}`}`)
const runMark = newRunMark()
const sandboxDir = join(tmpdir(), "mindwave-uitest", `spectrum-worker-audit-${Date.now()}-${process.pid}`)
let sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const trail = await startTrail()
const browser = await chromium.launch({ headless: !headed })

// ── файлы ───────────────────────────────────────────────────────────────────────────────────────

/** Моно-WAV с тоном; aBits = 24 — заголовок и данные 24-битные, их воркер не читает. */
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
    const value = 0.5 * Math.sin((2 * Math.PI * aHz * k) / RATE)
    out.writeIntLE(Math.round(value * (2 ** (aBits - 1) - 1)), 44 + k * size, size)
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

/** Что сервер прислал странице по ws, кроме плиток (их тексты — мегабайты). */
let received: string[] = []
const inWindow = async (aContext: BrowserContext, aRun: (aPage: Page) => Promise<void>): Promise<void> => {
  received = []
  const win = await openAppWindow(browser, sandbox, {
    context: aContext,
    beforeGoto: (aPage) => aPage.on("websocket", (aSocket) => aSocket.on("framereceived", (aFrame) => {
      const text = String(aFrame.payload)
      if (text.length < 4000) received.push(text)
    })),
  })
  try {
    await aRun(win.page)
    check("ошибок страницы нет", win.errors.length === 0, win.errors.slice(0, 3).join(" | "))
  } finally {
    await win.page.close().catch(() => undefined)
  }
}

/** Открыть WAV или FLAC — той же точкой, что диалог открытия (selectExternalPath). */
const openAudio = async (aPage: Page, aPath: string, aKind: "wav" | "flac"): Promise<void> => {
  const opened = await waitUntil(
    async () => await aPage.evaluate(({ path, kind }) => {
      type AudioStore = { selectExternalPath(aP: string, aKind: string): void; displayFilePath: string | null }
      const app = (document.querySelector("#q-app") as { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, AudioStore> } } } } } | null)?.__vue_app__
      const store = app?.config.globalProperties.$pinia?._s.get("audio")
      if (store === undefined) return false
      if (store.displayFilePath !== path) store.selectExternalPath(path, kind)
      return store.displayFilePath === path
    }, { path: aPath, kind: aKind }),
    (aOk) => aOk, 30_000, 200)
  if (!opened.ok) throw new Error(`файл не открылся в редакторе: ${aPath}`)
}

const errorText = async (aPage: Page): Promise<string> =>
  (await aPage.locator(`${ACTIVE_PANEL_SELECTOR} .spectrogram-view__error`).allInnerTexts()).map((aText) => aText.trim()).join(" | ")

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
  }, (aSame) => aSame >= 3, 60_000, 500)
  check(`${aWhat}: спектр нарисован`, done.ok, `канва ${last.width}×${last.height}, ошибка на графике: «${await errorText(aPage)}»`)
  return last
}

interface Delta { readonly columns: number; readonly max: number }
/** Насколько картинки различаются: столбцов с видимым расхождением и наибольшее расхождение. */
const delta = (aLeft: Shot, aRight: Shot): Delta => {
  if (aLeft.width !== aRight.width || aLeft.height !== aRight.height) return { columns: Number.NaN, max: Number.NaN }
  const columns = new Set<number>()
  let max = 0
  for (let i = 0; i < aLeft.pixels.length; i += 1) {
    if (i % 4 === 3) continue
    const d = Math.abs(aLeft.pixels[i]! - aRight.pixels[i]!)
    if (d > max) max = d
    if (d >= VISIBLE_DELTA) columns.add((i >> 2) % aLeft.width)
  }
  return { columns: columns.size, max }
}
const show = (aDelta: Delta, aShot: Shot): string => `заметно иных столбцов ${aDelta.columns} из ${aShot.width}, наибольшее ${aDelta.max}/255`

/** Толщина линии тона в строках: в столбце — строки ярче середины между его самой тёмной и самой яркой; медиана. */
const lineThickness = (aShot: Shot): number => {
  const counts: number[] = []
  for (let x = Math.floor(aShot.width * 0.3); x < aShot.width * 0.7; x += 1) {
    const light: number[] = []
    for (let y = 0; y < aShot.height; y += 1) {
      const at = (y * aShot.width + x) * 4
      light.push(aShot.pixels[at]! + aShot.pixels[at + 1]! + aShot.pixels[at + 2]!)
    }
    const middle = (Math.min(...light) + Math.max(...light)) / 2
    counts.push(light.filter((aValue) => aValue > middle).length)
  }
  counts.sort((a, b) => a - b)
  return counts[counts.length >> 1] ?? 0
}

/** Живые воркеры спектра сервера ЭТОЙ песочницы (его прямые потомки). */
const ownWorkers = (): number[] => {
  const result = spawnSync("powershell", ["-NoProfile", "-Command",
    `Get-CimInstance Win32_Process -Filter "Name='${WORKER_NAME}' and ParentProcessId=${sandbox.pid ?? -1}" | ForEach-Object { $_.ProcessId }`],
  { encoding: "utf8" })
  return result.stdout.split(/\s+/u).filter((aText) => aText !== "").map(Number)
}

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
  await round("1", "pitch: правка видна сразу и совпадает с честным пересчётом", async () => {
    const stem = `sca-pitch-${runMark}`
    const path = join(sandbox.filesDir, `${stem}.gnaural`)
    const shift = Math.round(Math.random() * 500) / 100 // свой рендер, не из кэша
    await writeFile(path, gnauralXml(stem, [{ name: stem, entries: [[10, 200 + shift, 4], [10, 200 + shift, 4], [10, 200 + shift, 4]] }]), "utf8")
    const context = await contextWith({ data: "pitch" })
    let before: Shot | undefined
    let after: Shot | undefined
    await inWindow(context, async (page) => {
      await preloadFixture(page, path)
      before = await settled(page, "[1] до правки")
      await openTrackEditor(page)
      before = await settled(page, "[1] до правки, редактор открыт")
      await trail.pump()
      const mark = trail.mark()
      await editBaseFreq(page, "0:2", String(330 + shift), "0:1")
      const patched = await waitUntil(async () => { await trail.pump(); return trail.since(mark, /server \| patch solo=\S+ .*ranges=/u).length }, (aN) => aN >= 1, 60_000, 100)
      check("[1] предпосылка: правка прошла заплаткой", patched.ok, `строк «patch … ranges=» ${patched.value}`)
      const quiet = { at: Date.now(), lines: trail.mark() }
      await waitUntil(async () => {
        await trail.pump()
        if (trail.mark() !== quiet.lines) { quiet.lines = trail.mark(); quiet.at = Date.now() }
        return Date.now() - quiet.at
      }, (aMs) => aMs >= 3000, 60_000, 200)
      after = await settled(page, "[1] после правки")
    })
    await sandbox.stop()
    sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
    let fresh: Shot | undefined
    await inWindow(context, async (page) => {
      await preloadFixture(page, path)
      await settled(page, "[1] после перезапуска")
      await openTrackEditor(page)
      fresh = await settled(page, "[1] после перезапуска, редактор открыт")
    })
    await context.close()
    if (before === undefined || after === undefined || fresh === undefined) throw new Error("снимков нет")
    const premise = delta(before, fresh)
    check("[1] предпосылка: честный пересчёт заметно отличается от картинки до правки", premise.columns > 0, show(premise, fresh))
    const changed = delta(before, after)
    check("[1] после правки график pitch изменился (F-0163)", changed.columns > 0, show(changed, after))
    const truth = delta(after, fresh)
    check("[1] и совпал с графиком после перезапуска (F-0163)", truth.columns === 0, show(truth, fresh))
  })

  // ══ [2] ═══════════════════════════════════════════════════════════════════════════════════════
  await round("2", "WAV и FLAC в папке с русским именем", async () => {
    const folder = join(sandbox.filesDir, "Моя музыка")
    await mkdir(folder, { recursive: true })
    const context = await contextWith({})
    for (const kind of ["wav", "flac"] as const) {
      const path = join(folder, `Тихий звук ${runMark}.${kind}`)
      await copyFile(join(SPECTRUM_FIXTURES, `sine440_1s_mono_44k.${kind}`), path)
      await inWindow(context, async (page) => {
        await openAudio(page, path, kind)
        const outcome = await waitUntil(async () => await errorText(page) !== "" || await frameDrawn(page), (aOk) => aOk, 30_000, 200)
        check(`[2] ${kind}: спектр нарисован, ошибки нет (F-0164)`, outcome.ok && await errorText(page) === "" && await frameDrawn(page),
          `ошибка на графике: «${await errorText(page)}»`)
      })
    }
    await context.close()
  })

  // ══ [3] ═══════════════════════════════════════════════════════════════════════════════════════
  await round("3", "reassign с окном bharris: линия тона тоньше", async () => {
    const path = join(sandbox.filesDir, `sca-tone-${runMark}.wav`)
    await writeFile(path, toneWav(4, (100.3 * RATE) / 2048, 16))
    const view = { winFunc: "bharris", fscale: "lin", startHz: 1500, stopHz: 2800, zeroPaddingFactor: 1 }
    const lines = new Map<string, number>()
    for (const data of ["magnitude", "reassign"]) {
      const context = await contextWith({ ...view, data })
      await inWindow(context, async (page) => {
        await openAudio(page, path, "wav")
        const shot = await settled(page, `[3] ${data}`)
        lines.set(data, lineThickness(shot))
        info(`${data}: линия ${lines.get(data)} строк из ${shot.height}`)
      })
      await context.close()
    }
    const plain = lines.get("magnitude") ?? 0
    const reassigned = lines.get("reassign") ?? 0
    check("[3] предпосылка: в обычном режиме линия видна и заметно толще строки", plain >= 6, `${plain} строк`)
    check("[3] в reassign линия не толще половины обычной (F-0165)", reassigned > 0 && reassigned <= plain / 2, `${plain} → ${reassigned} строк`)
  })

  // ══ [4] ═══════════════════════════════════════════════════════════════════════════════════════
  await round("4", "24-битный WAV: причина названа, файл свободен", async () => {
    const path = join(sandbox.filesDir, `sca-24bit-${runMark}.wav`)
    await writeFile(path, toneWav(2, 440, 24))
    const context = await contextWith({})
    await inWindow(context, async (page) => {
      await openAudio(page, path, "wav")
      const refused = await waitUntil(async () => received.find((aText) => aText.includes("24-bit")) ?? "", (aText) => aText !== "", 30_000, 200)
      check("[4] предпосылка: воркер отказал и назвал причину", refused.ok, refused.value.slice(0, 200))
      let code = ""
      const freed = await waitUntil(async () => {
        try {
          await rename(path, `${path}.moved`)
          await rename(`${path}.moved`, path)
          return true
        } catch (aError) {
          code = String((aError as NodeJS.ErrnoException).code)
          return false
        }
      }, (aOk) => aOk, 10_000, 250)
      const workers = ownWorkers()
      check("[4] предпосылка: воркер сервера песочницы жив", workers.length > 0, `PID ${workers.join(", ")}`)
      check("[4] файл переименовывается при живом воркере (F-0166)", freed.ok, freed.ok ? `через ${freed.ms} мс` : `отказ ${code}`)
    })
    await context.close()
  })
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  await sleep(300)
  await removeOwnSandbox(sandboxDir, "spectrum-worker-audit-")
}
if (roundsArg !== undefined) finish("scenario-spectrum-worker-audit", `ЧАСТИЧНЫЙ ПРОГОН, раунды ${roundsArg}: замком не считается`)
finish("scenario-spectrum-worker-audit", "правка видна в pitch, русские имена открываются, reassign работает с bharris, отвергнутый файл свободен")
