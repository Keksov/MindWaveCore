<template>
  <!-- panel-window (PW1.1, PW-D3; reworked PL2.2, PL-D5): the universal panel chrome — floating
       (draggable) or docked into a PanelDock cell. The panel now teleports ITSELF: to <body> when
       floating, into its live cell element when docked (an element, not a selector — see
       PanelLayoutState.cellHost). While docked and the cell is not rendered (hidden dock, page
       without a PanelDock) nothing renders; in detached mode (PW3.x) the content lives in a child
       OS window, so nothing renders here either. -->
  <Teleport v-if="teleportTo !== null" :to="teleportTo">
  <div
    class="panel-window"
    :class="modeClass"
    :style="rootStyle"
    tabindex="0"
  >
    <div class="panel-window__titlebar row items-center no-wrap">
      <div
        class="panel-window__drag row items-center no-wrap col"
        :class="{ 'panel-window__drag--active': isFloating }"
        @pointerdown="onTitlePointerDown"
      >
        <q-icon v-if="icon !== undefined" :name="icon" size="18px" class="q-mr-sm" />
        <span class="panel-window__title">{{ title }}</span>
      </div>

      <!-- SS2.3: optional consumer-supplied title-bar action buttons, left of the dock menu. Unused
           by file-open / track-list (an empty named slot renders nothing) — «Параметры» puts its
           presets button here. -->
      <slot name="titlebar-actions" />

      <!-- FB4.3-refine 1: all window modes collapsed under one icon + menu to cut visual noise.
           PL2.2 interim: the four edge items now mutate the layout tree (root-level docks); the
           PL3.2 minimap button replaces them. -->
      <q-btn flat dense round size="sm" :icon="modeIcon" class="panel-window__dock-menu-btn">
        <app-tooltip>{{ t('panel.dockMenu') }}</app-tooltip>
        <q-menu auto-close>
          <q-list dense style="min-width: 160px">
            <q-item
              v-for="opt in modeOptions"
              :key="opt.key"
              clickable
              :active="opt.active"
              @click="opt.run()"
            >
              <q-item-section avatar><q-icon :name="opt.icon" /></q-item-section>
              <q-item-section>{{ t(opt.label) }}</q-item-section>
            </q-item>
          </q-list>
        </q-menu>
      </q-btn>
      <q-btn flat dense round size="sm" icon="close" :aria-label="t('panel.close')" @click="close" />
    </div>

    <q-separator />

    <slot />
    <slot name="footer" />

    <!-- Resizer: a corner grip when floating. Docked panels are resized by the PanelDock
         splitters between cells (PL2.1) — the per-panel edge grip is gone. -->
    <div v-if="isFloating" class="panel-window__float-resizer" @pointerdown="onFloatResizePointerDown" />
  </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import { useQuasar } from 'quasar'
import { detachedRectKey, readPanelScreenRect, type PanelMode, type PanelWindowState } from './use-panel-window'
import { usePanelLayout } from './use-panel-layout'
import { type LayoutEdge } from './layout-model'
import { createPanelBridgeParent, type PanelBridgeParent, type PanelEventPayload } from './use-panel-bridge'
import AppTooltip from '@tooltip/AppTooltip.vue'

const props = withDefaults(defineProps<{
  readonly state: PanelWindowState
  readonly title: string
  readonly icon?: string
  // PW5.6c: a panel that can't sensibly run in a separate OS window opts out with allow-detach=false
  // to hide the "Separate window" mode. PW5.7c-fix: this MUST default to true — a type-only Boolean
  // prop that is ABSENT is cast by Vue to `false` (not `undefined`), so without the default below
  // modeOptions would drop «detached» for EVERY panel that doesn't explicitly pass :allow-detach.
  // That silent cast is exactly what hid the mode for both file-open and «Список треков».
  readonly allowDetach?: boolean
  // PW5.7: remote-control panels push a serializable state snapshot to their detached child window
  // (which holds no state of its own). Ignored while in-window / for panels that don't set it.
  readonly bridgeState?: unknown
}>(), {
  allowDetach: true,
})

const emit = defineEmits<{
  close: []
  // PW3.1 (PW-D5): a content event bridged back from the detached child window.
  panelEvent: [name: string, payload: PanelEventPayload]
}>()

const { t } = useI18n()
const $q = useQuasar()
const layout = usePanelLayout()

const isFloating = computed<boolean>(() => props.state.mode === 'floating')
const modeClass = computed<string>(() =>
  isFloating.value ? 'panel-window--floating' : 'panel-window--docked',
)

// PL2.2 (PL-D5): where this panel's content lives. Floating → <body>; docked → the LIVE cell
// element registered by PanelDock (null while the cell is not rendered → render nothing, the
// v-if above). Element identity is the re-anchoring signal after a tree change.
const teleportTo = computed<HTMLElement | 'body' | null>(() => {
  if (!props.state.open || props.state.mode === 'detached') {
    return null
  }
  return isFloating.value ? 'body' : layout.cellHost(props.state.panelId)
})

