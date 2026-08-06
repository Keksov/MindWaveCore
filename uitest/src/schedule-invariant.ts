// QA-I14 как ОРАКУЛ: точки голоса строго упорядочены по времени, и их число меняют только явная
// вставка и удаление.
//
// Зачем отдельным модулем, а не проверкой внутри одного сценария: находка F-0003 показала, что
// ловить дефект и воспроизводить его — разные умения. Фазз-слой нужные жесты порождал и раньше, но
// смотрел только на ошибки страницы (QA-I13), а порча модели молчалива: на экране «каша», а ни один
// селектор на неё не глядит. Достаточно другого оракула — и он должен быть один на все слои.
//
// Проверка идёт по ФАЙЛУ (JPI-D5): экран во время такого дефекта не врёт лишь потому, что рисует
// испорченный массив честно, а вот таблица и инспектор показывают правдоподобное.
//
// Дёшево: один проход по записям файла.
import { readFile } from "node:fs/promises"

export interface VoiceShape {
  readonly voiceId: number
  readonly declaredCount: number
  readonly entryCount: number
  /** Длительности записей в порядке файла — отрицательная означает пару, идущую назад во времени. */
  readonly durations: readonly number[]
}

export interface InvariantViolation {
  readonly kind: "order" | "count" | "declared-count"
  readonly voiceId: number
  readonly message: string
}

const attrNumber = (aTag: string, aName: string): number | null => {
  const m = aTag.match(new RegExp(`\\b${aName}="(-?[\\d.eE+]+)"`))
  return m === null ? null : Number(m[1])
}

export interface ScheduleShape {
  readonly voices: readonly VoiceShape[]
  /**
   * Циклическое ли расписание. Ловушка JF-D16: со снятым циклом писатель выдаёт на ОДНУ запись
   * больше в КАЖДОМ голосе (последняя точка получает собственный терминальный entry). Поэтому
   * сравнивать число записей с прежним замером можно только с поправкой на этот флаг — иначе
   * безобидное переключение флажка выглядит как размножение точек. Поймано фаззом (seed 55501):
   * оба голоса выросли ровно на единицу, что вставкой точки быть не может.
   */
  readonly cyclic: boolean
}

/** Разбор `.gnaural` по голосам. Порядок атрибутов у разных писателей разный — читаем по имени. */
export async function readSchedule(aPath: string): Promise<VoiceShape[]> {
  return (await readScheduleShape(aPath)).voices
}

export async function readScheduleShape(aPath: string): Promise<ScheduleShape> {
  const xml = await readFile(aPath, "utf8")
  const out: VoiceShape[] = []
  // Тег наш и появляется только когда цикл СНЯТ (gtrack-xml.applyCyclicTag).
  const cyclic = !/<mindwave_cyclic>\s*0\s*<\/mindwave_cyclic>/.test(xml)
  const blocks = xml.split("<voice>").slice(1)
  for (const [index, raw] of blocks.entries()) {
    const block = raw.slice(0, raw.indexOf("</voice>"))
    const idMatch = block.match(/<id>(\d+)<\/id>/)
    const countMatch = block.match(/<entrycount>(\d+)<\/entrycount>/)
    const tags = block.match(/<entry\b[^>]*\/>/g) ?? []
    out.push({
      voiceId: idMatch === null ? index : Number(idMatch[1]),
      declaredCount: countMatch === null ? tags.length : Number(countMatch[1]),
      entryCount: tags.length,
      durations: tags.map((aTag) => attrNumber(aTag, "duration") ?? 0),
    })
  }
  return { voices: out, cyclic }
}

/**
 * Проверить QA-I14 для файла. `aBaseline` — снимок countsOf(), снятый до жестов: он несёт и числа
 * записей, и цикличность, без которой сравнение врёт (JF-D16). Расхождение ловит и рост, и потерю.
 * Пусто — проверяется только порядок, и это уже ловит склейку двух состояний.
 */
export async function checkScheduleInvariant(
  aPath: string,
  aBaseline?: ScheduleCounts,
): Promise<InvariantViolation[]> {
  const shape = await readScheduleShape(aPath)
  const voices = shape.voices
  // Поправка JF-D16: снятый цикл добавляет по одной записи в каждый голос, поставленный обратно —
  // убирает. Это законная смена ФОРМЫ, а не числа точек, и путать их нельзя.
  const cyclicShift = aBaseline === undefined || aBaseline.cyclic === shape.cyclic
    ? 0
    : (aBaseline.cyclic ? 1 : -1)
  const violations: InvariantViolation[] = []
  for (const v of voices) {
    // Писатель выдаёт длительность как `next.timeSec - this.timeSec`, поэтому отрицательная —
    // это в точности пара точек, идущая назад во времени. Так выглядел шов склейки в F-0003.
    const back = v.durations.findIndex((d) => d < 0)
    if (back >= 0) {
      violations.push({
        kind: "order",
        voiceId: v.voiceId,
        message: `голос ${v.voiceId}: время идёт назад на записи ${back} (длительность ${v.durations[back]}) — массив точек не упорядочен`,
      })
    }
    if (v.declaredCount !== v.entryCount) {
      violations.push({
        kind: "declared-count",
        voiceId: v.voiceId,
        message: `голос ${v.voiceId}: в шапке <entrycount>${v.declaredCount}</entrycount>, а записей ${v.entryCount}`,
      })
    }
    const stored = aBaseline?.counts.get(v.voiceId)
    const expected = stored === undefined ? undefined : stored + cyclicShift
    if (expected !== undefined && expected !== v.entryCount) {
      violations.push({
        kind: "count",
        voiceId: v.voiceId,
        message: `голос ${v.voiceId}: число записей ${stored} -> ${v.entryCount} без вставки или удаления точки`
          + (cyclicShift === 0 ? "" : ` (с поправкой на смену цикличности ожидалось ${expected})`),
      })
    }
  }
  return violations
}

export interface ScheduleCounts {
  readonly counts: ReadonlyMap<number, number>
  /** Цикличность на момент снимка — без неё сравнение чисел записей врёт (JF-D16). */
  readonly cyclic: boolean
}

/** Снимок «сколько записей у каждого голоса» — передайте его потом в checkScheduleInvariant. */
export async function countsOf(aPath: string): Promise<ScheduleCounts> {
  const shape = await readScheduleShape(aPath)
  return { counts: new Map(shape.voices.map((v) => [v.voiceId, v.entryCount])), cyclic: shape.cyclic }
}

/**
 * Готовая проверка для сценариев: печатает PASS/FAIL в их обычном виде и возвращает число нарушений.
 * `aCheck` — функция check самого сценария, чтобы счётчик падений остался общим.
 */
export async function checkInvariantIn(
  aPath: string,
  aCheck: (aName: string, aOk: boolean, aDetail?: string) => void,
  aBaseline?: ScheduleCounts,
  aLabel = "точки упорядочены и не размножились (QA-I14)",
): Promise<number> {
  const violations = await checkScheduleInvariant(aPath, aBaseline)
  aCheck(aLabel, violations.length === 0, violations.map((v) => v.message).join("; "))
  return violations.length
}
