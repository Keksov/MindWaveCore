// new-project NP2.1 (NP-D2, NP-D16) — заготовка проекта noname: форма умолчаний нового проекта и
// документ `.gnaural`, который из них собирается.
//
// Умолчания живут в клиентских Настройках (NP-D16), и сервер их НЕ ЗНАЕТ: здесь нет ни одной
// константы длительности, частоты или громкости — клиент присылает их в теле запроса, этот модуль
// только проверяет форму и подставляет присланное. Вторая копия тех же чисел на сервере и есть тот
// самый второй источник, ради которого NP-D16 написано; отсутствующее поле поэтому не «берётся по
// умолчанию», а отвергается.
//
// Блок `<voice>` собирает serializeVoiceBlock из GnauralCore — тот же код, которым редактор пишет
// в файл только что созданный голос (NP1.3). Порядок тегов внутри голоса, форма `<entries>` для
// двух точек при cyclic=false (JF-D16: у последней точки свой терминальный entry нулевой
// длительности) и правило одной точки (NP-D21) живут там; своя копия здесь разошлась бы с ними
// молча — ровно в тот день, когда порядок тегов поменяют.
//
// Импорт из `GnauralCore/ui/composables` законен и в серверном коде: цепочка gtrack-xml ->
// gtrack-model -> perf-log чистая (ни Vue, ни DOM — единственное обращение к `document` в
// perf-log.visibilityInfo само себя проверяет, а модульный PerformanceObserver стоит за выключенным
// PERF_LOG_ENABLED), и version-log-conformance.test.ts уже поднимает по ней настоящий GTrackModel.
//
// Модуль намеренно НЕ импортирует project-store (это был бы цикл: стор импортирует его): проверка
// возвращает СООБЩЕНИЕ, а в ProjectStoreError(400, …) его заворачивает сам стор. Побочная выгода —
// NP2.5, которому те же умолчания нужны для `--fallback-duration`, переиспользует NewProjectDefaults
// и checkNewProjectDefaults, не таща за собой хранилище проектов.

import type { GTrackVoice } from "../../GnauralCore/ui/composables/gtrack-model"
import { serializeVoiceBlock } from "../../GnauralCore/ui/composables/gtrack-xml"
import { VOICE_TYPES } from "../../GnauralCore/ui/composables/voice-types"

/**
 * NP-D16: «Умолчания нового проекта» из Настроек — ОДИН объект, который клиент шлёт и в
 * `create-default`/`reset-default`, и (NP2.5) в ручку хранения умолчаний для `--fallback-duration`.
 * Поля названы так, как их видит файл, чтобы между Настройками и XML не было переводчика.
 */
export interface NewProjectDefaults {
  /** Длительность расписания, секунды (> 0). Время ВТОРОЙ точки голоса; первая всегда в нуле. */
  readonly durationSec: number
  /** Базовая частота, Гц — атрибут `basefreq`. */
  readonly baseFreq: number
  /** Частота биений, Гц, ПОЛНАЯ — ровно то, что лежит в атрибуте `beatfreq` и что показывает
   *  редактор («Beat freq»). Модель хранит половину: beatFreqHalf = beatFreq / 2
   *  (gtrack-model.pointBeatFreq — обратное ей удвоение). Деление и умножение на 2 в IEEE754
   *  точны, так что присланное число доезжает до файла без потери. */
  readonly beatFreq: number
  /** Громкость левого канала точки, 0..1 — `volume_left`. */
  readonly volL: number
  /** Громкость правого канала точки, 0..1 — `volume_right`. */
  readonly volR: number
  /** Тип голоса — НОМЕР из таблицы движка (VOICE_TYPES, NP-D8): `<type>`; binaural = 0. */
  readonly voiceTypeIndex: number
}

/** Результат проверки формы: либо разобранные умолчания, либо причина отказа. Сообщение —
 *  английское, как остальные сообщения стора (ProjectStoreError). */
export type NewProjectDefaultsCheck =
  | { readonly ok: true; readonly defaults: NewProjectDefaults }
  | { readonly ok: false; readonly message: string }

const isRecordValue = (aValue: unknown): aValue is Record<string, unknown> => {
  return aValue !== null && typeof aValue === "object" && !Array.isArray(aValue)
}

/** Все шесть полей — числа; перечислены один раз, чтобы «поле забыли» и «поле не число» не
 *  проверялись в двух разных местах по разным спискам. */
const NUMBER_FIELDS = ["durationSec", "baseFreq", "beatFreq", "volL", "volR", "voiceTypeIndex"] as const

const problem = (aMessage: string): NewProjectDefaultsCheck => {
  return { ok: false, message: `new-project defaults: ${aMessage}` }
}

/**
 * NP-D16: проверка формы присланных умолчаний. Ничего не достраивает — отсутствующее поле это
 * отказ, а не повод подставить своё значение.
 *
 * Границы: длительность строго положительна (иначе вторая точка совпала бы с первой и голос стал
 * бы одноточечным — другая сущность, NP-D21); частоты неотрицательны (ноль законен — розовый шум и
 * PCM пишут `basefreq="0" beatfreq="0"`), верхняя граница не выдумывается; громкости в [0, 1] —
 * это диапазон самого формата; тип голоса проверяется ПО ТАБЛИЦЕ движка, а не по литеральному
 * диапазону 0..6, чтобы восьмой тип не потребовал правки ещё и здесь.
 */
