// ЗАМОК light-routes-load LRL3.1 (F-0148, QA-I120): лёгкие маршруты отвечают за секунды и под нагрузкой рендеров.
//
// Находка: пока шли три больших рендера и машину грузило что-то ещё, список проектов отвечал 19–49 с. Причина — голод
// планировщика: рендеры берут ~12 из 16 логических ЦП, посторонняя добавка поднимает очередь готовых потоков до 100–200,
// и сервер обычного приоритета ждал ЦП секундами; список множил ожидание на ~254 обращения подряд. Исправление — список
// без последовательного обхода (LRL2.1) и сервер «выше обычного» (LRL2.2, LRL-D9).
//
// Рецепт (LRL1.1, клетка RP) сценарий создаёт сам:
//   * три рендера 4-часового расписания (растянутая копия Forest, набор T-216): партитура включена — полный микс для
//     спектрограммы и два набора уровней слоёв;
//   * SPAWNERS дочерних процессов без пауз запускают конвейер Git Bash из трёх коротких процессов;
//   * корень проектов ФОРМЫ ВЛАДЕЛЬЦА — копия байтов (не junction) в корень данных песочницы.
//
// Пока идут рендеры (до обеих кривых партитуры, не дольше WINDOW_MAX_MS), каждый лёгкий маршрут опрашивается своим циклом
// раз в PING_EVERY_MS. Мерит клиент КЛАССА СЕРВЕРА — «выше обычного» (LRL-D10): обычный клиент сам ждёт ЦП десятки
// секунд, и замок мерил бы его, а не сервер (это отдельная находка F-0150). Дети — браузер, генераторы — рождаются
// обычными: повышение Windows не наследует.
//
// Проверки: [1] у каждого маршрута максимум < LIMIT_MS (половина FIRST_ATTEMPT_TIMEOUT_MS клиента, LRL-D6); [2] ни одного
// ответа с ошибкой. ПРЕДУСЛОВИЕ громко: средняя очередь процессора за окно ≥ QUEUE_MIN (LRL1.1: рецепт 33–74, рендеры
// без генераторов 6–8, генераторы без рендеров 3–6) — иначе нагрузка не укусила и замок НЕ СТЕРЕЖЁТ.
//
// КРАСНЫЙ, А МАРШРУТЫ НИ ПРИ ЧЁМ. Изредка (2 прогона из 31) цикл событий сервера встаёт весь — все маршруты разом,
// находка F-0149. Сценарий и тогда красный (молча прощать нечего: до исправления стоянки и были симптомом), но печатает
// строки ловушки сервера (`loop-stall.log`, LRL-D11) за окно прогона — разбирать их, а не повторять прогон до зелёного.
//
// Не гонять параллельно с другими прогонами: рецепт занимает всю машину (F-0001).
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-light-routes-load.ts
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import { copyFile, mkdir, readdir, readFile } from "node:fs/promises"
import { constants, setPriority, tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"

import { chromium } from "playwright"

import { corpusGnauralPath } from "./corpus-seed.ts"
import { check, finish, info, newRunMark, removeOwnSandbox, say, sleep } from "./et-scenario-kit.ts"
import { uitestHost } from "./hosts.ts"
import { firstOpen, forestSandbox, openForest, putSection } from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

/** Половина FIRST_ATTEMPT_TIMEOUT_MS клиента (LRL-D6): пройденный замок не должен стоять на краю его срока. */
const LIMIT_MS = 5_000
const PING_EVERY_MS = 500
/** Потолок окна: кривые под рецептом приходят за 91–200 с; не пришли — окно всё равно измерено. */
const WINDOW_MAX_MS = 300_000
const SPAWNERS = 8
const QUEUE_MIN = 30
/** Форма корня владельца на замере LRL1.1: проектов не меньше этого, иначе список короче, чем в находке. */
const PROJECTS_MIN = 29
const SANDBOX_NAME = "light-routes-load-"

const PORT = uitestPort(3481)
if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")

/** Конец точки 16 голоса id 25 — на 15 006 с (как T-216): рендеры ~4 часов звука, по ~2,6 ГБ. */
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

/** Копия байтов дерева: не junction (откат снёс бы настоящее) и не cpSync (портит не-ASCII пути на Windows). */
const copyTree = async (aFrom: string, aTo: string): Promise<void> => {
  await mkdir(aTo, { recursive: true })
  for (const entry of await readdir(aFrom, { withFileTypes: true })) {
    if (entry.isDirectory()) await copyTree(join(aFrom, entry.name), join(aTo, entry.name))
    else if (entry.isFile()) await copyFile(join(aFrom, entry.name), join(aTo, entry.name))
  }
}

/** bash самого Git (usr/bin), не обёртка и не WSL: рецепт снят на нём. */
const gitBash = (): string => {
  const execPath = spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout?.trim() ?? ""
  const bash = resolve(execPath, "..", "..", "..", "usr", "bin", "bash.exe")
  if (execPath === "" || !existsSync(bash)) throw new Error(`НЕ СТЕРЕЖЁТ: нет bash Git для генератора нагрузки (${bash})`)
  return bash
}

/** Один генератор: конвейер из трёх процессов по кругу без пауз; родитель умер — выходит сам. */
const SPAWNER_CODE = `
const { spawnSync } = require("node:child_process")
const [bash, mark] = process.argv.slice(1)
const parent = process.ppid
for (;;) {
  try { process.kill(parent, 0) } catch { process.exit(0) }
  spawnSync(bash, ["-c", "echo " + mark + " | grep " + mark + " | wc -l >/dev/null"], { stdio: "ignore" })
}`

const killTree = (aChild: ChildProcess): void => {
  if (aChild.pid !== undefined && aChild.exitCode === null) spawnSync("taskkill", ["/PID", String(aChild.pid), "/T", "/F"], { stdio: "ignore" })
}

/** bash, запущенный в миг остановки генератора, переживает `taskkill /T`; свой — только по метке ЭТОГО прогона. */
const sweepSpawned = (aMark: string): void => {
  spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command",
    `Get-CimInstance Win32_Process -Filter "Name='bash.exe'" | Where-Object { $_.CommandLine -like '*echo ${aMark} *' } | ForEach-Object { taskkill /PID $_.ProcessId /T /F | Out-Null }`],
  { stdio: "ignore" })
}

