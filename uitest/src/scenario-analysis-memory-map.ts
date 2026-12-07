// Замок F-0138 (план docs/wav-memory-map, шаг WMM3.1, гвард QA-I115): спектры наборов «соло» одного файла не множат
// частную память процесса спектрограммы — она не растёт на копию трека с каждым набором.
//
// Находка (ZAC3.1, 2026-12-05): за прогон T-05 воркер спектра на ForestMeditation набирал гигабайты частной памяти —
// каждый набор «соло» (свой рендер WAV) расшифровывался в свою копию канала, 264,6 МБ на 25 минут. Решения WMM-D1..D7:
// воркер читает WAV, которым владеет программа, через отображение в память (mapInput, WMM1.1); заплатка ложится поверх
// отображения кусками (WMM1.2); сервер просит отображение для своих рендеров и считает бюджет по частной памяти (WMM2.1).
//
// Мера — частная память ВОРКЕРА ЭТОЙ ПЕСОЧНИЦЫ: процесс SpectrumCoreFftwWorkerProbe.exe в дереве сервера песочницы (от
// sandbox.pid, потомок не старше родителя), его PID и время старта записаны на первом замере и сверяются на каждом —
// перезапущенный воркер обнулил бы память, и прогон измерил бы не то. Порог — одна копия канала (QA-I115: «не растёт на
// копию трека с каждым набором»), не подобран: байты копии канала = байты данных стерео-16-битного WAV общего рендера
// (кадров × 4), прочитаны из заголовка этого рендера в кэше песочницы.
//
// Раскладка: байтовая копия папки Forest (как у pcm-clip-kit) — 31 голос, 25 минут; восемь полос по одному голосу (0..7),
// сначала без соло-графиков. Воркер живёт, пока жив сокет страницы, — поэтому база и наборы мерятся на ОДНОЙ странице:
// база — после общего спектра, затем жестом (чип «Спектр» в форме дорожки) соло-спектр включается у дорожек по одной,
// следующая — когда открыт набор предыдущей (рендеры идут друг за другом, в журнале — ступень каждого набора).
//   [0] контроль: общий спектр нарисован, воркер найден в дереве сервера песочницы (база); восемь наборов «соло» открыты
//       заново (строки «open solo=<голос> acquireMs=… analysisMs=…» для каждого) — иначе мерить нечего; тот же воркер;
//   [1] за восемь наборов частная память воркера выросла меньше одной копии канала (и ни в одном промежуточном замере);
//   [2] все графики спектра нарисованы, ошибок страницы нет;
//   [3] правка точки голоса 0 прошла заплаткой: рост частной памяти после заплаток — не больше суммы кусков по разным
//       копиям отсчётов (поле `copy=` строки «patch … ranges=»: анализы одного канала делят копию; кусок = кадры × 4) плюс
//       собственный разброс воркера в тишине перед правкой плюс служебная память анализа (рост на одно открытие набора в
//       этом же прогоне × число пропатченных анализов — структуры, не отсчёты), и меньше копии канала на каждую пропатченную копию — столько
//       стоило бы копирование при записи (дефект «на канал, а не на кусок»). Кусок Forest при правке голоса 0 — ~37 %
//       трека, так что три пропатченные копии (общий спектр L и R, соло голоса 0) законно больше ОДНОЙ копии канала.
// На воркере до WMM1.1 (копия exe прежней сборки через SPECTRUMCORE_WORKER_EXE, не checkout) [1] падает ступенями по
// копии канала. Красный останавливается на первом превышении — дальше открывать наборы незачем, а машину бережём; так же
// прогон прерывается (без вердикта по памяти), если у системы осталось меньше 1 ГБ доступной памяти.
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-analysis-memory-map.ts [--headed]
import { spawnSync } from "node:child_process"
import { open, readdir, stat } from "node:fs/promises"
import { freemem, tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { closeLaneForm, openLaneFormOf } from "./lane-form-kit.ts"
import { firstOpen, forestSandbox, openForest, putSection } from "./pcm-clip-kit.ts"
import { uiDiagTrail } from "./sandbox.ts"
import { createUiDiagCursor } from "./ui-diag-trail.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3474)
const LANES = 8
const PATCH_VOICE_ID = 0
const WORKER_NAME = "SpectrumCoreFftwWorkerProbe.exe"
const MIN_AVAILABLE_BYTES = 1024 ** 3
const DRAWN_COLORS = 40
const OPEN_CEILING_MS = 600_000
const PATCH_CEILING_MS = 300_000
const SET_CEILING_MS = 240_000
const QUIET_MS = 6_000
const POLL_MS = 1_000
const MB = (aBytes: number): string => (aBytes / 1e6).toFixed(1)

const say = (aText: string): void => console.log(aText)
let failures = 0
const check = (aOk: boolean, aWhat: string): void => {
  if (!aOk) failures += 1
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aWhat}`)
}
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

interface WorkerMem {
  readonly pid: number
  readonly created: string
  readonly privateBytes: number
}
/** Воркеры спектра в дереве процесса aRootPid (потомок не старше родителя — защита от переиспользованного PID). */
const workersOf = (aRootPid: number): WorkerMem[] => {
  const script = [
    "$all = @(Get-CimInstance Win32_Process)",
    "$byParent = @{}",
    "foreach ($p in $all) { $k = [int]$p.ParentProcessId; if (-not $byParent.ContainsKey($k)) { $byParent[$k] = @() }; $byParent[$k] += $p }",
    `$root = $all | Where-Object { [int]$_.ProcessId -eq ${aRootPid} } | Select-Object -First 1`,
    "$found = @()",
    "if ($null -ne $root) {",
    "  $queue = [System.Collections.Generic.Queue[object]]::new(); $queue.Enqueue($root)",
    "  while ($queue.Count -gt 0) {",
    "    $parent = $queue.Dequeue()",
    "    foreach ($c in @($byParent[[int]$parent.ProcessId])) {",
    "      if ($null -eq $c -or $c.CreationDate -lt $parent.CreationDate) { continue }",
    `      if ($c.Name -eq '${WORKER_NAME}') { $found += $c }`,
    "      $queue.Enqueue($c)",
    "    }",
    "  }",
    "}",
    "$out = @($found | ForEach-Object { $gp = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($null -ne $gp) {",
    "  [pscustomobject]@{ pid = [int]$_.ProcessId; created = $_.CreationDate.ToString('o'); privateBytes = [long]$gp.PrivateMemorySize64 } } })",
    "ConvertTo-Json -InputObject $out -Compress",
  ].join("\n")
  const result = spawnSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" })
  const text = result.stdout.trim()
  if (text === "") return []
  const parsed = JSON.parse(text) as WorkerMem | WorkerMem[]
  return Array.isArray(parsed) ? parsed : [parsed]
}

/** Байты данных WAV (чанк data) — у стерео 16 бит это кадры × 4, ровно одна float-копия канала в воркере. */
const wavDataBytes = async (aPath: string): Promise<number> => {
  const handle = await open(aPath, "r")
  try {
    const head = Buffer.alloc(4096)
    const { bytesRead } = await handle.read(head, 0, head.length, 0)
    if (head.toString("ascii", 0, 4) !== "RIFF" || head.toString("ascii", 8, 12) !== "WAVE") throw new Error(`${aPath}: не WAV`)
    let at = 12
    let channels = 0
    let bits = 0
    while (at + 8 <= bytesRead) {
      const id = head.toString("ascii", at, at + 4)
      const size = head.readUInt32LE(at + 4)
      if (id === "fmt ") {
        channels = head.readUInt16LE(at + 10)
        bits = head.readUInt16LE(at + 22)
      }
      if (id === "data") {
        if (channels !== 2 || bits !== 16) throw new Error(`${aPath}: ожидался стерео 16 бит, а ${channels} кан. ${bits} бит`)
        return size
      }
      at += 8 + size + (size % 2)
    }
    throw new Error(`${aPath}: чанк data не найден в первых ${bytesRead} байтах`)
  } finally {
    await handle.close()
  }
}

interface SpectraState {
  readonly colors: number[]
}
const spectraState = async (aPage: Page): Promise<SpectraState> =>
  await aPage.evaluate(() => {
    const colors = (aCanvas: HTMLCanvasElement): number => {
      const ctx = aCanvas.getContext("2d")
      if (ctx === null || aCanvas.width === 0 || aCanvas.height === 0) return -1
      const data = ctx.getImageData(0, 0, aCanvas.width, aCanvas.height).data
      const seen = new Set<number>()
      for (let i = 0; i < data.length; i += 16) seen.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)
      return seen.size
    }
    return { colors: [...document.querySelectorAll<HTMLCanvasElement>(".spectrogram-view__canvas")].map(colors) }
  })
const allDrawn = (aState: SpectraState, aAtLeast: number): boolean =>
  aState.colors.length >= aAtLeast && aState.colors.every((aCount) => aCount >= DRAWN_COLORS)

const trailCursor = createUiDiagCursor(uiDiagTrail)
const lines: string[] = []
const pumpTrail = async (): Promise<string[]> => {
  const fresh = (await trailCursor.take()).filter((aLine) => aLine.includes(" server | "))
  lines.push(...fresh)
  return fresh
}
const ACTIVITY = /source acquire|acquireMs|chunk |patch solo|background render|wav (взят|ОТРЕНДЕРЕН|дождался|СОБРАН)/u
/** Свежие (не тёплые) открытия набора — строки «open solo=<набор> acquireMs=… analysisMs=…». */
const freshOpenLines = (aLabel: string): string[] =>
  lines.filter((aLine) => aLine.includes(`server | open solo=${aLabel} acquireMs=`) && aLine.includes("analysisMs="))

const pageErrors: string[] = []
let aborted: string | null = null
const machineShort = (): boolean => {
  if (freemem() >= MIN_AVAILABLE_BYTES) return false
  aborted = `у системы доступно ${MB(freemem())} МБ < ${MB(MIN_AVAILABLE_BYTES)} МБ — прогон прерван, машину бережём (вердикта по памяти нет)`
  return true
}

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const workerExe = process.env.SPECTRUMCORE_WORKER_EXE ?? ""
say(`[сценарий] воркер: ${workerExe === "" ? "по умолчанию (вшитая копия хоста)" : `SPECTRUMCORE_WORKER_EXE=${workerExe}`}`)
const sandboxDir = join(tmpdir(), "mindwave-uitest", `analysis-memory-map-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })
try {
  if (sandbox.pid === undefined) throw new Error("PID сервера песочницы неизвестен — воркера не найти")
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  const laneVoices = voices.slice(0, LANES).map((aVoice) => aVoice.id)
  check(laneVoices.length === LANES && laneVoices.includes(PATCH_VOICE_ID), `копия Forest загружена: голосов ${voices.length}, полосы — голоса ${laneVoices.join(",")}`)
  const lanes = laneVoices.map((aVoiceId, aIndex) => ({
    id: aIndex + 1, voiceIds: [aVoiceId], mode: "base", modes: ["base"], modeHeights: { base: 60 }, hidden: false, soloMode: "off",
  }))

  // ---- база: только общий спектр ----
  check((await putSection(sandbox, projectId, "gtrackLanes", { lanes })) === 200, "[0] раскладка без соло-спектров записана")
  await trailCursor.take() // отметка: дальше — только строки этого прогона
  const watch = (aPage: Page): void => {
    aPage.on("pageerror", (aError) => {
      pageErrors.push(String(aError).slice(0, 300))
      say(`    [pageerror] ${String(aError).slice(0, 300)}`)
    })
  }
  /** Дождаться: графики нарисованы и след молчит QUIET_MS; в пути — замеры воркера, прерывание по памяти. */
  const settle = async (aPage: Page, aAtLeast: number, aCeilingMs: number, aOnSample?: (aMem: WorkerMem | null) => boolean): Promise<SpectraState> => {
    const started = Date.now()
    let lastActivity = Date.now()
    let state = await spectraState(aPage)
    while (Date.now() - started < aCeilingMs) {
      if ((await pumpTrail()).some((aLine) => ACTIVITY.test(aLine))) lastActivity = Date.now()
      state = await spectraState(aPage)
      const workers = workersOf(sandbox.pid!)
      if (aOnSample !== undefined && aOnSample(workers[0] ?? null)) break
      if (machineShort()) break
      if (allDrawn(state, aAtLeast) && Date.now() - lastActivity >= QUIET_MS) break
      await sleep(POLL_MS)
    }
    return state
  }

  const basePage = await openForest(browser, sandbox, fixture, async (aPage) => watch(aPage))
  await basePage.setViewportSize({ width: 1600, height: 2400 }) // все полосы на экране — их графики просят тайлы
  let state = await settle(basePage, 1, OPEN_CEILING_MS)
  const baseWorkers = workersOf(sandbox.pid)
  const base = baseWorkers[0]
  check(allDrawn(state, 1), `[0] общий спектр нарисован — [${state.colors.join(",")}]`)
  check(baseWorkers.length === 1, `[0] воркер найден в дереве сервера песочницы (PID ${String(sandbox.pid)}): ${JSON.stringify(baseWorkers)}`)
  if (base === undefined || aborted !== null) throw new Error(aborted ?? "контроль не прошёл — дальше нечего мерить")

  const renderDir = join(sandbox.dataRootDir, "cache", "audio-render")
  const renders = (await readdir(renderDir)).filter((aName) => aName.endsWith(".wav"))
  const sizes = await Promise.all(renders.map(async (aName) => ({ aName, size: (await stat(join(renderDir, aName))).size })))
  sizes.sort((a, b) => b.size - a.size)
  if (sizes.length === 0) throw new Error(`в ${renderDir} нет рендера — копию канала не вычислить`)
  const copyBytes = await wavDataBytes(join(renderDir, sizes[0]!.aName))
  say(`    база: воркер PID ${base.pid}, частная ${MB(base.privateBytes)} МБ; копия канала = данные рендера ${sizes[0]!.aName} = ${MB(copyBytes)} МБ`)

  // ---- восемь наборов «соло»: жест на той же странице (воркер живёт, пока жив сокет страницы) ----
  // Чип «Спектр» в форме дорожки (LS5.3), по одной дорожке: следующий набор включается, когда открыт предыдущий, — рендеры
  // идут друг за другом (машину бережём), а в журнале видна ступень каждого набора.
  const page = basePage
  let peak = base.privateBytes
  let sameWorker = true
  let overAt: string | null = null
  const sample = (aWhen: string): WorkerMem | undefined => {
    const workers = workersOf(sandbox.pid!)
    const mem = workers[0]
    if (mem === undefined || mem.pid !== base.pid || mem.created !== base.created) {
      sameWorker = false
      say(`    ${aWhen}: воркер сменился или пропал — ${JSON.stringify(workers)}`)
      return undefined
    }
    peak = Math.max(peak, mem.privateBytes)
    return mem
  }
  for (let index = 0; index < LANES && sameWorker && overAt === null; index += 1) {
    const voiceId = laneVoices[index]!
    const form = await openLaneFormOf(page, index + 1)
    await form.locator(".lane-view__chip").filter({ hasText: /^\s*Спектр\s*$/u }).first().click({ timeout: 15_000 })
    const toggled = Date.now()
    while (freshOpenLines(String(voiceId)).length === 0 && Date.now() - toggled < SET_CEILING_MS) {
      await pumpTrail()
      if (sample(`набор ${voiceId}`) === undefined || machineShort()) break
      if (peak - base.privateBytes >= copyBytes) break
      await sleep(POLL_MS)
    }
    const mem = sample(`после набора ${voiceId}`)
    if (aborted !== null) throw new Error(aborted)
    say(`    набор ${voiceId}: открыт за ${Date.now() - toggled} мс${freshOpenLines(String(voiceId)).length === 0 ? " (строки открытия нет)" : ""}; ` +
      `частная ${mem === undefined ? "?" : MB(mem.privateBytes)} МБ (+${mem === undefined ? "?" : MB(mem.privateBytes - base.privateBytes)} от базы)`)
    if (peak - base.privateBytes >= copyBytes) overAt = `после набора ${voiceId} (${index + 1}-го): +${MB(peak - base.privateBytes)} МБ`
  }
  await closeLaneForm(page)
  state = overAt === null && sameWorker ? await settle(page, LANES + 1, OPEN_CEILING_MS) : await spectraState(page)
  if (aborted !== null) throw new Error(aborted)
  const after = sample("после всех наборов")
  const openedSets = laneVoices.filter((aVoiceId) => freshOpenLines(String(aVoiceId)).length > 0)
  const finalBytes = after?.privateBytes ?? peak
  // Служебная память воркера на одно открытие анализа (структуры, не отсчёты) — замер этого же прогона; допуск правки ниже.
  const perAnalysisBytes = Math.max(0, (finalBytes - base.privateBytes) / LANES)
  check(sameWorker, `[0] тот же воркер весь прогон (PID ${base.pid}, старт ${base.created})`)
  if (!sameWorker) throw new Error("воркер сменился — память не того процесса")
  if (overAt === null) {
    check(openedSets.length === LANES, `[0] восемь наборов «соло» открыты заново — ${openedSets.length}: ${openedSets.join(",")}`)
  }
  const soloOpens = laneVoices.flatMap((aVoiceId) => freshOpenLines(String(aVoiceId)).map((aLine) => aLine.replace(/^.* server \| /u, "")))
  for (const line of soloOpens) say(`    ${line.slice(0, 200)}`)
  check(
    overAt === null && peak - base.privateBytes < copyBytes,
    `[1] за ${LANES} наборов частная память воркера выросла меньше копии канала: ${MB(base.privateBytes)} → ${MB(finalBytes)} МБ ` +
      `(+${MB(finalBytes - base.privateBytes)}, пик +${MB(peak - base.privateBytes)}; порог ${MB(copyBytes)} МБ)${overAt === null ? "" : ` — превышено ${overAt}`}`,
  )
  if (overAt !== null) throw new Error("красный доказан — правку не мерим")
  check(allDrawn(state, LANES + 1) && pageErrors.length === 0, `[2] графики спектра нарисованы — [${state.colors.join(",")}], ошибок страницы ${pageErrors.length}`)

  // ---- правка с заплаткой ----
  const quiet: number[] = []
  for (let k = 0; k < 6; k += 1) {
    const mem = workersOf(sandbox.pid).find((aMem) => aMem.pid === base.pid)
    if (mem !== undefined) quiet.push(mem.privateBytes)
    await sleep(POLL_MS)
  }
  const drift = Math.max(...quiet) - Math.min(...quiet)
  const beforeEdit = quiet.at(-1)!
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 25_000 })
  const rowSel = `td[data-step-field="baseFreq"][data-step-row^="${PATCH_VOICE_ID}:"]`
  await page.locator(`${rowSel} input`).first().waitFor({ timeout: 25_000 })
  const rows = await page.locator(rowSel).count()
  const editRow = Math.min(Math.floor(rows * 0.7), rows - 2) // не первая (кусок = весь файл) и не последняя (no-op)
  const cell = page.locator(`td[data-step-field="baseFreq"][data-step-row="${PATCH_VOICE_ID}:${editRow}"] input`).first()
  const was = await cell.inputValue()
  const delta = 5 + (process.pid % 13) + (Date.now() % 7) / 10 // уникально на прогон: кэш кусков контент-адресный
  const patchFrom = lines.length
  await cell.fill(String(Math.round((Number(was) + delta) * 1000) / 1000))
  await cell.press("Enter")
  say(`    правка ${PATCH_VOICE_ID}:${editRow} (${was} → +${delta.toFixed(1)}); разброс воркера в тишине ${MB(drift)} МБ, до правки ${MB(beforeEdit)} МБ`)
  const patchLines = (): string[] => lines.slice(patchFrom).filter((aLine) => /server \| patch solo=\S+ .*ranges=/u.test(aLine))
  const patchStarted = Date.now()
  let lastPatchAt = Date.now()
  let seen = 0
  while (Date.now() - patchStarted < PATCH_CEILING_MS) {
    await pumpTrail()
    if (patchLines().length !== seen) {
      seen = patchLines().length
      lastPatchAt = Date.now()
    }
    if (seen > 0 && Date.now() - lastPatchAt >= QUIET_MS) break
    if (machineShort()) throw new Error(aborted ?? "")
    await sleep(POLL_MS / 4)
  }
  const afterPatch = workersOf(sandbox.pid).find((aMem) => aMem.pid === base.pid)
  // Анализы одного канала делят одну копию отсчётов (SWR-D12): заплатка пишет её один раз, второй анализ той же версии
  // присоединяется. Поэтому кусок считается на КОПИЮ (поле `copy=` строки следа), а не на строку.
  const chunkByCopy = new Map<string, number>()
  for (const line of patchLines()) {
    const copy = /\scopy=(\S+)/u.exec(line)?.[1]
    const ranges = /ranges=(\S+)/u.exec(line)?.[1] ?? ""
    if (copy === undefined) continue
    chunkByCopy.set(copy, ranges.split(",").reduce((aAcc, aRange) => aAcc + Number(aRange.split("+")[1] ?? 0) * 4, 0))
  }
  const chunkBytes = [...chunkByCopy.values()].reduce((aSum, aBytes) => aSum + aBytes, 0)
  const copies = chunkByCopy.size
  for (const line of patchLines()) say(`    ${line.replace(/^.* server \| /u, "").slice(0, 220)}`)
  const grown = (afterPatch?.privateBytes ?? Number.NaN) - beforeEdit
  // Каждый пропатченный анализ (строка) может нести свою служебную память — столько же, сколько его открытие.
  const overhead = perAnalysisBytes * patchLines().length
  check(
    patchLines().length > 0 && patchLines().every((aLine) => /\scopy=\S+/u.test(aLine)) && chunkBytes > 0,
    `[3] правка прошла заплаткой: строк «patch … ranges=» ${patchLines().length}, разных копий ${copies}, кусок на копию ${[...chunkByCopy.values()].map(MB).join("/")} МБ`,
  )
  check(
    afterPatch !== undefined && grown <= chunkBytes + drift + overhead && grown < copies * copyBytes,
    `[3] рост после заплаток +${MB(grown)} МБ — не больше кусков ${MB(chunkBytes)} МБ + разброс ${MB(drift)} МБ ` +
      `+ служебная ${MB(overhead)} МБ (${patchLines().length} анализов × ${MB(perAnalysisBytes)} МБ на открытие в этом прогоне) ` +
      `и меньше копии канала на каждую пропатченную копию (${copies} × ${MB(copyBytes)} = ${MB(copies * copyBytes)} МБ)`,
  )
} catch (aError) {
  check(false, `сценарий дошёл до конца — ${String(aError)}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
say(
  failures === 0
    ? "scenario-analysis-memory-map: ЗЕЛЕНО — наборы «соло» не множат частную память воркера, заплатка растит её на куски"
    : `scenario-analysis-memory-map: КРАСНО — ${failures}${aborted === null ? "" : ` (${aborted})`}`,
)
process.exit(failures === 0 ? 0 : 1)
