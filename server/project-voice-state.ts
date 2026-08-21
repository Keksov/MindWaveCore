// voice-state-in-dump VSD2.1 (F-0037, инвариант QA-I44; форма починки выбрана владельцем:
// «На сервере, в дампе»). ЧИСТАЯ половина правила «воля проекта видна ровно так же, как слышна».
//
// `mute`, `hidden` и `color` — данные ПРОЕКТА, а не файла: они живут в секции `voiceState`, а
// собственные теги файла (`voice_mute`, `mindwave_hidden`, `mindwave_color`) после миграции устарели
// по построению (PR2.4, требование владельца 9). Значит дамп расписания, который читает интерфейс,
// обязан нести волю проекта — и подмешиваться она должна там же, где её уже подмешивает рендер.
//
// ЗАЧЕМ ОТДЕЛЬНЫЙ МОДУЛЬ. Решение VSD-D6: дамп и рендер обязаны читать секцию ОДИНАКОВО, и общий
// источник предпочтительнее двух согласованных. Здесь правило записано ОДИН раз: `parseVoiceStates`
// говорит, что в секции считается записью, `voiceMuteMapFrom` — что из неё видит рендер,
// `applyVoiceStateToDump` — что видит интерфейс. `server.ts` держит только ввод-вывод (открыть
// проект, прочитать секцию) и зовёт эти три. Прямой урок F-0036/QA-I43: находка родилась ровно из
// второй реализации, не знавшей правила.
//
// ТРАКТОВКА ОТСУТСТВУЮЩЕГО ПОЛЯ — часть правила, а не деталь: поля, которого в записи нет, всё равно
// что нет и записи, и значение берётся ИЗ ФАЙЛА. Так голос, добавленный в файл позже секции, не
// проваливается в пустоту. Ровно этой трактовке следовал клиентский `mergeVoiceStateIntoSchedule`,
// с которого правило и переехало сюда.

/** Запись секции `voiceState` для одного голоса. Поля намеренно `unknown`: секция — пользовательский
 *  JSON из проектного хранилища, и решать, что считается значением, — дело правил ниже. */
export interface ProjectVoiceState {
  readonly color?: unknown
  readonly hidden?: unknown
  readonly muted?: unknown
}

/**
 * Разбор секции: `{ "<voiceId>": { color?, hidden?, muted? } }` -> карта по id голоса.
 *
 * Всё, что не похоже на запись (не объект, нецелый ключ), молча отбрасывается: секция могла быть
 * записана прошлой версией или испорчена руками, и отказ отдавать расписание из-за одного мусорного
 * ключа был бы хуже самой находки.
 */
export function parseVoiceStates(aSection: unknown): Map<number, ProjectVoiceState> {
  const states = new Map<number, ProjectVoiceState>()
  if (aSection === null || typeof aSection !== "object" || Array.isArray(aSection)) {
    return states
  }

  for (const [key, value] of Object.entries(aSection as Record<string, unknown>)) {
    const voiceId = Number(key)
    if (!Number.isInteger(voiceId) || value === null || typeof value !== "object" || Array.isArray(value)) {
      continue
    }
    states.set(voiceId, value as ProjectVoiceState)
  }

  return states
}

/**
 * Проекция секции, на которую смотрит РЕНДЕР (`renderGnauralSpectrogramWav` и путь спектра).
 * Семантика ровно та, что была у `projectVoiceMuteMap` до VSD2.1: в карту попадает только БУЛЕВ
 * `muted`, всё остальное значит «решает файл». Менять её здесь нельзя — она входит в ключ кэша
 * рендера через `voiceMuteFingerprint`.
 */
export function voiceMuteMapFrom(aStates: ReadonlyMap<number, ProjectVoiceState>): Map<number, boolean> {
  const muteMap = new Map<number, boolean>()
  for (const [voiceId, state] of aStates) {
    if (typeof state.muted === "boolean") {
      muteMap.set(voiceId, state.muted)
    }
  }
  return muteMap
}

/**
 * Подмешивание в дамп: то, что видит ИНТЕРФЕЙС. Дамп приходит из `Gnaural.exe --dump-schedule`
 * разобранным JSON-ом, то есть `unknown`, — поэтому каждый шаг сначала спрашивает про форму и при
 * первом же несовпадении отдаёт вход как есть. Дамп, который сервер не понял, обязан доехать до
 * клиента неизменным: молча уронить расписание хуже, чем показать его без воли проекта.
 */
export function applyVoiceStateToDump(aDump: unknown, aStates: ReadonlyMap<number, ProjectVoiceState>): unknown {
  if (aStates.size === 0 || aDump === null || typeof aDump !== "object" || Array.isArray(aDump)) {
    return aDump
  }

  const dump = aDump as Record<string, unknown>
  const voices = dump.voices
  if (!Array.isArray(voices)) {
    return aDump
  }

  let touched = false
  const merged = voices.map((aVoice: unknown) => {
    if (aVoice === null || typeof aVoice !== "object" || Array.isArray(aVoice)) {
      return aVoice
    }
    const voice = aVoice as Record<string, unknown>
    const state = typeof voice.id === "number" ? aStates.get(voice.id) : undefined
    if (state === undefined) {
      return aVoice
    }
    touched = true
    return {
      ...voice,
      color: state.color !== undefined ? state.color : voice.color,
      hidden: typeof state.hidden === "boolean" ? state.hidden : voice.hidden,
      muted: typeof state.muted === "boolean" ? state.muted : voice.muted,
    }
  })

  return touched ? { ...dump, voices: merged } : aDump
}
