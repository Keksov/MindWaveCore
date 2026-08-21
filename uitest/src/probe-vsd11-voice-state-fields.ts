// VSD1.1 (voice-state-in-dump): ОХВАТ находки F-0037 — какие поля секции `voiceState` теряются на
// перезагрузке расписания, а какие нет. Ответ определяет охват починки VSD2.1 (решение VSD-D3).
//
// Секция хранит три поля: `muted`, `hidden`, `color`. Триаж F-0037 измерил только `muted`.
// Спрашивать про поле надо там, где проектное значение РАСХОДИТСЯ с файловым, — совпадающие
// значения ничего не различают. Поэтому проба пишет расхождение прямо в секцию проекта (у `hidden`
// и `color` живого пути в интерфейсе нет: их патчи эмитит только GnauralScheduleView.vue, который
// после AC1.1 нигде не смонтирован) и затем спрашивает каждое из четырёх мест:
//
//   [1] СЕРВЕР — GET /api/audio/schedule (dumpGnauralSchedule): несёт ли дамп проектное значение.
//       Ровно это меняет VSD2.1.
//   [2] КЛИЕНТ, принудительная перезагрузка — loadGnauralSchedule(force): что оказывается в
//       audio.gnauralSchedule после того, как расписание перечитано.
//   [3] КЛИЕНТ, ОДНА правка модели — путь опыта [C] триажа: write-through и его перезагрузки.
//   [4] ПЕРВОЕ ОТКРЫТИЕ файла — перезагрузка страницы (риск «открытие файла — отдельный край»).
//
// Ожидание везде по условию с потолком (F-0001), затишье write-through — по отсутствию новых
// замен объекта расписания, а не по фиксированной паузе.
//
// Запуск: node src/probe-vsd11-voice-state-fields.ts   (раннер node, не bun)
import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

interface VoiceFields {
  readonly muted: unknown
  readonly hidden: unknown
  readonly color: unknown
}

const FIELDS = ["muted", "hidden", "color"] as const
const line = (aText: string): void => console.log(aText)

// Расхождение с файлом: в points.gnaural у голоса 0 <voice_mute>0</voice_mute>, тегов
// mindwave_hidden / mindwave_color нет вовсе -> парсер даёт hidden=false, color=null.
const PROJECT_WILL: VoiceFields = { muted: true, hidden: true, color: "#ff00ff" }

const sandbox = await startSandboxServer({})
const browser = await chromium.launch({ headless: true })

const replaced: string[] = []

const fieldsOf = (aVoice: unknown): VoiceFields => {
  const v = (aVoice ?? {}) as Record<string, unknown>
  return { muted: v.muted, hidden: v.hidden, color: v.color }
}

const fmt = (aFields: VoiceFields): string =>
  FIELDS.map((aField) => `${aField}=${JSON.stringify(aFields[aField])}`).join("  ")

/** Значения полей в дампе сервера для голоса `aVoiceId`. */
const serverDump = async (aPath: string, aVoiceId: number): Promise<VoiceFields> => {
  const res = await fetch(`${sandbox.baseUrl}/api/audio/schedule?path=${encodeURIComponent(aPath)}`)
  if (!res.ok) throw new Error(`дамп не отдан: HTTP ${res.status}`)
  const data = (await res.json()) as { voices: { id: number }[] }
  return fieldsOf(data.voices.find((aVoice) => aVoice.id === aVoiceId))
}

/** Значения полей в кэше клиента — ровно то, что читают все пять читателей. */
const clientFields = async (aPage: Page, aVoiceId: number): Promise<VoiceFields> =>
  (await aPage.evaluate((aId: number) => {
    type Store = { gnauralSchedule: { voices: { id: number }[] } | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    const store = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")
    const voice = (store?.gnauralSchedule?.voices ?? []).find((aVoice) => aVoice.id === aId) as
      | Record<string, unknown>
      | undefined
    return { muted: voice?.muted, hidden: voice?.hidden, color: voice?.color }
  }, aVoiceId)) as VoiceFields

const readSection = async (aProjectId: string): Promise<unknown> => {
  const res = await fetch(`${sandbox.baseUrl}/api/projects/section?id=${encodeURIComponent(aProjectId)}&name=voiceState`)
  if (!res.ok) throw new Error(`секция не прочитана: HTTP ${res.status}`)
  return ((await res.json()) as { value: unknown }).value
}

const waitFor = async <T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aMs: number): Promise<T> => {
  const deadline = Date.now() + aMs
  for (;;) {
    const value = await aRead()
    if (aOk(value) || Date.now() >= deadline) return value
    await new Promise((aResolve) => setTimeout(aResolve, 150))
  }
}

/** Затишье: расписание не заменялось `aQuietMs` подряд (или вышел общий срок). */
const settle = async (aQuietMs: number, aMaxMs: number): Promise<void> => {
  const deadline = Date.now() + aMaxMs
  let last = replaced.length
  let quietSince = Date.now()
  for (;;) {
    await new Promise((aResolve) => setTimeout(aResolve, 150))
    if (replaced.length !== last) {
      last = replaced.length
      quietSince = Date.now()
    }
    if (Date.now() - quietSince >= aQuietMs || Date.now() >= deadline) return
  }
}

