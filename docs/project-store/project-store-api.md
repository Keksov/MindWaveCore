# Project entity — developer guide & section registry

Referenced by the binding rule in `KKMindWave/AGENTS.md` ("Per-file data: the Project entity").
Background: [project-store-plan.md](project-store-plan.md) (decisions PR-D1..D13),
ledger [project-store-progress.json](project-store-progress.json).

## What a project is

Every opened file (wav/flac/gnaural) gets a folder under the user-data root
(`%LOCALAPPDATA%\<root name>` by default — the name is the host's parameter, GCY-D27: MindWave
`KKSoundCore`, Gnauralcity `Gnauralcity`; configurable in editor settings):

```
<userDataRoot>/projects/<slug>-<hash8>/
  project.scp.json   — schemaVersion, kind, source fingerprint, sections{}
  undo.json          — the undo journal (separate: large, written often)
```

- Identity: sha1 of the case-folded absolute source path; renames are handled via re-link.
- Sections are **opaque, subsystem-owned JSON**; the core preserves unknown sections and unknown
  top-level fields on rewrite, so old builds never destroy new data.
- Writes are atomic (tmp+rename); corrupt files are moved aside as `*.broken-<ts>`, never lost.
- The project folder is **text-only**. Binary/cache data goes to the central cache
  (`MindWaveCore/server/tmp/` + manifest, PR-D9), never into the project folder.

## Client API (GnauralCore/ui)

`composables/use-project.ts` — everything is debounced (~500 ms per section) and flushed on file
switch and page unload (keepalive); failures never break file opening:

```ts
openProjectForFile(path)                    // called by the audio store on selection — already wired
getProjectForPath(path)                     // race-safe project resolve for subsystems
readProjectSectionFor<T>(path, name)        // null = no section (=> use editor defaults)
writeProjectSectionFor(path, name, value)   // null value deletes the section
readProjectUndoJournalFor(path)             // undo transport (byte-budget it client-side)
writeProjectUndoJournalFor(path, journal)   // 1.5 s debounce; null clears
useProject()                                // currentProject / projectOpenError refs
```

`composables/use-project-view-state.ts` — `bindProjectViewState({sectionName, filePath, view,
freqView})` wires a viewport pair to a section (register it AFTER your reset-on-file-change watch).

## Server API (GnauralCore/server)

The `projectStore` instance of the server module — one per process, created by
`createGnauralServerModule` in `GnauralCore/server/server-module.ts` since GCY3.6 (before it, a singleton
in `MindWaveCore/server/server.ts`; interface `ProjectStore` in `GnauralCore/server/project-store.ts`):
open/list/get, get/putSection, undo transport, delete, relink, export/import. REST mirror under
`/api/projects*` (routes in `GnauralCore/server/server-routes.ts`, types in
`GnauralCore/ui/protocol/projects.ts`). Server subsystems inside the module call it directly; renders that
must honour project state fold it into their **cache key** (see `voiceMuteFingerprint` in
`GnauralCore/server/audio-render.ts` — a changed override must never serve a stale render).

## Section registry

One subsystem = one section. **Add a row here in the same commit that first writes the section.**

| Section        | Owner (writer)                                   | Shape                                                          | Since |
|----------------|--------------------------------------------------|----------------------------------------------------------------|-------|
| `gtrackLanes`  | gtrack lanes (`use-gtrack-lanes.ts`)             | `{lanes: StoredLane[], journalAt: string \| null}` — legacy `StoredLane[]` still read (= no stamp) | PR2.1, QF2 |
| `laneSpectrum` | per-lane spectrum overrides (`use-gtrack-lanes`) | `Record<laneId, SpectrogramSettings>`                          | PR2.1 |
| `mixExcluded`  | overall-mix exclusions (`use-gtrack-lanes`)      | `{excluded: number[], journalAt: string \| null}` (voice ids) — legacy `number[]` still read | PR2.1, QF2 |
| `waveform`     | Tracks tab display prefs (`TracksPanel.vue`)     | `{mode, scales, colors, opacities, minimap, link, both}`       | PR2.3 |
| `viewAudio`    | AudioPage spectrogram viewport                   | `{time: {startSec,endSec}\|null, freq: {lo,hi}\|null}`         | PR2.3 |
| `viewTracks`   | Tracks tab spectrogram viewport                  | same as `viewAudio`                                            | PR2.3 |
| `voiceState`   | voice colour/hidden/muted (`use-voice-state.ts`) | `Record<voiceId, {color?, hidden?, muted?}>`                   | PR2.4 |
| `panelLayout`  | panel dock layout tree (`use-project-panel-layout.ts` → `@panel/use-panel-layout`) | `{v: 1, root: LayoutNode}` (см. `@panel/layout-model.ts`) | PL6.1 |
| `lintIgnores`  | hidden lint diagnostics (`use-gtrack-lanes`)     | `{voiceId, rule}[]`                                            | LP3.2 |
| `laneSpectrumRange` | per-lane manual spectrum bounds (`use-gtrack-lanes`) | `Record<laneId, {startHz?, stopHz?}>` (only set fields) | SA2.1 |
| `laneSpectrumWindow` | per-lane auto-window seed (`use-gtrack-lanes`) | `Record<laneId, number>`                                    | SA3.1 |
| `graphLayout`  | drag-bar orders of blocks, channels and lane graphs (`use-graph-layout.ts`) | `{v: 1, blocks?, channels?: {waveform?, spectrogram?}, laneGraphs?}` | GD1.2 |
| `overallGraphs` | overall wave/spectrum folded and hidden (`use-overall-graphs.ts`) | `{wave, spectrum, waveHidden, spectrumHidden}` (booleans) | NP5.4 |

