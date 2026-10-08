import { boot } from 'quasar/wrappers'
import { createI18n } from 'vue-i18n'
import messages from 'src/i18n'
import { localeStorageKey } from '@hostkit/shell/language'

// GCY1.5 (GCY-D22): the saved language lives under the host's key prefix — for MindWave that is
// still 'mindwave-locale' (the prefix is set by the panel-kit boot file, first in quasar.config.ts).
export default boot(({ app }) => {
  const savedLocale = localStorage.getItem(localeStorageKey()) ?? 'ru'

  const i18n = createI18n({
    locale: savedLocale,
    fallbackLocale: 'en',
    legacy: false,
    messages: messages as Record<string, any>
  })

  app.use(i18n)
})
