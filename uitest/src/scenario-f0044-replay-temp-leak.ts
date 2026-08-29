// RTC1.1 (план replay-temp-cleanup) — ЗАМОК находки F-0044:
// ВРЕМЕННЫЙ ФАЙЛ РЕПЛЕЯ ОБЯЗАН УБИРАТЬСЯ, КОГДА ВОСПРОИЗВЕДЕНИЕ ПРЕКРАЩЕНО ЛЮБЫМ СПОСОБОМ.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПРОСТЫМИ СЛОВАМИ, ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ
//
// Воспроизведение архивной записи («реплей») устроено так: сервер выливает сохранённое содержимое
// расписания во временный файл `%TEMP%\mindwave-gnaural-replay-<uuid>.gnaural` и запускает движок
// на нём. Пользователь во время этого нажимает ОБЫЧНЫЙ «Стоп» транспорта — ту же красную кнопку,
// что и всегда, а не «Стоп реплея». Звук замолкает, а временный файл остаётся в %TEMP% навсегда:
// он переживает закрытие приложения и убирается только следующим запуском реплея, которого может
// и не быть.
//
// Замок ставит ровно этот случай: реплей заиграл → настоящий щелчок по «Стоп» → файл обязан
// исчезнуть. До починки сценарий КРАСЕН (файл остаётся), после — зелен.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПОЧЕМУ ЖДЁМ «PLAYING», А НЕ ЖМЁМ СТОП СРАЗУ
//
// В коде уже есть починка F-0042 (путь 5): если Стоп попал в узкое окно ДО того, как запуск дошёл
// до движка, отменённый запуск убирает свой временный файл сам. Стоп, посланный наугад, мог бы
// угодить в это окно — и сценарий зеленел бы на дефектном коде, стерегя не ту ветку. Поэтому Стоп
// уходит только после того, как транспорт доложил `playing`: тогда все ветки отмены заведомо
// пройдены, и остаётся ровно тот случай, который описан в находке.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ПОЧЕМУ СВОЙ ФАЙЛ УЗНАЁТСЯ ПО СОДЕРЖИМОМУ, А НЕ ПО СЧЁТЧИКУ
//
// %TEMP% у песочницы НАСТОЯЩИЙ — тот же, что у живого приложения владельца и у параллельного
// прогона (сервер песочницы наследует окружение). Счётчик файлов по префиксу поэтому лжёт в обе
// стороны. Здесь сначала берётся МНОЖЕСТВО имён до прогона, а среди новых имён свой файл узнаётся
// по содержимому: реплей выливает ровно то, что посеяно в архив, то есть побайтно нашу фикстуру.
// Ни один чужой прогон такого совпадения не даст — фикстура помечена уникальной меткой прогона.
//
// ────────────────────────────────────────────────────────────────────────────────────────────────
// ЗАСЕВ. Архив в свежей песочнице пуст, поэтому архивная сессия сеется готовым сидером
// `lc12-seed-replay-session.ts` — ПОД BUN (ему нужен `bun:sqlite`, которого у node нет). Шкала
// реплея растянута нарочно (7 событий с шагом 60 с = 360 с): реплей, добежавший до конца, сам
// зовёт `audioControl.stop()` и снёс бы файл — это дало бы ложную зелень.
//
// Запуск: node src/scenario-f0044-replay-temp-leak.ts [--server-port=3398] [--headed]
// (нужна прод-сборка UI в MindWaveCore/server/public — сценарий её НЕ пересобирает:
//  cd MindWaveCore/ui && ../server/bun.exe run build)
import { spawnSync } from "node:child_process"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { readdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const argOf = (aName: string, aDefault: string): string => {
  const found = process.argv.find((aArg) => aArg.startsWith(`--${aName}=`))
  return found === undefined ? aDefault : found.slice(aName.length + 3)
}
const headed = process.argv.includes("--headed")
const SERVER_PORT = Number(argOf("server-port", "3398"))
/** Сколько ждём ИСЧЕЗНОВЕНИЯ файла после «Стоп». Это и есть вердикт замка. */
const VANISH_MS = Number(argOf("vanish", "15000"))
const SETTLE_MS = 1500
const SCHEDULE_SEC = 600
const TEMP_PREFIX = "mindwave-gnaural-replay-"

const uitestDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const serverDir = resolve(uitestDir, "..", "server")

let failures = 0
const say = (aText: string): void => console.log(aText)
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  say(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail === "" ? "" : `  — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

interface Waited<T> {
  readonly value: T
  readonly ok: boolean
  readonly ms: number
}

/** Ждём УСЛОВИЯ, а не времени: фиксированные паузы в роли барьера уже рождали в этом контуре ложные находки (F-0001). */
async function waitUntil<T>(
  aRead: () => Promise<T>,
  aOk: (aValue: T) => boolean,
  aTimeoutMs: number,
  aPollMs = 150,
): Promise<Waited<T>> {
  const startedAt = Date.now()
  for (;;) {
    const value = await aRead()
    if (aOk(value)) return { value, ok: true, ms: Date.now() - startedAt }
    if (Date.now() - startedAt >= aTimeoutMs) return { value, ok: false, ms: Date.now() - startedAt }
    await sleep(aPollMs)
  }
}

// ── фикстура ──────────────────────────────────────────────────────────────────────────────────
//
// Метка прогона делает содержимое уникальным: именно по нему среди новых файлов %TEMP% узнаётся
// НАШ, а не чужой (параллельный прогон, живое приложение владельца).
const RUN_TAG = `f0044-${Date.now()}-${process.pid}`

const scheduleXml = (): string => {
  const seconds = Math.round(SCHEDULE_SEC / 2)
  return `<?xml version="1.0" encoding="UTF-8"?>
<gnaural>
  <title>F-0044 ${RUN_TAG}</title>
  <author>uitest F-0044</author>
  <schedule_description>F-0044: фикстура реплея ${RUN_TAG} (${SCHEDULE_SEC} с).</schedule_description>
  <loops>1</loops>
  <overallvolume_left>1.0</overallvolume_left>
  <overallvolume_right>1.0</overallvolume_right>
  <stereoswap>0</stereoswap>
  <voice>
    <id>0</id>
    <type>0</type>
    <description>F0044 ${RUN_TAG}</description>
    <voice_mute>0</voice_mute>
    <voice_mono>0</voice_mono>
    <entries>
      <entry duration="${seconds}" basefreq="120" beatfreq="4" volume_left="0.5" volume_right="0.5"/>
      <entry duration="${seconds}" basefreq="140" beatfreq="6" volume_left="0.5" volume_right="0.5"/>
    </entries>
  </voice>
</gnaural>
`
}

// ── чтение %TEMP% ─────────────────────────────────────────────────────────────────────────────
const replayTempNames = (): string[] => {
  try {
    return readdirSync(tmpdir()).filter((aName) => aName.startsWith(TEMP_PREFIX))
  } catch {
    return []
  }
}

/** Наш файл среди новых: имя не встречалось до прогона И содержимое побайтно равно фикстуре. */
const findOwnTempFile = (aBefore: ReadonlySet<string>, aFixtureContent: string): string | null => {
  for (const name of replayTempNames()) {
    if (aBefore.has(name)) continue
    try {
      if (readFileSync(join(tmpdir(), name), "utf8") === aFixtureContent) return name
    } catch {
      // файл могли снести между listdir и чтением — это не наш случай
    }
  }
  return null
}

const ownTempFileStillThere = (aName: string, aFixtureContent: string): boolean => {
  try {
    return readFileSync(join(tmpdir(), aName), "utf8") === aFixtureContent
  } catch {
    return false
  }
}

// ── доступ к странице ─────────────────────────────────────────────────────────────────────────
const rawSend = async (aPage: Page, aMessage: unknown): Promise<boolean> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const provides = root && root.__vue_app__ && root.__vue_app__._context && root.__vue_app__._context.provides
    if (!provides) return false
    const key = Object.getOwnPropertySymbols(provides).find((s) => String(s) === 'Symbol(gnaural-ws)')
    if (!key) return false
    return provides[key].send(${JSON.stringify(aMessage)}) === true
  })()`)) as boolean