const rootStyle = computed<CSSProperties>(() => {
  if (isFloating.value) {
    const r = props.state.floatRect
    return { position: 'fixed', left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, zIndex: 3000 }
  }
  return {}
})

// PL2.2 interim menu (replaced by the minimap in PL3.2): floating, the four ROOT-level edge
// docks (same visual entries as the flat scheme had) and detach.
interface ModeOption {
  readonly key: string
  readonly icon: string
  readonly label: string
  readonly active: boolean
  readonly run: () => void
}

const dockEdge = (edge: LayoutEdge): void => {
  layout.dockPanelToEdge(props.state.panelId, edge, props.state.dockSize)
  props.state.setMode('docked')
}

const selectFloating = (): void => {
  layout.undockPanel(props.state.panelId)
  props.state.setMode('floating')
}

const modeOptions = computed<readonly ModeOption[]>(() => {
  const opts: ModeOption[] = [
    { key: 'floating', icon: 'picture_in_picture_alt', label: 'panel.dockFloat', active: props.state.mode === 'floating', run: selectFloating },
    { key: 'left', icon: 'border_left', label: 'panel.dockLeft', active: false, run: () => dockEdge('left') },
    { key: 'right', icon: 'border_right', label: 'panel.dockRight', active: false, run: () => dockEdge('right') },
    { key: 'top', icon: 'border_top', label: 'panel.dockTop', active: false, run: () => dockEdge('top') },
    { key: 'bottom', icon: 'border_bottom', label: 'panel.dockBottom', active: false, run: () => dockEdge('bottom') },
  ]
  if (props.allowDetach !== false) {
    opts.push({ key: 'detached', icon: 'open_in_new', label: 'panel.detach', active: props.state.mode === 'detached', run: selectDetached })
  }
  return opts
})

const modeIcon = computed<string>(() => {
  if (props.state.mode === 'floating') return 'picture_in_picture_alt'
  return props.state.mode === 'detached' ? 'open_in_new' : 'space_dashboard'
})

const close = (): void => {
  props.state.open = false
  emit('close')
}

// ---- Detached mode (PW3.1, PW-D1/PW-D6) --------------------------------------------------------
// The panel content moves to a child OS window: same SPA at #/panel/<id> via window.open — in
// AppCore that's WebView2's default popup (same process/origin), in a browser a normal popup.
// While detached this component stays mounted (the host keeps it while the panel is open) but
// renders nothing; it owns the parent side of the bridge.

let bridge: PanelBridgeParent | null = null
// A child F5 looks like child-closed followed by child-ready — debounce the "restore to the
// previous in-window mode" reaction so a reload doesn't yank the panel back (PW-D6).
let childClosedTimer: number | null = null

const cancelChildClosedTimer = (): void => {
  if (childClosedTimer !== null) {
    window.clearTimeout(childClosedTimer)
    childClosedTimer = null
  }
}

const inWindowMode = (): PanelMode =>
  props.state.prevMode !== 'detached' ? props.state.prevMode : 'floating'

const openChildWindow = (): boolean => {
  // Reopen at the child's last on-screen rect (PW4.1); first-ever detach falls back to the
  // floating size. The named target means a still-open child is reused/focused, never duplicated.
  const saved = readPanelScreenRect(detachedRectKey(props.state.panelId))
  const r = props.state.floatRect
  const features = [`width=${Math.round(saved?.w ?? r.w)}`, `height=${Math.round(saved?.h ?? r.h)}`]
  if (saved !== null) {
    features.push(`left=${Math.round(saved.x)}`, `top=${Math.round(saved.y)}`)
  }
  const win = window.open(
    `#/panel/${props.state.panelId}`,
    `mw-panel-${props.state.panelId}`,
    features.join(','),
  )
  if (win === null) {
    return false
  }
  win.focus()
  return true
}

const teardownBridge = (): void => {
  cancelChildClosedTimer()
  bridge?.dispose()
  bridge = null
}

// PW5.7: push the current snapshot to the detached child (no-op while in-window — bridge is null).
const sendCurrentState = (): void => {
  if (bridge !== null && props.bridgeState !== undefined) {
    bridge.sendState(props.bridgeState)
  }
}

// VS2.8: the title prop can be dynamic (e.g. it names the lane a settings panel is retargeted to)
// — mirror it to the detached child's window caption.
const sendCurrentTitle = (): void => {
  if (bridge !== null) {
    bridge.sendTitle(props.title)
  }
}

const ensureBridge = (): void => {
  if (bridge !== null) {
    return
  }
  bridge = createPanelBridgeParent(props.state.panelId, {
    onChildReady: (): void => {
      cancelChildClosedTimer()
      // A freshly-ready child gets the current snapshot immediately (PW5.7) + the caption (VS2.8).
      sendCurrentState()
      sendCurrentTitle()
    },
    onChildClosed: (): void => {
      cancelChildClosedTimer()
      childClosedTimer = window.setTimeout(() => {
        childClosedTimer = null
        // The user closed the child window — the panel returns to the main window (stays open).
        if (props.state.mode === 'detached' && props.state.open) {
          teardownBridge()
          props.state.setMode(inWindowMode())
        }
      }, 1000)
    },
    onPanelEvent: (name, payload): void => emit('panelEvent', name, payload),
  })
}

