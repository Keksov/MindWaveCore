// gnauralcity GCY3.1 (GCY-D23, GCY-D12): ЗАМОК «РАЗРЕЗ ПРОТОКОЛА БЕЗ ИЗМЕНЕНИЯ ПОВЕДЕНИЯ» для
// рантайм-гардов входящих сообщений браузера.
//
// До GCY3.1 входящее проверял один общий `isBrowserMessage` (`SharedPasCore/ts/protocol.ts`). После
// разреза по владельцам его собирает хост (`./protocol.ts`) из гардов владельцев: эхо — HostKitCore
// (`isUiEchoRequest`), `audio_*` — GnauralCore (`isValidAudioBrowserMessage`), `bodymonitor_*` —
// BodyMonitorCore (`isValidBodyMonitorBrowserMessage`), `replay_*` — сам хост
// (`isValidReplayBrowserMessage`). Вместе с ним переехали сужение `isAudioBrowserMessage` и гард
// спектрограммы `isSpectrogramClientMessage` (GnauralCore).
//
// Фикстура `browser-message-guards.fixture.json` снята генератором `browser-message-guards.gen.ts` с
// ПРЕЖНЕГО кода (SharedPasCore e01ae62, до разреза) на корпусе из ~2300 сообщений: все годные формы
// всех типов и их мутации (пропуск поля, неверный тип каждого поля, пустые строки, лишние поля,
// границы чисел, скорости реплея вне набора, `ui_echo` без годного `requestId`, чужие и искажённые
// `type`, не-записи). Замок требует от НОВЫХ гардов ТЕХ ЖЕ вердиктов, а от гардов владельцев — что
// каждый говорит «да» ровно на сообщениях своей подсемьи, которые принимал прежний гард. Фикстуру с
// нового кода не перегенерировать — тогда замок сравнивал бы код сам с собой (см. генератор).

import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { isValidBodyMonitorBrowserMessage } from "../../BodyMonitorCore/server/protocol"
import {
  isAudioBrowserMessage,
  isSpectrogramClientMessage,
  isValidAudioBrowserMessage,
} from "../../GnauralCore/server/protocol"
import { isUiEchoRequest, uiEchoAckFor } from "../../HostKitCore/server/ui-echo"
import { decodeGuardValue } from "./browser-message-guards.codec"
import { isBrowserMessage, isValidReplayBrowserMessage } from "./protocol"

type Outcome = boolean | "throw"

interface GuardCase {
  readonly i: number
  readonly label: string
  readonly value: unknown
  readonly isBrowserMessage: Outcome
  readonly isAudioBrowserMessage: Outcome
  readonly isSpectrogramClientMessage: Outcome
}

interface GuardFixture {
  readonly generatedFrom: { readonly commit: string }
  readonly count: number
  readonly cases: readonly GuardCase[]
}

const fixture = JSON.parse(readFileSync(join(import.meta.dir, "browser-message-guards.fixture.json"), "utf8")) as GuardFixture

// Подсемьи — по веткам прежнего `isBrowserMessage` (SharedPasCore e01ae62, protocol.ts:1286-1403).
type Family = "echo" | "audio" | "replay" | "bodymonitor"
const FAMILY_OF_TYPE: ReadonlyMap<string, Family> = new Map<string, Family>([
  ["ui_echo", "echo"],
  ...[
    "audio_start", "audio_stop", "audio_pause", "audio_resume", "audio_seek", "audio_set_volume",
    "audio_alpha_relaxation_start", "audio_alpha_relaxation_stop", "audio_sleep_drowse_start",
    "audio_sleep_drowse_stop", "audio_subscribe_schedule",
  ].map((aType): [string, Family] => [aType, "audio"]),
  ...["replay_start", "replay_stop", "replay_pause", "replay_seek", "replay_set_speed"].map((aType): [string, Family] => [aType, "replay"]),
  ...[
    "bodymonitor_stdio_configure", "bodymonitor_stdio_start", "bodymonitor_stdio_stop", "bodymonitor_stdio_setparam",
    "bodymonitor_stdio_quit", "bodymonitor_server_list_devices", "bodymonitor_server_ping_device",
    "bodymonitor_server_diagnose_eeg", "bodymonitor_request_alpha_relaxation_start",
    "bodymonitor_request_alpha_relaxation_stop", "bodymonitor_request_sleep_drowse_start",
    "bodymonitor_request_sleep_drowse_stop",
  ].map((aType): [string, Family] => [aType, "bodymonitor"]),
])

const OWNER_GUARDS: Readonly<Record<Family, (aValue: unknown) => boolean>> = {
  echo: isUiEchoRequest,
  audio: isValidAudioBrowserMessage,
  replay: isValidReplayBrowserMessage,
  bodymonitor: isValidBodyMonitorBrowserMessage,
}

