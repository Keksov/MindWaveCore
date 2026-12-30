// Замок плана docs/long-file-journal (шаг LFJ2.2; находки F-0153 и F-0152, QA-I123 и QA-I74).
//
// Владелец 2026-12-24 (F-0153): «Исправить расчёт времени в движке; журнал и отмена должны переживать закрытие при любой
// длине файла». F-0152: «Сервер сам повторяет запись, как уже делает для файла проекта».
//
// Что было.
//   * Дамп движка делил сэмплы на 44100 в Single: за час времени точки уезжали на 1–2 мс (15000 → 15000.001). Модель
//     строится из дампа, подпись журнала сверяется с ней посимвольно, и после закрытия и открытия журнал не узнавал файл:
//     сдвинулась замыкающая точка — отмена серая; сдвинулась другая — лишний шаг unlogged-write, и первый Ctrl+Z отменял его,
//     а не правку.
//   * refs.json журнала ложился голым rename: пока файл открыт кем угодно хоть на чтение, append отвечал 500.
//
// Раунды [1]–[3] — у каждого свой файл, жесты настоящие: время в ячейке «Редактора трека», Enter, закрыть страницу,
// открыть заново, Ctrl+Z окна.
//   [1] контроль: замыкающая точка 300 → 400 с (ошибки в Single там нет — зелёный и на старом движке);
//   [2] замыкающая точка 300 → 15000 с (4:10:00 — значение, на котором сдвиг измерен);
//   [3] файл 8 ч, вторая точка 100 → 15000 с.
//   В каждом: правка дошла до файла и журнала → после открытия отмена доступна, шаги журнала те же, unlogged-write нет,
//   редактор = файл → Ctrl+Z возвращает прежнее время.
//   [4] refs.json держит открытым на чтение ДРУГОЙ процесс и отпускает через 200 мс: append отвечает 200 после ухода
//       держателя, указатель обновлён. Предпосылка на месте: голый rename поверх refs.json при держателе отказывает.
//       Только Windows: на Linux и macOS открытый файл замене не мешает, и ждать ухода держателя нечего (LMX7.5).
// До LFJ1.1 (старый Gnaural.exe через GNAURAL_EXE) падают [2] и [3], до LFJ1.2 (version-log-store.ts копией) — [4].
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-long-file-journal.ts [--headed]
import { spawn } from "node:child_process"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { laneCanvases } from "./canvas-drag.ts"
import { check, finish, info, newRunMark, say, sleep, waitUntil } from "./et-scenario-kit.ts"
import { projectsRootOf } from "./project-dir.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3482)

const runMark = newRunMark()

interface Pt { readonly base: number; readonly t: number }
const show = (aPts: readonly Pt[]): string => aPts.map((aP) => `${aP.base}@${aP.t}`).join(", ")
const samePts = (aA: readonly Pt[], aB: readonly Pt[]): boolean =>
  aA.length === aB.length && aA.every((aP, i) => aP.base === aB[i]!.base && Math.abs(aP.t - aB[i]!.t) < 0.0005)
/** «m:ss» / «h:mm:ss» или секунды. */
const parseSec = (aText: string): number => aText.split(":").reduce((aAcc, aPart) => aAcc * 60 + Number(aPart.replace(",", ".")), 0)

