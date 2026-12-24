// load-aware-deadlines LAD2.5 (F-0151, LAD-D1): сроки BodyMonitor не истекают, пока на машине нет свободного процессора.
//
// А17 — сервер ждёт процесс проверки датчика (настоящий ProcessManager, подставной дочерний процесс). А18 — страница ждёт
// подключения устройства (настоящий контроллер сеанса). Часы ускорены (`fast-clock.testing.ts`), числа сроков — свои.
// А14 — BodyMonitor.exe ждёт пинга сервера: настоящая программа, настоящее время. Без собранной программы тест красный;
// на машине, где её нет намеренно, — BODYMONITOR_EXE_LOCKS=skip. Её срок стоит, пока не простаивает ни одно ядро, поэтому
// и тест ждёт её на таких же часах: по настенным 6 с он краснел под чужой нагрузкой на исправной программе (2026-12-24).
// Морозит программу сам процесс теста: пока на медленной машине запускался помощник, она успевала выйти в свои 2 с.
//
// Тест А18 живёт здесь: у BodyMonitorCore нет своего набора, а его `vue` и `pinia` стоят в MindWaveCore/ui. Поэтому
// контроллер, хранилище устройств и таймер собираются в один временный файл с этими пакетами — у него своя их копия.

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { ProcessManager } from "../../BodyMonitorCore/server/process-manager"
import { deviceProcessStarved, exitedWithin, startProcessDeadline } from "../../HostKitCore/server/process-deadline"
import { installFastClock, type FastClock } from "../../HostKitCore/ui/app/fast-clock.testing"
import { freezePid, type FreezeAction } from "../uitest/src/freeze-pid"

/** Предел bun на тест: ловит вечное зависание и никого не судит — все сроки здесь на терпеливых или ускоренных часах. */
const TEST_LIMIT_MS = 180_000

let clock: FastClock
beforeEach(() => { clock = installFastClock() })
afterEach(() => { clock.restore() })

describe("А17: проверка датчика", () => {
  const realSpawn = Bun.spawn
  afterEach(() => { Bun.spawn = realSpawn })

  /** Дочерний процесс, который ответит через `aMs`, если его раньше не погасят. */
  const installChild = (aMs: number, aLine: string): { killed: boolean } => {
    const state = { killed: false }
    Bun.spawn = (() => {
      let exit: (aCode: number) => void = () => undefined
      const exited = new Promise<number>((aResolve) => { exit = aResolve })
      const encoder = new TextEncoder()
      const stdout = new ReadableStream<Uint8Array>({
        start: (aController) => {
          void clock.sleep(aMs).then(() => {
            if (state.killed) return
            aController.enqueue(encoder.encode(`${aLine}\n`))
            aController.close()
            exit(0)
          })
          void exited.then((aCode) => { if (aCode !== 0) aController.close() })
        },
      })
      const stderr = new ReadableStream<Uint8Array>({ start: (aController) => aController.close() })
      return { pid: 4242, exited, stdout, stderr, kill: () => { state.killed = true; exit(9) } }
    }) as unknown as typeof Bun.spawn
    return state
  }
  const PONG = '{"event":"ping_device","source":"ble","mac":"aa:bb","ok":true,"message":"BLE device is reachable."}'

  test("процессора нет 30 с — процесс не погашен, ответ принят", async () => {
    let starved = true
    const child = installChild(35_000, PONG)
    void clock.sleep(30_000).then(() => { starved = false })
    const result = await new ProcessManager("C:/none", () => () => starved).pingDevice("aa:bb")
    expect({ killed: child.killed, timedOut: result.message?.includes("timed out") ?? false }).toEqual({ killed: false, timedOut: false })
  }, TEST_LIMIT_MS)

  test("процессор есть, процесс молчит — погашен в прежние 15 с", async () => {
    const child = installChild(60_000, PONG)
    const from = performance.now()
    const result = await new ProcessManager("C:/none", () => () => false).pingDevice("aa:bb")
    expect({ killed: child.killed, ok: result.ok, message: result.message }).toEqual({ killed: true, ok: false, message: "Ping timed out after 15000ms." })
    expect(performance.now() - from).toBeLessThan(25_000)
  }, TEST_LIMIT_MS)
})

