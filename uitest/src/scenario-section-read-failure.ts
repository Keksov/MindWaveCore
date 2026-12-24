// gnauralcore-audit-fixes GAF1.2 (F-0167, QA-I75) — ЗАМОК: занятый файл проекта — не «секций нет».
//
// Что было. Файл открыли, пока project.scp.json держит другая программа: чтение секций отвечает 503, а
// клиент принимал это за «проект ещё не переносили» и засевал секции из localStorage своего окна. Раскладка
// дорожек, спектр и микс, сделанные в другом окне, пропадали; правильная раскладка не приходила и на экран.
//
// Раунды — каждый на своём файле, своём контексте браузера (localStorage — «другое окно»):
//   [1] в проекте две дорожки, в localStorage — одна. Держатель — ДРУГОЙ процесс, без общего чтения; берёт
//       файл между ответом на открытие проекта и чтением секций (раньше нельзя: занятое открытие проекта
//       само ждёт держателя, QF13, и до секций дело не доходит). Чтения отвечают 503 настоящим сервером →
//       на экране локальная копия, в проект не пишется ничего. Держатель ушёл → на экране две дорожки
//       проекта, посеянные секции на диске байт в байт прежние.
//   [2] контроль: в проекте секций нет — локальная копия по-прежнему становится раскладкой проекта.
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-section-read-failure.ts [--headed]
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { EDITOR_TAB_STRIP_SELECTOR, preloadFixture } from "./app-driver.ts"
import { check, finish, info, newRunMark, removeOwnSandbox, say, sleep, waitUntil } from "./et-scenario-kit.ts"
import { viewKey } from "./hosts.ts"
import { projectsRootOf } from "./project-dir.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3484)
const runMark = newRunMark()

const lane = (aId: number, aVoiceId: number, aMode: string): unknown =>
  ({ id: aId, voiceIds: [aVoiceId], modes: [aMode], hidden: false, soloMode: "off" })

/** Раскладка, сделанная «в другом окне»: лежит в проекте. */
const PROJECT_SECTIONS: Readonly<Record<string, unknown>> = {
  gtrackLanes: { lanes: [lane(1, 0, "volume"), lane(2, 1, "beat")], journalAt: null },
  laneSpectrum: { 1: { window: 4096 } },
  laneSpectrumRange: { 1: { startHz: 5 } },
  laneSpectrumWindow: { 1: 4096 },
  mixExcluded: { excluded: [1], journalAt: null },
  overallGraphs: { wave: true, spectrum: false, waveHidden: false, spectrumHidden: false },
}
/** Устаревшая копия этого окна: одна дорожка и свои значения у всего остального. */
const LOCAL_LANES = [lane(1, 0, "base")]
const localCopy = (aFile: string): Readonly<Record<string, string>> => ({
  [viewKey("gtrack-lanes")]: JSON.stringify({ [aFile]: LOCAL_LANES }),
  [viewKey("gtrack-lane-spectrum")]: JSON.stringify({ [aFile]: { 1: { window: 512 } } }),
  [viewKey("gtrack-lane-spectrum-range")]: JSON.stringify({ [aFile]: { 1: { startHz: 99 } } }),
  [viewKey("gtrack-lane-spectrum-window")]: JSON.stringify({ [aFile]: { 1: 512 } }),
  [viewKey("gtrack-mix-excluded")]: JSON.stringify({ [aFile]: [0] }),
  [viewKey("tracks-overall-folded")]: JSON.stringify({ wave: false, spectrum: true, waveHidden: false, spectrumHidden: false }),
})

/** Заголовок дорожки (у общих графиков — тот же класс и свой второй). */
const LANE_HEADER = ".tracks-panel__gtrack-header:not(.tracks-panel__overall-header)"

