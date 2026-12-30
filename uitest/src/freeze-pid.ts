// score-levels-wait SLW2.2 (SLW-D17) — заморозка/разморозка процесса по PID для замка застоя (scenario-render-stall.ts).
// Раннер uitest — node, `bun:ffi` ему недоступен: сценарий запускает ЭТОТ скрипт под bun.exe хоста (host.bunExe):
//   bun.exe freeze-pid.ts suspend|resume <pid>
// В Linux и macOS — SIGSTOP и SIGCONT. Печатает одну строку JSON: {"ok":true,"action":"suspend","pid":123,"status":0} (status — NTSTATUS, 0 = успех).
// Код выхода 0 — успех, 1 — процесс не открыт или NTSTATUS ≠ 0, 2 — неверные аргументы.
// Код под bun зовёт `freezePid` прямо: запуск отдельного bun.exe на занятой машине длится секунды.
import { dlopen, FFIType } from "bun:ffi"

const PROCESS_SUSPEND_RESUME = 0x0800

export type FreezeAction = "suspend" | "resume"

/** Заморозить или разморозить процесс; `ok` — ядро подтвердило. */
export const freezePid = (action: FreezeAction, pid: number): { readonly ok: boolean; readonly status?: number; readonly error?: string } => {
  if (process.platform !== "win32") {
    try {
      process.kill(pid, action === "suspend" ? "SIGSTOP" : "SIGCONT")
      return { ok: true }
    } catch (error) {
      return { ok: false, error: String(error) }
    }
  }
  const kernel32 = dlopen("kernel32.dll", {
    OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.ptr },
    CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
    GetLastError: { args: [], returns: FFIType.u32 },
  })
  const ntdll = dlopen("ntdll.dll", {
    NtSuspendProcess: { args: [FFIType.ptr], returns: FFIType.i32 },
    NtResumeProcess: { args: [FFIType.ptr], returns: FFIType.i32 },
  })
  const handle = kernel32.symbols.OpenProcess(PROCESS_SUSPEND_RESUME, 0, pid)
  if (handle === null || Number(handle) === 0) return { ok: false, error: `OpenProcess failed, GetLastError=${kernel32.symbols.GetLastError()}` }
  const status = action === "suspend" ? ntdll.symbols.NtSuspendProcess(handle) : ntdll.symbols.NtResumeProcess(handle)
  kernel32.symbols.CloseHandle(handle)
  return { ok: status === 0, status }
}

if (import.meta.main) {
  const action = process.argv[2]
  const pid = Number(process.argv[3])
  if ((action !== "suspend" && action !== "resume") || !Number.isInteger(pid) || pid <= 0) {
    console.log(JSON.stringify({ ok: false, error: "usage: suspend|resume <pid>" }))
    process.exit(2)
  }
  const { ok, ...rest } = freezePid(action, pid)
  console.log(JSON.stringify({ ok, action, pid, ...rest }))
  process.exit(ok ? 0 : 1)
}
