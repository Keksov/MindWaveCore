// lane-panel LNP3.1 (LNP-D1, LNP-D7): форма дорожки — в панели «Параметры дорожек».
//
// Меню-глаз трекбара (каретка .lane-view__caret и всплывающее .lane-view__menu) ушло: форма дорожки одна, и живёт она в
// панели «Параметры дорожек» — те же блоки и те же классы lane-view__*. Открывает её ТОТ ЖЕ жест, каким теперь пользуется человек:
// клик по имени дорожки в её баре выбирает дорожку в панели и открывает панель (умолчание настройки LNP-D7). Всё, что
// сценарии искали внутри `.lane-view__menu`, теперь ищется внутри LANE_FORM.
//
// Закрытие — тумблером «Параметры дорожек» в тулбаре: плавающая панель, в отличие от меню, сама не исчезает и могла бы лежать поверх
// стека, перехватывая следующий жест мышью. Escape тоже её закрывает (команда окна закрывает открытые панели).
import type { Locator, Page } from "playwright"

/** Корень панели «Параметры дорожек»; форма выбранной дорожки — внутри. */
export const LANE_FORM = "[data-lane-panel]"
/** Бары (заголовки) дорожек в порядке стопки; у общих графиков такого атрибута нет. */
export const LANE_BARS = ".tracks-panel__gtrack-header[data-gtrack-lane-bar]"

/**
 * Открыть форму дорожки, чей бар — `aBar`: клик по имени, ждём, что в панели выбрана именно она и форма на месте.
 * Открытая панель сначала закрывается — плавающая, она может лежать поверх имени следующей дорожки (меню-глаз исчезал
 * сам). Поверх других плавающих панелей сценария её поднимает само приложение (клик по имени → bringToFront).
 */
export async function openLaneForm(aPage: Page, aBar: Locator, aTimeoutMs = 15_000): Promise<Locator> {
  await closeLaneForm(aPage)
  const laneId = await aBar.getAttribute("data-gtrack-lane-bar", { timeout: aTimeoutMs })
  await aBar.scrollIntoViewIfNeeded({ timeout: aTimeoutMs })
  // Клик — у ПРАВОГО края имени: там, где стояла каретка меню-глаза. Сценарии раскладывают свои плавающие панели в
  // расчёте на прежний жест, и левая часть бара у некоторых закрыта (например, «Свойствами точки»).
  const name = aBar.locator(".tracks-panel__gtrack-header-title--lane").first()
  const box = await name.boundingBox()
  await name.click({ timeout: aTimeoutMs, ...(box === null ? {} : { position: { x: Math.max(2, box.width - 8), y: box.height / 2 } }) })
  await aPage.locator(`[data-lane-panel-row="lane:${laneId}"].lane-panel__row--selected`).first().waitFor({ timeout: aTimeoutMs })
  await aPage.locator(`${LANE_FORM} .lane-view__block--schedule`).first().waitFor({ timeout: aTimeoutMs })
  return aPage.locator(LANE_FORM).first()
}

/** Форма дорожки с порядковым номером `aIndex` в стопке (бары идут в её порядке, как шли каретки меню). */
export async function openLaneFormAt(aPage: Page, aIndex: number, aTimeoutMs?: number): Promise<Locator> {
  return await openLaneForm(aPage, aPage.locator(LANE_BARS).nth(aIndex), aTimeoutMs)
}

/** Форма дорожки по её id. */
export async function openLaneFormOf(aPage: Page, aLaneId: number | string, aTimeoutMs?: number): Promise<Locator> {
  return await openLaneForm(aPage, aPage.locator(`[data-gtrack-lane-bar="${aLaneId}"]`).first(), aTimeoutMs)
}

/** Закрыть панель «Параметры дорожек» (прежнее «закрыть меню»). */
export async function closeLaneForm(aPage: Page): Promise<void> {
  const button = aPage.locator('button[aria-label="Параметры дорожек"]').first()
  if ((await button.getAttribute("aria-expanded").catch(() => null)) === "true") await button.click()
  await aPage.locator(LANE_FORM).first().waitFor({ state: "detached", timeout: 5_000 }).catch(() => undefined)
}