/** Один голос с entry aDurations; несущие 200, 210, 220… — по ним точки и узнаются. */
const seedXml = (aTitle: string, aDurations: readonly number[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!-- See Gnaural documentation -->\n<schedule>\n<gnaural_version>1.0.20110606</gnaural_version>\n` +
  `<title>${aTitle}</title>\n<schedule_description>t</schedule_description>\n<author>t</author>\n<totaltime>${aDurations.reduce((aS, aD) => aS + aD, 0)}</totaltime>\n` +
  `<voicecount>1</voicecount>\n<totalentrycount>${aDurations.length}</totalentrycount>\n<loops>1</loops>\n<overallvolume_left>1</overallvolume_left>\n` +
  `<overallvolume_right>1</overallvolume_right>\n<stereoswap>0</stereoswap>\n<voice>\n<description>v0</description>\n<id>0</id>\n<type>0</type>\n` +
  `<voice_state>0</voice_state>\n<voice_hide>0</voice_hide>\n<voice_mute>0</voice_mute>\n<voice_mono>0</voice_mono>\n<entrycount>${aDurations.length}</entrycount>\n<entries>\n` +
  aDurations.map((aD, i) => `<entry duration="${aD}" basefreq="${200 + i * 10}" beatfreq="${4 + i}" volume_left="0.5" volume_right="0.5"/>\n`).join("") +
  `</entries>\n</voice>\n</schedule>\n`

interface Round {
  readonly id: string
  readonly name: string
  readonly durations: readonly number[]
  /** Строка таблицы «Редактора трека»: точки голоса, последняя — замыкающая. */
  readonly row: number
  readonly typeSec: number
  /** Точки модели (с замыкающей) после правки. */
  readonly edited: readonly Pt[]
}
const ROUNDS: readonly Round[] = [
  { id: "ctl", name: "[1] контроль: замыкающая точка 300 → 400 с", durations: [100, 200, 0], row: 3, typeSec: 400,
    edited: [{ base: 200, t: 0 }, { base: 210, t: 100 }, { base: 220, t: 300 }, { base: 200, t: 400 }] },
  { id: "last", name: "[2] замыкающая точка 300 → 15000 с", durations: [100, 200, 0], row: 3, typeSec: 15000,
    edited: [{ base: 200, t: 0 }, { base: 210, t: 100 }, { base: 220, t: 300 }, { base: 200, t: 15000 }] },
  { id: "mid", name: "[3] файл 8 ч, вторая точка 100 → 15000 с", durations: [100, 28700, 0], row: 1, typeSec: 15000,
    edited: [{ base: 200, t: 0 }, { base: 210, t: 15000 }, { base: 220, t: 28800 }, { base: 200, t: 28800 }] },
]

if (withdrawSandboxDirEnv()) info("снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `long-file-journal-${Date.now()}-${process.pid}`)
const fileOf = (aId: string): string => join(sandboxDir, "files", `lfj-${aId}-${runMark}`, `lfj-${aId}-${runMark}.gnaural`)
// Посев — до старта: песочница без копии фикстур требует .gnaural на месте.
for (const [id, durations] of [...ROUNDS.map((aR) => [aR.id, aR.durations] as const), ["busy", [100, 200, 0]] as const]) {
  await mkdir(dirname(fileOf(id)), { recursive: true })
  await writeFile(fileOf(id), seedXml(`lfj-${id}-${runMark}`, durations), "utf8")
}
say(`[сценарий] движок: ${process.env.GNAURAL_EXE ?? "по умолчанию (GnauralCore/cli/build/x64/Gnaural.exe)"}`)
const sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser: Browser = await chromium.launch({ headless: !headed })

/** Точки модели, которые выражает файл: entry (время = сумма длительностей до него) и замыкающая со значениями первой. */
async function filePts(aFile: string): Promise<Pt[]> {
  let t = 0
  const pts = [...(await readFile(aFile, "utf8")).matchAll(/<entry duration="([^"]+)" basefreq="([^"]+)"/gu)].map((aM) => {
    const p = { base: Number(aM[2]), t }
    t += Number(aM[1])
    return p
  })
  return pts.length === 0 ? [] : [...pts, { base: pts[0]!.base, t }]
}

const post = async (aRoute: string, aBody: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
  const response = await fetch(`${sandbox.baseUrl}${aRoute}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(aBody) })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}
const projectId = async (aFile: string): Promise<string> => String((await post("/api/projects/open", { path: aFile })).body.id)

