// ЗАМОК GCY3.3 (gnauralcity, GCY-D34) — ПАУЗА T-42 ВЫВОДИТСЯ ИЗ НАСТОЯЩЕЙ НАСТРОЙКИ СЕРВЕРА.
//
// scenario-idle-write-loss.ts (T-42, замок F-0026) читал SERVER_IDLE_TIMEOUT_SEC регуляркой под форму
// `= <число>`, а с JLR2.3 (2026-08-19) в server.ts стоит `Number(Bun.env.MW_IDLE_TIMEOUT_SEC ?? 0)`.
// Регулярка не совпадала, и сценарий молча брал «историческую паузу» — ровно то, от чего его шапка
// клялась уберечь. Разбор вынесен в `uitest/src/server-idle-setting.ts` и сверяется здесь с
// НАСТОЯЩИМ server.ts: правка формы настройки (GCY-D38 переименует переменную, GCY3.6 разрежет
// server.ts) краснеет в `bun run test` сервера сразу, а не в трёхминутном сценарии и не молча.
//
// GCY4.4 (GCY-D38): так и случилось — server.ts читает `HK_IDLE_TIMEOUT_SEC` функцией HostKitCore с
// запасным `MW_IDLE_TIMEOUT_SEC`; прежний разбор на ней краснел здесь (red-before GCY4.4), разбор
// научен новой форме и считает значение той же функцией.
// GCY6.1: запасные имена сняты — server.ts обоих хостов читает `readHostEnv("HK_IDLE_TIMEOUT_SEC")` без
// опций, старое имя не действует, а форма с `fallback` (такой опции у функции больше нет) — отказ.
//
// Здесь, а не в uitest, по той же причине, что uitest-project-dir.test.ts: по uitest не проходит ни
// одна команда verify (F-0012).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { hostIds, uitestHost } from "../uitest/src/hosts.ts"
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

const HOST_ENV_IMPORT = 'import { readHostEnv } from "../../HostKitCore/server/host-env"\n'

