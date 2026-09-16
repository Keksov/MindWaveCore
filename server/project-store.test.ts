import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { afterEach, describe, expect, test } from "bun:test"

import {
  DEFAULT_PROJECT_FILE_NAME,
  DOCUMENTS_DIR_NAME,
  PROJECT_FILE_NAME,
  PROJECTS_DIR_NAME,
  SerialQueues,
  TEMP_DIR_NAME,
  UNDO_FILE_NAME,
  UNDO_LOG_DIR_NAME,
  copyProjectsTree,
  resolveProjectLogDir,
  createProjectFileData,
  createProjectStore,
  defaultUserDataRoot,
  isProjectStoreError,
  isSafeProjectId,
  normalizeSourcePath,
  projectDirName,
  projectSlug,
  readProjectFile,
  resolveProjectDir,
  writeProjectFile,
} from "./project-store"
import type { ProjectInfo } from "./project-store"
import { NONAME_TITLE, buildNonameTemplateXml } from "./noname-template"
import { SHADOW_FILE_NAME, readScheduleShadow, writeScheduleShadow } from "./schedule-shadow"
import { createVersionLogStore } from "./version-log-store"
import type { GnauralScheduleData } from "./protocol"
import { extractVoiceBlock, serializeVoiceBlock } from "../../GnauralCore/ui/composables/gtrack-xml"

const expectStoreError = async (aPromise: Promise<unknown>, aStatus: number): Promise<void> => {
  let caught: unknown = null
  try {
    await aPromise
  } catch (error) {
    caught = error
  }
  expect(isProjectStoreError(caught)).toBe(true)
  expect(isProjectStoreError(caught) ? caught.status : 0).toBe(aStatus)
}

const fixtureRoots: string[] = []
/** NP2.1: префикс параметризован ради корня данных с кириллицей — путь владельца на Windows
 *  запросто не-ASCII, и create/reset обязаны его пережить. */
const makeFixtureDir = async (aPrefix = "project-store-"): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), aPrefix))
  fixtureRoots.push(root)
  return root
}

afterEach(async () => {
  const { rm } = await import("node:fs/promises")
  await Promise.all(fixtureRoots.splice(0).map((aRoot) => rm(aRoot, { recursive: true, force: true }).catch(() => undefined)))
})

const HASH8_SUFFIX = /-[0-9a-f]{8}$/

describe("project identity + folder layout (PR1.1 / PR-D2, PR-D3)", () => {
  test("the same file in a different path case lands in the same project dir", () => {
    const path = join(tmpdir(), "kksc-id", "MySchedule.gnaural")
    expect(projectDirName(path.toUpperCase())).toBe(projectDirName(path.toLowerCase()))
    expect(projectDirName(path)).toMatch(HASH8_SUFFIX)
  })

  test("different directories with the same basename get different projects", () => {
    const first = join(tmpdir(), "kksc-a", "song.gnaural")
    const second = join(tmpdir(), "kksc-b", "song.gnaural")
    expect(projectDirName(first)).not.toBe(projectDirName(second))
    expect(projectDirName(first).startsWith("song-")).toBe(true)
  })

  test("slug keeps cyrillic, replaces forbidden/whitespace chars, strips the extension", () => {
    expect(projectSlug(join(tmpdir(), "Мой Файл (v2).gnaural"))).toBe("мой_файл_(v2)")
    expect(projectSlug(join(tmpdir(), 'a<B>c"D.gnaural'))).toBe("a_b_c_d")
  })

  test("slug caps the length at 40 chars", () => {
    const slug = projectSlug(join(tmpdir(), `${"x".repeat(60)}.gnaural`))
    expect(slug).toBe("x".repeat(40))
  })

  test("degenerate names fall back to a usable slug", () => {
    expect(projectSlug(join(tmpdir(), ".gnaural"))).toBe("gnaural")
    expect(projectSlug(join(tmpdir(), "___.gnaural"))).toBe("project")
  })

  test("resolveProjectDir puts the project under <root>/projects/<slug>-<hash8>", () => {
    const root = join(tmpdir(), "kksc-root")
    const source = join(tmpdir(), "presets", "Alpha.gnaural")
    const dir = resolveProjectDir(root, source)
    expect(dir).toBe(join(root, PROJECTS_DIR_NAME, projectDirName(source)))
    expect(dir).toMatch(HASH8_SUFFIX)
  })

  test("an empty path is rejected with a 400 ProjectStoreError", () => {
    let caught: unknown = null
    try {
      normalizeSourcePath("   ")
    } catch (error) {
      caught = error
    }
    expect(isProjectStoreError(caught)).toBe(true)
    expect(isProjectStoreError(caught) ? caught.status : 0).toBe(400)
  })
})

describe("project.scp.json storage (PR1.2 / PR-D4, PR-D7)", () => {
  const sampleSource = (aDir: string) => ({
    path: join(aDir, "Sample.gnaural"),
    sizeBytes: 123,
    modifiedAtMs: 456789,
  })

  test("write/read round-trip preserves the data and leaves no temp files", async () => {
    const dir = await makeFixtureDir()
    const data = createProjectFileData(sampleSource(dir))
    await writeProjectFile(dir, { ...data, sections: { view: { zoom: 2 } } })

    const loaded = await readProjectFile(dir)
    expect(loaded).not.toBeNull()
    expect(loaded?.source).toEqual(data.source)
    expect(loaded?.sections).toEqual({ view: { zoom: 2 } })

    const names = await readdir(dir)
    expect(names.filter((aName) => aName.includes(".tmp-"))).toEqual([])
  })

  test("unknown sections and unknown top-level fields survive a rewrite", async () => {
    const dir = await makeFixtureDir()
    const data = createProjectFileData(sampleSource(dir))
    const foreign = {
      ...data,
      futureTopLevel: { anything: true },
      sections: { fromFutureSubsystem: [1, 2, 3] },
    }
    await writeFile(join(dir, PROJECT_FILE_NAME), JSON.stringify(foreign, null, 2))

    const loaded = await readProjectFile(dir)
    expect(loaded).not.toBeNull()
    await writeProjectFile(dir, {
      ...loaded!,
      sections: { ...loaded!.sections, view: { zoom: 1 } },
    })

    const raw = await readFile(join(dir, PROJECT_FILE_NAME), "utf8")
    const reread = JSON.parse(raw) as Record<string, unknown>
    expect(reread.futureTopLevel).toEqual({ anything: true })
    expect((reread.sections as Record<string, unknown>).fromFutureSubsystem).toEqual([1, 2, 3])
    expect((reread.sections as Record<string, unknown>).view).toEqual({ zoom: 1 })
  })

  test("a missing file reads as null without side effects", async () => {
    const dir = await makeFixtureDir()
    expect(await readProjectFile(dir)).toBeNull()
    expect(await readdir(dir)).toEqual([])
  })

  test("corrupt JSON is moved aside to .broken-<ts>, original bytes preserved", async () => {
    const dir = await makeFixtureDir()
    await writeFile(join(dir, PROJECT_FILE_NAME), "{ not json")

    expect(await readProjectFile(dir)).toBeNull()
    expect(existsSync(join(dir, PROJECT_FILE_NAME))).toBe(false)

    const names = await readdir(dir)
    const broken = names.filter((aName) => aName.startsWith(`${PROJECT_FILE_NAME}.broken-`))
    expect(broken.length).toBe(1)
    expect(await readFile(join(dir, broken[0]!), "utf8")).toBe("{ not json")
  })

  test("a foreign schemaVersion is treated as broken, not silently rewritten", async () => {
    const dir = await makeFixtureDir()
    const data = createProjectFileData(sampleSource(dir))
    await writeFile(join(dir, PROJECT_FILE_NAME), JSON.stringify({ ...data, schemaVersion: 99 }))

    expect(await readProjectFile(dir)).toBeNull()
    const names = await readdir(dir)
    expect(names.some((aName) => aName.startsWith(`${PROJECT_FILE_NAME}.broken-`))).toBe(true)
  })

  test("SerialQueues: same key runs sequentially, different keys interleave, rejection does not poison the queue", async () => {
    const queues = new SerialQueues()
    const order: string[] = []
    let releaseFirst = () => {}
    const firstGate = new Promise<void>((aResolve) => {
      releaseFirst = aResolve
    })

    const first = queues.run("a", async () => {
      await firstGate
      order.push("a1")
    })
    const second = queues.run("a", async () => {
      order.push("a2")
    })
    const other = queues.run("b", async () => {
      order.push("b1")
    })

    await other
    expect(order).toEqual(["b1"])

    releaseFirst()
    await Promise.all([first, second])
    expect(order).toEqual(["b1", "a1", "a2"])

    await expect(queues.run("a", async () => {
      throw new Error("boom")
    })).rejects.toThrow("boom")
    await queues.run("a", async () => {
      order.push("a3")
    })
    expect(order).toEqual(["b1", "a1", "a2", "a3"])
  })
})

