// GCY5.1 (план gnauralcity, GCY-D31, GCY-D32): ХОСТ ПЕСОЧНИЦЫ uitest — ИЗ РЕЕСТРА ХОСТОВ.
//
// ЗАЧЕМ. До GCY5.1 uitest знал один хост — MindWave: каталог сервера (`sandbox.ts`: `../server`), его
// `bun.exe`, его `public/index.html`, его след `server/var/ui-diag.log`, его корень данных и один корпус
// `uitest/corpus/forest`. GCY-D31: «uitest получает хост параметром. Песочница берёт из реестра хостов
// (GCY-D32) каталог сервера, `bun.exe`, имя корня данных и маршрут; у записи `tests.json` появляется поле
// `host` (по умолчанию — MindWave), `validate-qa.js` его сверяет. Корпус — свой на хост.»
//
// КАК ХОСТ ДОХОДИТ ДО СЦЕНАРИЯ. Параметр — переменная окружения `HK_UITEST_HOST` (uitest-env.ts): раннер
// ставит её каждому тесту из поля `host` его записи, человек — руками. Не задана — `mindwave`. Сценарии
// не меняются: `startSandboxServer()` поднимает сервер хоста ПРОЦЕССА, а `uiDiagTrail`, `serverDir`,
// корпус (`corpus-seed.ts`) и ворота консоли (`console-gate.ts`) — тоже его. Хост один на процесс
// намеренно: эти значения модульные (их импортируют больше двадцати читателей следа), и хост «на вызов»
// молча развёл бы песочницу с ними. Кому нужны несколько хостов в одном процессе — раннеру — тот берёт
// всё по id явно: `uitestHost(id)`, `uiDiagTrailFor(id)`, `corpusOf(id)` (corpus-host.ts).
//
// ЧТО ИЗ РЕЕСТРА, А ЧТО — ПРАВИЛО. Из `hosts.json`: каталоги ui и server, имя корня данных, маршрут и (GCY5.2)
// префикс ключей вида.
// Правила, общие для всех хостов, — здесь, по одному месту на каждое: `bun.exe` лежит в каталоге сервера
// (его кладёт туда `HostKitCore/scripts/init-host.bat`), точка входа — `server.ts` (её же запускает
// `bun run start` каждого хоста и рестарт каркаса), собранный UI — `public/index.html` там же, след
// диагностики — `var/ui-diag.log` там же (GCY-D26: каталог диагностики хоста — всегда его `server/var`;
// что сервер песочницы пишет именно туда, доказывает её старт — `proveWired`, GCY-D34).
//
// Модуль ЧИСТЫЙ: при импорте ничего не читает и не бросает (реестр читается при первом обращении). Его
// импортируют сценарии под node (strip-types: ни enum, ни parameter properties), серверный замок
// `MindWaveCore/server/uitest-ui-diag-trail.test.ts` под bun и `validate-qa.js` — ради `HOST_CORPORA`.
import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { createUiDiagTrail, type UiDiagTrail } from "./ui-diag-trail.ts"
import { UITEST_HOST_ENV, uitestHostIdFromEnv } from "./uitest-env.ts"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const workspaceDir = resolve(uitestDir, "..", "..")

/** Реестр хостов (GCY-D32) — файл в корне рабочего пространства. */
export const hostsJsonPath = join(workspaceDir, "hosts.json")

/** Хост, когда `HK_UITEST_HOST` не задан, — MindWave (GCY-D31: «по умолчанию — MindWave»). */
export const DEFAULT_HOST_ID = "mindwave"

/** Точка входа сервера каждого хоста (их `bun run start` — `./bun run server.ts`). */
export const SERVER_ENTRY = "server.ts"

