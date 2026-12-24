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
  undo-log/          — the undo journal: the project's append-only version log (VL-D3,
                       GnauralCore/server/version-log-store.ts; separate: large, written often)
  tmp/               — working copies of the schedule (PTF-D1)
```

(A legacy `undo.json` is dead; the store only sweeps it from old folders.)

- Identity: sha1 of the case-folded absolute source path; renames are handled via re-link.
- Sections are **opaque, subsystem-owned JSON**; the core preserves unknown sections and unknown
  top-level fields on rewrite, so old builds never destroy new data.
- Writes are atomic (tmp+rename); corrupt files are moved aside as `*.broken-<ts>`, never lost.
- The project folder is **text-only**. Binary/cache data goes to the central cache
  (`<userDataRoot>/cache/` + `audio-cache-manifest.json`, PR-D9, WC-D6 — it follows the data root),
  never into the project folder.

## Client API (GnauralCore/ui)

`composables/use-project.ts` — section writes are debounced (500 ms per section) and flushed on file
switch and page unload (keepalive); failures never break file opening:

```ts
openProjectForFile(path)                        // called by the audio store on selection — already wired
getProjectForPath(path)                         // race-safe project resolve for subsystems
followProjectSection(path, name, onRead)        // THE way to restore a section: onRead hears 'value',
                                                //   'absent' or 'failed' — and once more after a failure,
                                                //   when the section can be read again (see below)
readProjectSectionFor<T>(path, name)            // null = no section OR the read failed: only where
                                                //   nothing is written or shown on «no section»
writeProjectSectionFor(path, name, value)       // debounced; null value deletes the section
writeProjectSectionNowFor(path, name, value)    // resolves after the first attempt — when a server
                                                //   render reads the section right after (voice mute)