/** Шаги журнала (основная цепочка, от старого к новому). */
async function journal(aFile: string): Promise<string[]> {
  const log = (await (await fetch(`${sandbox.baseUrl}/api/projects/undo-log?id=${encodeURIComponent(await projectId(aFile))}&from=main`)).json()) as {
    commits: { type: string; payload: { kind?: string } }[]
  }
  return [...log.commits].reverse().map((aC) => aC.type === "snapshot" ? "snapshot" : String(aC.payload.kind))
}

/** Файл и журнал перестали меняться (автозапись с дебаунсом): тишина aQuietMs. */
async function settle(aFile: string, aQuietMs = 2500, aTimeoutMs = 30_000): Promise<string[]> {
  const read = async (): Promise<string> => `${await readFile(aFile, "utf8")}\n${JSON.stringify(await journal(aFile))}`
  const deadline = Date.now() + aTimeoutMs
  let last = await read()
  let since = Date.now()
  while (Date.now() < deadline && Date.now() - since < aQuietMs) {
    await sleep(250)
    const cur = await read()
    if (cur !== last) { last = cur; since = Date.now() }
  }
  return await journal(aFile)
}

const pageErrors: string[] = []
const editorCell = (aPage: Page, aField: string, aRow: number) =>
  aPage.locator(`.track-editor-view td[data-step-field="${aField}"][data-step-row="0:${aRow}"] input`).first()

/** Новая страница, файл с диска через дамп сервера, открыт «Редактор трека» (свидетель модели). */
async function openPage(aFile: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await sleep(800)
  await preloadFixture(page, aFile)
  await laneCanvases(page).first().waitFor({ timeout: 30_000 })
  await sleep(1500)
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  await editorCell(page, "timeSec", 0).waitFor({ timeout: 15_000 })
  return page
}

/** Точки голоса по «Редактору трека». */
async function editorPts(aPage: Page): Promise<Pt[]> {
  const n = await aPage.locator('.track-editor-view td[data-step-field="timeSec"][data-step-row^="0:"]').count()
  const out: Pt[] = []
  for (let i = 0; i < n; i += 1) {
    out.push({ base: Number(await editorCell(aPage, "baseFreq", i).inputValue()), t: parseSec(await editorCell(aPage, "timeSec", i).inputValue()) })
  }
  return out
}

async function blurAll(aPage: Page): Promise<void> {
  await aPage.mouse.move(5, 5)
  await aPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}

async function journalRound(aRound: Round): Promise<void> {
  const file = fileOf(aRound.id)
  const seeded = await filePts(file)
  say("")
  say(aRound.name)

  let page = await openPage(file)
  const cell = editorCell(page, "timeSec", aRound.row)
  await cell.click()
  await cell.fill(String(aRound.typeSec))
  await cell.press("Enter")
  await blurAll(page)
  const landed = await waitUntil(async () => await filePts(file), (aV) => samePts(aV, aRound.edited), 15_000)
  check(`${aRound.name}: правка дошла до файла`, landed.ok, show(landed.value))
  const before = await settle(file)
  check(`${aRound.name}: в журнале основа и один шаг`, before.length === 2 && before[0] === "snapshot", JSON.stringify(before))

  await page.close()
  page = await openPage(file)
  const undo = page.locator('button:has(i:text-is("undo"))').first()
  const enabled = await waitUntil(async () => await undo.isEnabled().catch(() => false), (aV) => aV, 10_000)
  check(`${aRound.name}: после открытия отмена доступна`, enabled.ok, `${enabled.ms} мс`)
  const after = await settle(file)
  check(`${aRound.name}: после открытия шаги журнала те же, unlogged-write нет`,
    JSON.stringify(after) === JSON.stringify(before) && !after.includes("unlogged-write"), JSON.stringify(after))
  const model = await waitUntil(async () => await editorPts(page), (aV) => samePts(aV, aRound.edited), 5_000)
  check(`${aRound.name}: после открытия редактор = файл`, model.ok, show(model.value))

  await blurAll(page)
  await page.keyboard.press("ControlOrMeta+z")
  const undone = await waitUntil(async () => await filePts(file), (aV) => samePts(aV, seeded), 15_000)
  check(`${aRound.name}: Ctrl+Z возвращает прежнее время`, undone.ok, `${show(undone.value)}; ждали ${show(seeded)}`)
  await page.close()
}