/** Два тональных голоса по две точки: по умолчанию у каждого была бы своя дорожка. */
const seedXml = (aTitle: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!-- See Gnaural documentation -->\n<schedule>\n<gnaural_version>1.0.20110606</gnaural_version>\n` +
  `<title>${aTitle}</title>\n<schedule_description>t</schedule_description>\n<author>t</author>\n<totaltime>30</totaltime>\n` +
  `<voicecount>2</voicecount>\n<totalentrycount>4</totalentrycount>\n<loops>1</loops>\n<overallvolume_left>1</overallvolume_left>\n` +
  `<overallvolume_right>1</overallvolume_right>\n<stereoswap>0</stereoswap>\n` +
  [0, 1].map((aId) => `<voice>\n<description>v${aId}</description>\n<id>${aId}</id>\n<type>0</type>\n<voice_state>0</voice_state>\n` +
    `<voice_hide>0</voice_hide>\n<voice_mute>0</voice_mute>\n<voice_mono>0</voice_mono>\n<entrycount>2</entrycount>\n<entries>\n` +
    [0, 1].map((i) => `<entry duration="15" basefreq="${200 + aId * 50 + i * 10}" beatfreq="4" volume_left="0.4" volume_right="0.4"/>\n`).join("") +
    `</entries>\n</voice>\n`).join("") +
  `</schedule>\n`

if (withdrawSandboxDirEnv()) info("снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `section-read-failure-${Date.now()}-${process.pid}`)
const fileOf = (aId: string): string => join(sandboxDir, "files", `srf-${aId}-${runMark}`, `srf-${aId}-${runMark}.gnaural`)
for (const id of ["busy", "absent"]) {
  await mkdir(dirname(fileOf(id)), { recursive: true })
  await writeFile(fileOf(id), seedXml(`srf-${id}-${runMark}`), "utf8")
}
const sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser: Browser = await chromium.launch({ headless: !headed })
const pageErrors: string[] = []

const post = async (aRoute: string, aBody: unknown): Promise<Record<string, unknown>> => {
  const response = await fetch(`${sandbox.baseUrl}${aRoute}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(aBody) })
  if (!response.ok) throw new Error(`${aRoute} ответил ${response.status}: ${await response.text()}`)
  return (await response.json()) as Record<string, unknown>
}
const projectFileOf = (aId: string): string => join(projectsRootOf(sandboxDir), aId, "project.scp.json")
/** Секции на диске: имя → текст значения, как оно лежит в файле. */
async function sectionsOnDisk(aId: string): Promise<Record<string, string>> {
  const parsed = JSON.parse(await readFile(projectFileOf(aId), "utf8")) as { sections?: Record<string, unknown> }
  return Object.fromEntries(Object.entries(parsed.sections ?? {}).map(([name, value]) => [name, JSON.stringify(value)]))
}

/** Держатель — отдельный процесс: .NET FileStream с FileShare.None (ни читать, ни писать другим нельзя). */
async function holdFile(aPath: string): Promise<{ release(): Promise<void> }> {
  const script = `$f=[System.IO.File]::Open('${aPath.replace(/'/gu, "''")}','Open','Read','None'); ` +
    "[Console]::Out.WriteLine('HELD'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()"
  const child: ChildProcessWithoutNullStreams = spawn(
    "C:/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { stdio: ["pipe", "pipe", "pipe"] },
  )
  let out = ""
  let err = ""
  child.stdout.on("data", (aChunk: Buffer) => { out += aChunk.toString() })
  child.stderr.on("data", (aChunk: Buffer) => { err += aChunk.toString() })
  const held = await waitUntil(async () => out.includes("HELD") || child.exitCode !== null, (aV) => aV, 20_000, 20)
  if (!held.ok || !out.includes("HELD")) throw new Error(`держатель файла не взял: ${err}`)
  return {
    release: async () => {
      if (child.exitCode !== null) return
      child.stdin.end("\n")
      const gone = await waitUntil(async () => child.exitCode !== null, (aV) => aV, 5_000, 20)
      if (!gone.ok) child.kill() // свой процесс, по своей ручке
    },
  }
}

interface SectionTraffic {
  /** Чтения секций проекта: имя → коды ответов. */
  readonly reads: Map<string, number[]>
  /** Записи секций проекта: имена, в порядке отправки. */
  readonly writes: string[]
}

/** Страница «этого окна»: localStorage с устаревшей копией, счёт обращений к секциям проекта. */
async function openWindow(aFile: string, aProjectId: string, aOnOpened: () => Promise<void>): Promise<{ page: Page; traffic: SectionTraffic }> {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } })
  await context.addInitScript((aStorage) => {
    for (const [key, value] of Object.entries(aStorage)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
  }, localCopy(aFile))
  const page = await context.newPage()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  const traffic: SectionTraffic = { reads: new Map(), writes: [] }
  page.on("response", (aResponse) => {
    const url = new URL(aResponse.url())
    if (url.pathname !== "/api/projects/section" || aResponse.request().method() !== "GET" || url.searchParams.get("id") !== aProjectId) return
    const name = url.searchParams.get("name") ?? ""
    traffic.reads.set(name, [...(traffic.reads.get(name) ?? []), aResponse.status()])
  })
  page.on("request", (aRequest) => {
    if (new URL(aRequest.url()).pathname !== "/api/projects/section" || aRequest.method() !== "POST") return
    const body = aRequest.postDataJSON() as { id?: string; name?: string }
    if (body.id === aProjectId) traffic.writes.push(String(body.name))
  })
  // Ответ на открытие проекта ЭТОГО файла доходит до страницы не раньше, чем сделано aOnOpened.
  await page.route("**/api/projects/open", async (aRoute) => {
    const response = await aRoute.fetch()
    if (response.ok() && ((await response.json()) as { id?: string }).id === aProjectId) await aOnOpened()
    await aRoute.fulfill({ response })
  })
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  // Страница аудио смонтирована ДО выбора файла: свёрнутость общих графиков читается по смене пути.
  await page.locator(EDITOR_TAB_STRIP_SELECTOR).first().waitFor({ timeout: 30_000 })
  await preloadFixture(page, aFile)
  await page.locator(LANE_HEADER).first().waitFor({ timeout: 30_000 })
  return { page, traffic }
}
const laneCount = async (aPage: Page): Promise<number> => await aPage.locator(LANE_HEADER).count()

