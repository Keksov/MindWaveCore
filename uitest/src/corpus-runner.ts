// FR2.2 (forest-run): серийный раннер профиля full на персистентном корпусе Forest.
//
// Для каждого теста: офсет ui-diag.log → запуск команды теста с HK_SANDBOX_DIR=corpus и ПОЛНЫМ
// логом в артефакты (правило T-15: вывод целиком в файл, обрезанный хвост уже стоил неопознанного
// падения) → срез ui-diag по офсету → копия server.log корпуса → откат корпуса к начальной точке
// (corpus-rollback, FR-D3). Падение теста серию НЕ прерывает — сводка в конце, exit 1 при любом
// красном.
//
// Серийность обязательна (FR-D5): общий корпус и общий порт. Тест с `corpusSafe: false` в tests.json
// корпуса НЕ получает (без HK_SANDBOX_DIR, без отката) — смоки харнеса и всё, что сносит журнал или
// подменяет файл посева; причина каждого записана там же, рядом с тестом.
//
// CP2.2 (corpus-persist-seed, F-0058): вход каждого теста — не то, что оставил предыдущий, а посев.
// Перед серией откат запускается один раз (пре-ролл): ручная сессия в корпусе или упавший прошлый
// прогон иначе становятся входом первого теста. Не сошёлся — серия не начинается: результаты на
// неизвестном входе стоят столько же, сколько непрогнанные. Перед каждым тестом в лог пишется
// отпечаток входа (sha расписания, секции персиста против посева) — F-0058 была входом, которого
// не видел никто.
//
// Запуск: node src/corpus-runner.ts [--only=T-03,T-04] [--skip=T-15]
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { createWriteStream } from "node:fs"
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import {
  corpusDir,
  corpusGnauralPath,
  listCorpusProjects,
  persistSectionDiff,
  persistSeedDir,
  PROJECT_FILE_NAME,
  readCorpusMeta,
  type ProjectPersistFile,
} from "./corpus-seed.ts"
import { uiDiagTrail } from "./sandbox.ts"
import { LEGACY_SANDBOX_DIR_ENV, SANDBOX_DIR_ENV } from "./uitest-env.ts"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const testsJsonPath = resolve(uitestDir, "..", "docs", "qa", "tests.json")

const arg = (aName: string): string | undefined =>
  process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")
const only = arg("only")?.split(",").map((aS) => aS.trim()).filter((aS) => aS !== "")
const skip = new Set(arg("skip")?.split(",").map((aS) => aS.trim()) ?? [])

interface TestEntry {
  readonly id: string
  readonly title: string
  readonly cmd: string
  readonly kind: string
  readonly costSec: number
  /**
   * `false` — тесту НЕЛЬЗЯ давать корпус: он ломает то, на чём стоит откат (сносит журнал, подменяет
   * файл посева) или пишет мимо журнала. Такой тест раннер запускает БЕЗ `HK_SANDBOX_DIR` — сценарий
   * поднимает свою одноразовую песочницу — и не откатывает после него корпус: откатывать нечего.
   *
   * Признак живёт в tests.json, а не в коде раннера, потому что цену обратного мы уже заплатили
   * (2026-08-12): T-22 удаляет проект через UI по построению — это предмет F-0013, — и, попав в
   * профиль без изоляции, унёс накопленную дистанцию корпуса (233 строки журнала) и оставил файл вне
   * посева, после чего откат не сходился у всех последующих тестов. Изоляция не может зависеть от
   * того, вспомнил ли автор сценария снять переменную у себя: помнить обязан раннер.
   */
  readonly corpusSafe?: boolean
  readonly corpusUnsafeReason?: string
}
interface TestsJson {
  readonly profiles: Record<string, readonly string[]>
  readonly tests: readonly TestEntry[]
}

const testsJson = JSON.parse(await readFile(testsJsonPath, "utf8")) as TestsJson
const byId = new Map(testsJson.tests.map((aT) => [aT.id, aT]))
// FR3.4 (владелец 2026-08-12: «набор тестов, которые должны долго гоняться ночью или по запросу,
// включая UI тесты»): профиль выбирается флагом, а не прибит к full. Неизвестное имя — ошибка сразу,
// а не тихий пустой прогон.
const profileName = arg("profile") ?? "full"
const profileFromJson = testsJson.profiles[profileName]
if (only === undefined && profileFromJson === undefined) {
  throw new Error(`неизвестный профиль: ${profileName} (есть: ${Object.keys(testsJson.profiles).join(", ")})`)
}
const profileIds = only ?? profileFromJson ?? []
const plan = profileIds
  .filter((aId) => !skip.has(aId))
  .map((aId) => {
    const t = byId.get(aId)
    if (t === undefined) throw new Error(`неизвестный тест в профиле: ${aId}`)
    return t
  })
  // Юниты идут не здесь (FR3.1): bun-наборы — в шагах verify своего репозитория, pwsh-суиты
  // SpectrumCore — в шагах spectrum-* night-run. Эта строка молча роняла пять замков в никуда,
  // пока вторая половина не существовала (F-0059); теперь их исполненность сверяет validate-qa.js.
  .filter((aT) => aT.kind !== "unit")

