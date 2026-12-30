// FR1.3 (forest-run): откат корпуса к начальной точке ПОСЛЕ теста — требование владельца 3:
// «После окончания тестирования откатывай журнал в состояние начальной точки, это позволит нам в
// дальнейшем протестировать работоспособность журнала на долгой дистанции».
//
// Откат — не усечение (FR-D3): Ctrl+Z настоящим клиентом до базы, записи журнала ОСТАЮТСЯ и
// копятся от прогона к прогону; следующий тест начинает новую ветку от базы. После отката
// head==курсор==база, поэтому перемотка SHR-D1 при следующем открытии не сработает (ей нужен head
// ВЫШЕ курсора) — откат и перемотка не конфликтуют.
//
// Верификация отката строгая: sha256 файла обязан совпасть с sha256 посева (initial-meta.json).
// Расхождение — находка (дефект журнала или недетерминизм сериализации), exit 1, артефакты не
// подчищаются.
//
// Попутно: счистка копий model-fuzz (points-run*.gnaural и их проектов) и строка метрик роста
// журнала в corpus/forest/metrics.jsonl — измерительная база долгой дистанции.
//
// CP2.1 (corpus-persist-seed, F-0058): третий вход сценария — персист настроек проекта
// (`project.scp.json`: раскладка дорожек, вид графиков, окно времени). Он переживал сценарии и
// становился невидимым входом следующего: шесть красных R-2026-09-06-01 не воспроизводились в
// изоляции именно поэтому. Теперь ПОСЛЕ остановки песочницы (собственное открытие Forest здесь тоже
// пишет секции) файл каждого посеянного проекта сверяется с посевом ПО СЕКЦИЯМ и при расхождении
// заменяется посевным байт в байт; журнал, тень и кэши не трогаются (CP-D4). Расхождение — не
// ошибка, а метрика `persistDrift` (сценарии законно меняют раскладку); ошибка — отсутствие посева
// (CP-D5): без него откат вернул бы только расписание и журнал и молча оставил дыру.
//
// GCY5.1 (GCY-D31): откатывается корпус хоста ПРОЦЕССА (`HK_UITEST_HOST`, по умолчанию mindwave — corpus/forest);
// раннер ставит хост откату так же, как тесту. Корень данных и маршрут — его (hosts.json), не MindWave.
//
// Запуск: node src/corpus-rollback.ts [--label=T-xx] [--headed]
import { createHash } from "node:crypto"
import { appendFile, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { basename, join, resolve, sep } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import {
  corpusDir,
  corpusGnauralPath,
  listCorpusProjects,
  persistSectionDiff,
  persistSeedDir,
  processCorpus,
  PROJECT_FILE_NAME,
  readCorpusMeta,
  type ProjectPersistFile,
} from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const label = process.argv.find((aArg) => aArg.startsWith("--label="))?.slice("--label=".length) ?? null

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
const sha256 = (aBuf: Uint8Array): string => createHash("sha256").update(aBuf).digest("hex")

const meta = await readCorpusMeta()
const gnauralPath = await corpusGnauralPath()
const projectsDir = processCorpus.projectsDir

// CP-D5: посев персиста обязателен. Проверка до отмотки — не тратить полминуты, чтобы потом
// сообщить, что сверять не с чем.
const persistSeed = meta.persist
if (persistSeed === undefined) {
  console.error(
    "[rollback] ПОСЕВА ПЕРСИСТА НЕТ: initial-meta.json без блока persist — откат вернул бы только расписание и журнал, " +
      "а раскладка проекта осталась бы неизвестным входом следующего сценария (F-0058). " +
      "Снять посев: node src/corpus-seed-persist.ts --yes --reason=…",
  )
  process.exit(1)
}

interface PersistRestoreReport {
  /** Папка проекта → секции, которыми диск разошёлся с посевом (перед восстановлением). */
  readonly drift: Record<string, string[]>
  /** Проекты на диске, которых нет в посеве: восстанавливать нечем, только показать. */
  readonly unknown: string[]
  /** Посеянные проекты, которых на диске больше нет: сценарий унёс папку целиком (с журналом). */
  readonly missing: string[]
  readonly restored: number
  /** После восстановления каждый посеянный проект равен посеву по секциям. */
  readonly ok: boolean
}

/**
 * Восстановление персиста из посева — только `project.scp.json`, только у разошедшихся проектов,
 * только при остановленном сервере (CP-D4). Файл заменяется посевным байт в байт: тогда sha256 из
 * `initial-meta.json` — прямая проверка, а не «почти то же».
 */
async function restorePersist(): Promise<PersistRestoreReport> {
  const drift: Record<string, string[]> = {}
  const unknown: string[] = []
  let restored = 0
  const onDisk = await listCorpusProjects()
  for (const project of onDisk) {
    if (persistSeed.projects[project.folder] === undefined) {
      unknown.push(project.folder)
      continue
    }
    const seedRaw = await readFile(join(persistSeedDir, project.folder, PROJECT_FILE_NAME))
    const seedData = JSON.parse(seedRaw.toString("utf8")) as ProjectPersistFile
    const diff = persistSectionDiff(seedData.sections, project.data.sections)
    if (diff.length === 0) continue
    drift[project.folder] = diff
    await writeFile(project.filePath, seedRaw)
    restored += 1
  }
  const present = new Set(onDisk.map((aP) => aP.folder))
  const missing = Object.keys(persistSeed.projects).filter((aFolder) => !present.has(aFolder))
  // Контроль после записи — по тем же отпечаткам, что и сверка: восстановление обязано сойтись.
  let ok = missing.length === 0
  for (const project of await listCorpusProjects()) {
    const seeded = persistSeed.projects[project.folder]
    if (seeded === undefined) continue
    const raw = await readFile(project.filePath)
    if (sha256(raw) !== seeded.sha256) {
      const seedData = JSON.parse((await readFile(join(persistSeedDir, project.folder, PROJECT_FILE_NAME))).toString("utf8")) as ProjectPersistFile
      if (persistSectionDiff(seedData.sections, project.data.sections).length > 0) ok = false
    }
  }
  return { drift, unknown, missing, restored, ok }
}

/** Рабочие копии сценариев, которым место в их собственной песочнице, а не в корне корпуса. */
const SCENARIO_LITTER = new Set(["backup.gnaural", "staged.gnaural"])

/**
 * Мусорные проекты и файлы корпуса. Три вида:
 *  - копии model-fuzz (`points-runN.gnaural`) — свои проекты со своими журналами;
 *  - ВРЕМЕННЫЕ входы рендера (`.solo-*`, `.tmp-*` рядом с исходником): конвейер пишет их на время
 *    одного рендера и удаляет, но проект для них успевает завестись — с журналом и тенью на 161 КБ
 *    (замерено 2026-08-08, F-0011). Для метрики долгой дистанции это двойной счёт, поэтому корпус
 *    их не копит; сама находка про сервер записана в docs/qa.
 *  - рабочие копии сценариев в КОРНЕ корпуса (`backup.gnaural`, `staged.gnaural`): их кладёт туда
 *    сценарий, поднявший песочницу над корпусом. С признаком `corpusSafe: false` (2026-08-12) такие
 *    сценарии корпус больше не получают, но подметание оставлено сеткой: мусор в корне корпуса
 *    неотличим от посевных файлов и однажды уже пережил целый ночной прогон незамеченным.
 */
async function sweepJunk(): Promise<number> {
  let swept = 0
  for (const entry of await readdir(corpusDir).catch(() => [] as string[])) {
    if (!SCENARIO_LITTER.has(entry)) continue
    console.log(`[rollback] мусор сценария в корне корпуса: ${entry} — сношу`)
    await rm(join(corpusDir, entry), { force: true })
    swept += 1
  }
  // CP4.2 (F-0061, CP-D9): мусор в корне files/ определяется ПО МЕСТУ, а не по списку имён. Посев
  // кладёт проект только в files/<Проект>/, поэтому любой .gnaural в корне files/ — чужой по
  // построению; а listFixtures() ставит корневые файлы ПЕРЕД подкаталогами, так что такой файл
  // становится fixturePaths[0] у каждого следующего сценария (T-97 оставил driving-triplets.gnaural,
  // и с 2026-09-05 T-11/T-13 работали не на Forest — при сошедшемся откате).
  const filesRoot = join(corpusDir, "files")
  for (const entry of await readdir(filesRoot, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".gnaural")) continue
    console.log(`[rollback] чужой .gnaural в корне files/: ${entry.name} — перехватывал fixturePaths[0], сношу`)
    await rm(join(filesRoot, entry.name), { force: true })
    swept += 1
  }
  const filesProjectDir = join(corpusDir, "files", basename(meta.source))
  for (const entry of await readdir(filesProjectDir).catch(() => [] as string[])) {
    if (/^points-run\d+\.gnaural$/i.test(entry) || entry.startsWith(".")) {
      await rm(join(filesProjectDir, entry), { force: true })
      swept += 1
    }
  }
  // Проект — тоже по месту: source вне посевного каталога files/<Проект>/ — проект чужого файла
  // (у него свой журнал и тень; для метрики долгой дистанции это двойной счёт, а для отката —
  // «посеянный» персист, которого не было в посеве).
  const seededDirPrefix = `${resolve(filesProjectDir).toLowerCase()}${sep}`
  for (const entry of await readdir(projectsDir).catch(() => [] as string[])) {
    const scp = join(projectsDir, entry, "project.scp.json")
    const raw = await readFile(scp, "utf8").catch(() => null)
    if (raw === null) continue
    const source = (JSON.parse(raw) as { source?: { path?: string } }).source?.path ?? ""
    const name = source.split(/[\\/]/).pop() ?? ""
    const outsideSeed = source === "" || !resolve(source).toLowerCase().startsWith(seededDirPrefix)
    if (outsideSeed || /points-run\d+\.gnaural$/i.test(source) || name.startsWith(".")) {
      if (outsideSeed) console.log(`[rollback] проект вне посева: ${entry} (source ${source || "пуст"}) — сношу`)
      await rm(join(projectsDir, entry), { recursive: true, force: true })
      swept += 1
    }
  }
  return swept
}