async function busyRound(): Promise<void> {
  const name = "[1] файл проекта занят"
  say("")
  say(name)
  const file = fileOf("busy")
  const id = String((await post("/api/projects/open", { path: file })).id)
  for (const [section, value] of Object.entries(PROJECT_SECTIONS)) await post("/api/projects/section", { id, name: section, value })
  const seeded = Object.keys(PROJECT_SECTIONS)
  const before = await sectionsOnDisk(id)
  check(`${name}: предпосылка — секции посеяны`, seeded.every((aS) => before[aS] === JSON.stringify(PROJECT_SECTIONS[aS])), Object.keys(before).join(", "))

  let holding: Promise<{ release(): Promise<void> }> | null = null
  try {
    const { page, traffic } = await openWindow(file, id, async () => { await (holding ??= holdFile(projectFileOf(id))) })
    const refused = await waitUntil(async () => seeded.filter((aS) => (traffic.reads.get(aS) ?? []).includes(503)), (aV) => aV.length === seeded.length, 20_000)
    check(`${name}: чтение каждой посеянной секции отвечает 503`, refused.ok, `${refused.value.join(", ")}; ${refused.ms} мс`)
    check(`${name}: предпосылка — ни одна из них до этого не прочиталась`,
      seeded.every((aS) => !(traffic.reads.get(aS) ?? []).includes(200)), JSON.stringify(Object.fromEntries(traffic.reads)))
    await sleep(1500) // дольше дебаунса секции (500 мс): засев успел бы уйти
    check(`${name}: на экране локальная копия — одна дорожка`, (await laneCount(page)) === 1, `дорожек ${await laneCount(page)}`)
    check(`${name}: в секции проекта не пишется ничего`, traffic.writes.filter((aS) => seeded.includes(aS)).length === 0, traffic.writes.join(", "))

    await (await holding!).release()
    const landed = await waitUntil(async () => await laneCount(page), (aV) => aV === 2, 20_000)
    check(`${name}: держатель ушёл — на экране раскладка проекта, две дорожки`, landed.ok, `дорожек ${landed.value}; ${landed.ms} мс`)
    // Отложенная запись, если бы она была, повторяется до 5 с — дождаться и её.
    await sleep(6000)
    const after = await sectionsOnDisk(id)
    const changed = seeded.filter((aS) => after[aS] !== before[aS])
    check(`${name}: посеянные секции на диске байт в байт прежние`, changed.length === 0,
      changed.map((aS) => `${aS}: ${before[aS]} → ${after[aS]}`).join("; "))
    await page.context().close()
  } finally {
    if (holding !== null) await (await holding).release()
  }
}

async function absentRound(): Promise<void> {
  const name = "[2] контроль: секций нет"
  say("")
  say(name)
  const file = fileOf("absent")
  const id = String((await post("/api/projects/open", { path: file })).id)
  check(`${name}: предпосылка — секций в проекте нет`, Object.keys(await sectionsOnDisk(id)).length === 0)
  const { page } = await openWindow(file, id, async () => undefined)
  const moved = await waitUntil(async () => (await sectionsOnDisk(id)).gtrackLanes ?? "", (aV) => aV !== "", 15_000)
  const lanes = moved.value === "" ? null : (JSON.parse(moved.value) as { lanes: unknown }).lanes
  check(`${name}: локальная копия стала раскладкой проекта`, JSON.stringify(lanes) === JSON.stringify(LOCAL_LANES), moved.value)
  check(`${name}: на экране она же — одна дорожка`, (await laneCount(page)) === 1, `дорожек ${await laneCount(page)}`)
  await page.context().close()
}

try {
  await busyRound()
  await absentRound()
  say("")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close()
  await sandbox.stop()
  await removeOwnSandbox(sandboxDir, "section-read-failure-")
}
finish("scenario-section-read-failure", "занятый файл проекта не засевается локальной копией окна, раскладка проекта приходит, когда он освободится; перенос в проект без секций прежний")
