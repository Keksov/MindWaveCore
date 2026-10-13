// new-project NP2.5 (NP-D20, NP-D16, NP-D19): умолчания нового проекта на СЕРВЕРЕ и флаг
// `--fallback-duration`, который из них собирается.
//
// Чем здесь запирается verify шага, и почему именно так.
//
// `server.ts` поднимает `Bun.serve` прямо при импорте, поэтому изнутри набора его не позвать (та же
// причина, по которой из него вынесен audio-cache-key). Замок поэтому стоит на ТРЁХ настоящих
// частях, из которых сервер и складывает вызов:
//   1) хранилище — НАСТОЯЩИЙ файл настроек компонента во временном каталоге рантайма, открытый ТОЙ ЖЕ
//      `openGnauralSettings`, что и `server.ts` (над настоящей базой журнала, из которой она один раз
//      переносит старые строки), — не заглушка: вопрос «переживает ли значение перезапуск» о хранилище
//      и есть. До GCY3.4 (GCY-D24) хранилищем была сама база журнала (`app_settings`); её методы для
//      этих строк остались источником переноса, и их запирает gnaural-settings-migration.test.ts;
//   2) сборка argv — НАСТОЯЩИЕ fallbackDurationArgs/fallbackDurationDiscriminator из GnauralCore,
//      те самые, которые зовёт `server.ts` (переписанная здесь копия формулы не сказала бы ничего
//      о вызове, который делает сервер);
//   3) движок — НАСТОЯЩИЙ Gnaural.exe, найденный тем же resolveGnauralExecutablePath, и позванный
//      тем же argv `[exe, файл, "-o", вывод, ...флаг]`.
// Не покрыто ровно одно звено: выражение `gnauralSettings.getNewProjectDefaults()?.durationSec ?? null`
// в `server.ts` и HTTP-обёртка ручки — их проверяет владелец на живом приложении (NP3.x).
//
// Нет exe — файл красный (один падающий тест); громкий пропуск — только по GNAURAL_EXE_LOCKS=skip (GCY-D34).

import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { isGnauralSettingsError, type GnauralSettingsStore } from "../../GnauralCore/server"
import { openGnauralSettings } from "./gnaural-settings-migration"
import { createLogArchiveStore } from "./log-db"
import { checkNewProjectDefaults, type NewProjectDefaults } from "../../GnauralCore/server/noname-template"
import {
  fallbackDurationArgs,
  fallbackDurationDiscriminator,
} from "../../GnauralCore/server/gnaural-fallback-duration"
import { gnauralExeLocksEnabled } from "../../GnauralCore/server/gnaural-exe-locks"
import { resolveGnauralExecutablePath } from "../../GnauralCore/server/gnaural-path"

const { gnauralExePath, gnauralCwd } = resolveGnauralExecutablePath()
// GCY3.3 (GCY-D34): нет собранного exe — файл красный; громкий пропуск только по GNAURAL_EXE_LOCKS=skip
// (gnaural-exe-locks.ts, решение владельца 2026-10-13).
const HAS_EXE = gnauralExeLocksEnabled("new-project-defaults.test.ts")

const SAMPLE_RATE = 44100
const WAV_HEADER_BYTES = 44
const BYTES_PER_FRAME = 4 // 16-bit stereo
const RENDER_TIMEOUT_MS = 60_000

/** Умолчания «как из Настроек»: сервер своих не знает (NP-D16), поэтому в тесте они тоже приходят
 *  снаружи одним объектом. Длительность НАМЕРЕННО не 60: 60 стоит в клиентских Настройках (NP3.1), и
 *  зелёное здесь не должно объясняться совпадением с чужой константой. */
const DEFAULTS: NewProjectDefaults = {
  durationSec: 3,
  baseFreq: 200,
  beatFreq: 10,
  volL: 0.5,
  volR: 0.5,
  voiceTypeIndex: 0,
}

// --- фикстуры расписаний --------------------------------------------------------------------------

const voice = (aId: number, aEntries: string): string => `  <voice>
    <id>${aId}</id>
    <type>0</type>
    <description>v${aId}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>${aEntries}</entries>
  </voice>`

const entry = (aDuration: string): string =>
  `<entry duration="${aDuration}" basefreq="200" beatfreq="10" volume_left="0.5" volume_right="0.5"/>`

const schedule = (aVoices: readonly string[]): string => `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>NP25</title>
  <loops>1</loops>
  <overallvolume_left>1</overallvolume_left>
  <overallvolume_right>1</overallvolume_right>
  <stereoswap>0</stereoswap>
${aVoices.join("\n")}
</gnaural>
`

/** NP-D20: конца нет — одноточечный голос времени не держит (ровно то, что остаётся от noname после
 *  правки владельца). */
