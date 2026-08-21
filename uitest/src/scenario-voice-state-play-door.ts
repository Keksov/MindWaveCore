// ЗАМОК (VSD2.1, план docs/voice-state-in-dump) — ВТОРАЯ ДВЕРЬ инварианта QA-I44: событие
// `audio_schedule_loaded`.
//
// Подмешивание в `dumpGnauralSchedule` чинит ту дверь, через которую расписание приходит по REST.
// Но есть вторая, и она открывается кнопкой «пуск»: движок, загрузив файл, сам сообщает разобранное
// расписание (GnauralCore/server/gnaural-session.ts -> "audio_schedule_loaded"), а клиент кладёт
// полученное в тот же кэш, что и дамп (stores/audio.ts::handleScheduleLoaded). Движок читает ФАЙЛ,
// значит несёт устаревшие теги.
//
// Дверь была ИЗМЕРЕНА, а не выведена чтением: до починки эта же проба показала muted=true до «пуска»
// и muted=false после — при том что звук оставался замьюченным, потому что mute в живую сессию
// сервер шлёт отдельно. Это и есть симптом F-0037 целиком: слышно одно, показано другое.
//
// Почему отдельный сценарий, а не блок в T-62: здесь нужен ЖИВОЙ движок Gnaural.exe, то есть звуковое
// устройство. Замок профиля fast обязан идти на любой машине (урок PVF-D9), поэтому эта проверка
// живёт отдельно и профилем идёт в full. Молчание движка не выдаётся за зелёное: если событие не
// пришло, сценарий падает с «дверь измерить не удалось».
//
// Запуск: node src/scenario-voice-state-play-door.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3395)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

// Сценарий мьютит голос в проекте — над корпусом это замьюченный голос навсегда, и правки соседних
// прогонов становятся неслышимыми (урок корпуса Forest). Основную защиту держит раннер
// (`corpusSafe: false`), здесь — вторая, на случай запуска руками.
if (process.env["MW_SANDBOX_DIR"] !== undefined) {
  console.log("[сценарий] снимаю MW_SANDBOX_DIR: сценарий мьютит голос, корпус ему давать нельзя")
  delete process.env["MW_SANDBOX_DIR"]
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `voice-state-play-door-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
const replaced: string[] = []
const errors: string[] = []

const api = (aPath: string, aInit?: RequestInit): Promise<Response> => fetch(`${sandbox.baseUrl}${aPath}`, aInit)

const clientMuted = async (aPage: Page, aVoiceId: number): Promise<unknown> =>
  await aPage.evaluate((aId: number) => {
    type Store = { gnauralSchedule: { voices: { id: number; muted?: unknown }[] } | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    const store = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")
    return (store?.gnauralSchedule?.voices ?? []).find((aVoice) => aVoice.id === aId)?.muted
  }, aVoiceId)

const waitFor = async <T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aMs: number): Promise<T> => {
  const deadline = Date.now() + aMs
  for (;;) {
    const value = await aRead()
    if (aOk(value) || Date.now() >= deadline) return value
    await new Promise((aResolve) => setTimeout(aResolve, 150))
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  page.on("console", (aMsg) => {
    const text = aMsg.text()
    if (text.includes("schedule object replaced")) replaced.push(text.replace(/^.*replaced \(([^)]*)\).*$/u, "$1"))
  })

  const opened = await api("/api/projects/open", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: fixture }),
  })
  const projectId = ((await opened.json()) as { id: string }).id

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 60_000 })
  // Дождаться засева секции первым открытием: он бы затёр волю проекта, приземлившись позже.
  await waitFor(
    () => api(`/api/projects/section?id=${projectId}&name=voiceState`).then((aRes) => aRes.json()),
    (aValue) => (aValue as { value: unknown }).value !== null,
    20_000,
  )

  // Воля проекта: голос 0 замьючен. Ставится записью в секцию — жест здесь ни при чём, вопрос про
  // дверь, а не про тумблер (тумблер стережёт T-62).
  await api("/api/projects/section", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: projectId, name: "voiceState", value: { "0": { muted: true } } }),
  })
  await page.evaluate((aPath: string) => {
    type Store = { loadGnauralSchedule(aPath: string, aForce: boolean, aSource: string): Promise<void> }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    void root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.loadGnauralSchedule(aPath, true, "play-door")
  }, fixture)
  const before = await waitFor(() => clientMuted(page, 0), (aValue) => aValue === true, 20_000)
  info(`до «пуска»: интерфейс видит muted=${JSON.stringify(before)} (воля проекта — muted:true)`)
  // Предусловие: без него «после пуска не true» ничего не значило бы — могло и до пуска быть не true.
  check("предусловие: до «пуска» воля проекта видна в расписании интерфейса", before === true, JSON.stringify(before))

  // --- «Пуск» ------------------------------------------------------------------------------------
  replaced.length = 0
  await page.locator('.gnaural-transport-controls button:has(i:text-is("play_arrow"))').first().click({ timeout: 15_000 })
  const sawEvent = await waitFor(
    async () => replaced.some((aWhat) => aWhat.includes("ws schedule-loaded")),
    (aSeen) => aSeen,
    30_000,
  )
  const after = await clientMuted(page, 0)
  info(`след замен объекта расписания за «пуск»: ${JSON.stringify(replaced)}`)
  info(`после «пуска»: интерфейс видит muted=${JSON.stringify(after)}`)

  // Молчание движка НЕ зелёное: без события дверь просто не открывалась, и проверка ниже прошла бы
  // сама собой.
  check("предусловие: движок сообщил расписание (событие audio_schedule_loaded пришло)", sawEvent, JSON.stringify(replaced))
  check("ГЛАВНОЕ: «пуск» не стёр волю проекта в картинке", after === true, JSON.stringify(after))
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))

  await page.locator('.gnaural-transport-controls button:has(i:text-is("stop"))').first()
    .click({ timeout: 5000 })
    .catch(() => undefined)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "\nscenario-voice-state-play-door: OK" : `\nscenario-voice-state-play-door: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
