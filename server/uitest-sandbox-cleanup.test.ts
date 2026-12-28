// ЗАМОК sandbox-autoclean (F-0115, QA-I102) — ПЕСОЧНИЦА ПРОГОНА uitest НЕ ПЕРЕЖИВАЕТ ЕГО.
//
// ПОЧЕМУ ОН ПОЯВИЛСЯ. Каждый прогон поднимал сервер в своей песочнице под %TEMP%\mindwave-uitest (у сценария на
// Forest — около 1 ГБ: копия корпуса и звуковой кэш), а удаления не было нигде: stop() гасил только сервер.
// 2026-11-01 диск C: заполнился до 0 байт посреди прогона (203 ГБ песочниц), 2026-11-02 — снова 113 ГБ.
//
// ПОЧЕМУ ЗАМОК ЗДЕСЬ. По MindWaveCore/uitest не проходит ни одна команда verify (F-0012) — тот же довод и приём,
// что у uitest-ui-diag-trail.test.ts: модуль uitest импортируется сюда и гоняется `bun run test` сервера.
//
// ЧТО ЗАПИРАЕТСЯ (uitest/src/sandbox-cleanup.ts):
//   * удалить можно только прямого ребёнка корня с непустым именем — не корень, не внука, не чужое, не «..»;
//   * сметание: старше срока — удалено, свежее и названное в «не трогать» — на месте;
//   * оставленное падениями внутри срока (SAC-D7/D8): у сценария — последний прогон, всего — до потолка; живой
//     процесс, намеренно оставленное (KEEP_MARK), чужое имя — на месте; самая свежая — на месте и сверх потолка;
//   * уборка выхода — в НАСТОЯЩЕМ дочернем процессе node (как сценарий): песочницу держит исключительно открытым
//     файлом живой процесс-«сервер»; код 0 — держатель погашен, каталог удалён; код 1 — каталог на месте и путь
//     напечатан; HK_UITEST_KEEP_SANDBOX=1 (keep) — на месте при коде 0;
//   * КОНТРОЛЬ: уборке не дан PID — занятый каталог не удаляется, и уборка это говорит. Без него «каталог удалён»
//     могло бы проходить само (node-держатель, открывающий с разрешением на удаление, ничего не держал).
// Что уборку зовёт сам startSandboxServer, показывает живой прогон сценария (evidence шагов SAC1.1/SAC1.2): сервер
// песочницы отсюда не поднять — ему нужна собранная страница хоста.
import { afterAll, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

import { isOwnedSandboxPath, KEEP_MARK, parseSandboxName, sweepStaleSandboxes, trimKeptSandboxes } from "../uitest/src/sandbox-cleanup.ts"

const scratch = mkdtempSync(join(tmpdir(), "sac-lock-"))
afterAll(() => { rmSync(scratch, { recursive: true, force: true }) })

const HOUR = 3600 * 1000
/** Ребёнок с PowerShell-держателем — до ~2 с; удаление занятого каталога — с повторами (~5,5 с). */
const EXIT_TEST_MS = 30_000

describe("SAC: сверка пути — удалить можно только прямого ребёнка корня", () => {
  const root = join(scratch, "root-a")
  test("прямой ребёнок — да; регистр буквы диска не важен", () => {
    expect(isOwnedSandboxPath(root, join(root, "sbx-1-2"))).toBe(true)
    expect(isOwnedSandboxPath(root.toUpperCase(), join(root, "sbx-1-2"))).toBe(true)
  })
  test("корень, внук, чужое, «..», пустое — нет", () => {
    expect(isOwnedSandboxPath(root, root)).toBe(false)
    expect(isOwnedSandboxPath(root, join(root, "sbx", "files"))).toBe(false)
    expect(isOwnedSandboxPath(root, join(scratch, "elsewhere"))).toBe(false)
    expect(isOwnedSandboxPath(root, join(root, ".."))).toBe(false)
    expect(isOwnedSandboxPath(root, join(root, "a", "..", ".."))).toBe(false)
    expect(isOwnedSandboxPath(root, "")).toBe(false)
    expect(isOwnedSandboxPath("", join(root, "x"))).toBe(false)
  })
})

describe("SAC-D4: сметание застарелого", () => {
  test("старше срока — удалено; свежее и «не трогать» — на месте; нет корня — пусто", () => {
    const root = join(scratch, "root-sweep")
    const make = (aName: string, aAgeMs: number): string => {
      const dir = join(root, aName)
      mkdirSync(join(dir, "files"), { recursive: true })
      writeFileSync(join(dir, "files", "x.bin"), "x")
      const t = new Date(Date.now() - aAgeMs)
      utimesSync(dir, t, t)
      return dir
    }
    const old = make("old", 80 * HOUR)
    const young = make("young", 10 * HOUR)
    const skipped = make("skipped-old", 80 * HOUR)
    const outside = join(scratch, "outside-old")
    mkdirSync(outside, { recursive: true })
    utimesSync(outside, new Date(Date.now() - 80 * HOUR), new Date(Date.now() - 80 * HOUR))

    const removed = sweepStaleSandboxes(root, Date.now(), 72 * HOUR, [skipped])
    expect(removed.map((aP) => resolve(aP))).toEqual([resolve(old)])
    expect(existsSync(old)).toBe(false)
    expect(existsSync(young)).toBe(true)
    expect(existsSync(skipped)).toBe(true)
    expect(existsSync(outside)).toBe(true)
    expect(sweepStaleSandboxes(join(scratch, "no-such-root"), Date.now(), 72 * HOUR)).toEqual([])
  })
})

describe("SAC-D7/D8: оставленное падениями не копится внутри срока", () => {
  const T0 = 1_798_000_000_000
  const LIVE = 777
  const isAlive = (aPid: number): boolean => aPid === LIVE
  const make = (aRoot: string, aName: string, aBytes = 10): string => {
    const dir = join(aRoot, aName)
    mkdirSync(join(dir, "files"), { recursive: true })
    writeFileSync(join(dir, "files", "x.bin"), "x".repeat(aBytes))
    return dir
  }
  const left = (aRoot: string): string[] => readdirSync(aRoot).sort()

  test("имя разбирается с конца: дефисы и числа в имени сценария не мешают", () => {
    expect(parseSandboxName(`et-f0106-tabs-${T0}-42`)).toEqual({ scenario: "et-f0106-tabs", startedAtMs: T0, pid: 42 })
    expect(parseSandboxName("outside-fence")).toBeNull()
    expect(parseSandboxName("contract-busy-bundle-Ab12")).toBeNull()
  })

  test("у сценария остаётся последний прогон целиком; живое, отмеченное и чужое имя — на месте", () => {
    const root = join(scratch, "root-trim")
    const old1 = make(root, `a-${T0 + 1}-1`)
    const old2 = make(root, `a-${T0 + 2}-2`)
    make(root, `a-${T0 + 3}-3`)
    make(root, `a-${T0 + 4}-3`) // вторая песочница того же прогона
    make(root, `a-${T0}-${LIVE}`) // идёт сейчас — ни удалить, ни счесть последней
    make(root, `b-${T0}-1`)
    writeFileSync(join(make(root, `a-${T0 - 1}-4`), KEEP_MARK), "")
    make(root, "outside-fence")
    const before = left(root)
    const removed = trimKeptSandboxes(root, { maxBytes: 1e9, isAlive })
    expect(removed.sort()).toEqual([old1, old2].sort())
    expect(left(root)).toEqual(before.filter((aN) => !removed.includes(join(root, aN))))
  })

  test("живой прогон новее упавшего не делает упавший лишним", () => {
    const root = join(scratch, "root-trim-live")
    make(root, `a-${T0}-1`)
    make(root, `a-${T0 + 9}-${LIVE}`)
    expect(trimKeptSandboxes(root, { maxBytes: 1e9, isAlive })).toEqual([])
  })

  test("потолок: уходят самые старые, пока не уложились; живое не считается", () => {
    const root = join(scratch, "root-cap")
    const a = make(root, `a-${T0 + 1}-1`, 400)
    make(root, `b-${T0 + 2}-2`, 400)
    make(root, `c-${T0 + 3}-3`, 400)
    make(root, `d-${T0}-${LIVE}`, 5000)
    expect(trimKeptSandboxes(root, { maxBytes: 900, isAlive })).toEqual([a])
  })

  test("самая свежая больше потолка — остаётся одна", () => {
    const root = join(scratch, "root-cap-one")
    const a = make(root, `a-${T0 + 1}-1`, 10)
    const b = make(root, `b-${T0 + 2}-2`, 5000)
    expect(trimKeptSandboxes(root, { maxBytes: 100, isAlive })).toEqual([a])
    expect(existsSync(b)).toBe(true)
  })

  test("названное в «не трогать» — на месте; только что оставленное — последнее у сценария", () => {
    const root = join(scratch, "root-trim-now")
    const old = make(root, `a-${T0 + 1}-1`)
    const now = make(root, `a-${T0 + 2}-${LIVE}`)
    expect(trimKeptSandboxes(root, { maxBytes: 1e9, isAlive, keptNow: [now], skip: [old] })).toEqual([])
    expect(trimKeptSandboxes(root, { maxBytes: 1e9, isAlive, keptNow: [now] })).toEqual([old])
    expect(existsSync(now)).toBe(true)
  })
})

describe("SAC-D2/D3: уборка выхода в настоящем процессе", () => {
  const moduleUrl = pathToFileURL(resolve(import.meta.dir, "../uitest/src/sandbox-cleanup.ts")).href
  // Ребёнок — как сценарий: ставит уборку, раскладывает свою песочницу, запускает «сервер», который держит в ней
  // открытый файл, и выходит process.exit(code), сервер НЕ погасив. Держатель открывает файл ИСКЛЮЧИТЕЛЬНО
  // (FileShare.None, как движок и воркер), а не через node: node открывает с разрешением на удаление, и такой
  // «держатель» не держит ничего (контроль ниже это и поймал).
  const holderPs1 = join(scratch, "holder.ps1")
  writeFileSync(holderPs1, [
    `param([string]$Held, [string]$Ready)`,
    `$f = [System.IO.File]::Open($Held, 'OpenOrCreate', 'ReadWrite', 'None')`,
    `Set-Content -LiteralPath $Ready -Value 'held'`,
    `Start-Sleep -Seconds 120`,
  ].join("\r\n"))
  const child = join(scratch, "child.ts")
  writeFileSync(child, [
    `import { spawn } from "node:child_process"`,
    `import { existsSync, mkdirSync } from "node:fs"`,
    `import { join } from "node:path"`,
    `import { installSandboxCleanup } from ${JSON.stringify(moduleUrl)}`,
    `const [root, name, code, keep, nokill] = process.argv.slice(2)`,
    `const cleanup = installSandboxCleanup({ root, keep: keep === "1" })`,
    `const dir = join(root, name)`,
    `mkdirSync(join(dir, "files"), { recursive: true })`,
    `const ready = join(root, name + ".ready")`,
    `const holder = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ${JSON.stringify(holderPs1)}, join(dir, "files", "held.bin"), ready], { stdio: "ignore" })`,
    `for (let i = 0; i < 150 && !existsSync(ready); i += 1) await new Promise((r) => setTimeout(r, 100))`,
    `if (!existsSync(ready)) { console.log("HOLDER-NOT-READY"); process.exit(3) }`,
    `cleanup.register(dir, () => (nokill === "1" ? undefined : holder.pid))`,
    `console.log("HOLDER=" + holder.pid)`,
    `process.exit(Number(code))`,
  ].join("\n"))
  const run = (aRoot: string, aName: string, aCode: number, aKeep: boolean, aNoKill = false) => {
    const r = spawnSync("node", [child, aRoot, aName, String(aCode), aKeep ? "1" : "0", aNoKill ? "1" : "0"], { encoding: "utf8", timeout: 60_000 })
    const holder = Number(/HOLDER=(\d+)/.exec(r.stdout)?.[1])
    let holderAlive = false
    try { process.kill(holder, 0); holderAlive = true } catch { holderAlive = false }
    if (holderAlive) spawnSync("taskkill", ["/PID", String(holder), "/T", "/F"], { stdio: "ignore" })
    return { status: r.status, stdout: r.stdout, holderAlive, dir: join(aRoot, aName) }
  }

  test("код 0: держатель файла погашен уборкой, песочница удалена", () => {
    const r = run(join(scratch, "root-exit0"), "sbx-ok", 0, false)
    expect(r.status).toBe(0)
    expect(r.holderAlive).toBe(false)
    expect(existsSync(r.dir)).toBe(false)
  }, EXIT_TEST_MS)

  // КОНТРОЛЬ: без PID уборка удаляет при живом держателе — и не может (файл занят), о чём и говорит. Значит, в
  // тесте выше каталог удалён ПОТОМУ, что уборка сначала погасила держателя. «Держатель мёртв после выхода» само
  // по себе ничего не различает: node на Windows гасит недетачнутых детей при выходе, но уже ПОСЛЕ обработчика
  // "exit" (проверено этим контролем: без PID держателя после выхода тоже нет) — в момент удаления он жив.
  test("контроль: уборке не дан PID — занятый каталог не удалён, уборка это говорит", () => {
    const r = run(join(scratch, "root-nokill"), "sbx-held", 0, false, true)
    expect(r.status).toBe(0)
    expect(existsSync(r.dir)).toBe(true)
    expect(r.stdout).toContain(`[sandbox] не удалось удалить (занята?): ${r.dir}`)
  }, EXIT_TEST_MS)

  test("код 1: песочница оставлена для разбора, путь напечатан, держатель погашен", () => {
    const r = run(join(scratch, "root-exit1"), "sbx-fail", 1, false)
    expect(r.status).toBe(1)
    expect(existsSync(r.dir)).toBe(true)
    expect(r.stdout).toContain(`[sandbox] оставлена для разбора: ${r.dir}`)
    expect(r.holderAlive).toBe(false)
  }, EXIT_TEST_MS)

  test("keep (HK_UITEST_KEEP_SANDBOX=1): код 0 — оставлена", () => {
    const r = run(join(scratch, "root-keep"), "sbx-keep", 0, true)
    expect(r.status).toBe(0)
    expect(existsSync(r.dir)).toBe(true)
    expect(r.stdout).toContain("[sandbox] оставлена (HK_UITEST_KEEP_SANDBOX=1)")
    expect(existsSync(join(r.dir, KEEP_MARK))).toBe(true)
  }, EXIT_TEST_MS)

  // SAC-D7 на настоящем пути: PID прежней песочницы — завершившегося процесса node, не выдуманный.
  test("падение убирает прежнюю упавшую того же сценария, чужого сценария — не трогает", () => {
    const root = join(scratch, "root-exit-trim")
    const deadPid = spawnSync("node", ["-e", ""]).pid
    const prior = join(root, `scn-${Date.now() - 2000}-${deadPid}`)
    const other = join(root, `other-${Date.now() - 2000}-${deadPid}`)
    for (const dir of [prior, other]) mkdirSync(dir, { recursive: true })
    const r = run(root, `scn-${Date.now()}-1`, 1, false)
    expect(r.status).toBe(1)
    expect(existsSync(r.dir)).toBe(true)
    expect(existsSync(prior)).toBe(false)
    expect(existsSync(other)).toBe(true)
    expect(r.stdout).toContain("[sandbox] убраны прежние упавшие")
  }, EXIT_TEST_MS)

  // Убитый извне прогон своей уборки не делает — лишнее за ним убирает старт следующего, хоть и зелёного (код 0:
  // уборка выхода оставленное не трогает, так что удалить мог только старт).
  test("старт убирает лишнее оставленное, даже если сам прогон зелёный", () => {
    const root = join(scratch, "root-start-trim")
    const deadPids = [spawnSync("node", ["-e", ""]).pid, spawnSync("node", ["-e", ""]).pid]
    const older = join(root, `scn-${Date.now() - 9000}-${deadPids[0]}`)
    const last = join(root, `scn-${Date.now() - 2000}-${deadPids[1]}`)
    for (const dir of [older, last]) mkdirSync(dir, { recursive: true })
    const r = run(root, `scn-${Date.now()}-1`, 0, false)
    expect(r.status).toBe(0)
    expect(existsSync(older)).toBe(false)
    expect(existsSync(last)).toBe(true)
  }, EXIT_TEST_MS)
})
