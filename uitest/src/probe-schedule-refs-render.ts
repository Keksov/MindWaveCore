// project-temp-files PTF1.1 — проверка НЕСУЩЕЙ ПОСЫЛКИ плана, до всякого переноса.
//
// План стоит на том, что Gnaural принимает абсолютные пути в тех двух ссылках, которые иначе
// резолвит относительно папки расписания (GnauralSchedule.pas: preparse-генератор 337-343, wav
// PCM-голоса 790-806). Если это не так, весь перенос временных копий в папку проекта бессмыслен —
// а ошибка не упадёт, а ЗАЗВУЧИТ ТИШИНОЙ: ненайденный wav просто молчит.
//
// Поэтому проверка сравнивает ЗВУК: рендер копии рядом с исходником (как сегодня) против рендера
// копии в чужой папке с переписанными ссылками. Байт-в-байт совпало — посылка верна.
//
// Запуск: node src/probe-schedule-refs-render.ts
import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { absolutizeScheduleRefs } from "../../../GnauralCore/server/gnaural-schedule-refs.ts"
import { corpusGnauralPath } from "./corpus-seed.ts"

const exePath = join(process.env.MW_GNAURAL_EXE ?? "c:/projects/KKMindWave/GnauralCore/cli/build/x64", "Gnaural.exe")
const sha256 = (aBuf: Uint8Array): string => createHash("sha256").update(aBuf).digest("hex")

const render = async (aInputPath: string, aOutputPath: string): Promise<void> => {
  const child = Bun.spawn([exePath, aInputPath, "-o", aOutputPath], {
    cwd: dirname(exePath),
    stdout: "ignore",
    stderr: "pipe",
  })
  const [stderrText, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited])
  if (exitCode !== 0) throw new Error(`gnaural exit ${exitCode}: ${stderrText.trim()}`)
}

const source = await corpusGnauralPath()
const baseDir = dirname(source)
const original = await readFile(source, "utf8")
// Единственный голос-синтез (type=0) молчания не заметит — берём ПОЛНОЕ расписание с 30 PCM-голосами,
// урезанное по времени, чтобы рендер был секундами, а не минутами.
const short = original.replace(/<totaltime>[\d.]+<\/totaltime>/, "<totaltime>8</totaltime>")

const workDir = await mkdtemp(join(tmpdir(), "ptf-refs-"))
try {
  // A: копия РЯДОМ с исходником — сегодняшнее поведение, эталон.
  const nearPath = join(baseDir, `.ptf-probe-${process.pid}.gnaural`)
  const nearWav = join(workDir, "near.wav")
  await writeFile(nearPath, short)
  await render(nearPath, nearWav)
  await rm(nearPath, { force: true })

  // B: копия в ЧУЖОЙ папке с переписанными ссылками — то, ради чего затеян перенос.
  const awayPath = join(workDir, "away.gnaural")
  const awayWav = join(workDir, "away.wav")
  await writeFile(awayPath, absolutizeScheduleRefs(short, baseDir))
  await render(awayPath, awayWav)

  const [a, b] = await Promise.all([readFile(nearWav), readFile(awayWav)])
  const [sa, sb] = [sha256(a), sha256(b)]
  console.log(`рядом с исходником: ${(await stat(nearWav)).size} байт, sha=${sa.slice(0, 12)}`)
  console.log(`в чужой папке:      ${(await stat(awayWav)).size} байт, sha=${sb.slice(0, 12)}`)
  console.log(sa === sb ? "СОВПАЛО — посылка верна" : "РАЗОШЛОСЬ — переносить нельзя, PCM-голоса потеряны")

  // Контроль на ложноположительный исход: без переписывания ссылок звук ОБЯЗАН отличаться, иначе
  // сравнение ничего не проверяет (проверка, которая проходит сама по себе, — не проверка).
  const rawPath = join(workDir, "raw.gnaural")
  const rawWav = join(workDir, "raw.wav")
  await writeFile(rawPath, short)
  await render(rawPath, rawWav)
  const sr = sha256(await readFile(rawWav))
  console.log(`без переписывания:  ${(await stat(rawWav)).size} байт, sha=${sr.slice(0, 12)} ${sr === sa ? "(!! контроль не сработал)" : "(отличается, как и ожидалось)"}`)
} finally {
  await rm(workDir, { recursive: true, force: true })
}