const storeState = async (aPage: Page): Promise<string> =>
  (await aPage.evaluate(`(() => {
    const root = document.querySelector('#q-app')
    const pinia = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$pinia
    const store = pinia ? pinia._s.get('audio') : undefined
    return store ? String(store.remoteTransportState) : '(нет стора)'
  })()`)) as string

// ── подготовка песочницы ──────────────────────────────────────────────────────────────────────
if (process.env["MW_SANDBOX_DIR"] !== undefined) delete process.env["MW_SANDBOX_DIR"]

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0044-${Date.now()}-${process.pid}`)
const filesDir = join(sandboxDir, "files")
const runtimeDir = join(sandboxDir, "runtime")
await mkdir(filesDir, { recursive: true })
await mkdir(runtimeDir, { recursive: true })
const fixturePath = join(filesDir, "f0044-replay.gnaural")
const fixtureContent = scheduleXml()
await writeFile(fixturePath, fixtureContent, "utf8")

// ── ЗАСЕВ АРХИВНОЙ СЕССИИ (под bun: bun:sqlite) ───────────────────────────────────────────────
// 7 событий с шагом 60 с: шкала реплея 360 с. Короткая шкала — прямой путь к ложной зелени:
// добежавший до конца реплей сам зовёт audioControl.stop() и сносит файл.
let replaySessionId: number | null = null
let replaySeedNote = ""
{
  const seeded = spawnSync(
    join(serverDir, "bun.exe"),
    ["run", join(uitestDir, "src", "lc12-seed-replay-session.ts"), runtimeDir, fixturePath, "7", "60"],
    { encoding: "utf8" },
  )
  const line = (seeded.stdout ?? "").split(/\r?\n/).find((aLine) => aLine.startsWith("SESSION_ID="))
  if (seeded.status === 0 && line !== undefined) {
    replaySessionId = Number(line.slice("SESSION_ID=".length))
    replaySeedNote = (seeded.stderr ?? "").trim()
  } else {
    replaySeedNote = `засев не удался: status=${seeded.status} stderr=${(seeded.stderr ?? "").trim()}`
  }
}

const tempBefore = new Set(replayTempNames())

let ownTempName: string | null = null
const sandbox = await startSandboxServer({ port: SERVER_PORT, sandboxDir })
const browser: Browser = await chromium.launch({ headless: !headed })

try {
  say(`песочница: ${sandbox.sandboxDir}`)
  say(`фикстура: ${fixturePath} (метка прогона ${RUN_TAG})`)
  say(`засев реплея: ${replaySessionId === null ? "НЕ УДАЛСЯ" : `сессия ${replaySessionId}`} — ${replaySeedNote}`)
  say(`файлов ${TEMP_PREFIX}* в %TEMP% до прогона: ${tempBefore.size}`)
  say("")

  check("архивная сессия для реплея посеяна", replaySessionId !== null, replaySeedNote)

  const context = await browser.newContext({ viewport: { width: 1300, height: 850 } })
  const page = await context.newPage()
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixturePath)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 90_000 })
  const idleAtStart = await waitUntil(() => storeState(page), (aState) => aState === "idle", 60_000)
  check("приложение поднялось, транспорт в покое", idleAtStart.ok, `состояние ${idleAtStart.value} за ${idleAtStart.ms} мс`)
  await sleep(SETTLE_MS)

  if (replaySessionId === null || !idleAtStart.ok) {
    say("")
    say("scenario-f0044-replay-temp-leak: СТЕНД НЕ СОСТОЯЛСЯ — вердикт не выносится")
  } else {
    // ── 1. Запуск реплея ────────────────────────────────────────────────────────────────────
    const sent = await rawSend(page, { type: "replay_start", sessionId: replaySessionId })
    check("replay_start ушёл на сервер", sent)

    const appeared = await waitUntil(
      async () => findOwnTempFile(tempBefore, fixtureContent),
      (aName) => aName !== null,
      20_000,
    )
    ownTempName = appeared.value
    check("временный файл реплея появился в %TEMP%", appeared.ok,
      ownTempName === null ? "не появился" : `${ownTempName} за ${appeared.ms} мс`)

    // Срок короткий НАРОЧНО: если аудио реплея не поднялось, ждать минуту бессмысленно.
    const playing = await waitUntil(() => storeState(page), (aState) => aState === "playing", 25_000)
    check("реплей доиграл до состояния playing (все ветки отмены F-0042 пройдены)", playing.ok,
      `состояние ${playing.value} за ${playing.ms} мс`)

    if (!appeared.ok || !playing.ok) {
      say("")
      say("scenario-f0044-replay-temp-leak: СТЕНД НЕ СОСТОЯЛСЯ — вердикт не выносится")
    } else {
      // ── 2. НАСТОЯЩИЙ ЖЕСТ: красная кнопка «Стоп» транспорта ───────────────────────────────
      // Именно жест, а не rawSend: находка про то, что делает пользователь кнопкой, и путь от
      // кнопки до `audio_stop` — часть замка (правило «замок на живом пути жеста»).
      const stopButton = page.locator(`.gnaural-transport-controls button:has(i:text-is("stop"))`).first()
      await stopButton.waitFor({ timeout: 20_000 })
      await stopButton.click({ timeout: 20_000 })
      info("щелчок по кнопке «Стоп» транспорта сделан")

      const stopped = await waitUntil(() => storeState(page), (aState) => aState === "idle", 20_000)
      check("транспорт остановлен (стоп доехал до сервера)", stopped.ok,
        `состояние ${stopped.value} за ${stopped.ms} мс`)

      // ── 3. ВЕРДИКТ ЗАМКА ─────────────────────────────────────────────────────────────────
      const vanished = await waitUntil(
        async () => ownTempFileStillThere(ownTempName as string, fixtureContent),
        (aStillThere) => !aStillThere,
        VANISH_MS,
      )
      check(
        "ЗАМОК F-0044: временный файл реплея убран после обычного «Стоп»",
        vanished.ok,
        vanished.ok
          ? `исчез за ${vanished.ms} мс`
          : `ОСТАЛСЯ в %TEMP% спустя ${vanished.ms} мс: ${join(tmpdir(), ownTempName as string)}`,
      )
    }
  }

  const leftovers = replayTempNames().filter((aName) => !tempBefore.has(aName))
  say("")
  say(`новых файлов ${TEMP_PREFIX}* в %TEMP% на конец прогона: ${leftovers.length === 0 ? "нет" : leftovers.join(", ")}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  // За собой убираем сами — и только СВОЙ файл, узнанный по содержимому: %TEMP% общий с живым
  // приложением владельца, и красный прогон не имеет права оставлять после себя мусор.
  if (ownTempName !== null) {
    const ownPath = join(tmpdir(), ownTempName)
    const isOurs = await readFile(ownPath, "utf8").then((aText) => aText === fixtureContent).catch(() => false)
    if (isOurs) {
      await unlink(ownPath).catch(() => undefined)
      say(`уборка за собой: снят ${ownPath}`)
    }
  }
  say(`песочница осталась на диске: ${sandbox.sandboxDir}`)
}

say("")
say(
  failures === 0
    ? "scenario-f0044-replay-temp-leak: ЗЕЛЁНО — временный файл реплея убран обычным «Стоп» транспорта"
    : `scenario-f0044-replay-temp-leak: НЕ ПРОШЛО ПРОВЕРОК: ${failures}`,
)
process.exit(failures === 0 ? 0 : 1)
