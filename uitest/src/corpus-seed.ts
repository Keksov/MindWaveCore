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
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { checkScheduleInvariant } from "./schedule-invariant.ts"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
export const corpusDir = join(uitestDir, "corpus", "forest")
export const corpusMetaPath = join(corpusDir, "initial-meta.json")

const DEFAULT_SOURCE = "d:\\bin\\Presets\\Mindstates\\ForestMeditation"

const arg = (aName: string): string | undefined =>
  process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")

export interface CorpusMeta {
  readonly schemaVersion: 1
  readonly seededAt: string
  readonly source: string
  readonly gnauralName: string
  readonly gnauralSha256: string
  readonly gnauralBytes: number
  readonly files: readonly { readonly name: string; readonly bytes: number }[]
  /**
   * Точка отсчёта перенесена на состояние, которое лежит в корпусе СЕЙЧАС (corpus-rebaseline.ts).
   * Посев при этом не переснимается: файлы, журнал и кэши остаются на месте — меняется только то, с
   * чем откат сверяет файл. Поле пишется только при переносе и объясняет, почему `gnauralSha256`
   * больше не равен тому, что когда-то скопировали из `source`.
   */
  readonly rebaselinedAt?: string
  readonly rebaselineReason?: string
  /**
   * Посев персиста настроек проекта (corpus-persist-seed, F-0058): третий вход сценария рядом с
   * файлом расписания и журналом. Снимается `corpus-seed-persist.ts`, восстанавливается откатом.
   * Отсутствие блока — ошибка отката, а не «нечего восстанавливать» (CP-D5).
   */
  readonly persist?: CorpusPersistSeed
}

export interface CorpusPersistSeed {
  readonly seededAt: string
  readonly reason: string
  /** Папка проекта → sha256 посеянного файла и отсортированный список его секций. */
  readonly projects: Readonly<Record<string, { readonly sha256: string; readonly sections: readonly string[] }>>
}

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
  return JSON.parse(await readFile(corpusMetaPath, "utf8")) as CorpusMeta
}

/** Путь посеянного .gnaural внутри корпуса. */
export async function corpusGnauralPath(): Promise<string> {
  const meta = await readCorpusMeta()
  return join(corpusDir, "files", basename(meta.source), meta.gnauralName)
}

// --- Персист настроек проекта (corpus-persist-seed, F-0058) ---------------------------------------
//
// `project.scp.json` каждого проекта корпуса — штатный продуктовый персист (PR-D4): раскладка
// дорожек, вид графиков, окно времени, состояние голосов. Он переживает сценарии, и до F-0058 его
// никто не сеял и не восстанавливал — шесть красных полного прогона R-2026-09-06-01 объяснялись
// именно им. Посев лежит в `seed-persist/<папка>/project.scp.json`, сверка идёт ПО СЕКЦИЯМ (CP-D5):
// `updatedAt` файла меняется при каждой записи и байтовое равенство недостижимо.

export const corpusProjectsDir = join(corpusDir, "localappdata", "KKSoundCore", "projects")
export const persistSeedDir = join(corpusDir, "seed-persist")
export const PROJECT_FILE_NAME = "project.scp.json"

/**
 * Секции, которые посев НЕ нормализует (владелец, 2026-09-06): mute голоса 0 и исключения из микса —
 * предпосылки аудио-сценариев, а не дрейф раскладки. Всё остальное снимается, и приложение само
 * материализует дефолты при одном открытии (CP-D3).
 */
export const PERSIST_KEEP_SECTIONS: ReadonlySet<string> = new Set(["voiceState", "mixExcluded"])

export interface ProjectPersistFile {
  readonly [extra: string]: unknown
  readonly source?: { readonly path?: string }
  readonly sections: Record<string, unknown>
}

export interface CorpusProject {
  readonly folder: string
  readonly dir: string
  readonly filePath: string
  readonly data: ProjectPersistFile
}

/** Проекты корпуса, у которых есть `project.scp.json`, в порядке имён папок. */
export async function listCorpusProjects(): Promise<CorpusProject[]> {
  const projects: CorpusProject[] = []
  for (const folder of (await readdir(corpusProjectsDir).catch(() => [] as string[])).sort()) {
    const dir = join(corpusProjectsDir, folder)
    const filePath = join(dir, PROJECT_FILE_NAME)
    const raw = await readFile(filePath, "utf8").catch(() => null)
    if (raw === null) continue
    const data = JSON.parse(raw) as ProjectPersistFile
    if (typeof data.sections !== "object" || data.sections === null) continue
    projects.push({ folder, dir, filePath, data })
  }
  return projects
}

/** Тот же формат, что у сервера (writeJsonFileAtomic): отступ 2, перевод строки в конце. */
export async function writeProjectPersist(aFilePath: string, aData: ProjectPersistFile): Promise<void> {
  await writeFile(aFilePath, `${JSON.stringify(aData, null, 2)}\n`)
}

/** JSON с отсортированными ключами — чтобы отпечаток секции не зависел от порядка записи. */
export function canonicalJson(aValue: unknown): string {
  if (Array.isArray(aValue)) return `[${aValue.map(canonicalJson).join(",")}]`
  if (aValue !== null && typeof aValue === "object") {
    const entries = Object.entries(aValue as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`
  }
  return JSON.stringify(aValue)
}

/** Секция → sha256 канонического JSON (12 hex). */
export function sectionFingerprints(aSections: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of Object.keys(aSections).sort()) {
    out[name] = createHash("sha256").update(canonicalJson(aSections[name])).digest("hex").slice(0, 12)
  }
  return out
}

/** Имена секций, которыми два персиста различаются (нет с одной стороны — тоже различие). */
export function persistSectionDiff(aLeft: Record<string, unknown>, aRight: Record<string, unknown>): string[] {
  const left = sectionFingerprints(aLeft)
  const right = sectionFingerprints(aRight)
  const names = new Set([...Object.keys(left), ...Object.keys(right)])
  return [...names].filter((aName) => left[aName] !== right[aName]).sort()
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