(`undo.json` is not a section — use the undo transport.)

`journalAt` (QF-D7, F-0068): the cid of the journal position of the DISPLAYED state at the time of the
write (`undoLogPositions[cursor]`; `null` — position not synced). On open, the steps between the stamp and
the cursor are replayed into this section by `applyLifecycleStep` — in both directions. If the stamp is not
in the journal window, the section is taken as is. The per-path localStorage copies
(`mindwave-gtrack-lanes`, `mindwave-gtrack-mix-excluded`) stay bare arrays. `voiceState` carries no stamp:
the server reads its shape.

Naming: lowerCamelCase, `/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/`, named after the owning subsystem.

(The last five rows were added at GCY4.4: the component had been writing these sections since the steps
named, but they never reached the table — measured by the section names in `GnauralCore/ui` code.)

## Host sections — the namespace (GCY-D18, GCY-D19)

The plan puts a host's own per-file sections (and those of a module other than GnauralCore) **in their own
namespace in this registry**, so that no host and no component update can ever write over the other's
section. What the code holds today (measured at GCY4.4):

- The store enforces only the name pattern above (`SECTION_NAME_PATTERN` in
  `GnauralCore/server/project-store.ts`) — no namespace, nothing reserved. `/api/projects/section`
  accepts any name that matches it.
- Every section written today is the component's (`GnauralCore/ui`) — all the rows above, all
  lowerCamelCase without `-`. The hosts (MindWave, Gnauralcity) and BodyMonitorCore write none.
- No declared entry of `@gnauralcore/ui` exports the client API (`use-project.ts`), and the server's
  `projectStore` lives inside the server module: a host has no way in yet but a deep path, which the
  contract lock refuses (`AGENTS.md`, «Component contract»).

So **the names of this table are the component's**, and the form of a host's namespace (a prefix, and
whether the store or an entry enforces it) is an **open decision**: it is taken with the first host
section, in the same step that adds the entry exporting the section API — not before, and not by a host
picking a name on its own. Until then a host writes no section.

## The three canonical patterns (copy the real code)

1. **New per-file state** — write your section on change, restore on open with a request-id guard
   against fast file switches. Example: `bindProjectViewState` (PR2.3).
2. **Settings with editor defaults (PR-D13)** — the editor keeps GLOBAL defaults (localStorage);
   the section stores only the project's own values; **absent section ⇒ apply defaults, do NOT
   seed**. Example: waveform prefs in `TracksPanel.vue` (PR2.3).
3. **Migrating legacy per-file data** — localStorage stays as a transition safety net; on open,
   section-absent ⇒ one-time seed from localStorage; section-present (even empty!) ⇒ section wins.
   Example: lanes in `use-gtrack-lanes.ts` (PR2.1). For data that lived INSIDE the source file,
   seed once from the file and stop writing the file (voice-state, PR2.4).

## Hard don'ts

- No new localStorage keys keyed by file path (the pre-project pattern; the existing dual-writes
  are the sanctioned transition, do not add more).
- No writes into the SOURCE file for view/editor state (the `.gnaural` voice-state mistake —
  moved out in PR2.4).
- No ad-hoc sidecar files next to source files; per-file data lives in the project folder.
- No binaries in the project folder; caches are central so the cache UI can always enumerate them.