const familyOf = (aValue: unknown): Family | null => {
  if (typeof aValue !== "object" || aValue === null) {
    return null
  }
  const type = (aValue as { readonly type?: unknown }).type
  return typeof type === "string" ? FAMILY_OF_TYPE.get(type) ?? null : null
}

const outcomeOf = (aCall: () => unknown): Outcome => {
  try {
    return aCall() === true
  } catch {
    return "throw"
  }
}

const cases = fixture.cases.map((aCase) => ({ ...aCase, decoded: decodeGuardValue(aCase.value) }))

/** Расхождения одного гарда с ожиданием — подписями случаев, чтобы падение называло, ЧТО сломалось. */
const mismatches = (aActual: (aCase: (typeof cases)[number]) => Outcome, aExpected: (aCase: (typeof cases)[number]) => Outcome): string[] => {
  return cases
    .filter((aCase) => aActual(aCase) !== aExpected(aCase))
    .map((aCase) => `#${aCase.i} ${aCase.label}: ожидалось ${String(aExpected(aCase))}, получено ${String(aActual(aCase))}`)
}

describe("GCY3.1: гарды входящих сообщений после разреза протокола — вердикты прежнего общего протокола", () => {
  test("фикстура цела и не пустая по каждому гарду", () => {
    expect(fixture.generatedFrom.commit).toBe("e01ae62aa2302458fb563819c3bcfce20f59c372")
    expect(fixture.cases.length).toBe(fixture.count)
    expect(fixture.count).toBeGreaterThan(2000)
    for (const key of ["isBrowserMessage", "isAudioBrowserMessage", "isSpectrogramClientMessage"] as const) {
      expect(cases.filter((aCase) => aCase[key] === true).length).toBeGreaterThan(100)
      expect(cases.filter((aCase) => aCase[key] === false).length).toBeGreaterThan(100)
    }
    // Каждая подсемья представлена принятыми сообщениями — иначе проверка гардов владельцев ниже пуста.
    for (const family of Object.keys(OWNER_GUARDS) as Family[]) {
      expect(cases.filter((aCase) => aCase.isBrowserMessage === true && familyOf(aCase.decoded) === family).length).toBeGreaterThan(0)
    }
  })

  test("сборный isBrowserMessage хоста отвечает то же, что прежний общий", () => {
    expect(mismatches((aCase) => outcomeOf(() => isBrowserMessage(aCase.decoded)), (aCase) => aCase.isBrowserMessage)).toEqual([])
  })

  test("isAudioBrowserMessage (GnauralCore) — тот же вердикт, включая исключение на не-записи", () => {
    expect(mismatches((aCase) => outcomeOf(() => isAudioBrowserMessage(aCase.decoded as { readonly type: string })), (aCase) => aCase.isAudioBrowserMessage)).toEqual([])
  })

  test("isSpectrogramClientMessage (GnauralCore) — тот же вердикт", () => {
    expect(mismatches((aCase) => outcomeOf(() => isSpectrogramClientMessage(aCase.decoded)), (aCase) => aCase.isSpectrogramClientMessage)).toEqual([])
  })

  for (const family of Object.keys(OWNER_GUARDS) as Family[]) {
    test(`гард владельца «${family}» принимает ровно принятые прежде сообщения своей подсемьи`, () => {
      const guard = OWNER_GUARDS[family]
      expect(mismatches(
        (aCase) => outcomeOf(() => guard(aCase.decoded)),
        (aCase) => aCase.isBrowserMessage === true && familyOf(aCase.decoded) === family,
      )).toEqual([])
    })
  }

  test("каркас HostKitCore отвечает на эхо по тому же правилу (uiEchoAckFor на JSON-представимых случаях)", () => {
    const faithful = cases.filter((aCase) => {
      const text = JSON.stringify(aCase.value)
      return text !== undefined && !text.includes('"$special"') && !text.includes('"$arrayWithProps"')
    })
    expect(faithful.length).toBeGreaterThan(1000)
    const wrong = faithful.filter((aCase) => {
      const expected = aCase.isBrowserMessage === true && familyOf(aCase.decoded) === "echo"
      const ack = uiEchoAckFor(JSON.stringify(aCase.decoded))
      if (!expected) {
        return ack !== null
      }
      const requestId = (aCase.decoded as { readonly requestId: string }).requestId
      return ack !== JSON.stringify({ type: "ui_echo_ack", requestId })
    })
    expect(wrong.map((aCase) => `#${aCase.i} ${aCase.label}`)).toEqual([])
  })
})
