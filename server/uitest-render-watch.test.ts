// linux-macos LMX7.6 — сценарии ждут тишины в следе, а идущий рендер молчит от строки процесса до своего конца. Не увидев
// его, сценарий правит ещё не нарисованный файл, и заплатки, которую он стережёт, не бывает (T-49, T-51, T-141 на Linux).
import { expect, test } from "bun:test"

import { createRenderWatch } from "../uitest/src/ui-diag-trail.ts"

const line = (aText: string): string => `2026-12-30T16:33:03.338Z server | render ${aText}`

test("рендер идёт от строки процесса до своего конца; прочие строки о нём конца не значат", () => {
  const live = createRenderWatch()
  expect(live([line("начат (обычный) файл=a.gnaural pid=— ms=0")])).toBe(false)
  expect(live([line("процесс pid=26270 попытка=1 вид=полный набор=mix ключ=a.wav файл=a.gnaural"), line("процесс pid=2627 попытка=1 файл=b.gnaural")])).toBe(true)
  expect(live([line("понижен до idle (брошен) файл=a.gnaural pid=26270 ms=11404")])).toBe(true)
  expect(live([line("завершён файл=a.gnaural pid=26270 ms=11871 pcm=mapped:0,copied:0,skipped:0")])).toBe(true)
  expect(live([])).toBe(true)
  expect(live([line("ОБОРВАН брошенный (третий) файл=b.gnaural pid=2627 ms=1344")])).toBe(false)
  expect(live([line("процесс pid=31 попытка=1 файл=a.gnaural"), line("ОСТАНОВЛЕН пользователем файл=a.gnaural pid=31 attempt=1")])).toBe(false)
})