/**
 * Прюн audio-render кэша корпуса. У тайлов и чанков в сервере свои бюджеты (512МБ/1ГБ), а рендеры
 * микса управляются вручную по дизайну (WC3.1) — но в корпусе каждый тест с правками рождает
 * новые отпечатки, и без прюна кэш растёт на ~8 ГБ за день прогонов (замерено FR4.2). Держим
 * бюджет, снося старейшие по mtime; выселенный рендер посева восстанавливается прогревом.
 */
const RENDER_CACHE_BUDGET = 2 * 1024 * 1024 * 1024
async function pruneRenderCache(): Promise<number> {
  const dir = join(processCorpus.dataRootDir, "cache", "audio-render")
  const entries: { path: string; size: number; mtime: number }[] = []
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const s = await stat(join(dir, name)).catch(() => null)
    if (s !== null && s.isFile()) entries.push({ path: join(dir, name), size: s.size, mtime: s.mtimeMs })
  }
  let total = entries.reduce((aSum, aE) => aSum + aE.size, 0)
  let removed = 0
  for (const entry of entries.sort((aA, aB) => aA.mtime - aB.mtime)) {
    if (total <= RENDER_CACHE_BUDGET) break
    await rm(entry.path, { force: true })
    total -= entry.size
    removed += 1
  }
  return removed
}

