// Перенос точки отсчёта корпуса на состояние, которое лежит в нём СЕЙЧАС.
//
// Зачем это вообще есть. Откат корпуса сверяет файл с `gnauralSha256` из `initial-meta.json`, и
// расхождение объявляет находкой — правильно: обычно это и есть находка. Но состояние может уехать
// БЕЗВОЗВРАТНО, и тогда каждый следующий прогон будет докладывать одно и то же расхождение, пока
// точку отсчёта не перенесут. Так вышло 2026-08-12: T-22 удаляет проект по построению (F-0013),
// попал в профиль без изоляции, унёс накопленную дистанцию и оставил файл вне посева; копии посева
// не нашлось ни в артефактах, ни в песочницах, а исходный файл владельца с тех пор заменён им из
// архива и отличается (80994 байта против посевных 63745).
//
// Чем это НЕ является. Это не `corpus-seed --reseed`: файлы, журнал, тень и кэши (3.6 ГБ) остаются
// на месте, переписываются только `gnauralSha256`/`gnauralBytes` и запись о переносе. Владелец
// выбрал этот путь сознательно (2026-08-12, «Бери второй вариант»): дистанция стартует заново в
// любом случае, а час пересчёта кэшей ничего не покупает.
//
// Почему с ключами и причиной. Перенос точки отсчёта — способ УЗАКОНИТЬ расхождение, то есть ровно
// то, чем нельзя подчищать находки. Без `--yes` и `--reason=…` скрипт ничего не делает.
//
// Запуск: node src/corpus-rebaseline.ts --yes --reason="почему переносим"
import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"

import { checkScheduleInvariant } from "./schedule-invariant.ts"
import { corpusGnauralPath, corpusMetaPath, readCorpusMeta, type CorpusMeta } from "./corpus-seed.ts"

const arg = (aName: string): string | undefined =>
  process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))?.split("=").slice(1).join("=")

const reason = arg("reason")
const confirmed = process.argv.includes("--yes")

const meta = await readCorpusMeta()
const gnauralPath = await corpusGnauralPath()
const buf = await readFile(gnauralPath)
const sha = createHash("sha256").update(buf).digest("hex")

console.log(`[rebaseline] файл корпуса : ${gnauralPath}`)
console.log(`[rebaseline] прежний посев: ${meta.gnauralSha256.slice(0, 12)}… (${meta.gnauralBytes} байт)`)
console.log(`[rebaseline] текущий файл : ${sha.slice(0, 12)}… (${buf.byteLength} байт)`)

if (sha === meta.gnauralSha256) {
  console.log("[rebaseline] переносить нечего: файл уже равен точке отсчёта")
  process.exit(0)
}
if (!confirmed || reason === undefined || reason.trim().length < 10) {
  console.error("[rebaseline] нужны --yes и --reason=… (не короче 10 символов): перенос узаконивает расхождение с посевом")
  process.exit(2)
}

// Точкой отсчёта не может стать сломанное расписание: дальше по ней сверяются ВСЕ прогоны.
const violations = await checkScheduleInvariant(gnauralPath)
if (violations.length > 0) {
  console.error(`[rebaseline] файл нарушает QA-I14 — точкой отсчёта он стать не может:\n${violations.map((aV) => aV.message).join("\n")}`)
  process.exit(1)
}

const files = meta.files.map((aFile) =>
  aFile.name === meta.gnauralName ? { name: aFile.name, bytes: buf.byteLength } : aFile,
)
const next: CorpusMeta = {
  ...meta,
  gnauralSha256: sha,
  gnauralBytes: buf.byteLength,
  files,
  rebaselinedAt: new Date().toISOString(),
  rebaselineReason: reason,
}
await writeFile(corpusMetaPath, `${JSON.stringify(next, null, 2)}\n`)
console.log(`[rebaseline] точка отсчёта перенесена; QA-I14 на ней чисто, причина записана в ${corpusMetaPath}`)
