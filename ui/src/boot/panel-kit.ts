import { boot } from 'quasar/wrappers'
import { configureHostKeys } from '@hostkit/app/host-keys'

// gnauralcity GCY1.3 (GCY-D22): the panel framework lives in HostKitCore and takes the prefix of
// its storage keys, channels and window names from the host. MindWave's is 'mindwave-' — exactly
// what the keys were built from before the move, so the owner's saved layout and panel geometry
// stay where they are (no migration).
// GCY1.5: the prefix is the whole shell's one host setting now (`@hostkit/app/host-keys`) — the
// panel framework AND the language choice (`mindwave-locale`, read by the i18n boot file right
// after this one) take their names from it.
//
// First in quasar.config.ts `boot`: nothing names a key before this runs. Every key is computed
// lazily — in component setup, in store functions called from setup, in the dock host's init, in
// the i18n boot file — and route components mount only after all boot files; the shell throws if
// it is asked first.
export default boot(() => {
  configureHostKeys({ keyPrefix: 'mindwave-' })
})
