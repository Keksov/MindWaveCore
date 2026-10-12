import type { RouteRecordRaw } from 'vue-router'
import { panelHostRoute } from '@hostkit/app/panel-host-route'
import { moduleRouteRecords } from '@hostkit/app/host-router'
import {
  loadLogArchivePage,
  loadLogPage,
  loadMainLayout,
  loadSettingsPage,
} from '../../router/page-loaders'
import { moduleRoutes, modulePanels } from '../modules'

const routes: RouteRecordRaw[] = [
  // PW2.1 (PW-D4): a detached child window's content — OUTSIDE MainLayout (no nav/header).
  // GCY1.4 (GCY-D29): the page and its route come from HostKitCore; the host hands it its panels.
  panelHostRoute(modulePanels),
  {
    path: '/',
    component: loadMainLayout,
    children: [
      { path: '', redirect: '/settings' },
      { path: 'settings', component: loadSettingsPage },
      // GCY2.1: the modules' routes as vue-router records — HostKitCore, the same for every host.
      ...moduleRouteRecords(moduleRoutes),
      { path: 'log', component: loadLogPage },
      { path: 'archive', component: loadLogArchivePage }
    ]
  }
]

export default routes
