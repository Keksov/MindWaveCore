// ЗАМОК NP4.4 — uitest АДРЕСУЕТ КАТАЛОГ ПРОЕКТА ПО ЛИЧНОСТИ, А НЕ ПО ПОЗИЦИИ.
//
// ПОЧЕМУ ОН ПОЯВИЛСЯ. Семь сценариев и проб в `MindWaveCore/uitest` держали свою копию одного
// помощника: «каталог проекта — первый по алфавиту в projects/». Это было верно, пока проект в
// песочнице был один. NP3.2 завёл создание заготовки при старте программы — рядом с проектом
// фикстуры появился `noname-<hash8>`, «noname» сортируется раньше «points»/«forest», журнала у
// свежей заготовки нет. Семь измерений молча переехали на чужой проект и стали показывать ноль
// шагов при живых дельтах в соседнем каталоге (поймано на scenario-schedule-props-commit: три
// красных при восьми коммитах kind=schedule-props на диске). Ни один тест этого не заметил,
// потому что нули выглядели как «правки не случилось», а не как «мерили не там».
//
// ПОЧЕМУ ЗАМОК ЗДЕСЬ. Тождество проекта определяет ЭТОТ модуль: `projectIdentityKey` и
// `projectDirName` в project-store.ts — единственный источник правды о том, какому файлу какая
// папка. Кто правит тождество, правит его здесь, и красным обязан стать его прогон —
// `bun run test` сервера, команда, которую по AGENTS.md набирают руками в verify. В самом
// `uitest` замку места нет: по этому каталогу не проходит ни одна команда verify, и тест, который
// никто не зовёт, не выполняется вовсе (F-0012). Дотягиваться отсюда в соседний пакет —
// не новость для этой папки: с GCY3.5 сам стор проектов лежит в `GnauralCore/server/project-store.ts`
// (GCY-D4), а замок остался у хоста — он связывает модуль с `uitest` хоста, и в компоненте, который
// хост не импортирует (GCY-D1), ему не место.
//
// ЧТО ИМЕННО ЗАПЕРТО. Не форма записи, а поведение:
//   1. САМА РЕГРЕССИЯ, проигранная на диске: в projects/ лежат ДВА настоящих проекта, заготовка
//      сортируется первой и журнала не имеет — помощник обязан вернуть проект открытого файла.
//      Каталоги и файлы проектов создаются ПРОДАКШЕН-функциями отсюда же, а не руками: иначе
//      замок проверял бы мою выдумку о раскладке, а не раскладку.
//   2. СЦЕПКА КОПИИ С ОРИГИНАЛОМ. `uitest/src/project-dir.ts` повторяет `projectIdentityKey` —
//      не по лени, а по необходимости: раннер uitest это node, а node грузит TypeScript
//      strip-only и падает на `project-store.ts:687` («TypeScript parameter property is not
//      supported»), так что импортировать оригинал оттуда физически нельзя. Здесь, под bun,
//      оригинал импортируется — и копия сверяется с ним. Разъедутся — покраснеет этот прогон.
//   3. ФОРМА — только как дешёвый страховочный слой, и он назван страховочным: позиционного
//      выбора каталога в uitest/src больше нет. Сам по себе он запирает написание, а не смысл,
//      поэтому стоит последним и никогда не заменяет (1).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { readdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { afterAll, describe, expect, test } from "bun:test"

import {
  PROJECT_FILE_NAME,
  createProjectFileData,
  projectDirName,
  projectIdentityKey as serverIdentityKey,
  resolveProjectDir,
  writeProjectFile,
} from "@gnauralcore/server/testing"

import {
  dataRootOf,
  projectDirFor,
  projectIdentityKey as uitestIdentityKey,
  projectsRootOf,
} from "../uitest/src/project-dir.ts"

/** Каталог тестов интерфейса — ради связи с ним замок и существует. */
const UITEST_SRC = resolve(import.meta.dir, "..", "uitest", "src")

const roots: string[] = []
afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

/** Песочница той же формы, что делает uitest/src/sandbox.ts: <sbx>/localappdata/KKSoundCore/... */
const makeSandbox = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "np44-projdir-"))
  roots.push(root)
  return root
}
const userDataRootOf = (aSandboxDir: string): string => join(aSandboxDir, "localappdata", "KKSoundCore")

