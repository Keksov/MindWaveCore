// panel-layout-tree (PL1.3, PL-D4): the ONE reactive layout tree behind the whole panel dock —
// a module-level singleton like usePanelWindowState's instances map, so the dock host, every
// panel's chrome and the minimap all mutate the same tree. Persistence is a single localStorage
// key (the tree is one document, unlike the legacy per-panel '-mode'/'-dock-size' scheme, which
// is migrated from once). All mutations go through the pure layout-model functions and replace
// tree.value wholesale — watchers stay shallow, undo of a bad mutation is a value swap.
import { ref, shallowReactive, watch, type Ref } from 'vue'

import {
  defaultLayout,
  deserializeLayout,
  dockAxisOf,
  dockToCell,
  dockToEdge,
  isDockedInTree,
  migrateLegacyPanelModes,
  removePanel,
  serializeLayout,
  setChildSizes,
  type LayoutAxis,
  type LayoutEdge,
  type LayoutNode,
  type LegacyPanelDock,
  type SplitChildSize,
} from './layout-model'

export const LAYOUT_STORAGE_KEY = 'mindwave-panel-layout'

/**
 * Where a panel's legacy flat-scheme keys live. Defaults follow the 'mindwave-panel-<id>-*'
 * scheme; the file-open panel passes its 'mindwave-fs-browser-*' overrides (PW-D3).
 */
export interface LegacyPanelKeys {
  readonly panelId: string
  readonly modeKey?: string
  readonly dockSizeKey?: string
  /** Pre-tree default mode/size (the store's old defaultMode: 'right' etc.) — applied when the
   *  legacy keys are absent, so a FRESH install gets the same layout the flat scheme produced. */
  readonly defaultMode?: string
  readonly defaultDockSize?: number
}

export interface PanelLayoutState {
  /** The current tree; replaced wholesale by every mutation — watch it shallowly. */
  readonly tree: Ref<LayoutNode>
  /**
   * One-shot init by the dock host: if nothing persisted under LAYOUT_STORAGE_KEY, build the
   * tree from the panels' legacy '-mode'/'-dock-size' keys (PL-D4). Idempotent; legacy keys
   * are left in place (the '-open'/'-float'/... family stays in use).
   */
  init: (legacyPanels: readonly LegacyPanelKeys[]) => void
  dockPanelToEdge: (panelId: string, edge: LayoutEdge, sizePx?: number) => void
  dockPanelToCell: (panelId: string, targetPanelId: string, edge: LayoutEdge, sizePx?: number) => void
  undockPanel: (panelId: string) => void
  /** Splitter drag (PL-D12): new px extents for children of the split at `splitPath` — one
   *  atomic tree replacement per pointer event, whether it moves one neighbour or a group. */
  resizeChildrenAtPath: (splitPath: readonly number[], updates: readonly SplitChildSize[]) => void
  isDocked: (panelId: string) => boolean
  /** Axis of the split hosting the panel ('row' → vertical sidebar); null when not docked. */
  dockAxis: (panelId: string) => LayoutAxis | null
  /**
   * Live DOM element of a panel's dock cell (PL-D5). PanelDock registers it on render;
   * PanelWindow teleports into it. An ELEMENT (not a selector) on purpose: when a tree change
   * recreates the cell div, the new element flows through this reactive registry and the
   * Teleport re-targets — a selector string would never change and the content would stay
   * attached to the dead node.
   */
  cellHost: (panelId: string) => HTMLElement | null
  setCellHost: (panelId: string, el: HTMLElement) => void
  /** Unregister only if `el` is still the current host (mount of the new cell may precede
   *  unmount of the old one within a patch — a blind delete would clobber the fresh element). */
  clearCellHost: (panelId: string, el: HTMLElement) => void
  /** «Сбросить раскладку» (PL-D3): back to the default tree; per-panel open/float keys untouched. */
  reset: () => void
}

const readItem = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const persist = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Ignore quota / privacy-mode failures — persistence is best-effort.
  }
}

let instance: PanelLayoutState | null = null

export function usePanelLayout(): PanelLayoutState {
  if (instance !== null) {
    return instance
  }

  const tree = ref<LayoutNode>(deserializeLayout(readItem(LAYOUT_STORAGE_KEY)) ?? defaultLayout())
  let initialized = readItem(LAYOUT_STORAGE_KEY) !== null
  const cellHosts = shallowReactive<Record<string, HTMLElement | null>>({})

  watch(tree, (value) => persist(LAYOUT_STORAGE_KEY, serializeLayout(value)))

  const state: PanelLayoutState = {
    tree,
    init: (legacyPanels: readonly LegacyPanelKeys[]): void => {
      if (initialized) {
        return
      }
      initialized = true
      const entries: LegacyPanelDock[] = legacyPanels.map((spec) => {
        const prefix = `mindwave-panel-${spec.panelId}-`
        const sizeRaw = readItem(spec.dockSizeKey ?? `${prefix}dock-size`)
        const size = sizeRaw === null ? spec.defaultDockSize ?? Number.NaN : Number(sizeRaw)
        return {
          panelId: spec.panelId,
          mode: readItem(spec.modeKey ?? `${prefix}mode`) ?? spec.defaultMode ?? '',
          dockSize: size,
        }
      })
      tree.value = migrateLegacyPanelModes(entries)
      // Write even an unchanged default so migration never re-runs against future legacy edits.
      persist(LAYOUT_STORAGE_KEY, serializeLayout(tree.value))
    },
    dockPanelToEdge: (panelId, edge, sizePx?): void => {
      tree.value = dockToEdge(tree.value, panelId, edge, sizePx)
    },
    dockPanelToCell: (panelId, targetPanelId, edge, sizePx?): void => {
      tree.value = dockToCell(tree.value, panelId, targetPanelId, edge, sizePx)
    },
    undockPanel: (panelId): void => {
      tree.value = removePanel(tree.value, panelId)
    },
    resizeChildrenAtPath: (splitPath, updates): void => {
      tree.value = setChildSizes(tree.value, splitPath, updates)
    },
    isDocked: (panelId): boolean => isDockedInTree(tree.value, panelId),
    dockAxis: (panelId): LayoutAxis | null => dockAxisOf(tree.value, panelId),
    cellHost: (panelId): HTMLElement | null => cellHosts[panelId] ?? null,
    setCellHost: (panelId, el): void => {
      cellHosts[panelId] = el
    },
    clearCellHost: (panelId, el): void => {
      if (cellHosts[panelId] === el) {
        cellHosts[panelId] = null
      }
    },
    reset: (): void => {
      tree.value = defaultLayout()
    },
  }

  instance = state
  return state
}
