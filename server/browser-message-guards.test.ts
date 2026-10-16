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
//
// GCY3.7 (GCY-D23, GCY-D25, GCY-D35) — три правки, каждая объявлена здесь явно:
//   1. ЭЭГ-режимы со звуком (`audio_alpha_relaxation_*`, `audio_sleep_drowse_*`) перенесены из протокола
//      GnauralCore к модулю, который их шлёт, — в BodyMonitorCore (`isValidBodyMonitorAudioModeMessage`
//      внутри `isValidBodyMonitorBrowserMessage`). Провод прежний, поэтому СБОРНЫЙ вердикт на этих случаях
//      не меняется; меняется только владелец — в `FAMILY_OF_TYPE` они в семье `bodymonitor`.
//   2. Мёртвые `bodymonitor_request_*` удалены вместе с веткой хоста (клиента не было ни в одном репо):
//      единственная ОБЪЯВЛЕННАЯ дельта сборного вердикта — их принятые прежде случаи теперь `false`
//      (`REMOVED_BY_GCY37`, число случаев заперто ниже).
//   3. Сужение по префиксу `isAudioBrowserMessage` удалено (после переноса префикс `audio_` больше не
//      означает «аудио-команда компонента», предикат лгал бы на ЭЭГ-типах), и с ним — проверка его
//      вердиктов. Поле `isAudioBrowserMessage` в фикстуре осталось: она снята со старого кода и не
//      правится.

import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { isValidBodyMonitorAudioModeMessage, isValidBodyMonitorBrowserMessage } from "../../BodyMonitorCore/server/protocol"
import {
  isSpectrogramClientMessage,
  isValidAudioBrowserMessage,
} from "@gnauralcore/ui/protocol"
import { isUiEchoRequest, uiEchoAckFor } from "../../HostKitCore/server/ui-echo"
// GCY3.7 (L-W2): заявка ws-части модуля GnauralCore — с GCY4.1 из тестового входа компонента по имени
// пакета (`@gnauralcore/server/testing`, GCY-D14).
import { isGnauralWsMessage } from "@gnauralcore/server/testing"
import { decodeGuardValue } from "./browser-message-guards.codec"
import { isBrowserMessage, isValidReplayBrowserMessage } from "./protocol"

type Outcome = boolean | "throw"

interface GuardCase {
  readonly i: number
  readonly label: string
  readonly value: unknown
  readonly isBrowserMessage: Outcome
  /** Вердикт удалённого в GCY3.7 сужения по префиксу; в фикстуре остался, замком больше не проверяется. */
  readonly isAudioBrowserMessage: Outcome
  readonly isSpectrogramClientMessage: Outcome
}

interface GuardFixture {
  readonly generatedFrom: { readonly commit: string }
  readonly count: number
  readonly cases: readonly GuardCase[]
}

const fixture = JSON.parse(readFileSync(join(import.meta.dir, "browser-message-guards.fixture.json"), "utf8")) as GuardFixture

/** GCY3.7: ЭЭГ-режимы со звуком — перенесены из протокола GnauralCore в протокол BodyMonitorCore. */
const EEG_AUDIO_MODE_TYPES: readonly string[] = [
  "audio_alpha_relaxation_start", "audio_alpha_relaxation_stop", "audio_sleep_drowse_start", "audio_sleep_drowse_stop",
]

/**
 * GCY3.7 (GCY-D25, GCY-D35): типы, удалённые вместе с мёртвой веткой хоста. ОБЪЯВЛЕННАЯ дельта: прежний
 * гард их принимал, сборный гард хоста теперь отвечает `false` (сообщение — неизвестный тип).
 */
const REMOVED_BY_GCY37: ReadonlySet<string> = new Set([
  "bodymonitor_request_alpha_relaxation_start", "bodymonitor_request_alpha_relaxation_stop",
  "bodymonitor_request_sleep_drowse_start", "bodymonitor_request_sleep_drowse_stop",
])

