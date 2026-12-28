// ЗАМОК load-aware-deadlines LAD3.1 (F-0151, QA-I122; LAD-D1, D8, D9, D10): РЕНДЕР, КОТОРОМУ НЕ ДАЮТ ПРОЦЕССОР, НЕ ЗАВИС.
//
// Находка: сервер судил рендер по пульсу движка обычными часами. На занятой машине исправный движок стоял дольше
// RENDER_STALL_MS, его гасили и запускали с нуля — и так по кругу, а пользователь видел «Рендер завис». Исправление: время,
// пока поток движка готов и ждёт процессор, в срок не идёт, а окно показывает «ждёт процессор».
//
// Подготовка: байтовая копия Forest, что у замков SLW2.1/SLW2.2 (точка 16 голоса id 25 на 15 006 с), кэш файла удалён,
// партитура включена. Голод настоящий и только у движка слоя PCM-клипов: starve-pid.ps1 прибивает его к одному ядру, где
// стоят 400 занятых потоков, один из них выше приоритетом; остальные ядра свободны.
//
// Проход 1: [П] предусловие, красное громко: движок стоял (serial в ответах уровней не рос) дольше RENDER_STALL_MS +
//   STALL_CHECK_MS — иначе и старый код его не тронул бы; [1] за весь голод диалога нет, процесс тот же и жив, второй
//   попытки нет; [2] строка партитуры писала «ждёт процессор»; [3] голод кончился — надпись ушла, тот же PID довёл рендер,
//   кривые обоих слоёв пришли, второй попытки так и нет.
// Проход 2, обратная сторона (кэш файла удалён, сервер песочницы перезапущен): движок заморожен по PID, все процессоры
//   заняты чужой работой — диалог «Рендер завис» с этим PID всё равно приходит в прежний срок, «ждёт процессор» нет.
//
// Хост — gnauralcity (HK_UITEST_HOST=gnauralcity), порт 3495. Запуск из MindWaveCore/uitest:
//   HK_UITEST_HOST=gnauralcity node src/scenario-render-starved.ts
import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { cpus, tmpdir } from "node:os"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"

import { chromium, type Browser, type Page } from "playwright"

import { corpusGnauralPath } from "./corpus-seed.ts"
import { check, finish, info, say } from "./et-scenario-kit.ts"
import { PCM_TYPE_INDEX, firstOpen, forestSandbox, openForest, putSection, restartForest } from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

/** Порог застоя сервера и шаг его проверки (render-pass.ts: RENDER_STALL_MS, STALL_CHECK_MS). */
const RENDER_STALL_MS = 10_000
const STALL_CHECK_MS = 1_000
/** Голод: движок делит ядро с занятыми потоками. Windows изредка даёт такт и заждавшимся, когда — не угадать: стоянка
 *  длиннее срока диалога набиралась то сразу, то к 32–58-й секунде, и отрезок ровно в 20 с бывал красным на предусловии.
 *  Поэтому голод держится, пока движок не простоит подряд STAND_ENOUGH_MS, но не дольше STARVE_MAX_SEC. */
const STARVE_MAX_SEC = 120
const STARVE_THREADS = 400
/** Потоков у движка песочницы (GRS-D13): на всех ядрах рендер кончался раньше, чем голод успевал начаться. */
const ENGINE_THREADS = 4
/** Срок диалога — как у замка SLW2.2: порог, шаг проверки и доставка. */
const DIALOG_MS = RENDER_STALL_MS + STALL_CHECK_MS + 3_000
/** Стоянка, за которую суд по обычным часам успел бы и погасить рендер, и показать диалог. */
const STAND_ENOUGH_MS = DIALOG_MS
/** Страховка прогона (не порог качества). */
const LEVELS_SAFETY_MS = 600_000

const PORT = uitestPort(3495)
if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const STARVE = fileURLToPath(new URL("./starve-pid.ps1", import.meta.url))
const FREEZE = fileURLToPath(new URL("./freeze-pid.ts", import.meta.url))

const stretch = (aText: string): string => {
  const voiceAt = aText.indexOf("<id>25</id>")
  if (voiceAt < 0) throw new Error("нет голоса id 25")
  const voiceEnd = aText.indexOf("</voice>", voiceAt)
  const re = /<entry duration="([0-9.]+)"/gu
  re.lastIndex = voiceAt
  let sum = 0
  for (let n = 1; n <= 16; n += 1) {
    const m = re.exec(aText)
    if (m === null || m.index > voiceEnd) throw new Error(`у голоса 25 нет точки ${n}`)
    if (n < 16) {
      sum += Number(m[1])
      continue
    }
    const at = m.index + '<entry duration="'.length
    return aText.slice(0, at) + (15006 - sum).toFixed(3) + aText.slice(at + m[1]!.length)
  }
  throw new Error("недостижимо")
}

