// ЗАМОК (VSD1.2, план docs/voice-state-in-dump) — инвариант QA-I44: «воля проекта видна ровно так
// же, как слышна». Дамп расписания, который читает интерфейс, обязан нести состояние голосов из
// секции `voiceState` проекта.
//
// ЧТО ИМЕННО СТЕРЕЖЁТСЯ — и почему не то, что стережёт T-34.
//
// T-34 проверяет «тумблер переключается», и поэтому краснеет ЧЕРЕЗ РАЗ: он ловит лишь то, успеет ли
// перезагрузка расписания приземлиться внутри его окна проверки. Утверждение здесь другое и
// детерминированное (VSD-D1):
//
//   поставленное состояние голоса ПЕРЕЖИВАЕТ правку модели и переоткрытие файла,
//   потому что его несёт сам дамп, а не оптимистичное наложение в памяти.
//
// Отсюда устройство: сначала жест ставит состояние ЖИВЫМ путём (тумблер «Без звука» в «Редакторе
// трека»), и это состояние ЖДЁТСЯ по условию — до тех пор, пока воля проекта не окажется в секции.
// Только потом идут проверки. Ни одной фиксированной паузы (F-0001): затишье write-through
// отсчитывается по отсутствию новых замен объекта расписания, а не по секундомеру.
//
// ПРЕДУСЛОВИЯ, без которых проверки прошли бы сами собой (урок «assertions that pass by themselves»):
//   · тумблер ДО жеста выключен — иначе «включён после» ничего не значит;
//   · воля проекта доехала до секции — иначе тест меряет неудавшийся клик, а не потерю картинки;
//   · правка модели ДЕЙСТВИТЕЛЬНО вызвала перезагрузку расписания (хотя бы одна замена объекта) —
//     иначе «состояние уцелело» означает лишь, что его никто не трогал.
//
// ОХВАТ — вся секция, все три поля (VSD-D3, измерено в VSD1.1: muted, hidden и color теряются одним
// механизмом). Живого пути в интерфейсе, который ставит `hidden` или `color`, сегодня нет: их патчи
// эмитит только GnauralScheduleView.vue, а он смонтирован единственно в архивном воспроизведении и
// без слушателя patch-voice-state. Поэтому они ставятся записью в секцию проекта — тем же способом,
// каким их измеряла проба VSD1.1, и блок помечен в отчёте отдельно, чтобы никто не прочитал его как
// «проверено живым жестом».
//
// Блоки: [A] жест и предусловия · [B] ДАМП несёт волю проекта (буквальная формулировка QA-I44)
//        [C] одна правка модели не гасит состояние · [D] переоткрытие файла · [E] охват hidden/color.
//
// Запуск: node src/scenario-voice-state-visible.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { viewKey } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3396)

// Расхождение с файлом по полям без живого жеста: в points.gnaural тегов mindwave_hidden и
// mindwave_color нет вовсе, парсер даёт hidden=false и color=null.
const WILL_HIDDEN = true
const WILL_COLOR = "#ff00ff"

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const block = (aTitle: string): void => console.log(`\n--- ${aTitle} ---`)

interface VoiceFields {
  readonly muted: unknown
  readonly hidden: unknown
  readonly color: unknown
}

const fmt = (aFields: VoiceFields): string =>
  `muted=${JSON.stringify(aFields.muted)} hidden=${JSON.stringify(aFields.hidden)} color=${JSON.stringify(aFields.color)}`