describe("ProjectStore core API (PR1.3 / PR-D5, PR-D8)", () => {
  const makeStoreFixture = async (): Promise<{ root: string; sourceDir: string; store: ReturnType<typeof createProjectStore> }> => {
    const root = await makeFixtureDir()
    const sourceDir = await makeFixtureDir()
    const store = createProjectStore({ resolveUserDataRoot: () => root })
    return { root, sourceDir, store }
  }

  const makeSourceFile = async (aDir: string, aName: string, aContent = "<gnaural/>"): Promise<string> => {
    const path = join(aDir, aName)
    await writeFile(path, aContent)
    return path
  }

  test("openProject provisions the folder + scp.json; reopening (any path case) finds the same project", async () => {
    const { root, sourceDir, store } = await makeStoreFixture()
    const source = await makeSourceFile(sourceDir, "Alpha.gnaural")

    const first = await store.openProject(source)
    expect(first.sourceStatus).toBe("ok")
    expect(existsSync(join(root, PROJECTS_DIR_NAME, first.id, PROJECT_FILE_NAME))).toBe(true)

    const second = await store.openProject(source.toUpperCase())
    expect(second.id).toBe(first.id)
    expect(second.source.path).toBe(first.source.path)

    const dirs = await readdir(join(root, PROJECTS_DIR_NAME))
    expect(dirs).toEqual([first.id])
  })

  test("openProject refreshes the source fingerprint after the file changes", async () => {
    const { sourceDir, store } = await makeStoreFixture()
    const source = await makeSourceFile(sourceDir, "grow.gnaural", "12345")

    const first = await store.openProject(source)
    expect(first.source.sizeBytes).toBe(5)

    await writeFile(source, "1234567890")
    const second = await store.openProject(source)
    expect(second.source.sizeBytes).toBe(10)
  })

  test("openProject on a missing source file fails with 404", async () => {
    const { sourceDir, store } = await makeStoreFixture()
    await expectStoreError(store.openProject(join(sourceDir, "nope.gnaural")), 404)
  })

  test("sections: put/get round-trip, null deletes, unknown project 404, bad name 400", async () => {
    const { sourceDir, store } = await makeStoreFixture()
    const source = await makeSourceFile(sourceDir, "sec.gnaural")
    const info = await store.openProject(source)

    await store.putSection(info.id, "gtrackLanes", { order: [2, 1] })
    expect(await store.getSection(info.id, "gtrackLanes")).toEqual({ order: [2, 1] })
    expect(await store.getSection(info.id, "absent")).toBeNull()

    const afterDelete = await store.putSection(info.id, "gtrackLanes", null)
    expect(afterDelete.sections).toEqual([])

    await expectStoreError(store.putSection("ghost-00000000", "view", {}), 404)
    await expectStoreError(store.getSection(info.id, "bad name!"), 400)
  })

  test("undoJournalBytes counts only the undo-log folder (UR-D3): a stray undo.json is invisible", async () => {
    const { root, sourceDir, store } = await makeStoreFixture()
    const source = await makeSourceFile(sourceDir, "footprint.gnaural")
    const opened = await store.openProject(source)
    expect(opened.undoJournalBytes).toBeNull()

    // A stray legacy undo.json (nothing produces these anymore) is not counted.
    await writeFile(
      join(root, PROJECTS_DIR_NAME, opened.id, UNDO_FILE_NAME),
      `${JSON.stringify({ schemaVersion: 1, updatedAt: "x", journal: { entries: ["legacy"] } })}\n`,
    )
    expect((await store.getProject(opened.id))?.undoJournalBytes).toBeNull()

    const logDir = join(root, PROJECTS_DIR_NAME, opened.id, UNDO_LOG_DIR_NAME)
    const { mkdir } = await import("node:fs/promises")
    await mkdir(logDir, { recursive: true })
    await writeFile(join(logDir, "seg-00000001.jsonl"), "x".repeat(100))
    await writeFile(join(logDir, "refs.json"), "y".repeat(20))
    expect((await store.getProject(opened.id))?.undoJournalBytes).toBe(120)
  })

  test("deleteProject removes only a real project folder; evil ids are rejected", async () => {
    const { root, sourceDir, store } = await makeStoreFixture()
    const source = await makeSourceFile(sourceDir, "del.gnaural")
    const info = await store.openProject(source)

    expect(isSafeProjectId("../escape-00000000")).toBe(false)
    await expectStoreError(store.deleteProject("../escape-00000000"), 400)
    await expectStoreError(store.deleteProject("ghost-00000000"), 404)

    await store.deleteProject(info.id)
    expect(existsSync(join(root, PROJECTS_DIR_NAME, info.id))).toBe(false)
  })

  test("relink keeps the id and folder; reopening by the new path finds the project via the scan fallback", async () => {
    const { sourceDir, store } = await makeStoreFixture()
    const oldSource = await makeSourceFile(sourceDir, "old-name.gnaural")
    const newSource = await makeSourceFile(sourceDir, "new-name.gnaural")

    const info = await store.openProject(oldSource)
    await store.putSection(info.id, "view", { zoom: 3 })

    const relinked = await store.relinkProject(info.id, newSource)
    expect(relinked.id).toBe(info.id)
    expect(relinked.source.path).toBe(normalizeSourcePath(newSource))

    const reopened = await store.openProject(newSource)
    expect(reopened.id).toBe(info.id)
    expect(await store.getSection(reopened.id, "view")).toEqual({ zoom: 3 })
  })

  test("getProject reports a deleted source as missing; listProjects sorts by updatedAt and skips broken dirs without touching them", async () => {
    const { root, sourceDir, store } = await makeStoreFixture()
    const first = await makeSourceFile(sourceDir, "first.gnaural")
    const second = await makeSourceFile(sourceDir, "second.gnaural")

    const firstInfo = await store.openProject(first)
    await new Promise((aResolve) => setTimeout(aResolve, 5))
    const secondInfo = await store.openProject(second)

    const { rm: rmFile } = await import("node:fs/promises")
    await rmFile(first, { force: true })
    const refreshed = await store.getProject(firstInfo.id)
    expect(refreshed?.sourceStatus).toBe("missing")

    const brokenDir = join(root, PROJECTS_DIR_NAME, "broken-deadbeef")
    const { mkdir: mkdirP } = await import("node:fs/promises")
    await mkdirP(brokenDir, { recursive: true })
    await writeFile(join(brokenDir, PROJECT_FILE_NAME), "{ not json")

    const listed = await store.listProjects()
    expect(listed.map((aInfo) => aInfo.id)).toEqual([secondInfo.id, firstInfo.id])
    expect(await readFile(join(brokenDir, PROJECT_FILE_NAME), "utf8")).toBe("{ not json")
  })
})