const seed = await readFile(await corpusGnauralPath())
const sandboxDir = join(tmpdir(), "mindwave-uitest", `render-starved-${Date.now()}-${process.pid}`)
let { sandbox, fixture } = await forestSandbox(PORT, sandboxDir, { "ForestMeditation.gnaural": Buffer.from(stretch(seed.toString("latin1")), "latin1") }, ENGINE_THREADS)
const FILE = basename(fixture)
info(`хост ${sandbox.host.id}, порт ${PORT}, файл ${FILE}`)

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
const alive = (aPid: number): boolean => {
  try {
    process.kill(aPid, 0)
    return true
  } catch {
    return false
  }
}

// ── след: свой курсор с отметки, только завершённые строки ───────────────────────────────────────
interface Spawn { readonly at: number; readonly pid: number; readonly attempt: number; readonly set: string }
const spawns: Spawn[] = []
let traceMark = 0
const pollTrace = async (): Promise<void> => {
  const fresh = await sandbox.uiDiagTrail.since(traceMark)
  const end = fresh.lastIndexOf(0x0a) + 1
  if (end === 0) return
  traceMark += end
  for (const line of fresh.subarray(0, end).toString("utf8").split("\n")) {
    if (!line.includes(FILE)) continue
    if (/рендер завис|ждёт процессор|дождался процессора/u.test(line)) info(`след: ${line.slice(25, 260)}`)
    const m = /render процесс pid=(\d+) попытка=(\d+) вид=\S+ набор=(\S+)/u.exec(line)
    if (m === null) continue
    spawns.push({ at: Date.now(), pid: Number(m[1]), attempt: Number(m[2]), set: m[3]! })
    info(`след: процесс pid=${m[1]} попытка=${m[2]} набор=${m[3]!.slice(0, 20)}`)
  }
}

// ── страница: serial из ответов уровней, строка партитуры, диалог ────────────────────────────────
const normSet = (aSolo: string): string => `solo:${aSolo.split(",").filter((x) => x !== "").map(Number).sort((a, b) => a - b).join(",")}`
interface Beat { readonly at: number; readonly set: string; readonly serial: number }
const beats: Beat[] = []
const openPage = async (aBrowser: Browser): Promise<Page> =>
  await openForest(aBrowser, sandbox, fixture, async (aPage) => {
    aPage.on("response", async (aRes) => {
      if (!aRes.url().includes("/api/audio/solo-levels")) return
      const set = normSet(decodeURIComponent(/solo=([^&]*)/u.exec(aRes.url())?.[1] ?? ""))
      try {
        const body = (await aRes.json()) as { progress?: { serial: number | null } }
        if (body.progress?.serial != null) beats.push({ at: Date.now(), set, serial: body.progress.serial })
      } catch {
        // отказ без JSON ходом не является
      }
    })
  })
interface View { readonly dialog: string | null; readonly pids: readonly string[]; readonly text: string; readonly pcm: string; readonly cpu: boolean }
const look = async (aPage: Page): Promise<View> =>
  await aPage.evaluate(() => {
    const pcm = document.querySelector('[data-score-levels-wait-layer="pcm"]')
    const words = (aEl: Element | null): string => (aEl?.textContent ?? "").replace(/\s+/gu, " ").trim()
    return {
      dialog: document.querySelector("[data-render-stall-mode]")?.getAttribute("data-render-stall-mode") ?? null,
      pids: [...document.querySelectorAll("[data-render-stall-row]")].map((aEl) => aEl.getAttribute("data-render-stall-pid") ?? ""),
      text: words(document.querySelector("[data-score-levels-wait]")),
      pcm: words(pcm),
      cpu: pcm?.hasAttribute("data-score-levels-wait-cpu") ?? false,
    }
  })
/** Самый долгий промежуток без роста serial набора внутри отрезка. */
const longestStand = (aSet: string, aFrom: number, aTo: number): number => {
  let last = -1
  let since = aFrom
  let longest = 0
  for (const beat of beats) {
    if (beat.set !== aSet || beat.at > aTo) continue
    if (beat.serial === last) continue
    if (beat.at >= aFrom) longest = Math.max(longest, beat.at - since)
    last = beat.serial
    since = Math.max(aFrom, beat.at)
  }
  return Math.max(longest, aTo - since)
}

