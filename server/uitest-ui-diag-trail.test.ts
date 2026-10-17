// ЗАМОК GCY3.3 (gnauralcity, GCY-D34) — ЧИТАТЕЛИ СЛЕДА ui-diag.log В uitest НЕ МОЛЧАТ.
//
// ПОЧЕМУ ОН ПОЯВИЛСЯ. Двадцать два файла `MindWaveCore/uitest/src` читали `server/var/ui-diag.log`
// каждый по своему пути и каждый молча (`readFile(…).catch(() => "")`, `if (!existsSync(…)) return`).
// Нет файла — пустой след, и проверки, построенные на следе, проходили сами собой. Переезд лога
// (GCY3.5) сделал бы это постоянным, а «файл существует» не спасло бы: прежний файл владельца так и
// лежал бы на старом месте, замерший. Теперь путь знает один объект (`uiDiagTrail` в sandbox.ts),
// чтения строгие, а песочница на старте доказывает, что её сервер пишет след именно туда
// (`uitest/src/ui-diag-trail.ts`).
//
// ПОЧЕМУ ЗАМОК ЗДЕСЬ. По `MindWaveCore/uitest` не проходит ни одна команда verify (F-0012) — тот же
// довод и тот же приём, что у uitest-project-dir.test.ts: модуль uitest импортируется сюда и
// гоняется `bun run test` сервера.
//
// ЧЕГО ЗАМОК НЕ ДЕЛАЕТ. Настоящий писатель следа (`GnauralCore/server/ui-diag-log.ts`, с GCY3.5)
// пишет в каталог диагностики, который задаёт хост, — у MindWave это `server/var` (`server.ts`,
// GCY-D26), то есть в живой лог владельца, — звать его отсюда нельзя. Сервер песочницы
// здесь заменён крошечным Bun.serve, который дописывает строки так же (`${lines.join("\n")}\n`) во
// временный файл; что настоящая песочница проходит проверку, показывает её живой прогон.
import { afterAll, describe, expect, test } from "bun:test"
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { readdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { UI_DIAG_WIRING_MARK, createUiDiagCursor, createUiDiagTrail } from "../uitest/src/ui-diag-trail.ts"

const UITEST_SRC = resolve(import.meta.dir, "..", "uitest", "src")

const roots: string[] = []
const servers: { stop(aForce?: boolean): unknown }[] = []
afterAll(async () => {
  for (const server of servers) server.stop(true)
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

const makeRoot = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "gcy33-trail-"))
  roots.push(root)
  return root
}

/** Двойник ручки POST /api/ui-diag: дописывает строки в aWritePath так же, как ui-diag-log.ts. */
const fakeTrailServer = (aWritePath: string, aStatus = 200): string => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (aRequest) => {
      if (aStatus !== 200) return new Response("Not found", { status: aStatus })
      const body = (await aRequest.json()) as { lines?: string[] }
      const lines = body.lines ?? []
      await appendFile(aWritePath, `${lines.join("\n")}\n`)
      return Response.json({ written: lines.length })
    },
  })
  servers.push(server)
  return `http://127.0.0.1:${server.port}`
}

describe("след ui-diag.log: нет файла — отказ, а не пустота", () => {
  test("чтение после действий без файла бросает и называет путь", async () => {
    const path = join(await makeRoot(), "var", "ui-diag.log")
    const trail = createUiDiagTrail(path)

    for (const read of [() => trail.read(), () => trail.readText(), () => trail.since(0)]) {
      const outcome = await read().then(() => "прочитано", (aError: unknown) => String(aError))
      expect(outcome).toContain("ui-diag.log не найден")
      expect(outcome).toContain(path)
    }
  })

  test("отметка до действий терпит отсутствие файла: ноль, а не отказ", async () => {
    const trail = createUiDiagTrail(join(await makeRoot(), "ui-diag.log"))
    expect(await trail.size()).toBe(0)
    expect(await trail.exists()).toBe(false)
  })

  test("срез от отметки — ровно новые байты; файл короче отметки — с начала", async () => {
    const path = join(await makeRoot(), "ui-diag.log")
    await writeFile(path, "старое\n")
    const trail = createUiDiagTrail(path)
    const mark = await trail.size()
    await appendFile(path, "новое\n")

    expect((await trail.since(mark)).toString("utf8")).toBe("новое\n")
    expect(await trail.readText()).toBe("старое\nновое\n")

    await writeFile(path, "ок\n")
    expect(Buffer.byteLength("ок\n")).toBeLessThan(mark)
    expect((await trail.since(mark)).toString("utf8")).toBe("ок\n")
  })
})

