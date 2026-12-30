// NP4.4 — АДРЕС КАТАЛОГА ПРОЕКТА В ПЕСОЧНИЦЕ. Одно место на весь uitest.
//
// ПОЧЕМУ ФАЙЛ ПОЯВИЛСЯ. Семь сценариев и проб держали свою копию одного и того же помощника:
//
//     const dirs = await readdir(root).catch(() => [])
//     return dirs.length === 0 ? null : join(root, dirs[0]!)
//
// «Первый каталог по алфавиту» был верен ровно до тех пор, пока проект в песочнице был один.
// NP3.2 завёл создание заготовки при старте программы: теперь рядом с проектом фикстуры всегда
// лежит `noname-<hash8>`, а «noname» сортируется раньше почти любого имени фикстуры («points»,
// «forest»…). Журнала у свежего noname нет — и счётчик шагов с диска читает НОЛЬ при живых
// дельтах в соседнем каталоге. Измерение молча переехало на чужой проект; поймано на
// scenario-schedule-props-commit (три красных при восьми дельтах kind=schedule-props на диске).
// Дублирование и есть причина, по которой одна ошибка живёт в семи файлах, поэтому правило
// переезжает СЮДА, а не чинится семь раз.
//
// КАК АДРЕСУЕМ ТЕПЕРЬ — ПО ЛИЧНОСТИ, а не по позиции и не эвристикой. Каталог проекта тот, чей
// `project.scp.json` указывает на файл, который тест открыл. Две отвергнутые альтернативы:
//   * «исключить noname-*» — заплатка по имени, отвалится от следующей заготовки;
//   * «тот, у кого есть undo-log» — угадывание, и оно соврёт ровно в тесте, который проверяет,
//     что журнала ЕЩЁ НЕТ (вернёт чужой каталог вместо честного null).
//
// ПОЧЕМУ НЕ ЗОВЁМ ФУНКЦИЮ СЕРВЕРА. У сервера есть ровно то, что нужно, и оно детерминированное:
// `project-store.ts` экспортирует `projectDirName(path)` = `<slug>-<hash8>` и
// `projectIdentityKey(path)`. Импортировать их отсюда НЕЛЬЗЯ — измерено, а не предположено:
// раннер uitest — node (bun виснет на chromium.launch), а node грузит TypeScript в режиме
// strip-only и падает на `project-store.ts:687` с
// `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX: TypeScript parameter property is not supported`.
// Поэтому ключ тождества здесь ПОВТОРЁН — и, чтобы повтор не разъехался с оригиналом (память
// «Call the real function in probes»), замок `MindWaveCore/server/uitest-project-dir.test.ts`
// под bun импортирует НАСТОЯЩИЙ `projectIdentityKey` и сверяет его с этим на таблице путей.
// Разойдутся — покраснеет серверный `bun run test`, то есть прогон того, кто правит тождество.
import { readdir, readFile } from "node:fs/promises"
import { join, resolve } from "node:path"

import { processHost } from "./hosts.ts"

/**
 * Как песочница раскладывает данные пользователя (LOCALAPPDATA подменён в sandbox.ts). GCY5.1 (GCY-D31):
 * корень данных — хоста процесса (`dataRootName` реестра; у MindWave — `KKSoundCore`, как прежде).
 * GCY5.2: `<sandbox>/localappdata/<dataRootName>` строится только здесь (его же отдаёт `sandbox.dataRootDir`);
 * сценарию, у которого объекта песочницы ещё нет, — `dataRootOf(каталог песочницы)`.
 */
export const dataRootOf = (aSandboxDir: string): string =>
  join(aSandboxDir, "localappdata", processHost().dataRootName)

export const projectsRootOf = (aSandboxDir: string): string =>
  join(dataRootOf(aSandboxDir), "projects")

/** Имя файла проекта — то же, что `PROJECT_FILE_NAME` в server/project-store.ts. */
export const PROJECT_FILE_NAME = "project.scp.json"

/**
 * Ключ тождества проекта — КОПИЯ `projectIdentityKey` из server/project-store.ts
 * (нормализованный абсолютный путь, вне Linux сложенный в нижний регистр). Пустой путь — ошибка, как и
 * там: `resolve("")` вернул бы рабочий каталог и молча совпал бы не с тем проектом.
 */
export const projectIdentityKey = (aSourcePath: string): string => {
  const trimmed = aSourcePath.trim()
  if (trimmed === "") throw new Error("projectIdentityKey: путь пуст — адресовать нечего")

  // Регистр имени различает только Linux (LMX-D14, path-platform.ts сервера; сверяет тот же замок).
  return process.platform === "linux" ? resolve(trimmed) : resolve(trimmed).toLowerCase()
}

/**
 * Каталог проекта для ОТКРЫТОГО файла, или `null`, если проекта ещё/уже нет.
 *
 * `null` — законный ответ, а не отказ: он означает «сервер ещё не завёл проект этому файлу»
 * (и именно этого ждут пробы, проверяющие отсутствие журнала). Чужие каталоги в ответ не
 * подставляются никогда — в этом вся разница с прежним `dirs[0]`.
 */
export async function projectDirFor(aSandboxDir: string, aSourcePath: string): Promise<string | null> {
  const root = projectsRootOf(aSandboxDir)
  const wanted = projectIdentityKey(aSourcePath)
  for (const entry of await readdir(root).catch(() => [] as string[])) {
    const raw = await readFile(join(root, entry, PROJECT_FILE_NAME), "utf8").catch(() => null)
    if (raw === null) continue // каталог без файла проекта (или карантинный .broken-<ts>) — не он
    let stored: unknown
    try {
      stored = (JSON.parse(raw) as { source?: { path?: unknown } }).source?.path
    } catch {
      continue // недописанный JSON при живой записи — не повод падать, на следующем опросе дочитаем
    }
    if (typeof stored === "string" && stored.trim() !== "" && projectIdentityKey(stored) === wanted) {
      return join(root, entry)
    }
  }

  return null
}
