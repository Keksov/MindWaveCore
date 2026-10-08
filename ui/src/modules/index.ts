import { assembleModules, type CoreModuleDescriptor } from '@hostkit/app/module-registry'
import { bodyMonitorModule } from '../../../../BodyMonitorCore/ui/module'
import { gnauralModule } from '../../../../GnauralCore/ui/module'

// GCY1.4 (GCY-D29): the module contract and app assembly live in HostKitCore; the host is just its
// configuration — WHICH modules, in WHICH order (navigation, settings tabs, panel lookup and the i18n
// merge all follow this order).
export const registeredModules: readonly CoreModuleDescriptor[] = [
  bodyMonitorModule,
  gnauralModule,
]

const assembled = assembleModules(registeredModules)

export const moduleRoutes = assembled.routes
export const settingsTabs = assembled.settingsTabs
export const modulePanels = assembled.panels