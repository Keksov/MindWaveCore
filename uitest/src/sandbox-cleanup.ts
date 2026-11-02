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
//   * путь сверяется перед КАЖДЫМ удалением; пустое имя, сам корень, внук и всё вне корня — отказ (удаление с
//     пустой переменной в пути уже стоило каталога артефактов, QF4).
//
// Модуль без побочных действий при импорте: обработчик выхода ставит installSandboxCleanup. Замок —
// MindWaveCore/server/uitest-sandbox-cleanup.test.ts.
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"

/** Корень своих песочниц прогонов. */
export const SANDBOX_ROOT = join(tmpdir(), "mindwave-uitest")
/** SAC-D4: оставленное (падение, процесс, убитый извне) сметается через трое суток. */
export const STALE_SANDBOX_MS = 72 * 3600 * 1000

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

export interface SandboxCleanupOptions {
  readonly root: string
  /** HK_UITEST_KEEP_SANDBOX=1: свои каталоги не удаляются и при успехе. */
  readonly keep: boolean
  readonly staleMs?: number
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
          log(`[sandbox] оставлена ${aOptions.keep ? "(HK_UITEST_KEEP_SANDBOX=1)" : "для разбора"}: ${dir}`)
        } else if (!removeChecked(aOptions.root, dir)) {
          kept.push(dir)
          log(`[sandbox] не удалось удалить (занята?): ${dir}`)
        }
      }
      owned.clear()
      return kept
    },
  }
}

let installed: SandboxCleanup | null = null

/**
 * Уборка процесса: при первом вызове сметает застарелое под корнем (кроме `aSkip` — того, что процесс сейчас
 * возьмёт, и корпуса) и ставит обработчик выхода. Повторные вызовы отдают ту же уборку.
 */
export function installSandboxCleanup(aOptions: SandboxCleanupOptions, aSkip: readonly string[] = []): SandboxCleanup {
  if (installed !== null) return installed
  const log = aOptions.log ?? ((aLine: string) => console.log(aLine))
  const swept = sweepStaleSandboxes(aOptions.root, (aOptions.now ?? Date.now)(), aOptions.staleMs ?? STALE_SANDBOX_MS, aSkip)
  if (swept.length > 0) log(`[sandbox] сметено застарелых песочниц (старше ${Math.round((aOptions.staleMs ?? STALE_SANDBOX_MS) / 3600_000)} ч): ${swept.length}`)
  const cleanup = createSandboxCleanup(aOptions)
  process.on("exit", (aCode) => { cleanup.onExit(aCode) })
  installed = cleanup
  return cleanup
}