const NO_DURATION_XML = schedule([voice(1, entry("0"))])
/** Обычное расписание: 1 с. */
const NORMAL_XML = schedule([voice(1, `${entry("1")}${entry("0")}`)])

// --- оснастка ------------------------------------------------------------------------------------

const workRoot = mkdtempSync(join(tmpdir(), "np25-server-"))
// Уборка не имеет права красить набор: открытая где-то база держит файл, и Windows отвечает EBUSY —
// это про оснастку, а не про проверяемое поведение.
afterAll(() => {
  try {
    rmSync(workRoot, { recursive: true, force: true })
  } catch {
    // временные файлы переживут набор; следующий запуск заведёт свой каталог
  }
})

let seq = 0
/** Свежий каталог на каждый случай: у стора своя база, у рендера своя пара файлов. */
const nextDir = (aPrefix: string): string => {
  seq += 1
  const dir = join(workRoot, `${aPrefix}-${seq}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** Хранилище умолчаний так, как его открывает `server.ts` на старте: база журнала каталога рантайма
 *  и `openGnauralSettings` над ней. Базу хранилище не держит — она закрывается сразу (на Windows
 *  открытая база держала бы файл и уборку набора). */
const openStore = (aDir: string): GnauralSettingsStore => {
  const archive = createLogArchiveStore(aDir)
  try {
    return openGnauralSettings(aDir, archive, () => undefined)
  } finally {
    archive.close()
  }
}

interface RenderResult {
  readonly argv: readonly string[]
  readonly exitCode: number
  readonly stderr: string
  readonly exists: boolean
  readonly frames: number
  readonly sha256: string
}

/**
 * Позвать движок ТЕМ ЖЕ argv, каким его зовёт `server.ts`: путь расписания, `-o`, путь вывода и
 * хвост `fallbackDurationArgs(...)` ПОСЛЕ пути вывода.
 */
const renderWithServerArgv = (aXml: string, aDurationSec: number | null): RenderResult => {
  const dir = nextDir("render")
  const schedulePath = join(dir, "schedule.gnaural")
  const outPath = join(dir, "out.wav")
  writeFileSync(schedulePath, aXml)

  const argv = [gnauralExePath, schedulePath, "-o", outPath, ...fallbackDurationArgs(aDurationSec)]
  const proc = Bun.spawnSync(argv, { cwd: gnauralCwd, timeout: RENDER_TIMEOUT_MS })
  if (proc.exitedDueToTimeout === true) {
    throw new Error(`gnaural did not finish: ${argv.join(" ")}`)
  }

  const exists = existsSync(outPath)
  const data = exists ? readFileSync(outPath) : Buffer.alloc(0)
  return {
    argv,
    exitCode: proc.exitCode ?? -1,
    stderr: proc.stderr.toString(),
    exists,
    frames: exists ? (data.length - WAV_HEADER_BYTES) / BYTES_PER_FRAME : 0,
    sha256: createHash("sha256").update(data).digest("hex"),
  }
}

// --- хранилище ------------------------------------------------------------------------------------

describe("NP2.5 (NP-D20): сервер хранит умолчания нового проекта", () => {
  let dir = ""
  let store: GnauralSettingsStore

  beforeEach(() => {
    dir = nextDir("db")
    store = openStore(dir)
  })

  test("свежий каталог: умолчаний НЕТ, и сервер своих не подставляет (NP-D16)", () => {
    expect(store.getNewProjectDefaults()).toBeNull()
  })

  test("присланные умолчания читаются обратно полем в поле", () => {
    store.updateNewProjectDefaults(DEFAULTS)
    expect(store.getNewProjectDefaults()).toEqual(DEFAULTS)
  })

  test("значение переживает пересоздание стора (то есть перезапуск процесса)", () => {
    store.updateNewProjectDefaults(DEFAULTS)

    const reopened = openStore(dir)
    expect(reopened.getNewProjectDefaults()).toEqual(DEFAULTS)
  })

  test("негодное значение не записывается вовсе, а не превращается в полупустой объект", () => {
    // GCY3.4: до переезда в файл негодная строка базы молча читалась как null. Файл проверяется
    // той же функцией и при записи, и при чтении — негодному значению на диск не попасть, а
    // испорченный руками файл отказывает громко (gnaural-settings.test.ts), а не тихим null.
    store.updateNewProjectDefaults(DEFAULTS)
    let caught: unknown = null
    try {
      store.updateNewProjectDefaults({ durationSec: 60 } as unknown as NewProjectDefaults)
    } catch (error) {
      caught = error
    }
    expect(isGnauralSettingsError(caught)).toBe(true)
    expect(store.getNewProjectDefaults()).toEqual(DEFAULTS)
  })

  test("форма проверяется ТОЙ ЖЕ функцией, что даёт 400 у ручки и у create-default", () => {
    // Ручка PUT отвечает 400 ровно этим сообщением — отдельной проверки формы у неё нет.
    const missing = checkNewProjectDefaults({ ...DEFAULTS, volR: undefined })
    expect(missing.ok).toBe(false)
    expect(missing.ok === false && missing.message).toContain("volR")

    const nonPositive = checkNewProjectDefaults({ ...DEFAULTS, durationSec: 0 })
    expect(nonPositive.ok).toBe(false)

    expect(checkNewProjectDefaults(DEFAULTS).ok).toBe(true)
  })
})

// --- сборка флага из хранимого значения -------------------------------------------------------------

describe("NP2.5 (NP-D19): флаг собирается из хранимого значения", () => {
  test("умолчаний нет — хвоста argv нет", () => {
    const store = openStore(nextDir("db"))
    expect(fallbackDurationArgs(store.getNewProjectDefaults()?.durationSec ?? null)).toEqual([])
  })

  test("умолчания есть — хвост argv собран из durationSec", () => {
    const store = openStore(nextDir("db"))
    store.updateNewProjectDefaults(DEFAULTS)
    expect(fallbackDurationArgs(store.getNewProjectDefaults()?.durationSec ?? null)).toEqual([
      "--fallback-duration",
      String(DEFAULTS.durationSec),
    ])
  })

  test("правило ключа кэша: обычное расписание не тащит длительность в дискриминатор", () => {
    // Нулевой кусок оставляет существующие дискриминаторы («single-loop», отпечаток мьюта) БАЙТ В
    // БАЙТ прежними — дисковый кэш владельца эту правку переживает.
    expect(fallbackDurationDiscriminator(NORMAL_XML, DEFAULTS.durationSec)).toBe("")
    expect(fallbackDurationDiscriminator(NO_DURATION_XML, null)).toBe("")
    expect(fallbackDurationDiscriminator(NO_DURATION_XML, DEFAULTS.durationSec)).toBe(`fb:${DEFAULTS.durationSec}`)
  })
})

// --- сквозняк через настоящий движок ----------------------------------------------------------------

describe.if(HAS_EXE)("NP2.5 (NP-D20): рендер тем же argv, что у сервера (живой Gnaural.exe)", () => {
  test("расписание без длительности + сохранённые умолчания -> ровно durationSec × 44100 кадров", () => {
    const store = openStore(nextDir("db"))
    store.updateNewProjectDefaults(DEFAULTS)
    const stored = store.getNewProjectDefaults()

    expect(stored).not.toBeNull()
    const result = renderWithServerArgv(NO_DURATION_XML, stored?.durationSec ?? null)

    expect(result.exitCode).toBe(0)
    expect(result.exists).toBe(true)
    // Число считается ПО ПРАВИЛУ из сохранённого значения, а не написано рядом с ним.
    expect(result.frames).toBe((stored?.durationSec ?? 0) * SAMPLE_RATE)
  }, RENDER_TIMEOUT_MS)

  test("умолчаний нет -> явный ОТКАЗ с сообщением движка, и файла нет (не пустой wav)", () => {
    const store = openStore(nextDir("db"))
    const result = renderWithServerArgv(NO_DURATION_XML, store.getNewProjectDefaults()?.durationSec ?? null)

    expect(result.argv).not.toContain("--fallback-duration")
    expect(result.exitCode).not.toBe(0)
    // Пустой wav — худший из возможных ответов: он выглядит как удавшийся экспорт. Сервер бросает
    // текст stderr как ошибку рендера, поэтому в нём обязано быть имя флага.
    expect(result.exists).toBe(false)
    expect(result.stderr).toContain("schedule has no duration")
    expect(result.stderr).toContain("--fallback-duration")
  }, RENDER_TIMEOUT_MS)

  test("обычное расписание: без умолчаний argv прежний, с умолчаниями звук тот же байт в байт", () => {
    const plain = renderWithServerArgv(NORMAL_XML, null)
    // NP-D19: вызов `-o` без присланных умолчаний не изменился НИ НА ОДИН аргумент — ровно четыре,
    // прежней формы `<exe> <файл> -o <вывод>`.
    expect(plain.argv.length).toBe(4)
    expect(plain.argv[0]).toBe(gnauralExePath)
    expect(plain.argv[2]).toBe("-o")
    expect(plain.argv).not.toContain("--fallback-duration")
    expect(plain.exitCode).toBe(0)
    expect(plain.stderr).toBe("")

    const withFlag = renderWithServerArgv(NORMAL_XML, DEFAULTS.durationSec)
    expect(withFlag.exitCode).toBe(0)
    // Движок предупреждает и рендерит прежнее — ровно поэтому серверу можно подставлять флаг во ВСЕ
    // вызовы `-o`, не зная заранее, кончается ли расписание.
    expect(withFlag.stderr).toContain("WARNING")
    expect(withFlag.sha256).toBe(plain.sha256)
  }, RENDER_TIMEOUT_MS)
})
