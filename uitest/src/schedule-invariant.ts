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

/** Разбор `.gnaural` по голосам. Порядок атрибутов у разных писателей разный — читаем по имени. */
export async function readSchedule(aPath: string): Promise<VoiceShape[]> {
  const xml = await readFile(aPath, "utf8")
  const out: VoiceShape[] = []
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
  return out
}

/**
 * Проверить QA-I14 для файла. `aExpectedCounts` — число записей по голосам, каким оно было раньше в
 * этом же прогоне (передавайте снимок, снятый до жестов): расхождение поймает и рост, и потерю.
 * Пусто — проверяется только порядок, и это уже ловит склейку двух состояний.
 */
export async function checkScheduleInvariant(
  aPath: string,
  aExpectedCounts?: ReadonlyMap<number, number>,
): Promise<InvariantViolation[]> {
  const voices = await readSchedule(aPath)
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
    const expected = aExpectedCounts?.get(v.voiceId)
    if (expected !== undefined && expected !== v.entryCount) {
      violations.push({
        kind: "count",
        voiceId: v.voiceId,
        message: `голос ${v.voiceId}: число записей ${expected} -> ${v.entryCount} без вставки или удаления точки`,
      })
    }
  }
  return violations
}

/** Снимок «сколько записей у каждого голоса» — передайте его потом в checkScheduleInvariant. */
export async function countsOf(aPath: string): Promise<Map<number, number>> {
  const voices = await readSchedule(aPath)
  return new Map(voices.map((v) => [v.voiceId, v.entryCount]))
}

/**
 * Готовая проверка для сценариев: печатает PASS/FAIL в их обычном виде и возвращает число нарушений.
 * `aCheck` — функция check самого сценария, чтобы счётчик падений остался общим.
 */
export async function checkInvariantIn(
  aPath: string,
  aCheck: (aName: string, aOk: boolean, aDetail?: string) => void,
  aExpectedCounts?: ReadonlyMap<number, number>,
  aLabel = "точки упорядочены и не размножились (QA-I14)",
): Promise<number> {
  const violations = await checkScheduleInvariant(aPath, aExpectedCounts)
  aCheck(aLabel, violations.length === 0, violations.map((v) => v.message).join("; "))
  return violations.length
}