export const checkNewProjectDefaults = (aValue: unknown): NewProjectDefaultsCheck => {
  if (!isRecordValue(aValue)) {
    return problem("a `defaults` object is required (the client's Settings own them, NP-D16)")
  }

  for (const field of NUMBER_FIELDS) {
    const raw = aValue[field]
    if (raw === undefined || raw === null) {
      return problem(`${field} is required (the server has no default of its own, NP-D16)`)
    }

    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      return problem(`${field} must be a finite number`)
    }
  }

  const defaults: NewProjectDefaults = {
    durationSec: aValue.durationSec as number,
    baseFreq: aValue.baseFreq as number,
    beatFreq: aValue.beatFreq as number,
    volL: aValue.volL as number,
    volR: aValue.volR as number,
    voiceTypeIndex: aValue.voiceTypeIndex as number,
  }

  if (defaults.durationSec <= 0) {
    return problem("durationSec must be greater than 0")
  }

  if (defaults.baseFreq < 0) {
    return problem("baseFreq must not be negative")
  }

  if (defaults.beatFreq < 0) {
    return problem("beatFreq must not be negative")
  }

  if (defaults.volL < 0 || defaults.volL > 1) {
    return problem("volL must be within [0, 1]")
  }

  if (defaults.volR < 0 || defaults.volR > 1) {
    return problem("volR must be within [0, 1]")
  }

  if (!VOICE_TYPES.some((aType) => aType.index === defaults.voiceTypeIndex)) {
    const known = VOICE_TYPES.map((aType) => aType.index).join(", ")
    return problem(`voiceTypeIndex must be one of ${known} (NP-D8)`)
  }

  return { ok: true, defaults }
}

/** NP-D2: заголовок заготовки. Совпадает с именем файла — «noname» это и есть имя проекта,
 *  который пользователь ещё не назвал. */
export const NONAME_TITLE = "noname"

/** Отступ документа. Два пробела — форма, в которой файлы пишет сам редактор (STANDARD_XML);
 *  `<voice>` лежит прямо под корнем, поэтому его собственный отступ и есть один шаг. */
const XML_INDENT = "  "

/**
 * NP-D2: документ noname целиком — один голос присланного типа с ДВУМЯ точками (t = 0 и
 * t = durationSec) с одинаковыми значениями из умолчаний, обёртка выключена.
 *
 * Почему обёртка выключена: NP-D2 говорит «не циклический», и тег `<mindwave_cyclic>0` — ровно то,
 * чем это выражается в файле (JF-D16). Следствие видно в entries: две точки при cyclic=false дают
 * один entry длительности durationSec и терминальный entry нулевой длительности со значениями
 * последней точки, — их пишет serializeVoiceEntries, здесь про это знать нечего.
 *
 * Пустые `<author>` и `<schedule_description>` стоят в заготовке НЕ для красоты: патчер редактора
 * правит только те теги, которые в документе УЖЕ есть (applyScheduleMeta — «repairs, never invents
 * structure»). Без них владелец никогда не смог бы вписать автора и описание из редактора.
 *
 * `<loops>1</loops>`, `<overallvolume_*>1</>` и `<stereoswap>0</>` — нейтральные значения самого
 * формата (ни петель, ни ослабления, ни подмены каналов), а не умолчания из Настроек: NP-D16
 * перечисляет громкость ТОЧКИ, документной громкости в списке нет. По той же причине
 * `<voice_mute>`/`<voice_mono>` пишутся нулями самим serializeVoiceBlock.
 */
export const buildNonameTemplateXml = (aDefaults: NewProjectDefaults): string => {
  const voiceType = VOICE_TYPES.find((aType) => aType.index === aDefaults.voiceTypeIndex)
  if (voiceType === undefined) {
    // Недостижимо после checkNewProjectDefaults; бросок стоит здесь, чтобы неоткуда было получить
    // документ с `<type>`, которого движок не знает (он молча читает такой как binaural).
    throw new Error(`noname-template: unknown voiceTypeIndex ${aDefaults.voiceTypeIndex}`)
  }

  // GTrackPoint.id — сессионная идентичность для дельт журнала (BM-D2), в файл она не попадает
  // никогда; у заготовки журнала ещё нет, так что и мять здесь нечего.
  const point = (aTimeSec: number): GTrackVoice["points"][number] => {
    return {
      id: "",
      timeSec: aTimeSec,
      baseFreq: aDefaults.baseFreq,
      beatFreqHalf: aDefaults.beatFreq / 2,
      volL: aDefaults.volL,
      volR: aDefaults.volR,
    }
  }

  const voice: GTrackVoice = {
    id: 0,
    type: voiceType.name,
    typeIndex: voiceType.index,
    // Имени у голоса нет: NP-D16 умолчания подписи не содержит, а выдуманная сервером подпись была
    // бы ровно тем умолчанием, которого сервер знать не должен. Редактор показывает такой голос как
    // «#0» (undo-branch-merge: description.trim() === '' -> `#${id}`).
    description: "",
    mono: false,
    color: null,
    audioFilePath: "",
    points: [point(0), point(aDefaults.durationSec)],
    preparse: false,
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<gnaural>",
    `${XML_INDENT}<title>${NONAME_TITLE}</title>`,
    `${XML_INDENT}<author></author>`,
    `${XML_INDENT}<schedule_description></schedule_description>`,
    `${XML_INDENT}<loops>1</loops>`,
    `${XML_INDENT}<overallvolume_left>1</overallvolume_left>`,
    `${XML_INDENT}<overallvolume_right>1</overallvolume_right>`,
    `${XML_INDENT}<stereoswap>0</stereoswap>`,
    `${XML_INDENT}<mindwave_cyclic>0</mindwave_cyclic>`,
    // serializeVoiceBlock отдаёт блок БЕЗ отступа первой строки (как extractVoiceBlock), а
    // остальные строки уже отбиты от переданного indent — поэтому приписывается ровно один отступ.
    `${XML_INDENT}${serializeVoiceBlock(voice, false, XML_INDENT)}`,
    "</gnaural>",
    "",
  ].join("\n")
}
