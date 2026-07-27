// IR6.1 (owner 2026-07-27): a sink for CLIENT-side diagnostics. The graphs blank on Save in two
// different ways — sometimes the whole track with an hourglass, sometimes just a fragment without
// one — and the sequence that distinguishes them happens faster than it can be watched. The client
// has no reachable console in the hosted WebView2 UI, so the trail has to land in a file the way
// fs-browser.log does; this module is that file's writer.
//
// PURE instrumentation: append-only, never throws into a request, no behaviour anywhere depends on
// it. Modelled on fs-browser-log.ts (same var/ directory, same swallow-everything write chain).
import { appendFile, mkdir, rm } from "node:fs/promises"
import { join } from "node:path"

const LOG_DIR = join(import.meta.dir, "var")
export const UI_DIAG_LOG_PATH = join(LOG_DIR, "ui-diag.log")

// A client batch is one POST; refuse an absurd one rather than growing the file without bound.
const MAX_LINES_PER_BATCH = 500
const MAX_LINE_CHARS = 2000

let writeChain: Promise<unknown> = mkdir(LOG_DIR, { recursive: true }).catch(() => undefined)

/** Append client lines verbatim (they carry their own timestamps, from the client's own clock). */
export const uiDiagAppend = (aLines: readonly string[]): number => {
  const lines = aLines
    .slice(0, MAX_LINES_PER_BATCH)
    .map((line) => line.slice(0, MAX_LINE_CHARS).replace(/[\r\n]+/g, " "))
  if (lines.length === 0) return 0
  const payload = `${lines.join("\n")}\n`
  writeChain = writeChain
    .catch(() => undefined)
    .then(() => appendFile(UI_DIAG_LOG_PATH, payload))
    .catch(() => undefined)
  return lines.length
}

/** Start a fresh trail — the client calls this once per session so one repro is one readable file. */
export const uiDiagReset = (): void => {
  writeChain = writeChain
    .catch(() => undefined)
    .then(() => rm(UI_DIAG_LOG_PATH, { force: true }))
    .catch(() => undefined)
}