/** Голод процессу aPid: stop просит закончить, обещание done — конец отрезка. */
const starve = async (aPid: number): Promise<{ readonly done: Promise<void>; readonly stop: () => Promise<void> }> => {
  const stopFile = join(sandboxDir, "starve.stop")
  const child = spawn("pwsh", ["-NoProfile", "-File", STARVE, "-Victim", String(aPid), "-Core", String(cpus().length - 1), "-Threads", String(STARVE_THREADS), "-MaxSec", String(STARVE_MAX_SEC), "-StopFile", stopFile], { windowsHide: true })
  let out = ""
  const done = new Promise<void>((aResolve) => child.once("close", () => aResolve()))
  await new Promise<void>((aResolve, aReject) => {
    child.stdout.on("data", (aChunk: Buffer) => {
      out += aChunk.toString("utf8")
      if (out.includes("started")) aResolve()
    })
    child.stderr.on("data", (aChunk: Buffer) => { out += aChunk.toString("utf8") })
    child.once("close", () => aReject(new Error(`starve-pid.ps1 вышел до начала: ${out.slice(0, 300)}`)))
  })
  return { done, stop: async () => await writeFile(stopFile, "") }
}

/** Первый процесс слоя PCM-клипов после отметки. */
const firstTarget = async (aAfter: number, aSet: string): Promise<number> => {
  for (const deadline = Date.now() + 180_000; Date.now() < deadline; await sleep(100)) {
    await pollTrace()
    const found = spawns.find((x) => x.at >= aAfter && x.set === aSet)
    if (found !== undefined) return found.pid
  }
  throw new Error("строки «render процесс» слоя PCM-клипов нет за 180 с")
}

let frozen: number | null = null
const freeze = (aPid: number, aAction: "suspend" | "resume"): void => {
  info(`${aAction} pid=${aPid}: ${execFileSync(sandbox.host.bunExe, [FREEZE, aAction, String(aPid)], { encoding: "utf8" }).trim()}`)
}
const hogs: ChildProcess[] = []

