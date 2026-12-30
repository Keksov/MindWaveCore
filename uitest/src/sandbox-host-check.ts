// GCY5.1 (план gnauralcity, GCY-D31): ДЫМ МЕХАНИЗМА «ХОСТ ПЕСОЧНИЦЫ — ИЗ РЕЕСТРА».
//
// Поднимает песочницу хоста ПРОЦЕССА (`HK_UITEST_HOST`; раннер ставит его из поля `host` записи теста,
// по умолчанию — mindwave) и проверяет, что всё, что uitest берёт от хоста, — этого хоста, а не MindWave:
//   (1) сервер — этого хоста: его страница — байт в байт собранный UI хоста, и не UI другого хоста;
//   (2) след — в `server/var/ui-diag.log` ЭТОГО хоста (GCY-D26): своя строка-метка дошла туда и не дошла
//       в след другого хоста (песочница уже доказала проводку на старте; здесь — что не перепутан файл);
//   (3) данные — в песочнице: корень данных сервера — `<sandbox>/localappdata/<dataRootName>`, страница
//       хоста (`route` реестра) заводит в нём проект, корней других хостов в песочнице нет, а настоящий
//       (`%LOCALAPPDATA%\<dataRootName>`, на Linux и macOS `~/.<dataroot>`) не тронут;
//   (4) ключи вида — с префиксом хоста (GCY-D22: `configureHostKeys` в boot-файле хоста), с префиксом
//       другого хоста — ни одного.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/sandbox-host-check.ts   (без переменной — MindWave)
// Свой порт 3410 (F-0001: у соседей разные; HK_UITEST_PORT переопределяет). Требует собранный UI хоста.
import { existsSync, readdirSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { homedir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { hostIds, processHostId, uitestHost } from "./hosts.ts"
import { startSandboxServer } from "./sandbox.ts"
import { createUiDiagTrail, UI_DIAG_WIRING_MARK } from "./ui-diag-trail.ts"
import { uitestPort } from "./uitest-env.ts"

/**
 * GCY5.2: префикс ключей вида каждого хоста — поле `viewKeyPrefix` реестра (до GCY5.2 — таблица-копия здесь).
 * Что оно равно префиксу из boot-файла хоста (`configureHostKeys({ keyPrefix })`: MindWave —
 * `MindWaveCore/ui/src/boot/panel-kit.ts`, Gnauralcity — `Gnauralcity/ui/src/boot/host.ts`), сверяет
 * `validate-qa.js`; здесь его берут из реестра НАПРЯМУЮ (`uitestHost`), не через песочницу.
 */
const VIEW_KEY_PREFIX: Readonly<Record<string, string>> = Object.fromEntries(
  hostIds().map((aId) => [aId, uitestHost(aId).viewKeyPrefix]),
)
/** Единственный ключ с одним именем у всех хостов (GCY4.3, CLAUDE.md). */
const SHARED_VIEW_KEYS: ReadonlySet<string> = new Set(["gnaural-track-editor-target"])

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
const samePath = (aA: string, aB: string): boolean =>
  process.platform === "win32" ? aA.toLowerCase() === aB.toLowerCase() : aA === aB

// Ожидаемый хост — из окружения и реестра НАПРЯМУЮ, а не из sandbox.ts: иначе песочница, забывшая хост, проверяла бы сама себя.
const host = uitestHost(processHostId())
const others = hostIds().filter((aId) => aId !== host.id).map((aId) => uitestHost(aId))
const ownPrefix = VIEW_KEY_PREFIX[host.id]
if (ownPrefix === undefined) {
  console.error(`sandbox-host-check: у хоста «${host.id}» в реестре нет префикса ключей вида (viewKeyPrefix в hosts.json)`)
  process.exit(1)
}
console.log(`[host-check] хост процесса: ${processHostId()} (${host.title}); сервер ${host.serverDir}`)

/** Снимок настоящего корня данных хоста: есть ли, mtime корня и его projects, список проектов. */
const localAppData = process.env["LOCALAPPDATA"] ?? ""
// То же правило, что `defaultUserDataRoot` сервера (GnauralCore/server/project-store.ts).
const realDataRoot = localAppData === "" ? join(homedir(), `.${host.dataRootName.toLowerCase()}`) : join(localAppData, host.dataRootName)
const snapshotRealRoot = (): string => {
  if (!existsSync(realDataRoot)) return "нет"
  const projects = join(realDataRoot, "projects")
  const list = existsSync(projects) ? readdirSync(projects).sort() : []
  return JSON.stringify({
    rootMtime: statSync(realDataRoot).mtimeMs,
    projectsMtime: existsSync(projects) ? statSync(projects).mtimeMs : null,
    projects: list,
  })
}
const realBefore = snapshotRealRoot()

const sandbox = await startSandboxServer({ port: uitestPort(3410) })
const browser = await chromium.launch({ headless: true })
try {
  check("песочница поднята для хоста процесса", sandbox.host.id === host.id && sandbox.host.id === processHostId(), sandbox.host.id)

  // (1) Сервер — этого хоста: страница = его собранный UI и ≠ собранному UI любого другого хоста.
  const served = await (await fetch(`${sandbox.baseUrl}/`)).text()
  const ownIndex = await readFile(host.publicIndexHtml, "utf8")
  check("страница сервера — собранный UI этого хоста", served === ownIndex, host.publicIndexHtml)
  for (const other of others) {
    if (!existsSync(other.publicIndexHtml)) continue
    const foreign = await readFile(other.publicIndexHtml, "utf8")
    check(`страница сервера — не UI хоста ${other.id}`, served !== foreign, other.publicIndexHtml)
  }

  // (2) След — свой, в server/var этого хоста.
  check("след песочницы — server/var/ui-diag.log этого хоста", samePath(sandbox.uiDiagTrail.path, host.uiDiagPath), sandbox.uiDiagTrail.path)
  const nonce = randomUUID()
  const otherOffsets = others.map((aOther) => ({ host: aOther, trailOffset: sizeOf(aOther.uiDiagPath) }))
  const ownOffset = sizeOf(host.uiDiagPath)
  const posted = await fetch(`${sandbox.baseUrl}/api/ui-diag`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lines: [`${UI_DIAG_WIRING_MARK} host-check ${host.id} ${nonce}`] }),
  })
  await posted.arrayBuffer().catch(() => undefined)
  check("POST /api/ui-diag принят", posted.ok, `status=${posted.status}`)
  let arrived = false
  for (const deadline = Date.now() + 10_000; Date.now() < deadline && !arrived; await sleep(50)) {
    arrived = (await sliceOf(host.uiDiagPath, ownOffset)).includes(nonce)
  }
  check("метка дошла в след этого хоста", arrived, host.uiDiagPath)
  for (const { host: other, trailOffset } of otherOffsets) {
    const tail = await sliceOf(other.uiDiagPath, trailOffset)
    check(`метки нет в следе хоста ${other.id}`, !tail.includes(nonce), other.uiDiagPath)
  }

  // (3) Данные — в песочнице.
  const expectedDataRoot = join(sandbox.localAppDataDir, host.dataRootName)
  const settings = (await (await fetch(`${sandbox.baseUrl}/api/project-settings`)).json()) as { effectiveUserDataRoot?: string }
  check(
    "корень данных сервера — <sandbox>/localappdata/<dataRootName>",
    typeof settings.effectiveUserDataRoot === "string" && samePath(settings.effectiveUserDataRoot, expectedDataRoot),
    `${String(settings.effectiveUserDataRoot)} (ожидался ${expectedDataRoot})`,
  )

  // (4) Страница хоста по маршруту реестра: приложение поднялось, ключи вида — с префиксом хоста.
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 } })
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  const mounted = await page
    .waitForFunction(() => {
      const root = document.querySelector("#q-app") as { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } } | null
      return root?.__vue_app__?.config.globalProperties.$pinia?._s.has("audio") === true
    }, undefined, { timeout: 60_000 })
    .then(() => true, () => false)
  check(`страница ${host.route} смонтирована (стор audio есть)`, mounted, sandbox.appUrl)

  // Заготовка проекта (NP3.2) — в корне данных песочницы; ждём условие, а не время.
  const projectsDir = join(expectedDataRoot, "projects")
  let projects: string[] = []
  for (const deadline = Date.now() + 20_000; Date.now() < deadline; await sleep(200)) {
    projects = existsSync(projectsDir) ? readdirSync(projectsDir) : []
    if (projects.length > 0) break
  }
  check("проект заведён в корне данных песочницы", projects.length > 0, `${projectsDir}: [${projects.join(", ")}]`)
  for (const other of others.filter((aOther) => aOther.dataRootName !== host.dataRootName)) {
    const foreignRoot = join(sandbox.localAppDataDir, other.dataRootName)
    check(`в песочнице нет корня данных хоста ${other.id}`, !existsSync(foreignRoot), foreignRoot)
  }

  // Ключи вида пишутся по ходу подъёма — ждём первый ключ хоста, затем снимаем весь список.
  const keysNow = (): Promise<string[]> => page.evaluate(() => Object.keys(localStorage).sort())
  let keys: string[] = []
  for (const deadline = Date.now() + 15_000; Date.now() < deadline; await sleep(200)) {
    keys = await keysNow()
    if (keys.some((aKey) => aKey.startsWith(ownPrefix))) break
  }
  const own = keys.filter((aKey) => aKey.startsWith(ownPrefix))
  const otherPrefixes = Object.entries(VIEW_KEY_PREFIX).filter(([aId]) => aId !== host.id).map(([, aPrefix]) => aPrefix)
  const foreign = keys.filter((aKey) => otherPrefixes.some((aPrefix) => aKey.startsWith(aPrefix)))
  // Ключи не через префикс хоста (у MindWave — `mw_*` модуля BodyMonitorCore, он не берёт имён у хоста) —
  // не предмет GCY-D22; печатаются, чтобы их число было видно, но не валят дым.
  const unprefixed = keys.filter((aKey) => !aKey.startsWith(ownPrefix) && !SHARED_VIEW_KEYS.has(aKey) && !foreign.includes(aKey))
  check(`ключи вида с префиксом «${ownPrefix}» есть`, own.length > 0, own.join(", "))
  check(`ключей с префиксом другого хоста (${otherPrefixes.join(", ")}) нет`, foreign.length === 0, foreign.join(", "))
  console.log(`INFO: ключей без префикса хоста ${unprefixed.length}${unprefixed.length === 0 ? "" : `: ${unprefixed.join(", ")}`}`)
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const realAfter = snapshotRealRoot()
check(`настоящий корень данных ${host.dataRootName} не тронут`, realAfter === realBefore, `${realDataRoot}: ${realBefore === "нет" ? "нет" : "есть"}`)

console.log(failures === 0 ? `sandbox-host-check (${host.id}): OK` : `sandbox-host-check (${host.id}): ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)

function sizeOf(aPath: string): number {
  try {
    return statSync(aPath).size
  } catch {
    return 0
  }
}

/** Срез следа от отметки (только новые байты — след MindWave весит десятки МБ); файла нет — пусто. */
async function sliceOf(aPath: string, aFrom: number): Promise<string> {
  return (await createUiDiagTrail(aPath).since(aFrom).catch(() => Buffer.alloc(0))).toString("utf8")
}
