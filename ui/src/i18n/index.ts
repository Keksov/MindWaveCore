import en from './locales/en.json'
import ru from './locales/ru.json'
import { assembleAppMessages } from '@hostkit/app/app-messages'
import { registeredModules } from '../modules'

// GCY1.4 (GCY-D29): the merge lives in HostKitCore — host, then the shell's own captions (`panel.*`,
// HostKitCore since GCY1.3), then the modules in the host's order. The host's locales must carry
// `app.title` (the product name; contract in app-messages.ts).
export default assembleAppMessages({ en, ru }, registeredModules)