describe("export/import bundle (PR5.1+PR5.2 / PR-D10)", () => {
  test("export -> import on another root restores sections and the undo LOG byte-for-byte (S15)", async () => {
    const rootA = await makeFixtureDir()
    const rootB = await makeFixtureDir()
    const sourceDir = await makeFixtureDir()
    const source = join(sourceDir, "bundle.gnaural")
    await writeFile(source, "<gnaural/>")

    const versionLogA = createVersionLogStore()
    const storeA = createProjectStore({ resolveUserDataRoot: () => rootA, versionLog: versionLogA })
    const info = await storeA.openProject(source)
    await storeA.putSection(info.id, "view", { zoom: 4 })

    // Seed a log with a graft root, an orphan branch and refs — the shapes GC leaves behind.
    const logDirA = join(rootA, PROJECTS_DIR_NAME, info.id, UNDO_LOG_DIR_NAME)
    await versionLogA.append(
      logDirA,
      [
        { cid: "r", parent: null, type: "snapshot", atMs: 1, payload: { sig: "s" } },
        { cid: "a", parent: "r", type: "delta", atMs: 2, payload: { v: 1 } },
        { cid: "b", parent: "a", type: "delta", atMs: 3, payload: { v: 2 } },
      ],
      { advanceMain: true },
    )
    await versionLogA.append(logDirA, [{ cid: "orphan", parent: "r", type: "delta", atMs: 4, payload: null }], {})
    await versionLogA.putRefs(logDirA, { head: "a", tags: { pin: "b" } })
    const sourceCommits = await versionLogA.listCommits(logDirA)
    const sourceRefs = await versionLogA.getRefs(logDirA)

    const bundle = await storeA.exportProject(info.id)
    expect(bundle.kind).toBe("SoundCoreProjectExport")
    expect(bundle.undoLog?.commits).toEqual(sourceCommits)
    expect(bundle.undoLog?.refs).toEqual(sourceRefs)
    expect(bundle.undo).toBeUndefined()

    const versionLogB = createVersionLogStore()
    const storeB = createProjectStore({ resolveUserDataRoot: () => rootB, versionLog: versionLogB })
    const imported = await storeB.importProject(JSON.parse(JSON.stringify(bundle)), false)
    expect(imported.id).toBe(info.id)
    expect(await storeB.getSection(imported.id, "view")).toEqual({ zoom: 4 })

    const logDirB = join(rootB, PROJECTS_DIR_NAME, imported.id, UNDO_LOG_DIR_NAME)
    expect(await versionLogB.listCommits(logDirB)).toEqual(sourceCommits)
    expect(await versionLogB.getRefs(logDirB)).toEqual(sourceRefs)
  })

  test("a pre-VL bundle's legacy `undo` journal is ignored on import (UR-D2): no undo.json, empty log", async () => {
    const root = await makeFixtureDir()
    const sourceDir = await makeFixtureDir()
    const source = join(sourceDir, "old-bundle.gnaural")
    await writeFile(source, "<gnaural/>")

    const versionLog = createVersionLogStore()
    const store = createProjectStore({ resolveUserDataRoot: () => root, versionLog })
    const info = await store.openProject(source)
    const bundle = await store.exportProject(info.id)
    const legacyBundle = { ...JSON.parse(JSON.stringify(bundle)), undo: { version: 3, steps: [] } }

    // Overwrite-import over a dir still holding a stale undo.json: swept, never read back.
    await writeFile(
      join(root, PROJECTS_DIR_NAME, info.id, UNDO_FILE_NAME),
      `${JSON.stringify({ schemaVersion: 1, updatedAt: "x", journal: { version: 3, steps: [] } })}\n`,
    )
    const imported = await store.importProject(legacyBundle, true)
    expect(existsSync(join(root, PROJECTS_DIR_NAME, imported.id, UNDO_FILE_NAME))).toBe(false)
    expect(await versionLog.listCommits(join(root, PROJECTS_DIR_NAME, imported.id, UNDO_LOG_DIR_NAME))).toEqual([])
  })

  test("import conflicts with 409 unless overwrite; junk bundles are rejected with 400", async () => {
    const root = await makeFixtureDir()
    const sourceDir = await makeFixtureDir()
    const source = join(sourceDir, "clash.gnaural")
    await writeFile(source, "<gnaural/>")

    const store = createProjectStore({ resolveUserDataRoot: () => root })
    const info = await store.openProject(source)
    await store.putSection(info.id, "view", { zoom: 1 })
    const bundle = await store.exportProject(info.id)

    await store.putSection(info.id, "view", { zoom: 9 })
    await expectStoreError(store.importProject(bundle, false), 409)
    expect(await store.getSection(info.id, "view")).toEqual({ zoom: 9 })

    const overwritten = await store.importProject(bundle, true)
    expect(overwritten.id).toBe(info.id)
    expect(await store.getSection(info.id, "view")).toEqual({ zoom: 1 })

    await expectStoreError(store.importProject({ nope: true }, false), 400)
  })
})

describe("copyProjectsTree (PR3.2 / PR-D6)", () => {
  test("copies project folders recursively, skips existing destinations, leaves the source intact", async () => {
    const fromRoot = await makeFixtureDir()
    const toRoot = await makeFixtureDir()
    const sourceDir = await makeFixtureDir()
    const store = createProjectStore({ resolveUserDataRoot: () => fromRoot })

    await writeFile(join(sourceDir, "one.gnaural"), "<gnaural/>")
    await writeFile(join(sourceDir, "two.gnaural"), "<gnaural/>")
    const first = await store.openProject(join(sourceDir, "one.gnaural"))
    await writeFile(
      join(fromRoot, PROJECTS_DIR_NAME, first.id, UNDO_FILE_NAME),
      `${JSON.stringify({ schemaVersion: 1, updatedAt: "x", journal: { entries: [1] } })}\n`,
    )
    const second = await store.openProject(join(sourceDir, "two.gnaural"))

    const summary = await copyProjectsTree(fromRoot, toRoot)
    expect(summary).toEqual({ copied: 2, skipped: 0 })
    expect(existsSync(join(toRoot, PROJECTS_DIR_NAME, first.id, PROJECT_FILE_NAME))).toBe(true)
    expect(existsSync(join(toRoot, PROJECTS_DIR_NAME, first.id, UNDO_FILE_NAME))).toBe(true)
    expect(existsSync(join(fromRoot, PROJECTS_DIR_NAME, second.id, PROJECT_FILE_NAME))).toBe(true)

    const again = await copyProjectsTree(fromRoot, toRoot)
    expect(again).toEqual({ copied: 0, skipped: 2 })
  })

  test("same root or missing source tree is a no-op", async () => {
    const root = await makeFixtureDir()
    expect(await copyProjectsTree(root, root)).toEqual({ copied: 0, skipped: 0 })
    const empty = await makeFixtureDir()
    expect(await copyProjectsTree(empty, root)).toEqual({ copied: 0, skipped: 0 })
  })
})

describe("defaultUserDataRoot (PR1.4 / PR-D6)", () => {
  test("resolves to %LOCALAPPDATA%\\KKSoundCore when LOCALAPPDATA is set", () => {
    const original = process.env.LOCALAPPDATA
    process.env.LOCALAPPDATA = join(tmpdir(), "local-app-data")
    try {
      expect(defaultUserDataRoot()).toBe(join(tmpdir(), "local-app-data", "KKSoundCore"))
    } finally {
      if (original === undefined) {
        delete process.env.LOCALAPPDATA
      } else {
        process.env.LOCALAPPDATA = original
      }
    }
  })
})

// JF4.2 (JF-D23): the routing used to take a log NAME from the client and answer with a draft log
// under track-drafts/, so these tests pinned the traversal defence as much as the routing. Drafts are
// gone; a project has exactly one log directory and no name to validate.
describe("project log dir routing", () => {
  const dir = join("C:", "data", "projects", "demo-1234abcd")

  test("a project addresses its one undo log", () => {
    expect(resolveProjectLogDir(dir)).toBe(join(dir, UNDO_LOG_DIR_NAME))
  })
})