// Подсемьи — по веткам прежнего `isBrowserMessage` (SharedPasCore e01ae62, protocol.ts:1286-1403).
type Family = "echo" | "audio" | "replay" | "bodymonitor"
const FAMILY_OF_TYPE: ReadonlyMap<string, Family> = new Map<string, Family>([
  ["ui_echo", "echo"],
  ...[
    "audio_start", "audio_stop", "audio_pause", "audio_resume", "audio_seek", "audio_set_volume",
    "audio_subscribe_schedule",
  ].map((aType): [string, Family] => [aType, "audio"]),
  ...["replay_start", "replay_stop", "replay_pause", "replay_seek", "replay_set_speed"].map((aType): [string, Family] => [aType, "replay"]),
  ...[
    "bodymonitor_stdio_configure", "bodymonitor_stdio_start", "bodymonitor_stdio_stop", "bodymonitor_stdio_setparam",
    "bodymonitor_stdio_quit", "bodymonitor_server_list_devices", "bodymonitor_server_ping_device",
    "bodymonitor_server_diagnose_eeg",
  ].map((aType): [string, Family] => [aType, "bodymonitor"]),
  // GCY3.7 (GCY-D23): ЭЭГ-режимы со звуком — с GCY3.7 протокол BodyMonitorCore (до того были в семье
  // `audio`, гард GnauralCore). Строки `type` и проверка формы прежние.
  ...EEG_AUDIO_MODE_TYPES.map((aType): [string, Family] => [aType, "bodymonitor"]),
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

const typeOf = (aValue: unknown): unknown =>
  typeof aValue === "object" && aValue !== null ? (aValue as { readonly type?: unknown }).type : undefined

/** GCY3.7: случай удалённого типа (дельта D35) — по разобранному значению, как и семья. */
const isRemovedType = (aCase: (typeof cases)[number]): boolean => {
  const type = typeOf(aCase.decoded)
  return typeof type === "string" && REMOVED_BY_GCY37.has(type)
}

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
    for (const key of ["isBrowserMessage", "isSpectrogramClientMessage"] as const) {
      expect(cases.filter((aCase) => aCase[key] === true).length).toBeGreaterThan(100)
      expect(cases.filter((aCase) => aCase[key] === false).length).toBeGreaterThan(100)
    }
    // Каждая подсемья представлена принятыми сообщениями — иначе проверка гардов владельцев ниже пуста.
    for (const family of Object.keys(OWNER_GUARDS) as Family[]) {
      expect(cases.filter((aCase) => aCase.isBrowserMessage === true && familyOf(aCase.decoded) === family).length).toBeGreaterThan(0)
    }
  })

  test("сборный isBrowserMessage хоста отвечает то же, что прежний общий, кроме объявленной дельты GCY3.7", () => {
    expect(mismatches(
      (aCase) => outcomeOf(() => isBrowserMessage(aCase.decoded)),
      (aCase) => (isRemovedType(aCase) ? false : aCase.isBrowserMessage),
    )).toEqual([])
  })

  test("GCY3.7: дельта — ровно 24 прежде принятых случая удалённых bodymonitor_request_*, и все они теперь false", () => {
    // Число снято с фикстуры (она не правится): 8 + 4 + 8 + 4 годных форм четырёх удалённых типов. Если
    // оно разойдётся, значит, дельта задела не то, что объявлено.
    const changed = cases.filter((aCase) => isRemovedType(aCase) && aCase.isBrowserMessage === true)
    expect(changed.length).toBe(24)
    expect(changed.filter((aCase) => outcomeOf(() => isBrowserMessage(aCase.decoded)) !== false).map((aCase) => aCase.label)).toEqual([])
  })

  // GCY3.7 (GCY-D25), замок L-W2: каркас отдаёт модулю GnauralCore только то, что тот заявил, а всё прочее —
  // модулю хоста без заявки. Заявка обязана совпасть с прежним разбором диспетчера хоста: спектрограмма — то,
  // что брал прежний `isSpectrogramClientMessage` (он стоял ДО `isBrowserMessage`); аудио — прежде принятые
  // сообщения семьи `audio` (без ЭЭГ-режимов). Шире — и хост перестал бы отвечать `invalid-message` на
  // негодное или обслуживать ЭЭГ-режимы; уже — и годная команда ушла бы хосту.
  test("GCY3.7 (L-W2): заявка модуля GnauralCore = прежняя спектрограмма + прежде принятые аудио-команды компонента", () => {
    expect(mismatches(
      (aCase) => outcomeOf(() => isGnauralWsMessage(aCase.decoded)),
      (aCase) => aCase.isSpectrogramClientMessage === true || (aCase.isBrowserMessage === true && familyOf(aCase.decoded) === "audio"),
    )).toEqual([])
    // Не по пустоте: заявленных случаев обоих видов достаточно.
    expect(cases.filter((aCase) => aCase.isSpectrogramClientMessage === true).length).toBeGreaterThan(100)
    expect(cases.filter((aCase) => aCase.isBrowserMessage === true && familyOf(aCase.decoded) === "audio").length).toBeGreaterThan(0)
  })

  test("GCY3.7: гард ЭЭГ-режимов BodyMonitorCore принимает ровно прежде принятые ЭЭГ-команды", () => {
    expect(mismatches(
      (aCase) => outcomeOf(() => isValidBodyMonitorAudioModeMessage(aCase.decoded)),
      (aCase) => aCase.isBrowserMessage === true && EEG_AUDIO_MODE_TYPES.includes(String(typeOf(aCase.decoded))),
    )).toEqual([])
    expect(cases.filter((aCase) => aCase.isBrowserMessage === true && EEG_AUDIO_MODE_TYPES.includes(String(typeOf(aCase.decoded)))).length).toBeGreaterThan(0)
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
