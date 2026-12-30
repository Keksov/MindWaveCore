// linux-macos LMX7.4 — перепись процессов сценариев (uitest/src/processes.ts): в Linux и macOS она разбирает `ps`.
// Ошибка разбора не краснеет сама: «движков нет» — ровно то, чего сценарий ждёт в конце. Живьём её держат T-47, T-200, T-205.
import { expect, test } from "bun:test"

import { ENGINE_NAME, enginesInPs } from "../uitest/src/processes.ts"

test("движок узнаётся по имени программы и метке песочницы, nice — по классам сценариев", () => {
  const mark = "sbx-пример-17"
  const lines = [
    `  101   0 /home/u/kkmw/GnauralCore/cli/build/linux-x86_64/Gnaural /tmp/mindwave-uitest/${mark}/files/a b.gnaural -o /tmp/x.wav`,
    ` 1022  19 /home/u/Gnaural --server --root=/tmp/mindwave-uitest/${mark}`,
    `  103   5 Gnaural ${mark}`,
    `  104   0 /home/u/Gnaural /tmp/mindwave-uitest/sbx-other/files/a.gnaural`,
    `  105   0 node src/scenario.ts Gnaural ${mark}`,
    `  106   0 /home/u/Gnauralcity ${mark}`,
    "",
  ]
  expect(enginesInPs(lines, mark, 0).map((aProc) => [aProc.pid, aProc.priority])).toEqual([[101, "Normal"], [1022, "Idle"], [103, "nice 5"]])
  // Обычный приоритет — свой: на машинах CI с macOS всё идёт на nice −10.
  expect(enginesInPs(lines, mark, 5).map((aProc) => aProc.priority)).toEqual(["nice 0", "Idle", "Normal"])
  expect(ENGINE_NAME).toBe(process.platform === "win32" ? "Gnaural.exe" : "Gnaural")
})

test("чужая метка — отказ, а не подстановка в запрос", async () => {
  const { engineProcs } = await import("../uitest/src/processes.ts")
  expect(() => engineProcs("a' -or '1")).toThrow("недопустимая метка")
})