// F-0102 (и F-0098): опрос следа по ходу сценария читал файл ЦЕЛИКОМ на каждом тике, а строки, которые
// сценарий оставлял себе, держали весь текст тика (срезы V8): на логе 22 МБ — +44 МБ кучи на строку,
// процесс сценария до 1,1 ГБ и 0xC0000409 на машине с исчерпанным commit. Курсор читает только байты
// после своей отметки и отдаёт только завершённые строки.
describe("след ui-diag.log: курсор опроса — только новые завершённые строки", () => {
  test("первый take — все строки; дальше только дописанное; хвост без \\n ждёт следующего take", async () => {
    const path = join(await makeRoot(), "ui-diag.log")
    await writeFile(path, "a\nb\n")
    const cursor = createUiDiagCursor(createUiDiagTrail(path))
    expect(await cursor.take()).toEqual(["a", "b"])
    expect(await cursor.take()).toEqual([])

    // Дозапись разрезала строку посреди многобайтной буквы: обрезок не отдаётся и не теряется.
    const line = Buffer.from("chunk render Ж\n")
    await appendFile(path, Buffer.concat([Buffer.from("c\n"), line.subarray(0, line.length - 2)]))
    expect(await cursor.take()).toEqual(["c"])
    await appendFile(path, line.subarray(line.length - 2))
    expect(await cursor.take()).toEqual(["chunk render Ж"])
  })

  test("файл стал короче отметки — чтение с начала; файла нет — отказ", async () => {
    const path = join(await makeRoot(), "ui-diag.log")
    await writeFile(path, "старое длинное\n")
    const cursor = createUiDiagCursor(createUiDiagTrail(path))
    await cursor.take()
    await writeFile(path, "ок\n")
    expect(await cursor.take()).toEqual(["ок"])

    await rm(path)
    const outcome = await cursor.take().then(() => "прочитано", (aError: unknown) => String(aError))
    expect(outcome).toContain("ui-diag.log не найден")
  })

  test("сценарии, опрашивающие след в цикле (T-48, T-51), читают его курсором, а не целиком", () => {
    for (const name of ["scenario-sound-ready-after-edit.ts", "scenario-spectrum-restart-corpus.ts"]) {
      const text = readFileSync(join(UITEST_SRC, name), "utf8")
      expect(`${name}: курсор ${text.includes("createUiDiagCursor(uiDiagTrail)")}, readText ${text.includes("uiDiagTrail.readText(")}`)
        .toBe(`${name}: курсор true, readText false`)
    }
  })
})

