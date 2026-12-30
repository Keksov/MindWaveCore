// linux-macos LMX7.7 — на маке Ctrl+A в поле — «в начало строки», а щелчок с Ctrl — контекстное меню; там жест владельца — ⌘
// (LMX-D16). Сценарий зовёт клавишу именем Playwright «ControlOrMeta»: под Windows и Linux это тот же Ctrl.
import { expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const SRC = join(import.meta.dir, "..", "uitest", "src")

test("сценарии не нажимают Ctrl по имени", () => {
  const guilty = readdirSync(SRC).filter((aFile) => aFile.endsWith(".ts") && /(["'`])Control(?:\+[^"'`]*)?\1/u.test(readFileSync(join(SRC, aFile), "utf8")))
  expect(guilty).toEqual([])
})
