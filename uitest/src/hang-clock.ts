// Часы сторожа «страница зависла» (F-0152). Обычный setTimeout меряет часами на стене, а ночью
// 2026-12-24 машина на ~35 с остановилась целиком: молчали и страница, и сервер, и сам раннер, —
// и сторож записал находку о «зависшей» странице. Здесь срок тратится отсчётами самого раннера:
// провал между отсчётами — время, когда не шёл и он, — засчитывается не больше чем за один отсчёт.
// Страница, которая не отвечает на живой машине, свой срок тратит целиком, как и раньше.
const TICK_MS = 250
/** Больше этого один отсчёт не стоит, сколько бы ни прошло по часам. */
const TICK_COST_MAX_MS = 1000

export interface HangClock {
  /** Отклоняется ошибкой с текстом aMessage, когда срок потрачен. */
  expired: Promise<never>
  /** Сколько времени не засчитано: раннер сам стоял. */
  stoodMs(): number
  stop(): void
}

export function startHangClock(aBudgetMs: number, aMessage: string): HangClock {
  let spent = 0
  let stood = 0
  let last = performance.now()
  let timer: ReturnType<typeof setInterval> | null = null
  const stop = (): void => {
    if (timer !== null) clearInterval(timer)
    timer = null
  }
  const expired = new Promise<never>((_, aReject) => {
    timer = setInterval(() => {
      const now = performance.now()
      const delta = now - last
      last = now
      const cost = Math.min(delta, TICK_COST_MAX_MS)
      spent += cost
      stood += delta - cost
      if (spent < aBudgetMs) return
      stop()
      aReject(new Error(aMessage))
    }, TICK_MS)
  })
  // Проигравшая гонку сторона не должна всплыть необработанным отказом.
  expired.catch(() => undefined)
  return { expired, stoodMs: () => Math.round(stood), stop }
}
