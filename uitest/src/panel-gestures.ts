// Общие жесты дока (@panel) для проб и сценариев: меню титлбара, зоны минимапа, геометрия ячейки,
// чтение ключа раскладки.
//
// Вынесено из probe-panel-dock.ts (QS4.3), когда те же жесты понадобились сценарию: две копии
// «как открыть меню панели» разошлись бы при первой же правке хрома, и разошлись бы молча —
// проба осталась бы зелёной на своей копии.
import type { Locator, Page } from "playwright"

import { viewKey } from "./hosts.ts"

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export const rectOf = async (aLocator: Locator): Promise<Rect> => {
  const box = await aLocator.boundingBox()
  if (box === null) {
    throw new Error(`элемент не имеет boundingBox: ${String(aLocator)}`)
  }
  return { x: box.x, y: box.y, w: box.width, h: box.height }
}

export const openDockMenu = async (aPage: Page, aPanel: Locator): Promise<void> => {
  await aPanel.locator(".panel-window__dock-menu-btn").click()
  await aPage.locator(".q-menu .panel-minimap").waitFor({ timeout: 5_000 })
}

/** Открыть меню панели и кликнуть зону минимапа (селектор внутри .q-menu). */
export const clickMinimapZone = async (aPage: Page, aPanel: Locator, aZoneSelector: string): Promise<void> => {
  await openDockMenu(aPage, aPanel)
  await aPage.locator(`.q-menu ${aZoneSelector}`).click()
  await aPage.waitForTimeout(400)
}

/** Ключ раскладки в localStorage (хоста процесса, GCY5.2): сырой текст и список id ячеек дерева. */
export const readLayoutKey = async (aPage: Page): Promise<{ raw: string | null; ids: string[] }> =>
  aPage.evaluate((aLayoutKey) => {
    const raw = localStorage.getItem(aLayoutKey)
    const ids: string[] = []
    const walk = (aNode: { kind?: string; panelId?: string; children?: unknown[] } | null): void => {
      if (aNode === null || typeof aNode !== "object") return
      if (aNode.kind === "cell" && typeof aNode.panelId === "string") ids.push(aNode.panelId)
      for (const child of aNode.children ?? []) walk(child as never)
    }
    try {
      walk(raw === null ? null : (JSON.parse(raw) as { root?: never }).root ?? null)
    } catch {
      /* битый JSON отразится пустым ids */
    }
    return { raw, ids }
  }, viewKey("panel-layout"))