describe("А18: подключение устройства", () => {
  interface PageBundle {
    readonly ref: (aValue: unknown) => { value: unknown }
    readonly createPinia: () => unknown
    readonly setActivePinia: (aPinia: unknown) => void
    readonly noteCpuBusy: (aMs: number) => void
    readonly createSessionConnectionController: (aOptions: unknown) => {
      readonly beginConnect: (aCommandLine: string) => void
      readonly isDeviceOffline: (aMac: string) => boolean
    }
  }
  const fromWorkspace = (aPath: string): string => JSON.stringify(resolve(import.meta.dir, "../..", aPath))
  const uiPackages = resolve(import.meta.dir, "../ui/node_modules")
  const PACKAGES: Readonly<Record<string, string>> = { vue: "vue/dist/vue.runtime.esm-bundler.js", pinia: "pinia/dist/pinia.mjs" }

  const loadPage = async (aDir: string): Promise<PageBundle> => {
    const entry = join(aDir, "page.ts")
    await writeFile(entry, `
export { ref } from "vue"
export { createPinia, setActivePinia } from "pinia"
export { noteCpuBusy } from ${fromWorkspace("HostKitCore/ui/app/patient-timer")}
export { createSessionConnectionController } from ${fromWorkspace("BodyMonitorCore/ui/stores/session-connection-controller")}
`)
    const built = await Bun.build({
      entrypoints: [entry],
      target: "bun",
      plugins: [{
        name: "bodymonitor-ui-packages",
        setup: (aBuild) => { aBuild.onResolve({ filter: /^(vue|pinia)$/ }, (aArgs) => ({ path: join(uiPackages, PACKAGES[aArgs.path]!) })) },
      }],
    })
    const file = join(aDir, "bundle.mjs")
    await writeFile(file, await built.outputs[0]!.text())
    return await import(file) as PageBundle
  }

  test("процессора нет 75 с — устройство не помечено «не подключилось»; есть — помечено в прежние 60 с", async () => {
    const MAC = "aa:bb"
    const dir = await mkdtemp(join(tmpdir(), "bodymonitor-patience-"))
    const storage = new Map<string, string>([
      ["mw_devices", JSON.stringify([{ mac: MAC, identifier: "HR", capabilities: ["ecg"], deviceType: "ecg", isConnectable: true }])],
      ["mw_selectedDevices", JSON.stringify({ ecg: MAC })],
    ])
    const globals = globalThis as unknown as { localStorage?: unknown }
    const previous = globals.localStorage
    globals.localStorage = {
      getItem: (aKey: string) => storage.get(aKey) ?? null,
      setItem: (aKey: string, aValue: string) => void storage.set(aKey, aValue),
      removeItem: (aKey: string) => void storage.delete(aKey),
    }
    try {
      const page = await loadPage(dir)
      page.setActivePinia(page.createPinia())
      const options = {
        exeState: page.ref("running"), bodyMonitorState: page.ref("idle"), activeRunId: page.ref(null), activeCommandLine: page.ref(""),
        rawLines: page.ref([]), chartData: page.ref(null), lastError: page.ref(null),
      }
      const starved = page.createSessionConnectionController(options)
      starved.beginConnect("start")
      await clock.starve(75_000, page.noteCpuBusy)
      expect(starved.isDeviceOffline(MAC)).toBe(false)

      const free = page.createSessionConnectionController(options)
      free.beginConnect("start")
      await clock.sleep(55_000)
      expect(free.isDeviceOffline(MAC)).toBe(false)
      await clock.sleep(8_000)
      expect(free.isDeviceOffline(MAC)).toBe(true)
    } finally {
      globals.localStorage = previous
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    }
  }, TEST_LIMIT_MS)
})

describe.skipIf(process.env.BODYMONITOR_EXE_LOCKS === "skip")("А14: BodyMonitor.exe ждёт пинга сервера", () => {
  const exe = resolve(import.meta.dir, "../../BodyMonitorCore/cli/build/x64/BodyMonitor.exe")
  // Время здесь настоящее: ускоренное увело бы вперёд и срок самого теста.
  beforeEach(() => { clock.restore() })

  const freeze = (aAction: FreezeAction, aPid: number): void => {
    expect(freezePid(aAction, aPid)).toEqual({ ok: true, status: 0 })
  }

  test("программа стояла 5 с, пинг лежит в трубе — он прочитан раньше приговора; потом тишина — выход в свои 2 с", async () => {
    const child = Bun.spawn([exe, "--server", "--keep-alive-sec=1"], { cwd: resolve(exe, ".."), stdin: "pipe", stdout: "pipe", stderr: "ignore" })
    let output = ""
    const reading = (async () => { for await (const chunk of child.stdout) output += new TextDecoder().decode(chunk) })()
    try {
      let late = false
      const cancel = startProcessDeadline({ pid: child.pid, timeoutMs: 10_000, starved: deviceProcessStarved(child.pid), onExpired: () => { late = true } })
      while (!output.includes("server_ready") && !late) await Bun.sleep(20)
      cancel()
      expect(output).toContain("server_ready")
      freeze("suspend", child.pid)
      await Bun.sleep(5_000)
      child.stdin.write('{"cmd":"ping"}\n')
      child.stdin.flush()
      freeze("resume", child.pid)
      const exited = await exitedWithin(child, 6_000, deviceProcessStarved(child.pid))
      if (!exited) child.kill()
      await reading
      expect({ exited, output }).toEqual({ exited: true, output: expect.stringMatching(/server_ready[\s\S]*"cmd":"ping","ok":true[\s\S]*server_timeout/) })
    } finally {
      child.kill()
    }
  }, TEST_LIMIT_MS)
})
