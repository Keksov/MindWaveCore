import { boot } from 'quasar/wrappers'
import { configurePanelKit } from '@panel/panel-kit'

// gnauralcity GCY1.3 (GCY-D22): the panel framework lives in HostKitCore and takes the prefix of
// its storage keys, channels and window names from the host. MindWave's is 'mindwave-' — exactly
// what the keys were built from before the move, so the owner's saved layout and panel geometry
// stay where they are (no migration).
//
// First in quasar.config.ts `boot`: nothing names a key before this runs. Every key is computed
// lazily — in component setup, in store functions called from setup, in the dock host's init —
// and route components mount only after all boot files; the framework throws if it is asked first.
export default boot(() => {
  configurePanelKit({ keyPrefix: 'mindwave-' })
})
