// Занятый документ — не находка, пока правка доходит до файла (F-0175, QA-I74). На Windows замена файла отказывает
// EPERM/EBUSY, если он в этот миг кем-то открыт; сервер отвечает 500, а страница молча повторяет запись с растущей
// паузой (решение владельца QF-D1). Фазз принимал сам отказ за ошибку, хотя запись проходила через полсекунды. Теперь
// находка — правка, которая НЕ записалась за BUSY_SAVE_LIMIT_MS. Любой другой отказ записи — находка сразу.
import type { Page, Response } from "playwright"

const SAVE_PATH = "/api/audio/editor/save"
const BUSY = /\b(?:EPERM|EBUSY|EACCES)\b/u
/** Повторы идут не реже раза в 5 с (write-retry.ts); за это время свободный файл записывается с запасом. */
export const BUSY_SAVE_LIMIT_MS = 20_000

/** Строка консоли о повторе записи занятого файла: сам отказ судит `watchBusySaves` по ответам сервера. */
export const isBusySaveConsoleError = (aText: string): boolean =>
  aText.startsWith("[gtrack] auto-write failed; retry scheduled") && BUSY.test(aText)

export interface BusySaveWatch {
  /** Отказ записи занятого файла — под присмотром, не находка; `false` — ответ не о том, судить как обычно. */
  take(aResponse: Response): Promise<boolean>
  /** Дождаться судьбы последних отказов: вернёт те, что так и не записались. */
  settle(): Promise<readonly string[]>
}

export function watchBusySaves(aPage: Page): BusySaveWatch {
  /** Файл → когда отказали впервые и чем. */
  const waiting = new Map<string, { readonly since: number; readonly error: string }>()
  const stuck: string[] = []
  const pathOf = (aResponse: Response): string => {
    try {
      return String((JSON.parse(aResponse.request().postData() ?? "{}") as { path?: unknown }).path ?? "")
    } catch {
      return ""
    }
  }
  const sweep = (): void => {
    for (const [path, entry] of waiting) {
      if (Date.now() - entry.since < BUSY_SAVE_LIMIT_MS) continue
      waiting.delete(path)
      stuck.push(`правка не записана за ${BUSY_SAVE_LIMIT_MS / 1000} с: ${entry.error}`)
    }
  }
  aPage.on("response", (aResponse) => {
    if (!aResponse.url().includes(SAVE_PATH) || !aResponse.ok()) return
    const path = pathOf(aResponse)
    const entry = waiting.get(path)
    if (entry === undefined) return
    sweep()
    if (waiting.delete(path)) console.log(`[занятый файл] запись прошла повтором через ${Date.now() - entry.since} мс`)
  })
  return {
    async take(aResponse) {
      if (aResponse.status() !== 500 || !aResponse.url().includes(SAVE_PATH)) return false
      const since = Date.now()
      const error = await aResponse.text().catch(() => "")
      if (!BUSY.test(error)) return false
      const path = pathOf(aResponse)
      if (!waiting.has(path)) waiting.set(path, { since, error: error.slice(0, 400) })
      return true
    },
    async settle() {
      while (waiting.size > 0 && !aPage.isClosed()) {
        sweep()
        await new Promise((aResolve) => setTimeout(aResolve, 250))
      }
      return stuck
    },
  }
}
