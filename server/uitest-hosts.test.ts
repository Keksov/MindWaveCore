// ЗАМОК GCY5.1 (gnauralcity, GCY-D31) — ХОСТ ПЕСОЧНИЦЫ uitest БЕРЁТСЯ ИЗ РЕЕСТРА ХОСТОВ.
//
// Что держит. `uitest/src/hosts.ts` — единственное место, где uitest узнаёт хост: каталог сервера, bun.exe,
// собранный UI, след ui-diag.log, корень данных и маршрут — из `hosts.json`; корпус — из объявления
// `HOST_CORPORA`. Здесь: (1) для КАЖДОГО хоста реестра всё это следует из его записи, и след — в его
// собственном `server/var` (GCY-D26), а не в MindWave; (2) хост процесса — `HK_UITEST_HOST`, без него —
// mindwave, с неизвестным — отказ, называющий переменную; (3) путь корпуса MindWave прежний
// (`uitest/corpus/forest` — настоящий корпус владельца с накопленным журналом не переезжает), хост без
// объявленного корпуса — громкий отказ; (4) GCY5.2: префикс ключей вида — из реестра по хосту процесса, а
// маршрут каждого хоста — `/#/audio`, на который опираются литералы сценариев (GCY-D21).
//
// Почему здесь. По `MindWaveCore/uitest` не проходит ни одна команда verify (F-0012) — тот же приём, что у
// uitest-ui-diag-trail.test.ts и uitest-project-dir.test.ts: модуль uitest импортируется и гоняется
// `bun run test` сервера. hosts.ts чистый (node:fs, node:path, без playwright), импорт ничего не читает.
import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"

import {
  corpusDirFor,
  DEFAULT_HOST_ID,
  hasCorpus,
  HOST_CORPORA,
  hostIds,
  hostsJsonPath,
  processHost,
  processHostId,
  uiDiagTrailFor,
  uitestHost,
  viewKey,
  viewKeyPrefix,
} from "../uitest/src/hosts.ts"
import { UITEST_HOST_ENV } from "../uitest/src/uitest-env.ts"

const WORKSPACE = resolve(import.meta.dir, "..", "..")
const UITEST = resolve(import.meta.dir, "..", "uitest")

interface RegistryEntry {
  id: string
  uiDir: string
  serverDir: string
  dataRootName: string
  route: string
  viewKeyPrefix: string
}
const registry = (JSON.parse(readFileSync(join(WORKSPACE, "hosts.json"), "utf8")) as { hosts: RegistryEntry[] }).hosts

// bun test делит процесс между файлами: переменная хоста ставится только внутри теста и снимается после.
const savedHostEnv = process.env[UITEST_HOST_ENV]
afterEach(() => {
  if (savedHostEnv === undefined) delete process.env[UITEST_HOST_ENV]
  else process.env[UITEST_HOST_ENV] = savedHostEnv
})