// F-0011 (2026-08-08, владелец: «Почини F-0011»): конвейер рендера пишет временный вход рядом с
// исходником (`.solo-<pid>-<uuid>.gnaural`, `.sl-…`, `.pm-…` — иначе Gnaural не найдёт preparse-
// генераторы и PCM-файлы), и для этого файла заводился НАСТОЯЩИЙ проект: каталог, журнал и тень на
// 161 КБ. Файл живёт секунду, проект остаётся сиротой. Замечено метрикой корпуса: projects 1 -> 2,
// segBytes и shadowBytes ровно удвоились.
describe("временные входы рендера не становятся проектами (F-0011)", () => {
  const makeFixture = async (): Promise<{ root: string; sourceDir: string; store: ReturnType<typeof createProjectStore> }> => {
    const root = await makeFixtureDir()
    const sourceDir = await makeFixtureDir()
    return { root, sourceDir, store: createProjectStore({ resolveUserDataRoot: () => root }) }
  }
  const write = async (aDir: string, aName: string): Promise<string> => {
    const path = join(aDir, aName)
    await writeFile(path, "<gnaural/>")
    return path
  }

  test("openProject отказывает для файла, имя которого начинается с точки, и НИЧЕГО не создаёт", async () => {
    const { root, sourceDir, store } = await makeFixture()
    for (const name of [
      ".solo-664-f6caf737.gnaural",   // spectrogram-audio-source: withRenderInputFile("solo")
      ".solor-39716-51420fec.gnaural", // он же для ranged-рендера
      ".sl-1192-4b14cde0.gnaural",     // server.ts: однолуповая копия
      ".pm-14880-2906d606.gnaural",    // server.ts: копия с project mute
      ".ForestMeditation.gnaural.tmp-2d4f14d3.gnaural", // атомарная запись редактора
    ]) {
      await expectStoreError(store.openProject(await write(sourceDir, name)), 400)
    }
    // Ни одного каталога проекта: временный файл не оставляет следа в хранилище.
    const projectsRoot = join(root, PROJECTS_DIR_NAME)
    const created = existsSync(projectsRoot) ? await readdir(projectsRoot) : []
    expect(created).toEqual([])
  })

  test("НЕГАТИВНЫЙ: обычный файл открывается как раньше — точка внутри имени не мешает", async () => {
    const { store, sourceDir } = await makeFixture()
    const normal = await store.openProject(await write(sourceDir, "ForestMeditation.gnaural"))
    expect(normal.id.length).toBeGreaterThan(0)
    const dotted = await store.openProject(await write(sourceDir, "v1.2 mix.gnaural"))
    expect(dotted.id.length).toBeGreaterThan(0)
    expect(dotted.id).not.toBe(normal.id)
  })
})

// project-temp-files PTF1.2/PTF2.1 (владелец 2026-08-10: «временные файлы не должны появляться в
// папке рядом с gnaural файлом»). Резолвер — единственное место, которое решает, куда лягут рабочие
// копии, поэтому замок стоит здесь: прогон интерфейса на корпусе до этой ветки рендера не доходит и
// был бы зелёным при любой починке.
describe("resolveTempDir — куда ложатся рабочие копии расписания (PTF1.2)", () => {
  const makeFixture = async (): Promise<{ store: ReturnType<typeof createProjectStore>; sourceDir: string; root: string }> => {
    const root = await mkdtemp(join(tmpdir(), "ptf-root-"))
    const sourceDir = await mkdtemp(join(tmpdir(), "ptf-src-"))
    return { store: createProjectStore({ resolveUserDataRoot: () => root }), sourceDir, root }
  }

  test("у открытого проекта копии идут в его tmp", async () => {
    const { store, sourceDir } = await makeFixture()
    const source = join(sourceDir, "Schedule.gnaural")
    await writeFile(source, "<gnaural/>")
    const info = await store.openProject(source)

    expect(await store.resolveTempDir(source)).toBe(join(info.dir, "tmp"))
  })

  test("вход рендера — уже копия в tmp проекта: возвращается ТА ЖЕ папка, а не null", async () => {
    const { store, sourceDir } = await makeFixture()
    const source = join(sourceDir, "Schedule.gnaural")
    await writeFile(source, "<gnaural/>")
    const info = await store.openProject(source)
    const tempDir = (await store.resolveTempDir(source)) as string
    // Двухступенчатый рендер: соло-копия, а от неё — диапазонная. Именно на втором шаге .slr уезжал
    // обратно к исходнику, потому что имя копии начинается с точки.
    const nested = join(tempDir, ".solor-123-11111111-2222-3333-4444-555555555555.gnaural")
    await writeFile(nested, "<gnaural/>")

    expect(await store.resolveTempDir(nested)).toBe(join(info.dir, "tmp"))
  })

  test("служебный файл рядом с исходником проектом не становится (F-0011) — null", async () => {
    const { store, sourceDir } = await makeFixture()
    const hidden = join(sourceDir, ".solor-123-11111111-2222-3333-4444-555555555555.gnaural")
    await writeFile(hidden, "<gnaural/>")

    expect(await store.resolveTempDir(hidden)).toBeNull()
  })

  test("проекта ещё нет — null, и папка проекта НЕ создаётся", async () => {
    const { store, sourceDir, root } = await makeFixture()
    const source = join(sourceDir, "Untouched.gnaural")
    await writeFile(source, "<gnaural/>")

    expect(await store.resolveTempDir(source)).toBeNull()
    expect(await readdir(join(root, "projects")).catch(() => [])).toEqual([])
  })
})

// --- new-project NP2.1 (NP-D1, NP-D2, NP-D3, NP-D16): проект по умолчанию ----------------------
//
// Ручки create-default/reset-default — единственное место, где сервер САМ пишет документ. Замки
// стоят здесь, а не у маршрута, потому что здесь же живут оба правила, которые легко разъехаться:
// «noname — обычный проект» (папка, журнал и tmp по общему правилу, NP-D1) и «сервер умолчаний не
// знает» (NP-D16 — присланное либо проходит проверку формы, либо это 400, и своего значения
// сервер не подставляет никогда).

const NP_DEFAULTS = {
  durationSec: 60,
  baseFreq: 200,
  beatFreq: 10,
  volL: 0.5,
  volR: 0.4,
  voiceTypeIndex: 0,
} as const

const NP_DEFAULT_FIELDS = ["durationSec", "baseFreq", "beatFreq", "volL", "volR", "voiceTypeIndex"] as const

interface DefaultProjectFixture {
  readonly root: string
  readonly store: ReturnType<typeof createProjectStore>
  readonly versionLog: ReturnType<typeof createVersionLogStore>
  /** Путь, который ручка обязана вернуть: `<root>/documents/noname.gnaural`. */
  readonly path: string
}

const makeDefaultProjectFixture = async (aPrefix?: string): Promise<DefaultProjectFixture> => {
  const root = resolve(await makeFixtureDir(aPrefix))
  const versionLog = createVersionLogStore()
  return {
    root,
    versionLog,
    store: createProjectStore({ resolveUserDataRoot: () => root, versionLog }),
    path: join(root, DOCUMENTS_DIR_NAME, DEFAULT_PROJECT_FILE_NAME),
  }
}

describe("проект по умолчанию noname: create-default (NP2.1 / NP-D1, NP-D2)", () => {
  test("файла нет — создаются и файл в documents/, и папка проекта по общему правилу", async () => {
    const { root, store, path } = await makeDefaultProjectFixture()

    const result = await store.createDefaultProject(NP_DEFAULTS)

    expect(result.created).toBe(true)
    expect(result.path).toBe(path)
    expect(existsSync(path)).toBe(true)
    expect(await readFile(path, "utf8")).toBe(buildNonameTemplateXml(NP_DEFAULTS))

    // NP-D1: никакого спецслучая — папка называется <slug>-<hash8> от пути файла, как у любого
    // другого проекта, и в ней лежит обычный project.scp.json.
    const dir = join(root, PROJECTS_DIR_NAME, projectDirName(path))
    expect(result.project.id).toBe(projectDirName(path))
    expect(result.project.dir).toBe(dir)
    expect(existsSync(join(dir, PROJECT_FILE_NAME))).toBe(true)
    expect(result.project.source.path).toBe(path)
    expect(result.project.sourceStatus).toBe("ok")
    expect(result.project.sections).toEqual([])
    // Журнал и tmp — штатные, то есть появляются от первой правки, а не от создания проекта.
    expect(existsSync(join(dir, UNDO_LOG_DIR_NAME))).toBe(false)
    expect(existsSync(join(dir, TEMP_DIR_NAME))).toBe(false)
  })

  test("повторный вызов возвращает ТОТ ЖЕ путь и проект и не трогает файл", async () => {
    const { store, path } = await makeDefaultProjectFixture()
    const first = await store.createDefaultProject(NP_DEFAULTS)

    // Содержимое, а не mtime: только оно отличает «не переписали» от «переписали тем же самым».
    const edited = "<gnaural><title>уже правленный noname</title></gnaural>\n"
    await writeFile(path, edited)

    const second = await store.createDefaultProject({ ...NP_DEFAULTS, durationSec: 999 })

    expect(second.created).toBe(false)
    expect(second.path).toBe(first.path)
    expect(second.project.id).toBe(first.project.id)
    expect(second.project.dir).toBe(first.project.dir)
    expect(await readFile(path, "utf8")).toBe(edited)
  })

  test("кириллический корень данных (NP-D1): и create, и reset доезжают", async () => {
    const { store, path } = await makeDefaultProjectFixture("проект-хранилище-")

    const created = await store.createDefaultProject(NP_DEFAULTS)
    expect(created.created).toBe(true)
    expect(created.path).toBe(path)
    expect(existsSync(path)).toBe(true)

    const reset = await store.resetDefaultProject(NP_DEFAULTS)
    expect(reset.path).toBe(path)
    expect(reset.project.id).toBe(created.project.id)
    expect(await readFile(path, "utf8")).toBe(buildNonameTemplateXml(NP_DEFAULTS))
  })
})