// Корпус этому замку давать нельзя. Он ставит голосу mute и пишет в секцию проекта hidden и color,
// то есть оставляет за собой замьюченный и перекрашенный голос НАВСЕГДА — а замьюченный голос делает
// правки неслышимыми для соседних прогонов (урок корпуса Forest). Плюс предусловие «до жеста
// тумблер выключен» на корпусе может не выполниться просто потому, что голос уже замьючен прошлым
// прогоном, и красный будет не по делу. Основную защиту держит раннер (`corpusSafe: false` в
// tests.json), здесь — вторая, на случай запуска руками.
if (withdrawSandboxDirEnv()) {
  console.log("[сценарий] снимаю HK_SANDBOX_DIR: замок мьютит и перекрашивает голос, корпус ему давать нельзя")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `voice-state-visible-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
const errors: string[] = []
// След замен объекта расписания: «load fetch» — перезагрузка, «voice-state patch» — оптимистичное
// наложение, «voiceState merge» — клиентское слияние секции.
const replaced: string[] = []

const api = async (aPath: string, aInit?: RequestInit): Promise<Response> => fetch(`${sandbox.baseUrl}${aPath}`, aInit)

/** Что несёт ДАМП — то, за что отвечает dumpGnauralSchedule (место починки по слову владельца). */
const dumpFields = async (aVoiceId: number): Promise<VoiceFields> => {
  const res = await api(`/api/audio/schedule?path=${encodeURIComponent(fixture)}`)
  if (!res.ok) throw new Error(`дамп не отдан: HTTP ${res.status}`)
  const data = (await res.json()) as { voices: Record<string, unknown>[] }
  const voice = data.voices.find((aVoice) => aVoice.id === aVoiceId) ?? {}
  return { muted: voice.muted, hidden: voice.hidden, color: voice.color }
}

/** Что видит ИНТЕРФЕЙС — расписание в сторе, откуда читают все пять читателей состояния голоса. */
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

const readSection = async (aProjectId: string): Promise<Record<string, VoiceFields> | null> => {
  const res = await api(`/api/projects/section?id=${encodeURIComponent(aProjectId)}&name=voiceState`)
  if (!res.ok) throw new Error(`секция не прочитана: HTTP ${res.status}`)
  return ((await res.json()) as { value: Record<string, VoiceFields> | null }).value
}

const waitFor = async <T>(aRead: () => Promise<T>, aOk: (aValue: T) => boolean, aMs: number): Promise<T> => {
  const deadline = Date.now() + aMs
  for (;;) {
    const value = await aRead()
    if (aOk(value) || Date.now() >= deadline) return value
    await new Promise((aResolve) => setTimeout(aResolve, 150))
  }
}

/** Затишье по УСЛОВИЮ: расписание не заменялось `aQuietMs` подряд. Не секундомер — признак того,
 *  что каскад write-through (своя перезагрузка + ответ наблюдателя файла) отыграл до конца. */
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

const openTrackEditor = async (aPage: Page): Promise<void> => {
  const view = aPage.locator(".track-editor-view")
  if (!(await view.isVisible().catch(() => false))) {
    await aPage.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  }
  await view.waitFor({ timeout: 20_000 })
  const body = view.locator(".track-editor-view__voice-body").first()
  if (!(await body.isVisible().catch(() => false))) {
    await view.locator(".q-expansion-item").first().locator(".q-item").first().click()
  }
  await body.waitFor({ timeout: 10_000 })
}

try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(`(() => {
    localStorage.setItem(${JSON.stringify(viewKey("panel-track-editor-mode"))}, 'floating')
    localStorage.setItem(${JSON.stringify(viewKey("panel-track-editor-float"))}, JSON.stringify({ x: 20, y: 180, w: 860, h: 780 }))
  })()`)

  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  page.on("console", (aMsg) => {
    const text = aMsg.text()
    if (text.includes("schedule object replaced")) {
      replaced.push(text.replace(/^.*replaced \(([^)]*)\).*$/u, "$1"))
    }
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
  // Первое открытие ЗАСЕВАЕТ секцию значениями файла отложенной записью. Ждать её обязательно:
  // засев, приземлившийся позже жеста, затёр бы волю проекта, и красный был бы не по делу.
  await waitFor(() => readSection(projectId), (aValue) => aValue !== null, 20_000)

  // --- [A] ЖЕСТ ЖИВЫМ ПУТЁМ + ПРЕДУСЛОВИЯ -------------------------------------------------------
  block("[A] состояние ставится живым жестом — тумблер «Без звука» в «Редакторе трека»")
  await openTrackEditor(page)
  const muteToggle = page.locator(".track-editor-view__voice-body").first().locator('.q-toggle:has-text("Без звука")')
  await muteToggle.waitFor({ timeout: 15_000 })

  const beforeGesture = await muteToggle.getAttribute("aria-checked")
  check("предусловие: до жеста тумблер ВЫКЛЮЧЕН", beforeGesture === "false", `aria-checked=${String(beforeGesture)}`)

  await muteToggle.click()
  // Воля проекта — это то, что легло в секцию. Ждём именно её, а не картинку: картинка и есть
  // предмет спора, и ждать её значило бы сделать проверку кольцевой.
  const sectionAfterGesture = await waitFor(
    () => readSection(projectId),
    (aValue) => Object.values(aValue ?? {}).some((aEntry) => aEntry.muted === true),
    20_000,
  )
  const mutedId = Object.entries(sectionAfterGesture ?? {}).find(([, aEntry]) => aEntry.muted === true)?.[0]
  check(
    "предусловие: воля проекта доехала до секции voiceState (muted=true)",
    mutedId !== undefined,
    `секция: ${JSON.stringify(sectionAfterGesture)}`,
  )
  if (mutedId === undefined) throw new Error("жест не доехал до секции — проверять нечего")
  const voiceId = Number(mutedId)
  info(`голос под замком: id=${voiceId}`)

  const shownAfterGesture = await muteToggle.getAttribute("aria-checked")
  info(`сразу после жеста: тумблер aria-checked=${String(shownAfterGesture)}, в сторе ${fmt(await clientFields(page, voiceId))}`)
  info(`след замен объекта расписания за жест: ${JSON.stringify(replaced)}`)

  // --- [B] ДАМП НЕСЁТ ВОЛЮ ПРОЕКТА --------------------------------------------------------------
  block("[B] дамп расписания несёт волю проекта (буквальная формулировка QA-I44)")
  const dumpAfterGesture = await dumpFields(voiceId)
  info(`GET /api/audio/schedule: ${fmt(dumpAfterGesture)}`)
  check(
    "дамп несёт muted=true, а не значение устаревшего тега файла",
    dumpAfterGesture.muted === true,
    fmt(dumpAfterGesture),
  )

  // --- [C] ОДНА ПРАВКА МОДЕЛИ НЕ ГАСИТ СОСТОЯНИЕ -------------------------------------------------
  block("[C] одна правка модели не гасит состояние голоса")
  const cell = page.locator('.track-editor-view td[data-step-field="baseFreq"][data-step-row] input').first()
  await cell.waitFor({ timeout: 20_000 })
  replaced.length = 0
  await cell.fill(String(Number(await cell.inputValue()) + 11))
  await cell.press("Enter")
  await settle(2500, 40_000)

  const afterEditClient = await clientFields(page, voiceId)
  const afterEditToggle = await muteToggle.getAttribute("aria-checked")
  const afterEditSection = await readSection(projectId)
  info(`след замен объекта расписания за правку: ${JSON.stringify(replaced)}`)
  info(`после правки: в сторе ${fmt(afterEditClient)}, тумблер aria-checked=${String(afterEditToggle)}`)
  info(`секция проекта: ${JSON.stringify(afterEditSection?.[mutedId])}`)

  // Без состоявшейся перезагрузки «состояние уцелело» означало бы лишь, что его никто не трогал.
  check(
    "предусловие: правка ДЕЙСТВИТЕЛЬНО вызвала перезагрузку расписания",
    replaced.some((aWhat) => aWhat.includes("load fetch")),
    `след: ${JSON.stringify(replaced)}`,
  )
  check(
    "предусловие: воля проекта в секции не менялась — гаснет картинка, а не запись",
    afterEditSection?.[mutedId]?.muted === true,
    JSON.stringify(afterEditSection?.[mutedId]),
  )
  check("ГЛАВНОЕ: расписание в интерфейсе всё ещё несёт muted=true", afterEditClient.muted === true, fmt(afterEditClient))
  check("ГЛАВНОЕ: тумблер «Без звука» всё ещё включён", afterEditToggle === "true", String(afterEditToggle))

  // --- [D] ПЕРЕОТКРЫТИЕ ФАЙЛА -------------------------------------------------------------------
  block("[D] переоткрытие файла — отдельный край, оптимистичное наложение его не чинит")
  replaced.length = 0
  await page.reload({ waitUntil: "load" })
  await preloadFixture(page, fixture)
  const afterOpenClient = await waitFor(
    () => clientFields(page, voiceId),
    (aFields) => aFields.muted === true,
    20_000,
  )
  info(`после переоткрытия: в сторе ${fmt(afterOpenClient)}`)
  check("расписание в интерфейсе несёт muted=true сразу после открытия файла", afterOpenClient.muted === true, fmt(afterOpenClient))

  await openTrackEditor(page)
  const reopenedToggle = page.locator(".track-editor-view__voice-body").first().locator('.q-toggle:has-text("Без звука")')
  await reopenedToggle.waitFor({ timeout: 15_000 })
  const afterOpenToggle = await reopenedToggle.getAttribute("aria-checked")
  check("тумблер «Без звука» открыт включённым", afterOpenToggle === "true", String(afterOpenToggle))

  // --- [E] ОХВАТ: hidden и color ----------------------------------------------------------------
  block("[E] охват — те же два поля секции, у которых живого жеста в интерфейсе НЕТ (ставятся записью)")
  const current = (await readSection(projectId)) ?? {}
  await api("/api/projects/section", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: projectId,
      name: "voiceState",
      value: { ...current, [mutedId]: { ...current[mutedId], hidden: WILL_HIDDEN, color: WILL_COLOR } },
    }),
  })
  const withAllThree = await readSection(projectId)
  check(
    "предусловие: секция несёт все три поля",
    withAllThree?.[mutedId]?.muted === true &&
      withAllThree[mutedId]?.hidden === WILL_HIDDEN &&
      withAllThree[mutedId]?.color === WILL_COLOR,
    JSON.stringify(withAllThree?.[mutedId]),
  )

  const dumpAll = await dumpFields(voiceId)
  info(`дамп после записи всех трёх: ${fmt(dumpAll)}`)
  check("дамп несёт hidden из секции", dumpAll.hidden === WILL_HIDDEN, fmt(dumpAll))
  check("дамп несёт color из секции", dumpAll.color === WILL_COLOR, fmt(dumpAll))

  replaced.length = 0
  await page.reload({ waitUntil: "load" })
  await preloadFixture(page, fixture)
  const clientAll = await waitFor(
    () => clientFields(page, voiceId),
    (aFields) => aFields.hidden === WILL_HIDDEN && aFields.color === WILL_COLOR,
    20_000,
  )
  info(`расписание в интерфейсе после открытия: ${fmt(clientAll)}`)
  check("интерфейс видит hidden из секции", clientAll.hidden === WILL_HIDDEN, fmt(clientAll))
  check("интерфейс видит color из секции", clientAll.color === WILL_COLOR, fmt(clientAll))

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "\nscenario-voice-state-visible: OK" : `\nscenario-voice-state-visible: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
