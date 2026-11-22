// NP3.2 — замок старта: ЗАПУСК ПРОГРАММЫ ОТКРЫВАЕТ noname, ВОЗВРАТ НА ВКЛАДКУ — НЕТ.
//
// Ровно то, что названо в verify шага: «старт → noname открыт; после открытия другого файла и
// перезапуска — снова noname; uitest-замок старта».
//
// editor-tabs ET-D26 (слово владельца 2026-10-28: «Вкладки, как в ET-D6»): часть «перезапуск — снова
// noname» ПЕРЕПИСАНА. С вкладками перезапуск открывает те же вкладки и ту же активную (ET-D6), а noname
// при старте — только если сохранённых вкладок нет. Фаза 3а запирает первое, фаза 3б — второе (и
// прежнее «вчерашний noname не пересоздан»).
//
// ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ, ЧЕГО НЕ ВИДЯТ ЮНИТЫ. Юниты (GnauralCore/ui/composables/
// startup-default-project.test.ts и ui/stores/startup-project.test.ts) запирают ПРАВИЛО и СТОР.
// Они не могут сказать, что:
//   * правило вообще подключено к живой странице — у стора есть вызывающий, и он зовёт его на
//     каждом монтировании (память «Lock the live gesture path»);
//   * возврат на вкладку РАЗМОНТИРУЕТ AudioPage на самом деле (вкладки хоста живут без keep-alive —
//     это утверждение о хосте, а не о нашем коде, и проверить его можно только живым окном);
//   * то, что сервер записал в noname, редактор действительно открывает: расписание грузится, и
//     ошибки расписания нет.
//
// ЧЕГО ЭТОТ СЦЕНАРИЙ НЕ ПРОВЕРЯЕТ (названо нарочно):
//   * СОДЕРЖИМОЕ заготовки — один binaural с двумя точками умолчаний. Это предмет NP2.1, и оно уже
//     заперто там через живой Gnaural.exe (--validate-strict/--dump-schedule).
//   * поведение при живой сессии движка («окно подняли поверх играющего») — звук в сценарии не
//     запускается вовсе; эта ветка заперта юнитом.
//   * отказ ручки (старый сервер) — в песочнице сервер всегда свой, свежий; отказ заперт юнитом.
//   * диалог «Проект → Новый» и «Очистить» — это NP3.3, их здесь нет.
//
// ПОЧЕМУ КОРЕНЬ ПОЛЬЗОВАТЕЛЬСКИХ ДАННЫХ ПЕРЕНОСИТСЯ В ПЕСОЧНИЦУ ЯВНО. noname лежит по NP-D1 в
// `<userDataRoot>/documents/`, а в песочнице `userDataRoot` по умолчанию — `<sandbox>/localappdata/
// KKSoundCore` (LOCALAPPDATA подменён в sandbox.ts). При этом ДОСТУП К АУДИОФАЙЛАМ у сервера
// ограничен заборчиком HK_WRITE_FENCE = `<sandbox>/files` (server.ts: getAudioAccessRoots), и
// `GET /api/audio/schedule?path=…` для файла вне заборчика отвечает 403 «outside the allowed roots».
// То есть сам noname создался бы, а расписание его не загрузилось бы — и сценарий мерил бы не то.
// Поэтому корень данных переставляется штатной ручкой `PATCH /api/project-settings` внутрь
// заборчика, ДО подъёма окна. Заборчик при этом не ослаблен: `<filesDir>/userdata` — это песочница.
//
// Запуск: node src/scenario-np32-startup-noname.ts [--headed]
import { mkdir, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)

/** Сколько ждать появления noname в выборе: подъём страницы + сетевой круг + разбор расписания. */
const NONAME_WAIT_MS = 60_000
/** Затишье после возврата на вкладку: «не открылся» обязано означать «не открылся», а не «не успел».
 *  Берётся кратно больше наблюдавшегося круга create-default (единицы-десятки мс на петле). */
const TAB_RETURN_QUIET_MS = 4_000

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

/** Пути с диска и из стора приходят с разными разделителями и регистром буквы диска. */
const samePath = (aLeft: string | null, aRight: string | null): boolean =>
  aLeft !== null && aRight !== null &&
  aLeft.replace(/\\/g, "/").toLowerCase() === aRight.replace(/\\/g, "/").toLowerCase()

