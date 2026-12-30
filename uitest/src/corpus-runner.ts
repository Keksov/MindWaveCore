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
// не видел никто. F-0120: откат после теста не сошёлся — перед следующим корпусным тестом того же хоста
// откат повторяется; не сошёлся и повтор — тест не запускается («НЕ ЗАПУЩЕН» в сводке, серия красная).
//
// GCY5.1 (план gnauralcity, GCY-D31): хост — у каждого теста свой, из поля `host` его записи. Раннер
// ставит его тесту (и откату) в `HK_UITEST_HOST`, корпус берёт ЭТОГО хоста, след — сервера ЭТОГО хоста.
// Хост раннеру ни о чём не говорит сам: значения хоста процесса (sandbox.ts, corpus-seed.ts) он не
// импортирует — всё по id. До первого теста план сверяется целиком: хост не из реестра или корпусный
// тест хоста без корпуса (или с непосеянным) — отказ, прогон не начат.
//
// Запуск: node src/corpus-runner.ts [--only=T-03,T-04] [--skip=T-15]
//         node src/corpus-runner.ts --no-corpus=gnauralcity [--shard=1/4]   — машина без корпуса (CI, LMX7.7)
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { createWriteStream, existsSync } from "node:fs"
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { corpusOf, persistSectionDiff, PROJECT_FILE_NAME, type HostCorpus, type ProjectPersistFile } from "./corpus-host.ts"
import { DEFAULT_HOST_ID, hasCorpus, uiDiagTrailFor, uitestHost } from "./hosts.ts"
import { needsCorpus, shardOf, withoutCorpus } from "./runner-selection.ts"
import type { UiDiagTrail } from "./ui-diag-trail.ts"
import { SANDBOX_DIR_ENV, UITEST_HOST_ENV } from "./uitest-env.ts"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const testsJsonPath = resolve(uitestDir, "..", "docs", "qa", "tests.json")

const arg = (aName: string): string | undefined =>
  process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")
const noCorpusHost = arg("no-corpus")
const shard = arg("shard")
if (shard !== undefined && noCorpusHost === undefined) throw new Error("--shard делит только набор --no-corpus: корпус и порт у остальных общие")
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
  /**
   * GCY5.1 (GCY-D31): id хоста из `hosts.json`, против которого идёт тест, — его сервер поднимает
   * песочница, его корпус получает корпусный тест. `validate-qa.js` требует поле у каждой записи; раннер
   * без него берёт MindWave (D31: «по умолчанию — MindWave») и говорит об этом строкой.
   */
  readonly host?: string
  /** LMX7.7: песочница своя, но дорожку сценарий копирует из корпуса (runner-selection.ts). */
  readonly corpusTrack?: boolean
  readonly state?: string
  /** LMX7.4: системы, где тест имеет смысл (`process.platform`); нет поля — любая. Причина — рядом, в `platformReason`. */
  readonly platforms?: readonly string[]
  readonly platformReason?: string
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
const noCorpus = noCorpusHost === undefined ? undefined : withoutCorpus(testsJson.tests, noCorpusHost, process.platform)
const only = noCorpus === undefined
  ? arg("only")?.split(",").map((aS) => aS.trim()).filter((aS) => aS !== "")
  : (shard === undefined ? noCorpus : shardOf(noCorpus, shard)).map((aT) => aT.id)
if (only?.length === 0) throw new Error("ни один сценарий не выбран")
const profileName = arg("profile") ?? "full"
const profileFromJson = testsJson.profiles[profileName]
if (only === undefined && profileFromJson === undefined) {
  throw new Error(`неизвестный профиль: ${profileName} (есть: ${Object.keys(testsJson.profiles).join(", ")})`)
}
const profileIds = only ?? profileFromJson ?? []
const planned = profileIds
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
const fitsPlatform = (aTest: TestEntry): boolean => aTest.platforms === undefined || aTest.platforms.includes(process.platform)
const plan = planned.filter(fitsPlatform)
/** LMX7.4: тесты другой системы не запускаются и названы в начале и в сводке — пропуск не должен сойти за зелёный. */
const otherPlatform = planned.filter((aT) => !fitsPlatform(aT))
const sayOtherPlatform = (): void => {
  for (const test of otherPlatform) console.log(`  ${test.id}: НЕ ДЛЯ ЭТОЙ СИСТЕМЫ (${process.platform}) — ${test.platformReason ?? "причина не записана"}`)
}

