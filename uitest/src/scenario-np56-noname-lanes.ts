// NP5.6 — ЗАМОК ЖИВОЙ ПОЛОВИНЫ NP-D9: ВИД ДОКУМЕНТА, РОДИВШЕГОСЯ ИЗ ЗАГОТОВКИ.
//
// Дословно verify шага: «живое приложение: noname стартует с тремя открытыми графиками (база,
// биения, общий спектр)». Третий график — общий спектр — это живая половина ШАГА NP5.4, которая
// стала достижима только вместе с дорожкой NP5.6, поэтому оба здесь.
//
// ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ, ЧЕГО НЕ ВИДЯТ ЮНИТЫ. Юниты
// (`GnauralCore/ui/composables/np56-noname-lanes.test.ts`, `gtrack-lanes-template.test.ts`,
// `use-overall-graphs.test.ts` и оба сторовых) запирают ПРАВИЛА на подставных сети и хранилище. Они
// не могут сказать, что:
//   * СТАРТ ПРОГРАММЫ вправду доводит метку до слоя дорожек: между `create-default` и перестройкой
//     модели стоят штатная точка выбора файла, загрузка расписания через живой движок
//     (`--dump-schedule`) и computed по кэшу стора — то самое окно «путь сменился, дамп ещё не
//     приехал», в котором метку легче всего потерять;
//   * три графика ВПРАВДУ НА ЭКРАНЕ: «base+beat в модели дорожек» и «две кривые нарисованы» — разные
//     утверждения (между ними `laneGraphsOf`, порядок графиков и `v-show`), а общий спектр вообще
//     живёт за воротами серверного рендера (`hasSpectrogramData`), и юнит о них не знает ничего;
//   * ОБЩАЯ ВОЛНА СВЁРНУТА, а не скрыта: «свёрнут» и «убран» — разные состояния (PW5.8), и
//     различает их только экран (у свёрнутого шапка на месте, стопка спрятана);
//   * ГРАНИЦА ШАГА держится на живом файле владельца: открытый чужой пресет получает ПРЕЖНЕЕ
//     умолчание GT-D13 — одна кривая на тональный голос;
//   * «ОЧИСТИТЬ» возвращает раскладку заготовки поверх той, что владелец только что перекроил, —
//     и делает это на настоящем круге «снести папку проекта → переписать файл → перечитать дамп»,
//     при НЕИЗМЕННОМ пути документа;
//   * раскладка заготовки ПЕРЕЖИВАЕТ ПЕРЕЗАПУСК окна: значит она вправду уехала в секцию проекта, а
//     не осталась случайным состоянием живого синглтона.
//
// ЧЕГО ЭТОТ СЦЕНАРИЙ НЕ ПРОВЕРЯЕТ (названо нарочно):
//   * ЗВУК и содержимое заготовки: байты файла и подписи — предмет NP3.3 и серверного
//     `noname-template.test.ts`, здесь заготовка используется как документ, а не как предмет.
//   * ЖУРНАЛ после «Очистить» (панель пуста, папка снесена) — это verify NP3.3 и его сценарий;
//     повторять тот же круг второй минутой прогона незачем.
//   * ОТКАЗЫ ручек, гонку ответов сервера и «метка живёт одно восстановление» — всё это заперто
//     юнитами, где худший порядок ЗАДАЁТСЯ, а не ожидается от везения.
//   * ЧУЖОЙ ФАЙЛ ПОСЛЕ ЗАГОТОВКИ в смысле localStorage: у дорожек ключ per-path, и чужому документу
//     запись noname недоступна по устройству (у общих блоков ключ общий — это заперто юнитом NP5.4).
//
// ПОЧЕМУ КОРЕНЬ ПОЛЬЗОВАТЕЛЬСКИХ ДАННЫХ ПЕРЕНОСИТСЯ В ПЕСОЧНИЦУ ЯВНО — та же причина, что у
// scenario-np32/np33/np34: noname лежит в `<userDataRoot>/documents/`, а доступ сервера к
// аудиофайлам ограничен заборчиком HK_WRITE_FENCE = `<sandbox>/files`.
//
// Запуск: node src/scenario-np56-noname-lanes.ts [--headed]
import { mkdir, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
// 3377–3392 заняты соседними прогонами; этот сценарий живёт выше.
const PORT = uitestPort(3395)

/** Подъём страницы + сетевой круг + разбор расписания живым движком. */
const OPEN_WAIT_MS = 60_000
/** Снос папки проекта, перезапись файла заготовкой и перечитывание расписания. */
const OPERATION_WAIT_MS = 45_000
/** Серверный рендер общей волны/спектра — ворота `hasSpectrogramData`. */
const RENDER_WAIT_MS = 60_000
/** Пауза после правки: write-through идёт дебаунсом в 250 мс, секции — своим в 500 мс. */
const SETTLE_MS = 1_500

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

// --- что видно на экране ---------------------------------------------------------------------

interface StoreSnapshot {
  readonly selectedPath: string | null
  readonly scheduleError: string | null
  readonly defaultProjectPath: string | null
  readonly newRequest: { readonly nonamePath: string } | null
}

/** Читает сторы через публичный `$pinia` прод-сборки — тем же способом, что app-driver.ts. */
const readStores = (aPage: Page): Promise<StoreSnapshot> =>
  aPage.evaluate((): StoreSnapshot => {
    type Audio = { selectedPath: string | null; gnauralScheduleError: string | null }
    type Startup = { defaultProjectPath: string | null }
    type ProjectNew = { request: { nonamePath: string } | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
      | null
    const stores = root?.__vue_app__?.config.globalProperties.$pinia?._s
    const audio = stores?.get("audio") as Audio | undefined
    const startup = stores?.get("startup-project") as Startup | undefined
    const projectNew = stores?.get("project-new") as ProjectNew | undefined

    return {
      selectedPath: audio?.selectedPath ?? null,
      scheduleError: audio?.gnauralScheduleError ?? null,
      defaultProjectPath: startup?.defaultProjectPath ?? null,
      newRequest: projectNew?.request === undefined || projectNew.request === null
        ? null
        : { nonamePath: projectNew.request.nonamePath },
    }
  })

async function waitForSelected(aPage: Page, aPath: string, aTimeoutMs: number): Promise<StoreSnapshot> {
  const deadline = Date.now() + aTimeoutMs
  let snapshot = await readStores(aPage)
  while (!samePath(snapshot.selectedPath, aPath) && Date.now() < deadline) {
    await aPage.waitForTimeout(200)
    snapshot = await readStores(aPage)
  }

  return snapshot
}

/** Id дорожек В ПОРЯДКЕ ОТРИСОВКИ. Бар дорожки есть у каждой видимой дорожки (SI-D4). */
const laneIds = (aPage: Page): Promise<number[]> =>
  aPage.evaluate(() => [...document.querySelectorAll("[data-gtrack-lane-bar]")]
    .map((aEl) => Number(aEl.getAttribute("data-gtrack-lane-bar"))))

/** Графики ОДНОЙ дорожки по их id (`mode:base`, `mode:beat`, `wave`, `spectrum`). */
const laneGraphIds = (aPage: Page, aLaneId: number): Promise<string[]> =>
  aPage.evaluate((aId) => [...document.querySelectorAll(`[data-graph-lane="${aId}"]`)]
    .map((aEl) => aEl.getAttribute("data-graph-id") ?? ""), aLaneId)

/** Все графики ВСЕХ дорожек — по ним видно и число дорожек, и что в каждой. */
async function laneGraphs(aPage: Page): Promise<string[][]> {
  const ids = await laneIds(aPage)
  const out: string[][] = []
  for (const id of ids) out.push(await laneGraphIds(aPage, id))

  return out
}

async function waitLaneGraphsWhere(
  aPage: Page,
  aOk: (aGraphs: string[][]) => boolean,
  aTimeoutMs: number,
): Promise<string[][]> {
  const deadline = Date.now() + aTimeoutMs
  let seen = await laneGraphs(aPage)
  while (Date.now() < deadline && !aOk(seen)) {
    await aPage.waitForTimeout(200)
    seen = await laneGraphs(aPage)
  }

  return seen
}

const waitLaneGraphs = (aPage: Page, aExpected: string, aTimeoutMs: number): Promise<string[][]> =>
  waitLaneGraphsWhere(aPage, (aGraphs) => JSON.stringify(aGraphs) === aExpected, aTimeoutMs)

/** Стопка общей ВОЛНЫ: она под `v-show`, поэтому «свёрнута» = в разметке есть, а на экране нет. */
const overallWaveStack = (aPage: Page): Locator =>
  aPage.locator('.audio-page__waveform-stack[data-block-id="overall-wave"]').first()
const overallSpectrumStack = (aPage: Page): Locator =>
  aPage.locator('.audio-page__spectrogram-stack[data-block-id="overall-spectrum"]').first()
/** Шапка блока — то, что отличает СВЁРНУТЫЙ блок от УБРАННОГО (PW5.8): у убранного её нет. */
const overallWaveHeader = (aPage: Page): Locator =>
  aPage.locator('.tracks-panel__overall-header[data-block-id="overall-wave"]').first()

const isVisible = (aLocator: Locator): Promise<boolean> => aLocator.isVisible().catch(() => false)

async function waitVisible(aLocator: Locator, aTimeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + aTimeoutMs
  while (Date.now() < deadline) {
    if (await isVisible(aLocator)) return true
    await new Promise((aResolve) => setTimeout(aResolve, 200))
  }

  return false
}

// --- жесты -------------------------------------------------------------------------------------

/** Первая базовая частота ПЕРВОГО голоса прямо из файла — оракул «правка дошла до диска». */
async function firstBaseFreq(aPath: string): Promise<string | null> {
  const xml = await readFile(aPath, "utf8").catch(() => null)
  if (xml === null) return null
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return /<entry\b[^>]*\bbasefreq="([\d.]+)"/.exec(voice)?.[1] ?? null
}

async function waitFileBaseFreq(aPath: string, aValue: string, aTimeoutMs = 15_000): Promise<string | null> {
  const deadline = Date.now() + aTimeoutMs
  let current = await firstBaseFreq(aPath)
  while (Date.now() < deadline && current !== aValue) {
    await new Promise((aResolve) => setTimeout(aResolve, 200))
    current = await firstBaseFreq(aPath)
  }

  return current
}

const cell = (aPage: Page, aRow: string): Locator =>
  aPage.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()

/** Открыть редактор дорожки — идемпотентно (кнопка ТОГГЛ; приём scenario-np33). */
async function openTrackEditor(aPage: Page): Promise<void> {
  const field = cell(aPage, "0:0")
  if (await field.isVisible().catch(() => false)) return
  await aPage.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 20_000 })
  await field.waitFor({ timeout: 20_000 })
}