describe("хост песочницы uitest — из реестра хостов", () => {
  test("реестр — файл в корне рабочего пространства; хосты — его записи, в его порядке", () => {
    expect(hostsJsonPath).toBe(join(WORKSPACE, "hosts.json"))
    expect(hostIds()).toEqual(registry.map((aEntry) => aEntry.id))
    expect(hostIds()).toContain("mindwave")
    expect(hostIds()).toContain("gnauralcity")
  })

  test("каждый хост: каталог сервера, bun.exe, UI, след в СВОЁМ server/var, корень данных и маршрут — из записи", () => {
    for (const entry of registry) {
      const host = uitestHost(entry.id)
      const serverDir = join(WORKSPACE, entry.serverDir)
      expect(host.serverDir).toBe(serverDir)
      expect(host.uiDir).toBe(join(WORKSPACE, entry.uiDir))
      expect(host.uiDirRel).toBe(entry.uiDir)
      expect(host.bunExe).toBe(join(serverDir, "bun.exe"))
      expect(host.serverEntry).toBe("server.ts")
      expect(host.publicIndexHtml).toBe(join(serverDir, "public", "index.html"))
      expect(host.uiDiagPath).toBe(join(serverDir, "var", "ui-diag.log"))
      expect(uiDiagTrailFor(entry.id).path).toBe(host.uiDiagPath)
      expect(host.dataRootName).toBe(entry.dataRootName)
      expect(host.route).toBe(entry.route)
      expect(host.viewKeyPrefix).toBe(entry.viewKeyPrefix)
    }
  })

  // GCY5.2 (GCY-D21): сценарии uitest адресуют страницу хоста литералом `/#/audio` (≈150 мест) — D21
  // обещает его каждому хосту. Хост с другим маршрутом обязан сначала перевести сценарии на `sandbox.route`;
  // до того этот страж красный, а не сценарии — молча на чужой странице.
  test("маршрут КАЖДОГО хоста — /#/audio (GCY-D21: на него опираются литералы сценариев)", () => {
    for (const id of hostIds()) expect(uitestHost(id).route).toBe("/#/audio")
  })

  // GCY5.2 (GCY-D22): ключи вида сценарии сеют и читают через префикс хоста процесса из реестра; что он
  // равен префиксу boot-файла хоста, сверяет validate-qa.js. Здесь — что MindWave остался `mindwave-`
  // (сохранённый вид владельца), а префикс хоста процесса меняется вместе с HK_UITEST_HOST.
  test("префикс ключей вида — из реестра, по хосту процесса", () => {
    expect(uitestHost("mindwave").viewKeyPrefix).toBe("mindwave-")
    expect(uitestHost("gnauralcity").viewKeyPrefix).toBe("gnauralcity-")
    delete process.env[UITEST_HOST_ENV]
    expect(viewKeyPrefix()).toBe("mindwave-")
    expect(viewKey("panel-layout")).toBe("mindwave-panel-layout")
    process.env[UITEST_HOST_ENV] = "gnauralcity"
    expect(viewKeyPrefix()).toBe("gnauralcity-")
    expect(viewKey("panel-layout")).toBe("gnauralcity-panel-layout")
  })

  test("MindWave — прежние места: MindWaveCore/server, его след, KKSoundCore; Gnauralcity — свои", () => {
    const mindwave = uitestHost("mindwave")
    expect(mindwave.serverDir).toBe(resolve(import.meta.dir))
    expect(mindwave.uiDiagPath).toBe(join(resolve(import.meta.dir), "var", "ui-diag.log"))
    expect(mindwave.dataRootName).toBe("KKSoundCore")
    const gnauralcity = uitestHost("gnauralcity")
    expect(gnauralcity.serverDir).toBe(join(WORKSPACE, "Gnauralcity", "server"))
    expect(gnauralcity.uiDiagPath).toBe(join(WORKSPACE, "Gnauralcity", "server", "var", "ui-diag.log"))
    expect(gnauralcity.dataRootName).toBe("Gnauralcity")
    expect(gnauralcity.uiDiagPath).not.toBe(mindwave.uiDiagPath)
  })

  test("хоста нет в реестре — отказ со списком, а не песочница чужого хоста", () => {
    expect(() => uitestHost("nosuch")).toThrow(/не зарегистрирован.*mindwave/su)
    expect(() => uiDiagTrailFor("nosuch")).toThrow(/не зарегистрирован/u)
  })
})

describe("хост процесса — HK_UITEST_HOST", () => {
  test("не задан (или пуст) — mindwave", () => {
    delete process.env[UITEST_HOST_ENV]
    expect(DEFAULT_HOST_ID).toBe("mindwave")
    expect(processHostId()).toBe("mindwave")
    expect(processHost().id).toBe("mindwave")
    process.env[UITEST_HOST_ENV] = "  "
    expect(processHostId()).toBe("mindwave")
  })

  test("задан — его хост, и след по умолчанию — его", () => {
    process.env[UITEST_HOST_ENV] = "gnauralcity"
    expect(processHost().id).toBe("gnauralcity")
    expect(uiDiagTrailFor().path).toBe(uitestHost("gnauralcity").uiDiagPath)
  })

  test("неизвестный — отказ, называющий переменную", () => {
    process.env[UITEST_HOST_ENV] = "nosuch"
    expect(() => processHost()).toThrow(`${UITEST_HOST_ENV}=nosuch`)
  })
})

describe("корпус — свой на хост", () => {
  test("корпус MindWave — прежний каталог uitest/corpus/forest", () => {
    expect(HOST_CORPORA["mindwave"]).toBe("corpus/forest")
    expect(corpusDirFor("mindwave")).toBe(join(UITEST, "corpus", "forest"))
  })

  test("корпус Gnauralcity (GCY5.2) — свой каталог uitest/corpus/gnauralcity-forest", () => {
    expect(HOST_CORPORA["gnauralcity"]).toBe("corpus/gnauralcity-forest")
    expect(corpusDirFor("gnauralcity")).toBe(join(UITEST, "corpus", "gnauralcity-forest"))
  })

  test("хост реестра без объявленного корпуса — громкий отказ, называющий хост и HOST_CORPORA", () => {
    const without = hostIds().filter((aId) => !hasCorpus(aId))
    for (const id of [...without, "nosuch"]) {
      expect(hasCorpus(id)).toBe(false)
      expect(() => corpusDirFor(id)).toThrow(new RegExp(`у хоста «${id}» нет корпуса uitest.*HOST_CORPORA`, "su"))
    }
  })

  test("объявление называет только хосты реестра", () => {
    for (const id of Object.keys(HOST_CORPORA)) expect(hostIds()).toContain(id)
  })
})
