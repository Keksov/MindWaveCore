// project-temp-files PTF2.1 — проверка того, что владелец увидит глазами: в папке рядом с .gnaural
// не должно появляться служебных файлов, а рабочие копии должны рождаться в <папка проекта>/tmp.
//
// Копии живут доли секунды и удаляются в finally, поэтому считать их постфактум бессмысленно —
// пробник СЛУШАЕТ обе папки во время настоящего прогона UI (открытие файла + правка = рендеры).
//
// Запуск: node src/probe-temp-location.ts
import { watch } from "node:fs"
import { readdir } from "node:fs/promises"
import { dirname, join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"

const TEMP_SHAPE = /^\.(solo|solor|sl|slr|pm)-\d+-[0-9a-f-]{36}\.gnaural$/i

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const fixture = await corpusGnauralPath()
const sourceDir = dirname(fixture)
const projectsRoot = join(corpusDir, "localappdata", "KKSoundCore", "projects")

const seen = { source: new Set<string>(), project: new Set<string>() }
const watchers: ReturnType<typeof watch>[] = []
const watchDir = (aDir: string, aBucket: Set<string>): void => {
  try {
    watchers.push(watch(aDir, (unused, aName) => {
      if (typeof aName === "string" && TEMP_SHAPE.test(aName)) aBucket.add(aName)
    }))
  } catch {
    // папки может ещё не быть — она появится по ходу прогона, её мы дочитаем в конце
  }
}
watchDir(sourceDir, seen.source)
for (const entry of await readdir(projectsRoot).catch(() => [] as string[])) {
  watchDir(join(projectsRoot, entry, "tmp"), seen.project)
}

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 880 } })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(15_000)

  // Папка проекта могла появиться только сейчас — досматриваем её.
  for (const entry of await readdir(projectsRoot).catch(() => [] as string[])) {
    watchDir(join(projectsRoot, entry, "tmp"), seen.project)
  }

  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:1"] input').first()
  await cell.waitFor({ timeout: 20_000 })
  await cell.fill("287")
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.waitForTimeout(15_000)
} finally {
  for (const w of watchers) w.close()
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const leftovers = (await readdir(sourceDir).catch(() => [] as string[])).filter((aName) => TEMP_SHAPE.test(aName))
console.log(`рядом с исходником замечено рабочих копий: ${seen.source.size} ${[...seen.source].join(", ")}`)
console.log(`в папке проекта замечено рабочих копий:    ${seen.project.size} ${[...seen.project].join(", ")}`)
console.log(`осталось лежать рядом с исходником:        ${leftovers.length} ${leftovers.join(", ")}`)
console.log(
  seen.source.size === 0 && seen.project.size > 0 && leftovers.length === 0
    ? "ПРОШЛО: копии рождаются в папке проекта, у владельца рядом с файлом чисто"
    : "НЕ ПРОШЛО: см. числа выше",
)