interface StoreSnapshot {
  readonly tabs: readonly string[]
  readonly selectedPath: string | null
  readonly displayFilePath: string | null
  readonly recentFiles: readonly string[]
  readonly scheduleError: string | null
  readonly startupState: string | null
  readonly defaultProjectPath: string | null
}

/** Читает сторы через публичный `$pinia` прод-сборки — тем же способом, что app-driver.ts. */
const readStores = (aPage: Page): Promise<StoreSnapshot> =>
  aPage.evaluate((): StoreSnapshot => {
    type Audio = {
      editorTabs: readonly { path: string }[]
      selectedPath: string | null
      displayFilePath: string | null
      recentFiles: string[]
      gnauralScheduleError: string | null
    }
    type Startup = { state: string; defaultProjectPath: string | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
      | null
    const stores = root?.__vue_app__?.config.globalProperties.$pinia?._s
    const audio = stores?.get("audio") as Audio | undefined
    const startup = stores?.get("startup-project") as Startup | undefined

    return {
      tabs: audio === undefined ? [] : audio.editorTabs.map((aTab) => aTab.path),
      selectedPath: audio?.selectedPath ?? null,
      displayFilePath: audio?.displayFilePath ?? null,
      recentFiles: audio === undefined ? [] : [...audio.recentFiles],
      scheduleError: audio?.gnauralScheduleError ?? null,
      startupState: startup?.state ?? null,
      defaultProjectPath: startup?.defaultProjectPath ?? null,
    }
  })

interface CreateDefaultCall {
  readonly created: boolean | null
  readonly status: number
}

/** След обращений к ручке ЗА ТЕКУЩИЙ ЗАПУСК окна: init-скрипт переустанавливается на каждой
 *  навигации, поэтому после reload счётчик начинается заново — это ровно то, что нужно мерить. */
const readCreateDefaultCalls = (aPage: Page): Promise<CreateDefaultCall[]> =>
  aPage.evaluate(() => (window as unknown as { __np32Calls: CreateDefaultCall[] }).__np32Calls ?? [])

async function waitForSelected(aPage: Page, aPath: string, aTimeoutMs: number): Promise<StoreSnapshot> {
  const deadline = Date.now() + aTimeoutMs
  let snapshot = await readStores(aPage)
  while (!samePath(snapshot.selectedPath, aPath) && Date.now() < deadline) {
    await aPage.waitForTimeout(200)
    snapshot = await readStores(aPage)
  }

  return snapshot
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `np32-startup-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
const errors: string[] = []

try {
  // Корень пользовательских данных — ВНУТРЬ заборчика (см. шапку), штатной ручкой и до окна.
  const userDataRoot = join(sandbox.filesDir, "userdata")
  await mkdir(userDataRoot, { recursive: true })
  const settingsResponse = await fetch(`${sandbox.baseUrl}/api/project-settings`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userDataRoot }),
  })
  const settingsBody = (await settingsResponse.json()) as { effectiveUserDataRoot?: string }
  check(
    "предусловие: корень пользовательских данных переставлен внутрь песочницы",
    settingsResponse.status === 200 && samePath(settingsBody.effectiveUserDataRoot ?? null, userDataRoot),
    `status=${settingsResponse.status} effective=${String(settingsBody.effectiveUserDataRoot)}`,
  )
  const nonamePath = join(userDataRoot, "documents", "noname.gnaural")
  info(`ожидаемый noname: ${nonamePath}`)
  info(`фикстура владельца: ${fixture}`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Счётчик обращений к ручке. Патч fetch, а не сетевой перехват Playwright: измеряется поведение
  // страницы, а ответ обязан прийти настоящий, от сервера песочницы.
  await context.addInitScript(`(() => {
    window.__np32Calls = []
    const originalFetch = window.fetch
    window.fetch = async function (aInput, aInit) {
      const url = String(typeof aInput === 'string' ? aInput : (aInput && aInput.url) || '')
      const response = await originalFetch.call(this, aInput, aInit)
      if (url.includes('/api/projects/create-default')) {
        let created = null
        try {
          created = (await response.clone().json()).created
        } catch {
          created = null
        }
        window.__np32Calls.push({ created, status: response.status })
      }
      return response
    }
  })()`)

  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))

  // ── ФАЗА 1. ЗАПУСК ПРОГРАММЫ ──────────────────────────────────────────────────────────────────
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const started = await waitForSelected(page, nonamePath, NONAME_WAIT_MS)

  check("СТАРТ: выбран noname", samePath(started.selectedPath, nonamePath), String(started.selectedPath))
  check("СТАРТ: редактор показывает его же", samePath(started.displayFilePath, nonamePath), String(started.displayFilePath))
  check("СТАРТ: стор старта отчитался «открыт»", started.startupState === "opened", String(started.startupState))
  check(
    "СТАРТ: путь взят из ответа сервера, а не собран клиентом",
    samePath(started.defaultProjectPath, nonamePath),
    String(started.defaultProjectPath),
  )
  check("СТАРТ: noname попал в «недавние» (п.13 владельца)", started.recentFiles.some((aPath) => samePath(aPath, nonamePath)))
  // Расписание, которое сервер собрал из умолчаний, редактор действительно прочитал: иначе выбор
  // был бы «зелёным», а на экране стояла бы ошибка загрузки.
  check("СТАРТ: расписание noname загружено без ошибки", started.scheduleError === null, String(started.scheduleError))

  const fileOnDisk = await stat(nonamePath).then(() => true, () => false)
  check("СТАРТ: файл noname лежит на диске по пути NP-D1", fileOnDisk, nonamePath)

  const firstRunCalls = await readCreateDefaultCalls(page)
  check("СТАРТ: ручка create-default позвана РОВНО один раз", firstRunCalls.length === 1, JSON.stringify(firstRunCalls))
  check("СТАРТ: на пустом месте файл создан (created=true)", firstRunCalls[0]?.created === true, JSON.stringify(firstRunCalls))

  // ── ФАЗА 2. ВЛАДЕЛЕЦ ОТКРЫВАЕТ СВОЙ ФАЙЛ И УХОДИТ/ВОЗВРАЩАЕТСЯ НА ВКЛАДКУ ──────────────────────
  await preloadFixture(page, fixture)
  const afterOpen = await readStores(page)
  check("предусловие: файл владельца открыт", samePath(afterOpen.selectedPath, fixture), String(afterOpen.selectedPath))

  // Настоящий жест: клик по вкладке хоста. Вкладки живут без keep-alive, поэтому это РЕАЛЬНОЕ
  // размонтирование и повторное монтирование AudioPage — то самое, что нельзя путать со стартом.
  await page.locator(".q-tab", { hasText: "Настройки" }).first().click()
  // F-0122: было waitForTimeout(500) — в ночном прогоне под нагрузкой переход не успевал, и предусловие падало
  // ложно. Ждём само размонтирование, со сроком.
  const unmountDeadline = Date.now() + 15_000
  while ((await page.locator(".audio-page").count()) > 0 && Date.now() < unmountDeadline) await page.waitForTimeout(100)
  const audioPageGone = (await page.locator(".audio-page").count()) === 0
  check("предусловие: уход на другую вкладку РАЗМОНТИРОВАЛ страницу Аудио", audioPageGone)

  await page.locator(".q-tab", { hasText: "Аудио" }).first().click()
  await page.waitForTimeout(TAB_RETURN_QUIET_MS)
  const afterReturn = await readStores(page)
  const returnCalls = await readCreateDefaultCalls(page)

  // ГЛАВНАЯ ПРОВЕРКА ЭТОЙ ФАЗЫ.
  check(
    "ВОЗВРАТ НА ВКЛАДКУ: остался файл владельца, noname НЕ подставлен",
    samePath(afterReturn.selectedPath, fixture),
    String(afterReturn.selectedPath),
  )
  check(
    "ВОЗВРАТ НА ВКЛАДКУ: ручка create-default не позвана второй раз",
    returnCalls.length === 1,
    JSON.stringify(returnCalls),
  )

  // ── ФАЗА 3а. ПЕРЕЗАПУСК С ВКЛАДКАМИ (ET-D6, ET-D26) ─────────────────────────────────────────────
  // Перезагрузка окна — новый экземпляр приложения, то есть новый запуск программы: новые сторы,
  // новый признак старта, счётчик обращений начинается заново (init-скрипт ставится снова). Вкладки
  // прошлого запуска (noname и файл владельца, активен файл) лежат в ключе вида — они и возвращаются.
  await page.reload({ waitUntil: "load" })
  const restarted = await waitForSelected(page, fixture, NONAME_WAIT_MS)
  // F-0122 (R-2026-11-22-01): вкладки восстанавливаются раньше, чем старт спрашивает путь noname, — чтение счётчика
  // сразу после восстановления видело [] (гонка теста, не программы). Ждём само обращение, со сроком; потом ещё
  // секунду — второе обращение, если оно есть, тоже должно попасть в счёт («ОДИН раз»).
  const restartCallsDeadline = Date.now() + NONAME_WAIT_MS
  while ((await readCreateDefaultCalls(page)).length === 0 && Date.now() < restartCallsDeadline) await page.waitForTimeout(200)
  await page.waitForTimeout(1000)
  const restartCalls = await readCreateDefaultCalls(page)

  check(
    "ПЕРЕЗАПУСК: те же вкладки — noname и файл владельца (ET-D6)",
    restarted.tabs.some((aPath) => samePath(aPath, nonamePath)) && restarted.tabs.some((aPath) => samePath(aPath, fixture)),
    JSON.stringify(restarted.tabs),
  )
  check("ПЕРЕЗАПУСК: активна та же — файл владельца (ET-D6)", samePath(restarted.selectedPath, fixture), String(restarted.selectedPath))
  // Редактор занят восстановленной вкладкой — noname не открыт; ручка create-default зовётся ОДИН раз и
  // только затем, чтобы узнать путь noname («Проект → Новый», «Сохранить как» noname, ET-D26): вчерашний
  // noname при этом не пересоздан.
  check("ПЕРЕЗАПУСК: путь noname узнан, noname не пересоздан (create-default один раз, created=false)",
    restartCalls.length === 1 && restartCalls[0]?.created === false, JSON.stringify(restartCalls))
  check("ПЕРЕЗАПУСК: расписание загружено без ошибки", restarted.scheduleError === null, String(restarted.scheduleError))

  // ── ФАЗА 3б. ПЕРЕЗАПУСК БЕЗ ВКЛАДОК — КАК СЕГОДНЯ: noname ───────────────────────────────────────
  // Список вкладок пуст (ключ вида снят — так выглядит первый запуск после обновления или после
  // закрытия всех вкладок): старт открывает noname, и вчерашний noname НЕ пересоздаётся.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.endsWith("editor-tabs")) localStorage.removeItem(key)
  })
  await page.reload({ waitUntil: "load" })
  const emptyStart = await waitForSelected(page, nonamePath, NONAME_WAIT_MS)
  const emptyCalls = await readCreateDefaultCalls(page)

  check(
    "ПЕРЕЗАПУСК БЕЗ ВКЛАДОК: снова noname, а НЕ последний открытый файл (SF20 цел)",
    samePath(emptyStart.selectedPath, nonamePath),
    String(emptyStart.selectedPath),
  )
  check(
    "ПЕРЕЗАПУСК БЕЗ ВКЛАДОК: файл владельца при этом остался в «недавних»",
    emptyStart.recentFiles.some((aPath) => samePath(aPath, fixture)),
    JSON.stringify(emptyStart.recentFiles),
  )
  check("ПЕРЕЗАПУСК БЕЗ ВКЛАДОК: ручка позвана ровно один раз", emptyCalls.length === 1, JSON.stringify(emptyCalls))
  // «уже лежал, и его НЕ тронули» — старт не имеет права затирать вчерашнюю работу владельца.
  check(
    "ПЕРЕЗАПУСК БЕЗ ВКЛАДОК: noname НЕ пересоздан (created=false)",
    emptyCalls[0]?.created === false,
    JSON.stringify(emptyCalls),
  )
  check("ПЕРЕЗАПУСК БЕЗ ВКЛАДОК: расписание загружено без ошибки", emptyStart.scheduleError === null, String(emptyStart.scheduleError))

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-np32-startup-noname: OK" : `scenario-np32-startup-noname: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