describe("след ui-diag.log: песочница доказывает, что её сервер пишет именно сюда", () => {
  test("сервер пишет в этот файл — проводка доказана, метка лежит в следе", async () => {
    const path = join(await makeRoot(), "ui-diag.log")
    const trail = createUiDiagTrail(path)

    await trail.proveWired(fakeTrailServer(path))

    expect(await trail.readText()).toContain(UI_DIAG_WIRING_MARK)
  })

  // Главный случай переезда: старый файл на месте и даже не пуст, а сервер пишет в другой.
  // Проверка «файл существует» здесь зелёная — и именно поэтому её мало.
  test("сервер пишет в другой файл, а старый лежит на месте — отказ", async () => {
    const root = await makeRoot()
    const stalePath = join(root, "old-var", "ui-diag.log")
    await mkdir(join(root, "old-var"))
    await writeFile(stalePath, "старый след владельца\n")
    const trail = createUiDiagTrail(stalePath)

    const outcome = await trail
      .proveWired(fakeTrailServer(join(root, "moved-ui-diag.log")), 400)
      .then(() => "проводка доказана", (aError: unknown) => String(aError))

    expect(outcome).toContain("след не там, где его читают")
    expect(outcome).toContain(stalePath)
    expect(readFileSync(stalePath, "utf8")).toBe("старый след владельца\n")
  })

  test("ручки следа у сервера нет — отказ с кодом ответа", async () => {
    const path = join(await makeRoot(), "ui-diag.log")
    const outcome = await createUiDiagTrail(path)
      .proveWired(fakeTrailServer(path, 404), 400)
      .then(() => "проводка доказана", (aError: unknown) => String(aError))

    expect(outcome).toContain("→ 404")
  })
})

// Страховочный слой формы (как слой 3 в uitest-project-dir.test.ts): путь к следу строится в одном
// месте, и песочница действительно зовёт проверку проводки. Смысл держат тесты выше.
// GCY5.1 (GCY-D31): путь строится от хоста — в hosts.ts (`uiDiagPath` реестрового хоста); что он верен для
// КАЖДОГО хоста реестра, держит uitest-hosts.test.ts. sandbox.ts берёт след своего хоста оттуда.
describe("след ui-diag.log: одно место пути, проверка на старте песочницы", () => {
  const sources = readdirSync(UITEST_SRC)
    .filter((aName) => aName.endsWith(".ts"))
    .map((aName) => ({ name: aName, text: readFileSync(join(UITEST_SRC, aName), "utf8") }))

  test("литерал \"ui-diag.log\" в коде uitest — только в hosts.ts", () => {
    expect(sources.length).toBeGreaterThan(50)
    const builders = sources.filter(({ text }) => text.includes('"ui-diag.log"')).map(({ name }) => name)
    expect(builders).toEqual(["hosts.ts"])
  })

  // GCY3.3, решение владельца 2026-10-13: след общий с живой сессией владельца, и `reset: true` в
  // POST /api/ui-diag стирает его целиком (uiDiagReset). Так делала probe-spectrum-after-edit.ts.
  // Читатели uitest читают от отметок `uiDiagTrail.size()` и стирать файл не вправе.
  test("ни один файл uitest не шлёт reset следа", () => {
    const resetters = sources
      .filter(({ text }) => text.split("\n").some((aLine) => !aLine.trimStart().startsWith("//") && /\breset\s*:\s*true\b/u.test(aLine)))
      .map(({ name }) => name)
    expect(resetters).toEqual([])
  })

  test("startSandboxServer доказывает проводку до того, как отдать песочницу", () => {
    const sandbox = sources.find(({ name }) => name === "sandbox.ts")?.text ?? ""
    const hosts = sources.find(({ name }) => name === "hosts.ts")?.text ?? ""
    const built =
      hosts.includes('uiDiagPath: join(serverDir, "var", "ui-diag.log")') &&
      sandbox.includes("export const uiDiagTrail: UiDiagTrail = uiDiagTrailFor(sandboxHost.id)")
    const proved = sandbox.indexOf("await uiDiagTrail.proveWired(baseUrl)")
    const handedOut = sandbox.indexOf("baseUrl, port, sandboxDir, filesDir, runtimeDir, fixturePaths, serverLogPath,")
    expect(`путь собран от хоста песочницы: ${built}`).toBe("путь собран от хоста песочницы: true")
    expect(`проводка доказана: ${proved > 0}`).toBe("проводка доказана: true")
    expect(`доказана до выдачи песочницы: ${handedOut > proved}`).toBe("доказана до выдачи песочницы: true")
  })
})