/** Заводит НАСТОЯЩИЙ проект продакшен-функциями: папка по тождеству + project.scp.json. */
const provision = async (aSandboxDir: string, aSourcePath: string): Promise<string> => {
  const dir = resolveProjectDir(userDataRootOf(aSandboxDir), aSourcePath)
  await mkdir(dir, { recursive: true })
  await writeProjectFile(dir, createProjectFileData({ path: aSourcePath, sizeBytes: 1483, modifiedAtMs: 1789680170138 }))
  return dir
}

describe("NP4.4: каталог проекта адресуется по личности открытого файла", () => {
  // (1) ТА САМАЯ РЕГРЕССИЯ. Заготовка noname сортируется первой и журнала не имеет — ровно то
  // сочетание, на котором прежний «первый по алфавиту» и переехал на чужой проект.
  test("заготовка noname сортируется первой, но выбран проект ОТКРЫТОГО файла", async () => {
    const sandbox = await makeSandbox()
    const fixture = join(sandbox, "files", "points.gnaural")
    const noname = join(userDataRootOf(sandbox), "documents", "noname.gnaural")

    const nonameDir = await provision(sandbox, noname)
    const fixtureDir = await provision(sandbox, fixture)
    // У заготовки журнала нет — как в жизни; у фикстуры есть.
    await mkdir(join(fixtureDir, "undo-log"), { recursive: true })

    const listed = readdirSync(projectsRootOf(sandbox)).sort()
    // Предпосылка проверки, а не украшение: если заготовка перестанет сортироваться первой,
    // тест стал бы зелёным сам по себе и перестал бы что-либо доказывать.
    expect(listed.length).toBe(2)
    expect(join(projectsRootOf(sandbox), listed[0]!)).toBe(nonameDir)

    expect(await projectDirFor(sandbox, fixture)).toBe(fixtureDir)
    // И обратно: у заготовки свой каталог, а не каталог фикстуры.
    expect(await projectDirFor(sandbox, noname)).toBe(nonameDir)
  })

  // (2) Отсутствие проекта — `null`, а НЕ чужой каталог. Это та самая проверка, которую вариант
  // «брать каталог, у которого есть undo-log» провалил бы: он вернул бы соседа.
  test("у файла без проекта — null, чужой каталог не подставляется", async () => {
    const sandbox = await makeSandbox()
    await provision(sandbox, join(sandbox, "files", "points.gnaural"))

    expect(await projectDirFor(sandbox, join(sandbox, "files", "never-opened.gnaural"))).toBe(null)
  })

  test("пустого projects/ и вовсе отсутствующей песочницы хватает на null, а не на падение", async () => {
    const sandbox = await makeSandbox()
    expect(await projectDirFor(sandbox, join(sandbox, "files", "points.gnaural"))).toBe(null)
  })

  // (3) Мусор рядом не сбивает: каталог без project.scp.json и каталог с недописанным JSON
  // пропускаются, а не принимаются за проект и не роняют прогон.
  test("каталог без project.scp.json и битый JSON пропускаются", async () => {
    const sandbox = await makeSandbox()
    const fixture = join(sandbox, "files", "points.gnaural")
    const fixtureDir = await provision(sandbox, fixture)
    await mkdir(join(projectsRootOf(sandbox), "aaa-empty"), { recursive: true })
    await mkdir(join(projectsRootOf(sandbox), "aab-broken"), { recursive: true })
    await writeFile(join(projectsRootOf(sandbox), "aab-broken", PROJECT_FILE_NAME), '{"source": {"path": "C:\\\\a', "utf8")

    expect(await projectDirFor(sandbox, fixture)).toBe(fixtureDir)
  })

  // (4) Регистр пути не влияет — как и у сервера: папка считается от case-folded пути.
  test("регистр пути не меняет адресацию", async () => {
    const sandbox = await makeSandbox()
    const fixture = join(sandbox, "files", "Points.gnaural")
    const fixtureDir = await provision(sandbox, fixture)

    expect(await projectDirFor(sandbox, join(sandbox, "files", "POINTS.GNAURAL"))).toBe(fixtureDir)
  })

  test("пустой путь — ошибка, а не молчаливое совпадение с рабочим каталогом", () => {
    expect(() => uitestIdentityKey("   ")).toThrow()
  })
})