describe("проект по умолчанию noname: reset-default (NP2.1 / NP-D3)", () => {
  test("«Очистить» сносит папку проекта вместе с журналом и переписывает файл заготовкой", async () => {
    const { store, versionLog, path } = await makeDefaultProjectFixture()
    const created = await store.createDefaultProject(NP_DEFAULTS)
    const logDir = resolveProjectLogDir(created.project.dir)

    await versionLog.append(
      logDir,
      [{ cid: "root", parent: null, type: "snapshot", atMs: 1, payload: { note: "до очистки" } }],
      { advanceMain: true },
    )
    await store.putSection(created.project.id, "lanes", { any: 1 })
    expect((await versionLog.listCommits(logDir)).length).toBe(1)
    expect(existsSync(join(created.project.dir, UNDO_LOG_DIR_NAME))).toBe(true)

    // Документ к этому моменту уже не заготовка — иначе «переписан» не отличить от «не тронут».
    await writeFile(path, "<gnaural><title>наработки владельца</title></gnaural>\n")

    const reset = await store.resetDefaultProject({ ...NP_DEFAULTS, durationSec: 30 })

    expect(reset.path).toBe(path)
    expect(reset.project.id).toBe(created.project.id)
    expect(reset.project.dir).toBe(created.project.dir)
    expect(reset.project.sections).toEqual([])
    expect(await readFile(path, "utf8")).toBe(buildNonameTemplateXml({ ...NP_DEFAULTS, durationSec: 30 }))
    expect(existsSync(join(reset.project.dir, UNDO_LOG_DIR_NAME))).toBe(false)
    expect(existsSync(join(reset.project.dir, TEMP_DIR_NAME))).toBe(false)
    // Главное здесь: журнал не читается через ТОТ ЖЕ живой стор. Его состояния лежат в памяти
    // по каталогу и спокойно переживают rm — если их не забыть, listCommits вернёт мёртвый коммит,
    // а следующий append примет наследника несуществующего родителя (F-0013).
    expect(await versionLog.listCommits(logDir)).toEqual([])
    expect(await versionLog.getRefs(logDir)).toEqual({ main: null, head: null, tags: {} })
  })

  test("reset на пустом месте (ни файла, ни папки проекта) просто создаёт их", async () => {
    const { root, store, path } = await makeDefaultProjectFixture()

    const reset = await store.resetDefaultProject(NP_DEFAULTS)

    expect(reset.path).toBe(path)
    expect(await readFile(path, "utf8")).toBe(buildNonameTemplateXml(NP_DEFAULTS))
    expect(existsSync(join(root, PROJECTS_DIR_NAME, projectDirName(path), PROJECT_FILE_NAME))).toBe(true)
  })

  test("негодные умолчания не стоят журнала: отказ ДО удаления (порядок шагов reset)", async () => {
    const { store, versionLog, path } = await makeDefaultProjectFixture()
    const created = await store.createDefaultProject(NP_DEFAULTS)
    const logDir = resolveProjectLogDir(created.project.dir)
    await versionLog.append(
      logDir,
      [{ cid: "root", parent: null, type: "snapshot", atMs: 1, payload: null }],
      { advanceMain: true },
    )

    await expectStoreError(store.resetDefaultProject({ ...NP_DEFAULTS, durationSec: 0 }), 400)

    expect((await versionLog.listCommits(logDir)).length).toBe(1)
    expect(existsSync(join(created.project.dir, UNDO_LOG_DIR_NAME))).toBe(true)
    expect(await readFile(path, "utf8")).toBe(buildNonameTemplateXml(NP_DEFAULTS))
  })
})

describe("умолчания нового проекта приходят от клиента (NP2.1 / NP-D16)", () => {
  test("тела нет или это не объект — 400, и на диске ничего не заведено", async () => {
    const { root, store } = await makeDefaultProjectFixture()

    await expectStoreError(store.createDefaultProject(undefined), 400)
    await expectStoreError(store.createDefaultProject(null), 400)
    await expectStoreError(store.createDefaultProject([NP_DEFAULTS]), 400)
    await expectStoreError(store.resetDefaultProject(undefined), 400)

    expect(existsSync(join(root, DOCUMENTS_DIR_NAME))).toBe(false)
    expect(existsSync(join(root, PROJECTS_DIR_NAME))).toBe(false)
  })

  test("отсутствие ЛЮБОГО поля — 400 у обеих ручек (сервер своего значения не подставляет)", async () => {
    const { root, store } = await makeDefaultProjectFixture()

    for (const field of NP_DEFAULT_FIELDS) {
      const partial: Record<string, unknown> = { ...NP_DEFAULTS }
      delete partial[field]
      await expectStoreError(store.createDefaultProject(partial), 400)
      await expectStoreError(store.resetDefaultProject(partial), 400)
    }

    expect(existsSync(join(root, DOCUMENTS_DIR_NAME))).toBe(false)
  })

  test("негодные значения — 400 (границы формата, а не выдуманные пределы)", async () => {
    const { store } = await makeDefaultProjectFixture()
    const bad: readonly Record<string, unknown>[] = [
      { durationSec: 0 }, // вторая точка совпала бы с первой — это уже одноточечный голос (NP-D21)
      { durationSec: -1 },
      { durationSec: Number.NaN },
      { durationSec: Number.POSITIVE_INFINITY },
      { durationSec: "60" },
      { baseFreq: -1 },
      { beatFreq: -0.5 },
      { volL: -0.1 },
      { volL: 1.1 },
      { volR: 2 },
      { voiceTypeIndex: 7 }, // типов семь: 0..6 (NP-D8)
      { voiceTypeIndex: -1 },
      { voiceTypeIndex: 0.5 },
    ]

    for (const patch of bad) {
      await expectStoreError(store.createDefaultProject({ ...NP_DEFAULTS, ...patch }), 400)
    }
  })

  test("ноль у частот законен: розовый шум пишет basefreq=0 beatfreq=0", async () => {
    const { store, path } = await makeDefaultProjectFixture()

    const result = await store.createDefaultProject({ ...NP_DEFAULTS, baseFreq: 0, beatFreq: 0, voiceTypeIndex: 1 })

    expect(result.created).toBe(true)
    const xml = await readFile(path, "utf8")
    expect(xml).toContain("<type>1</type>")
    expect(xml).toContain('basefreq="0" beatfreq="0"')
  })
})

