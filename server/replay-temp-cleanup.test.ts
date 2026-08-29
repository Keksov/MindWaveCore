// RTC3.2 (план replay-temp-cleanup) — СТАРТОВАЯ УБОРКА СИРОТ РЕПЛЕЯ, порог суток (RTC-D4).
//
// Уборка ходит по НАСТОЯЩЕМУ %TEMP%, который песочница uitest делит с живым приложением владельца.
// Поэтому её граница проверяется здесь, на подложенных файлах разного возраста в СВОЁМ каталоге, а
// не наблюдением за общим %TEMP%: там ответ зависел бы от того, что в эту минуту делает кто-то
// другой.
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import { ORPHAN_REPLAY_TEMP_MS, sweepOrphanReplayTempFiles } from "./replay-audio-control"

let sweepRoot = ""

const HOUR_MS = 60 * 60 * 1000

/** Кладёт файл и переводит ему mtime на aAgeMs назад. */
const putFile = async (aName: string, aAgeMs: number, aContent = "x"): Promise<string> => {
  const path = join(sweepRoot, aName)
  await writeFile(path, aContent, "utf8")
  const when = new Date(Date.now() - aAgeMs)
  await utimes(path, when, when)
  return path
}

beforeEach(async () => {
  sweepRoot = await mkdtemp(join(tmpdir(), "mw-replay-temp-sweep-"))
})

afterEach(async () => {
  await rm(sweepRoot, { recursive: true, force: true })
})

describe("RTC3.2 (RTC-D4): стартовая уборка сирот реплея", () => {
  test("сирота старше суток убирается, свежий файл того же вида остаётся", async () => {
    const orphan = await putFile("mindwave-gnaural-replay-11111111-1111-4111-8111-111111111111.gnaural", 25 * HOUR_MS, "старый")
    const fresh = await putFile("mindwave-gnaural-replay-22222222-2222-4222-8222-222222222222.gnaural", 0, "свежий")

    const swept = await sweepOrphanReplayTempFiles(sweepRoot, Date.now())

    expect(swept.removed).toBe(1)
    expect(swept.freedBytes).toBeGreaterThan(0)
    expect(existsSync(orphan)).toBe(false)
    // ГЛАВНОЕ: файл, который мог бы играть прямо сейчас у владельца или в параллельном прогоне, цел.
    expect(existsSync(fresh)).toBe(true)
  })

  test("чужие файлы не трогаются, даже когда они старые и лежат рядом", async () => {
    const foreignPrefix = await putFile("some-other-tool-temp.gnaural", 300 * HOUR_MS)
    const nearMiss = await putFile("mindwave-gnaural-replay-.gnaural", 300 * HOUR_MS)
    const wrongExt = await putFile("mindwave-gnaural-replay-33333333-3333-4333-8333-333333333333.txt", 300 * HOUR_MS)
    const ours = await putFile("mindwave-gnaural-replay-44444444-4444-4444-8444-444444444444.gnaural", 300 * HOUR_MS)

    const swept = await sweepOrphanReplayTempFiles(sweepRoot, Date.now())

    expect(swept.removed).toBe(1)
    expect(existsSync(ours)).toBe(false)
    expect(existsSync(foreignPrefix)).toBe(true)
    expect(existsSync(nearMiss)).toBe(true)
    expect(existsSync(wrongExt)).toBe(true)
  })

  test("порог — ровно сутки: файл чуть моложе остаётся, чуть старше уходит", async () => {
    const justUnder = await putFile("mindwave-gnaural-replay-55555555-5555-4555-8555-555555555555.gnaural", ORPHAN_REPLAY_TEMP_MS - 2 * HOUR_MS)
    const justOver = await putFile("mindwave-gnaural-replay-66666666-6666-4666-8666-666666666666.gnaural", ORPHAN_REPLAY_TEMP_MS + 2 * HOUR_MS)

    await sweepOrphanReplayTempFiles(sweepRoot, Date.now())

    expect(existsSync(justUnder)).toBe(true)
    expect(existsSync(justOver)).toBe(false)
  })

  test("отсутствующий каталог — не ошибка, а ноль убранного", async () => {
    const swept = await sweepOrphanReplayTempFiles(join(sweepRoot, "нет-такого"), Date.now())
    expect(swept).toEqual({ removed: 0, freedBytes: 0 })
  })
})