// GCY5.1 (GCY-D31): хост и корпус каждого теста — сверка ДО прогона. Корпусный тест хоста без корпуса на
// чужом корпусе — прогон не того, что заявлено; на пустой песочнице — зелёный ни о чём. Поэтому отказ.
const hostOf = (aTest: TestEntry): string => aTest.host ?? DEFAULT_HOST_ID
const isCorpusMode = (aTest: TestEntry): boolean => aTest.corpusSafe !== false
const planProblems: string[] = []
for (const test of plan) {
  if (test.host === undefined) {
    console.log(`[runner] ${test.id}: поле host в tests.json не записано — хост ${DEFAULT_HOST_ID} (GCY-D31; validate-qa.js этого не пропустит)`)
  }
  const host = hostOf(test)
  try {
    uitestHost(host)
  } catch (error) {
    planProblems.push(`${test.id}: ${error instanceof Error ? error.message : String(error)}`)
    continue
  }
  if (!needsCorpus(test)) continue
  if (!hasCorpus(host)) {
    planProblems.push(
      `${test.id}: корпусный тест (corpusSafe не false или corpusTrack) на хосте «${host}», у которого нет корпуса uitest — ` +
        `объявите его в HOST_CORPORA (uitest/src/hosts.ts) и посейте, либо запишите тесту corpusSafe:false с причиной (GCY-D31)`,
    )
  } else if (!existsSync(corpusOf(host).metaPath)) {
    planProblems.push(
      `${test.id}: корпус хоста «${host}» объявлен, но не посеян (нет ${corpusOf(host).metaPath}) — ` +
        `${UITEST_HOST_ENV}=${host} node src/corpus-seed.ts (GCY-D31)`,
    )
  }
}
if (planProblems.length > 0) {
  console.error(`[runner] ПЛАН НЕ ИСПОЛНИМ — прогон не начат:\n${planProblems.map((aP) => `  - ${aP}`).join("\n")}`)
  process.exit(1)
}
/** Хосты корпусных тестов плана, в порядке первого появления. */
const corpusHosts = [...new Set(plan.filter(isCorpusMode).map(hostOf))]

/**
 * Окружение дочернего процесса: хост — всегда этого теста (унаследованный не просачивается); каталог готовой
 * песочницы снимается (унаследованный не достаётся тесту, которому корпус давать нельзя) и ставится, только
 * если он дан. Прежнее `MW_SANDBOX_DIR` с GCY6.1 не читает никто — снимать его незачем; заданное, оно даёт в
 * логе теста строку `[host-env]` о снятом имени (uitest-env.ts).
 */
const childEnv = (aHostId: string, aSandboxDir?: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, [UITEST_HOST_ENV]: aHostId }
  delete env[SANDBOX_DIR_ENV]
  if (aSandboxDir !== undefined) env[SANDBOX_DIR_ENV] = aSandboxDir
  return env
}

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
async function sliceUiDiag(
  aTrail: UiDiagTrail,
  aFromOffset: number,
  aExistedBefore: boolean,
  aTestId: string,
  aTargetPath: string,
): Promise<string | null> {
  if (!(await aTrail.exists())) {
    if (aExistedBefore) return `ui-diag.log исчез за время теста — трассы нет: ${aTrail.path}`
    console.log(`[runner] ${aTestId}: ui-diag.log нет ни до, ни после теста — песочницы он не поднимал, среза нет`)
    return null
  }
  const slice = await aTrail.since(aFromOffset)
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
  /** F-0120: тест НЕ запущен — вход корпуса не посевной и повторный откат не сошёлся. */
  readonly notRun: string | null
}
const rows: Row[] = []
// F-0120 (триаж 2026-11-23): хосты, чей корпус последний откат НЕ вернул к посеву. Без этого учёта
// следующий корпусный тест хоста шёл на том, что оставил упавший предыдущий, — ровно то, что CP2.2
// запрещает (оба красных T-02 F-0120 стартовали на ≠ посеве после несошедшегося отката T-05).
const dirtyHosts = new Set<string>()

