// linux-macos LMX7.7: отбор сценариев для машины без корпуса (CI): `corpus-runner.ts --no-corpus=<хост> [--shard=2/4]`.
// Корпус на GitHub не попадает (LMX-D19), поэтому сценарий, который его читает, там не упал бы по делу, а зря.

export interface SelectableTest {
  readonly id: string
  readonly kind: string
  readonly state?: string
  readonly host?: string
  readonly costSec: number
  readonly corpusSafe?: boolean
  /** Песочница своя, но дорожку сценарий копирует из корпуса: без посеянного корпуса он не идёт. */
  readonly corpusTrack?: boolean
  readonly platforms?: readonly string[]
}

/** Не идёт без посеянного корпуса своего хоста: получает его целиком или берёт из него дорожку. */
export const needsCorpus = (aTest: SelectableTest): boolean => aTest.corpusSafe !== false || aTest.corpusTrack === true

export const withoutCorpus = <T extends SelectableTest>(aTests: readonly T[], aHostId: string, aPlatform: string): readonly T[] =>
  aTests.filter((aTest) => aTest.state === "enabled" && aTest.kind !== "unit" && aTest.host === aHostId && !needsCorpus(aTest) &&
    (aTest.platforms === undefined || aTest.platforms.includes(aPlatform)))

/** «2/4» — вторая из четырёх частей, близких по времени: дорогой сценарий идёт в ту, где пока меньше секунд. */
export const shardOf = <T extends SelectableTest>(aTests: readonly T[], aShard: string): readonly T[] => {
  const [, index, count] = /^([1-9]\d*)\/([1-9]\d*)$/u.exec(aShard)?.map(Number) ?? []
  if (index === undefined || count === undefined || index > count) throw new Error(`--shard: ожидается «номер/частей», получено «${aShard}»`)
  const shards = Array.from({ length: count }, () => ({ seconds: 0, ids: new Set<string>() }))
  for (const test of [...aTests].sort((aA, aB) => aB.costSec - aA.costSec || (aA.id < aB.id ? -1 : 1))) {
    const lightest = shards.reduce((aBest, aNext) => (aNext.seconds < aBest.seconds ? aNext : aBest))
    lightest.seconds += test.costSec
    lightest.ids.add(test.id)
  }
  const mine = shards[index - 1]!.ids
  return aTests.filter((aTest) => mine.has(aTest.id))
}
