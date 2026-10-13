<template>
  <shell-layout view="hHh lpR fFf" :bun-action-extensions="bunActionExtensions">
    <template #header>
      <q-header elevated class="bg-dark">
        <q-toolbar>
          <shell-connection-indicator />
          <q-icon name="check_circle" :color="exeStatusColor" size="20px" class="q-mr-sm">
            <app-tooltip>{{ exeStatusLabel }}</app-tooltip>
          </q-icon>
          <q-toolbar-title shrink>{{ $t('app.title') }}</q-toolbar-title>
          <q-tabs
            :model-value="route.path"
            dense
            active-color="white"
            indicator-color="white"
            class="q-mx-sm"
          >
            <q-tab
              v-for="tab in navigationTabs"
              :key="tab.path"
              :name="tab.path"
              :label="$t(tab.labelKey)"
              @click="goTo(tab.path)"
            />
          </q-tabs>
          <q-space />
          <shell-language-select />
        </q-toolbar>
      </q-header>
    </template>
  </shell-layout>
</template>

<script setup lang="ts">
// GCY1.5 (план gnauralcity, GCY-D29): макет MindWave собран из частей оболочки HostKitCore — голого
// макета (`ShellLayout`: `q-layout` + `q-page-container` с `router-view`, диалог «Bun-действия», плашка
// потери связи), индикатора связи с Bun и выбора языка. Своё у MindWave — шапка целиком (вкладки,
// индикатор BodyMonitor.exe, заголовок), команда остановки BodyMonitor и действие «Restart exe»,
// которое хост добавляет к «Bun-действиям» оболочки расширением (порядок прежний: Build UI → Restart
// exe → Restart bun).
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import AppTooltip from '@tooltip/AppTooltip.vue'
import type { BrowserMessage } from '../../server/protocol'
import { wsService as wsTransport, type WsTransport } from '@hostkit/ws/ws'
import ShellLayout from '@hostkit/shell/ShellLayout.vue'
import ShellConnectionIndicator from '@hostkit/shell/ShellConnectionIndicator.vue'
import ShellLanguageSelect from '@hostkit/shell/ShellLanguageSelect.vue'
import { requestJson, type AdminBunActionResponse } from '@hostkit/shell/admin-api'
import type { BunActionExtension } from '@hostkit/shell/bun-actions'
import { moduleRoutes } from '../src/modules'
import { useSessionStore } from 'stores/session'

// GCY1.4: ws-транспорт оболочки (HostKitCore) протоколов не знает — команда остановки BodyMonitor
// сверяется с протоколом здесь, взглядом на тот же объект (не копия).
const wsService: WsTransport<BrowserMessage> = wsTransport

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useSessionStore()

const navigationTabs = [
  { path: '/settings', labelKey: 'nav.settings' },
  ...moduleRoutes.map((moduleRoute) => ({ path: `/${moduleRoute.path}`, labelKey: moduleRoute.navLabelKey })),
  { path: '/log', labelKey: 'nav.log' },
  { path: '/archive', labelKey: 'nav.archive' },
] as const

// Ручка `restart-exe` — MindWave (перезапуск BodyMonitor.exe; 409 при активном replay). До GCY1.5 это
// был метод `adminApi.restartExe` в `services/admin-api.ts`; тело то же.
function restartExe(): Promise<AdminBunActionResponse<'restart_exe'>> {
  return requestJson<AdminBunActionResponse<'restart_exe'>>('/api/admin/bun-actions/restart-exe', {
    method: 'POST',
  })
}

const bunActionExtensions: readonly BunActionExtension[] = [
  {
    key: 'restartExe',
    labelKey: 'common.bunActionRestartExe',
    completedKey: 'common.bunActionRestartExeCompleted',
    run: restartExe,
    before: 'restartBun',
  },
]

watch(() => session.connectStopRequestToken, (token) => {
  if (token <= 0) {
    return
  }

  wsService.send({ type: 'bodymonitor_stdio_stop' })
})

function goTo(path: string) {
  if (route.path === path) return
  void router.push(path)
}

const exeStatusColor = computed(() => {
  if (wsService.connectionState.value !== 'connected') {
    return 'negative'
  }

  switch (session.exeState) {
    case 'running': return 'positive'
    case 'starting':
    case 'stopping':
      return 'warning'
    default:
      return 'negative'
  }
})

const exeStatusLabel = computed(() => {
  if (wsService.connectionState.value !== 'connected') {
    return t('common.exeIdle')
  }

  switch (session.exeState) {
    case 'running': return t('common.exeRunning')
    case 'starting': return t('common.exeStarting')
    case 'stopping': return t('common.exeStopping')
    default: return t('common.exeIdle')
  }
})
</script>