console.log(`[runner] профиль: ${plan.map((aT) => aT.id).join(", ")}`)
sayOtherPlatform()
for (const host of [...new Set(plan.map(hostOf))]) {
  console.log(`[runner] хост ${host}: ${hasCorpus(host) ? `корпус ${corpusOf(host).dir}` : "корпуса нет (корпусных тестов на нём в плане нет)"}`)
}
console.log(`[runner] артефакты: ${runDir}`)

/** Отпечаток входа корпуса против посева: одна строка в лог перед тестом (CP-D6). Только чтение. */
async function describeCorpusInput(aCorpus: HostCorpus): Promise<string> {
  const meta = await aCorpus.readMeta()
  const sha = createHash("sha256").update(await readFile(await aCorpus.gnauralPath())).digest("hex")
  const parts = [`расписание ${sha.slice(0, 12)} ${sha === meta.gnauralSha256 ? "= посев" : `≠ ПОСЕВ ${meta.gnauralSha256.slice(0, 12)}`}`]
  // F-0061: корневой .gnaural в files/ перехватывает fixturePaths[0] — вход обязан это показывать.
  const rootGnaural = (await readdir(join(aCorpus.dir, "files"), { withFileTypes: true }).catch(() => []))
    .filter((aE) => aE.isFile() && aE.name.toLowerCase().endsWith(".gnaural"))
    .map((aE) => aE.name)
  parts.push(rootGnaural.length === 0 ? "корень files/ чист" : `КОРЕНЬ files/ ПЕРЕХВАЧЕН [${rootGnaural.join(", ")}]`)
  if (meta.persist === undefined) {
    parts.push("персист: ПОСЕВА НЕТ")
    return parts.join("; ")
  }
  for (const project of await aCorpus.listProjects()) {
    if (meta.persist.projects[project.folder] === undefined) {
      parts.push(`персист ${project.folder}: вне посева`)
      continue
    }
    const seed = JSON.parse(await readFile(join(aCorpus.persistSeedDir, project.folder, PROJECT_FILE_NAME), "utf8")) as ProjectPersistFile
    const diff = persistSectionDiff(seed.sections, project.data.sections)
    parts.push(`персист ${project.folder}: ${diff.length === 0 ? `= посев (${Object.keys(project.data.sections).length} секций)` : `≠ ПОСЕВ [${diff.join(", ")}]`}`)
  }
  return parts.join("; ")
}

// Пре-ролл (CP2.2): серия на корпусе начинается с посева, а не с того, что оставили до неё. GCY5.1: по
// одному на каждый хост с корпусными тестами в плане (метка MindWave — прежняя, PRE).
for (const host of corpusHosts) {
  const label = host === DEFAULT_HOST_ID ? "PRE" : `PRE-${host}`
  console.log(`\n[runner] пре-ролл: откат корпуса хоста ${host} к посеву перед серией`)
  const preExit = await run(`node src/corpus-rollback.ts --label=${label}`, join(runDir, `${label}.rollback.log`), childEnv(host))
  if (preExit !== 0) {
    console.error(`[runner] ПРЕ-РОЛЛ НЕ СОШЁЛСЯ (хост ${host}, exit=${preExit}) — вход серии не посевной, прогон не начат: ${join(runDir, `${label}.rollback.log`)}`)
    process.exit(1)
  }
}

