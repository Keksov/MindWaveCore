// GCY3.6 (план gnauralcity, GCY-D25, GCY-D24; замок L4): АРХИВ СЕАНСОВ MINDWAVE ЗАПИСЫВАЕТ ЗАГРУЖЕННОЕ
// РАСПИСАНИЕ. До GCY3.6 это были первые строки обработчика событий сессии в `server.ts` (редакция 45b7899,
// `:1926-1931`) и функция `rewriteGnauralXml` (`:1894-1921`); сессия уехала в серверный модуль
// GnauralCore, а запись в архив — дело хоста, поэтому она стала ПОДПИСКОЙ на публичное событие модуля
// `onScheduleLoaded`. Тексты перенесены ДОСЛОВНО (GCY-D12). Модуль зовёт подписчиков синхронно, первым
// делом обработки события и без try/catch — там же и так же, где стояли эти строки.
//
// Что пишется: строка сеанса архива получает расписание и время его загрузки (колонки
// `audio_schedule_json`/`audio_schedule_started_at_ms`), а если сеанс идёт — ещё и содержимое файла
// (`audio_file_content`), из которого replay потом играет звук (`log-replay.ts`). У PCM-голосов в
// `<description>` подставляется путь к wav, разрешённый движком (`rewriteGnauralXml`).
//
// `rewriteGnauralXml` знает формат `.gnaural` — кандидат на вынос в компонент позже; сейчас им пользуется
// только архив MindWave (решение супервизора GCY3.6: минимум изменений).

import { XMLParser, XMLBuilder } from "fast-xml-parser"

import type { GnauralServerApi } from "../../GnauralCore/server"
import type { AudioScheduleLoadedEvent, GnauralScheduleData } from "../../GnauralCore/server/protocol"
import type { LogArchiveStore } from "./log-db"

export const rewriteGnauralXml = (xmlContent: string, schedule: GnauralScheduleData): string => {
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      isArray: (name) => name === "voice",
    })
    const doc = parser.parse(xmlContent) as Record<string, unknown>
    const root = doc["gnaural"] as Record<string, unknown> | undefined
    if (root == null) return xmlContent

    const voices = root["voice"] as unknown[] | undefined
    if (!Array.isArray(voices)) return xmlContent

    for (let i = 0; i < voices.length; i++) {
      const xmlVoice = voices[i] as Record<string, unknown>
      const schedVoice = schedule.voices[i]
      if (schedVoice == null) continue
      if (schedVoice.typeIndex === 2 && schedVoice.audioFilePath !== "") {
        xmlVoice["description"] = schedVoice.audioFilePath
      }
    }

    const builder = new XMLBuilder({ ignoreAttributes: false })
    return builder.build(doc) as string
  } catch {
    return xmlContent
  }
}

/** Две ручки архива, которыми пишется загруженное расписание. */
export type ArchiveScheduleSink = Pick<LogArchiveStore, "noteAudioScheduleLoaded" | "noteAudioScheduleContent">

/** Записать загруженное движком расписание в архив (до GCY3.6 — первые строки `onEvent` сессии). */
export const noteLoadedScheduleInArchive = (archiveStore: ArchiveScheduleSink, aEvent: AudioScheduleLoadedEvent): void => {
  const logSessionId = archiveStore.noteAudioScheduleLoaded(aEvent.schedule, aEvent.loadedAtMs ?? null)
  if (logSessionId !== null) {
    void Bun.file(aEvent.filePath).text().then((xmlContent) => {
      archiveStore.noteAudioScheduleContent(logSessionId, rewriteGnauralXml(xmlContent, aEvent.schedule))
    }).catch(() => undefined)
  }
}

/** Подписать архив на загрузку расписания в модуле GnauralCore. Возвращает отписку. */
export const subscribeArchiveToScheduleLoads = (
  aApi: Pick<GnauralServerApi, "onScheduleLoaded">,
  aArchiveStore: ArchiveScheduleSink,
): (() => void) => aApi.onScheduleLoaded((aEvent) => noteLoadedScheduleInArchive(aArchiveStore, aEvent))
