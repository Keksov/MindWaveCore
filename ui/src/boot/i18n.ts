import { boot } from 'quasar/wrappers'
import messages from 'src/i18n'
import { installHostI18n } from '@hostkit/app/host-i18n'

// GCY1.5 (GCY-D22): the saved language lives under the host's key prefix — for MindWave that is
// still 'mindwave-locale' (the prefix is set by the panel-kit boot file, first in quasar.config.ts).
// GCY2.1 (GCY-D17): creating vue-i18n is HostKitCore's, the same for every host; the messages are ours.
export default boot(({ app }) => {
  installHostI18n(app, messages)
})
