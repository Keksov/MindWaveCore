// План gnauralcity, GCY-D38: ОКРУЖЕНИЕ ПЕСОЧНИЦЫ uitest — ПОД НЕЙТРАЛЬНЫМИ ИМЕНАМИ И В ОДНОМ МЕСТЕ.
//
// Порт сервера песочницы — `HK_UITEST_PORT`, готовая песочница (корпус) — `HK_SANDBOX_DIR`, хост песочницы —
// `HK_UITEST_HOST` (GCY-D31; что он значит — hosts.ts). Читаются той же функцией, что и окружение серверов
// хостов (`HostKitCore/server/host-env.ts`; пустое — как отсутствие). До GCY4.4 первые два звались
// `MW_UITEST_PORT` (65 мест — каждый сценарий читал его сам) и `MW_SANDBOX_DIR`; с GCY4.4 они читались
// запасными, в GCY6.1 сняты: не читаются, а заданное старое имя даёт одну строку `[host-env] …` — порт и
// корпус по нему больше не выбираются, и человек с привычкой должен это увидеть, а не получить умолчание молча.
//
// Модуль без побочных действий при импорте (sandbox.ts при импорте ставит ворота консоли — здесь их нет): его
// импортируют и сценарии, и пробы, и раннер.

import { noticeRetiredHostEnv, readHostEnv } from "../../../HostKitCore/server/host-env.ts"

export { readHostEnv }

/** Имя каталога готовой песочницы; раннер ставит его тесту на корпусе и снимает с остальных. */
export const SANDBOX_DIR_ENV = "HK_SANDBOX_DIR"

/**
 * Порт сервера песочницы: `HK_UITEST_PORT`, иначе свой порт сценария `aDefaultPort` (F-0001: у соседей
 * разные). Не порт — отказ, а не сервер на `NaN`.
 */
export function uitestPort(aDefaultPort: number): number {
  noticeRetiredHostEnv({ MW_UITEST_PORT: "HK_UITEST_PORT" })
  const raw = readHostEnv("HK_UITEST_PORT")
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
 * Каталог ГОТОВОЙ песочницы (персистентный корпус, FR1.2): `HK_SANDBOX_DIR`; `undefined` — песочница своя,
 * одноразовая.
 */
export function sandboxDirFromEnv(): string | undefined {
  noticeRetiredHostEnv({ MW_SANDBOX_DIR: SANDBOX_DIR_ENV })
  return readHostEnv(SANDBOX_DIR_ENV)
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
 * Снимает с процесса каталог готовой песочницы — сценарию, которому корпус давать нельзя. `true` — он стоял.
 * Прежнее `MW_SANDBOX_DIR` не трогается: с GCY6.1 его не читает никто, и «стоял» о нём было бы неправдой.
 */
export function withdrawSandboxDirEnv(): boolean {
  const wasSet = process.env[SANDBOX_DIR_ENV] !== undefined
  delete process.env[SANDBOX_DIR_ENV]
  return wasSet
}

/**
 * sandbox-autoclean (SAC-D3): своя песочница удаляется при успешном выходе процесса; `HK_UITEST_KEEP_SANDBOX=1`
 * оставляет её — для разбора зелёного прогона руками. Старого имени нет: переменная родилась под нейтральным.
 */
export const KEEP_SANDBOX_ENV = "HK_UITEST_KEEP_SANDBOX"

export function keepSandboxFromEnv(): boolean {
  return readHostEnv(KEEP_SANDBOX_ENV) === "1"
}
