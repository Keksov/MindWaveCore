// T-102 — замок QA-I63 / F-0058: откат корпуса восстанавливает персист настроек проекта из посева.
//
// Что воспроизводит. До CP2.1 откат возвращал только файл расписания и курсор журнала, а
// `project.scp.json` (раскладка дорожек, окно времени) переживал сценарии и становился скрытым
// входом следующего: `curvesHidden:true` на дорожке голоса 0 красил одиночный T-11, шесть красных
// R-2026-09-06-01 не воспроизводились в изоляции. Замок портит персист ровно так же и гоняет
// НАСТОЯЩИЙ `corpus-rollback.ts` подпроцессом (CP-D7): не переписанную копию его логики, а тот
// скрипт, который раннер зовёт после каждого теста.
//
// Что проверяет. (1) откат сошёлся (exit 0); (2) он УВИДЕЛ отраву — в его строке метрик
// persistDrift называет отравленные секции (иначе зелёный мог бы прийти от неудавшейся отравы);
// (3) после отката каждый посеянный проект равен посеву по секциям и байт в байт; (4) расписание
// равно посеву; (5) журнал и тень не тронуты — откат хирургический (CP-D4).
//
// Красный до починки доказан на corpus-rollback.ts от 64e53c7 (до CP2.1): отрава остаётся, (3) падает.
//
// Запуск: node src/scenario-corpus-persist-rollback.ts   (корпус обязателен: HK_SANDBOX_DIR не нужен,
// откат сам работает над corpus/forest)
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import {
  corpusDir,
  corpusGnauralPath,
  listCorpusProjects,
  persistSectionDiff,
  persistSeedDir,
  PROJECT_FILE_NAME,
  readCorpusMeta,
  writeProjectPersist,
  type ProjectPersistFile,
} from "./corpus-seed.ts"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const sha256 = (aBuf: Uint8Array): string => createHash("sha256").update(aBuf).digest("hex")

const checks: { name: string; ok: boolean; detail: string }[] = []
const check = (aName: string, aOk: boolean, aDetail: string): void => {
  checks.push({ name: aName, ok: aOk, detail: aDetail })
  console.log(`  ${aOk ? "OK  " : "FAIL"} ${aName}: ${aDetail}`)
}

/** Размеры того, что откат трогать не должен: тень + все файлы undo-log/. */
async function journalFootprint(aProjectDir: string): Promise<string> {
  const shadow = await stat(join(aProjectDir, "schedule-shadow.json")).then((aS) => aS.size, () => 0)
  const undoDir = join(aProjectDir, "undo-log")
  const files = (await readdir(undoDir).catch(() => [] as string[])).sort()
  const sizes: string[] = []
  for (const file of files) sizes.push(`${file}=${await stat(join(undoDir, file)).then((aS) => aS.size, () => 0)}`)
  return `shadow=${shadow} ${sizes.join(" ")}`
}

const meta = await readCorpusMeta()
if (meta.persist === undefined) {
  console.error("[T-102] в initial-meta.json нет посева персиста — замок проверять нечем (corpus-seed-persist.ts)")
  process.exit(1)
}
const seed = meta.persist
const gnauralPath = await corpusGnauralPath()
const projects = await listCorpusProjects()
const forest = projects.find((aP) => resolve(aP.data.source?.path ?? "") .toLowerCase() === resolve(gnauralPath).toLowerCase())
if (forest === undefined || seed.projects[forest.folder] === undefined) {
  console.error(`[T-102] проект посевного расписания не найден среди посеянных: ${gnauralPath}`)
  process.exit(1)
}

// 1. Отрава — та же, что нашлась на корпусе 2026-09-06: дорожка голоса 0 свёрнута и без кривых,
// окно времени сдвинуто. Сервер не запущен — файл пишется напрямую, как это сделал бы сценарий
// через PUT секции.
const poisoned: ProjectPersistFile = {
  ...forest.data,
  sections: {
    ...forest.data.sections,
    gtrackLanes: [
      { id: 1, voiceIds: [0], mode: "base", modes: ["base"], hidden: false, soloMode: "off", soloInline: false, beatBand: false, balanceBand: false, folded: true, soloWaveHidden: false, soloSpectrumHidden: false, curvesHidden: true },
    ],
    viewTracks: { time: { startSec: 100, endSec: 200 }, freq: null },
  },
}
await writeProjectPersist(forest.filePath, poisoned)
const footprintBefore = await journalFootprint(forest.dir)

// 1б. Литтер F-0061 (CP4.2): чужой .gnaural в корне files/ — он стал бы fixturePaths[0] у следующего
// сценария — и проект от него в projects/. Оба обязаны исчезнуть после отката.
const strayGnaural = join(corpusDir, "files", "stray-t102.gnaural")
await writeFile(strayGnaural, "<gnaural><voicecount>0</voicecount></gnaural>\n")
const strayProjectDir = join(corpusDir, "localappdata", "KKSoundCore", "projects", "stray-t102-deadbeef")
await mkdir(strayProjectDir, { recursive: true })
await writeFile(join(strayProjectDir, PROJECT_FILE_NAME), `${JSON.stringify({ schemaVersion: 1, kind: "SoundCoreProject", source: { path: strayGnaural }, createdAt: "2026-09-07T00:00:00.000Z", updatedAt: "2026-09-07T00:00:00.000Z", sections: {} }, null, 2)}\n`)
check("литтер подброшен", existsSync(strayGnaural) && existsSync(join(strayProjectDir, PROJECT_FILE_NAME)), `${strayGnaural}; ${strayProjectDir}`)
const seedForest = JSON.parse(await readFile(join(persistSeedDir, forest.folder, PROJECT_FILE_NAME), "utf8")) as ProjectPersistFile
const poisonDiff = persistSectionDiff(seedForest.sections, poisoned.sections)
check("отрава легла", poisonDiff.length > 0, `дрейф до отката [${poisonDiff.join(", ")}]`)

