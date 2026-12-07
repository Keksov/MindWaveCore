// Замок F-0139 (план docs/engine-pcm-memory, шаг EPM3.1, гвард QA-I116): процесс рендера Gnaural.exe не держит в частной
// памяти копий звука PCM-голосов — звучащие WAV он читает через отображение в память (EPM-D1), заглушённые в рендере в
// файл не грузит вовсе (EPM-D4).
//
// Находка (ZAC3.1, попытка 7, 2026-12-07): 13 одновременных Gnaural.exe по 172–221 МБ — каждый рендер (полный, кусок,
// набор «соло») распаковывал все 30 WAV ForestMeditation в свою частную копию (174,8 МБ упакованных), даже когда ни один
// PCM-голос в этом рендере не звучал.
//
// Мера — то, что процесс рендера сказал о себе (EPM-D6): строка следа единого пропуска в ui-diag.log
// `render завершён файл=ForestMeditation.gnaural … peakPrivateMB=<пик частной памяти, МиБ> pcm=mapped:N,copied:K,skipped:M`
// (EPM2.1). Опрос снаружи короткие процессы пропускает, поэтому чужой меры здесь нет.
//
// Пороги — из определения QA-I116 («ни одной копии звука голоса»), не подобраны: упакованная копия голоса у прежнего
// загрузчика — кадров × 4 байта (стерео и моно одинаково: L и R в одном Integer), кадры — из заголовка WAV ЭТОЙ песочницы.
//   [0] контроль: копия Forest загружена (PCM-голосов 30 — иначе набор «без PCM» ничего не мерит); рендеры прошли и каждый
//       сказал о себе (строки «render завершён» с полями): полный микс, набор соло голоса 0 (без PCM), набор одного
//       PCM-голоса, кусок после правки его точки;
//   [1] рендеры, где звучат PCM-голоса (mapped+copied > 0: микс, набор PCM-голоса, кусок), — пик минус пик набора без PCM
//       меньше упакованной копии САМОГО МАЛЕНЬКОГО WAV Forest (одна копия любого голоса уже больше);
//   [2] пик набора без PCM меньше суммы упакованных копий заглушённых в нём WAV (все 30);
//   [3] счёт набора без PCM — mapped 0, copied 0, skipped 30;
//   [4] графики нарисованы (общий спектр и обе дорожки), ошибок страницы нет.
// Красный — exe до EPM1.1 (копия через GNAURAL_EXE, не checkout): строки итогов у него нет вовсе, поля следа пусты —
// [0] «каждый процесс сказал о себе» и [1]–[3] падают (его пик снаружи был 221 МБ ≥ 174,8, триаж F-0139). На exe EPM1.1
// без EPM1.2 (отображение есть, заглушённые грузятся) каждый рендер — mapped 30, skipped 0: набора без PCM по счёту нет,
// и [1]–[3] падают с «строки нет». Метки следа у полного рендера и набора одинаковы (файл), поэтому вид рендера
// определяется по счёту звучащих голосов; кусок — по метке «кусок». Строка `pid=—` — WAV, собранный из прошлого рендера
// и куска без процесса (IR8.3): сказать о себе некому, в [0] не считается.
//
// Раскладка: байтовая копия папки Forest (pcm-clip-kit); две дорожки с графиком-спектром своего набора (soloMode
// «spectrum», запись тем же маршрутом, каким её пишет клиент): голос 0 (бинауральный) и один PCM-голос. Открытие файла
// рендерит общий микс и оба набора; правка громкости средней точки PCM-голоса в редакторе трека — кусок (микс и набор).
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-engine-pcm-memory.ts [--headed]
import { execFileSync } from "node:child_process"
import { open, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, isAbsolute, join } from "node:path"

import { chromium, type Page } from "playwright"

import { PCM_TYPE_INDEX, firstOpen, forestSandbox, openForest, putSection, type ScheduleVoice } from "./pcm-clip-kit.ts"
import { uiDiagTrail } from "./sandbox.ts"
import { createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3475)
const NO_PCM_VOICE_ID = 0
const FOREST_PCM_VOICES = 30
const DRAWN_COLORS = 40
const OPEN_CEILING_MS = 600_000
const EDIT_CEILING_MS = 300_000
const POLL_MS = 1_000
const MIB = 1024 * 1024
const MiB = (aBytes: number): string => (aBytes / MIB).toFixed(2)
/** Поле следа — МиБ с одной цифрой: значение известно с точностью ±0,05 МиБ. */
const TRACE_HALF_STEP = 0.05 * MIB