describe("T-42: idleTimeout песочницы читается из server.ts так, как его читает сервер", () => {
  test("настоящий server.ts узнан: без переменных — умолчание 0", () => {
    expect(outcome(SERVER_SOURCE, {})).toBe("0 (HK_IDLE_TIMEOUT_SEC не задана — умолчание 0)")
  })

  // Окружение песочницы — process.env сценария целиком (sandbox.ts): поднятый там таймаут обязан
  // дойти до паузы, иначе пауза короче порога и замок проходит сам собой.
  test("настоящий server.ts: переменная окружения побеждает умолчание", () => {
    expect(outcome(SERVER_SOURCE, { HK_IDLE_TIMEOUT_SEC: "200" })).toBe("200 (HK_IDLE_TIMEOUT_SEC=200 в окружении)")
    // Пустое значение — отсутствие (readHostEnv), как и прежде: сервер берёт умолчание.
    expect(outcome(SERVER_SOURCE, { HK_IDLE_TIMEOUT_SEC: "" })).toBe("0 (HK_IDLE_TIMEOUT_SEC не задана — умолчание 0)")
  })

  // GCY6.1 (GCY-D38): старое имя снято — сервер его не читает, и пауза не обязана его видеть. Прочти его
  // разбор, а сервер нет, — пауза разошлась бы с настоящим таймаутом.
  test("настоящий server.ts: снятое MW_IDLE_TIMEOUT_SEC не действует, ни одно, ни рядом с новым", () => {
    expect(outcome(SERVER_SOURCE, { MW_IDLE_TIMEOUT_SEC: "200" })).toBe("0 (HK_IDLE_TIMEOUT_SEC не задана — умолчание 0)")
    expect(outcome(SERVER_SOURCE, { HK_IDLE_TIMEOUT_SEC: "", MW_IDLE_TIMEOUT_SEC: "200" })).toBe(
      "0 (HK_IDLE_TIMEOUT_SEC не задана — умолчание 0)",
    )
    expect(outcome(SERVER_SOURCE, { HK_IDLE_TIMEOUT_SEC: "150", MW_IDLE_TIMEOUT_SEC: "200" })).toBe(
      "150 (HK_IDLE_TIMEOUT_SEC=150 в окружении)",
    )
  })

  test("не число в окружении — отказ, а не пауза наугад", () => {
    expect(outcome(SERVER_SOURCE, { HK_IDLE_TIMEOUT_SEC: "долго" })).toContain("отказ: HK_IDLE_TIMEOUT_SEC=\"долго\"")
  })

  test("прежние формы — литерал и Number(Bun.env.<ИМЯ> ?? <число>) — по-прежнему узнаются", () => {
    expect(outcome("const SERVER_IDLE_TIMEOUT_SEC = 120\n", {})).toBe("120 (SERVER_IDLE_TIMEOUT_SEC = 120)")
    const envForm = "const SERVER_IDLE_TIMEOUT_SEC = Number(Bun.env.MW_IDLE_TIMEOUT_SEC ?? 0)\n"
    expect(outcome(envForm, { MW_IDLE_TIMEOUT_SEC: "200" })).toBe("200 (MW_IDLE_TIMEOUT_SEC=200 в окружении)")
  })

  // До GCY5.2 подпись говорила «(как у Gnauralcity)», а в Gnauralcity/server/server.ts стоял литерал
  // `idleTimeout: 0` без этой константы — T-42 на нём отказал бы. С GCY5.2 форма там именно эта; настоящие
  // server.ts КАЖДОГО хоста реестра сверяет тест ниже.
  test("форма readHostEnv без запасного имени узнаётся и старое имя не читает", () => {
    const source = `${HOST_ENV_IMPORT}const SERVER_IDLE_TIMEOUT_SEC = Number(readHostEnv("HK_IDLE_TIMEOUT_SEC") ?? 0)\n`
    expect(outcome(source, { MW_IDLE_TIMEOUT_SEC: "200" })).toBe("0 (HK_IDLE_TIMEOUT_SEC не задана — умолчание 0)")
    expect(outcome(source, { HK_IDLE_TIMEOUT_SEC: "30" })).toBe("30 (HK_IDLE_TIMEOUT_SEC=30 в окружении)")
  })

  // Сама находка GCY3.3: неузнанная форма раньше давала «историческую паузу» молча. С GCY6.1 сюда же —
  // форма GCY4.4 с запасным именем: опции `fallback` у readHostEnv больше нет, и узнать эту форму значило бы
  // посчитать паузу по правилу, которого у сервера нет.
  test("неузнанная форма — отказ с объяснением", () => {
    for (const source of [
      "const SERVER_IDLE_TIMEOUT_SEC = readIdleTimeout()\n",
      "const SERVER_IDLE_TIMEOUT_SEC = Number(Bun.env.HK_IDLE_TIMEOUT_SEC ?? Bun.env.MW_IDLE_TIMEOUT_SEC ?? 0)\n",
      `${HOST_ENV_IMPORT}const SERVER_IDLE_TIMEOUT_SEC = Number(readHostEnv("HK_IDLE_TIMEOUT_SEC", { fallback: "MW_IDLE_TIMEOUT_SEC" }) ?? 0)\n`,
      `${HOST_ENV_IMPORT}const SERVER_IDLE_TIMEOUT_SEC = Number(readHostEnv("HK_IDLE_TIMEOUT_SEC", { env: process.env }) ?? 0)\n`,
      "const IDLE_TIMEOUT_SEC = 0\n",
    ]) {
      expect(outcome(source, {})).toContain("отказ: SERVER_IDLE_TIMEOUT_SEC в server.ts не узнан")
    }
  })

  // Форма та же, но функция чужая: её правил разбор не знает — считать её значение своими было бы ложью.
  test("readHostEnv не из HostKitCore — отказ", () => {
    const line = 'const SERVER_IDLE_TIMEOUT_SEC = Number(readHostEnv("HK_IDLE_TIMEOUT_SEC") ?? 0)\n'
    expect(outcome(line, {})).toContain("отказ: SERVER_IDLE_TIMEOUT_SEC в server.ts читается через readHostEnv, но не через функцию HostKitCore")
    expect(outcome(`import { readHostEnv } from "./my-env"\n${line}`, {})).toContain("не через функцию HostKitCore")
  })
})

// GCY5.2 (gnauralcity): T-42 идёт против хоста теста (Gnauralcity), а паузу выводит из server.ts ЭТОГО хоста
// (`serverDir` песочницы). Значит форма настройки обязана узнаваться у КАЖДОГО хоста реестра, и сервер обязан
// отдавать её в `idleTimeout` — иначе разбор читал бы константу, которой сервер не пользуется.
describe("T-42: server.ts каждого хоста реестра — настройка узнана и передана в idleTimeout", () => {
  for (const id of hostIds()) {
    const host = uitestHost(id)
    const source = readFileSync(join(host.serverDir, host.serverEntry), "utf8")
    test(`${id}: без переменных — 0, HK_IDLE_TIMEOUT_SEC побеждает`, () => {
      expect(outcome(source, {})).toStartWith("0 (HK_IDLE_TIMEOUT_SEC ")
      expect(outcome(source, { HK_IDLE_TIMEOUT_SEC: "30" })).toBe("30 (HK_IDLE_TIMEOUT_SEC=30 в окружении)")
    })
    test(`${id}: idleTimeout сервера — эта константа`, () => {
      expect(source).toMatch(/\bidleTimeout:\s*SERVER_IDLE_TIMEOUT_SEC\b/)
      expect(source).not.toMatch(/\bidleTimeout:\s*\d/)
    })
  }
})
