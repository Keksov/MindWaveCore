// GCY4.4 (план gnauralcity, GCY-D38): ОКРУЖЕНИЕ ПЕСОЧНИЦЫ uitest — ПОД НЕЙТРАЛЬНЫМИ ИМЕНАМИ И В ОДНОМ МЕСТЕ.
//
// Порт сервера песочницы — `HK_UITEST_PORT`, готовая песочница (корпус) — `HK_SANDBOX_DIR`. До GCY4.4 это
// были `MW_UITEST_PORT` (65 мест — каждый сценарий читал его сам) и `MW_SANDBOX_DIR`; на время переезда
// старые имена читаются запасными той же функцией, что и окружение серверов хостов
// (`HostKitCore/server/host-env.ts`: новое имя первым, старое со строкой о нём; пустое — как
// отсутствие), и снимаются в фазе 6 — правкой этого файла, а не 65 сценариев. С GCY5.1 здесь же хост
// песочницы — `HK_UITEST_HOST` (GCY-D31; что он значит — hosts.ts).
//
// Модуль без побочных действий (sandbox.ts при импорте ставит ворота консоли — здесь их нет): его
// импортируют и сценарии, и пробы, и раннер.

import { readHostEnv } from "../../../HostKitCore/server/host-env.ts"

export { readHostEnv }

/** Новое и старое имя каталога готовой песочницы; раннер ставит новое, снимает оба. */
export const SANDBOX_DIR_ENV = "HK_SANDBOX_DIR"
export const LEGACY_SANDBOX_DIR_ENV = "MW_SANDBOX_DIR"

/**
 * Порт сервера песочницы: `HK_UITEST_PORT` (запасное — `MW_UITEST_PORT`), иначе свой порт сценария
 * `aDefaultPort` (F-0001: у соседей разные). Не порт — отказ, а не сервер на `NaN`.
 */
export function uitestPort(aDefaultPort: number): number {
  const raw = readHostEnv("HK_UITEST_PORT", { fallback: "MW_UITEST_PORT" })
  if (raw === undefined) {
    return aDefaultPort
  }
  const port = Number(raw)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`HK_UITEST_PORT=${JSON.stringify(raw)} — не номер порта`)
  }
  return port
}

/**
 * Каталог ГОТОВОЙ песочницы (персистентный корпус, FR1.2): `HK_SANDBOX_DIR` (запасное —
 * `MW_SANDBOX_DIR`); `undefined` — песочница своя, одноразовая.
 */
export function sandboxDirFromEnv(): string | undefined {
  return readHostEnv(SANDBOX_DIR_ENV, { fallback: LEGACY_SANDBOX_DIR_ENV })
}

/**
 * GCY5.1 (GCY-D31): хост песочницы — id из реестра хостов (`hosts.json`). Раннер ставит его КАЖДОМУ тесту
 * из поля `host` его записи в tests.json; руками — `HK_UITEST_HOST=gnauralcity node src/<сценарий>.ts`.
 * Старого имени у него нет: переменная родилась под нейтральным.
 */
export const UITEST_HOST_ENV = "HK_UITEST_HOST"

/** Хост песочницы из окружения; `undefined` — не задан (тогда хост по умолчанию, hosts.ts). */
export function uitestHostIdFromEnv(): string | undefined {
  return readHostEnv(UITEST_HOST_ENV)
}

/**
 * Снимает с процесса ОБА имени каталога готовой песочницы — сценарию, которому корпус давать нельзя.
 * Снять одно новое мало: запасное старое отдало бы корпус снова. `true` — хоть одно стояло.
 */
export function withdrawSandboxDirEnv(): boolean {
  const wasSet = process.env[SANDBOX_DIR_ENV] !== undefined || process.env[LEGACY_SANDBOX_DIR_ENV] !== undefined
  delete process.env[SANDBOX_DIR_ENV]
  delete process.env[LEGACY_SANDBOX_DIR_ENV]
  return wasSet
}
