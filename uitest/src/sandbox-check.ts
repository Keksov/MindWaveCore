// UF1.2 verify: песочница реально изолирует. Проверяем: (1) var/ создаётся в песочнице;
// (2) запись .gnaural ВНЕ fence отклоняется 403 и файл не тронут; (3) запись внутри fence работает.
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { startSandboxServer } from "./sandbox.ts"

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) {
    failures += 1
  }
}

const sandbox = await startSandboxServer()
try {
  // (1) runtime var в песочнице
  check("runtime var в песочнице", existsSync(join(sandbox.runtimeDir, "var")), sandbox.runtimeDir)

  // (2) файл вне fence: сервер должен ответить 403 и не трогать файл
  const outsideDir = join(tmpdir(), "mindwave-uitest", "outside-fence")
  await mkdir(outsideDir, { recursive: true })
  const outsidePath = join(outsideDir, "outside.gnaural")
  const originalContent = "<gnaural>original-outside</gnaural>"
  await writeFile(outsidePath, originalContent)
  const rejected = await fetch(`${sandbox.baseUrl}/api/audio/editor/save`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: outsidePath, content: "<gnaural>MUTATED</gnaural>", expectedModifiedAtMs: 0 }),
  })
  check("save вне fence отклонён (403)", rejected.status === 403, `status=${rejected.status}`)
  check("файл вне fence не изменён", (await readFile(outsidePath, "utf8")) === originalContent)

  // (2b) load вне fence тоже закрыт
  const loadOutside = await fetch(`${sandbox.baseUrl}/api/audio/editor?path=${encodeURIComponent(outsidePath)}`)
  check("load вне fence отклонён (403)", loadOutside.status === 403, `status=${loadOutside.status}`)

  // (3) фикстура внутри fence: load -> save тем же содержимым проходит
  const fixture = sandbox.fixturePaths[0]
  check("фикстуры скопированы", fixture !== undefined, String(sandbox.fixturePaths.length))
  if (fixture !== undefined) {
    const loaded = await fetch(`${sandbox.baseUrl}/api/audio/editor?path=${encodeURIComponent(fixture)}`)
    check("load фикстуры внутри fence (200)", loaded.status === 200, `status=${loaded.status}`)
    if (loaded.status === 200) {
      const document = (await loaded.json()) as { content: string; modifiedAtMs: number }
      const saved = await fetch(`${sandbox.baseUrl}/api/audio/editor/save`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: fixture, content: document.content, expectedModifiedAtMs: document.modifiedAtMs }),
      })
      check("save внутри fence (200)", saved.status === 200, `status=${saved.status}`)
    }
  }
} finally {
  await sandbox.stop()
}

console.log(failures === 0 ? "sandbox-check: OK" : `sandbox-check: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