const browser = await chromium.launch({ headless: true })
try {
  const { projectId, voices } = await firstOpen(browser, sandbox, fixture)
  const status = await putSection(sandbox, projectId, "overallGraphs", {
    wave: false, spectrum: false, waveHidden: false, spectrumHidden: false, graphs: { score: { folded: false, hidden: false } },
  })
  const del = await fetch(`${sandbox.baseUrl}/api/audio/cache?source=${encodeURIComponent(fixture)}`, { method: "DELETE" })
  const pcmSet = normSet(voices.filter((v) => v.typeIndex === PCM_TYPE_INDEX).map((v) => v.id).join(","))
  info(`партитура включена секцией (${status}); кэш файла удалён: ${del.status}; PCM-голоса: ${pcmSet}`)

  traceMark = await sandbox.uiDiagTrail.size()
  const page = await openPage(browser)
  await page.locator("[data-overall-score]").waitFor({ timeout: 60_000 })
  const pid = await firstTarget(0, pcmSet)
  await sleep(STALL_CHECK_MS) // первая строка пульса: без неё рендер не судился бы вовсе

  const { done, stop } = await starve(pid)
  const from = Date.now()
  let starving = true
  let asked = false
  void done.then(() => { starving = false })
  let dialogAt: number | null = null
  let died: number | null = null
  let cpuShots = 0
  let shown = ""
  while (starving) {
    await pollTrace()
    const view = await look(page)
    if (view.dialog !== null) dialogAt ??= Date.now() - from
    if (!alive(pid)) died ??= Date.now() - from
    if (view.pcm !== shown) {
      shown = view.pcm
      info(`+${((Date.now() - from) / 1000).toFixed(1)} с строка: ${view.text}`)
    }
    if (view.cpu && /ждёт процессор/u.test(view.pcm)) {
      cpuShots += 1
      if (cpuShots === 3) {
        await mkdir("artifacts/lad-2026-12", { recursive: true })
        await page.locator("[data-score-levels-wait]").scrollIntoViewIfNeeded()
        await page.screenshot({ path: "artifacts/lad-2026-12/waits-for-cpu.png" })
      }
    }
    if (!asked && longestStand(pcmSet, from, Date.now()) >= STAND_ENOUGH_MS) {
      asked = true
      await stop()
    }
    await sleep(150)
  }
  const to = Date.now()
  const stood = longestStand(pcmSet, from, to)
  const again = (): readonly Spawn[] => spawns.filter((x) => x.set === pcmSet && x.pid !== pid)
  check(`[П] ПРЕДУСЛОВИЕ: движок стоял дольше ${RENDER_STALL_MS + STALL_CHECK_MS} мс`, stood > RENDER_STALL_MS + STALL_CHECK_MS, `самая долгая стоянка ${stood} мс за голод ${to - from} мс`)
  check("[1] за весь голод диалога нет, процесс тот же и жив, второй попытки нет", dialogAt === null && died === null && again().length === 0,
    `диалог ${dialogAt === null ? "не открывался" : `через ${dialogAt} мс`}; PID ${pid} ${died === null ? "жив" : `исчез через ${died} мс`}; других процессов набора ${again().length}`)
  check("[2] строка партитуры писала «ждёт процессор»", cpuShots > 0, `замечена в ${cpuShots} снимках`)

  let after = await look(page)
  for (const deadline = Date.now() + 10_000; after.cpu && Date.now() < deadline; await sleep(150)) after = await look(page)
  const clearedMs = Date.now() - to
  let levels: string | null = null
  for (const deadline = Date.now() + LEVELS_SAFETY_MS; levels !== "pcm+others" && Date.now() < deadline; await sleep(500)) {
    await pollTrace()
    levels = await page.locator("[data-overall-score]").getAttribute("data-score-levels")
  }
  check("[3] голод кончился — надпись ушла, тот же PID довёл рендер, кривые обоих слоёв пришли",
    !after.cpu && levels === "pcm+others" && again().length === 0,
    `надпись ${after.cpu ? "ОСТАЛАСЬ" : `ушла через ${clearedMs} мс («${after.text}»)`}; кривые ${levels} через ${((Date.now() - to) / 1000).toFixed(1)} с; других процессов набора ${again().length}`)
  await page.close()

  // ════════ проход 2: движок и правда стоит, а процессоры заняты ════════
  await fetch(`${sandbox.baseUrl}/api/audio/cache?source=${encodeURIComponent(fixture)}`, { method: "DELETE" })
  await sandbox.stop()
  ;({ sandbox, fixture } = await restartForest(PORT, sandboxDir, ENGINE_THREADS))
  traceMark = await sandbox.uiDiagTrail.size()
  const opened = Date.now()
  const second = await openPage(browser)
  await second.locator("[data-overall-score]").waitFor({ timeout: 60_000 })
  const stuck = await firstTarget(opened, pcmSet)
  await sleep(2 * STALL_CHECK_MS)
  freeze(stuck, "suspend")
  frozen = stuck
  const frozenAt = Date.now()
  for (const _ of cpus()) hogs.push(spawn(sandbox.host.bunExe, ["-e", `const until=Date.now()+${DIALOG_MS + 5_000};while(Date.now()<until);`], { stdio: "ignore", windowsHide: true }))
  let view = await look(second)
  let excused = 0
  while (!view.pids.includes(String(stuck)) && Date.now() - frozenAt < DIALOG_MS + 3_000) {
    await sleep(150)
    view = await look(second)
    if (view.cpu) excused += 1
  }
  const dialogMs = Date.now() - frozenAt
  await pollTrace()
  check(`[4] зависший движок при занятых процессорах: диалог с его PID не позже ${DIALOG_MS} мс, «ждёт процессор» не писалось`,
    view.pids.includes(String(stuck)) && dialogMs <= DIALOG_MS && excused === 0,
    `PID ${stuck}; ${view.pids.includes(String(stuck)) ? `диалог через ${dialogMs} мс` : `за ${dialogMs} мс диалога нет`}; «ждёт процессор» в ${excused} снимках`)
  await second.close()
} catch (error) {
  check("сценарий дошёл до конца", false, error instanceof Error ? error.message : String(error))
} finally {
  for (const hog of hogs) hog.kill()
  if (frozen !== null && alive(frozen)) freeze(frozen, "resume")
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
  if (sandboxDir.startsWith(join(tmpdir(), "mindwave-uitest", "render-starved-"))) await rm(sandboxDir, { recursive: true, force: true }).catch(() => undefined)
}
finish("scenario-render-starved", "движку слоя не давали процессор дольше срока застоя: ни диалога, ни второй попытки, в окне «ждёт процессор»; дали — тот же процесс довёл рендер; зависший при занятых процессорах найден в прежний срок")
