// linux-macos LMX7.7 — CI без корпуса: сценарий, которому он нужен, туда не попадает, а части вместе дают весь набор.
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { needsCorpus, shardOf, withoutCorpus, type SelectableTest } from "../uitest/src/runner-selection.ts"

const catalogue = (JSON.parse(readFileSync(join(import.meta.dir, "..", "docs", "qa", "tests.json"), "utf8")) as { tests: SelectableTest[] }).tests
const base: SelectableTest = { id: "T-1", kind: "scenario", state: "enabled", host: "h", costSec: 10, corpusSafe: false }

test("без корпуса идут только включённые сценарии своего хоста и своей системы, которым он не нужен", () => {
  const others: SelectableTest[] = [
    { ...base, id: "T-2", corpusSafe: undefined }, { ...base, id: "T-3", corpusTrack: true }, { ...base, id: "T-4", state: "removed" },
    { ...base, id: "T-5", kind: "unit" }, { ...base, id: "T-6", host: "other" }, { ...base, id: "T-7", platforms: ["win32"] },
  ]
  expect(withoutCorpus([base, ...others], "h", "linux").map((aTest) => aTest.id)).toEqual(["T-1"])
  expect(withoutCorpus([base, ...others], "h", "win32").map((aTest) => aTest.id)).toEqual(["T-1", "T-7"])
})

test("части вместе дают весь набор без повторов и близки по времени", () => {
  const all = withoutCorpus(catalogue, "gnauralcity", "linux")
  expect(all.length).toBeGreaterThan(50)
  const shards = [1, 2, 3, 4].map((aIndex) => shardOf(all, `${aIndex}/4`))
  expect(shards.flat().map((aTest) => aTest.id).sort()).toEqual(all.map((aTest) => aTest.id).sort())
  const seconds = shards.map((aShard) => aShard.reduce((aSum, aTest) => aSum + aTest.costSec, 0))
  expect(Math.max(...seconds) - Math.min(...seconds)).toBeLessThanOrEqual(Math.max(...all.map((aTest) => aTest.costSec)))
  for (const wrong of ["0/4", "5/4", "2", "a/b"]) expect(() => shardOf(all, wrong)).toThrow("--shard")
})

test("сценарий, чей файл берёт дорожку корпуса, помечен corpusTrack", () => {
  const uitest = join(import.meta.dir, "..", "uitest")
  const unmarked = (catalogue as (SelectableTest & { file: string; cmd: string })[])
    .filter((aTest) => aTest.state === "enabled" && aTest.kind !== "unit" && !needsCorpus(aTest))
    .filter((aTest) => /\bcorpusGnauralPath\(/u.test(readFileSync(join(uitest, aTest.cmd.split(" ")[1]!), "utf8")))
  expect(unmarked.map((aTest) => aTest.id)).toEqual([])
})
