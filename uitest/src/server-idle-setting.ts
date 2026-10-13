// GCY3.3 (gnauralcity, GCY-D34): ПАУЗА ЗАМКА F-0026 — ИЗ НАСТРОЙКИ СЕРВЕРА, А НЕ ИЗ ДОГАДКИ.
//
// scenario-idle-write-loss.ts (T-42, замок F-0026) выводит паузу простоя из idleTimeout сервера
// песочницы, «чтобы не стать зелёным ни по чему». Но читал он настройку регуляркой
// `const SERVER_IDLE_TIMEOUT_SEC = <число>`, а в server.ts с JLR2.3 (2026-08-19, env-ручка) стоит
// `Number(Bun.env.MW_IDLE_TIMEOUT_SEC ?? 0)`: регулярка не совпадала, и сценарий МОЛЧА держал
// «историческую паузу» 150 с со строкой «настройку не нашли». Сегодня это совпадает с правильным
// ответом (таймаут 0), но окружение песочницы наследует MW_IDLE_TIMEOUT_SEC целиком (sandbox.ts):
// поднятый там таймаут больше 150 с дал бы паузу короче порога — и замок прошёл бы сам собой. Тот же
// молчаливый откат ждал и переезд: переименование (GCY-D38) или вынос настройки из server.ts.
//
// Теперь форма разбирается целиком, значение считается так же, как его считает сервер, а
// неузнанная форма — отказ с объяснением: читатель обязан поменяться вместе с тем, что читает.
//
// Модуль ЧИСТЫЙ: его зовёт сценарий (раннер node, strip-types — без enum и parameter properties) и
// юнит `MindWaveCore/server/uitest-server-idle-setting.test.ts` (bun, на настоящем server.ts).

export interface ServerIdleSetting {
  /** Секунды idleTimeout, с которыми поднимется сервер песочницы; 0 — таймаут отключён. */
  readonly sec: number
  /** Откуда взято — в строку «почему такая пауза» сценария. */
  readonly source: string
}

const LITERAL_FORM = /\bconst SERVER_IDLE_TIMEOUT_SEC\s*=\s*(\d+)\s*(?:;|\/\/|$)/mu
const ENV_FORM = /\bconst SERVER_IDLE_TIMEOUT_SEC\s*=\s*Number\(\s*(?:Bun\.env|process\.env)\.(\w+)\s*\?\?\s*(\d+)\s*\)/u

/**
 * Действующий idleTimeout сервера по исходнику его точки входа (aServerSource) и окружению, которое
 * получит процесс сервера (aEnv; песочница передаёт process.env целиком). Узнаются две формы —
 * число и `Number(Bun.env.<ИМЯ> ?? <число>)`; любая другая — отказ.
 */
export function serverIdleTimeoutSec(
  aServerSource: string,
  aEnv: Readonly<Record<string, string | undefined>>,
): ServerIdleSetting {
  const literal = LITERAL_FORM.exec(aServerSource)
  if (literal !== null) {
    return { sec: Number(literal[1]), source: `SERVER_IDLE_TIMEOUT_SEC = ${literal[1]}` }
  }
  const fromEnv = ENV_FORM.exec(aServerSource)
  if (fromEnv !== null) {
    const name = fromEnv[1]!
    const raw = aEnv[name]
    // Ровно как сервер: `??` подставляет умолчание только вместо отсутствующей переменной.
    const sec = Number(raw ?? fromEnv[2])
    if (!Number.isFinite(sec) || sec < 0) {
      throw new Error(
        `${name}=${JSON.stringify(raw)} в окружении песочницы — не число секунд; сервер поднялся бы с ` +
          "idleTimeout NaN, и пауза замка не выводится (GCY-D34)",
      )
    }
    return {
      sec,
      source: raw === undefined ? `${name} не задана — умолчание ${fromEnv[2]}` : `${name}=${raw} в окружении`,
    }
  }
  throw new Error(
    "SERVER_IDLE_TIMEOUT_SEC в server.ts не узнан: ни `= <число>`, ни `= Number(Bun.env.<ИМЯ> ?? <число>)`. " +
      "Пауза замка выводится из этой настройки; без неё замок мерил бы наугад — это отказ, а не " +
      "«историческая пауза» (GCY-D34). Поправь разбор вместе с настройкой.",
  )
}
