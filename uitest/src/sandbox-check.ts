// UF1.2 verify: песочница реально изолирует. Проверяем: (1) состояние рантайма сервера пишется в
// рантайм песочницы (HK_RUNTIME_DIR), а не в server/var хоста — проверка стоит в (4), после смены корня
// данных, см. там; (2) запись .gnaural ВНЕ fence отклоняется 403 и файл не тронут; (3) запись внутри
// fence работает; (4) QF3: copy / rename / mkdir и смена корня данных вне fence — 403, внутри — проходят.
import { existsSync, readFileSync, statSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { startSandboxServer } from "./sandbox.ts"

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) {
    failures += 1
  }
}

const sandbox = await startSandboxServer()
try {
  // (2) файл вне fence: сервер должен ответить 403 и не трогать файл
  const outsideDir = join(tmpdir(), "mindwave-uitest", "outside-fence")
  await mkdir(outsideDir, { recursive: true })
  const outsidePath = join(outsideDir, "outside.gnaural")
  const originalContent = "<gnaural>original-outside</gnaural>"
  await writeFile(outsidePath, originalContent)
  const rejected = await fetch(`${sandbox.baseUrl}/api/audio/editor/save`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: outsidePath, content: "<gnaural>MUTATED</gnaural>", expectedModifiedAtMs: 0 }),
  })
  check("save вне fence отклонён (403)", rejected.status === 403, `status=${rejected.status}`)
  check("файл вне fence не изменён", (await readFile(outsidePath, "utf8")) === originalContent)

  // (2b) load вне fence тоже закрыт
  const loadOutside = await fetch(`${sandbox.baseUrl}/api/audio/editor?path=${encodeURIComponent(outsidePath)}`)
  check("load вне fence отклонён (403)", loadOutside.status === 403, `status=${loadOutside.status}`)

  // (3) фикстура внутри fence: load -> save тем же содержимым проходит
  const fixture = sandbox.fixturePaths[0]
  check("фикстуры скопированы", fixture !== undefined, String(sandbox.fixturePaths.length))
  if (fixture !== undefined) {
    const loaded = await fetch(`${sandbox.baseUrl}/api/audio/editor?path=${encodeURIComponent(fixture)}`)
    check("load фикстуры внутри fence (200)", loaded.status === 200, `status=${loaded.status}`)
    if (loaded.status === 200) {
      const document = (await loaded.json()) as { content: string; modifiedAtMs: number }
      const saved = await fetch(`${sandbox.baseUrl}/api/audio/editor/save`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: fixture, content: document.content, expectedModifiedAtMs: document.modifiedAtMs }),
      })
      check("save внутри fence (200)", saved.status === 200, `status=${saved.status}`)
    }
  }

  // (4) QF3 (F-0071): остальные записи сервера в файлы владельца — «Сохранить как», «Переименовать»,
  // «Создать папку» и смена корня данных в Настройках — тоже держит забор. Это замок СВЯЗКИ в
  // server.ts (writeFenceRoot → projectStore, localFsProvider, PATCH project-settings): юниты строят
  // стор и провайдер сами и её не видят. «Вне забора» — каталог ВНУТРИ песочницы, но вне files/: если
  // забор пропадёт, запись всё равно не выйдет за песочницу.
  const fenceOut = join(sandbox.sandboxDir, "outside-fence")
  await mkdir(fenceOut, { recursive: true })
  const insideDir = join(sandbox.filesDir, "t07-inside")
  await mkdir(insideDir, { recursive: true })
  const postJson = (aPath: string, aBody: unknown, aMethod = "POST"): Promise<Response> =>
    fetch(`${sandbox.baseUrl}${aPath}`, { method: aMethod, headers: { "content-type": "application/json" }, body: JSON.stringify(aBody) })
  const openProject = async (aPath: string): Promise<string | undefined> =>
    ((await (await postJson("/api/projects/open", { path: aPath })).json()) as { id?: string }).id

  if (fixture !== undefined) {
    const fixtureId = await openProject(fixture)
    const copyOut = join(fenceOut, "copy-outside-fence.gnaural")
    const copyRefused = await postJson("/api/projects/copy", { id: fixtureId, targetPath: copyOut })
    check("copy вне fence отклонён (403)", copyRefused.status === 403, `status=${copyRefused.status}`)
    check("копии вне fence на диске нет", !existsSync(copyOut))
    const copyIn = join(insideDir, "copy-inside-fence.gnaural")
    const copyAllowed = await postJson("/api/projects/copy", { id: fixtureId, targetPath: copyIn })
    check("copy внутри fence (200)", copyAllowed.status === 200 && existsSync(copyIn), `status=${copyAllowed.status}`)
  }

  // Документ вне забора открыть можно (open его не пишет), переименовать — нет.
  const foreign = join(fenceOut, "foreign.gnaural")
  await writeFile(foreign, "<schedule></schedule>\n", "utf8")
  const renameRefused = await postJson("/api/projects/rename", { id: await openProject(foreign), newName: "renamed-outside-fence.gnaural" })
  check("rename вне fence отклонён (403)", renameRefused.status === 403, `status=${renameRefused.status}`)
  check("документ вне fence не переименован", existsSync(foreign) && !existsSync(join(fenceOut, "renamed-outside-fence.gnaural")))
  const insideDoc = join(insideDir, "rename-src.gnaural")
  await writeFile(insideDoc, "<schedule></schedule>\n", "utf8")
  const renameAllowed = await postJson("/api/projects/rename", { id: await openProject(insideDoc), newName: "renamed-inside-fence.gnaural" })
  check("rename внутри fence (200)", renameAllowed.status === 200 && existsSync(join(insideDir, "renamed-inside-fence.gnaural")),
    `status=${renameAllowed.status}`)

  // «Создать папку» — отдельный loopback-сервер обозревателя, адрес из /api/fs/info.
  const fsInfo = (await (await fetch(`${sandbox.baseUrl}/api/fs/info`)).json()) as { url: string | null }
  const mkdirAt = (aParent: string, aName: string): Promise<Response> =>
    fetch(`${fsInfo.url}/fs/mkdir?provider=local&path=${encodeURIComponent(aParent)}&name=${encodeURIComponent(aName)}`, { method: "POST" })
  const mkdirRefused = await mkdirAt(fenceOut, "mkdir-outside-fence")
  check("mkdir вне fence отклонён (403, access)", mkdirRefused.status === 403 &&
    ((await mkdirRefused.json()) as { reason?: string }).reason === "access", `status=${mkdirRefused.status}`)
  check("папки вне fence на диске нет", !existsSync(join(fenceOut, "mkdir-outside-fence")))
  const mkdirAllowed = await mkdirAt(insideDir, "mkdir-inside-fence")
  check("mkdir внутри fence (201)", mkdirAllowed.status === 201 && existsSync(join(insideDir, "mkdir-inside-fence")), `status=${mkdirAllowed.status}`)

  // Корень данных в Настройках: наружу — 403 и корень прежний; внутрь — можно; пустая строка (корень
  // по умолчанию, он в песочнице) — можно. Возвращаем умолчание, чтобы проверка ничего не оставила.
  const effectiveRoot = async (): Promise<string | undefined> =>
    ((await (await fetch(`${sandbox.baseUrl}/api/project-settings`)).json()) as { effectiveUserDataRoot?: string }).effectiveUserDataRoot
  //
  // (1) Состояние рантайма — в песочнице. Проверка стоит ЗДЕСЬ, а не сразу после старта (GCY5.2, хосты):
  // до GCY5.2 она смотрела, есть ли `<runtime>/var` после старта, — но этот каталог на старте создаёт
  // только MindWave (база журнала и перенос настроек, gnaural-settings-migration.ts); у Gnauralcity базы
  // нет, и `var/` появляется лишь при первой записи настроек компонента. Поэтому проверяется не каталог, а
  // ЗАПИСЬ, которую делают оба хоста: PATCH корня данных ниже пишет `<runtime>/var/gnaural-settings.json`
  // (GnauralCore/server/gnaural-settings.ts, GCY-D24; у MindWave — стор, перенесённый хостом и отданный
  // модулю, у Gnauralcity — собственный стор модуля). Файл с ИМЕННО этим корнем внутри забора — доказательство, что запись этого сервера ушла в
  // песочницу (одно существование у MindWave было бы истинно и до записи — его создаёт перенос на старте).
  // Обратная сторона — настоящий `<server хоста>/var/gnaural-settings.json` (рантайм хоста по умолчанию —
  // его каталог сервера) за эти записи не появился и не переписан: сверяем mtime до и после, сам файл не
  // читаем. Окно — только записи настроек этого сценария, не весь прогон: живое приложение владельца на
  // каждой загрузке страницы шлёт PUT /api/new-project-defaults и переписывает свой файл теми же значениями.
  const sandboxSettingsPath = join(sandbox.runtimeDir, "var", "gnaural-settings.json")
  const hostSettingsPath = join(sandbox.host.serverDir, "var", "gnaural-settings.json")
  const fileStamp = (aPath: string): string =>
    statSync(aPath, { bigint: true, throwIfNoEntry: false })?.mtimeNs.toString() ?? "absent"
  const writtenUserDataRoot = (aPath: string): unknown => {
    try {
      return (JSON.parse(readFileSync(aPath, "utf8")) as { userDataRoot?: unknown }).userDataRoot
    } catch (error) {
      return `unreadable: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  const hostSettingsBefore = fileStamp(hostSettingsPath)
  const rootBefore = await effectiveRoot()
  const rootRefused = await postJson("/api/project-settings", { userDataRoot: fenceOut, migrate: true }, "PATCH")
  check("корень данных вне fence отклонён (403)", rootRefused.status === 403, `status=${rootRefused.status}`)
  check("корень данных не сменился, дерево проектов не перенесено",
    (await effectiveRoot()) === rootBefore && !existsSync(join(fenceOut, "projects")), String(await effectiveRoot()))
  const rootInside = join(insideDir, "userdata")
  await mkdir(rootInside, { recursive: true })
  const rootAllowed = await postJson("/api/project-settings", { userDataRoot: rootInside }, "PATCH")
  check("корень данных внутри fence (200)", rootAllowed.status === 200, `status=${rootAllowed.status}`)
  const sandboxRoot = writtenUserDataRoot(sandboxSettingsPath)
  check("настройки сервера записаны в рантайм песочницы (<runtime>/var/gnaural-settings.json, корень внутри fence)",
    sandboxRoot === rootInside, `${sandboxSettingsPath}: userDataRoot=${JSON.stringify(sandboxRoot)}`)
  const rootReset = await postJson("/api/project-settings", { userDataRoot: "" }, "PATCH")
  check("корень данных по умолчанию (пустая строка) (200)", rootReset.status === 200 && (await effectiveRoot()) === rootBefore,
    `status=${rootReset.status}`)
  const hostSettingsAfter = fileStamp(hostSettingsPath)
  check("настройки хоста в его server/var не тронуты записями песочницы", hostSettingsAfter === hostSettingsBefore,
    `${hostSettingsPath}: mtimeNs ${hostSettingsBefore} → ${hostSettingsAfter}`)
} finally {
  await sandbox.stop()
}

console.log(failures === 0 ? "sandbox-check: OK" : `sandbox-check: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