describe("NP4.4: копия тождества в uitest не разъезжается с оригиналом", () => {
  // Память «Call the real function in probes»: повтор допустим только пока он пришит к оригиналу.
  const PATHS = [
    "C:\\Users\\1\\AppData\\Local\\Temp\\mindwave-uitest\\sbx-1\\files\\points.gnaural",
    "C:/Users/1/AppData/Local/Temp/mindwave-uitest/sbx-1/files/points.gnaural",
    "C:\\USERS\\1\\FILES\\POINTS.GNAURAL",
    "C:\\проекты\\лес\\Forest Meditation.gnaural",
    "C:\\a\\..\\b\\points.gnaural",
    "relative\\points.gnaural",
  ] as const

  test("projectIdentityKey uitest совпадает с серверным на каждом пути", () => {
    const divergent = PATHS
      .filter((aPath) => uitestIdentityKey(aPath) !== serverIdentityKey(aPath))
      .map((aPath) => `${aPath}: uitest=${uitestIdentityKey(aPath)} server=${serverIdentityKey(aPath)}`)

    expect(divergent).toEqual([])
  })

  test("найденный каталог — ровно тот, что назначает resolveProjectDir сервера", async () => {
    const sandbox = await makeSandbox()
    const fixture = join(sandbox, "files", "points.gnaural")
    await provision(sandbox, fixture)

    expect(await projectDirFor(sandbox, fixture))
      .toBe(join(projectsRootOf(sandbox), projectDirName(fixture)))
    expect(projectsRootOf(sandbox)).toBe(join(userDataRootOf(sandbox), "projects"))
    // GCY5.2: корень данных песочницы — та же раскладка (по умолчанию — хост mindwave, KKSoundCore).
    expect(dataRootOf(sandbox)).toBe(userDataRootOf(sandbox))
  })
})

describe("NP4.4: страховочный слой — позиционного выбора каталога в uitest больше нет", () => {
  const files = readdirSync(UITEST_SRC).filter((aName) => aName.endsWith(".ts"))
  const sources = files.map((aName) => ({ name: aName, text: readFileSync(join(UITEST_SRC, aName), "utf8") }))

  // Слой СТРАХОВОЧНЫЙ и назван так: он запирает написание, а не смысл. Смысл заперт выше.
  test("ни один файл не берёт каталог проекта позицией в листинге", () => {
    const positional = sources
      .flatMap(({ name, text }) =>
        text.split("\n").map((aLine, aIndex) => ({ name, line: aIndex + 1, text: aLine })))
      .filter(({ text }) => /(?:dirs|projects\d*)\s*\[\s*0\s*\]/u.test(text) && !text.trimStart().startsWith("//")
        && !text.trimStart().startsWith("*"))
      .map(({ name, line, text }) => `${name}:${line}: ${text.trim()}`)

    expect(positional).toEqual([])
  })

  // Замок не проходит сам по себе: сканер вправду читает файлы, и помощник вправду используется.
  test("сканер нашёл файлы, и помощник импортирован теми, кто мерит журнал", () => {
    expect(files.length).toBeGreaterThan(50)
    expect(files).toContain("project-dir.ts")

    const importers = sources
      .filter(({ name, text }) => name !== "project-dir.ts" && text.includes('from "./project-dir.ts"'))
      .map(({ name }) => name)
      .sort()

    // GCY5.2: + четыре сценария, бравшие корень данных литералом `KKSoundCore` (на Gnauralcity он чужой),
    // теперь берут его здесь — `projectsRootOf` / `dataRootOf` хоста процесса.
    expect(importers).toEqual([
      "probe-f0024-journal-lag.ts",
      "probe-sm0-edges.ts",
      "scenario-delete-project-journal.ts",
      // T-169 (F-0111, d6c801b): секцию waveform проекта читает из его каталога (`projectDirFor`).
      "scenario-et-waveform-prefs-mount.ts",
      "scenario-f0024-unlogged-attribution.ts",
      "scenario-journal-cursor.ts",
      "scenario-journal-root-identity.ts",
      // LFJ2.2 (long-file-journal, F-0152): держит refs.json журнала — каталог по id проекта под `projectsRootOf`.
      "scenario-long-file-journal.ts",
      // LGT3.1 (loopback-guard-patch-temp, a8c4b9b): кэш спектрограммы — под корнем данных хоста (`dataRootOf`).
      "scenario-patch-temp-cleanup.ts",
      "scenario-schedule-props-commit.ts",
      // GAF1.2 (gnauralcore-audit-fixes, F-0167): держит project.scp.json — каталог по id проекта под `projectsRootOf`.
      "scenario-section-read-failure.ts",
      "scenario-shadow-identity.ts",
      "scenario-shadow-rebase-wrap.ts",
      "scenario-spectrum-restart-corpus.ts",
      "scenario-voice-name-commit.ts",
    ])
  })
})
