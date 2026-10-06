// QF4 (F-0069, попутно): ОЖИДАНИЕ СОДЕРЖИМОГО ФАЙЛА, КОТОРОЕ НЕ ДЕРЖИТ ДОКУМЕНТ ОТКРЫТЫМ.
//
// ЗАЧЕМ. Сервер пишет документ атомарно — временный файл и `rename` поверх (запись редактора —
// GnauralCore/server/gnaural-editor-store.ts, заготовка noname — `writeTextFileAtomic` в
// MindWaveCore/server/project-store.ts), а на Windows `rename` поверх файла, открытого кем угодно,
// отказывает EPERM (так выглядит и F-0070). Проба, которая ждёт
// правку `readFile`-ом каждые 200 мс, держит документ открытым ровно в те мгновения, когда редактор
// его переписывает, — измерительный прибор ломает измеряемую запись. Замерено на NP6.4 (np64, по 150
// сбросов на режим): без читателя — 0 отказов; `readFile` в непрерывном цикле — 93; `stat` в
// непрерывном цикле (43 962 опроса) — 0. Приём оттуда — `waitFileContent` в
// scenario-np33-project-new.ts: опрашиваются МЕТАДАННЫЕ, содержимое читается только при смене.
//
// ЧТО ДОБАВЛЕНО К ПРИЁМУ NP6.4. Чтение — только когда файл СТАБИЛЕН: его метка (mtime/size) совпала
// на двух опросах подряд (последние ~100 мс файл не менялся), и эту метку проба ещё не читала. Тишина
// НЕ обещает, что следующий `rename` не придёт в то самое мгновение, — защиты от попадания она не
// даёт; выигрыш в другом: открытий становится столько, сколько версий, а не пять в секунду. Отсюда же
// второе отличие: файл, который УЖЕ совпадает с ожиданием и меняться не будет, читается сразу после
// первого тихого опроса, а не дожидается срока, — у np33 этот случай доживал до дочитывания по сроку,
// здесь он стоит ~100 мс.
//
// Чтение одно на версию файла В ПРЕДЕЛАХ ОДНОГО ожидания: сколько бы ни шёл срок, документ
// открывается столько раз, сколько у него было версий, плюс одно дочитывание по сроку — и то только
// если последняя версия не читалась. Между вызовами версии не запоминаются.
import { readFile, stat } from "node:fs/promises"

/** Шаг опроса метаданных. `stat` документа не открывает — его частота записи не мешает. */
const POLL_MS = 100

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

/** Метка версии файла по метаданным, без открытия на чтение. */
export async function fileMark(aPath: string): Promise<string> {
  const info = await stat(aPath).catch(() => null)
  return info === null ? "нет файла" : `${info.mtimeMs}/${info.size}`
}

/**
 * Дождаться, пока содержимое файла удовлетворит `aMatches`, и вернуть его. По сроку возвращается
 * то, что в файле оказалось, — вызывающему нужно назвать, ЧТО он увидел, иначе отказ нечем
 * объяснить. Нет файла — `null` (и `aMatches(null)` решает, годится ли это).
 */
export async function waitFileContent(
  aPath: string,
  aMatches: (aContent: string | null) => boolean,
  aTimeoutMs: number,
): Promise<string | null> {
  const deadline = Date.now() + aTimeoutMs
  let readMark: string | null = null
  let content: string | null = null
  let previous = await fileMark(aPath)
  for (;;) {
    await sleep(POLL_MS)
    const current = await fileMark(aPath)
    if (current === previous && current !== readMark) {
      readMark = current
      content = await readFile(aPath, "utf8").catch(() => null)
      if (aMatches(content)) return content
    }
    previous = current
    if (Date.now() >= deadline) break
  }

  // Срок вышел. Операция к этому моменту давно кончилась (или не наступит) — дочитываем, только если
  // последняя версия ещё не читалась.
  if ((await fileMark(aPath)) !== readMark) content = await readFile(aPath, "utf8").catch(() => null)
  return content
}

/** Прочитать файл один раз — но только в тихий момент, когда он не переписывается. */
export async function readFileWhenStable(aPath: string, aTimeoutMs = 5_000): Promise<string | null> {
  return waitFileContent(aPath, () => true, aTimeoutMs)
}
