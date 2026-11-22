// GCY3.4 (план gnauralcity, GCY-D24): ЗАМОК ПЕРЕНОСА настроек компонента из базы журнала в файл.
//
// Риск плана дословно: «Перенос настроек из базы BodyMonitor (GCY-D24): ошибка — и MindWave «теряет»
// проекты владельца (корень данных по умолчанию). Мера: перенос копирует и не удаляет, замок на
// перенос, проверка на копии живой базы владельца до коммита». Этот файл — тот замок.
//
// Всё настоящее: база — НАСТОЯЩИЙ LogArchiveStore на временном каталоге (строки пишутся его же
// методами, которыми их писал сервер до шага); перенос — ТА ЖЕ функция `openGnauralSettings`, которую
// зовёт `server.ts` при старте, с той же проверкой умолчаний `checkNewProjectDefaults`. Сверка идёт по
// файлу на диске (разбор JSON) и по СЫРЫМ строкам `app_settings` отдельным соединением SQLite —
// геттеры стора свёртывают негодное в null и «строка не изменилась» не доказали бы.

import { Database } from "bun:sqlite"
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { NewProjectDefaults } from "@gnauralcore/server"
import { GNAURAL_SETTINGS_FILE_NAME, isGnauralSettingsError } from "@gnauralcore/server/testing"
import { createLogArchiveStore, type LogArchiveStore } from "./log-db"
import { openGnauralSettings, type GnauralSettingsMigrationSource } from "./gnaural-settings-migration"

/** Умолчания «как из Настроек» владельца — не те 60 секунд клиентских умолчаний, чтобы совпадение с
 *  чужой константой не могло объяснить зелёное. */
const OWNER_DEFAULTS: NewProjectDefaults = {
  durationSec: 1800,
  baseFreq: 180,
  beatFreq: 4.5,
  volL: 0.4,
  volR: 0.6,
  voiceTypeIndex: 0,
}
const OWNER_ROOT = "D:\\Владелец\\KK Data"

const workRoot = mkdtempSync(join(tmpdir(), "gcy34-migration-"))
afterAll(() => {
  try {
    rmSync(workRoot, { recursive: true, force: true })
  } catch {
    // открытая где-то база держит файл (EBUSY) — это про оснастку, не про перенос
  }
})