const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)
const runDir = join(uitestDir, "artifacts", `forest-${stamp}`)
await mkdir(runDir, { recursive: true })

/** Запуск команды с ПОЛНЫМ захватом вывода в файл; хвост дублируется в консоль раннера. */
function run(aCmd: string, aLogPath: string, aEnv: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((aResolve) => {
    const [exe, ...rest] = aCmd.split(" ")
    const child = spawn(exe!, rest, { cwd: uitestDir, env: aEnv, stdio: ["ignore", "pipe", "pipe"] })
    const log = createWriteStream(aLogPath)
    const tail: string[] = []
    const onChunk = (aBuf: Buffer): void => {
      log.write(aBuf)
      const text = aBuf.toString("utf8")
      tail.push(text)
      while (tail.length > 40) tail.shift()
    }
    child.stdout.on("data", onChunk)
    child.stderr.on("data", onChunk)
    child.on("exit", (aCode) => {
      log.end(() => {
        const lines = tail.join("").split("\n").slice(-12)
        for (const line of lines) if (line.trim() !== "") console.log(`    | ${line}`)
        aResolve(aCode ?? 1)
      })
    })
  })
}

/**
 * Срез ui-diag.log от офсета — протокол пересчётов этого теста (FR-D5). Файл короче офсета (его
 * усекли) — срез с начала (uiDiagTrail.since).
 *
 * GCY3.3 (GCY-D34): раньше отсутствие файла давало молчаливый `return` — трасса терялась, и никто
 * этого не видел. Теперь: файл был до теста и исчез — отказ (строка теста краснеет). Файла не было
 * ни до, ни после — тест песочницы не поднимал: её старт доказывает проводку следа и тем самым
 * создаёт файл, — срезать нечего, это говорится вслух. Возвращает причину отказа или null.
 */
async function sliceUiDiag(aFromOffset: number, aExistedBefore: boolean, aTestId: string, aTargetPath: string): Promise<string | null> {
  if (!(await uiDiagTrail.exists())) {
    if (aExistedBefore) return `ui-diag.log исчез за время теста — трассы нет: ${uiDiagTrail.path}`
    console.log(`[runner] ${aTestId}: ui-diag.log нет ни до, ни после теста — песочницы он не поднимал, среза нет`)
    return null
  }
  const slice = await uiDiagTrail.since(aFromOffset)
  if (slice.byteLength > 0) {
    await writeFile(aTargetPath, slice)
  }
  return null
}

interface Row {
  readonly id: string
  readonly exit: number
  readonly rollbackExit: number
  readonly seconds: number
  /** GCY3.3: трасса теста потеряна (ui-diag.log исчез) — строка краснеет, как и при exit≠0. */
  readonly trailProblem: string | null
}
const rows: Row[] = []

console.log(`[runner] профиль: ${plan.map((aT) => aT.id).join(", ")}`)
console.log(`[runner] корпус: ${corpusDir}`)
console.log(`[runner] артефакты: ${runDir}`)