const mark = `lrl${newRunMark()}`
const bash = gitBash()
// Корень владельца — корень данных MindWave: его проекты, какой бы хост ни шёл в песочнице; имя — из реестра (GCY5.2).
const ownerRoot = join(process.env["LOCALAPPDATA"] ?? "", uitestHost("mindwave").dataRootName, "projects")
if (!existsSync(ownerRoot)) throw new Error(`НЕ СТЕРЕЖЁТ: нет корня проектов владельца ${ownerRoot} — списку нечего обходить`)

setPriority(0, constants.priority.PRIORITY_ABOVE_NORMAL)

const seed = await readFile(await corpusGnauralPath())
const sandboxDir = join(tmpdir(), "mindwave-uitest", `${SANDBOX_NAME}${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir, {
  "ForestMeditation.gnaural": Buffer.from(stretch(seed.toString("latin1")), "latin1"),
  // Цель маршрутов одного проекта — не тот файл, что рендерится.
  "PingTarget.gnaural": seed,
})
const stallLog = join(dirname(sandbox.host.uiDiagPath), "loop-stall.log")
const stallLogFrom = existsSync(stallLog) ? statSync(stallLog).size : 0
info(`хост ${sandbox.host.id}, порт ${PORT}, генератор ${bash}`)

const children: ChildProcess[] = []
const browser = await chromium.launch({ headless: true })
try {
  await copyTree(ownerRoot, join(sandbox.dataRootDir, "projects"))
  const pingPath = join(dirname(fixture), "PingTarget.gnaural")
  const openPing = async (): Promise<Response> =>
    await fetch(`${sandbox.baseUrl}/api/projects/open`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: pingPath }) })
  const pingId = ((await (await openPing()).json()) as { id: string }).id

  const { projectId } = await firstOpen(browser, sandbox, fixture)
  await putSection(sandbox, projectId, "overallGraphs", {
    wave: false, spectrum: false, waveHidden: false, spectrumHidden: false, graphs: { score: { folded: false, hidden: false } },
  })
  const listed = ((await (await fetch(`${sandbox.baseUrl}/api/projects`)).json()) as { projects: unknown[] }).projects.length

  // ── окно под нагрузкой ─────────────────────────────────────────────────────────────────────────
  const queueCsv = join(sandboxDir, "queue.csv")
  children.push(spawn("typeperf", ["\\System\\Processor Queue Length", "-si", "1", "-o", queueCsv, "-f", "CSV", "-y"], { stdio: "ignore" }))
  for (let n = 0; n < SPAWNERS; n += 1) children.push(spawn(process.execPath, ["-e", SPAWNER_CODE, bash, mark], { stdio: "ignore" }))

  const get = (aPath: string) => async (): Promise<Response> => await fetch(`${sandbox.baseUrl}${aPath}`, { cache: "no-store" })
  const id = encodeURIComponent(pingId)
  const routes: ReadonlyArray<{ readonly name: string; readonly status: number; readonly call: () => Promise<Response> }> = [
    { name: "пустой /api", status: 404, call: get("/api/zz-light-routes-load") },
    { name: "/api/projects", status: 200, call: get("/api/projects") },
    { name: "/api/projects/info", status: 200, call: get(`/api/projects/info?id=${id}`) },
    { name: "/api/projects/section", status: 200, call: get(`/api/projects/section?id=${id}&name=overallGraphs`) },
    { name: "/api/projects/open", status: 200, call: openPing },
    { name: "/api/fs/info", status: 200, call: get("/api/fs/info") },
  ]
  const startedAt = Date.now()
  let pinging = true
  const measuring = Promise.all(routes.map(async (aRoute) => {
    const times: number[] = []
    const bad: string[] = []
    while (pinging) {
      const at = performance.now()
      try {
        const response = await aRoute.call()
        await response.text()
        if (response.status !== aRoute.status) bad.push(String(response.status))
      } catch (error) {
        bad.push(String(error))
      }
      const ms = performance.now() - at
      times.push(ms)
      if (ms > 1000) info(`+${((Date.now() - startedAt - ms) / 1000).toFixed(1)} с ${aRoute.name}: ${Math.round(ms)} мс`)
      await sleep(Math.max(0, PING_EVERY_MS - ms))
    }
    times.sort((a, b) => a - b)
    return { name: aRoute.name, n: times.length, median: Math.round(times[Math.floor(times.length / 2)] ?? 0), max: Math.round(times.at(-1) ?? 0), bad }
  }))

  let levels: string | null = null
  let scoreShown = false
  try {
    const page = await openForest(browser, sandbox, fixture)
    const score = page.locator("[data-overall-score]")
    // Страница — клиент обычного приоритета и под чужой нагрузкой сама ждёт ЦП (F-0150): не показала партитуру — двух из
    // трёх рендеров не было, это непройденное предусловие с замером, а не сырой таймаут.
    scoreShown = await score.waitFor({ timeout: 120_000 }).then(() => true, () => false)
    while (scoreShown && levels !== "pcm+others" && Date.now() - startedAt < WINDOW_MAX_MS) {
      await sleep(500)
      levels = await score.getAttribute("data-score-levels")
    }
  } finally {
    pinging = false
  }
  const measured = await measuring
  for (const child of children) killTree(child)
  info(`окно ${((Date.now() - startedAt) / 1000).toFixed(1)} с, кривые партитуры: ${levels ?? "не пришли"}; в списке проектов ${listed}`)

  // ── разбор ─────────────────────────────────────────────────────────────────────────────────────
  // Заголовок и первая строка typeperf — без значения; локаль меняет имена, не порядок столбцов.
  const queue = readFileSync(queueCsv, "utf8").split(/\r?\n/u).map((aLine) => Number(/,"([\d.]+)"/u.exec(aLine)?.[1])).filter(Number.isFinite)
  const queueMean = queue.reduce((a, b) => a + b, 0) / Math.max(1, queue.length)
  check(`ПРЕДУСЛОВИЕ: нагрузка кусается — средняя очередь процессора ≥ ${QUEUE_MIN}, проектов ≥ ${PROJECTS_MIN} (иначе замок НЕ СТЕРЕЖЁТ)`,
    queueMean >= QUEUE_MIN && listed >= PROJECTS_MIN, `очередь ${queueMean.toFixed(1)} по ${queue.length} отсчётам, проектов ${listed}`)

  check("ПРЕДУСЛОВИЕ: страница показала партитуру, три рендера запрошены (иначе замок НЕ СТЕРЕЖЁТ)", scoreShown,
    scoreShown ? "" : "за 120 с партитуры нет — страница обычного приоритета голодает (F-0150)? смотреть чужую нагрузку")

  for (const route of measured) info(`${route.name}: ответов ${route.n}, медиана ${route.median} мс, максимум ${route.max} мс`)
  const late = measured.filter((aRoute) => aRoute.max >= LIMIT_MS)
  check(`[1] каждый лёгкий маршрут под рецептом: максимум < ${LIMIT_MS} мс`, late.length === 0,
    late.length === 0 ? `худший ${Math.max(...measured.map((x) => x.max))} мс` : late.map((x) => `${x.name} ${x.max} мс`).join(", "))
  const bad = measured.filter((aRoute) => aRoute.bad.length > 0)
  check("[2] ни одного ответа с ошибкой", bad.length === 0, bad.map((x) => `${x.name}: ${x.bad.length} (${x.bad[0]})`).join(", "))

  const stalls = existsSync(stallLog) ? readFileSync(stallLog).subarray(stallLogFrom).toString("utf8").trim() : ""
  if (stalls !== "") {
    say(`${late.length > 0 ? "КРАСНЫЙ ПО F-0149? " : ""}Цикл событий сервера стоял — строки ловушки (${stallLog}):`)
    for (const line of stalls.split("\n")) say(`    ${line}`)
  }
} finally {
  for (const child of children) killTree(child)
  sweepSpawned(mark)
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
  await removeOwnSandbox(sandboxDir, SANDBOX_NAME)
}
finish("scenario-light-routes-load", "три рендера 4-часового расписания и лавина чужих процессов: каждый лёгкий маршрут отвечает быстрее 5 с, ошибок нет")