/** Другой процесс держит aPath открытым на чтение; `releaseAfter` — отпустить через aMs, вернуть момент ухода. */
async function holdOpen(aPath: string): Promise<{ releaseAfter: (aMs: number) => Promise<number>; stop: () => void }> {
  const script = `const fs=require("fs");const h=fs.openSync(process.argv[1],"r");process.stdout.write("HELD\\n");` +
    `process.stdin.on("data",(d)=>setTimeout(()=>{fs.closeSync(h);process.stdout.write("RELEASED "+Date.now()+"\\n",()=>process.exit(0))},Number(String(d))))`
  const child = spawn(process.execPath, ["-e", script, aPath], { stdio: ["pipe", "pipe", "inherit"] })
  let out = ""
  const seen = async (aPattern: RegExp): Promise<RegExpExecArray> => {
    const got = await waitUntil(async () => aPattern.exec(out), (aM) => aM !== null, 15_000, 10)
    if (got.value === null) throw new Error(`держатель refs.json не ответил ${String(aPattern)}: ${JSON.stringify(out)}`)
    return got.value
  }
  child.stdout.on("data", (aChunk: Buffer) => { out += aChunk.toString() })
  await seen(/HELD/u)
  return {
    releaseAfter: async (aMs) => {
      child.stdin.write(String(aMs))
      return Number((await seen(/RELEASED (\d+)/u))[1])
    },
    stop: () => { if (child.exitCode === null) child.kill() },
  }
}

async function busyRefsRound(): Promise<void> {
  const name = "[4] refs.json держит другой процесс"
  say("")
  say(name)
  const id = await projectId(fileOf("busy"))
  const logDir = join(projectsRootOf(sandboxDir), id, "undo-log")
  const refs = join(logDir, "refs.json")
  const mainOnDisk = async (): Promise<unknown> => (JSON.parse(await readFile(refs, "utf8")) as { main: unknown }).main
  const append = async (aCid: string, aParent: string | null) => await post("/api/projects/undo-log/append", {
    id, advanceMain: true, commits: [{ cid: aCid, parent: aParent, type: aParent === null ? "snapshot" : "delta", atMs: Date.now(), payload: {} }],
  })
  const base = await append("lfj-base", null)
  check(`${name}: контроль — без держателя append проходит`, base.status === 200 && (await mainOnDisk()) === "lfj-base", JSON.stringify(base))

  const holder = await holdOpen(refs)
  try {
    const probe = join(logDir, "lfj-probe.tmp")
    await writeFile(probe, await readFile(refs))
    const code = await rename(probe, refs).then(() => "rename прошёл", (aError: NodeJS.ErrnoException) => aError.code ?? "?")
    await rm(probe, { force: true })
    check(`${name}: предпосылка — голый rename отказывает`, code === "EPERM", code)

    const released = holder.releaseAfter(200)
    const step = await append("lfj-step", "lfj-base")
    const answeredAt = Date.now()
    check(`${name}: append отвечает 200`, step.status === 200, JSON.stringify(step))
    const releasedAt = await released
    check(`${name}: ответ — после ухода держателя, а не в обход`, answeredAt >= releasedAt, `ответ через ${answeredAt - releasedAt} мс после ухода`)
    check(`${name}: указатель обновлён`, (await mainOnDisk()) === "lfj-step", String(await mainOnDisk()))
  } finally {
    holder.stop()
  }
}

try {
  for (const round of ROUNDS) await journalRound(round)
  if (process.platform === "win32") await busyRefsRound()
  else info(`[4] пропущен: на ${process.platform} открытый другим процессом файл замене не мешает`)
  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-long-file-journal", "журнал и отмена переживают закрытие на 15000 с и в файле 8 ч; занятый refs.json — повтор, а не отказ")