/**
 * КОРПУС — СВОЙ НА ХОСТ (GCY-D31): id хоста → каталог его корпуса относительно `MindWaveCore/uitest`.
 * Корпус в git не лежит (`uitest/.gitignore`), поэтому объявление — здесь, а не «что нашлось на диске»:
 * его сверяет `validate-qa.js` (ключ — хост реестра; корпусный тест хоста без корпуса — красный), по нему
 * раннер отказывает до прогона. Путь MindWave прежний — настоящий корпус владельца с накопленным журналом
 * не переносится и не переименовывается. Корпус Gnauralcity (GCY5.2) посеян копией посевного проекта корпуса
 * MindWave (`HK_UITEST_HOST=gnauralcity node src/corpus-seed.ts --from-host=mindwave`): тот же трек, свой журнал.
 */
export const HOST_CORPORA: Readonly<Record<string, string>> = {
  mindwave: "corpus/forest",
  gnauralcity: "corpus/gnauralcity-forest",
}

/** Запись реестра — как в `hosts.json` (пути — от корня рабочего пространства, через «/»). */
export interface RegistryHost {
  readonly id: string
  readonly title: string
  readonly repo: string
  readonly uiDir: string
  readonly serverDir: string
  readonly dataRootName: string
  readonly route: string
  readonly viewKeyPrefix: string
}

/** Хост глазами uitest: запись реестра и всё, что из неё следует, — абсолютными путями. */
export interface UitestHost {
  readonly id: string
  readonly title: string
  /** Каталог UI в форме реестра (`Gnauralcity/ui`) — для сообщений «соберите UI». */
  readonly uiDirRel: string
  readonly uiDir: string
  readonly serverDir: string
  readonly bunExe: string
  readonly serverEntry: string
  readonly publicIndexHtml: string
  /** След `ui-diag.log` сервера этого хоста — ЕДИНСТВЕННОЕ место, где uitest строит его путь (GCY-D34). */
  readonly uiDiagPath: string
  /** Имя корня данных: песочница кладёт данные в `<sandbox>/localappdata/<dataRootName>`. */
  readonly dataRootName: string
  /** Маршрут страницы хоста (`/#/audio`): `sandbox.appUrl` = адрес сервера + он. */
  readonly route: string
  /**
   * GCY5.2 (GCY-D22): префикс ключей вида хоста в localStorage (`mindwave-`, `gnauralcity-`) — то, что его
   * boot-файл передаёт в `configureHostKeys({ keyPrefix })`; совпадение сверяет `validate-qa.js`.
   */
  readonly viewKeyPrefix: string
}

const REGISTRY_FIELDS = ["id", "title", "repo", "uiDir", "serverDir", "dataRootName", "route", "viewKeyPrefix"] as const

let registry: readonly RegistryHost[] | null = null

/**
 * Записи реестра. Битый реестр — отказ с путём: полностью его сверяет `validate-qa.js`, здесь — ровно то,
 * без чего песочницу не поднять (поля — непустые строки).
 */
export function readHostRegistry(): readonly RegistryHost[] {
  if (registry !== null) return registry
  let doc: unknown
  try {
    doc = JSON.parse(readFileSync(hostsJsonPath, "utf8"))
  } catch (error) {
    throw new Error(`реестр хостов не прочитан: ${hostsJsonPath} — ${String(error)} (GCY-D32)`)
  }
  const hosts = (doc as { hosts?: unknown } | null)?.hosts
  if (!Array.isArray(hosts) || hosts.length === 0) {
    throw new Error(`реестр хостов ${hostsJsonPath}: нет непустого списка "hosts" (GCY-D32)`)
  }
  registry = hosts.map((aEntry: unknown, aIndex: number) => {
    const entry = aEntry as Record<string, unknown> | null
    const bad = REGISTRY_FIELDS.filter((aField) => typeof entry?.[aField] !== "string" || (entry[aField] as string).trim() === "")
    if (bad.length > 0) {
      throw new Error(`реестр хостов ${hostsJsonPath}: hosts[${aIndex}] без полей ${bad.join(", ")} — сверь validate-qa.js (GCY-D32)`)
    }
    return entry as unknown as RegistryHost
  })
  return registry
}

/** Id всех хостов реестра, в его порядке. */
export function hostIds(): string[] {
  return readHostRegistry().map((aHost) => aHost.id)
}

