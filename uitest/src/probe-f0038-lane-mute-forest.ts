// Триаж замечания владельца на приёмке VSD3.2 (2026-08-22):
// «В первом треке ForestMeditation собрано всё, но когда я делаю Mute, какой-то wav файл продолжает
//  проигрываться, хотя большинство других звуков звучать перестали.»
//
// Это ВТОРАЯ половина инварианта QA-I44 — та, что про звук. Картинка после VSD2.1 верна, значит
// расходятся уже не «запись и картинка», а «картинка и звук».
//
// Проба НИЧЕГО не слушает. Она разбирает цепочку на звенья и спрашивает каждое:
//   [1] СКОЛЬКО ГОЛОСОВ В ФАЙЛЕ и сколько из них в ПЕРВОЙ дорожке — правда ли, что «собрано всё»;
//   [2] ЧТО КЛИЕНТ ОТПРАВИЛ — тело POST /api/audio/voice-mute: сколько voiceIndex и какие;
//   [3] ЧТО СЕРВЕР ПРИМЕНИЛ — поле applied в ответе;
//   [4] ЧТО ЛЕГЛО В СЕКЦИЮ проекта — по какому голосу воли нет;
//   [5] ЧТО ВИДИТ ИНТЕРФЕЙС — muted у каждого голоса в расписании.
// Звено, на котором список голосов укорачивается, и есть место дефекта. Если все пять полны —
// дефект в движке, и это уже другой разговор.
//
// БЕЗОПАСНОСТЬ: реальная папка владельца (d:\bin\Presets\Mindstates\ForestMeditation) только
// ЧИТАЕТСЯ; работа идёт на копии внутри одноразовой песочницы. Корпус не трогается.
//
// Запуск: node src/probe-f0038-lane-mute-forest.ts [--headed]
import { copyFile, mkdir, readdir } from "node:fs/promises"
import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3390)
const SOURCE_DIR = process.env.MW_FOREST_DIR ?? "d:\\bin\\Presets\\Mindstates\\ForestMeditation"

const line = (aText: string): void => console.log(aText)
const info = (aText: string): void => console.log(`  · ${aText}`)

if (process.env["MW_SANDBOX_DIR"] !== undefined) delete process.env["MW_SANDBOX_DIR"]
if (!existsSync(SOURCE_DIR)) throw new Error(`нет папки ${SOURCE_DIR} — задай MW_FOREST_DIR`)

interface VoiceRow {
  readonly id: number
  readonly description: string
  readonly typeIndex: number
  readonly muted: unknown
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0038-forest-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })

// Тела запросов к живому mute и к секции — ровно то, что клиент СКАЗАЛ серверу.
const muteCalls: { body: string; status: number; response: string }[] = []

const api = (aPath: string, aInit?: RequestInit): Promise<Response> => fetch(`${sandbox.baseUrl}${aPath}`, aInit)

const clientVoices = async (aPage: Page): Promise<VoiceRow[]> =>
  (await aPage.evaluate(() => {
    type Store = { gnauralSchedule: { voices: Record<string, unknown>[] } | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    const store = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")
    return (store?.gnauralSchedule?.voices ?? []).map((aVoice) => ({
      id: aVoice.id as number,
      description: String(aVoice.description ?? ""),
      typeIndex: aVoice.typeIndex as number,
      muted: aVoice.muted,
    }))
  })) as VoiceRow[]

const waitFor = async <T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aMs: number): Promise<T> => {
  const deadline = Date.now() + aMs
  for (;;) {
    const value = await aRead()
    if (aOk(value) || Date.now() >= deadline) return value
    await new Promise((aResolve) => setTimeout(aResolve, 200))
  }
}

