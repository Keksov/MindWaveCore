<template>
  <!-- panel-layout-tree (PL2.1, PL-D5): recursive renderer of the layout tree. A split node is a
       flex row/column of its VISIBLE children with drag-splitters between them; a cell node is an
       empty host element the panel's CONTENT teleports itself into — a docked PanelWindow, or the
       host page's central tracks area (PL-D2, via cellHost(TRACKS_PANEL_ID)). Content is never
       rendered through slots here: a structural tree change recreates these wrapper divs, and
       teleported content survives that as a DOM move while slot content would remount. Hidden
       panels (closed / detached) keep their cell in the TREE but are simply not rendered —
       reopening restores the panel to its place. -->
  <div
    v-if="splitNode !== null"
    class="panel-dock__split"
    :class="`panel-dock__split--${splitNode.axis}`"
  >
    <template v-for="(child, pos) in visibleChildren" :key="childKey(child)">
      <div
        v-if="pos > 0"
        class="panel-dock__splitter"
        :class="`panel-dock__splitter--${splitNode.axis}`"
        @pointerdown="onSplitterPointerDown($event, pos)"
      />
      <PanelDock
        :node="child.node"
        :path="child.path"
        :hidden-panel-ids="hiddenPanelIds"
        :style="childStyle(child)"
      />
    </template>
  </div>
  <div
    v-else
    :ref="onCellRef"
    class="panel-dock__cell"
    :class="{ 'panel-dock__cell--tracks': isTracksCell }"
    :data-panel-cell="cellPanelId ?? ''"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  DEFAULT_CELL_SIZE_PX,
  TRACKS_PANEL_ID,
  containsPanel,
  type LayoutNode,
  type LayoutSplitNode,
} from './layout-model'
import { usePanelLayout } from './use-panel-layout'

const props = defineProps<{
  /** Subtree to render; the ROOT instance omits it and renders the live layout tree. */
  readonly node?: LayoutNode
  /** Real child-index path of `node` in the FULL tree — resize targets address the real tree. */
  readonly path?: readonly number[]
  /** Docked panels currently not shown (closed / detached); their cells are skipped, not removed. */
  readonly hiddenPanelIds?: readonly string[]
}>()

const layout = usePanelLayout()

const node = computed<LayoutNode>(() => props.node ?? layout.tree.value)
const path = computed<readonly number[]>(() => props.path ?? [])
const hidden = computed<ReadonlySet<string>>(() => new Set(props.hiddenPanelIds ?? []))

const splitNode = computed<LayoutSplitNode | null>(() => (node.value.kind === 'split' ? node.value : null))
const cellPanelId = computed<string | null>(() => (node.value.kind === 'cell' ? node.value.panelId : null))
const isTracksCell = computed<boolean>(() => cellPanelId.value === TRACKS_PANEL_ID)

const isVisible = (candidate: LayoutNode): boolean => {
  if (candidate.kind === 'cell') {
    return candidate.panelId === TRACKS_PANEL_ID || !hidden.value.has(candidate.panelId)
  }
  return candidate.children.some((child) => isVisible(child))
}

interface RenderChild {
  readonly node: LayoutNode
  /** Index in the REAL children array (≠ position among visible ones). */
  readonly index: number
  readonly path: readonly number[]
  /** Extent along the split axis; null = this is the flex child. */
  readonly px: number | null
}

// The flex rule mirrors flexChildIndex(), but over the VISIBLE children only: when the tree's
// designated flex child is hidden, the last visible one flexes so the split still fills its box.
const visibleChildren = computed<readonly RenderChild[]>(() => {
  const split = splitNode.value
  if (split === null) {
    return []
  }
  const visible = split.children
    .map((child, index) => ({ child, index }))
    .filter((entry) => isVisible(entry.child))
  const tracksPos = visible.findIndex((entry) => containsPanel(entry.child, TRACKS_PANEL_ID))
  const flexPos = tracksPos >= 0 ? tracksPos : visible.length - 1
  return visible.map((entry, pos) => ({
    node: entry.child,
    index: entry.index,
    path: [...path.value, entry.index],
    px: pos === flexPos ? null : entry.child.sizePx ?? DEFAULT_CELL_SIZE_PX,
  }))
})

const childKey = (child: RenderChild): string =>
  child.node.kind === 'cell' ? `cell-${child.node.panelId}` : `split-${child.index}`

const childStyle = (child: RenderChild): Record<string, string> =>
  child.px === null ? { flex: '1 1 auto' } : { flex: `0 0 ${child.px}px` }

// Generic pointer-drag (as in PanelWindow): window listeners until pointerup.
const beginDrag = (onMove: (event: PointerEvent) => void): void => {
  const move = (event: PointerEvent): void => onMove(event)
  const up = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

// Splitter between visible children pos-1 and pos: it drags the px-holding neighbor (there is
// exactly one flex child per split, so at least one neighbor holds px). Adjusting a px child
// shifts space to/from the flex branch — the shared-dimension resize of req. 3 comes for free.
const onSplitterPointerDown = (event: PointerEvent, pos: number): void => {
  const split = splitNode.value
  const before = visibleChildren.value[pos - 1]
  const after = visibleChildren.value[pos]
  if (split === null || before === undefined || after === undefined) {
    return
  }
  const target = before.px !== null ? before : after
  if (target.px === null) {
    return
  }
  const sign = target === before ? 1 : -1
  const horizontal = split.axis === 'row'
  event.preventDefault()
  const start = horizontal ? event.clientX : event.clientY
  const startSize = target.px
  beginDrag((moveEvent) => {
    const delta = (horizontal ? moveEvent.clientX : moveEvent.clientY) - start
    layout.resizeAtPath(target.path, startSize + sign * delta)
  })
}

// The cell HOST element for a docked PanelWindow (see PanelLayoutState.cellHost). Instances are
// keyed by panelId in the parent v-for, so one instance never switches between panels; only the
// stale-element guard in clearCellHost is needed for patch-order races.
let registeredEl: HTMLElement | null = null
const onCellRef = (el: unknown): void => {
  const id = cellPanelId.value
  if (id === null) {
    return
  }
  const element = el instanceof HTMLElement ? el : null
  if (element !== null) {
    registeredEl = element
    layout.setCellHost(id, element)
  } else if (registeredEl !== null) {
    layout.clearCellHost(id, registeredEl)
    registeredEl = null
  }
}
</script>

<style scoped lang="scss">
.panel-dock__split {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;

  &--row { flex-direction: row; }
  &--column { flex-direction: column; }
}

.panel-dock__cell {
  display: flex;
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.panel-dock__splitter {
  flex: 0 0 6px;
  align-self: stretch;
  background: rgba(128, 128, 128, 0.12);
  transition: background 0.15s;

  &:hover { background: rgba(128, 128, 128, 0.35); }
  &--row { cursor: col-resize; }
  &--column { cursor: row-resize; }
}
</style>