/** Хост по id. Нет такого в реестре — отказ со списком, а не песочница чужого хоста. */
export function uitestHost(aId: string): UitestHost {
  const entry = readHostRegistry().find((aHost) => aHost.id === aId)
  if (entry === undefined) {
    throw new Error(`хост «${aId}» не зарегистрирован в ${hostsJsonPath} (есть: ${hostIds().join(", ")}) — GCY-D31`)
  }
  const serverDir = join(workspaceDir, entry.serverDir)
  return {
    id: entry.id,
    title: entry.title,
    uiDirRel: entry.uiDir,
    uiDir: join(workspaceDir, entry.uiDir),
    serverDir,
    bunExe: join(serverDir, process.platform === "win32" ? "bun.exe" : "bun"),
    serverEntry: SERVER_ENTRY,
    publicIndexHtml: join(serverDir, "public", "index.html"),
    uiDiagPath: join(serverDir, "var", "ui-diag.log"),
    dataRootName: entry.dataRootName,
    route: entry.route,
    viewKeyPrefix: entry.viewKeyPrefix,
  }
}

/** Id хоста ПРОЦЕССА: `HK_UITEST_HOST`, иначе `mindwave`. Проверку против реестра делает `processHost()`. */
export function processHostId(): string {
  return uitestHostIdFromEnv() ?? DEFAULT_HOST_ID
}

/** Хост процесса. Неизвестный id в `HK_UITEST_HOST` — отказ, называющий переменную. */
export function processHost(): UitestHost {
  const id = processHostId()
  try {
    return uitestHost(id)
  } catch (error) {
    throw new Error(`${UITEST_HOST_ENV}=${id}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * GCY5.2 (GCY-D22): префикс ключей вида хоста ПРОЦЕССА (`mindwave-` у MindWave, `gnauralcity-` у Gnauralcity) —
 * из реестра. Сценарий, который сеет или читает ключ вида внутри страницы (`addInitScript`, `evaluate`),
 * передаёт туда этот префикс аргументом: код страницы модулей uitest не видит. Литерал `mindwave-…` в коде
 * тестов запрещён (`validate-qa.js`): на Gnauralcity такой засев молча ничего не значит.
 */
export function viewKeyPrefix(): string {
  return processHost().viewKeyPrefix
}

/** Ключ вида хоста процесса: `viewKey("panel-layout")` → `mindwave-panel-layout` у MindWave. */
export function viewKey(aRest: string): string {
  return `${viewKeyPrefix()}${aRest}`
}

/** Журнальный след сервера хоста `aHostId` (по умолчанию — хоста процесса). */
export function uiDiagTrailFor(aHostId: string = processHostId()): UiDiagTrail {
  return createUiDiagTrail(uitestHost(aHostId).uiDiagPath)
}

/** Объявлен ли у хоста корпус uitest. */
export function hasCorpus(aHostId: string): boolean {
  return Object.hasOwn(HOST_CORPORA, aHostId)
}

/**
 * Каталог корпуса хоста. Не объявлен — ГРОМКИЙ отказ: корпусный прогон чужого хоста на корпусе MindWave
 * был бы прогоном не того, что заявлено, а «нет корпуса — пустая песочница» — зелёным ни о чём.
 */
export function corpusDirFor(aHostId: string): string {
  const rel = HOST_CORPORA[aHostId]
  if (rel === undefined || !hasCorpus(aHostId)) {
    throw new Error(
      `у хоста «${aHostId}» нет корпуса uitest (HOST_CORPORA в uitest/src/hosts.ts объявляет: ` +
        `${Object.keys(HOST_CORPORA).join(", ")}). Корпусный тест на нём не прогнать: объявите корпус там и посейте его ` +
        `(${UITEST_HOST_ENV}=${aHostId} node src/corpus-seed.ts), либо запишите тесту corpusSafe:false с причиной (GCY-D31).`,
    )
  }
  return join(uitestDir, ...rel.split("/"))
}
