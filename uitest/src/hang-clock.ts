// Часы сторожа «страница зависла» (F-0152). Обычный setTimeout меряет часами на стене, а ночью
// 2026-12-24 машина на ~35 с остановилась целиком: молчали и страница, и сервер, и сам раннер, —
// и сторож записал находку о «зависшей» странице. Здесь срок тратится отсчётами самого раннера:
// провал между отсчётами — время, когда не шёл и он, — засчитывается не больше чем за один отсчёт.
// Страница, которая не отвечает на живой машине, свой срок тратит целиком, как и раньше.
//
// F-0174 (2026-12-26): машина не стояла, но на 40 с сбросила частоту до 14 % при полной загрузке — раннер отсчитывал,
// а странице не доставалось процессора (через 4 с после «находки» она продолжила сама). По правилу «Сроки ожидания»
// (AGENTS.md) пока не простаивает ни одно ядро, срок не идёт. Потолок ожидания — CEILING_FACTOR сроков: фазз сам
// держит машину загруженной, и без потолка настоящее зависание не нашлось бы никогда.
import { createNoIdleProbe } from "../../../HostKitCore/server/cpu-idle-watch.ts"

const TICK_MS = 250
/** Больше этого один отсчёт не стоит, сколько бы ни прошло по часам. */
const TICK_COST_MAX_MS = 1000
/** Простой ядер сверяется раз в столько отсчётов: у счётчиков Windows шаг ~16 мс, за один отсчёт он мог бы не набежать. */
const IDLE_TICKS = 4
export const CEILING_FACTOR = 3

export interface HangClock {
  /** Отклоняется ошибкой с текстом aMessage, когда срок потрачен. */
  expired: Promise<never>
  /** Сколько времени не засчитано: раннер сам стоял или не простаивало ни одно ядро. */
  stoodMs(): number
  stop(): void
}

export function startHangClock(aBudgetMs: number, aMessage: string, aNoIdle: () => boolean = createNoIdleProbe()): HangClock {
  let spent = 0
  let stood = 0
  let counted = 0
  let ticks = 0
  let sinceProbe = 0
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
      counted += cost
      stood += delta - cost
      sinceProbe += cost
      ticks += 1
      if (ticks % IDLE_TICKS === 0) {
        if (aNoIdle()) stood += sinceProbe
        else spent += sinceProbe
        sinceProbe = 0
      }
      if (spent < aBudgetMs && counted < aBudgetMs * CEILING_FACTOR) return
      stop()
      aReject(new Error(aMessage))
    }, TICK_MS)
  })
  // Проигравшая гонку сторона не должна всплыть необработанным отказом.
  expired.catch(() => undefined)
  return { expired, stoodMs: () => Math.round(stood), stop }
}
