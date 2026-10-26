// Жалоба владельца (2026-10-22): «если открыть файл и не дождавшись рендера волны и спектра быстро
// открыть второй файл, то перестаёт отображаться волна и спектр, хотя никаких ошибок при этом не
// отображается».
//
// Проба воспроизводит жест: открыть файл A (длинное расписание — рендер идёт секунды), и, не дожидаясь
// рендера, открыть файл B. Затем ждать до потолка, пока общие стопки «Волна»/«Спектр» не покажут B.
// Перед гонкой — КОНТРОЛЬ: отдельный файл открывается спокойно и обязан нарисоваться, иначе проба
// мерит не гонку, а сломанную сборку. Режим --chain — жест из следа владельца (Gnauralcity, 2026-10-22):
// три длинных файла подряд по клику в 0.3 с; мерится «слепое окно» — файл показан, а на месте графиков
// нет ни графика, ни часов, ни ошибки.
//
// «Нарисовано» мерится пикселями: число различных цветов в канвасе. Пустая рамка — фон и оси (единицы
// цветов), спектр с данными — сотни. Числа печатаются всегда, порог — лишь для итоговой строки.
//
// SWR1.2: `--last-sec=N` — последний файл цепочки короче остальных. Рендеры теперь идут параллельно, и при
// равной длине последний не может кончиться раньше первого; с коротким последним проба печатает момент
// «нарисован» в UTC — его сверяют со строкой «wav ОТРЕНДЕРЕН ЗАНОВО» первого файла в ui-diag.log.
//
// Запуск: node src/probe-quick-file-switch-graphs.ts [--headed] [--delays=0,150,400,1000] | --chain [--sec=5400] [--last-sec=60]
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const delaysArg = process.argv.find((aArg) => aArg.startsWith("--delays="))
const DELAYS = (delaysArg?.slice("--delays=".length) ?? "0,150,400,1000").split(",").map(Number)
const PORT = uitestPort(3391)
const secArg = process.argv.find((aArg) => aArg.startsWith("--sec="))
const SCHEDULE_SEC = Number(secArg?.slice("--sec=".length) ?? "1800")
const lastSecArg = process.argv.find((aArg) => aArg.startsWith("--last-sec="))
const LAST_SEC = lastSecArg === undefined ? SCHEDULE_SEC : Number(lastSecArg.slice("--last-sec=".length))
const chain = process.argv.includes("--chain")
const SETTLE_CEILING_MS = 60_000
const DRAWN_COLORS = 40
const noisy = (aText: string): boolean => aText.includes("willReadFrequently")

