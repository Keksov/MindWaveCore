// FR1.1 (forest-run): посев ПЕРСИСТЕНТНОГО корпуса из реальной папки владельца.
//
// Корпус — песочница, которую не выбрасывают (FR-D2): files/ с точной копией проекта,
// localappdata/ с журналом/тенью/кэшами и runtime/ переживают прогоны, поэтому журнал растёт от
// прогона к прогону (долгая дистанция, требование владельца 3). Живой файл владельца не трогается
// (FR-D1): временные `.solo-*`/`.tmp-*` рядом с ним — мусор пишущего конвейера, не копируются
// (всё, что начинается с точки).
//
// Запуск: node src/corpus-seed.ts [--source=DIR] [--reseed]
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
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { corpusOf, type CorpusMeta, type CorpusProject, type ProjectPersistFile } from "./corpus-host.ts"
import { processHostId } from "./hosts.ts"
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
  await seed(arg("source") ?? DEFAULT_SOURCE, process.argv.includes("--reseed"))
}
