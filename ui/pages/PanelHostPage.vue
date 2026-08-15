<template>
  <!-- panel-window (PW2.1, PW-D4): the detached child window's whole page — resolves the panel
       content component from the module-contributed registry by the /panel/:panelId route param
       and renders it full-window. The same content component is hosted by PanelWindow in the
       main window; here the OS window frame is the chrome. -->
  <div class="panel-host">
    <component
      :is="panelComponent"
      v-if="panelComponent !== null"
      :bridge-state="bridgeState"
      v-bind="{ ...eventHandlers, ...requestProp }"
    />
    <div v-else class="panel-host__missing">
      <q-banner dense rounded class="bg-orange-1 text-orange-10">
        {{ t('panel.unknown') }}: {{ panelId }}
      </q-banner>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watchEffect, type Component } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { createPanelBridgeChild, type PanelBridgeChild } from '@panel/use-panel-bridge'
import { detachedRectKey, writePanelScreenRect } from '@panel/use-panel-window'
import { modulePanels } from '../src/modules'

const route = useRoute()
const { t } = useI18n()

const panelId = computed<string>(() => String(route.params.panelId ?? ''))
const panel = computed(() => modulePanels.find((p) => p.id === panelId.value))

// PW2.2 (PW-D5): the child side of the panel bridge — announces child-ready, keeps the
// parent-liveness watchdog (self-close on parent loss, PW-D2), obeys close-panel, and carries
// the content component's events to the main window. One bridge per window: the panel id is
// fixed by this window's URL.
// PW5.7: the latest parent-pushed snapshot; remote-control content (e.g. «Список треков») renders it.
const bridgeState = ref<unknown>(undefined)
// VS2.8: the parent-pushed dynamic caption (e.g. «Параметры: <голос>: Спектр»); null until pushed.
const bridgeTitle = ref<string | null>(null)
let bridge: PanelBridgeChild | null = panel.value !== undefined
  ? createPanelBridgeChild(panelId.value, {
      onState: (s) => { bridgeState.value = s },
      onTitle: (title) => { bridgeTitle.value = title },
    })
  : null

// PW4.1 (PW-D7): remember this window's on-screen rect so the next detach/auto-reopen restores
// it. There is no move event, so poll screenX/screenY on an interval as well as on resize; write
// only when it actually changed. Content coordinates (screenX/screenY + innerWidth/innerHeight).
let geometryTimer: number | null = null
let lastGeometry = ''

const captureGeometry = (): void => {
  if (panelId.value === '') {
    return
  }
  const w = window.innerWidth
  const h = window.innerHeight
  if (w <= 0 || h <= 0) {
    return
  }
  const rect = { x: window.screenX, y: window.screenY, w, h }
  const signature = `${rect.x},${rect.y},${rect.w},${rect.h}`
  if (signature === lastGeometry) {
    return
  }
  lastGeometry = signature
  writePanelScreenRect(detachedRectKey(panelId.value), rect)
}

onMounted(() => {
  window.addEventListener('resize', captureGeometry)
  geometryTimer = window.setInterval(captureGeometry, 1000)
  captureGeometry()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', captureGeometry)
  if (geometryTimer !== null) {
    window.clearInterval(geometryTimer)
    geometryTimer = null
  }
  bridge?.dispose()
  bridge = null
})

const panelComponent = computed<Component | null>(() => {
  const p = panel.value
  return p === undefined ? null : defineAsyncComponent(p.component)
})

// The OS window caption (PW-D4); tracks the locale too. VS2.8: a parent-pushed dynamic title wins
// over the static manifest key (which remains the pre-push fallback).
watchEffect(() => {
  const p = panel.value
  document.title = bridgeTitle.value ?? (p === undefined ? t('app.title') : t(p.titleKey))
})

// TD2.1 (TD-D3): the request-response half of the bridge, handed to the content as a plain async
// function — the content cannot tell a bridged call from a local one, which is what lets the SAME
// view render in both windows. Only panels that declared `bridgeRequests` get it (see the registry:
// an undeclared function prop would land in the DOM as an attribute).
const requestProp = computed<Record<string, unknown>>(() => {
  if (panel.value?.bridgeRequests !== true) {
    return {}
  }
  return {
    bridgeRequest: (name: string, ...args: unknown[]): Promise<unknown> =>
      bridge === null
        ? Promise.reject(new Error(`panel-request "${name}": this window has no bridge`))
        : bridge.request(name, args),
  }
})

// Generic listeners for the content component: 'close' closes this OS window (allowed for
// script-opened windows; the pagehide handler tells the parent); the panel's declared events
// are forwarded over the bridge to the main window (PW2.2).
const eventHandlers = computed<Record<string, (...args: unknown[]) => void>>(() => {
  const p = panel.value
  if (p === undefined) {
    return {}
  }
  const handlers: Record<string, (...args: unknown[]) => void> = {
    onClose: (): void => window.close(),
  }
  for (const name of p.events ?? []) {
    handlers[`on${name.charAt(0).toUpperCase()}${name.slice(1)}`] = (...args: unknown[]): void => {
      bridge?.sendEvent(name, args)
    }
  }
  return handlers
})
</script>

<style scoped lang="scss">
.panel-host {
  height: 100vh;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--q-dark-page, #fff);

  &__missing { padding: 12px; }
}
</style>
