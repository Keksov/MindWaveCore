/* eslint-env node */
// https://v2.quasar.dev/quasar-cli-vite/quasar-config-file

import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const currentDir = dirname(fileURLToPath(import.meta.url))
const toVitePath = (pathValue: string) => pathValue.replace(/\\/g, '/')

// Backend port for the dev proxy. AppCore may relocate the server to a free port
// (multiple apps at once) and passes it via PORT — follow it, else default 3300.
const backendPort = Number(process.env.PORT) || Number(process.env.SERVER_PORT) || 3300
const proxyTarget = `http://localhost:${backendPort}`

// VWG1.1 (VWG-D2/VWG-D3): warn-сборка — та же `quasar build`, но с ЖИВЫМИ дев-предупреждениями Vue.
// Нужна сценарному слою: в обычной прод-сборке предупреждения вырезаны, поэтому проверка на них там
// не «слабая», а невозможная. Флаг ВЫКЛЮЧЕН по умолчанию — боевая сборка обязана остаться боевой.
const vueWarnBuild = process.env.MW_VUE_WARN === '1'

export default function (/* ctx */) {
  return {
    // GCY1.3 (GCY-D22): 'panel-kit' FIRST — it gives the panel framework MindWave's key prefix, and
    // the framework refuses to name anything before that. GCY1.5: the prefix is the whole shell's
    // (`@hostkit/app/host-keys`) — 'i18n' right after it reads the saved language under it.
    boot: ['panel-kit', 'i18n', 'module-plugins'],

    css: ['app.scss'],

    extras: ['material-icons'],

    build: {
      target: { browser: ['es2022'] },
      vueRouterMode: 'hash',
      distDir: resolve(currentDir, '..', 'server', 'public'),
      alias: {
        '@protocol': resolve(currentDir, '..', '..', 'SharedPasCore', 'ts', 'protocol.ts'),
        // PW1.1 (PW-D8): the universal panel control, importable from module repos.
        // GCY1.3 (GCY-D2): it lives in HostKitCore now — the alias keeps its name, only its target moved.
        '@panel': resolve(currentDir, '..', '..', 'HostKitCore', 'ui', 'panel'),
        // TT1.2 (TT-D7): the universal tooltip control — the ONLY way to add a tooltip anywhere.
        '@tooltip': resolve(currentDir, '..', '..', 'HostKitCore', 'ui', 'tooltip'),
        // GCY1.4 (GCY-D29): the rest of the shell HostKitCore gives hosts and modules — the ws transport
        // (`@hostkit/ws/ws`), the module registry and app assembly, the detached-panel page and route
        // (`@hostkit/app/...`). Set together with its twin in tsconfig.json `paths` (GCY-D17).
        '@hostkit': resolve(currentDir, '..', '..', 'HostKitCore', 'ui')
      },
      extendViteConf(viteConf) {
        // VWG1.1 (VWG-D2): рычаг предупреждений — НЕ `__DEV__` (слова `__DEV__` в сборках Vue нет
        // ни разу), а `process.env.NODE_ENV`: в vue.runtime.esm-bundler.js и
        // @vue/runtime-core/.../runtime-core.esm-bundler.js каждое предупреждение стоит под
        // `process.env.NODE_ENV !== "production"`. Ставится ПЕРВЫМ делом — ниже по функции есть
        // ранний return для массива rollup-выходов.
        if (vueWarnBuild) {
          viteConf.define = {
            ...(viteConf.define ?? {}),
            'process.env.NODE_ENV': JSON.stringify('development')
          }
          // VWG3.1: метка «это warn-сборка» прямо в index.html. По ней ворота сценарного слоя
          // (uitest/src/console-gate.ts) отличают сборку, где предупреждения СУЩЕСТВУЮТ, от
          // обычной, где их вырезали, — и на обычной честно говорят, что ничего не стерегут.
          viteConf.plugins ??= []
          viteConf.plugins.push({
            name: 'mw-warn-build-marker',
            transformIndexHtml() {
              return [{ tag: 'script', injectTo: 'head-prepend', children: 'window.__MW_WARN_BUILD__=true' }]
            }
          })
        }

        viteConf.resolve ??= {}

        const currentAliases = Array.isArray(viteConf.resolve.alias)
          ? viteConf.resolve.alias
          : Object.entries(viteConf.resolve.alias ?? {}).map(([find, replacement]) => ({ find, replacement }))

        const packageRoot = toVitePath(resolve(currentDir, 'node_modules'))
        currentAliases.push(
          { find: /^codemirror$/, replacement: `${packageRoot}/codemirror` },
          { find: /^@codemirror\/(.*)$/, replacement: `${packageRoot}/@codemirror/$1` },
          { find: /^echarts$/, replacement: `${packageRoot}/echarts` },
          { find: /^echarts\/(.*)$/, replacement: `${packageRoot}/echarts/$1` },
          // TE4.8 (track-editor): GnauralCore/ui now carries vue+pinia as devDependencies so its own
          // `bun test` can boot the composable singletons. Vite resolves a bare import from the
          // IMPORTING file, so without this pin a GnauralCore composable would bundle that second copy
          // of vue — two reactivity systems, one app, and singletons that stop being single. Pinia and
          // the rest were already pinned here for exactly this reason.
          // GCY1.3: HostKitCore/ui carries its own vue (and, through bun's peer install, quasar and
          // vue-i18n) for the same reason — the same pins keep @panel/@tooltip on the host's copies.
          { find: /^vue$/, replacement: `${packageRoot}/vue/dist/vue.runtime.esm-bundler.js` },
          { find: /^pinia$/, replacement: `${packageRoot}/pinia/dist/pinia.mjs` },
          { find: /^vue-i18n$/, replacement: `${packageRoot}/vue-i18n/dist/vue-i18n.mjs` },
          { find: /^vue-router$/, replacement: `${packageRoot}/vue-router/dist/vue-router.mjs` },
          { find: /^quasar$/, replacement: `${packageRoot}/quasar/dist/quasar.client.js` },
          { find: /^quasar\/(.*)$/, replacement: `${packageRoot}/quasar/$1` },
        )
        viteConf.resolve.alias = currentAliases

        viteConf.build ??= {}
        viteConf.build.rollupOptions ??= {}

        const applyManualChunks = (output = {}) => ({
          ...output,
          manualChunks(id) {
            if (id.includes('/node_modules/zrender/') || id.includes('\\node_modules\\zrender\\')) {
              return 'charts-renderer'
            }

            if (id.includes('/node_modules/echarts/') || id.includes('\\node_modules\\echarts\\')) {
              return 'charts-core'
            }

            return typeof output.manualChunks === 'function' ? output.manualChunks(id) : undefined
          }
        })

        const currentOutput = viteConf.build.rollupOptions.output
        if (Array.isArray(currentOutput)) {
          viteConf.build.rollupOptions.output = currentOutput.map(applyManualChunks)
          return
        }

        viteConf.build.rollupOptions.output = applyManualChunks(currentOutput)
      }
    },

    devServer: {
      open: false,
      proxy: {
        '/api': {
          target: proxyTarget
        },
        '/ws/ui': {
          target: proxyTarget,
          ws: true
        }
      }
    },

    framework: {
      config: {
        dark: true
      },
      iconSet: 'material-icons',
      plugins: ['Notify', 'Dialog']
    }
  }
}