/** Правка с уходом фокуса — единственный путь, который сегодня надёжно фиксируется (F-0002). */
async function editFirstPoint(aPage: Page, aValue: string): Promise<void> {
  await cell(aPage, "0:0").fill(aValue)
  await cell(aPage, "0:0").press("Enter")
  await cell(aPage, "0:1").click()
  await aPage.waitForTimeout(SETTLE_MS)
}

/**
 * Снять режим дорожки в её выпадашке. Строки идут в каноническом порядке GTRACK_MODES
 * (`['base','beat','volume','balance']`, `gtrack-render.ts`), поэтому адресуются номером: своего
 * класса у строки режима нет, а подписи зависят от языка (приём scenario-np34/np52).
 */
async function toggleLaneMode(aPage: Page, aLaneId: number, aModeIndex: number): Promise<void> {
  await aPage.locator(`[data-gtrack-lane-bar="${aLaneId}"] .lane-view__caret`).first().click({ timeout: 20_000 })
  const menu = aPage.locator(".lane-view__menu").first()
  await menu.waitFor({ timeout: 20_000 })
  await menu.locator(".lane-view__mode-row .lane-view__mode-box").nth(aModeIndex).click({ timeout: 20_000 })
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(600)
}

/** Раздел «Проект» опознаётся по соседу, которого нет ни в корне, ни в списке недавних (приём NP3.3). */
const PROJECT_SECTION = '.app-menu-list:has(.q-item i:text-is("save_as"))'

