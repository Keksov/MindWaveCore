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
  const button = aPage.locator('button[aria-label="Параметры полос"]').first()
  if ((await button.getAttribute("aria-expanded").catch(() => null)) === "true") await button.click()
  await aPage.locator(LANE_FORM).first().waitFor({ state: "detached", timeout: 5_000 }).catch(() => undefined)
}

/** LCL-D8 (план lane-color, п. 3 владельца: «Слишком плотная форма получилась, текст идёт пости с наложением»): мера
 *  плотности формы. В каждом блоке формы — его видимые элементы по порядку (строка режима раскрыта: галка и её полосы
 *  — отдельные элементы); `minGap` — наименьший вертикальный зазор между соседями (отрицательный — налезают), `pair` —
 *  кто это; `hintRatio` — наименьшее отношение межстрочного интервала пояснения к кеглю. */
export interface FormCrowding {
  readonly minGap: number
  readonly pair: string
  readonly hintRatio: number
  readonly items: number
}
export async function formCrowding(aPage: Page): Promise<FormCrowding> {
  return await aPage.evaluate((aForm) => {
    const root = document.querySelector<HTMLElement>(aForm)
    const name = (aEl: Element): string => [...aEl.classList].filter((c) => c.startsWith("lane-")).join(".") || aEl.tagName.toLowerCase()
    let minGap = Number.POSITIVE_INFINITY
    let pair = ""
    let items = 0
    for (const block of root?.querySelectorAll<HTMLElement>(".lane-view__block") ?? []) {
      const flat = [...block.children].flatMap((aChild) => aChild.classList.contains("lane-view__mode-row") ? [...aChild.children] : [aChild])
      const shown = flat.filter((aEl) => aEl.getBoundingClientRect().height > 0 && getComputedStyle(aEl).display !== "none")
      items += shown.length
      for (let i = 1; i < shown.length; i += 1) {
        const gap = shown[i]!.getBoundingClientRect().top - shown[i - 1]!.getBoundingClientRect().bottom
        if (gap < minGap) {
          minGap = gap
          pair = `${name(shown[i - 1]!)} → ${name(shown[i]!)}`
        }
      }
    }
    const ratios = [...(root?.querySelectorAll<HTMLElement>(".lane-view__hint") ?? [])].map((aEl) => {
      const style = getComputedStyle(aEl)
      return Number.parseFloat(style.lineHeight) / Number.parseFloat(style.fontSize)
    })
    return { minGap: Math.round(minGap * 10) / 10, pair, hintRatio: Math.round(Math.min(...ratios) * 100) / 100, items }
  }, LANE_FORM)
}
/** LCL-D8: порог меры — соседние элементы блока не ближе 4px, интервал пояснений не меньше 1.4 кегля. */
export const FORM_MIN_GAP_PX = 4
export const HINT_MIN_RATIO = 1.4
