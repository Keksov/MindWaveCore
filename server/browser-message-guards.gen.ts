// gnauralcity GCY3.1 (GCY-D23, GCY-D12): ГЕНЕРАТОР ФИКСТУРЫ ВЕРДИКТОВ РАНТАЙМ-ГАРДОВ ВХОДЯЩИХ СООБЩЕНИЙ.
//
// Сгенерировано с HEAD SharedPasCore e01ae62aa2302458fb563819c3bcfce20f59c372 ДО GCY3.1 — то есть со
// старого общего протокола (`SharedPasCore/ts/protocol.ts` + `spectrogram-protocol.ts`), до разреза его
// по владельцам. Фикстура `browser-message-guards.fixture.json` хранит, что сказали СТАРЫЕ гарды
// (`isBrowserMessage`, `isAudioBrowserMessage`, `isSpectrogramClientMessage`) на корпусе сообщений;
// `browser-message-guards.test.ts` требует тех же вердиктов от гардов после разреза. Разрез обязан быть
// «без изменения поведения» (GCY-D23), и это его замок.
//
// Перегенерировать фикстуру с новым кодом НЕЛЬЗЯ — тогда замок сравнивал бы код сам с собой. Корпус
// дополняется только так: старые файлы достаются из истории и генератор идёт по ним:
//
//   git -C ../../SharedPasCore show e01ae62:ts/protocol.ts > <tmp>/protocol.ts
//   git -C ../../SharedPasCore show e01ae62:ts/spectrogram-protocol.ts > <tmp>/spectrogram-protocol.ts
//   ./bun.exe browser-message-guards.gen.ts <tmp>/protocol.ts browser-message-guards.fixture.json
//
// Значения, которых нет в JSON (undefined, NaN, ±Infinity, -0, массив со свойствами), кодируются
// объектами-метками — их раскрывает `decodeGuardCase` из `browser-message-guards.codec.ts`.

import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

import { decodeGuardValue, encodeGuardValue } from "./browser-message-guards.codec"

type Fields = Readonly<Record<string, unknown>>

interface MessageSpec {
  readonly type: string
  /** Годные формы сообщения (поля без `type`); мутации строятся от каждой. */
  readonly valid: readonly Fields[]
  /** Дополнительные значения полей сверх общей палитры (границы проверок этого типа). */
  readonly edges?: Readonly<Record<string, readonly unknown[]>>
}