describe("заготовка noname — документ (NP2.1 / NP-D2)", () => {
  test("блок <voice> собран тем же serializeVoiceBlock, что пишет голос редактор (NP1.3)", () => {
    const xml = buildNonameTemplateXml(NP_DEFAULTS)
    // Если бы заготовка писала теги голоса своей рукой, этот замок ловил бы расхождение в тот же
    // день, когда порядок тегов поменяют в GnauralCore. Заодно он проверяет отступ: блок ставится
    // в документ с приписанным одним шагом, и съехать он может только здесь.
    const expected = serializeVoiceBlock(
      {
        id: 0,
        type: "binaural",
        typeIndex: 0,
        description: "",
        mono: false,
        color: null,
        audioFilePath: "",
        preparse: false,
        points: [
          { id: "", timeSec: 0, baseFreq: 200, beatFreqHalf: 5, volL: 0.5, volR: 0.4 },
          { id: "", timeSec: 60, baseFreq: 200, beatFreqHalf: 5, volL: 0.5, volR: 0.4 },
        ],
      },
      false,
      "  ",
    )

    expect(extractVoiceBlock(xml, 0)).toBe(expected)
    expect(xml).toContain("\n  <voice>\n")
    expect(xml).toContain("\n    <id>0</id>\n")
  })

  test("документные теги: noname, не циклический, теги автора и описания ЕСТЬ (их патчер не создаёт)", () => {
    const xml = buildNonameTemplateXml(NP_DEFAULTS)

    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<gnaural>\n')).toBe(true)
    expect(xml).toContain(`\n  <title>${NONAME_TITLE}</title>\n`)
    // applyScheduleMeta правит только уже существующие теги — без этих двух владелец никогда не
    // смог бы вписать автора и описание из редактора.
    expect(xml).toContain("\n  <author></author>\n")
    expect(xml).toContain("\n  <schedule_description></schedule_description>\n")
    expect(xml).toContain("\n  <loops>1</loops>\n")
    expect(xml).toContain("\n  <overallvolume_left>1</overallvolume_left>\n")
    expect(xml).toContain("\n  <overallvolume_right>1</overallvolume_right>\n")
    expect(xml).toContain("\n  <stereoswap>0</stereoswap>\n")
    // NP-D2 «не циклический» — в файле это вот этот тег (JF-D16), и он обязан стоять над голосом.
    expect(xml).toContain("\n  <mindwave_cyclic>0</mindwave_cyclic>\n")
    expect(xml.indexOf("<mindwave_cyclic>")).toBeLessThan(xml.indexOf("<voice>"))
    expect(xml.endsWith("\n</gnaural>\n")).toBe(true)
    expect(xml.includes("\r")).toBe(false)
  })

  test("умолчания доезжают до entries: одна длительная entry и терминальная нулевая (JF-D16)", () => {
    const xml = buildNonameTemplateXml({ ...NP_DEFAULTS, durationSec: 12.5, beatFreq: 7 })

    expect(xml).toContain('<entry duration="12.5" basefreq="200" beatfreq="7" volume_left="0.5" volume_right="0.4"/>')
    expect(xml).toContain('<entry duration="0" basefreq="200" beatfreq="7" volume_left="0.5" volume_right="0.4"/>')
  })
})

// Заготовку принимает не наш парсер, а движок: правила про `<mindwave_cyclic>` и терминальную
// entry живут в Pascal, и проверять их копией на TypeScript значит проверять копию (замок в той же
// форме, что gtrack-xml.test.ts — через живой exe, пропуск при его отсутствии).
const NONAME_EXE = resolve(import.meta.dir, "..", "..", "GnauralCore", "cli", "build", "x64", "Gnaural.exe")
const HAS_NONAME_EXE = existsSync(NONAME_EXE)

const runGnaural = (aArgs: readonly string[]): { exitCode: number; stdout: string; stderr: string } => {
  const proc = Bun.spawnSync([NONAME_EXE, ...aArgs], { cwd: dirname(NONAME_EXE) })
  return { exitCode: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() }
}

describe.if(HAS_NONAME_EXE)("заготовка noname глазами движка (NP2.1, живой Gnaural.exe)", () => {
  test("--validate-strict: ok без замечаний; --dump-schedule: не циклическое, один binaural, две entry", async () => {
    const { store, path } = await makeDefaultProjectFixture()
    await store.createDefaultProject(NP_DEFAULTS)

    const validated = runGnaural(["--validate-strict", path])
    expect(validated.exitCode).toBe(0)
    expect(JSON.parse(validated.stdout) as unknown).toEqual({ ok: true, issues: [] })

    const dumped = runGnaural(["--dump-schedule", path])
    expect(dumped.exitCode).toBe(0)
    const dump = JSON.parse(dumped.stdout) as GnauralScheduleData

    expect(dump.title).toBe(NONAME_TITLE)
    expect(dump.loopCount).toBe(1)
    // Дамп пишет `cyclic` ТОЛЬКО когда обёртка выключена — NP-D2 требует именно этого.
    expect(dump.cyclic).toBe(false)
    expect(dump.totalTimeSec).toBe(NP_DEFAULTS.durationSec)
    expect(dump.voiceCount).toBe(1)

    const voice = dump.voices[0]!
    expect(voice.type).toBe("binaural")
    expect(voice.typeIndex).toBe(NP_DEFAULTS.voiceTypeIndex)
    expect(voice.entryCount).toBe(2)
    expect(voice.totalDurationSec).toBe(NP_DEFAULTS.durationSec)

    const first = voice.entries[0]!
    expect(first.durationSec).toBe(NP_DEFAULTS.durationSec)
    expect(first.baseFreqStart).toBe(NP_DEFAULTS.baseFreq)
    expect(first.baseFreqEnd).toBe(NP_DEFAULTS.baseFreq)
    // NP-D16 присылает ПОЛНУЮ частоту биений (атрибут `beatfreq`), движок отдаёт половину.
    expect(first.beatFreqHalfStart).toBe(NP_DEFAULTS.beatFreq / 2)
    expect(first.volLStart).toBe(NP_DEFAULTS.volL)
    expect(first.volRStart).toBe(NP_DEFAULTS.volR)
    // JF-D16: последняя точка при выключенной обёртке — своя терминальная entry нулевой длины.
    expect(voice.entries[1]!.durationSec).toBe(0)
  })

  test("после «Очистить» на диске снова законная заготовка с новой длительностью", async () => {
    const { store, path } = await makeDefaultProjectFixture()
    await store.createDefaultProject(NP_DEFAULTS)
    await writeFile(path, "<gnaural><title>наработки</title></gnaural>\n")

    await store.resetDefaultProject({ ...NP_DEFAULTS, durationSec: 30 })

    expect(JSON.parse(runGnaural(["--validate-strict", path]).stdout) as unknown).toEqual({ ok: true, issues: [] })
    const dump = JSON.parse(runGnaural(["--dump-schedule", path]).stdout) as GnauralScheduleData
    expect(dump.totalTimeSec).toBe(30)
    expect(dump.cyclic).toBe(false)
  })
})

// --- new-project NP2.2 (NP-D4): «Сохранить как» = копия -----------------------------------------
//
// Ручка раздваивает проект: новый документ + новая папка `<slug'>-<hash8'>` со своим журналом,
// секциями и тенью. Два обещания, которые легко разъехаться и потому заперты здесь: копия
// ПОЛНОЦЕННА (её журнал читается, её тень сходится с её же документом), а исходник не меняется НИ
// БАЙТОМ — ни при удачной копии, ни при отказе по коллизии.

const COPY_SOURCE_XML = "<gnaural><title>исходник владельца</title></gnaural>\n"

interface CopyFixture {
  readonly root: string
  /** Каталог «где лежат документы владельца» — отдельный от корня данных, как в жизни. */
  readonly filesDir: string
  readonly store: ReturnType<typeof createProjectStore>
  readonly versionLog: ReturnType<typeof createVersionLogStore>
}

const makeCopyFixture = async (aPrefix?: string): Promise<CopyFixture> => {
  const root = resolve(await makeFixtureDir(aPrefix))
  const filesDir = resolve(await makeFixtureDir(aPrefix))
  const versionLog = createVersionLogStore()
  return { root, filesDir, versionLog, store: createProjectStore({ resolveUserDataRoot: () => root, versionLog }) }
}

interface SeededProject {
  readonly path: string
  readonly info: ProjectInfo
  readonly logDir: string
}

/** Проект «как у владельца в работе»: документ, журнал из двух коммитов, секция, тень и tmp/. */
const seedSourceProject = async (aFixture: CopyFixture, aFileName: string): Promise<SeededProject> => {
  const path = join(aFixture.filesDir, aFileName)
  await writeFile(path, COPY_SOURCE_XML, "utf8")
  const opened = await aFixture.store.openProject(path)
  const logDir = resolveProjectLogDir(opened.dir)

  await aFixture.versionLog.append(
    logDir,
    [
      { cid: "c1", parent: null, type: "snapshot", atMs: 10, payload: { note: "снимок" } },
      { cid: "c2", parent: "c1", type: "delta", atMs: 20, payload: { note: "шаг" } },
    ],
    { advanceMain: true },
  )
  await aFixture.store.putSection(opened.id, "gtrackLanes", { order: [2, 1] })
  // Тень (SM-D6) лежит ФАЙЛОМ в папке проекта и держит идентификаторы точек — ради неё копия и
  // забирает «прочее содержимое» папки, иначе перенесённый журнал ссылался бы в пустоту (F-0003).
  await writeScheduleShadow(opened.dir, path, { points: ["p1", "p2"] })
  // tmp/ — рабочие копии ОДНОГО рендера (PTF-D1): они не должны доехать.
  await mkdir(join(opened.dir, TEMP_DIR_NAME), { recursive: true })
  await writeFile(join(opened.dir, TEMP_DIR_NAME, "ignored.txt"), "не копировать", "utf8")

  const info = await aFixture.store.getProject(opened.id)
  expect(info).not.toBeNull()
  return { path, info: info as ProjectInfo, logDir }
}

