// ЗАМОК GCY3.3 (gnauralcity, GCY-D34) — ПАУЗА T-42 ВЫВОДИТСЯ ИЗ НАСТОЯЩЕЙ НАСТРОЙКИ СЕРВЕРА.
//
// scenario-idle-write-loss.ts (T-42, замок F-0026) читал SERVER_IDLE_TIMEOUT_SEC регуляркой под форму
// `= <число>`, а с JLR2.3 (2026-08-19) в server.ts стоит `Number(Bun.env.MW_IDLE_TIMEOUT_SEC ?? 0)`.
// Регулярка не совпадала, и сценарий молча брал «историческую паузу» — ровно то, от чего его шапка
// клялась уберечь. Разбор вынесен в `uitest/src/server-idle-setting.ts` и сверяется здесь с
// НАСТОЯЩИМ server.ts: правка формы настройки (GCY-D38 переименует переменную, GCY3.6 разрежет
// server.ts) краснеет в `bun run test` сервера сразу, а не в трёхминутном сценарии и не молча.
//
// Здесь, а не в uitest, по той же причине, что uitest-project-dir.test.ts: по uitest не проходит ни
// одна команда verify (F-0012).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { serverIdleTimeoutSec } from "../uitest/src/server-idle-setting.ts"

const SERVER_SOURCE = readFileSync(join(import.meta.dir, "server.ts"), "utf8")

const outcome = (aSource: string, aEnv: Record<string, string | undefined>): string => {
  try {
    const setting = serverIdleTimeoutSec(aSource, aEnv)
    return `${setting.sec} (${setting.source})`
  } catch (error) {
    return `отказ: ${error instanceof Error ? error.message : String(error)}`
  }
}

describe("T-42: idleTimeout песочницы читается из server.ts так, как его читает сервер", () => {
  test("настоящий server.ts узнан: без переменной — умолчание 0", () => {
    expect(outcome(SERVER_SOURCE, {})).toBe("0 (MW_IDLE_TIMEOUT_SEC не задана — умолчание 0)")
  })

  // Окружение песочницы — process.env сценария целиком (sandbox.ts): поднятый там таймаут обязан
  // дойти до паузы, иначе пауза короче порога и замок проходит сам собой.
  test("настоящий server.ts: переменная окружения побеждает умолчание", () => {
    expect(outcome(SERVER_SOURCE, { MW_IDLE_TIMEOUT_SEC: "200" })).toBe("200 (MW_IDLE_TIMEOUT_SEC=200 в окружении)")
    // `??` подставляет умолчание только вместо отсутствующей переменной; пустая строка — это Number("") = 0.
    expect(outcome(SERVER_SOURCE, { MW_IDLE_TIMEOUT_SEC: "" })).toBe("0 (MW_IDLE_TIMEOUT_SEC= в окружении)")
  })

  test("не число в окружении — отказ, а не пауза наугад", () => {
    expect(outcome(SERVER_SOURCE, { MW_IDLE_TIMEOUT_SEC: "долго" })).toContain("отказ: MW_IDLE_TIMEOUT_SEC=\"долго\"")
  })

  test("прежняя форма-литерал по-прежнему узнаётся", () => {
    expect(outcome("const SERVER_IDLE_TIMEOUT_SEC = 120\n", {})).toBe("120 (SERVER_IDLE_TIMEOUT_SEC = 120)")
  })

  // Сама находка GCY3.3: неузнанная форма раньше давала «историческую паузу» молча.
  test("неузнанная форма — отказ с объяснением", () => {
    for (const source of [
      "const SERVER_IDLE_TIMEOUT_SEC = readIdleTimeout()\n",
      "const SERVER_IDLE_TIMEOUT_SEC = Number(Bun.env.HK_IDLE_TIMEOUT_SEC ?? Bun.env.MW_IDLE_TIMEOUT_SEC ?? 0)\n",
      "const IDLE_TIMEOUT_SEC = 0\n",
    ]) {
      expect(outcome(source, {})).toContain("отказ: SERVER_IDLE_TIMEOUT_SEC в server.ts не узнан")
    }
  })
})