// Все типы, которые различал старый `isBrowserMessage` (ветки `protocol.ts:1286-1403`), и все типы
// `SPECTROGRAM_CLIENT_TYPES` (`spectrogram-protocol.ts:324-332`).
const SPECS: readonly MessageSpec[] = [
  { type: "ui_echo", valid: [{ requestId: "r-1" }], edges: { requestId: ["", " ", "0"] } },
  { type: "audio_start", valid: [{ filePath: "C:/a/b.gnaural" }], edges: { filePath: ["", " ", "\t", " x "] } },
  { type: "audio_stop", valid: [{}] },
  { type: "audio_pause", valid: [{}] },
  { type: "audio_resume", valid: [{}] },
  { type: "audio_seek", valid: [{ positionSec: 12.5 }, { positionSec: 0 }], edges: { positionSec: [-0, -1e-9, 1e-9, Number.MAX_VALUE] } },
  {
    type: "audio_set_volume",
    valid: [{ left: 0.5, right: 1 }, { left: 0, right: 0 }],
    edges: { left: [-0, 1, 1.0000001, -1e-9, 1e-9], right: [-0, 1, 1.0000001, -1e-9, 1e-9] },
  },
  { type: "audio_alpha_relaxation_start", valid: [{ durationMin: 10 }], edges: { durationMin: [0, -1, 1, 1.5, 1e21, Number.MAX_SAFE_INTEGER + 2, -0] } },
  { type: "audio_alpha_relaxation_stop", valid: [{}] },
  { type: "audio_sleep_drowse_start", valid: [{ durationMin: 10 }], edges: { durationMin: [0, -1, 1, 1.5, 1e21, Number.MAX_SAFE_INTEGER + 2, -0] } },
  { type: "audio_sleep_drowse_stop", valid: [{}] },
  { type: "audio_subscribe_schedule", valid: [{ filePath: "C:/a/b.gnaural" }, { filePath: null }], edges: { filePath: ["", " ", " x "] } },
  { type: "replay_pause", valid: [{}] },
  { type: "replay_seek", valid: [{ timestampMs: 1000 }, { timestampMs: -5 }], edges: { timestampMs: [-0, 1e300] } },
  {
    type: "replay_start",
    valid: [{ sessionId: 3 }, { sessionId: 3, timestampMs: 1000 }, { sessionId: 3, timestampMs: undefined }],
    edges: { sessionId: [0, -1, 1, 1.5, 1e21, -0], timestampMs: [-1, -0, 1e300] },
  },
  { type: "replay_stop", valid: [{}] },
  { type: "replay_set_speed", valid: [{ speed: 1 }, { speed: 2 }, { speed: 4 }, { speed: 10 }], edges: { speed: [0, 3, 5, 8, 20, 1.0000001, 4.5, "1", "4"] } },
  { type: "bodymonitor_stdio_configure", valid: [{ params: ["--a", "b"] }, { params: [] }], edges: { params: [[""], ["a", null], [["a"]], [1, 2]] } },
  { type: "bodymonitor_stdio_start", valid: [{}] },
  { type: "bodymonitor_stdio_stop", valid: [{}] },
  { type: "bodymonitor_stdio_setparam", valid: [{ key: "k", value: "v" }, { key: "", value: "" }] },
  { type: "bodymonitor_stdio_quit", valid: [{}] },
  { type: "bodymonitor_server_list_devices", valid: [{}] },
  { type: "bodymonitor_server_ping_device", valid: [{ mac: "AA:BB:CC:DD:EE:FF" }], edges: { mac: ["", " ", " a "] } },
  { type: "bodymonitor_server_diagnose_eeg", valid: [{ mac: "AA:BB:CC:DD:EE:FF" }], edges: { mac: ["", " ", " a "] } },
  { type: "bodymonitor_request_alpha_relaxation_start", valid: [{ durationMin: 5 }], edges: { durationMin: [0, -1, 1, 1.5, 1e21, -0] } },
  { type: "bodymonitor_request_alpha_relaxation_stop", valid: [{}] },
  { type: "bodymonitor_request_sleep_drowse_start", valid: [{ durationMin: 5 }], edges: { durationMin: [0, -1, 1, 1.5, 1e21, -0] } },
  { type: "bodymonitor_request_sleep_drowse_stop", valid: [{}] },
  { type: "spectrogram:open", valid: [{ requestId: "s-1", filePath: "C:/a.wav" }, { requestId: "s-1" }], edges: { requestId: ["", " "] } },
  { type: "spectrogram:reconfigure", valid: [{ requestId: "s-2", analysisId: "a-1", window: 4096 }], edges: { requestId: ["", " "] } },
  { type: "spectrogram:get-tile", valid: [{ requestId: "s-3", analysisId: "a-1", timeStartSec: 0, timeEndSec: 1, viewBinCount: 256 }] },
  { type: "spectrogram:get-peaks", valid: [{ requestId: "s-4", analysisId: "a-1", timeStartSec: 0, timeEndSec: 1, buckets: 100 }] },
  { type: "spectrogram:point-query", valid: [{ requestId: "s-5", analysisId: "a-1", timeSec: 1, frequencyHz: 440 }] },
  { type: "spectrogram:area-query", valid: [{ requestId: "s-6", analysisId: "a-1", timeStartSec: 0, timeEndSec: 1, freqStartHz: 0, freqEndHz: 1000 }] },
  { type: "spectrogram:close", valid: [{ requestId: "s-7", analysisId: "a-1" }] },
]

/** Общая палитра «неверного типа» — подставляется в каждое поле каждой годной формы. */
const PALETTE: readonly unknown[] = [
  undefined, null, true, false,
  0, -0, 1, -1, 0.5, 2, 1.5, NaN, Infinity, -Infinity, 1e308, Number.MIN_VALUE,
  "", " ", "x", "0", "1",
  [], [1], ["a"], {}, { a: 1 },
]