/** НАСТОЯЩИЙ ЖЕСТ ВЛАДЕЛЬЦА: Меню → Проект → «Новый». Пункты адресуются иконками, а не подписями. */
async function invokeProjectNew(aPage: Page): Promise<void> {
  await aPage.locator(".audio-page__menu-file").first().click({ timeout: 20_000 })
  await aPage.locator('.app-menu-list .q-item:has(i:text-is("folder_special"))').first().click({ timeout: 20_000 })
  const section = aPage.locator(PROJECT_SECTION).first()
  const item = section.locator('.q-item:has(i:text-is("note_add"))').first()
  try {
    await item.waitFor({ timeout: 20_000 })
  } catch (aError) {
    // Провал ОБВЯЗКИ, не вердикт теста (ADB-D4): голый таймаут молчит о том, что не случилось.
    const diag = await aPage.evaluate(() => [...document.querySelectorAll(".app-menu-list")].map(
      (aList) => [...aList.querySelectorAll(".q-item")].map(
        (aItem) => [...aItem.querySelectorAll("i")].map((i) => i.textContent).join("/"),
      ),
    ))
    throw new Error(`пункт «Новый» не найден в разделе «Проект»: ${JSON.stringify(diag)} (исходно: ${String(aError)})`)
  }
  await item.click({ timeout: 20_000 })
}

