// FR1.1 (forest-run): посев ПЕРСИСТЕНТНОГО корпуса из реальной папки владельца.
//
// Корпус — песочница, которую не выбрасывают (FR-D2): files/ с точной копией проекта,
// localappdata/ с журналом/тенью/кэшами и runtime/ переживают прогоны, поэтому журнал растёт от
// прогона к прогону (долгая дистанция, требование владельца 3). Живой файл владельца не трогается
// (FR-D1): временные `.solo-*`/`.tmp-*` рядом с ним — мусор пишущего конвейера, не копируются
// (всё, что начинается с точки).
//
// Запуск: node src/corpus-seed.ts [--source=DIR] [--reseed]
//         HK_UITEST_HOST=<хост> node src/corpus-seed.ts --from-host=<хост-источник>   (GCY5.2, ниже: seedFromHost)
// --reseed СНОСИТ корпус целиком (вместе с накопленным журналом!) и сеет заново — только для
// сознательного перезапуска долгой дистанции с нуля.
//
// GCY5.1 (GCY-D31): корпус — свой на хост. Значения этого модуля — корпус хоста ПРОЦЕССА (`HK_UITEST_HOST`,
// по умолчанию mindwave — `uitest/corpus/forest`, путь прежний); раскладка и чтение по id хоста — в
// corpus-host.ts (ими пользуется раннер), типы и сверка персиста оттуда же реэкспортируются. У хоста без
// объявленного корпуса импорт этого модуля ГРОМКО отказывает: посеять, откатить или открыть корпус, которого
// нет, — значит молча работать на чужом.
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { copyFile, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import {
  corpusOf,
  persistSectionDiff,
  PROJECT_FILE_NAME,
  type CorpusMeta,
  type CorpusProject,
  type CorpusSeededFrom,
  type ProjectPersistFile,
} from "./corpus-host.ts"
import { HOST_CORPORA, processHostId } from "./hosts.ts"
import { commandLineOf } from "./processes.ts"
import { checkScheduleInvariant } from "./schedule-invariant.ts"

export {
  canonicalJson,
  corpusOf,
  persistSectionDiff,
  PROJECT_FILE_NAME,
  sectionFingerprints,
  type CorpusMeta,
  type CorpusPersistSeed,
  type CorpusProject,
  type CorpusSeededFrom,
  type HostCorpus,
  type ProjectPersistFile,
} from "./corpus-host.ts"

/** Корпус хоста процесса; хоста без корпуса — отказ здесь, при импорте. */
export const processCorpus = corpusOf(processHostId())
export const corpusDir = processCorpus.dir
export const corpusMetaPath = processCorpus.metaPath

const DEFAULT_SOURCE = "d:\\bin\\Presets\\Mindstates\\ForestMeditation"

const arg = (aName: string): string | undefined =>
  process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")

const sha256 = (aBuf: Uint8Array): string => createHash("sha256").update(aBuf).digest("hex")

async function seed(aSourceDir: string, aReseed: boolean): Promise<void> {
  if (existsSync(corpusMetaPath) && !aReseed) {
    throw new Error(
      `корпус уже посеян (${corpusMetaPath}); --reseed снесёт его ВМЕСТЕ с накопленным журналом`,
    )
  }
  if (aReseed) {
    await rm(corpusDir, { recursive: true, force: true })
  }
  const filesRoot = join(corpusDir, "files")
  const projectDir = join(filesRoot, basename(aSourceDir))
  for (const dir of [projectDir, join(corpusDir, "runtime"), join(corpusDir, "localappdata")]) {
    await mkdir(dir, { recursive: true })
  }

  const files: { name: string; bytes: number }[] = []
  let gnauralName: string | null = null
  for (const entry of await readdir(aSourceDir, { withFileTypes: true })) {
    // Только файлы и только не-временные: мусор пишущего конвейера начинается с точки.
    if (!entry.isFile() || entry.name.startsWith(".")) {
      continue
    }
    await copyFile(join(aSourceDir, entry.name), join(projectDir, entry.name))
    const bytes = (await readFile(join(projectDir, entry.name))).byteLength
    files.push({ name: entry.name, bytes })
    if (entry.name.toLowerCase().endsWith(".gnaural")) {
      if (gnauralName !== null) {
        throw new Error(`в источнике больше одного .gnaural: ${gnauralName} и ${entry.name}`)
      }
      gnauralName = entry.name
    }
  }
  if (gnauralName === null) {
    throw new Error(`в ${aSourceDir} нет .gnaural`)
  }

  const gnauralPath = join(projectDir, gnauralName)
  const gnauralBuf = await readFile(gnauralPath)
  const violations = await checkScheduleInvariant(gnauralPath)
  if (violations.length > 0) {
    throw new Error(`посеянный файл нарушает QA-I14:\n${violations.map((v) => v.message).join("\n")}`)
  }

  const meta: CorpusMeta = {
    schemaVersion: 1,
    seededAt: new Date().toISOString(),
    source: aSourceDir,
    gnauralName,
    gnauralSha256: sha256(gnauralBuf),
    gnauralBytes: gnauralBuf.byteLength,
    files,
  }
  await writeFile(corpusMetaPath, `${JSON.stringify(meta, null, 2)}\n`)
  console.log(`[corpus] посеян: ${projectDir}`)
  console.log(`[corpus] ${gnauralName}: ${meta.gnauralBytes} байт, sha256=${meta.gnauralSha256}`)
  console.log(`[corpus] файлов: ${files.length}; QA-I14 на посеве: чисто`)
}

// --- GCY5.2 (GCY-D31): посев корпуса хоста КОПИЕЙ корпуса другого хоста --------------------------------------
//
// Зачем. Корпус — свой на хост. Аудио-сценарии переезжают на Gnauralcity, а их ожидания стоят на треке корпуса
// MindWave (точка отсчёта 2026-08-13, sha 4b9b5c72…): исходник владельца `d:\bin\…\ForestMeditation` с тех пор
// ДРУГОЙ трек, сеять из него нельзя. Поэтому корпус нового хоста сеется из корпуса-источника — побайтной копией его
// посевного проекта (`files/<Проект>/`), и только из СОСТОЯНИЯ ПОСЕВА: файл источника обязан совпасть с его
// `gnauralSha256` (иначе — сначала откат источника штатным corpus-rollback).
//
// Чего НЕ копируем и почему. Не копируем localappdata (журнал, тень, кэши): журнал нового корпуса начнётся с первого
// открытия, кэши строит прогрев. Не копируем seed-persist: папка проекта — `<slug>-<sha1 абсолютного пути>`, а
// `project.scp.json` хранит путь источника, так что у копии и папка, и путь, и sha посева — другие. Никаких
// junction/symlink: junction на корпус однажды стёр настоящий корпус сквозь себя (2026-10-14).
//
// Как переносятся предпосылки персиста (`PERSIST_KEEP_SECTIONS`: mute голоса 0 и исключения из микса). Проект
// заводит НАСТОЯЩИЙ сервер хоста: песочница над новым корпусом, POST /api/projects/open — сервер сам кладёт папку и
// путь. Сервер гасится по своему PID (командная строка сверена), и в его `project.scp.json` дописываются ровно эти
// секции из посева источника — тем же приёмом, каким `corpus-seed-persist.ts` нормализует персист при
// остановленном сервере. Дальше — штатная цепочка: corpus-seed-persist (снимок посева), corpus-warmup, пре-ролл.
//
// Запуск: HK_UITEST_HOST=<хост> node src/corpus-seed.ts --from-host=<хост-источник>
/** `files/<Проект>/<файл>` — место файла в корпусе: сам корпус мог приехать копией с другой системы (LMX-D19). */
const seedTail = (aPath: string): string => aPath.split(/[\\/]/u).slice(-3).join("/").toLowerCase()

async function seedFromHost(aFromHostId: string): Promise<void> {
  const toHostId = processHostId()
  const say = (aLine: string): void => console.log(`[corpus --from-host] ${aLine}`)
  if (aFromHostId === toHostId) throw new Error(`--from-host=${aFromHostId}: источник и хост процесса — один хост`)

  // 0. Целевой корпус обязан не существовать ВОВСЕ: посев от хоста сеет только на пустое место и ничего не сносит.
  if (existsSync(corpusDir)) {
    throw new Error(`корпус хоста ${toHostId} уже существует (${corpusDir}) — посев от хоста сеет только на пустое место; ничего не тронуто`)
  }

  // 1. Источник — в состоянии посева.
  const source = corpusOf(aFromHostId)
  const sourceMeta = await source.readMeta()
  const sourceGnaural = await source.gnauralPath()
  const sourceSha = sha256(await readFile(sourceGnaural))
  if (sourceSha !== sourceMeta.gnauralSha256) {
    throw new Error(
      `файл корпуса ${aFromHostId} не на посеве: ${sourceSha.slice(0, 12)}… ≠ посев ${sourceMeta.gnauralSha256.slice(0, 12)}… — ` +
        `сначала откат: HK_UITEST_HOST=${aFromHostId} node src/corpus-rollback.ts; ничего не тронуто`,
    )
  }
  const sourceFilesRoot = join(source.dir, "files")
  const rootGnaural = (await readdir(sourceFilesRoot, { withFileTypes: true }))
    .filter((aE) => aE.isFile() && aE.name.toLowerCase().endsWith(".gnaural"))
    .map((aE) => aE.name)
  if (rootGnaural.length > 0) {
    throw new Error(`в корне ${sourceFilesRoot} чужие .gnaural [${rootGnaural.join(", ")}] (F-0061) — сначала откат источника; ничего не тронуто`)
  }
  const sourceProjectDir = dirname(sourceGnaural)
  const present = new Map<string, number>()
  for (const entry of await readdir(sourceProjectDir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue // мусор пишущего конвейера — его не копирует и посев (FR-D1)
    if (!entry.isFile()) throw new Error(`в ${sourceProjectDir} не файл: ${entry.name} — посев копирует только файлы; ничего не тронуто`)
    present.set(entry.name, (await stat(join(sourceProjectDir, entry.name))).size)
  }
  const expected = new Map(sourceMeta.files.map((aF) => [aF.name, aF.bytes]))
  const mismatch = [...new Set([...present.keys(), ...expected.keys()])]
    .filter((aName) => present.get(aName) !== expected.get(aName))
    .map((aName) => `${aName}: на диске ${present.get(aName) ?? "нет"}, в посеве ${expected.get(aName) ?? "нет"}`)
  if (mismatch.length > 0) {
    throw new Error(`проект корпуса ${aFromHostId} разошёлся со списком посева:\n  ${mismatch.join("\n  ")}\nничего не тронуто`)
  }

  // 2. Посев персиста источника: проект посевного файла и его секции-предпосылки.
  if (sourceMeta.persist === undefined) throw new Error(`у корпуса ${aFromHostId} нет посева персиста — переносить нечего; ничего не тронуто`)
  let persistFolder: string | null = null
  let keep: Record<string, unknown> = {}
  for (const folder of Object.keys(sourceMeta.persist.projects)) {
    const seeded = JSON.parse(await readFile(join(source.persistSeedDir, folder, PROJECT_FILE_NAME), "utf8")) as ProjectPersistFile
    if (seedTail(seeded.source?.path ?? "") !== seedTail(sourceGnaural)) continue
    persistFolder = folder
    keep = Object.fromEntries(Object.entries(seeded.sections).filter(([aName]) => PERSIST_KEEP_SECTIONS.has(aName)))
  }
  const keptNames = Object.keys(keep).sort()
  if (persistFolder === null || keptNames.length !== PERSIST_KEEP_SECTIONS.size) {
    throw new Error(
      `в посеве персиста ${aFromHostId} нет проекта посевного файла с секциями [${[...PERSIST_KEEP_SECTIONS].join(", ")}] ` +
        `(нашлось: ${persistFolder ?? "проекта нет"}, секции [${keptNames.join(", ")}]); ничего не тронуто`,
    )
  }
  say(`источник ${aFromHostId}: ${sourceProjectDir}, sha ${sourceSha.slice(0, 12)}… = посев, файлов ${present.size}; персист ${persistFolder} [${keptNames.join(", ")}]`)

  // 3. Копия — побайтно, только файлы; затем сверка копии с источником.
  await seed(sourceProjectDir, false)
  for (const dir of [corpusDir, join(corpusDir, "files"), join(corpusDir, "files", basename(sourceProjectDir)), join(corpusDir, "localappdata"), join(corpusDir, "runtime")]) {
    if ((await lstat(dir)).isSymbolicLink()) throw new Error(`${dir} — ссылка (junction/symlink), а не каталог: остановлено`)
  }
  const meta = await readCorpusMeta()
  if (meta.gnauralSha256 !== sourceSha) throw new Error(`копия ${meta.gnauralSha256.slice(0, 12)}… ≠ источник ${sourceSha.slice(0, 12)}…: остановлено`)
  for (const file of meta.files) {
    if (expected.get(file.name) !== file.bytes) throw new Error(`копия ${file.name}: ${file.bytes} байт ≠ источник ${String(expected.get(file.name))}: остановлено`)
  }
  if (meta.files.length !== expected.size) throw new Error(`копия: ${meta.files.length} файлов ≠ источник ${expected.size}: остановлено`)
  const seededFrom: CorpusSeededFrom = {
    host: aFromHostId,
    corpus: HOST_CORPORA[aFromHostId] ?? "",
    gnauralSha256: sourceSha,
    persistFolder,
    persistSections: keptNames,
    at: new Date().toISOString(),
  }
  await writeFile(corpusMetaPath, `${JSON.stringify({ ...meta, seededFrom }, null, 2)}\n`)
  say(`копия сверена: sha ${sourceSha.slice(0, 12)}…, файлов ${meta.files.length}, байты совпали; seededFrom записан`)

  // 4. Проект заводит настоящий сервер хоста.
  const targetGnaural = await corpusGnauralPath()
  const { startSandboxServer } = await import("./sandbox.ts")
  const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
  let opened: { id?: string } = {}
  try {
    const response = await fetch(`${sandbox.baseUrl}/api/projects/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: targetGnaural }),
    })
    opened = (await response.json()) as { id?: string }
    if (!response.ok || typeof opened.id !== "string") throw new Error(`POST /api/projects/open: ${response.status} ${JSON.stringify(opened)}`)
    // Останов — по PID этого сервера, со сверкой его командной строки: гасим ровно свой bun хоста, не чужой.
    const commandLine = sandbox.pid === undefined ? "" : commandLineOf(sandbox.pid)
    const ownServer = commandLine.toLowerCase().includes(sandbox.host.bunExe.toLowerCase()) && commandLine.includes(sandbox.host.serverEntry)
    say(`сервер песочницы PID ${String(sandbox.pid)}: ${commandLine}`)
    if (!ownServer) throw new Error(`PID ${String(sandbox.pid)} — не сервер хоста ${sandbox.host.id} (${sandbox.host.bunExe} ${sandbox.host.serverEntry}): останов отменён`)
  } finally {
    await sandbox.stop()
  }
  if (sandbox.pid !== undefined) {
    // Убитому процессу система ещё дописывает конец: ждём, но недолго.
    for (const deadline = Date.now() + 5_000; commandLineOf(sandbox.pid) !== "" && Date.now() < deadline;) await new Promise((aResolve) => setTimeout(aResolve, 100))
    if (commandLineOf(sandbox.pid) !== "") throw new Error(`сервер PID ${sandbox.pid} после останова жив: остановлено`)
  }
  say(`проект заведён сервером: ${opened.id}; сервер остановлен`)

  // 5. Секции-предпосылки — в project.scp.json, заведённый сервером (сервер остановлен).
  const projects = await listCorpusProjects()
  const own = projects.filter((aP) => resolve(aP.data.source?.path ?? "").toLowerCase() === resolve(targetGnaural).toLowerCase())
  if (projects.length !== 1 || own.length !== 1 || own[0]!.folder !== opened.id) {
    throw new Error(`после открытия ждали ровно один проект ${opened.id} посевного файла, нашлось: [${projects.map((aP) => aP.folder).join(", ")}]: остановлено`)
  }
  const project = own[0]!
  await writeProjectPersist(project.filePath, { ...project.data, sections: { ...project.data.sections, ...keep } })
  const written = (await listCorpusProjects())[0]!
  const diff = persistSectionDiff(keep, Object.fromEntries(keptNames.map((aName) => [aName, written.data.sections[aName]])))
  if (diff.length > 0) throw new Error(`секции ${diff.join(", ")} не легли в ${project.filePath}: остановлено`)
  say(`в ${project.folder}/${PROJECT_FILE_NAME} дописаны [${keptNames.join(", ")}] из посева ${aFromHostId}/${persistFolder}`)
  say("дальше — штатная цепочка, по одному:")
  say(`  HK_UITEST_HOST=${toHostId} node src/corpus-seed-persist.ts --yes --reason="…"`)
  say(`  HK_UITEST_HOST=${toHostId} node src/corpus-warmup.ts`)
  say(`  HK_UITEST_HOST=${toHostId} node src/corpus-rollback.ts --label=PRE-${toHostId}`)
}

export async function readCorpusMeta(): Promise<CorpusMeta> {
  return await processCorpus.readMeta()
}

/** Путь посеянного .gnaural внутри корпуса. */
export async function corpusGnauralPath(): Promise<string> {
  return await processCorpus.gnauralPath()
}

// --- Персист настроек проекта (corpus-persist-seed, F-0058) ---------------------------------------
//
// `project.scp.json` каждого проекта корпуса — штатный продуктовый персист (PR-D4): раскладка
// дорожек, вид графиков, окно времени, состояние голосов. Он переживает сценарии, и до F-0058 его
// никто не сеял и не восстанавливал — шесть красных полного прогона R-2026-09-06-01 объяснялись
// именно им. Посев лежит в `seed-persist/<папка>/project.scp.json`, сверка идёт ПО СЕКЦИЯМ (CP-D5):
// `updatedAt` файла меняется при каждой записи и байтовое равенство недостижимо.

/** `localappdata/<корень данных хоста>/projects` корпуса (у MindWave — `KKSoundCore`). */
export const corpusProjectsDir = processCorpus.projectsDir
export const persistSeedDir = processCorpus.persistSeedDir

/**
 * Секции, которые посев НЕ нормализует (владелец, 2026-09-06): mute голоса 0 и исключения из микса —
 * предпосылки аудио-сценариев, а не дрейф раскладки. Всё остальное снимается, и приложение само
 * материализует дефолты при одном открытии (CP-D3).
 */
export const PERSIST_KEEP_SECTIONS: ReadonlySet<string> = new Set(["voiceState", "mixExcluded"])

/** Проекты корпуса, у которых есть `project.scp.json`, в порядке имён папок. */
export async function listCorpusProjects(): Promise<CorpusProject[]> {
  return await processCorpus.listProjects()
}

/** Тот же формат, что у сервера (writeJsonFileAtomic): отступ 2, перевод строки в конце. */
export async function writeProjectPersist(aFilePath: string, aData: ProjectPersistFile): Promise<void> {
  await writeFile(aFilePath, `${JSON.stringify(aData, null, 2)}\n`)
}

/** Короткое описание секций для evidence: дорожки, скрытое, mute — то, из-за чего родилась F-0058. */
export function describePersistSections(aSections: Record<string, unknown>): string {
  const parts: string[] = []
  // QF2 (QF-D7): секция дорожек — `{ lanes, journalAt }`, до QF-D7 — голый массив; посев корпуса хранит старую.
  const lanesRaw = aSections["gtrackLanes"]
  const lanes = Array.isArray(lanesRaw) ? lanesRaw : (lanesRaw as { lanes?: unknown } | null | undefined)?.lanes
  if (Array.isArray(lanes)) {
    const ids = (aKey: string): number[] =>
      lanes.filter((l) => (l as Record<string, unknown>)[aKey] === true).map((l) => (l as { id: number }).id)
    parts.push(`gtrackLanes: дорожек ${lanes.length}, folded [${ids("folded")}], hidden [${ids("hidden")}], curvesHidden [${ids("curvesHidden")}]`)
  }
  const voiceState = aSections["voiceState"]
  if (voiceState !== null && typeof voiceState === "object") {
    const muted = Object.entries(voiceState as Record<string, { muted?: boolean }>).filter(([, v]) => v?.muted === true).map(([k]) => k)
    parts.push(`voiceState: голосов ${Object.keys(voiceState as object).length}, muted [${muted}]`)
  }
  if ("mixExcluded" in aSections) parts.push(`mixExcluded: ${JSON.stringify(aSections["mixExcluded"])}`)
  const rest = Object.keys(aSections).filter((k) => !["gtrackLanes", "voiceState", "mixExcluded"].includes(k)).sort()
  if (rest.length > 0) parts.push(`прочие: ${rest.join(", ")}`)
  return parts.join("; ")
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fromHost = arg("from-host")
  if (fromHost !== undefined) {
    // Посев от хоста ничего не сносит и папку владельца не читает: с --reseed/--source он не сочетается.
    if (process.argv.includes("--reseed") || arg("source") !== undefined) {
      throw new Error("--from-host не сочетается с --reseed и --source")
    }
    await seedFromHost(fromHost)
  } else {
    await seed(arg("source") ?? DEFAULT_SOURCE, process.argv.includes("--reseed"))
  }
}