const detachBlocked = (): void => {
  $q.notify({ type: 'warning', message: t('panel.detachBlocked') })
}

const selectDetached = (): void => {
  // Open the child first (still inside the click's user activation); only then flip the mode —
  // a blocked popup (PW-D1 fallback) leaves the panel exactly where it was. The panel KEEPS its
  // cell in the layout tree (the host hides it while detached), so closing the child returns it
  // to its former place (PL-D4).
  if (props.state.mode === 'detached') {
    return
  }
  if (!openChildWindow()) {
    detachBlocked()
    return
  }
  ensureBridge()
  props.state.setMode('detached')
}

// PL2.2 self-repair: a panel whose persisted mode says 'docked' but whose cell is absent from
// the tree (stale/corrupt storage, a layout reset from another window) falls back to floating —
// otherwise it would silently render nowhere.
const repairDockedWithoutCell = (): void => {
  if (props.state.open && props.state.mode === 'docked' && !layout.isDocked(props.state.panelId)) {
    props.state.setMode('floating')
  }
}
watch(
  () => [props.state.open, props.state.mode, layout.isDocked(props.state.panelId)],
  () => repairDockedWithoutCell(),
)

// App start / returning to the hosting page with a persisted detached panel: one auto-reopen
// attempt (PW-D6); without user activation a browser blocker may refuse -> fall back in-window.
onMounted(() => {
  repairDockedWithoutCell()
  if (props.state.open && props.state.mode === 'detached') {
    if (openChildWindow()) {
      ensureBridge()
    } else {
      props.state.setMode(inWindowMode())
      detachBlocked()
    }
  }
})

// Main-side close while detached (PW-D6): closing the panel closes the child window too.
watch(() => props.state.open, (open) => {
  if (!open && bridge !== null) {
    bridge.requestClose()
    teardownBridge()
  }
})

// PW5.7: forward snapshot changes to the detached child (deep — the snapshot is an object).
watch(() => props.bridgeState, () => sendCurrentState(), { deep: true })
// VS2.8: forward title changes too (retargeting a panel renames its detached window).
watch(() => props.title, () => sendCurrentTitle())

// Host unmount (e.g. the main window navigates away): close the child cleanly instead of letting
// its watchdog time out. mode stays 'detached' + open stays true, so remounting reopens it.
onBeforeUnmount(() => {
  if (bridge !== null && props.state.open && props.state.mode === 'detached') {
    bridge.requestClose()
  }
  teardownBridge()
})

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(value, max))

// Generic pointer-drag: wire window listeners until pointerup.
const beginDrag = (onMove: (event: PointerEvent) => void): void => {
  const move = (event: PointerEvent): void => onMove(event)
  const up = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

// FB4.2: drag the floating window by its title bar.
const onTitlePointerDown = (event: PointerEvent): void => {
  if (!isFloating.value) {
    return
  }
  event.preventDefault()
  const startX = event.clientX
  const startY = event.clientY
  const origin = { ...props.state.floatRect }
  beginDrag((moveEvent) => {
    props.state.setFloatRect({
      x: clamp(origin.x + (moveEvent.clientX - startX), 0, window.innerWidth - 80),
      y: clamp(origin.y + (moveEvent.clientY - startY), 0, window.innerHeight - 40),
    })
  })
}

// FB4.2: resize the floating window from its bottom-right grip.
const onFloatResizePointerDown = (event: PointerEvent): void => {
  event.preventDefault()
  event.stopPropagation()
  const startX = event.clientX
  const startY = event.clientY
  const origin = { ...props.state.floatRect }
  beginDrag((moveEvent) => {
    props.state.setFloatRect({
      w: Math.max(props.state.minFloatW, origin.w + (moveEvent.clientX - startX)),
      h: Math.max(props.state.minFloatH, origin.h + (moveEvent.clientY - startY)),
    })
  })
}

// PL2.2: the docked edge-grip resizer is gone — docked panels are resized by the PanelDock
// splitters (PL2.1). state.dockSize survives as the size HINT a panel brings to its next dock.
</script>

<style scoped lang="scss">
.panel-window {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--q-dark-page, #fff);
  box-sizing: border-box;

  &--floating {
    border: 1px solid rgba(128, 128, 128, 0.35);
    border-radius: 6px;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
    overflow: hidden;
  }

  /* PL2.2: a docked panel simply fills its PanelDock cell — position/order/borders belong to
     the dock renderer (PL2.1) now, not to the panel. */
  &--docked {
    position: relative;
    flex: 1 1 auto;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
  }

  &__titlebar {
    flex: 0 0 auto;
    padding: 2px 4px 2px 8px;
    background: rgba(128, 128, 128, 0.1);
    user-select: none;
  }

  &__drag {
    min-width: 0;
    padding: 4px 0;
    &--active { cursor: move; }
  }

  &__title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__float-resizer {
    position: absolute;
    right: 0;
    bottom: 0;
    width: 16px;
    height: 16px;
    cursor: nwse-resize;
  }
}
</style>
