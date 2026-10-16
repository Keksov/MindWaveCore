// GCY3.3 (gnauralcity, GCY-D34): ПАУЗА ЗАМКА F-0026 — ИЗ НАСТРОЙКИ СЕРВЕРА, А НЕ ИЗ ДОГАДКИ.
//
// scenario-idle-write-loss.ts (T-42, замок F-0026) выводит паузу простоя из idleTimeout сервера
// песочницы, «чтобы не стать зелёным ни по чему». Но читал он настройку регуляркой
// `const SERVER_IDLE_TIMEOUT_SEC = <число>`, а в server.ts с JLR2.3 (2026-08-19, env-ручка) стоит
// `Number(Bun.env.MW_IDLE_TIMEOUT_SEC ?? 0)`: регулярка не совпадала, и сценарий МОЛЧА держал
// «историческую паузу» 150 с со строкой «настройку не нашли». Сегодня это совпадает с правильным
// ответом (таймаут 0), но окружение песочницы наследует переменную целиком (sandbox.ts):
// поднятый там таймаут больше 150 с дал бы паузу короче порога — и замок прошёл бы сам собой. Тот же
// молчаливый откат ждал и переезд: переименование (GCY-D38) или вынос настройки из server.ts.
//
// Теперь форма разбирается целиком, значение считается так же, как его считает сервер, а
// неузнанная форма — отказ с объяснением: читатель обязан поменяться вместе с тем, что читает.
//
// GCY4.4 (GCY-D38): сервер читает `HK_IDLE_TIMEOUT_SEC` функцией окружения хоста HostKitCore —
// `Number(readHostEnv("HK_IDLE_TIMEOUT_SEC", { fallback: "MW_IDLE_TIMEOUT_SEC" }) ?? 0)`: новое имя
// первым, старое запасным, пустое — как отсутствие. Эту форму разбор узнаёт, только если `readHostEnv`
// в исходнике импортирована из `HostKitCore/server/host-env`, и значение считает ТОЙ ЖЕ функцией (не
// своей копией правил): своя копия разошлась бы с сервером молча.
//
// Модуль ЧИСТЫЙ: его зовёт сценарий (раннер node, strip-types — без enum и parameter properties) и
// юнит `MindWaveCore/server/uitest-server-idle-setting.test.ts` (bun, на настоящем server.ts).

import { readHostEnv } from "../../../HostKitCore/server/host-env.ts"

export interface ServerIdleSetting {
  /** Секунды idleTimeout, с которыми поднимется сервер песочницы; 0 — таймаут отключён. */
  readonly sec: number
  /** Откуда взято — в строку «почему такая пауза» сценария. */
  readonly source: string
}

const LITERAL_FORM = /\bconst SERVER_IDLE_TIMEOUT_SEC\s*=\s*(\d+)\s*(?:;|\/\/|$)/mu
const ENV_FORM = /\bconst SERVER_IDLE_TIMEOUT_SEC\s*=\s*Number\(\s*(?:Bun\.env|process\.env)\.(\w+)\s*\?\?\s*(\d+)\s*\)/u
const HOST_ENV_FORM =
  /\bconst SERVER_IDLE_TIMEOUT_SEC\s*=\s*Number\(\s*readHostEnv\(\s*"(\w+)"\s*(?:,\s*\{\s*fallback:\s*"(\w+)"\s*\}\s*)?\)\s*\?\?\s*(\d+)\s*\)/u
const HOST_ENV_IMPORT = /^import\s*\{[^}]*\breadHostEnv\b[^}]*\}\s*from\s*"[^"]*\/HostKitCore\/server\/host-env(?:\.ts)?"/mu

const notSeconds = (aName: string, aRaw: string | undefined): Error =>
  new Error(
    `${aName}=${JSON.stringify(aRaw)} в окружении песочницы — не число секунд; сервер поднялся бы с ` +
      "idleTimeout NaN, и пауза замка не выводится (GCY-D34)",
  )

/**
 * Действующий idleTimeout сервера по исходнику его точки входа (aServerSource) и окружению, которое
 * получит процесс сервера (aEnv; песочница передаёт process.env целиком). Узнаются три формы —
 * число, `Number(Bun.env.<ИМЯ> ?? <число>)` и `Number(readHostEnv("<HK_ИМЯ>"[, { fallback: "<ИМЯ>" }]) ??
 * <число>)` с `readHostEnv` из HostKitCore; любая другая — отказ.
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
      throw notSeconds(name, raw)
    }
    return {
      sec,
      source: raw === undefined ? `${name} не задана — умолчание ${fromEnv[2]}` : `${name}=${raw} в окружении`,
    }
  }
  const fromHostEnv = HOST_ENV_FORM.exec(aServerSource)
  if (fromHostEnv !== null) {
    if (!HOST_ENV_IMPORT.test(aServerSource)) {
      throw new Error(
        "SERVER_IDLE_TIMEOUT_SEC в server.ts читается через readHostEnv, но не через функцию HostKitCore " +
          "(`import { readHostEnv } from \"…/HostKitCore/server/host-env\"` не найден): правила чужой функции " +
          "разбор не знает, пауза замка не выводится (GCY-D34). Поправь разбор вместе с настройкой.",
      )
    }
    const name = fromHostEnv[1]!
    const fallback = fromHostEnv[2]
    const defaultSec = fromHostEnv[3]!
    let usedFallback = false
    // Та же функция, что у сервера; строку о запасном имени не печатаем — она уходит в `source`.
    const raw = readHostEnv(name, {
      ...(fallback === undefined ? {} : { fallback }),
      env: aEnv,
      warn: () => {
        usedFallback = true
      },
    })
    const sec = Number(raw ?? defaultSec)
    const usedName = usedFallback && fallback !== undefined ? fallback : name
    if (!Number.isFinite(sec) || sec < 0) {
      throw notSeconds(usedName, raw)
    }
    let source: string
    if (raw === undefined) {
      source = fallback === undefined
        ? `${name} не задана — умолчание ${defaultSec}`
        : `${name} и запасная ${fallback} не заданы — умолчание ${defaultSec}`
    } else {
      source = usedFallback
        ? `${usedName}=${raw} в окружении (запасное имя ${name}, GCY-D38)`
        : `${name}=${raw} в окружении`
    }
    return { sec, source }
  }
  throw new Error(
    "SERVER_IDLE_TIMEOUT_SEC в server.ts не узнан: ни `= <число>`, ни `= Number(Bun.env.<ИМЯ> ?? <число>)`, " +
      "ни `= Number(readHostEnv(\"<HK_ИМЯ>\", { fallback: \"<ИМЯ>\" }) ?? <число>)`. " +
      "Пауза замка выводится из этой настройки; без неё замок мерил бы наугад — это отказ, а не " +
      "«историческая пауза» (GCY-D34). Поправь разбор вместе с настройкой.",
  )
}
