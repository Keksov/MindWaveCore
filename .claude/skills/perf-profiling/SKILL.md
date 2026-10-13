---
name: perf-profiling
description: Run a profiling session on the KKMindWave editor — the built-in client/server timing apparatus behind PERF_LOG_ENABLED and UNDO_LOG_PERF_LOG_ENABLED. Use when hunting a slowdown in the tracks editor, the undo journal, or any client/server latency question. Also read before touching perf-log.ts, undo-log-perf-log.ts, or app.config.performance.
---

# Perf diagnostics

The editor carries a built-in profiling apparatus, written during the undo-journal slowdown hunt
(2026-07-22/23). It is **off by default** and lives behind exactly two flags:

| Flag | File | Covers |
|---|---|---|
| `PERF_LOG_ENABLED` | `GnauralCore/ui/composables/perf-log.ts` | all client timings (`[gtrack-perf]` console lines), the longtask + Vue-measure observers, live-instance counters, **and** `app.config.performance` |
| `UNDO_LOG_PERF_LOG_ENABLED` | `GnauralCore/server/undo-log-perf-log.ts` (since GCY3.5) | server timings → `undo-log-perf.log` in the host's diagnostics directory (MindWave: `MindWaveCore/server/var`, GCY-D26) + stdout, and the event-loop lag probe |

**To profile again, set the relevant flag(s) to `true` and rebuild** (`MindWaveCore/ui`:
`bun run build`). A useful session usually wants both — a client fetch measured at 300–700 ms
against a server handler measured in single-digit ms is exactly how «the main thread was already
blocked before our code ran» was proven.

Binding notes, each one learned the hard way:

- **Never leave them on.** `app.config.performance` makes Vue `mark()`+`measure()` every component
  on every lifecycle phase (~200 calls per edit in the tracks editor). That is not measurement
  overhead you can ignore — it dominated the very numbers it was producing.
- **Vue clears its marks but never its measures.** The user-timing buffer grows unbounded and
  `measure()` itself slows down, so the whole page decays over a session. `perf-log.ts` therefore
  calls `performance.clearMeasures()` inside the observer that already consumed the entries — keep
  that, or any future profiling session will again measure its own decay.
- **A uniform slowdown across UNRELATED component trees means the apparatus, not a component.** Two
  independent trees degrading in lockstep while their own item counts stay flat is the signature.
- **`var/undo-log-perf.log` is append-only and never rotated** (~3 MB per day of profiling).
- Vue's measure names carry the angle brackets — match `'<QItem> patch'`, not `'QItem patch'`.

Background and the full chain of findings: `MindWaveCore/docs/undo-journal-row-actions/`.