/** Отпечаток входа корпуса против посева: одна строка в лог перед тестом (CP-D6). Только чтение. */
async function describeCorpusInput(): Promise<string> {
  const meta = await readCorpusMeta()
  const sha = createHash("sha256").update(await readFile(await corpusGnauralPath())).digest("hex")
  const parts = [`расписание ${sha.slice(0, 12)} ${sha === meta.gnauralSha256 ? "= посев" : `≠ ПОСЕВ ${meta.gnauralSha256.slice(0, 12)}`}`]
  // F-0061: корневой .gnaural в files/ перехватывает fixturePaths[0] — вход обязан это показывать.
  const rootGnaural = (await readdir(join(corpusDir, "files"), { withFileTypes: true }).catch(() => []))
    .filter((aE) => aE.isFile() && aE.name.toLowerCase().endsWith(".gnaural"))
    .map((aE) => aE.name)
  parts.push(rootGnaural.length === 0 ? "корень files/ чист" : `КОРЕНЬ files/ ПЕРЕХВАЧЕН [${rootGnaural.join(", ")}]`)
  if (meta.persist === undefined) {
    parts.push("персист: ПОСЕВА НЕТ")
    return parts.join("; ")
  }
  for (const project of await listCorpusProjects()) {
    if (meta.persist.projects[project.folder] === undefined) {
      parts.push(`персист ${project.folder}: вне посева`)
      continue
    }
    const seed = JSON.parse(await readFile(join(persistSeedDir, project.folder, PROJECT_FILE_NAME), "utf8")) as ProjectPersistFile
    const diff = persistSectionDiff(seed.sections, project.data.sections)
    parts.push(`персист ${project.folder}: ${diff.length === 0 ? `= посев (${Object.keys(project.data.sections).length} секций)` : `≠ ПОСЕВ [${diff.join(", ")}]`}`)
  }
  return parts.join("; ")
}

// Пре-ролл (CP2.2): серия на корпусе начинается с посева, а не с того, что оставили до неё.
if (plan.some((aT) => aT.corpusSafe !== false)) {
  console.log(`\n[runner] пре-ролл: откат корпуса к посеву перед серией`)
  const preExit = await run(`node src/corpus-rollback.ts --label=PRE`, join(runDir, "PRE.rollback.log"), { ...process.env })
  if (preExit !== 0) {
    console.error(`[runner] ПРЕ-РОЛЛ НЕ СОШЁЛСЯ (exit=${preExit}) — вход серии не посевной, прогон не начат: ${join(runDir, "PRE.rollback.log")}`)
    process.exit(1)
  }
}

for (const test of plan) {
  const corpusMode = test.corpusSafe !== false
  console.log(`\n[runner] ${test.id} (${test.kind}${corpusMode ? ", корпус" : ", своя песочница"}): ${test.cmd}`)
  if (!corpusMode) console.log(`[runner] корпус этому тесту не даётся: ${test.corpusUnsafeReason ?? "причина не записана"}`)
  if (corpusMode) console.log(`[runner] вход ${test.id}: ${await describeCorpusInput()}`)
  const t0 = Date.now()
  const uiDiagExisted = await uiDiagTrail.exists()
  const uiDiagOffset = await uiDiagTrail.size()
  const env: NodeJS.ProcessEnv = { ...process.env }
  // GCY4.4 (GCY-D38): корпус — под новым именем; старое снимается всегда: без этого его запасное чтение
  // (uitest-env.ts) отдало бы унаследованный каталог тесту, которому корпус давать нельзя.
  delete env[LEGACY_SANDBOX_DIR_ENV]
  if (corpusMode) env[SANDBOX_DIR_ENV] = corpusDir
  else delete env[SANDBOX_DIR_ENV]

  const exit = await run(test.cmd, join(runDir, `${test.id}.log`), env)
  const trailProblem = await sliceUiDiag(uiDiagOffset, uiDiagExisted, test.id, join(runDir, `${test.id}.ui-diag.log`))
  if (trailProblem !== null) console.error(`[runner] ${test.id}: ${trailProblem}`)
  await copyFile(join(corpusDir, "server.log"), join(runDir, `${test.id}.server.log`)).catch(() => undefined)

  let rollbackExit = 0
  if (corpusMode) {
    rollbackExit = await run(
      `node src/corpus-rollback.ts --label=${test.id}`,
      join(runDir, `${test.id}.rollback.log`),
      { ...process.env },
    )
  }
  const seconds = Math.round((Date.now() - t0) / 1000)
  rows.push({ id: test.id, exit, rollbackExit, seconds, trailProblem })
  console.log(`[runner] ${test.id}: exit=${exit} rollback=${rollbackExit} за ${seconds}с`)
}

const rowFailed = (aRow: Row): boolean => aRow.exit !== 0 || aRow.rollbackExit !== 0 || aRow.trailProblem !== null
console.log(`\n[runner] ===== СВОДКА (${runDir}) =====`)
for (const row of rows) {
  const verdict = rowFailed(row) ? "FAIL" : "OK"
  const trail = row.trailProblem === null ? "" : ` СЛЕД: ${row.trailProblem}`
  console.log(`  ${row.id}: тест=${row.exit} откат=${row.rollbackExit} ${row.seconds}с ${verdict}${trail}`)
}
const failed = rows.filter(rowFailed)
console.log(`[runner] итог: ${rows.length - failed.length}/${rows.length} OK`)
process.exit(failed.length > 0 ? 1 : 0)