/** Метрики журнала корпуса: размер сегментов, число строк, число проектов. */
async function journalMetrics(): Promise<{ segBytes: number; segLines: number; shadowBytes: number; projects: number }> {
  let segBytes = 0
  let segLines = 0
  let shadowBytes = 0
  let projects = 0
  for (const entry of await readdir(projectsDir).catch(() => [] as string[])) {
    projects += 1
    const undoDir = join(projectsDir, entry, "undo-log")
    for (const file of await readdir(undoDir).catch(() => [] as string[])) {
      if (!file.endsWith(".jsonl")) continue
      const buf = await readFile(join(undoDir, file))
      segBytes += buf.byteLength
      segLines += buf.toString("utf8").split("\n").filter((aLine) => aLine.trim() !== "").length
    }
    shadowBytes += await stat(join(projectsDir, entry, "schedule-shadow.json")).then((aS) => aS.size, () => 0)
  }
  return { segBytes, segLines, shadowBytes, projects }
}

const startedAt = Date.now()
const swept = await sweepJunk()
const prunedRenders = await pruneRenderCache()

const shaBefore = sha256(await readFile(gnauralPath))
let presses = 0
let shaAfter = shaBefore
let headBefore: string | null = null
let headAfter: string | null = null

// Отмотка идёт ВСЕГДА, даже если файл уже совпадает с посевом: требование владельца — откатить
// ЖУРНАЛ (курсор к базе), а файл может совпасть при курсоре выше базы (обратные правки, F-0005).
// Если курсор уже на базе, Ctrl+Z уходит в пустоту и цикл завершается за два опроса.
{
  const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
  const browser = await chromium.launch({ headless: !headed })
  try {
    // Цепочка от main без лимита доходит до корня журнала (readChain), корень — коммит без родителя.
    const refs = async (): Promise<{ head: string | null; main: string | null; root: string | null }> => {
      const open = await fetch(`${sandbox.baseUrl}/api/projects/open`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: gnauralPath }),
      })
      if (!open.ok) return { head: null, main: null, root: null }
      const id = ((await open.json()) as { id: string }).id
      const res = await fetch(`${sandbox.baseUrl}/api/projects/undo-log?id=${encodeURIComponent(id)}&from=main`)
      if (!res.ok) return { head: null, main: null, root: null }
      const body = (await res.json()) as {
        refs: { head: string | null; main: string | null }
        commits: { cid: string; parent: string | null }[]
        hasMore: boolean
      }
      const last = body.commits.at(-1)
      const root = !body.hasMore && last !== undefined && last.parent === null ? last.cid : null
      return { ...body.refs, root }
    }

    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
    page.on("pageerror", (aError) => console.log(`[rollback][pageerror] ${String(aError)}`))
    await page.goto(sandbox.appUrl, { waitUntil: "load" })
    await page.waitForTimeout(1000)
    await preloadFixture(page, gnauralPath)
    await page.waitForTimeout(1500)

    const start = await refs()
    headBefore = start.head
    // Отмотка пачками: жмём Ctrl+Z, опрашиваем head (дебаунс PUT 250 мс — опрос после паузы).
    // Стоп — когда head дошёл до корня журнала. Прежний стоп «head не сдвинулся два опроса подряд»
    // (≈ 2 с) срабатывал раньше конца, когда клиент отставал под нагрузкой: в T-05 R-2026-12-11-01
    // (F-0145) цикл вышел после 29 шагов из 220, а все 50 нажатий исполнились позже — ещё 20 шагов
    // за ожиданием файла. Неподвижность осталась только защитой от зависшей отмотки, и окно у неё
    // в минуту, а не в два опроса: настоящий упор отмотки — находка, её покажет несошедшийся файл.
    const STALL_MS = 60_000
    let lastHead = start.head
    let lastMoveAt = Date.now()
    while (presses < 3000) {
      if (start.root !== null && lastHead === start.root) break
      for (let i = 0; i < 10; i += 1) {
        await page.keyboard.press("ControlOrMeta+z")
        presses += 1
        await page.waitForTimeout(40)
      }
      await page.waitForTimeout(700)
      const now = (await refs()).head
      if (now !== lastHead) {
        lastHead = now
        lastMoveAt = Date.now()
      } else if (Date.now() - lastMoveAt > STALL_MS) {
        console.log(`[rollback] head ${now} не двигается ${Math.round(STALL_MS / 1000)} с при нажатиях — отмотка встала`)
        break
      }
    }
    headAfter = lastHead

    // Write-through дожимает файл после последней отмены; ждём совпадения с посевом.
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      shaAfter = sha256(await readFile(gnauralPath))
      if (shaAfter === meta.gnauralSha256) break
      await sleep(500)
    }
    // Дать долететь хвостовым PUT/теневым записям, чтобы следующий прогон стартовал с покоя.
    await page.waitForTimeout(1200)
  } finally {
    await browser.close().catch(() => undefined)
    await sandbox.stop()
  }
}