for (const test of plan) {
  const corpusMode = isCorpusMode(test)
  const host = hostOf(test)
  // Корпус хоста — и для пути server.log ниже (как до GCY5.1: копия берётся из корпуса и у теста со своей песочницей).
  const corpus = hasCorpus(host) ? corpusOf(host) : null
  // Корпус, который получает тест: у корпусного — его хоста (план сверен выше; corpusOf и так отказал бы громко).
  const sandboxCorpus = corpusMode ? corpusOf(host) : null
  const uiDiagTrail = uiDiagTrailFor(host)
  console.log(`\n[runner] ${test.id} (${test.kind}, хост ${host}${corpusMode ? ", корпус" : ", своя песочница"}): ${test.cmd}`)
  if (!corpusMode) console.log(`[runner] корпус этому тесту не даётся: ${test.corpusUnsafeReason ?? "причина не записана"}`)
  const t0 = Date.now()
  // F-0120: прошлый откат хоста не сошёлся — ещё один откат до теста (второй, как показали прогоны PTB1.4,
  // обычно доводит файл до посева); не сошёлся и он — тест не запускается, строка сводки говорит почему.
  if (corpusMode && dirtyHosts.has(host)) {
    const label = `PRE-${test.id}`
    console.log(`[runner] вход ${test.id}: прошлый откат хоста ${host} не сошёлся — повторный откат (${label})`)
    const retryExit = await run(`node src/corpus-rollback.ts --label=${label}`, join(runDir, `${label}.rollback.log`), childEnv(host))
    if (retryExit !== 0) {
      const reason = `вход не посевной: повторный откат ${label} не сошёлся (exit=${retryExit})`
      console.error(`[runner] ${test.id}: НЕ ЗАПУЩЕН — ${reason}`)
      rows.push({ id: test.id, exit: -1, rollbackExit: retryExit, seconds: Math.round((Date.now() - t0) / 1000), trailProblem: null, notRun: reason })
      continue
    }
    dirtyHosts.delete(host)
  }
  if (sandboxCorpus !== null) console.log(`[runner] вход ${test.id}: ${await describeCorpusInput(sandboxCorpus)}`)
  const uiDiagExisted = await uiDiagTrail.exists()
  const uiDiagOffset = await uiDiagTrail.size()
  // GCY4.4 (GCY-D38): корпус — под новым именем; старое снимается всегда (childEnv). GCY5.1: хост — этого теста.
  const env = childEnv(host, sandboxCorpus?.dir)

  const exit = await run(test.cmd, join(runDir, `${test.id}.log`), env)
  const trailProblem = await sliceUiDiag(uiDiagTrail, uiDiagOffset, uiDiagExisted, test.id, join(runDir, `${test.id}.ui-diag.log`))
  if (trailProblem !== null) console.error(`[runner] ${test.id}: ${trailProblem}`)
  if (corpus !== null) await copyFile(join(corpus.dir, "server.log"), join(runDir, `${test.id}.server.log`)).catch(() => undefined)

  let rollbackExit = 0
  if (corpusMode) {
    rollbackExit = await run(
      `node src/corpus-rollback.ts --label=${test.id}`,
      join(runDir, `${test.id}.rollback.log`),
      childEnv(host),
    )
    if (rollbackExit !== 0) dirtyHosts.add(host)
  }
  const seconds = Math.round((Date.now() - t0) / 1000)
  rows.push({ id: test.id, exit, rollbackExit, seconds, trailProblem, notRun: null })
  console.log(`[runner] ${test.id}: exit=${exit} rollback=${rollbackExit} за ${seconds}с`)
}

const rowFailed = (aRow: Row): boolean => aRow.exit !== 0 || aRow.rollbackExit !== 0 || aRow.trailProblem !== null
console.log(`\n[runner] ===== СВОДКА (${runDir}) =====`)
for (const row of rows) {
  const verdict = rowFailed(row) ? "FAIL" : "OK"
  const trail = row.trailProblem === null ? "" : ` СЛЕД: ${row.trailProblem}`
  if (row.notRun !== null) {
    console.log(`  ${row.id}: НЕ ЗАПУЩЕН — ${row.notRun} ${row.seconds}с FAIL`)
    continue
  }
  console.log(`  ${row.id}: тест=${row.exit} откат=${row.rollbackExit} ${row.seconds}с ${verdict}${trail}`)
}
sayOtherPlatform()
const failed = rows.filter(rowFailed)
console.log(`[runner] итог: ${rows.length - failed.length}/${rows.length} OK`)
process.exit(failed.length > 0 ? 1 : 0)