const matchesWill = (aFields: VoiceFields): boolean => FIELDS.every((aField) => aFields[aField] === PROJECT_WILL[aField])

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await page.addInitScript(() => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 200, w: 820, h: 780 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`mindwave-panel-${panelId}-mode`, "floating")
      localStorage.setItem(`mindwave-panel-${panelId}-float`, JSON.stringify(rect))
    }
  })
  page.on("console", (aMsg) => {
    const text = aMsg.text()
    if (text.includes("schedule object replaced")) {
      replaced.push(text.replace(/^.*replaced \(([^)]*)\).*$/u, "$1"))
    }
  })

  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")

  const opened = await fetch(`${sandbox.baseUrl}/api/projects/open`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: fixture }),
  })
  const projectId = ((await opened.json()) as { id: string }).id

  // --- Значения САМОГО ФАЙЛА: точка отсчёта, с чем расходится воля проекта ----------------------
  const inFile = await serverDump(fixture, 0)
  line(`\nфикстура: ${fixture}`)
  line(`проект:   ${projectId}`)
  line(`\n[0] значения В ФАЙЛЕ (дамп Gnaural.exe): ${fmt(inFile)}`)

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)
  await waitFor(() => clientFields(page, 0), (aFields) => aFields.muted !== undefined, 20_000)

  // Первое открытие ЗАСЕВАЕТ секцию значениями файла (seedVoiceStateFromSchedule) отложенной
  // записью. Ждём, пока засев приземлится, иначе он затрёт наше расхождение.
  const seeded = await waitFor(() => readSection(projectId), (aValue) => aValue !== null && typeof aValue === "object", 20_000)
  line(`[0] секция после засева первым открытием: ${JSON.stringify(seeded)}`)

  // --- РАСХОЖДЕНИЕ: воля проекта отличается от файла по всем трём полям -------------------------
  const divergent = { ...(seeded as Record<string, unknown>), "0": { ...PROJECT_WILL } }
  const put = await fetch(`${sandbox.baseUrl}/api/projects/section`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: projectId, name: "voiceState", value: divergent }),
  })
  line(`\nволя проекта записана (HTTP ${put.status}): голос 0 -> ${JSON.stringify(PROJECT_WILL)}`)

  // --- [1] СЕРВЕР: что несёт дамп ---------------------------------------------------------------
  const dump = await serverDump(fixture, 0)
  line(`\n[1] СЕРВЕР, GET /api/audio/schedule (dumpGnauralSchedule): ${fmt(dump)}`)

  // --- [2] КЛИЕНТ: принудительная перезагрузка расписания ---------------------------------------
  replaced.length = 0
  await page.evaluate((aPath: string) => {
    type Store = { loadGnauralSchedule(aPath: string, aForce: boolean, aSource: string): Promise<void> }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, Store> } } } } }
      | null
    void root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.loadGnauralSchedule(aPath, true, "vsd11-force")
  }, fixture)
  const forceReached = await waitFor(() => clientFields(page, 0), matchesWill, 20_000)
  await settle(1500, 10_000)
  const forceSettled = await clientFields(page, 0)
  line(`\n[2] КЛИЕНТ, принудительная перезагрузка: ${fmt(forceSettled)}`)
  line(`    замены объекта расписания: ${JSON.stringify(replaced)}`)
  if (fmt(forceReached) !== fmt(forceSettled)) line(`    (до затишья было: ${fmt(forceReached)} — значит перетёрто позже)`)

  // --- [3] КЛИЕНТ: ОДНА правка модели (путь опыта [C] триажа) -----------------------------------
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 10_000 })
  const view = page.locator(".track-editor-view")
  await view.waitFor({ timeout: 15_000 })
  const cell = view.locator('td[data-step-field="baseFreq"][data-step-row] input').first()
  await cell.waitFor({ timeout: 15_000 })

  replaced.length = 0
  await cell.fill(String(Number(await cell.inputValue()) + 11))
  await cell.press("Enter")
  await settle(2500, 30_000)
  const afterEdit = await clientFields(page, 0)
  line(`\n[3] КЛИЕНТ, ОДНА правка модели (write-through и его перезагрузки): ${fmt(afterEdit)}`)
  line(`    замены объекта расписания: ${JSON.stringify(replaced)}`)
  line(`    секция проекта на этот момент: ${JSON.stringify(await readSection(projectId))}`)

  // --- [4] ПЕРВОЕ ОТКРЫТИЕ файла ----------------------------------------------------------------
  replaced.length = 0
  await page.reload({ waitUntil: "load" })
  await preloadFixture(page, fixture)
  const openReached = await waitFor(() => clientFields(page, 0), matchesWill, 20_000)
  await settle(1500, 10_000)
  const openSettled = await clientFields(page, 0)
  line(`\n[4] КЛИЕНТ, ПЕРВОЕ ОТКРЫТИЕ файла (перезагрузка страницы): ${fmt(openSettled)}`)
  line(`    замены объекта расписания: ${JSON.stringify(replaced)}`)
  if (fmt(openReached) !== fmt(openSettled)) line(`    (до затишья было: ${fmt(openReached)} — значит перетёрто позже)`)
  line(`    секция проекта на этот момент: ${JSON.stringify(await readSection(projectId))}`)

  // --- ИТОГ по каждому полю ---------------------------------------------------------------------
  line(`\n=== ИТОГ: воля проекта для голоса 0 — ${JSON.stringify(PROJECT_WILL)} ===`)
  line("поле     | в файле        | [1] дамп сервера | [2] force reload | [3] правка модели | [4] открытие")
  for (const field of FIELDS) {
    const cellText = (aFields: VoiceFields): string =>
      `${JSON.stringify(aFields[field])}${aFields[field] === PROJECT_WILL[field] ? " +" : " -"}`
    line(
      `${field.padEnd(8)} | ${JSON.stringify(inFile[field]).padEnd(14)} | ${cellText(dump).padEnd(16)} | ` +
        `${cellText(forceSettled).padEnd(16)} | ${cellText(afterEdit).padEnd(17)} | ${cellText(openSettled)}`,
    )
  }
} finally {
  await browser.close()
  await sandbox.stop()
}
