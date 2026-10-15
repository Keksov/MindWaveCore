/* eslint-env node */
// https://v2.quasar.dev/quasar-cli-vite/quasar-config-file

import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { HostUiConfig } from '../../HostKitCore/ui/factory/host-ui'
import { hostQuasarConfig } from '../../HostKitCore/ui/factory/quasar-config'

const currentDir = dirname(fileURLToPath(import.meta.url))

// GCY1.6 (GCY-D17, «хост = конфигурация»): MindWave's UI is HostKitCore's host UI factory with this
// configuration. The factory adds what every host shares — the pin of one copy of vue/pinia/vue-i18n/
// vue-router/quasar and of the modules' libraries below, the shell's aliases (@panel, @tooltip,
// @hostkit), the hash router, the build target, the dev proxy, the warn build and the manual chunks.
// The same `hostUi` feeds tsconfig.hostkit.json (generated: `bun ../../HostKitCore/ui/factory/
// write-host-tsconfig.ts .` after changing aliases or pins here — validate-qa.js (workspace root)
// reddens while it is stale).
export const hostUi: HostUiConfig = {
  uiDir: currentDir,
  hostKitDir: resolve(currentDir, '..', '..', 'HostKitCore'),

  // GCY1.3 (GCY-D22): 'panel-kit' FIRST — it gives the panel framework MindWave's key prefix, and
  // the framework refuses to name anything before that. GCY1.5: the prefix is the whole shell's
  // (`@hostkit/app/host-keys`) — 'i18n' right after it reads the saved language under it.
  boot: ['panel-kit', 'i18n', 'module-plugins'],

  css: ['app.scss'],

  extras: ['material-icons'],

  distDir: resolve(currentDir, '..', 'server', 'public'),

  // GCY3.1 (GCY-D23): no aliases of its own. The alias of the shared protocol went with the
  // cut by owners — every file imports its owner's protocol by relative path (GnauralCore/ui/protocol,
  // BodyMonitorCore/ui/protocol.ts, this host's server/protocol.ts, SharedPasCore/ts).
  aliases: {},
  tsPaths: {},

  // The modules' third-party libraries, installed here and pinned to this node_modules like the
  // shell's packages: codemirror — GnauralCore's XML editor; echarts — BodyMonitorCore's charts.
  modulePins: [
    { name: 'codemirror' },
    { scope: '@codemirror' },
    { name: 'echarts', deep: 'bundle-and-types' }
  ],
  // GCY4.1 (GCY-D14): the modules imported BY NAME — `@gnauralcore/ui` and its declared entries (the
  // `exports` of GnauralCore/ui/package.json), turned by the factory into anchored aliases and exact
  // tsconfig paths. BodyMonitorCore is still imported by relative path (outside GCY4.1).
  modulePackages: [resolve(currentDir, '..', '..', 'GnauralCore', 'ui')],
  // BodyMonitorCore's charts in chunks of their own.
  chunks: [
    { package: 'zrender', chunk: 'charts-renderer' },
    { package: 'echarts', chunk: 'charts-core' }
  ],

  // The dev proxy's backend when AppCore passes no PORT.
  defaultBackendPort: 3300,

  // VWG1.1 (VWG-D2/VWG-D3): warn-сборка — та же `quasar build`, но с ЖИВЫМИ дев-предупреждениями Vue.
  // Нужна сценарному слою: в обычной прод-сборке предупреждения вырезаны, поэтому проверка на них там
  // не «слабая», а невозможная. Флаг ВЫКЛЮЧЕН по умолчанию — боевая сборка обязана остаться боевой.
  // VWG3.1: метку в index.html читают ворота сценарного слоя (uitest/src/console-gate.ts).
  vueWarnBuild: {
    enabled: process.env.MW_VUE_WARN === '1',
    marker: '__MW_WARN_BUILD__',
    pluginName: 'mw-warn-build-marker'
  },

  framework: {
    config: {
      dark: true
    },
    iconSet: 'material-icons',
    plugins: ['Notify', 'Dialog']
  }
}

export default hostQuasarConfig(hostUi)