// 2. Настоящий откат подпроцессом.
const metricsPath = join(corpusDir, "metrics.jsonl")
const metricsBefore = await stat(metricsPath).then((aS) => aS.size, () => 0)
const rollbackExit = await new Promise<number>((aResolve) => {
  const child = spawn("node", ["src/corpus-rollback.ts", "--label=T-102"], { cwd: uitestDir, env: { ...process.env }, stdio: ["ignore", "pipe", "pipe"] })
  const tail: string[] = []
  const onChunk = (aBuf: Buffer): void => {
    for (const line of aBuf.toString("utf8").split("\n")) if (line.includes("[rollback]")) tail.push(line)
  }
  child.stdout.on("data", onChunk)
  child.stderr.on("data", onChunk)
  child.on("exit", (aCode) => {
    for (const line of tail.slice(-6)) console.log(`    | ${line.slice(0, 220)}`)
    aResolve(aCode ?? 1)
  })
})
check("откат сошёлся", rollbackExit === 0, `exit=${rollbackExit}`)

// 3. Откат ВИДЕЛ отраву: его строка метрик называет отравленные секции.
const metricsTail = (await readFile(metricsPath, "utf8")).slice(metricsBefore).split("\n").filter((aL) => aL.trim() !== "")
const line = metricsTail.map((aL) => JSON.parse(aL) as { label: string | null; persistDrift?: Record<string, string[]> }).find((aJ) => aJ.label === "T-102")
const seenDrift = line?.persistDrift?.[forest.folder] ?? []
check("откат назвал дрейф", seenDrift.includes("gtrackLanes") && seenDrift.includes("viewTracks"), `persistDrift[${forest.folder}] = [${seenDrift.join(", ")}]`)

// 4. Каждый посеянный проект после отката равен посеву ПО СЕКЦИЯМ (CP-D5: `updatedAt` файла
// меняется при каждой записи, и проект, который сценарий открыл, не тронув раскладку, законно
// отличается байтами — откат его не переписывает). Отравленный проект откат ВОССТАНАВЛИВАЛ, а
// восстановление идёт посевным файлом — значит, у него совпасть обязан и sha256.
for (const project of await listCorpusProjects()) {
  const seeded = seed.projects[project.folder]
  if (seeded === undefined) continue
  const seedData = JSON.parse(await readFile(join(persistSeedDir, project.folder, PROJECT_FILE_NAME), "utf8")) as ProjectPersistFile
  const diff = persistSectionDiff(seedData.sections, project.data.sections)
  const sha = sha256(await readFile(project.filePath))
  const mustBeByteEqual = project.folder === forest.folder
  const ok = diff.length === 0 && (!mustBeByteEqual || sha === seeded.sha256)
  check(`персист ${project.folder} = посев`, ok, `дрейф после отката [${diff.join(", ")}], sha ${sha.slice(0, 12)} vs посев ${seeded.sha256.slice(0, 12)}${mustBeByteEqual ? " (восстановлен — обязан совпасть)" : " (секции равны — байты не обязаны)"}`)
}

// 5. Расписание равно посеву, журнал и тень не тронуты.
const gnauralSha = sha256(await readFile(gnauralPath))
check("расписание = посев", gnauralSha === meta.gnauralSha256, `${gnauralSha.slice(0, 12)} vs ${meta.gnauralSha256.slice(0, 12)}`)
const footprintAfter = await journalFootprint(forest.dir)
check("журнал и тень не тронуты", footprintBefore === footprintAfter, `${footprintBefore}${footprintBefore === footprintAfter ? "" : ` -> ${footprintAfter}`}`)

// 6. Литтер снят: корень files/ без единого .gnaural (значит fixturePaths[0] — посевной проект),
// чужого проекта нет.
const rootGnaural = (await readdir(join(corpusDir, "files"), { withFileTypes: true })).filter((aE) => aE.isFile() && aE.name.toLowerCase().endsWith(".gnaural")).map((aE) => aE.name)
check("корень files/ чист после отката", rootGnaural.length === 0, `корневые .gnaural: [${rootGnaural.join(", ")}]`)
check("чужой проект снесён", !existsSync(strayProjectDir), strayProjectDir)
// Не оставлять литтер следующему тесту, если откат его не снял — но только после записи провала.
if (rootGnaural.length > 0 || existsSync(strayProjectDir)) {
  await rm(strayGnaural, { force: true })
  await rm(strayProjectDir, { recursive: true, force: true })
}

const failed = checks.filter((aC) => !aC.ok)
console.log(`[T-102] ${failed.length === 0 ? "OK" : "FAIL"}: ${checks.length - failed.length}/${checks.length} проверок`)
if (failed.length > 0) {
  // Не оставлять отраву следующему тесту, если откат её не снял: вернуть посев руками — но ТОЛЬКО
  // после того, как провал записан (замок красный, корпус чистый).
  await writeFile(forest.filePath, await readFile(join(persistSeedDir, forest.folder, PROJECT_FILE_NAME)))
  process.exit(1)
}