// Персист — после остановки песочницы: хвостовой PUT её собственного открытия иначе перепишет
// восстановленный файл.
const persist = await restorePersist()
for (const [folder, sections] of Object.entries(persist.drift)) {
  console.log(`[rollback] персист ${folder}: дрейф [${sections.join(", ")}] — восстановлен из посева`)
}
for (const folder of persist.unknown) console.log(`[rollback] персист ${folder}: проекта нет в посеве — оставлен как есть`)
for (const folder of persist.missing) console.log(`[rollback] персист ${folder}: посеянного проекта нет на диске — унесён целиком, с журналом`)

const ok = shaAfter === meta.gnauralSha256
const metrics = await journalMetrics()
const line = {
  at: new Date().toISOString(),
  label,
  ok,
  presses,
  sweptModelFuzz: swept,
  prunedRenders,
  shaBefore: shaBefore.slice(0, 12),
  shaAfter: shaAfter.slice(0, 12),
  shaSeed: meta.gnauralSha256.slice(0, 12),
  headBefore,
  headAfter,
  persistDrift: persist.drift,
  persistUnknown: persist.unknown,
  persistMissing: persist.missing,
  persistRestored: persist.restored,
  persistOk: persist.ok,
  durationMs: Date.now() - startedAt,
  ...metrics,
}
await appendFile(join(corpusDir, "metrics.jsonl"), `${JSON.stringify(line)}\n`)
console.log(`[rollback] ${JSON.stringify(line)}`)
if (!ok) {
  console.error(`[rollback] ОТКАТ НЕ СОШЁЛСЯ: файл ${shaAfter.slice(0, 12)}… != посев ${meta.gnauralSha256.slice(0, 12)}… — это находка, разбирать, не подчищать`)
  process.exit(1)
}
if (!persist.ok) {
  console.error(`[rollback] ПЕРСИСТ НЕ СОШЁЛСЯ С ПОСЕВОМ после восстановления (пропавшие: [${persist.missing.join(", ")}]) — это находка, разбирать, не подчищать`)
  process.exit(1)
}
