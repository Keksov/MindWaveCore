// GCY5.1 (план gnauralcity, GCY-D31): КОРПУС ХОСТА — РАСКЛАДКА И ЧТЕНИЕ, ПО ID ХОСТА.
//
// Корпус — свой на хост (GCY-D31): каталог объявлен в `HOST_CORPORA` (hosts.ts), внутри — та же раскладка,
// что у корпуса Forest с FR1.1: `files/` (посев проекта), `localappdata/<корень данных хоста>/projects/…`
// (журнал, тень, персист), `runtime/`, `initial-meta.json` (точка отсчёта отката), `seed-persist/`.
//
// Отдельным модулем от corpus-seed.ts, потому что там значения МОДУЛЬНЫЕ — корпус хоста ПРОЦЕССА
// (`corpusDir`, `corpusGnauralPath()` … — их импортируют пробы и сценарии), и для хоста без корпуса импорт
// corpus-seed.ts громко отказывает. Раннеру (corpus-runner.ts) хост процесса ни о чём не говорит: он гоняет
// тесты РАЗНЫХ хостов и берёт корпус каждого по id — отсюда. Импорт этого модуля ничего не читает и не
// бросает; отказ «у хоста нет корпуса» — в `corpusOf`.
import { readdir, readFile } from "node:fs/promises"
import { join, win32 } from "node:path"
import { createHash } from "node:crypto"

import { corpusDirFor, uitestHost } from "./hosts.ts"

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
  /**
   * GCY5.2 (GCY-D31): корпус посеян КОПИЕЙ корпуса другого хоста (`corpus-seed.ts --from-host=<id>`), а не из
   * папки владельца: тогда `source` — каталог проекта в корпусе-источнике, а здесь — чей он и с какой точки
   * отсчёта (sha источника на момент посева; он же — `gnauralSha256` этого корпуса).
   */
  readonly seededFrom?: CorpusSeededFrom
}

export interface CorpusSeededFrom {
  readonly host: string
  /** Каталог корпуса-источника относительно `MindWaveCore/uitest` (`HOST_CORPORA`). */
  readonly corpus: string
  readonly gnauralSha256: string
  /** Папка посеянного проекта источника, из чьего посева персиста взяты секции-предпосылки. */
  readonly persistFolder: string
  readonly persistSections: readonly string[]
  readonly at: string
}

export interface CorpusPersistSeed {
  readonly seededAt: string
  readonly reason: string
  /** Папка проекта → sha256 посеянного файла и отсортированный список его секций. */
  readonly projects: Readonly<Record<string, { readonly sha256: string; readonly sections: readonly string[] }>>
}

export const PROJECT_FILE_NAME = "project.scp.json"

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

/** Корпус одного хоста: пути и чтение. */
export interface HostCorpus {
  readonly hostId: string
  readonly dir: string
  readonly metaPath: string
  /** `localappdata/<корень данных хоста>` внутри корпуса. */
  readonly dataRootDir: string
  readonly projectsDir: string
  readonly persistSeedDir: string
  readMeta(): Promise<CorpusMeta>
  /** Путь посеянного .gnaural внутри корпуса. */
  gnauralPath(): Promise<string>
  /** Проекты корпуса, у которых есть `project.scp.json`, в порядке имён папок. */
  listProjects(): Promise<CorpusProject[]>
}

/** Корпус хоста `aHostId`. Хост не в реестре или корпуса у него нет — отказ (hosts.ts). */
export function corpusOf(aHostId: string): HostCorpus {
  const host = uitestHost(aHostId)
  const dir = corpusDirFor(aHostId)
  const metaPath = join(dir, "initial-meta.json")
  const dataRootDir = join(dir, "localappdata", host.dataRootName)
  const projectsDir = join(dataRootDir, "projects")
  const readMeta = async (): Promise<CorpusMeta> => JSON.parse(await readFile(metaPath, "utf8")) as CorpusMeta
  return {
    hostId: aHostId,
    dir,
    metaPath,
    dataRootDir,
    projectsDir,
    persistSeedDir: join(dir, "seed-persist"),
    readMeta,
    gnauralPath: async () => {
      const meta = await readMeta()
      // win32: путь посева мог быть записан под Windows, а корпус — приехать копией на ВМ (LMX-D19); он режет и «/».
      return join(dir, "files", win32.basename(meta.source), meta.gnauralName)
    },
    listProjects: async () => {
      const projects: CorpusProject[] = []
      for (const folder of (await readdir(projectsDir).catch(() => [] as string[])).sort()) {
        const projectDir = join(projectsDir, folder)
        const filePath = join(projectDir, PROJECT_FILE_NAME)
        const raw = await readFile(filePath, "utf8").catch(() => null)
        if (raw === null) continue
        const data = JSON.parse(raw) as ProjectPersistFile
        if (typeof data.sections !== "object" || data.sections === null) continue
        projects.push({ folder, dir: projectDir, filePath, data })
      }
      return projects
    },
  }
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