/** Чужие и искажённые `type` — с полями, годными для ближайшего настоящего типа и без полей. */
const FOREIGN_TYPES: readonly unknown[] = [
  "", " ", "audio", "audio_", "audio_unknown", "audio_status", "audio_error", "bodymonitor", "bodymonitor_",
  "bodymonitor_status", "bodymonitor_error", "bodymonitor_stdio", "bodymonitor_request_alpha_relaxation",
  "replay", "replay_", "replay_started", "replay_progress", "ui_echo_ack", "ui", "echo", "spectrogram:",
  "spectrogram:opened", "spectrogram:tile", "spectrogram", "x", "unknown",
  null, undefined, 0, 1, true, [], {}, ["audio_stop"],
]

interface CorpusEntry {
  readonly label: string
  readonly value: unknown
}

const withType = (aType: unknown, aFields: Fields): Record<string, unknown> => ({ type: aType, ...aFields })

const buildCorpus = (): CorpusEntry[] => {
  const corpus: CorpusEntry[] = []
  const push = (aLabel: string, aValue: unknown): void => {
    corpus.push({ label: aLabel, value: aValue })
  }

  // Не записи и записи без годного `type`.
  push("non-record: undefined", undefined)
  push("non-record: null", null)
  push("non-record: 0", 0)
  push("non-record: NaN", NaN)
  push("non-record: true", true)
  push("non-record: string ui_echo", "ui_echo")
  push("non-record: string audio_stop", "audio_stop")
  push("record: []", [])
  push("record: [audio_stop msg]", [{ type: "audio_stop" }])
  push("record: {}", {})
  push("record: { requestId }", { requestId: "r-1" })
  // Массив — тоже запись для `isRecord`; со свойством `type` он доходит до веток гарда.
  for (const type of ["audio_stop", "ui_echo", "replay_stop", "bodymonitor_stdio_start", "spectrogram:close"]) {
    push(`array with props: ${type}`, Object.assign([], { type, requestId: "r-1", analysisId: "a-1" }))
  }

  for (const spec of SPECS) {
    spec.valid.forEach((aValid, aValidIndex) => {
      const base = `${spec.type}#${aValidIndex}`
      push(`${base} valid`, withType(spec.type, aValid))
      push(`${base} + extra field`, withType(spec.type, { ...aValid, extra: 1 }))
      push(`${base} + extra type-like field`, withType(spec.type, { ...aValid, kind: "audio_stop", requestId2: "" }))
      push(`${base} type-only`, withType(spec.type, {}))

      for (const field of Object.keys(aValid)) {
        const rest: Record<string, unknown> = { ...aValid }
        delete rest[field]
        push(`${base} -${field}`, withType(spec.type, rest))
        const values = [...PALETTE, ...(spec.edges?.[field] ?? [])]
        values.forEach((aReplacement, aIndex) => {
          push(`${base} ${field}=#${aIndex}`, withType(spec.type, { ...aValid, [field]: aReplacement }))
        })
      }
    })

    // Поля, которых у годной формы нет (необязательные): заданы явно.
    for (const [field, values] of Object.entries(spec.edges ?? {})) {
      if (spec.valid.some((aValid) => field in aValid)) {
        continue
      }
      values.forEach((aValue, aIndex) => {
        push(`${spec.type} edge ${field}=#${aIndex}`, withType(spec.type, { ...spec.valid[0], [field]: aValue }))
      })
    }

    // Искажённый `type` при годных полях.
    const fields = spec.valid[0] ?? {}
    push(`${spec.type} TYPE upper`, withType(spec.type.toUpperCase(), fields))
    push(`${spec.type} TYPE trailing space`, withType(`${spec.type} `, fields))
    push(`${spec.type} TYPE leading space`, withType(` ${spec.type}`, fields))
    push(`${spec.type} TYPE prefixed`, withType(`x${spec.type}`, fields))
    push(`${spec.type} TYPE suffixed`, withType(`${spec.type}_x`, fields))
    push(`${spec.type} TYPE as array`, withType([spec.type], fields))
  }

  // Чужие типы: без полей и с полями каждого настоящего типа.
  FOREIGN_TYPES.forEach((aType, aTypeIndex) => {
    push(`foreign type #${aTypeIndex} bare`, withType(aType, {}))
    push(`foreign type #${aTypeIndex} rich`, withType(aType, {
      requestId: "r-1", filePath: "C:/a.gnaural", positionSec: 1, left: 0.5, right: 0.5, durationMin: 5,
      sessionId: 3, timestampMs: 1, speed: 2, params: [], key: "k", value: "v", mac: "AA", analysisId: "a-1",
    }))
  })
  push("record: type missing, rich", {
    requestId: "r-1", filePath: "C:/a.gnaural", positionSec: 1, durationMin: 5, sessionId: 3, speed: 2,
  })

  return corpus
}

