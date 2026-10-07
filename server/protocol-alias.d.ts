// QF14 (F-0089): what the `@protocol` alias IS for code this server runs — types, and nothing else.
//
// Modules of GnauralCore/ui that the server imports (noname-template → gtrack-model, project-api and
// others; `tsc --listFilesOnly -p tsconfig.json` lists them) import the shared protocol through
// `@protocol`. That alias exists for Vite and vue-tsc (MindWaveCore/ui/tsconfig.json); under bun no
// tsconfig on their path maps it, so a VALUE import dies at load — measured 2026-10-07: `import {
// FS_CREATE_DIR_FAILURES } from '@protocol'` in a GnauralCore/ui module imported from this directory →
// «Cannot find package '@protocol'». Type imports are erased and work. So tsconfig.json maps the alias
// here, to types only: a type import is checked against the real protocol, a value import is a type
// error («cannot be used as a value because it was exported using 'export type'») — what would happen
// at runtime, caught before it. Mapping it to ./protocol.ts would pass exactly that import.
// Bun honours the same mapping for files in THIS directory, and there a value import still fails at
// load, as loudly as before («Export named '…' not found in module …protocol-alias.d.ts», measured the
// same day). Server code imports the protocol as ./protocol anyway.
export type * from "../../SharedPasCore/ts/protocol"