updateProjectSectionNowFor(path, name, update)  // the same, as an update of the stored value
useProject()                                    // currentProject / projectOpenError refs
```

**«Could not be read» is not «no section»** (F-0167, QA-I75). A busy `project.scp.json` answers 503; a
subsystem that takes it for an absent section seeds its defaults or this window's localStorage copy over
what the project holds. `followProjectSection` keeps the two apart: on `'failed'` show what you have without
the project and write nothing — the section is read again by the same retry series that writes use (rule QF1)
until it succeeds or you call `stop()` (file switched, component gone). An owner's edit made before the read:
a map section (per lane, per voice) — `edit(key, update)`, which lands on top of the stored value; a section
that is one whole value — `stop()`, then the usual `writeProjectSectionFor`. `unread()` tells which case it is.

The undo journal is not a section: it goes through the version-log functions of the same file
(`queueProjectUndoLogCommitsFor`, `readProjectUndoLogChainFor`, `readProjectUndoLogBranchesFor`, …).

`composables/use-project-view-state.ts` — `bindProjectViewState({sectionName, filePath, view,
freqView})` wires a viewport pair to a section (register it AFTER your reset-on-file-change watch).

## Server API (GnauralCore/server)

The `projectStore` instance of the server module — one per process, created by
`createGnauralServerModule` in `GnauralCore/server/server-module.ts` (interface `ProjectStore` in
`GnauralCore/server/project-store.ts`): open/list/get, get/putSection, delete, relink, export/import,
the default project, copy, rename; the journal is the module's version-log store
(`GnauralCore/server/version-log-store.ts`). REST mirror under `/api/projects*` (routes — the undo log
included — in `GnauralCore/server/routes/projects.ts` and `undo-log.ts`, types in `GnauralCore/ui/protocol/projects.ts`). The
user-data root is the host's parameter (its name, GCY-D27, above). Server subsystems inside the module
call it directly; a host has no access to it (see «Host sections» below); renders that
must honour project state fold it into their **cache key** (see `voiceMuteFingerprint` in
`GnauralCore/server/audio-render.ts` — a changed override must never serve a stale render).

## Section registry

One subsystem = one section. **Add a row here in the same commit that first writes the section** — and
the name to the component's registry in code, `GnauralCore/ui/project-sections.ts` (one line of purpose
per name). The two are one list: `GnauralCore/server/project-sections.test.ts` holds the code against the
registry, `validate-qa.js` holds this table against it (first column — one `name` in backquotes per row;
a row too many or missing is red). This table is the COMPONENT's sections only; a host's are listed under
«Host sections» below.

| Section        | Owner (writer)                                   | Shape                                                          | Since |
|----------------|--------------------------------------------------|----------------------------------------------------------------|-------|
| `gtrackLanes`  | gtrack lanes (`use-gtrack-lanes.ts`)             | `{lanes: StoredLane[], journalAt: string \| null}` — legacy `StoredLane[]` still read (= no stamp) | PR2.1, QF2 |
| `laneSpectrum` | per-lane spectrum overrides (`lane-settings-store.ts`) | `Record<laneId, SpectrogramSettings>`                          | PR2.1 |
| `mixExcluded`  | overall-mix exclusions (`lane-settings-store.ts`)      | `{excluded: number[], journalAt: string \| null}` (voice ids) — legacy `number[]` still read | PR2.1, QF2 |
| `waveform`     | Tracks tab display prefs (`TracksPanel.vue`)     | `{mode, scales, colors, opacities, minimap, link, both}`       | PR2.3 |
| `viewTracks`   | Tracks tab spectrogram viewport                  | `{time: {startSec,endSec}\|null, freq: {lo,hi}\|null}`         | PR2.3 |
| `voiceState`   | voice colour/hidden/muted (`use-voice-state.ts`) | `Record<voiceId, {color?, hidden?, muted?}>`                   | PR2.4 |
| `panelLayout`  | panel dock layout tree (`use-project-panel-layout.ts` → `@panel/use-panel-layout`) | `{v: 1, root: LayoutNode}` (см. `@panel/layout-model.ts`) | PL6.1 |
| `lintIgnores`  | hidden lint diagnostics (`lane-settings-store.ts`)     | `{voiceId, rule}[]`                                            | LP3.2 |
| `laneSpectrumRange` | per-lane manual spectrum bounds (`lane-settings-store.ts`) | `Record<laneId, {startHz?, stopHz?}>` (only set fields) | SA2.1 |
| `laneSpectrumWindow` | per-lane auto-window seed (`lane-settings-store.ts`) | `Record<laneId, number>`                                    | SA3.1 |
| `graphLayout`  | drag-bar orders of blocks, channels and lane graphs (`use-graph-layout.ts`) | `{v: 1, blocks?, channels?: {waveform?, spectrogram?}, laneGraphs?}` | GD1.2 |
| `overallGraphs` | overall wave/spectrum folded and hidden (`use-overall-graphs.ts`) | `{wave, spectrum, waveHidden, spectrumHidden}` (booleans) | NP5.4 |

(The undo journal, `undo-log/`, is not a section — use the version-log functions.)

`journalAt` (QF-D7, F-0068): the cid of the journal position of the DISPLAYED state at the time of the
write (`undoLogPositions[cursor]`; `null` — position not synced). On open, the steps between the stamp and
the cursor are replayed into this section by `applyLifecycleStep` — in both directions. If the stamp is not
in the journal window, the section is taken as is. The per-path localStorage copies
(`<host key prefix>gtrack-lanes`, `<host key prefix>gtrack-mix-excluded` — MindWave's `mindwave-gtrack-lanes`,
`mindwave-gtrack-mix-excluded`; `GnauralCore/ui/view-keys.ts`) stay bare arrays. `voiceState` carries no stamp:
the server reads its shape.

Naming: a component section is lowerCamelCase **without `-`** (`COMPONENT_SECTION_NAME` in
`GnauralCore/ui/project-sections.ts`; the hyphen is the host prefix's, see below), named after the owning
subsystem. The store itself accepts any `/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/` (`SECTION_NAME_PATTERN`,
`GnauralCore/server/project-store.ts`). A name is never renamed: it is the owner's data in every saved
`project.scp.json`.

(The last five rows were added at GCY4.4: the component had been writing these sections since the steps
named, but they never reached the table — measured by the section names in `GnauralCore/ui` code.)

## Host sections — the namespace (GCY-D18, GCY-D19; owner's decision 2026-10-16)

A host's own per-file sections (and those of a module other than GnauralCore) live in their own namespace,
so that no host and no component update can ever write over the other's section. The owner's decision of
2026-10-16 («Префикс хоста + вход») fixes its form:

- **A host's section is named `<host key prefix><name>`** — the same prefix as the host's view keys
  (HostKitCore `configureHostKeys({ keyPrefix })` / `hostKey`, GCY4.3): MindWave `mindwave-…`,
  Gnauralcity `gnauralcity-…`. The prefix ends in `-`.
- **No component section contains `-`** (above), so the two namespaces never meet; the store's pattern
  admits both (64 characters in all, the prefix included).
- **A host reads and writes its sections through a new entry of the component that puts the prefix on by
  itself** (on the client the component already holds the host's naming function,
  `createGnauralPlugin({ hostKey })`, GCY4.3); the host never spells the prefix in a section name, and never picks a name inside the component's
  namespace. The entry is added in the step that adds the first host section — not before. Today none
  exists: no declared entry of `@gnauralcore/ui` exports the section API (`use-project.ts`), the server's
  `projectStore` lives inside the server module, a deep path is refused by the contract lock (`AGENTS.md`,
  «Component contract»), and the hosts (MindWave, Gnauralcity) and BodyMonitorCore write no section
  (measured at GCY4.4).
- A host's sections, once there are any, are listed under this heading in a table of their own — not in
  the component's registry above.

What holds it: `GnauralCore/server/project-sections.test.ts` (GnauralCore's `bun run test`) — every section
name the component's code (`ui/` and `server/`) reads or writes is registered, every registered name is
read or written (a dead name is red), a call whose name cannot be read is red outside the section API
itself, no registered name has a `-`, and the real store accepts the registered names and the
host-prefixed ones; `validate-qa.js` — the table above is exactly the registry.

## The three canonical patterns (copy the real code)

1. **New per-file state** — write your section on change, restore on open with a request-id guard
   against fast file switches. Example: `bindProjectViewState` (PR2.3).
2. **Settings with editor defaults (PR-D13)** — the editor keeps GLOBAL defaults (localStorage);
   the section stores only the project's own values; **absent section ⇒ apply defaults, do NOT
   seed**. Example: waveform prefs in `TracksPanel.vue` (PR2.3).
3. **Migrating legacy per-file data** — localStorage stays as a transition safety net; on open,
   section-absent ⇒ one-time seed from localStorage; section-present (even empty!) ⇒ section wins.
   Example: the lane settings in `lane-settings-store.ts` (PR2.1). For data that lived INSIDE the source file,
   seed once from the file and stop writing the file (voice-state, PR2.4).

## Hard don'ts

- No new localStorage keys keyed by file path (the pre-project pattern; the existing dual-writes
  are the sanctioned transition, do not add more).
- No writes into the SOURCE file for view/editor state (the `.gnaural` voice-state mistake —
  moved out in PR2.4).
- No ad-hoc sidecar files next to source files; per-file data lives in the project folder.
- No binaries in the project folder; caches are central so the cache UI can always enumerate them.