try {
  // --- копия папки в песочницу -------------------------------------------------------------------
  const targetDir = join(sandbox.filesDir, "ForestMeditation")
  await mkdir(targetDir, { recursive: true })
  let schedulePath = ""
  for (const name of await readdir(SOURCE_DIR)) {
    const target = join(targetDir, basename(name))
    await copyFile(join(SOURCE_DIR, name), target)
    if (name.toLowerCase().endsWith(".gnaural")) schedulePath = target
  }
  if (schedulePath === "") throw new Error("в папке нет .gnaural")
  line(`копия расписания: ${schedulePath}`)

  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  page.on("request", (aReq) => {
    if (aReq.url().includes("/api/audio/voice-mute")) {
      muteCalls.push({ body: aReq.postData() ?? "", status: 0, response: "" })
    }
  })
  page.on("response", (aRes) => {
    if (aRes.url().includes("/api/audio/voice-mute")) {
      const call = muteCalls[muteCalls.length - 1]
      if (call !== undefined) {
        call.status = aRes.status()
        void aRes.text().then((aText) => { call.response = aText }).catch(() => undefined)
      }
    }
  })

  const opened = await api("/api/projects/open", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: schedulePath }),
  })
  const projectId = ((await opened.json()) as { id: string }).id

  // Раскладка ВЛАДЕЛЬЦА, а не по умолчанию. Измерено первым прогоном этой же пробы: на чистом
  // проекте GT-D13 даёт ОДНУ дорожку и кладёт в неё только ТОНАЛЬНЫЙ голос, а 30 wav-голосов не
  // входят ни в одну — при такой раскладке mute дорожки и не должен был бы их гасить. Владелец
  // говорит «в первом треке собрано всё», значит у него дорожка своя, и спрашивать надо про неё.
  // Раскладка живёт в секции проекта gtrackLanes, поэтому сеется прямо туда — до открытия файла.
  const allVoiceIds = ((await (await api(`/api/audio/schedule?path=${encodeURIComponent(schedulePath)}`)).json()) as {
    voices: { id: number }[]
  }).voices.map((aVoice) => aVoice.id)
  await api("/api/projects/section", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: projectId,
      name: "gtrackLanes",
      value: [{ id: 1, voiceIds: allVoiceIds, mode: "base", modes: ["base"], hidden: false }],
    }),
  })
  line(`раскладка владельца посеяна: одна дорожка, голосов в ней ${allVoiceIds.length}`)

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, schedulePath)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 120_000 })
  const voicesBefore = await waitFor(() => clientVoices(page), (aRows) => aRows.length > 0, 60_000)

  // --- [1] сколько голосов и сколько дорожек -----------------------------------------------------
  line(`\n=== [1] голоса файла и дорожки на экране ===`)
  info(`голосов в расписании: ${voicesBefore.length}`)
  info(`из них тональных (typeIndex 0): ${voicesBefore.filter((aVoice) => aVoice.typeIndex === 0).length}`)
  const laneHeaders = page.locator(".tracks-panel__gtrack-header:not(.tracks-panel__overall-header)")
  const laneCount = await laneHeaders.count()
  info(`дорожек-заголовков на экране: ${laneCount}`)
  for (let i = 0; i < Math.min(laneCount, 8); i += 1) {
    info(`  дорожка ${i}: ${(await laneHeaders.nth(i).innerText()).split("\n").join(" | ").slice(0, 120)}`)
  }
  info(`замьючено ДО жеста: ${voicesBefore.filter((aVoice) => aVoice.muted === true).length}`)

  // --- «пуск», как это делал владелец: он СЛЫШАЛ звук ---------------------------------------------
  await page.locator('.gnaural-transport-controls button:has(i:text-is("play_arrow"))').first().click({ timeout: 20_000 })
  await waitFor(
    async () => (await page.locator('.gnaural-transport-controls button:has(i:text-is("stop"))').count()) > 0,
    (aSeen) => aSeen,
    30_000,
  )
  info("воспроизведение запущено")

  // --- жест: mute ПЕРВОЙ дорожки -----------------------------------------------------------------
  muteCalls.length = 0
  const firstLaneMute = page.locator('button[aria-label]:has(i:text-is("volume_up"))').first()
  await firstLaneMute.waitFor({ timeout: 20_000 })
  await firstLaneMute.scrollIntoViewIfNeeded()
  await firstLaneMute.click()

  const voicesAfter = await waitFor(
    () => clientVoices(page),
    (aRows) => aRows.some((aVoice) => aVoice.muted === true),
    30_000,
  )
  await new Promise((aResolve) => setTimeout(aResolve, 3000)) // дать живому mute и секции долететь

  // --- [2] что клиент отправил -------------------------------------------------------------------
  line(`\n=== [2] что КЛИЕНТ отправил живому движку (POST /api/audio/voice-mute) ===`)
  if (muteCalls.length === 0) {
    info("НИ ОДНОГО запроса — живой mute не отправлялся вовсе")
  }
  for (const call of muteCalls) {
    const parsed = JSON.parse(call.body === "" ? "{}" : call.body) as { items?: { voiceIndex: number; muted: boolean }[] }
    const items = parsed.items ?? []
    info(`items: ${items.length}; muted=true у ${items.filter((aItem) => aItem.muted).length}`)
    info(`voiceIndex: [${items.map((aItem) => aItem.voiceIndex).join(", ")}]`)
    // --- [3] что сервер применил
    info(`ответ сервера: HTTP ${call.status} ${call.response}`)
  }

  // --- [4] что легло в секцию --------------------------------------------------------------------
  const section = ((await (await api(`/api/projects/section?id=${projectId}&name=voiceState`)).json()) as {
    value: Record<string, { muted?: unknown }> | null
  }).value ?? {}
  const notMutedInSection = voicesBefore
    .filter((aVoice) => section[String(aVoice.id)]?.muted !== true)
    .map((aVoice) => `${aVoice.id}:${aVoice.description}`)
  line(`\n=== [4] секция voiceState проекта ===`)
  info(`записей: ${Object.keys(section).length}; с muted=true: ${Object.values(section).filter((aEntry) => aEntry.muted === true).length}`)
  info(`БЕЗ muted=true: ${notMutedInSection.length === 0 ? "нет таких" : notMutedInSection.join(", ")}`)

  // --- [5] что видит интерфейс -------------------------------------------------------------------
  const stillAudible = voicesAfter.filter((aVoice) => aVoice.muted !== true)
  line(`\n=== [5] расписание в интерфейсе после жеста ===`)
  info(`всего голосов: ${voicesAfter.length}; muted=true у ${voicesAfter.filter((aVoice) => aVoice.muted === true).length}`)
  info(
    stillAudible.length === 0
      ? "не замьючен НИ ОДИН — картинка говорит, что тихо всё"
      : `НЕ замьючены (${stillAudible.length}): ${stillAudible.map((aVoice) => `${aVoice.id}:${aVoice.description}`).join(", ")}`,
  )

  line(`\n=== ИТОГ ===`)
  if (stillAudible.length > 0) {
    line(`Звено обрывается ДО движка: ${stillAudible.length} голос(ов) остались не замьючены и в картинке.`)
    line(`Значит слышимый wav объясним нашей стороной, и искать надо, почему жест их не накрыл.`)
  } else if (muteCalls.some((aCall) => JSON.parse(aCall.body || "{}").items?.length !== voicesBefore.length)) {
    line(`Картинка полна, но живому движку отправлено НЕ столько же — расходятся картинка и звук.`)
  } else {
    line(`Все пять звеньев полны: клиент накрыл все голоса, сервер применил столько же.`)
    line(`Тогда остаточный звук — это движок, и следующий шаг спрашивает уже его.`)
  }

  await page.locator('.gnaural-transport-controls button:has(i:text-is("stop"))').first()
    .click({ timeout: 5000 })
    .catch(() => undefined)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