let seq = 0
const nextRuntimeDir = (): string => {
  seq += 1
  const dir = join(workRoot, `runtime-${seq}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

const settingsPath = (aRuntimeDir: string): string => join(aRuntimeDir, "var", GNAURAL_SETTINGS_FILE_NAME)
const dbPath = (aRuntimeDir: string): string => join(aRuntimeDir, "var", "mindwave-logs.sqlite")

/** База журнала, как её оставил сервер до шага: строки пишутся методами самого log-db. */
const seedDatabase = (aRuntimeDir: string, aSeed: (aStore: LogArchiveStore) => void): void => {
  const store = createLogArchiveStore(aRuntimeDir)
  try {
    aSeed(store)
  } finally {
    store.close()
  }
}

/** Сырые строки `app_settings` — отдельным соединением, мимо геттеров стора. */
const rawAppSettings = (aRuntimeDir: string): Record<string, string> => {
  const db = new Database(dbPath(aRuntimeDir), { readonly: true })
  try {
    const rows = db.query<{ key: string; value_json: string }, []>("SELECT key, value_json FROM app_settings ORDER BY key").all()
    return Object.fromEntries(rows.map((aRow) => [aRow.key, aRow.value_json]))
  } finally {
    db.close()
  }
}

/** Старт сервера в части настроек: открыть базу каталога рантайма и ту же функцию, что зовёт server.ts. */
const startLikeServer = (aRuntimeDir: string, aLog: string[]): ReturnType<typeof openGnauralSettings> => {
  const archive = createLogArchiveStore(aRuntimeDir)
  try {
    return openGnauralSettings(aRuntimeDir, archive, (aLine) => aLog.push(aLine))
  } finally {
    archive.close()
  }
}

const fileJson = (aRuntimeDir: string): unknown => JSON.parse(readFileSync(settingsPath(aRuntimeDir), "utf8"))

describe("GCY3.4 (GCY-D24): однократный перенос настроек из базы журнала в файл компонента", () => {
  test("корень данных и умолчания владельца переезжают в файл; строки базы на месте и прежние", () => {
    const runtimeDir = nextRuntimeDir()
    seedDatabase(runtimeDir, (aStore) => {
      aStore.updateProjectSettings({ userDataRoot: OWNER_ROOT })
      aStore.updateNewProjectDefaults(OWNER_DEFAULTS)
    })
    const rowsBefore = rawAppSettings(runtimeDir)
    expect(rowsBefore.user_data_root).toBe(JSON.stringify(OWNER_ROOT))
    expect(JSON.parse(rowsBefore.new_project_defaults ?? "null")).toEqual(OWNER_DEFAULTS)
    expect(existsSync(settingsPath(runtimeDir))).toBe(false)

    const log: string[] = []
    const store = startLikeServer(runtimeDir, log)

    expect(store.filePath).toBe(settingsPath(runtimeDir))
    expect(fileJson(runtimeDir)).toEqual({ schemaVersion: 1, userDataRoot: OWNER_ROOT, newProjectDefaults: OWNER_DEFAULTS })
    expect(store.getProjectSettings()).toEqual({ userDataRoot: OWNER_ROOT })
    expect(store.getNewProjectDefaults()).toEqual(OWNER_DEFAULTS)
    // Перенос — копия: строки базы не удалены и не изменены ни на байт.
    expect(rawAppSettings(runtimeDir)).toEqual(rowsBefore)
    // Одна строка лога: что перенесено и куда.
    expect(log.length).toBe(1)
    expect(log[0]).toContain(settingsPath(runtimeDir))
    expect(log[0]).toContain(JSON.stringify(OWNER_ROOT))
    expect(log[0]).toContain(JSON.stringify(OWNER_DEFAULTS))
    // Атомарная запись: рядом с базой только файл настроек, без временных огрызков.
    expect(readdirSync(join(runtimeDir, "var")).filter((aName) => aName.includes(GNAURAL_SETTINGS_FILE_NAME))).toEqual([GNAURAL_SETTINGS_FILE_NAME])
  })

  test("повторный старт с файлом ничего не переносит, даже если в базе значения поменялись", () => {
    const runtimeDir = nextRuntimeDir()
    seedDatabase(runtimeDir, (aStore) => {
      aStore.updateProjectSettings({ userDataRoot: OWNER_ROOT })
      aStore.updateNewProjectDefaults(OWNER_DEFAULTS)
    })
    startLikeServer(runtimeDir, [])
    const fileBefore = readFileSync(settingsPath(runtimeDir), "utf8")

    // Старые строки базы живут дальше; кто-то (старая сборка, руки) их поменял.
    seedDatabase(runtimeDir, (aStore) => {
      aStore.updateProjectSettings({ userDataRoot: "Z:\\Stale" })
      aStore.updateNewProjectDefaults({ ...OWNER_DEFAULTS, baseFreq: 999 })
    })

    const log: string[] = []
    const store = startLikeServer(runtimeDir, log)
    expect(readFileSync(settingsPath(runtimeDir), "utf8")).toBe(fileBefore)
    expect(store.getProjectSettings()).toEqual({ userDataRoot: OWNER_ROOT })
    expect(store.getNewProjectDefaults()).toEqual(OWNER_DEFAULTS)
    expect(log).toEqual([])
  })

  test("значения, сменённые после переноса, переживают перезапуск и не затираются базой", () => {
    const runtimeDir = nextRuntimeDir()
    seedDatabase(runtimeDir, (aStore) => aStore.updateProjectSettings({ userDataRoot: OWNER_ROOT }))
    const first = startLikeServer(runtimeDir, [])
    first.updateUserDataRoot("C:\\Moved Later")
    first.updateNewProjectDefaults(OWNER_DEFAULTS)

    const second = startLikeServer(runtimeDir, [])
    expect(second.read()).toEqual({ userDataRoot: "C:\\Moved Later", newProjectDefaults: OWNER_DEFAULTS })
    // А база по-прежнему держит то, что в ней было до переноса.
    expect(rawAppSettings(runtimeDir).user_data_root).toBe(JSON.stringify(OWNER_ROOT))
    expect(rawAppSettings(runtimeDir).new_project_defaults).toBeUndefined()
  })

  test("при существующем файле база для этих настроек не читается вовсе", () => {
    const runtimeDir = nextRuntimeDir()
    seedDatabase(runtimeDir, (aStore) => aStore.updateProjectSettings({ userDataRoot: OWNER_ROOT }))
    startLikeServer(runtimeDir, [])

    let reads = 0
    const countingSource: GnauralSettingsMigrationSource = {
      getProjectSettings: () => {
        reads += 1
        return { userDataRoot: "Z:\\Must Not Be Read" }
      },
      getNewProjectDefaults: () => {
        reads += 1
        return null
      },
    }
    const store = openGnauralSettings(runtimeDir, countingSource, () => undefined)
    expect(reads).toBe(0)
    expect(store.getProjectSettings()).toEqual({ userDataRoot: OWNER_ROOT })
  })

  test("пустая база (нет строк): файл с умолчаниями — \"\" и null, как вёл себя сервер на пустой базе", () => {
    const runtimeDir = nextRuntimeDir()
    const log: string[] = []
    const store = startLikeServer(runtimeDir, log)

    expect(fileJson(runtimeDir)).toEqual({ schemaVersion: 1, userDataRoot: "", newProjectDefaults: null })
    expect(store.read()).toEqual({ userDataRoot: "", newProjectDefaults: null })
    expect(rawAppSettings(runtimeDir).user_data_root).toBeUndefined()
    expect(log.length).toBe(1)
    expect(log[0]).toContain('userDataRoot="" (not set')
    expect(log[0]).toContain("newProjectDefaults=null")
  })

  test("негодная строка умолчаний в базе переносится как null — ровно то, что сервер видел до шага", () => {
    const runtimeDir = nextRuntimeDir()
    seedDatabase(runtimeDir, (aStore) => {
      aStore.updateProjectSettings({ userDataRoot: OWNER_ROOT })
      aStore.updateNewProjectDefaults({ durationSec: 60 } as unknown as NewProjectDefaults)
    })
    const rowsBefore = rawAppSettings(runtimeDir)

    const store = startLikeServer(runtimeDir, [])
    expect(store.read()).toEqual({ userDataRoot: OWNER_ROOT, newProjectDefaults: null })
    // Негодная строка остаётся в базе как была — перенос её не «чинит».
    expect(rawAppSettings(runtimeDir)).toEqual(rowsBefore)
  })

  test("огрызок временного файла от упавшей записи не мешает: файла нет — перенос состоится", () => {
    const runtimeDir = nextRuntimeDir()
    seedDatabase(runtimeDir, (aStore) => aStore.updateProjectSettings({ userDataRoot: OWNER_ROOT }))
    writeFileSync(join(runtimeDir, "var", `.${GNAURAL_SETTINGS_FILE_NAME}.tmp-crashed`), '{"schemaVersion": 1, "userD')

    const store = startLikeServer(runtimeDir, [])
    expect(store.read()).toEqual({ userDataRoot: OWNER_ROOT, newProjectDefaults: null })
  })

  test("битый файл: старт отказывает громко, файл не тронут, база не перечитывается", () => {
    const runtimeDir = nextRuntimeDir()
    seedDatabase(runtimeDir, (aStore) => aStore.updateProjectSettings({ userDataRoot: OWNER_ROOT }))
    mkdirSync(join(runtimeDir, "var"), { recursive: true })
    const broken = '{"schemaVersion": 1, "userDataRoot": "D:\\\\Half'
    writeFileSync(settingsPath(runtimeDir), broken)

    const log: string[] = []
    let caught: unknown = null
    try {
      startLikeServer(runtimeDir, log)
    } catch (error) {
      caught = error
    }
    expect(isGnauralSettingsError(caught)).toBe(true)
    expect((caught as Error).message).toContain(settingsPath(runtimeDir))
    expect((caught as Error).message).toMatch(/is not valid JSON/)
    // Ни «починки» умолчанием, ни повторного переноса поверх: файл байт в байт прежний.
    expect(readFileSync(settingsPath(runtimeDir), "utf8")).toBe(broken)
    expect(log).toEqual([])
  })
})

// analysis-memory AMS1.2 (F-0131, риск плана «Миграция настроек MindWave»): настройка памяти анализов проходит через
// мигрированный стор хоста. В базе журнала её никогда не было — перенос её не пишет, файл без поля читается
// умолчаниями; записанная после переноса переживает перезапуск, а повторный старт её не затирает.
describe("AMS1.2: analysisMemory через мигрированный стор MindWave", () => {
  test("после переноса — умолчания без поля в файле; записанное переживает перезапуск вместе с корнем", () => {
    const runtimeDir = nextRuntimeDir()
    seedDatabase(runtimeDir, (aStore) => aStore.updateProjectSettings({ userDataRoot: OWNER_ROOT }))
    const first = startLikeServer(runtimeDir, [])
    expect(first.getAnalysisMemory()).toEqual({ keepClosedShown: false, budgetGb: 3 })
    expect(fileJson(runtimeDir)).toEqual({ schemaVersion: 1, userDataRoot: OWNER_ROOT, newProjectDefaults: null })

    expect(first.updateAnalysisMemory({ keepClosedShown: true, budgetGb: 10 })).toEqual({ keepClosedShown: true, budgetGb: 10 })
    const second = startLikeServer(runtimeDir, [])
    expect(second.getAnalysisMemory()).toEqual({ keepClosedShown: true, budgetGb: 10 })
    expect(second.getProjectSettings()).toEqual({ userDataRoot: OWNER_ROOT })
  })
})
