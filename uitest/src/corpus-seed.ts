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

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await seed(arg("source") ?? DEFAULT_SOURCE, process.argv.includes("--reseed"))
}
