// CP1.1 (corpus-persist-seed, F-0058): посев персиста настроек проекта корпуса.
//
// Зачем. Откат корпуса возвращает файл расписания и курсор журнала, но `project.scp.json` проекта
// (раскладка дорожек, вид графиков, окно времени) переживал сценарии и становился скрытым входом
// следующего: шесть красных R-2026-09-06-01 не воспроизводились в изоляции именно поэтому. Этот
// скрипт объявляет «известное состояние» персиста и записывает его как посев.
//
// Как (CP-D3, владелец 2026-09-06). Посев не снимается с накопленного диска — там уже дрейф.
// Из каждого `project.scp.json` снимаются все секции, кроме `voiceState` и `mixExcluded`
// (предпосылки аудио-сценариев), затем проект ОДИН раз открывается в песочнице корпуса, и
// приложение само материализует дефолты: по дорожке на голос, ничего не свёрнуто и не скрыто,
// кривые видимы. Файл после открытия и покоя записи — посев в `seed-persist/<папка>/`, запись о
// нём — блок `persist` в `initial-meta.json`. Журнал, тень и кэши не трогаются (FR-D2).
//
// Почему с ключами (CP-D8). Как и перенос точки отсчёта, посев узаконивает состояние — ровно то,
// чем нельзя подчищать находки. Без `--yes` и `--reason=…` скрипт ничего не делает.
//
// Запуск: node src/corpus-seed-persist.ts --yes --reason="почему сеем" [--headed]
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import {
  corpusDir,
  corpusMetaPath,
  describePersistSections,
  listCorpusProjects,
  PERSIST_KEEP_SECTIONS,
  persistSeedDir,
  PROJECT_FILE_NAME,
  readCorpusMeta,
  writeProjectPersist,
  type CorpusMeta,
  type CorpusPersistSeed,
  type ProjectPersistFile,
} from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"

const arg = (aName: string): string | undefined =>
  process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")

const reason = arg("reason")
const confirmed = process.argv.includes("--yes")
const headed = process.argv.includes("--headed")

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
const sha256 = (aBuf: Uint8Array | string): string => createHash("sha256").update(aBuf).digest("hex")

if (!confirmed || reason === undefined || reason.trim().length < 10) {
  console.error("[seed-persist] нужны --yes и --reason=… (не короче 10 символов): посев объявляет состояние известным")
  process.exit(2)
}

const meta = await readCorpusMeta()
const projects = await listCorpusProjects()
if (projects.length === 0) {
  console.error("[seed-persist] в корпусе нет ни одного проекта с project.scp.json — сеять нечего")
  process.exit(1)
}
if (meta.persist !== undefined) {
  console.log(`[seed-persist] прежний посев от ${meta.persist.seededAt} (${Object.keys(meta.persist.projects).length} проектов) будет заменён`)
}

// 1. Нормализация: снять всё, кроме секций-предпосылок. Сервер не запущен — файл пишется напрямую.
for (const project of projects) {
  const kept: Record<string, unknown> = {}
  const dropped: string[] = []
  for (const [name, value] of Object.entries(project.data.sections)) {
    if (PERSIST_KEEP_SECTIONS.has(name)) kept[name] = value
    else dropped.push(name)
  }
  await writeProjectPersist(project.filePath, { ...project.data, sections: kept })
  console.log(`[seed-persist] ${project.folder}: снято [${dropped.join(", ")}], оставлено [${Object.keys(kept).join(", ")}]`)
}

/**
 * Покой записи: файл не менялся QUIET_MS подряд, но не раньше MIN_MS после открытия (первые записи
 * приходят пачкой с дебаунсом), не дольше DEADLINE_MS. Возвращает, сколько ждали и что записалось.
 */
const MIN_MS = 4_000
const QUIET_MS = 3_000
const DEADLINE_MS = 45_000
async function waitForQuiet(aFilePath: string): Promise<{ ms: number; sections: string[] }> {
  const startedAt = Date.now()
  let last = await readFile(aFilePath, "utf8")
  let lastChangeAt = startedAt
  while (Date.now() - startedAt < DEADLINE_MS) {
    await sleep(500)
    const now = await readFile(aFilePath, "utf8")
    if (now !== last) {
      last = now
      lastChangeAt = Date.now()
    }
    const elapsed = Date.now() - startedAt
    if (elapsed >= MIN_MS && Date.now() - lastChangeAt >= QUIET_MS) break
  }
  const data = JSON.parse(last) as ProjectPersistFile
  return { ms: Date.now() - startedAt, sections: Object.keys(data.sections).sort() }
}

// 2. Одно открытие каждого проекта настоящим клиентом: дефолты материализует само приложение.
{
  const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
  const browser = await chromium.launch({ headless: !headed })
  try {
    for (const project of projects) {
      const sourcePath = project.data.source?.path
      if (sourcePath === undefined) {
        console.log(`[seed-persist] ${project.folder}: в файле нет source.path — открыть нечем, посев без открытия`)
        continue
      }
      const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
      page.on("pageerror", (aError) => console.log(`[seed-persist][pageerror] ${String(aError)}`))
      await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
      await page.waitForTimeout(1000)
      await preloadFixture(page, sourcePath)
      const quiet = await waitForQuiet(project.filePath)
      console.log(`[seed-persist] ${project.folder}: покой записи через ${quiet.ms} мс, секции [${quiet.sections.join(", ")}]`)
      await page.close()
    }
    // Хвостовые PUT после закрытия страницы — дать долететь, снимок делается после остановки.
    await sleep(1_500)
  } finally {
    await browser.close().catch(() => undefined)
    await sandbox.stop()
  }
}

// 3. Снимок и запись посева.
const seeded: Record<string, { sha256: string; sections: string[] }> = {}
for (const project of projects) {
  const raw = await readFile(project.filePath)
  const dir = join(persistSeedDir, project.folder)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, PROJECT_FILE_NAME), raw)
  const data = JSON.parse(raw.toString("utf8")) as ProjectPersistFile
  seeded[project.folder] = { sha256: sha256(raw), sections: Object.keys(data.sections).sort() }
  console.log(`[seed-persist] посев ${project.folder}: ${describePersistSections(data.sections)}`)
}
const persist: CorpusPersistSeed = { seededAt: new Date().toISOString(), reason, projects: seeded }
const next: CorpusMeta = { ...meta, persist }
await writeFile(corpusMetaPath, `${JSON.stringify(next, null, 2)}\n`)
console.log(`[seed-persist] посев персиста записан: ${Object.keys(seeded).length} проектов, ${persistSeedDir}; причина — в ${corpusMetaPath}`)