const say = (aText: string): void => console.log(aText)
let seed = 0
const scheduleXml = (aTitle: string, aSec = SCHEDULE_SEC): string => {
  seed += 1
  const half = Math.round(aSec / 2)
  const voices = [0, 1].map((aIndex) => `  <voice>
    <id>${aIndex}</id>
    <type>0</type>
    <description>${aTitle} v${aIndex}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="${half}" basefreq="${100 + seed * 7 + aIndex * 30}" beatfreq="${4 + aIndex}" volume_left="0.5" volume_right="0.5"/>
      <entry duration="${half}" basefreq="${130 + seed * 7 + aIndex * 30}" beatfreq="${6 + aIndex}" volume_left="0.5" volume_right="0.5"/>
    </entries>
  </voice>`).join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>${aTitle}</title>
  <author>uitest quick-switch probe</author>
  <schedule_description>quick switch probe</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
${voices}
</gnaural>
`
}

interface GraphState {
  readonly displayFilePath: string | null
  readonly waves: number
  readonly spectra: number
  readonly waveColors: number[]
  readonly spectrumColors: number[]
  readonly hourglasses: number
  readonly placeholders: number
  readonly spectrogramError: string | null
  readonly lastError: string | null
}

const graphState = async (aPage: Page): Promise<GraphState> =>
  await aPage.evaluate(() => {
    type Store = { displayFilePath: string | null; spectrogramError: string | null; lastError: string | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    const store = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")
    const colors = (aCanvas: HTMLCanvasElement): number => {
      const ctx = aCanvas.getContext("2d")
      if (ctx === null || aCanvas.width === 0 || aCanvas.height === 0) return -1
      const data = ctx.getImageData(0, 0, aCanvas.width, aCanvas.height).data
      const seen = new Set<number>()
      for (let i = 0; i < data.length; i += 16) seen.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)
      return seen.size
    }
    const waves = [...document.querySelectorAll<HTMLCanvasElement>(".waveform-view__canvas")]
    const spectra = [...document.querySelectorAll<HTMLCanvasElement>(".spectrogram-view__canvas")]
    return {
      displayFilePath: store?.displayFilePath ?? null,
      waves: waves.length,
      spectra: spectra.length,
      waveColors: waves.map(colors),
      spectrumColors: spectra.map(colors),
      hourglasses: document.querySelectorAll(".q-spinner-mat, .spectrogram-view svg.q-spinner").length,
      placeholders: document.querySelectorAll(".tracks-panel__graphs-loading").length,
      spectrogramError: store?.spectrogramError ?? null,
      lastError: store?.lastError ?? null,
    }
  })

const drawn = (aState: GraphState, aPath: string): boolean =>
  aState.displayFilePath === aPath &&
  aState.waves > 0 && aState.spectra > 0 &&
  aState.waveColors.every((aCount) => aCount >= 3) &&
  aState.spectrumColors.every((aCount) => aCount >= DRAWN_COLORS)

const brief = (aState: GraphState): string =>
  `file=${aState.displayFilePath?.split(/[\\/]/u).pop() ?? "null"} wave=${aState.waves}[${aState.waveColors.join(",")}] ` +
  `spec=${aState.spectra}[${aState.spectrumColors.join(",")}] spinners=${aState.hourglasses} placeholders=${aState.placeholders} ` +
  `specErr=${aState.spectrogramError ?? "-"} err=${aState.lastError ?? "-"}`

const select = async (aPage: Page, aPath: string): Promise<void> => {
  await aPage.evaluate((aP) => {
    type Store = { selectExternalPath(aPath: string, aKind: string): void }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.selectExternalPath(aP, "gnaural")
  }, aPath)
}

const waitDrawn = async (aPage: Page, aPath: string): Promise<{ ok: boolean; ms: number; state: GraphState }> => {
  const startedAt = Date.now()
  for (;;) {
    const state = await graphState(aPage)
    if (drawn(state, aPath)) return { ok: true, ms: Date.now() - startedAt, state }
    if (Date.now() - startedAt > SETTLE_CEILING_MS) return { ok: false, ms: Date.now() - startedAt, state }
    await new Promise((aResolve) => setTimeout(aResolve, 250))
  }
}

if (withdrawSandboxDirEnv()) say("[проба] снимаю HK_SANDBOX_DIR: проба пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `quick-switch-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
let failures = 0
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  page.on("console", (aMsg) => {
    if ((aMsg.type() === "error" || aMsg.type() === "warning") && !noisy(aMsg.text())) say(`    [console.${aMsg.type()}] ${aMsg.text().slice(0, 300)}`)
  })
  page.on("pageerror", (aError) => say(`    [pageerror] ${String(aError).slice(0, 300)}`))
  await page.goto(sandbox.appUrl, { waitUntil: "load" })

  const control = join(sandbox.filesDir, "qs-control.gnaural")
  await writeFile(control, scheduleXml("qs control"), "utf8")
  await preloadFixture(page, control)
  const base = await waitDrawn(page, control)
  say(`КОНТРОЛЬ спокойное открытие: ${base.ok ? "нарисовано" : "НЕ нарисовано"} за ${base.ms} мс — ${brief(base.state)}`)
  if (!base.ok) throw new Error("контроль не нарисовался — проба мерит не гонку")

  if (chain) {
    // Жест владельца из следа Gnauralcity 2026-10-22: несколько длинных файлов подряд, по клику в ~0.3 с.
    const files = ["a", "b", "c"].map((aName) => join(sandbox.filesDir, `qs-chain-${aName}.gnaural`))
    for (const [index, file] of files.entries()) {
      await writeFile(file, scheduleXml(`qs chain ${file.slice(-10)}`, index === files.length - 1 ? LAST_SEC : SCHEDULE_SEC), "utf8")
    }
    const startedAt = Date.now()
    for (const file of files) {
      await select(page, file)
      await new Promise((aResolve) => setTimeout(aResolve, 300))
    }
    const last = files[files.length - 1]!
    let prev = ""
    // «Слепое окно» — жалоба владельца дословно: ни графика, ни часов, ни ошибки, а файл уже показан.
    let blindMs = 0
    let blindSince: number | null = null
    for (;;) {
      const state = await graphState(page)
      const line = brief(state)
      if (line.replace(/\[[\d,-]*\]/gu, "") !== prev.replace(/\[[\d,-]*\]/gu, "")) say(`    +${Date.now() - startedAt} мс: ${line}`)
      prev = line
      const blind = state.displayFilePath === last && state.waves === 0 && state.spectra === 0 && state.placeholders === 0 &&
        state.spectrogramError === null && state.lastError === null
      if (blind && blindSince === null) blindSince = Date.now()
      if (!blind && blindSince !== null) { blindMs += Date.now() - blindSince; blindSince = null }
      if (drawn(state, last)) {
        say(`    последний файл нарисован через ${Date.now() - startedAt} мс (${new Date().toISOString()}); слепое окно (ни графика, ни часов, ни ошибки) — ${blindMs} мс`)
        if (blindMs > 1000) failures += 1
        say(`${blindMs > 1000 ? "НЕ ПРОШЛО" : "ПРОШЛО "}  цепочка: слепого окна ${blindMs > 1000 ? "быть не должно" : "нет"}`)
        break
      }
      if (Date.now() - startedAt > SETTLE_CEILING_MS * 3) { failures += 1; say("НЕ ПРОШЛО  цепочка: последний файл так и не нарисован"); break }
      await new Promise((aResolve) => setTimeout(aResolve, 500))
    }
  }
  for (const delay of chain ? [] : DELAYS) {
    const a = join(sandbox.filesDir, `qs-a-${delay}.gnaural`)
    const b = join(sandbox.filesDir, `qs-b-${delay}.gnaural`)
    await writeFile(a, scheduleXml(`qs A ${delay}`), "utf8")
    await writeFile(b, scheduleXml(`qs B ${delay}`), "utf8")
    await select(page, a)
    await new Promise((aResolve) => setTimeout(aResolve, delay))
    const mid = await graphState(page)
    await select(page, b)
    const res = await waitDrawn(page, b)
    say(`${res.ok ? "ПРОШЛО " : "НЕ ПРОШЛО"}  A→B через ${delay} мс: ${res.ok ? `B нарисован за ${res.ms} мс` : `за ${res.ms} мс B не нарисован`}`)
    say(`    в момент выбора B: ${brief(mid)}`)
    say(`    итог: ${brief(res.state)}`)
    if (!res.ok) {
      failures += 1
      await page.screenshot({ path: join(sandboxDir, `quick-switch-${delay}.png`) })
      say(`    снимок: ${join(sandboxDir, `quick-switch-${delay}.png`)}`)
    }
  }
} finally {
  await browser.close()
  await sandbox.stop()
  say(`журнал сервера: ${sandbox.serverLogPath}`)
}
say(failures === 0 ? "ИТОГ: гонка не воспроизведена" : `ИТОГ: воспроизведено в ${failures} из ${chain ? 1 : DELAYS.length} случаев`)
process.exit(failures === 0 ? 0 : 1)
