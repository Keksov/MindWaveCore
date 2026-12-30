// linux-macos LMX7.4: перепись процессов для сценариев — одно место на все системы. Это живое чтение ОС, а не слова
// сервера. Windows — CIM, Linux и macOS — `ps`. Чужое не попадает: движок узнаётся по каталогу своей песочницы в командной
// строке, воркер — по серверу-предку.
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { getPriority } from "node:os"

import { descendantsOf } from "../../../HostKitCore/server/process-tree.ts"

const WINDOWS = process.platform === "win32"
const exeName = (aBase: string): string => WINDOWS ? `${aBase}.exe` : aBase
export const ENGINE_NAME = exeName("Gnaural")
export const SPECTRUM_WORKER_NAME = exeName("SpectrumCoreFftwWorkerProbe")

/**
 * Вне Windows вернуть процессу приоритет без прав администратора нельзя, и сервер понижает рендер, только если спроса нет
 * секунду (GnauralCore/server/render-pass.ts, `LOWER_DELAY_MS`): снимок классов там снимают позже, возврата к Normal не ждут.
 */
export const PRIORITY_RETURNS = WINDOWS
export const PRIORITY_SETTLE_MS = WINDOWS ? 800 : 1_800

export interface EngineProc {
  readonly pid: number
  /** Класс Windows; в Linux и macOS nice самого сценария — «Normal», 19 — «Idle» (его ставит render-pass.ts), иное — «nice N». */
  readonly priority: string
  readonly commandLine: string
}

const powershell = (aScript: string): string =>
  spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", aScript], { encoding: "utf8", windowsHide: true, maxBuffer: 1 << 24 }).stdout ?? ""

const ps = (aColumns: string): readonly string[] =>
  (spawnSync("ps", ["-A", "-ww", "-o", aColumns], { encoding: "utf8", maxBuffer: 1 << 24, env: { ...process.env, LC_ALL: "C.UTF-8" } }).stdout ?? "").split("\n")

/** Обычный — тот, с каким пришёл сам сценарий: движок его наследует, а машины CI с macOS работают на nice −10. */
const priorityOfNice = (aNice: string, aOwn: number): string => aNice === String(aOwn) ? "Normal" : aNice === "19" || aNice === "20" ? "Idle" : `nice ${aNice}`

/** Строки `pid nice команда` от `ps`: движки, чья командная строка содержит метку. */
export const enginesInPs = (aLines: readonly string[], aMark: string, aOwnNice = getPriority()): EngineProc[] =>
  aLines.flatMap((aLine) => {
    const m = /^\s*(\d+)\s+(-?\d+)\s+(.*)$/u.exec(aLine)
    if (m === null || !/^(\S*\/)?Gnaural(\s|$)/u.test(m[3]!) || !m[3]!.includes(aMark)) return []
    return [{ pid: Number(m[1]), priority: priorityOfNice(m[2]!, aOwnNice), commandLine: m[3]! }]
  })

/** Живые движки, чья командная строка содержит метку песочницы (имя её каталога). */
export function engineProcs(aMark: string): EngineProc[] {
  if (!/^[A-Za-z0-9._-]+$/u.test(aMark)) throw new Error(`engineProcs: недопустимая метка песочницы «${aMark}»`)
  if (!WINDOWS) return enginesInPs(ps("pid=,ni=,args="), aMark)
  const out = powershell(
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter "Name='${ENGINE_NAME}'" | Where-Object { $_.CommandLine -like '*${aMark}*' } | ` +
      "ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($p) { \"$($_.ProcessId)|$($p.PriorityClass)|$($_.CommandLine)\" } }",
  )
  return out.split(/\r?\n/u).filter((aLine) => aLine.includes("|")).map((aLine) => {
    const [pid, priority, ...rest] = aLine.split("|")
    return { pid: Number(pid), priority: priority ?? "?", commandLine: rest.join("|") }
  })
}

/** Командная строка процесса; его нет — пусто. */
export const commandLineOf = (aPid: number): string =>
  (WINDOWS
    ? powershell(`(Get-CimInstance Win32_Process -Filter "ProcessId=${aPid}").CommandLine`)
    : spawnSync("ps", ["-ww", "-o", "args=", "-p", String(aPid)], { encoding: "utf8" }).stdout ?? ""
  ).trim()

export interface WorkerMem {
  readonly pid: number
  readonly created: string
  readonly privateBytes: number
}

/** Анонимная память процесса: Linux — RssAnon и VmSwap из /proc, macOS — rss (частного числа `ps` не даёт). */
const privateBytesOf = (aPid: number, aRssKb: number): number => {
  try {
    const status = readFileSync(`/proc/${aPid}/status`, "utf8")
    return [/^RssAnon:\s+(\d+)/mu, /^VmSwap:\s+(\d+)/mu].reduce((aSum, aRe) => aSum + Number(aRe.exec(status)?.[1] ?? 0), 0) * 1024
  } catch {
    return aRssKb * 1024
  }
}

/** Воркеры спектра в дереве процесса aRootPid. */
export function spectrumWorkers(aRootPid: number): WorkerMem[] {
  if (!WINDOWS) {
    const rows = new Map(ps("pid=,ppid=,rss=,lstart=,args=").flatMap((aLine) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/u.exec(aLine)
      return m === null ? [] : [[Number(m[1]), { ppid: m[2]!, rssKb: Number(m[3]), created: m[4]!, args: m[5]! }] as const]
    }))
    const table = [...rows].map(([aPid, aRow]) => `${aPid} ${aRow.ppid}`).join("\n")
    return descendantsOf(table, aRootPid)
      .filter((aPid) => /^(\S*\/)?SpectrumCoreFftwWorkerProbe(\s|$)/u.test(rows.get(aPid)!.args))
      .map((aPid) => ({ pid: aPid, created: rows.get(aPid)!.created, privateBytes: privateBytesOf(aPid, rows.get(aPid)!.rssKb) }))
  }
  // Потомок не старше родителя — защита от переиспользованного PID.
  const text = powershell([
    "$all = @(Get-CimInstance Win32_Process)",
    "$byParent = @{}",
    "foreach ($p in $all) { $k = [int]$p.ParentProcessId; if (-not $byParent.ContainsKey($k)) { $byParent[$k] = @() }; $byParent[$k] += $p }",
    `$root = $all | Where-Object { [int]$_.ProcessId -eq ${aRootPid} } | Select-Object -First 1`,
    "$found = @()",
    "if ($null -ne $root) {",
    "  $queue = [System.Collections.Generic.Queue[object]]::new(); $queue.Enqueue($root)",
    "  while ($queue.Count -gt 0) {",
    "    $parent = $queue.Dequeue()",
    "    foreach ($c in @($byParent[[int]$parent.ProcessId])) {",
    "      if ($null -eq $c -or $c.CreationDate -lt $parent.CreationDate) { continue }",
    `      if ($c.Name -eq '${SPECTRUM_WORKER_NAME}') { $found += $c }`,
    "      $queue.Enqueue($c)",
    "    }",
    "  }",
    "}",
    "$out = @($found | ForEach-Object { $gp = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($null -ne $gp) {",
    "  [pscustomobject]@{ pid = [int]$_.ProcessId; created = $_.CreationDate.ToString('o'); privateBytes = [long]$gp.PrivateMemorySize64 } } })",
    "ConvertTo-Json -InputObject $out -Compress",
  ].join("\n")).trim()
  if (text === "") return []
  const parsed = JSON.parse(text) as WorkerMem | WorkerMem[]
  return Array.isArray(parsed) ? parsed : [parsed]
}