type Outcome = boolean | "throw"

const outcomeOf = (aCall: () => unknown): Outcome => {
  try {
    return aCall() === true
  } catch {
    return "throw"
  }
}

const main = async (): Promise<void> => {
  const protocolPath = process.argv[2]
  const outPath = process.argv[3]
  if (protocolPath === undefined || outPath === undefined) {
    throw new Error("usage: bun browser-message-guards.gen.ts <old SharedPasCore/ts/protocol.ts> <fixture.json>")
  }

  const absolute = resolve(protocolPath)
  const spectrogramPath = join(dirname(absolute), "spectrogram-protocol.ts")
  const sha256 = (aPath: string): string => createHash("sha256").update(readFileSync(aPath)).digest("hex")
  // Старый протокол — по пути из аргумента, а не импортом: после разреза его в дереве нет.
  const old = (await import(pathToFileURL(absolute).href)) as {
    readonly isBrowserMessage: (aValue: unknown) => boolean
    readonly isAudioBrowserMessage: (aValue: unknown) => boolean
    readonly isSpectrogramClientMessage: (aValue: unknown) => boolean
  }

  const cases = buildCorpus().map((aEntry, aIndex) => ({
    i: aIndex,
    label: aEntry.label,
    value: encodeGuardValue(aEntry.value),
    isBrowserMessage: outcomeOf(() => old.isBrowserMessage(aEntry.value)),
    isAudioBrowserMessage: outcomeOf(() => old.isAudioBrowserMessage(aEntry.value)),
    isSpectrogramClientMessage: outcomeOf(() => old.isSpectrogramClientMessage(aEntry.value)),
  }))

  // Самопроверка кодека: значение, прошедшее JSON туда и обратно, обязано получить ТЕ ЖЕ вердикты —
  // иначе фикстура запирала бы не то, что проверялось.
  for (const aCase of cases) {
    const decoded = decodeGuardValue(JSON.parse(JSON.stringify(aCase.value)))
    const again = [
      outcomeOf(() => old.isBrowserMessage(decoded)),
      outcomeOf(() => old.isAudioBrowserMessage(decoded)),
      outcomeOf(() => old.isSpectrogramClientMessage(decoded)),
    ]
    const before = [aCase.isBrowserMessage, aCase.isAudioBrowserMessage, aCase.isSpectrogramClientMessage]
    if (again.some((aOutcome, aIndex) => aOutcome !== before[aIndex])) {
      throw new Error(`codec round trip changed the verdicts of case ${aCase.i} (${aCase.label})`)
    }
  }

  const header = {
    generatedBy: "MindWaveCore/server/browser-message-guards.gen.ts",
    generatedFrom: {
      repo: "SharedPasCore",
      commit: "e01ae62aa2302458fb563819c3bcfce20f59c372",
      "ts/protocol.ts": sha256(absolute),
      "ts/spectrogram-protocol.ts": sha256(spectrogramPath),
    },
    count: cases.length,
  }
  // Один случай — одна строка: фикстуру читают глазами и сравнивают диффом.
  const headerText = JSON.stringify(header, null, 1).replace(/\n\}$/u, "")
  const body = cases.map((aCase) => JSON.stringify(aCase)).join(",\n")
  writeFileSync(outPath, `${headerText},\n "cases": [\n${body}\n ]\n}\n`)
  const tally = (aKey: "isBrowserMessage" | "isAudioBrowserMessage" | "isSpectrogramClientMessage"): string => {
    const values = cases.map((aCase) => String(aCase[aKey]))
    return ["true", "false", "throw"].map((aValue) => `${aValue}=${values.filter((aV) => aV === aValue).length}`).join(" ")
  }
  console.log(`cases=${cases.length}`)
  console.log(`isBrowserMessage: ${tally("isBrowserMessage")}`)
  console.log(`isAudioBrowserMessage: ${tally("isAudioBrowserMessage")}`)
  console.log(`isSpectrogramClientMessage: ${tally("isSpectrogramClientMessage")}`)
}

await main()