const say = (aText: string): void => console.log(aText)
let failures = 0
const check = (aOk: boolean, aWhat: string): void => {
  if (!aOk) failures += 1
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aWhat}`)
}
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

// ---- WAV песочницы: упакованная копия прежнего загрузчика ----

/** Байты упакованной копии голоса у загрузчика до EPM1.1: кадров × 4 (FpcmData: array of Integer, L и R в одном). */
const packedCopyBytes = async (aPath: string): Promise<number> => {
  const handle = await open(aPath, "r")
  try {
    const head = Buffer.alloc(4096)
    const { bytesRead } = await handle.read(head, 0, head.length, 0)
    if (head.toString("ascii", 0, 4) !== "RIFF" || head.toString("ascii", 8, 12) !== "WAVE") throw new Error(`${aPath}: не WAV`)
    let at = 12
    let channels = 0
    let rate = 0
    let bits = 0
    while (at + 8 <= bytesRead) {
      const id = head.toString("ascii", at, at + 4)
      const size = head.readUInt32LE(at + 4)
      if (id === "fmt ") {
        channels = head.readUInt16LE(at + 10)
        rate = head.readUInt32LE(at + 12)
        bits = head.readUInt16LE(at + 22)
      }
      if (id === "data") {
        if (bits !== 16 || channels < 1 || channels > 2 || rate !== 44_100) {
          throw new Error(`${aPath}: ожидался 16 бит, 1–2 канала, 44 100 Гц, а ${bits} бит, ${channels} кан., ${rate} Гц`)
        }
        return Math.floor(size / (channels * 2)) * 4
      }
      at += 8 + size + (size % 2)
    }
    throw new Error(`${aPath}: чанк data не найден в первых ${bytesRead} байтах`)
  } finally {
    await handle.close()
  }
}

/** PCM-голоса файла расписания (id → путь WAV), из самого файла песочницы — как их читает движок. */
const pcmVoiceFiles = async (aSchedulePath: string): Promise<Map<number, string>> => {
  const xml = await readFile(aSchedulePath, "utf8")
  const out = new Map<number, string>()
  for (const match of xml.matchAll(/<voice>([\s\S]*?)<\/voice>/gu)) {
    const body = match[1] ?? ""
    const tag = (aName: string): string | undefined => new RegExp(`<${aName}>([\\s\\S]*?)</${aName}>`, "u").exec(body)?.[1]
    if (tag("type") !== String(PCM_TYPE_INDEX)) continue
    const description = tag("description") ?? ""
    out.set(Number(tag("id")), isAbsolute(description) ? description : join(dirname(aSchedulePath), description))
  }
  return out
}

// ---- след ----

interface RenderEnd {
  readonly line: string
  readonly label: string
  readonly peakBytes: number | null
  readonly mapped: number
  readonly copied: number
  readonly skipped: number
  readonly hasFields: boolean
  /** Процесса не было (`pid=—`): WAV собран из прошлого рендера и куска (IR8.3) — сказать о себе некому. */
  readonly noProcess: boolean
}
const END_RE = /server \| render завершён файл=(.+?) pid=(\S+) ms=\d+(?: peakPrivateMB=(\d+\.\d))?(?: pcm=mapped:(\d+),copied:(\d+),skipped:(\d+))?\s*$/u
const parseEnd = (aLine: string): RenderEnd | null => {
  const match = END_RE.exec(aLine)
  if (match === null) return null
  return {
    line: aLine.replace(/^.* server \| /u, ""),
    label: match[1] ?? "",
    peakBytes: match[3] === undefined ? null : Number(match[3]) * MIB,
    mapped: Number(match[4] ?? 0),
    copied: Number(match[5] ?? 0),
    skipped: Number(match[6] ?? 0),
    hasFields: match[4] !== undefined,
    noProcess: match[2] === "—",
  }
}
const sounding = (aEnd: RenderEnd): number => aEnd.mapped + aEnd.copied
const isChunk = (aEnd: RenderEnd): boolean => aEnd.label.includes(" кусок ")

const trailCursor = createUiDiagCursor(uiDiagTrail)
const lines: string[] = []
const pumpTrail = async (): Promise<string[]> => {
  const fresh = (await trailCursor.take()).filter((aLine) => aLine.includes(" server | "))
  lines.push(...fresh)
  return fresh
}
const ourEnds = (aFrom = 0): RenderEnd[] =>
  lines
    .slice(aFrom)
    .map(parseEnd)
    .filter((aEnd): aEnd is RenderEnd => aEnd !== null && aEnd.label.startsWith("ForestMeditation.gnaural"))

// ---- страница ----

interface GraphState {
  /** Ключ — номер дорожки графика-соло или «mix» для общего спектра; значение — число цветов холстов (-1 — пустой). */
  readonly colors: Record<string, number[]>
}
const graphState = async (aPage: Page): Promise<GraphState> =>
  await aPage.evaluate(() => {
    const colors = (aCanvas: HTMLCanvasElement): number => {
      const ctx = aCanvas.getContext("2d")
      if (ctx === null || aCanvas.width === 0 || aCanvas.height === 0) return -1
      const data = ctx.getImageData(0, 0, aCanvas.width, aCanvas.height).data
      const seen = new Set<number>()
      for (let i = 0; i < data.length; i += 16) seen.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)
      return seen.size
    }
    const out: Record<string, number[]> = {}
    for (const canvas of document.querySelectorAll<HTMLCanvasElement>(".spectrogram-view__canvas")) {
      const key = canvas.closest<HTMLElement>("[data-graph-lane]")?.dataset.graphLane ?? "mix"
      ;(out[key] ??= []).push(colors(canvas))
    }
    return { colors: out }
  })
const drawn = (aState: GraphState, aKeys: readonly string[]): boolean =>
  aKeys.every((aKey) => (aState.colors[aKey] ?? []).length > 0 && aState.colors[aKey]!.every((aCount) => aCount >= DRAWN_COLORS))
const showState = (aState: GraphState): string => Object.entries(aState.colors).map(([aKey, aList]) => `${aKey}:${aList.join("/")}`).join(" ")

/** Gnaural.exe, чья командная строка содержит метку песочницы (рабочие копии расписаний лежат в ней). */
const sandboxRenders = (aMark: string): number => {
  const script =
    `@(Get-CimInstance Win32_Process -Filter "Name='Gnaural.exe'" | Where-Object { $_.CommandLine -like '*${aMark}*' }).Count`
  return Number(execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8" }).trim())
}

const pageErrors: string[] = []

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const exe = process.env.GNAURAL_EXE ?? ""
say(`[сценарий] движок: ${exe === "" ? "по умолчанию (GnauralCore/cli/build/x64/Gnaural.exe)" : `GNAURAL_EXE=${exe}`}`)
const sandboxDir = join(tmpdir(), "mindwave-uitest", `engine-pcm-memory-${Date.now()}-${process.pid}`)
const sandboxMark = basename(sandboxDir)
await trailCursor.take() // отметка: дальше — только строки этого прогона (ui-diag.log общий с хостом)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })
try {
  // ---- пороги из заголовков WAV песочницы ----
  const files = await pcmVoiceFiles(fixture)
  const packed = new Map<number, number>()
  for (const [voiceId, path] of files) packed.set(voiceId, await packedCopyBytes(path))
  const smallest = Math.min(...packed.values())
  const smallestVoice = [...packed].find(([, bytes]) => bytes === smallest)?.[0]
  const mutedInNoPcmSet = [...packed.values()].reduce((aSum, aBytes) => aSum + aBytes, 0) // в наборе {0} заглушены все PCM
  say(`    пороги: самый маленький WAV — голос ${smallestVoice} (${basename(files.get(smallestVoice ?? -1) ?? "?")}), ` +
    `копия ${MiB(smallest)} МиБ; сумма копий ${packed.size} PCM-голосов ${MiB(mutedInNoPcmSet)} МиБ`)

  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  const pcmVoices = voices.filter((aVoice) => aVoice.typeIndex === PCM_TYPE_INDEX)
  check(
    pcmVoices.length === FOREST_PCM_VOICES && packed.size === FOREST_PCM_VOICES && voices[NO_PCM_VOICE_ID]?.typeIndex !== PCM_TYPE_INDEX,
    `[0] копия Forest загружена: голосов ${voices.length}, PCM ${pcmVoices.length} (в файле ${packed.size}), голос ${NO_PCM_VOICE_ID} не PCM`,
  )
  // PCM-голос с самым большим WAV — его копия у прежнего загрузчика заметнее всех; у него нужна средняя точка.
  const withMiddle = pcmVoices.filter((aVoice: ScheduleVoice) => aVoice.entries.length >= 3)
  const pcmVoice = withMiddle.reduce<ScheduleVoice | null>(
    (aBest, aVoice) => (aBest === null || (packed.get(aVoice.id) ?? 0) > (packed.get(aBest.id) ?? 0) ? aVoice : aBest), null)
  if (pcmVoice === null) throw new Error("нет PCM-голоса с тремя точками — правку средней точки не сделать")
  say(`    PCM-голос набора: ${pcmVoice.id} (${basename(files.get(pcmVoice.id) ?? "?")}, копия ${MiB(packed.get(pcmVoice.id) ?? 0)} МиБ, точек ${pcmVoice.entries.length})`)

  const lanes = [NO_PCM_VOICE_ID, pcmVoice.id].map((aVoiceId, aIndex) => ({
    id: aIndex + 1, voiceIds: [aVoiceId], mode: "base", modes: ["base"], modeHeights: { base: 70 }, hidden: false, soloMode: "spectrum",
  }))
  check((await putSection(sandbox, projectId, "gtrackLanes", { lanes })) === 200,
    `[0] раскладка: дорожка 1 — голос ${NO_PCM_VOICE_ID} (без PCM), дорожка 2 — голос ${pcmVoice.id}, обе с графиком-спектром набора`)

  // ---- открытие: микс и оба набора ----
  const page = await openForest(browser, sandbox, fixture, async (aPage) => {
    aPage.on("pageerror", (aError) => {
      pageErrors.push(String(aError).slice(0, 300))
      say(`    [pageerror] ${String(aError).slice(0, 300)}`)
    })
  })
  await page.setViewportSize({ width: 1600, height: 2000 })
  const keys = ["1", "2", "mix"]
  const openStart = Date.now()
  let state = await graphState(page)
  while ((!drawn(state, keys) || sandboxRenders(sandboxMark) > 0) && Date.now() - openStart < OPEN_CEILING_MS) {
    await pumpTrail()
    await sleep(POLL_MS)
    state = await graphState(page)
  }
  await pumpTrail()
  check(drawn(state, keys), `[4] графики нарисованы после открытия (${Date.now() - openStart} мс) — ${showState(state)}`)

  // ---- правка средней точки PCM-голоса: кусок ----
  // Редактор трека — один на панель и открывается кнопкой на полосе ДОРОЖКИ (TE-D2): дорожка 2 — PCM-голос.
  const editFrom = lines.length
  await page.locator('[data-gtrack-lane-bar="2"] button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  const row = Math.floor(pcmVoice.entries.length / 2)
  const cell = page.locator(`td[data-step-field="volL"][data-step-row="${pcmVoice.id}:${row}"] input`).first()
  await cell.waitFor({ timeout: 20_000 })
  await cell.scrollIntoViewIfNeeded({ timeout: 20_000 })
  const was = await cell.inputValue()
  // Слышная правка, всегда ≠ прежнему (пустая правка куска не даст); кэш у песочницы свой, свежий на каждый прогон.
  const next = String(Math.round((Number(was) >= 0.5 ? Number(was) - 0.1 : Number(was) + 0.1) * 1000) / 1000)
  await cell.fill(next)
  await cell.press("Enter")
  await page.locator(`td[data-step-field="volL"][data-step-row="${pcmVoice.id}:${row + 1}"] input`).first().click()
  say(`    правка: голос ${pcmVoice.id}, точка ${row}, громкость L ${was} → ${next}`)
  const editStart = Date.now()
  const chunkEnds = (): RenderEnd[] => ourEnds(editFrom).filter(isChunk)
  while (Date.now() - editStart < EDIT_CEILING_MS) {
    await pumpTrail()
    if (chunkEnds().length > 0 && sandboxRenders(sandboxMark) === 0) break
    await sleep(POLL_MS)
  }
  await sleep(2_000)
  await pumpTrail()
  state = await graphState(page)
  check(drawn(state, keys) && pageErrors.length === 0, `[4] графики нарисованы после правки — ${showState(state)}; ошибок страницы ${pageErrors.length}`)

  // ---- вердикт по следу ----
  const ends = ourEnds()
  for (const end of ends) say(`    ${end.line.slice(0, 220)}`)
  const processEnds = ends.filter((aEnd) => !aEnd.noProcess)
  const withFields = processEnds.filter((aEnd) => aEnd.hasFields && aEnd.peakBytes !== null)
  const noPcm = withFields.filter((aEnd) => !isChunk(aEnd) && sounding(aEnd) === 0)
  const mix = withFields.filter((aEnd) => !isChunk(aEnd) && sounding(aEnd) > 1)
  const onePcm = withFields.filter((aEnd) => !isChunk(aEnd) && sounding(aEnd) === 1)
  const chunks = withFields.filter((aEnd) => isChunk(aEnd) && sounding(aEnd) > 0)
  check(
    processEnds.length > 0 && withFields.length === processEnds.length,
    `[0] каждый процесс рендера сказал о себе: строк «render завершён» с процессом ${processEnds.length}, из них с пиком и счётом ` +
      `${withFields.length} (сборок без процесса ${ends.length - processEnds.length})`,
  )
  check(
    noPcm.length > 0 && mix.length > 0 && onePcm.length > 0 && chunks.length > 0,
    `[0] прошли рендеры всех видов: набор без PCM ${noPcm.length}, микс ${mix.length}, набор одного PCM-голоса ${onePcm.length}, кусок со звучащим PCM ${chunks.length}`,
  )
  const base = noPcm.length === 0 ? null : Math.min(...noPcm.map((aEnd) => aEnd.peakBytes!))
  const soundingEnds = [...mix, ...onePcm, ...chunks]
  const over = base === null ? soundingEnds : soundingEnds.filter((aEnd) => aEnd.peakBytes! - base >= smallest - TRACE_HALF_STEP * 2)
  check(
    base !== null && soundingEnds.length > 0 && over.length === 0,
    `[1] звучащие PCM: пик минус пик набора без PCM (${base === null ? "?" : MiB(base)} МиБ) меньше копии самого маленького WAV ` +
      `${MiB(smallest)} МиБ (с запасом на округление следа ±0,05) — ` +
      soundingEnds.map((aEnd) => `${isChunk(aEnd) ? "кусок" : sounding(aEnd) === 1 ? "набор PCM" : "микс"} +${base === null ? "?" : MiB(aEnd.peakBytes! - base)}`).join(", ") +
      (over.length === 0 ? "" : `; превышено у ${over.length}`),
  )
  check(
    base !== null && base < mutedInNoPcmSet,
    `[2] пик набора без PCM ${base === null ? "не назван" : `${MiB(base)} МиБ`} меньше суммы копий заглушённых в нём WAV ${MiB(mutedInNoPcmSet)} МиБ`,
  )
  check(
    noPcm.length > 0 && noPcm.every((aEnd) => aEnd.mapped === 0 && aEnd.copied === 0 && aEnd.skipped === FOREST_PCM_VOICES),
    `[3] счёт набора без PCM — mapped 0, copied 0, skipped ${FOREST_PCM_VOICES}: ` +
      (noPcm.map((aEnd) => `mapped:${aEnd.mapped},copied:${aEnd.copied},skipped:${aEnd.skipped}`).join("; ") || "строки нет"),
  )
} catch (aError) {
  check(false, `сценарий дошёл до конца — ${String(aError)}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
say(
  failures === 0
    ? "scenario-engine-pcm-memory: ЗЕЛЕНО — рендеры не держат копий звука PCM-голосов: звучащие отображены, заглушённые не загружены"
    : `scenario-engine-pcm-memory: КРАСНО — ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