const clearButton = (aPage: Page): Locator => aPage.locator('[data-testid="project-new-clear"]').first()

/** Раскладка заготовки NP-D9 глазами экрана: одна дорожка, две кривые. */
const TEMPLATE_GRAPHS = JSON.stringify([["mode:base", "mode:beat"]])
/** Прежнее умолчание GT-D13: по одной кривой на каждый тональный голос чужого файла. */
const FOREIGN_GRAPHS = JSON.stringify([["mode:base"], ["mode:base"]])

const sandboxDir = join(tmpdir(), "mindwave-uitest", `np56-lanes-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
const errors: string[] = []

try {
  // ── ФАЗА 0. ПРЕДУСЛОВИЕ ───────────────────────────────────────────────────────────────────────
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

  // Контекст ОДИН на весь прогон: раскладка дорожек живёт и в секции проекта, и в per-path записи
  // localStorage, и вторая половина утверждения («не наследуется от прошлой работы») проверяема
  // только в окне, которое эту запись уже накопило.
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript((aKeyPrefix: string) => {
    // Редактор дорожки — плавающим в известном месте: доковые ячейки зависят от раскладки владельца
    // (приём scenario-np33/np34), а стопка графиков — предмет измерения, и её ширину двигать нельзя.
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 240, w: 800, h: 620 },
      "project-new": { x: 900, y: 700, w: 560, h: 320 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-mode`, "floating")
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-float`, JSON.stringify(rect))
    }
  }, viewKeyPrefix())

  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const started = await waitForSelected(page, nonamePath, OPEN_WAIT_MS)
  check("предусловие: старт открыл noname и путь заготовки известен клиенту",
    samePath(started.defaultProjectPath, nonamePath) && started.scheduleError === null,
    `${String(started.defaultProjectPath)} / ${String(started.scheduleError)}`)

  // ── ФАЗА 1. ТРИ ОТКРЫТЫХ ГРАФИКА (дословно из verify) ─────────────────────────────────────────
  console.log("\n[1] Старт: noname открывается с базой, биениями и общим спектром")
  const startGraphs = await waitLaneGraphs(page, TEMPLATE_GRAPHS, OPEN_WAIT_MS)

  // ГЛАВНАЯ ПРОВЕРКА ШАГА. «Дорожка на голос с modes ['base','beat']» — на экране это ровно две
  // кривые у единственной дорожки единственного голоса заготовки.
  check("ЗАГОТОВКА: у голоса ОДНА дорожка, и в ней БАЗА и БИЕНИЯ",
    JSON.stringify(startGraphs) === TEMPLATE_GRAPHS, JSON.stringify(startGraphs))

  // Третий график — живая половина NP5.4, достижимая только вместе с этой.
  const spectrumShown = await waitVisible(overallSpectrumStack(page), RENDER_WAIT_MS)
  check("ЗАГОТОВКА: общий СПЕКТР открыт (третий график)", spectrumShown, `видна стопка: ${spectrumShown}`)
  const waveHeader = await isVisible(overallWaveHeader(page))
  const waveStack = await isVisible(overallWaveStack(page))
  // «Свёрнута», а НЕ «убрана» (PW5.8): шапка на месте, стопка спрятана. Убранный блок исчез бы
  // вместе с шапкой, и владелец нового проекта не увидел бы, чем он вообще располагает.
  check("ЗАГОТОВКА: общая ВОЛНА свёрнута — шапка на месте, стопка спрятана",
    waveHeader && !waveStack, `шапка=${waveHeader} стопка=${waveStack}`)

  // ── ФАЗА 2. ЧУЖОЙ ФАЙЛ — ГРАНИЦА ШАГА (NP-D9: «GT-D13 не меняется») ──────────────────────────
  console.log("\n[2] Чужой файл владельца открывается ПО-СТАРОМУ")
  await preloadFixture(page, fixture)
  const foreignGraphs = await waitLaneGraphs(page, FOREIGN_GRAPHS, OPEN_WAIT_MS)
  check("ЧУЖОЙ ФАЙЛ: по одной кривой (база) на каждый тональный голос — умолчание GT-D13",
    JSON.stringify(foreignGraphs) === FOREIGN_GRAPHS, JSON.stringify(foreignGraphs))

  // ── ФАЗА 3. «ОЧИСТИТЬ» ВОЗВРАЩАЕТ РАСКЛАДКУ ЗАГОТОВКИ ────────────────────────────────────────
  console.log("\n[3] «Очистить»: раскладка не наследуется от прошлой работы")
  await preloadFixture(page, nonamePath)
  const backToNoname = await waitForSelected(page, nonamePath, OPEN_WAIT_MS)
  check("предусловие: редактор вернулся в noname",
    samePath(backToNoname.selectedPath, nonamePath), String(backToNoname.selectedPath))
  const laneBefore = (await laneIds(page))[0]!

  // ВЛАДЕЛЕЦ ПЕРЕКРАИВАЕТ РАСКЛАДКУ, И ИМЕННО «ГРОМКОСТЬЮ» — режимом, которого у заготовки НЕТ
  // НИКОГДА (NP-D9 называет ровно base+beat). Снять «биения» было бы негодной порчей: без правки
  // раскладка заготовки — это и есть base+beat, и «после Очистить снова base+beat» прошло бы
  // НАСЛЕДОВАНИЕМ прошлой работы, то есть ровно тем, что шаг и запрещает. Измерено: на сборке до
  // правки этот сценарий со снятыми «биениями» был зелёным в фазах 3 и 4 (память «Assertions that
  // pass by themselves»).
  await toggleLaneMode(page, laneBefore, 2)
  const spoiled = await waitLaneGraphsWhere(page, (aGraphs) => aGraphs[0]?.includes("mode:volume") === true, 10_000)
  check("предусловие: владелец добавил кривую «Громкость» — раскладка отличается от заготовки",
    spoiled[0]?.includes("mode:volume") === true, JSON.stringify(spoiled))

  // …и правит точку, чтобы у «Нового» было о чём спрашивать (NP-D3: «подтверждение только при
  // наличии данных»). Заодно это и есть «прошлая работа», от которой раскладка не должна наследоваться.
  await openTrackEditor(page)
  await editFirstPoint(page, "333")
  check("предусловие: правка дошла до файла noname",
    (await waitFileBaseFreq(nonamePath, "333")) === "333", String(await firstBaseFreq(nonamePath)))

  await invokeProjectNew(page)
  await clearButton(page).waitFor({ timeout: 20_000 })
  const asked = await readStores(page)
  check("предусловие: «Новый» спросил и адресован заготовке",
    asked.newRequest !== null && samePath(asked.newRequest.nonamePath, nonamePath),
    JSON.stringify(asked.newRequest))

  await clearButton(page).click({ timeout: 20_000 })
  const afterClear = await waitLaneGraphs(page, TEMPLATE_GRAPHS, OPERATION_WAIT_MS)

  // ГЛАВНАЯ ПРОВЕРКА ФАЗЫ: путь документа НЕ МЕНЯЛСЯ, папка проекта снесена, а под тем же ключом
  // localStorage лежит раскладка, которую владелец только что перекроил.
  check("ОЧИСТИТЬ: раскладка вернулась к заготовке (база + биения), а не к прошлой работе",
    JSON.stringify(afterClear) === TEMPLATE_GRAPHS, JSON.stringify(afterClear))
  const clearedState = await readStores(page)
  check("ОЧИСТИТЬ: редактор остался на noname и расписание прочитано без ошибки",
    samePath(clearedState.selectedPath, nonamePath) && clearedState.scheduleError === null,
    `${String(clearedState.selectedPath)} / ${String(clearedState.scheduleError)}`)

  // ── ФАЗА 4. РАСКЛАДКА ПРИНАДЛЕЖИТ ПРОЕКТУ, А НЕ СЕАНСУ ───────────────────────────────────────
  //
  // Перезапуск окна: `create-default` ответит `created: false` (файл лежит), метки заготовки не
  // будет вовсе — значит base+beat обязаны приехать ИЗ СЕКЦИИ, записанной при рождении документа.
  // Без этой фазы зелёное выше могло бы означать «состояние живого синглтона», а не принадлежность.
  console.log("\n[4] Перезапуск окна: раскладка приехала из проекта, а не из сеанса")
  await page.waitForTimeout(SETTLE_MS)
  await page.reload({ waitUntil: "load" })
  const reopened = await waitForSelected(page, nonamePath, OPEN_WAIT_MS)
  check("предусловие: после перезапуска редактор снова в noname",
    samePath(reopened.selectedPath, nonamePath) && reopened.scheduleError === null,
    `${String(reopened.selectedPath)} / ${String(reopened.scheduleError)}`)
  const afterRestart = await waitLaneGraphs(page, TEMPLATE_GRAPHS, OPEN_WAIT_MS)
  check("ПЕРЕЗАПУСК: дорожка заготовки на месте — раскладка принадлежит проекту",
    JSON.stringify(afterRestart) === TEMPLATE_GRAPHS, JSON.stringify(afterRestart))
  const spectrumAfterRestart = await waitVisible(overallSpectrumStack(page), RENDER_WAIT_MS)
  check("ПЕРЕЗАПУСК: общий спектр по-прежнему открыт, а волна свёрнута",
    spectrumAfterRestart && !(await isVisible(overallWaveStack(page))),
    `спектр=${spectrumAfterRestart} волна=${await isVisible(overallWaveStack(page))}`)

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-np56-noname-lanes: OK" : `scenario-np56-noname-lanes: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