/** Содержимое дерева относительными путями — «не изменилось» проверяется по байтам, а не по счёту. */
const snapshotTree = async (aDir: string): Promise<Record<string, string>> => {
  const out: Record<string, string> = {}
  const walk = async (aCurrent: string, aPrefix: string): Promise<void> => {
    for (const entry of await readdir(aCurrent, { withFileTypes: true })) {
      const full = join(aCurrent, entry.name)
      const rel = aPrefix === "" ? entry.name : `${aPrefix}/${entry.name}`
      if (entry.isDirectory()) {
        await walk(full, rel)
      } else {
        out[rel] = await readFile(full, "utf8")
      }
    }
  }
  await walk(aDir, "").catch(() => undefined)
  return out
}

/** Отказ вместе с ТЕКСТОМ: verify шага требует «коллизия имени → 409 с сообщением», а сообщение —
 *  единственное, чем клиент объяснит владельцу, что именно занято (файл или папка проекта). */
const expectStoreErrorMessage = async (aPromise: Promise<unknown>, aStatus: number, aFragment: string): Promise<void> => {
  let caught: unknown = null
  try {
    await aPromise
  } catch (error) {
    caught = error
  }
  expect(isProjectStoreError(caught)).toBe(true)
  expect(isProjectStoreError(caught) ? caught.status : 0).toBe(aStatus)
  expect(isProjectStoreError(caught) ? caught.message : "").toContain(aFragment)
}

