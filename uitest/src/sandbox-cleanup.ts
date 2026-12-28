// sandbox-autoclean (F-0115, QA-I102): ПЕСОЧНИЦА ПРОГОНА НЕ ПЕРЕЖИВАЕТ ЕГО.
//
// Каждый прогон поднимает сервер в своей песочнице под %TEMP%\mindwave-uitest — у сценария на Forest это около
// 1 ГБ (копия корпуса и звуковой кэш). Удаления не было нигде: 2026-11-01 диск C: заполнился до 0 байт посреди
// прогона (203 ГБ песочниц), 2026-11-02 — снова 113 ГБ. Владелец: «Почисти сейчас и заведи автоочистку».
//
// Правила (план docs/sandbox-autoclean):
//   * убирает тот, кто создал (SAC-D2): свой каталог — не из HK_SANDBOX_DIR и лежит ПРЯМО под корнем; уборка —
//     на выходе процесса, а не в stop(): перезапуск поднимает сервер в том же каталоге после stop();
//   * сначала гасятся ещё живые серверы своих песочниц (деревом, по записанному PID) — иначе удаление молча
//     оставит половину занятых файлов;
//   * успех (код 0) — удалить; падение — оставить для разбора и назвать путь; HK_UITEST_KEEP_SANDBOX=1 — оставить
//     всегда (SAC-D3);
//   * оставленное не живёт вечно: первый старт песочницы в процессе сметает каталоги под корнем старше 72 ч
//     (SAC-D4), кроме того, что этот процесс сейчас возьмёт;
//   * оставленное не копится и внутри срока (SAC-D7, SAC-D8): от каждого сценария — только последний упавший
//     прогон, всего — не больше MAX_KEPT_BYTES; песочницы живых процессов и оставленные намеренно
//     (KEEP_SANDBOX_ENV, отметка KEEP_MARK) это правило не трогает и не считает. 2026-12-28 пять падений одного
//     сценария за 40 минут оставили 42 ГБ;
//   * путь сверяется перед КАЖДЫМ удалением; пустое имя, сам корень, внук и всё вне корня — отказ (удаление с
//     пустой переменной в пути уже стоило каталога артефактов, QF4).
//
// Модуль без побочных действий при импорте: обработчик выхода ставит installSandboxCleanup. Замок —
// MindWaveCore/server/uitest-sandbox-cleanup.test.ts.
import { spawnSync } from "node:child_process"
import { existsSync, lstatSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"

/** Корень своих песочниц прогонов. */
export const SANDBOX_ROOT = join(tmpdir(), "mindwave-uitest")
/** SAC-D4: оставленное (падение, процесс, убитый извне) сметается через трое суток. */
export const STALE_SANDBOX_MS = 72 * 3600 * 1000
/** SAC-D8: общий потолок оставленного падениями; самая свежая песочница остаётся, даже если больше его одна. */
export const MAX_KEPT_BYTES = 20 * 1024 ** 3
/** Отметка в песочнице, оставленной намеренно (HK_UITEST_KEEP_SANDBOX=1): её убирает только срок SAC-D4. */
export const KEEP_MARK = ".keep-sandbox"

const samePath = (aA: string, aB: string): boolean => resolve(aA).toLowerCase() === resolve(aB).toLowerCase()

/** Каталог — прямой ребёнок корня с непустым именем (единственное, что уборка вообще может удалить). */
export function isOwnedSandboxPath(aRoot: string, aDir: string): boolean {
  if (aRoot.trim() === "" || aDir.trim() === "") return false
  const dir = resolve(aDir)
  const name = basename(dir)
  return name !== "" && name !== "." && name !== ".." && samePath(dirname(dir), aRoot) && !samePath(dir, aRoot)
}

function removeChecked(aRoot: string, aDir: string): boolean {
  if (!isOwnedSandboxPath(aRoot, aDir)) return false
  try {
    rmSync(resolve(aDir), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  } catch {
    // занят или исчез — ниже решает факт
  }
  return !existsSync(aDir)
}

/**
 * Сметает записи прямо под корнем, изменённые раньше `aNowMs − aMaxAgeMs`, кроме `aSkip`. Возвращает удалённые
 * полные пути. Нет корня — пусто; запись, которую удалить не вышло (занята), не мешает остальным.
 */
export function sweepStaleSandboxes(aRoot: string, aNowMs: number, aMaxAgeMs: number, aSkip: readonly string[] = []): string[] {
  if (!existsSync(aRoot)) return []
  const removed: string[] = []
  for (const name of readdirSync(aRoot)) {
    const full = join(aRoot, name)
    if (aSkip.some((aS) => samePath(aS, full))) continue
    let mtimeMs: number
    try {
      mtimeMs = statSync(full).mtimeMs
    } catch {
      continue
    }
    if (aNowMs - mtimeMs <= aMaxAgeMs) continue
    if (removeChecked(aRoot, full)) removed.push(full)
  }
  return removed
}

/** Имя песочницы — `<сценарий>-<Date.now()>-<pid>`; иное имя — null (его убирает только срок SAC-D4). */
export function parseSandboxName(aName: string): { scenario: string; startedAtMs: number; pid: number } | null {
  const m = /^(.+)-(\d{13})-(\d+)$/.exec(aName)
  return m === null ? null : { scenario: m[1]!, startedAtMs: Number(m[2]), pid: Number(m[3]) }
}

/** Жив ли процесс; «нет прав» — жив. PID, доставшийся чужому процессу, лишь отложит уборку. */
function processAlive(aPid: number): boolean {
  try {
    process.kill(aPid, 0)
    return true
  } catch (aError) {
    return (aError as NodeJS.ErrnoException).code !== "ESRCH"
  }
}

/** Байты каталога; по ссылкам не ходит, исчезнувшее по дороге — ноль. */
function treeBytes(aDir: string): number {
  let total = 0
  try {
    for (const entry of readdirSync(aDir, { withFileTypes: true })) {
      const full = join(aDir, entry.name)
      if (entry.isDirectory()) total += treeBytes(full)
      else if (entry.isFile()) total += lstatSync(full, { throwIfNoEntry: false })?.size ?? 0
    }
  } catch {
    // каталог исчез или закрыт — считаем, что прочли
  }
  return total
}

export interface TrimOptions {
  readonly maxBytes: number
  /** Песочницы этого процесса, оставленные только что: не удаляются, но для своего сценария они последние. */
  readonly keptNow?: readonly string[]
  /** Не трогать и не считать (то, что процесс сейчас возьмёт). */
  readonly skip?: readonly string[]
  readonly isAlive?: (aPid: number) => boolean
}

/**
 * SAC-D7/D8: среди песочниц завершившихся процессов оставляет у каждого сценария последний прогон, затем, пока
 * оставленное больше `maxBytes`, удаляет самые старые — кроме самой свежей и `keptNow`. Возвращает удалённые пути.
 */
export function trimKeptSandboxes(aRoot: string, aOptions: TrimOptions): string[] {
  if (!existsSync(aRoot)) return []
  const isAlive = aOptions.isAlive ?? processAlive
  const listed = (aList: readonly string[] | undefined, aPath: string): boolean => (aList ?? []).some((aP) => samePath(aP, aPath))
  const kept = readdirSync(aRoot).flatMap((aName) => {
    const parsed = parseSandboxName(aName)
    const path = join(aRoot, aName)
    if (parsed === null || listed(aOptions.skip, path) || existsSync(join(path, KEEP_MARK))) return []
    const now = listed(aOptions.keptNow, path)
    return now || !isAlive(parsed.pid) ? [{ ...parsed, path, now }] : []
  }).sort((aA, aB) => Number(aB.now) - Number(aA.now) || aB.startedAtMs - aA.startedAtMs)

  const removed: string[] = []
  const lastPid = new Map<string, number>()
  const survivors = kept.filter((aS) => {
    if (!lastPid.has(aS.scenario)) lastPid.set(aS.scenario, aS.pid)
    if (lastPid.get(aS.scenario) === aS.pid) return true
    if (!removeChecked(aRoot, aS.path)) return true
    removed.push(aS.path)
    return false
  }).map((aS) => ({ ...aS, bytes: treeBytes(aS.path) }))

  let total = survivors.reduce((aSum, aS) => aSum + aS.bytes, 0)
  for (let i = survivors.length - 1; i > 0 && total > aOptions.maxBytes; i -= 1) {
    const s = survivors[i]!
    if (s.now || !removeChecked(aRoot, s.path)) continue
    removed.push(s.path)
    total -= s.bytes
  }
  return removed
}

export interface SandboxCleanupOptions {
  readonly root: string
  /** HK_UITEST_KEEP_SANDBOX=1: свои каталоги не удаляются и при успехе. */
  readonly keep: boolean
  readonly staleMs?: number
  readonly maxKeptBytes?: number
  readonly now?: () => number
  readonly log?: (aLine: string) => void
}

export interface SandboxCleanup {
  /**
   * Свой каталог процесса: на выходе погасить живой сервер (`aLivePid` — PID, пока сервер жив, иначе undefined) и
   * удалить при коде 0. Не прямой ребёнок корня — не регистрируется (false).
   */
  register(aDir: string, aLivePid: () => number | undefined): boolean
  /** Уборка выхода; ставится на `process.on("exit")`, отдельно — для замка. Возвращает оставленные каталоги. */
  onExit(aCode: number): string[]
}

function trimAndLog(aOptions: SandboxCleanupOptions, aLog: (aLine: string) => void, aLists: Pick<TrimOptions, "keptNow" | "skip">): void {
  const maxBytes = aOptions.maxKeptBytes ?? MAX_KEPT_BYTES
  const trimmed = trimKeptSandboxes(aOptions.root, { maxBytes, ...aLists })
  if (trimmed.length > 0) aLog(`[sandbox] убраны прежние упавшие (на сценарий — последняя, всего до ${Math.round(maxBytes / 1024 ** 3)} ГБ): ${trimmed.map((aP) => basename(aP)).join(", ")}`)
}

/** Уборка без обработчика выхода — для замка и для installSandboxCleanup. */
export function createSandboxCleanup(aOptions: SandboxCleanupOptions): SandboxCleanup {
  const log = aOptions.log ?? ((aLine: string) => console.log(aLine))
  const owned = new Map<string, (() => number | undefined)[]>()
  return {
    register(aDir, aLivePid) {
      if (!isOwnedSandboxPath(aOptions.root, aDir)) return false
      const key = resolve(aDir)
      owned.set(key, [...(owned.get(key) ?? []), aLivePid])
      return true
    },
    onExit(aCode) {
      for (const pids of owned.values()) {
        for (const livePid of pids) {
          const pid = livePid()
          if (pid !== undefined) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" })
        }
      }
      const kept: string[] = []
      for (const dir of owned.keys()) {
        if (!existsSync(dir)) continue
        if (aCode !== 0 || aOptions.keep) {
          kept.push(dir)
          if (aOptions.keep) {
            try {
              writeFileSync(join(dir, KEEP_MARK), "")
            } catch {
              // без отметки песочница просто подчинится общему правилу
            }
          }
          log(`[sandbox] оставлена ${aOptions.keep ? "(HK_UITEST_KEEP_SANDBOX=1)" : "для разбора"}: ${dir}`)
        } else if (!removeChecked(aOptions.root, dir)) {
          kept.push(dir)
          log(`[sandbox] не удалось удалить (занята?): ${dir}`)
        }
      }
      owned.clear()
      if (aCode !== 0 && !aOptions.keep) trimAndLog(aOptions, log, { keptNow: kept })
      return kept
    },
  }
}

let installed: SandboxCleanup | null = null

/**
 * Уборка процесса: при первом вызове сметает застарелое и лишнее оставленное под корнем (кроме `aSkip` — того, что процесс сейчас
 * возьмёт, и корпуса) и ставит обработчик выхода. Повторные вызовы отдают ту же уборку.
 */
export function installSandboxCleanup(aOptions: SandboxCleanupOptions, aSkip: readonly string[] = []): SandboxCleanup {
  if (installed !== null) return installed
  const log = aOptions.log ?? ((aLine: string) => console.log(aLine))
  const swept = sweepStaleSandboxes(aOptions.root, (aOptions.now ?? Date.now)(), aOptions.staleMs ?? STALE_SANDBOX_MS, aSkip)
  if (swept.length > 0) log(`[sandbox] сметено застарелых песочниц (старше ${Math.round((aOptions.staleMs ?? STALE_SANDBOX_MS) / 3600_000)} ч): ${swept.length}`)
  trimAndLog(aOptions, log, { skip: aSkip })
  const cleanup = createSandboxCleanup(aOptions)
  process.on("exit", (aCode) => { cleanup.onExit(aCode) })
  installed = cleanup
  return cleanup
}