describe("копия проекта: «Сохранить как» (NP2.2 / NP-D4)", () => {
  test("документ, папка <slug'>-<hash8'>, секции, тень и журнал переезжают; tmp/ — нет", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Исходник.gnaural")
    const target = join(fixture.filesDir, "Копия расписания.gnaural")

    const result = await fixture.store.copyProject(source.info.id, target)

    // Документ: тот же путь, что попросили, и те же байты.
    expect(result.path).toBe(target)
    expect(await readFile(target, "utf8")).toBe(COPY_SOURCE_XML)

    // Папка копии — по общему правилу идентичности, от НОВОГО пути.
    const copyDir = join(fixture.root, PROJECTS_DIR_NAME, projectDirName(target))
    expect(result.project.id).toBe(projectDirName(target))
    expect(result.project.dir).toBe(copyDir)
    expect(result.project.id).not.toBe(source.info.id)

    // project.scp.json копии смотрит на НОВЫЙ документ, секции перенесены целиком.
    const copied = await readProjectFile(copyDir, false)
    expect(copied?.source.path).toBe(target)
    expect(copied?.sections).toEqual({ gtrackLanes: { order: [2, 1] } })
    expect(result.project.sections).toEqual(["gtrackLanes"])
    expect(result.project.sourceStatus).toBe("ok")

    // Журнал копии читается и совпадает с исходным покоммитно (importLog хранит seq как есть).
    const copyLogDir = resolveProjectLogDir(copyDir)
    expect(await fixture.versionLog.listCommits(copyLogDir)).toEqual(await fixture.versionLog.listCommits(source.logDir))
    expect(await fixture.versionLog.getRefs(copyLogDir)).toEqual({ main: "c2", head: null, tags: {} })

    // Тень доехала и сходится с ДОКУМЕНТОМ КОПИИ — значит копия продолжает ту же работу, а не
    // перечеканивает точки заново (NP-D4).
    expect(existsSync(join(copyDir, SHADOW_FILE_NAME))).toBe(true)
    const shadow = await readScheduleShadow(copyDir, target)
    expect(shadow.matchesSource).toBe(true)
    expect(shadow.shadow?.schedule).toEqual({ points: ["p1", "p2"] })

    // tmp/ — единственное, что осталось дома (PTF-D1).
    expect(existsSync(join(source.info.dir, TEMP_DIR_NAME, "ignored.txt"))).toBe(true)
    expect(existsSync(join(copyDir, TEMP_DIR_NAME))).toBe(false)
  })

  test("исходный проект не меняется ни байтом: ни документ, ни папка, ни журнал", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Неприкосновенный.gnaural")

    const documentBefore = await readFile(source.path, "utf8")
    const documentStatBefore = await stat(source.path)
    const treeBefore = await snapshotTree(source.info.dir)
    const commitsBefore = await fixture.versionLog.listCommits(source.logDir)
    const refsBefore = await fixture.versionLog.getRefs(source.logDir)

    const result = await fixture.store.copyProject(source.info.id, join(fixture.filesDir, "Побочная.gnaural"))

    // Копия ДЕЙСТВИТЕЛЬНО состоялась — иначе «исходник не тронут» выполнялось бы само собой.
    expect(existsSync(result.path)).toBe(true)
    expect(existsSync(join(result.project.dir, PROJECT_FILE_NAME))).toBe(true)
    expect(await readFile(source.path, "utf8")).toBe(documentBefore)
    expect((await stat(source.path)).mtimeMs).toBe(documentStatBefore.mtimeMs)
    expect(await snapshotTree(source.info.dir)).toEqual(treeBefore)
    expect(await fixture.versionLog.listCommits(source.logDir)).toEqual(commitsBefore)
    expect(await fixture.versionLog.getRefs(source.logDir)).toEqual(refsBefore)
  })

  test("копия — проект, заведённый СЕЙЧАС: createdAt свой, а не унаследованный", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Старый.gnaural")

    // Дата в прошлом — иначе «свой» от «унаследованного» не отличить: обе в одной миллисекунде.
    const ancient = "2000-01-01T00:00:00.000Z"
    const data = await readProjectFile(source.info.dir, false)
    await writeProjectFile(source.info.dir, { ...(data as NonNullable<typeof data>), createdAt: ancient })

    const result = await fixture.store.copyProject(source.info.id, join(fixture.filesDir, "Новый.gnaural"))

    expect(result.project.createdAt).not.toBe(ancient)
    expect(result.project.createdAt).toBe(result.project.updatedAt)
    // А у исходника дата на месте: копия его не переписывает.
    expect((await readProjectFile(source.info.dir, false))?.createdAt).toBe(ancient)
  })

  test("клиент открывает копию штатно: openProject находит готовую папку, второй не заводит", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Открываемый.gnaural")
    const target = join(fixture.filesDir, "Открываемая копия.gnaural")

    const result = await fixture.store.copyProject(source.info.id, target)
    const reopened = await fixture.store.openProject(result.path)

    expect(reopened.id).toBe(result.project.id)
    expect(reopened.dir).toBe(result.project.dir)
    expect(reopened.createdAt).toBe(result.project.createdAt)
    expect((await readdir(join(fixture.root, PROJECTS_DIR_NAME))).sort()).toEqual([source.info.id, result.project.id].sort())
  })

  test("журналы расходятся: шаг в копии не виден исходнику и наоборот", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Разветвление.gnaural")
    const result = await fixture.store.copyProject(source.info.id, join(fixture.filesDir, "Ветка.gnaural"))
    const copyLogDir = resolveProjectLogDir(result.project.dir)

    await fixture.versionLog.append(
      copyLogDir,
      [{ cid: "c3-copy", parent: "c2", type: "delta", atMs: 30, payload: { note: "шаг в копии" } }],
      { advanceMain: true },
    )
    await fixture.versionLog.append(
      source.logDir,
      [{ cid: "c3-source", parent: "c2", type: "delta", atMs: 31, payload: { note: "шаг в исходнике" } }],
      { advanceMain: true },
    )

    expect((await fixture.versionLog.listCommits(copyLogDir)).map((aCommit) => aCommit.cid)).toEqual(["c1", "c2", "c3-copy"])
    expect((await fixture.versionLog.listCommits(source.logDir)).map((aCommit) => aCommit.cid)).toEqual(["c1", "c2", "c3-source"])
  })

  test("коллизия имени файла — 409, и на диске не изменилось ничего", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Занятое имя.gnaural")
    const target = join(fixture.filesDir, "Уже есть.gnaural")
    await writeFile(target, "чужой файл", "utf8")

    const filesBefore = await snapshotTree(fixture.filesDir)
    const projectsBefore = await snapshotTree(join(fixture.root, PROJECTS_DIR_NAME))

    await expectStoreErrorMessage(fixture.store.copyProject(source.info.id, target), 409, "a file already exists")

    expect(await snapshotTree(fixture.filesDir)).toEqual(filesBefore)
    expect(await snapshotTree(join(fixture.root, PROJECTS_DIR_NAME))).toEqual(projectsBefore)
  })

  test("коллизия папки проекта (файла нет, а проект под это имя уже заведён) — 409", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Донор.gnaural")
    const target = join(fixture.filesDir, "Призрак.gnaural")

    // Проект под этим путём уже существует, а документа под ним больше нет — ровно тот случай,
    // когда проверка «файла нет, значит свободно» пустила бы копию поверх чужой истории.
    await writeFile(target, "<gnaural/>", "utf8")
    const ghost = await fixture.store.openProject(target)
    await rm(target, { force: true })

    await expectStoreErrorMessage(fixture.store.copyProject(source.info.id, target), 409, "project folder")
    expect(existsSync(target)).toBe(false)
    expect(existsSync(join(ghost.dir, PROJECT_FILE_NAME))).toBe(true)
  })

  test("цель совпала с источником — 409, документ цел", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Сам себе.gnaural")

    // Текст здесь ещё и отделяет РАННИЙ отказ по идентичности от позднего «файл уже есть» внутри
    // copyFileAtomic: без первого отказ был бы тем же 409, но уже после копирования во временный.
    await expectStoreErrorMessage(fixture.store.copyProject(source.info.id, source.path), 409, "onto itself")
    // Регистр пути не лазейка: идентичность проекта сворачивает регистр (PR-D2).
    await expectStoreErrorMessage(fixture.store.copyProject(source.info.id, source.path.toUpperCase()), 409, "onto itself")
    expect(await readFile(source.path, "utf8")).toBe(COPY_SOURCE_XML)
  })

  test("форма пути назначения: относительный, чужое расширение, имя с точки, пустой — 400", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Форма.gnaural")

    for (const bad of [
      "относительный/путь.gnaural",
      "копия.gnaural",
      "",
      "   ",
      join(fixture.filesDir, "копия.txt"),
      join(fixture.filesDir, "копия"),
      join(fixture.filesDir, ".копия.gnaural"),
    ]) {
      await expectStoreError(fixture.store.copyProject(source.info.id, bad), 400)
    }

    expect(await snapshotTree(fixture.filesDir)).toEqual({ "Форма.gnaural": COPY_SOURCE_XML })
  })

  test("сбой на записи папки: копия откатывается, чужое содержимое каталога цело", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Откат.gnaural")
    const target = join(fixture.filesDir, "Недоделанная.gnaural")

    // Занимаем путь будущей папки проекта ФАЙЛОМ: mkdir по нему не пройдёт, и запись
    // project.scp.json сорвётся уже после того, как документ копии лёг на диск.
    const targetDir = join(fixture.root, PROJECTS_DIR_NAME, projectDirName(target))
    await mkdir(join(fixture.root, PROJECTS_DIR_NAME), { recursive: true })
    await writeFile(targetDir, "чужое содержимое на месте папки", "utf8")

    let caught: unknown = null
    try {
      await fixture.store.copyProject(source.info.id, target)
    } catch (error) {
      caught = error
    }

    expect(caught).not.toBeNull()
    // Документ копии убран: половины «Сохранить как» на диске не остаётся.
    expect(existsSync(target)).toBe(false)
    // А то, что стояло тут до нас, откат не съел.
    expect(await readFile(targetDir, "utf8")).toBe("чужое содержимое на месте папки")
    // Исходник, как всегда, не тронут.
    expect(await readFile(source.path, "utf8")).toBe(COPY_SOURCE_XML)
    expect((await fixture.versionLog.listCommits(source.logDir)).length).toBe(2)
  })

  test("неизвестный проект — 404, негодный id — 400", async () => {
    const fixture = await makeCopyFixture()
    const target = join(fixture.filesDir, "Ничья.gnaural")

    await expectStoreError(fixture.store.copyProject("ghost-00000000", target), 404)
    await expectStoreError(fixture.store.copyProject("../escape", target), 400)
    expect(existsSync(target)).toBe(false)
  })

  test("документа исходника больше нет (sourceStatus: missing) — 404, копировать нечего", async () => {
    const fixture = await makeCopyFixture()
    const source = await seedSourceProject(fixture, "Исчезнувший.gnaural")
    await rm(source.path, { force: true })
    expect((await fixture.store.getProject(source.info.id))?.sourceStatus).toBe("missing")

    const target = join(fixture.filesDir, "Копия исчезнувшего.gnaural")
    await expectStoreError(fixture.store.copyProject(source.info.id, target), 404)
    expect(existsSync(target)).toBe(false)
    expect(existsSync(join(fixture.root, PROJECTS_DIR_NAME, projectDirName(target)))).toBe(false)
  })

  test("кириллица переживает копию: не-ASCII каталог назначения и имя файла (fpc-rtl-filesystem-codepage)", async () => {
    const fixture = await makeCopyFixture("проект-копия-")
    const source = await seedSourceProject(fixture, "Расписание для сна.gnaural")
    // Каталога назначения ещё нет — «Сохранить как» в documents/ (NP-D1) создаёт его по дороге.
    const target = join(fixture.filesDir, "Документы", "Расписание для сна (копия).gnaural")

    const result = await fixture.store.copyProject(source.info.id, target)

    expect(result.path).toBe(target)
    expect(await readFile(target, "utf8")).toBe(COPY_SOURCE_XML)
    expect(result.project.source.path).toBe(target)
    expect(result.project.sourceStatus).toBe("ok")
    // Байты пути не поехали: папка находится по тому же пути, что вернула ручка, и открывается.
    expect((await fixture.store.openProject(target)).id).toBe(result.project.id)
    expect((await fixture.versionLog.listCommits(resolveProjectLogDir(result.project.dir))).length).toBe(2)
    expect((await readScheduleShadow(result.project.dir, target)).matchesSource).toBe(true)
  })
})

describe.if(HAS_NONAME_EXE)("копия глазами движка (NP2.2, живой Gnaural.exe)", () => {
  test("копия noname под кириллическим именем проходит --validate-strict и --dump-schedule", async () => {
    const { root, store, versionLog, path } = await makeDefaultProjectFixture("проект-копия-exe-")
    const created = await store.createDefaultProject(NP_DEFAULTS)
    await versionLog.append(
      resolveProjectLogDir(created.project.dir),
      [{ cid: "c1", parent: null, type: "snapshot", atMs: 1, payload: { note: "снимок noname" } }],
      { advanceMain: true },
    )

    const target = join(root, "Документы", "Расписание для сна.gnaural")
    const result = await store.copyProject(created.project.id, target)

    expect(result.path).toBe(target)
    expect(await readFile(target, "utf8")).toBe(await readFile(path, "utf8"))

    // Замок шага: не-ASCII имя переживает копию — файл по этому пути читает не наш код, а движок.
    const validated = runGnaural(["--validate-strict", target])
    expect(validated.exitCode).toBe(0)
    expect(JSON.parse(validated.stdout) as unknown).toEqual({ ok: true, issues: [] })

    const dumped = runGnaural(["--dump-schedule", target])
    expect(dumped.exitCode).toBe(0)
    const dump = JSON.parse(dumped.stdout) as GnauralScheduleData
    expect(dump.title).toBe(NONAME_TITLE)
    expect(dump.totalTimeSec).toBe(NP_DEFAULTS.durationSec)
    expect(dump.voiceCount).toBe(1)

    // И журнал копии на месте — «работа продолжается в копии» (NP-D4).
    expect((await versionLog.listCommits(resolveProjectLogDir(result.project.dir))).map((aCommit) => aCommit.cid)).toEqual(["c1"])
  })
})
