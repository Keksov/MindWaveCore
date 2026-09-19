// NP5.2 — ЗАМОК ЖИВОЙ ПОЛОВИНЫ «ДОБАВИТЬ ГОЛОС» И «УДАЛИТЬ ГОЛОС».
//
// Дословно verify шага: «живое приложение: добавить голос → шаг voice-add в журнале, дорожка
// base+beat; удалить последний → подтверждение → проект без голосов → undo возвращает».
//
// ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ, ЧЕГО НЕ ВИДЯТ ЮНИТЫ. Юниты (`GnauralCore/ui/composables/voice-actions.test.ts`
// и `editor-commands.test.ts`) запирают ПРАВИЛА: раскладку новой дорожки, границу подтверждения,
// адресата, состав и порядок разделов меню. Они не могут сказать, что:
//   * кнопка тулбара и пункт меню ВООБЩЕ ЕСТЬ на экране и доходят до диалога — жест идёт через
//     реестр команд, проп `commands`, сборку меню и AppMenuList, и ни одно из этих звеньев юнит не
//     проходит (память «Lock the live gesture path»);
//   * диалог NP5.1, который до этого шага никто не монтировал, вправду монтируется, а его
//     `create(spec)` вправду кем-то слушается (объявленный emit поверх PanelWindow — F-0039/F-0051);
//   * НОВАЯ ДОРОЖКА получила ровно два графика (base+beat) и ни одного соло-графика: это
//     утверждение о том, что значение NP-D9 доехало от чистого модуля через addVoice и planNewLane
//     до разметки;
//   * шаг `voice-add` вправду появился В ЖУРНАЛЕ (журнал живёт на сервере, клиент держит зеркало);
//   * подтверждение — НАСТОЯЩЕЕ окно, «Отмена» в нём вправду ничего не делает, а у голоса с НУЛЁМ
//     точек вопроса нет вовсе (граница NP-D13 на живом жесте, а не на числе в юните);
//   * расписание БЕЗ ЕДИНОГО ГОЛОСА — законное состояние всей цепочки (клиент → write-through →
//     файл), и Ctrl+Z из него возвращает голос ВМЕСТЕ С ДОРОЖКОЙ (вторая половина NP-D6/NP1.4).
//
// ЧЕГО ЭТОТ СЦЕНАРИЙ НЕ ПРОВЕРЯЕТ (названо нарочно):
//   * ЗВУК. Ни один голос здесь не проигрывается: NP-D19 (движок терпит голос без сегментов) —
//     предмет NP1.5 и паскалевских замков, а mute после смены состава заперт юнитами
//     (voice-state-model.test.ts, voice-actions.test.ts) и серверным project-voice-state.test.ts.
//   * СОДЕРЖИМОЕ ФОРМЫ СОЗДАНИЯ (типы, цвет, mono, значения точек) — это NP5.1 и его юнит
//     `voice-create-model.test.ts`; здесь форма используется как дверь, а не как предмет.
//   * «ДУБЛИРОВАТЬ» (NP5.3) и секцию проекта `overallGraphs` (NP5.4) — их ещё нет.
//   * ДОК И ОТРЫВ формы создания: у панели выключен отрыв, место в дереве раскладки проверяет
//     probe-panel-dock.
//
// ПОЧЕМУ ФИКСТУРА, А НЕ noname. Предмет шага — состав голосов открытого документа, и он ни в чём
// не зависит от того, какой это документ. Локальная фикстура `points.gnaural` даёт литеральные
// точки (без preparse-генератора), то есть правки честно персистятся в файл, и он лежит внутри
// забора MW_WRITE_FENCE песочницы.
//
// Запуск: node src/scenario-np52-voice-add-remove.ts [--headed]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { describeMenuSection, menuSection } from "./editor-commands-registry.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3392)

/** Подъём страницы + сетевой круг + разбор расписания. */
const OPEN_WAIT_MS = 60_000
/** Правка расписания: write-through идёт дебаунсом, журнал — своей очередью, дамп перечитывается. */
const OPERATION_WAIT_MS = 30_000
/**
 * Затишье, после которого «окна нет» означает «не появилось», а не «не успело». Диалог Quasar
 * ставится СИНХРОННО из обработчика клика, так что запас здесь кратный, а не подогнанный.
 */
const NO_DIALOG_QUIET_MS = 2_500

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

// --- состояние живого редактора ------------------------------------------------------------------

interface StoreSnapshot {
  /** Голоса ДАМПА открытого расписания (то, что клиент получил от сервера). */
  readonly voiceIds: readonly number[]
  readonly scheduleError: string | null
  readonly selectedPath: string | null
}

const readStores = (aPage: Page): Promise<StoreSnapshot> =>
  aPage.evaluate((): StoreSnapshot => {
    type Audio = {
      selectedPath: string | null
      gnauralScheduleError: string | null
      gnauralSchedule: { voices: { id: number }[] } | null
    }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
      | null
    const audio = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio") as Audio | undefined
    return {
      voiceIds: (audio?.gnauralSchedule?.voices ?? []).map((aVoice) => aVoice.id),
      scheduleError: audio?.gnauralScheduleError ?? null,
      selectedPath: audio?.selectedPath ?? null,
    }
  })

/** Число блоков `<voice>` в ФАЙЛЕ — независимый от клиента оракул «состав доехал до диска». */
async function fileVoiceCount(aPath: string): Promise<number> {
  const xml = await readFile(aPath, "utf8").catch(() => null)
  return xml === null ? -1 : (xml.match(/<voice>/g) ?? []).length
}

async function waitFileVoiceCount(aPath: string, aExpected: number, aTimeoutMs: number): Promise<number> {
  const deadline = Date.now() + aTimeoutMs
  let current = await fileVoiceCount(aPath)
  while (Date.now() < deadline && current !== aExpected) {
    await new Promise((aResolve) => setTimeout(aResolve, 200))
    current = await fileVoiceCount(aPath)
  }
  return current
}

/** Id дорожек В ПОРЯДКЕ ОТРИСОВКИ. Бар дорожки существует у каждой видимой дорожки (SI-D4). */
const laneIds = (aPage: Page): Promise<number[]> =>
  aPage.evaluate(() => [...document.querySelectorAll("[data-gtrack-lane-bar]")]
    .map((aEl) => Number(aEl.getAttribute("data-gtrack-lane-bar"))))

async function waitLaneCount(aPage: Page, aExpected: number, aTimeoutMs: number): Promise<number[]> {
  const deadline = Date.now() + aTimeoutMs
  let ids = await laneIds(aPage)
  while (Date.now() < deadline && ids.length !== aExpected) {
    await aPage.waitForTimeout(150)
    ids = await laneIds(aPage)
  }
  return ids
}

/** Графики ОДНОЙ дорожки по их id (`mode:base`, `mode:beat`, `wave`, `spectrum`). */
const laneGraphIds = (aPage: Page, aLaneId: number): Promise<string[]> =>
  aPage.evaluate((aId) => [...document.querySelectorAll(`[data-graph-lane="${aId}"]`)]
    .map((aEl) => aEl.getAttribute("data-graph-id") ?? ""), aLaneId)

// --- журнал ---------------------------------------------------------------------------------------

/**
 * «Журнал операций» — тоггл; состояние читается из `aria-expanded` самой кнопки (приём NP3.3).
 *
 * ПАНЕЛЬ ОТКРЫВАЕТСЯ ТОЛЬКО НА ВРЕМЯ ЧТЕНИЯ и сразу закрывается. Она плавающая, а весь предмет
 * этого сценария — кнопка тулбара, бары дорожек и их выпадашки, то есть ровно то, что плавающее
 * окно и перекрывает: в первом прогоне оно перехватило клик по «Добавить голос…» (Playwright
 * честно сказал «panel-window intercepts pointer events»). Док вместо плавания сдвинул бы ширину
 * стопки и поменял бы предмет измерения; закрытая панель не меняет ничего.
 */
async function setUndoJournal(aPage: Page, aOpen: boolean): Promise<void> {
  const button = aPage.locator('button[aria-expanded]:has(i:text-is("history"))').first()
  await button.waitFor({ timeout: 20_000 })
  if (((await button.getAttribute("aria-expanded")) === "true") !== aOpen) {
    await button.click({ timeout: 20_000 })
  }
  await aPage.waitForTimeout(aOpen ? 600 : 200)
}

/** Сколько строк журнала помечены этим видом шага. Вид опознаётся ИКОНКОЙ (подписи зависят от
 *  языка): `person_add` — voice-add, `person_remove` — voice-remove (undo-journal-kind-label.ts). */
const journalRowsWithIcon = (aPage: Page, aIcon: string): Promise<number> =>
  aPage.locator(`.undo-journal-panel__list .q-item:has(i:text-is("${aIcon}"))`).count()

/** Открыть журнал, ДОЖДАТЬСЯ ожидаемого числа строк этого вида (журнал живёт на сервере, клиент
 *  держит зеркало — ждать надо условие, а не срок), закрыть и вернуть увиденное. */
async function journalRows(aPage: Page, aIcon: string, aExpected: number, aTimeoutMs: number): Promise<number> {
  await setUndoJournal(aPage, true)
  const deadline = Date.now() + aTimeoutMs
  let count = await journalRowsWithIcon(aPage, aIcon)
  while (Date.now() < deadline && count !== aExpected) {
    await aPage.waitForTimeout(200)
    count = await journalRowsWithIcon(aPage, aIcon)
  }
  await setUndoJournal(aPage, false)
  return count
}

// --- жесты ----------------------------------------------------------------------------------------

/**
 * РАЗДЕЛ МЕНЮ — ИМЕННО ОН, А НЕ «ЛЮБОЙ СПИСОК НА ЭКРАНЕ». Раскрытое подменю уезжает в собственный
 * `q-menu` (телепорт в body), поэтому на экране одновременно живут корневой список, список недавних
 * команд (MRU) и само подменю. Раздел опознаётся по соседу, которого нет ни в корне, ни в MRU:
 * «Сохранить как…» (`save_as`) у «Проекта» и «Свойства» (`edit_note`) у «Голоса» — ни одну из этих
 * команд сценарий не зовёт, поэтому в недавние они не попадают.
 */
const PROJECT_SECTION = '.app-menu-list:has(.q-item i:text-is("save_as"))'
const VOICE_SECTION = '.app-menu-list:has(.q-item i:text-is("edit_note"))'

/** Разделы по РЕЕСТРУ команд — ожидание состава и порядка (NP6.4): литеральные списки были третьей
 *  копией NP-D10 и протухали на первой же законной команде. Довод — в `editor-commands-registry.ts`.
 *  Читаются на старте прогона: негодный разбор обязан упасть здесь, а не стать пустым ожиданием. */
const PROJECT_SECTION_COMMANDS = menuSection("project")
const VOICE_SECTION_COMMANDS = menuSection("voice")

/** Открыть «Меню» → раздел и вернуть иконки его пунктов в порядке отрисовки. */
async function openMenuSection(aPage: Page, aGroupIcon: string, aSectionSelector: string): Promise<string[]> {
  await aPage.locator(".audio-page__menu-file").first().click({ timeout: 20_000 })
  await aPage.locator(`.app-menu-list .q-item:has(i:text-is("${aGroupIcon}"))`).first().click({ timeout: 20_000 })
  const section = aPage.locator(aSectionSelector).first()
  try {
    await section.waitFor({ timeout: 20_000 })
  } catch (aError) {
    // Провал ОБВЯЗКИ, не вердикт теста (ADB-D4): голый таймаут молчит о том, что не случилось.
    const diag = await aPage.evaluate(() => [...document.querySelectorAll(".app-menu-list")].map(
      (aList) => [...aList.querySelectorAll(".q-item")].map(
        (aItem) => `${[...aItem.querySelectorAll("i")].map((i) => i.textContent).join("/")}:${aItem.getAttribute("aria-disabled") ?? "ok"}`,
      ),
    ))
    throw new Error(`раздел меню (${aGroupIcon}) не раскрылся: ${JSON.stringify(diag)} (исходно: ${String(aError)})`)
  }
  return section.evaluate((aList) => [...aList.querySelectorAll(".q-item")].map(
    (aItem) => [...aItem.querySelectorAll("i")].map((i) => i.textContent ?? "").join("/"),
  ))
}

async function closeMenu(aPage: Page): Promise<void> {
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(300)
}

/** Кнопка тулбара «Добавить голос…» — по иконке, внутри шапки панели дорожек. */
const addVoiceButton = (aPage: Page): Locator =>
  aPage.locator('.audio-page__spectrogram-header button:has(i:text-is("person_add"))').first()

/** Форма создания голоса на экране? Кнопка «Создать» — её обязательный элемент. */
const createConfirm = (aPage: Page): Locator => aPage.locator('[data-testid="voice-create-confirm"]').first()

/**
 * Окно подтверждения удаления (Quasar Dialog) и его кнопки.
 *
 * Опознаётся ПО СВОЕЙ КНОПКЕ, а не как «первый .q-dialog на экране»: диалогов у страницы много
 * (Настройки, Экспорт, настройки дорожки, плашка загрузки спектра `audio.spectrogramLoading`), и
 * любой из них мог бы оказаться первым — тогда «вопроса нет» врало бы в обе стороны. Подписи
 * русские: приложение в пробах русское (та же оговорка, что у uitest-labels.test.ts).
 * «Удалить голос» — И заголовок, И надпись кнопки, поэтому кнопка адресуется как кнопка.
 */
const confirmDialog = (aPage: Page): Locator =>
  aPage.locator('.q-dialog:has(button:has-text("Удалить голос"))').first()
const confirmOk = (aPage: Page): Locator =>
  aPage.locator('.q-dialog button:has-text("Удалить голос")').first()
const confirmCancel = (aPage: Page): Locator =>
  aPage.locator('.q-dialog button:has-text("Отмена")').first()

/**
 * Создать голос через КНОПКУ ТУЛБАРА: открыть форму, назвать, выбрать число стартовых точек,
 * «Создать». `aPoints` — подпись переключателя (NP5.1: «Ноль» / «Одна» / «Две»).
 */
async function addVoiceFromToolbar(aPage: Page, aName: string, aPoints: string): Promise<void> {
  await addVoiceButton(aPage).click({ timeout: 20_000 })
  await createConfirm(aPage).waitFor({ timeout: 20_000 })
  // `input[data-testid=…]`, а НЕ `[data-testid=…] input`: QInput проваливает непропсовые атрибуты
  // на НАТИВНОЕ поле, а не на корень компонента (ровно та же оговорка, что у scenario-np34 —
  // там этот селектор уже стоил прогона).
  await aPage.locator(`input[data-testid="voice-create-name"]`).first().fill(aName)
  await aPage.locator(`[data-testid="voice-create-points"] .q-btn:has-text("${aPoints}")`).first().click({ timeout: 20_000 })
  await createConfirm(aPage).click({ timeout: 20_000 })
  await createConfirm(aPage).waitFor({ state: "detached", timeout: 20_000 })
}

/** Открыть выпадашку дорожки и нажать «Удалить голос». Подтверждение (если будет) — снаружи. */
async function removeVoiceFromLaneDropdown(aPage: Page, aLaneId: number): Promise<void> {
  await aPage.locator(`[data-gtrack-lane-bar="${aLaneId}"] .lane-view__caret`).first().click({ timeout: 20_000 })
  const item = aPage.locator(".lane-view__remove-voice").first()
  await item.waitFor({ timeout: 20_000 })
  await item.click({ timeout: 20_000 })
}

/**
 * Сфокусировать дорожку — только так у раздела «Голос» появляется адресат (NP-D12).
 *
 * Клик по ЗАГОЛОВКУ бара, а не по его левому краю: левый край — это полоса-грип, на которой висит
 * перетаскивание дорожек (SI1.1), и клик туда начал бы жест переупорядочивания. Фокус ставит сам
 * бар (`@pointerdown` на нём), поэтому любая его нейтральная часть годится.
 */
async function focusLane(aPage: Page, aLaneId: number): Promise<void> {
  await aPage.locator(`[data-gtrack-lane-bar="${aLaneId}"] .tracks-panel__gtrack-header-title`)
    .first().click({ timeout: 20_000 })
  await aPage.waitForTimeout(300)
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `np52-voice-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
const errors: string[] = []

try {
  // ── ФАЗА 0. ПРЕДУСЛОВИЕ ───────────────────────────────────────────────────────────────────────
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Формы и панели — плавающими в известных местах: доковые ячейки зависят от раскладки владельца,
  // а жест обязан быть воспроизводимым (тот же приём, что у scenario-np33/np34).
  await context.addInitScript(() => {
    // Журнал стоит НИЖЕ тулбара нарочно: он плавающий, и в первом прогоне окно, поставленное у
    // верхнего края, перекрыло и кнопку «Добавить голос…», и собственный тоггл в тулбаре — панель
    // нельзя было даже закрыть. Тулбар — верхняя полоса панели дорожек, поэтому окно живёт в
    // нижней правой четверти экрана.
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "undo-journal": { x: 1200, y: 520, w: 460, h: 440 },
      "voice-create": { x: 120, y: 120, w: 640, h: 620 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`mindwave-panel-${panelId}-mode`, "floating")
      localStorage.setItem(`mindwave-panel-${panelId}-float`, JSON.stringify(rect))
    }
  })

  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)
  info(`фикстура: ${fixture}`)

  const lanesAtStart = await waitLaneCount(page, 2, OPEN_WAIT_MS)
  const started = await readStores(page)
  check("предусловие: фикстура открыта, в ней два голоса и две дорожки",
    started.voiceIds.length === 2 && lanesAtStart.length === 2,
    `голоса ${JSON.stringify(started.voiceIds)}, дорожки ${JSON.stringify(lanesAtStart)}`)
  check("предусловие: расписание прочитано без ошибки", started.scheduleError === null, String(started.scheduleError))
  await setUndoJournal(page, true)
  const addRowsAtStart = await journalRowsWithIcon(page, "person_add")
  const removeRowsAtStart = await journalRowsWithIcon(page, "person_remove")
  await setUndoJournal(page, false)
  check("предусловие: шагов voice-add/voice-remove в журнале ещё нет",
    addRowsAtStart === 0 && removeRowsAtStart === 0, `add=${addRowsAtStart} remove=${removeRowsAtStart}`)

  // ── ФАЗА 1. МЕНЮ: СОСТАВ И ПОРЯДОК РАЗДЕЛА «ПРОЕКТ» НА ЭКРАНЕ (NP-D10) ────────────────────────
  //
  // Порядок задан порядком массива в реестре, а между реестром и экраном стоят buildMenuModel и
  // AppMenuList — ни один из них юнитом не проходит. Проверяется на ПЕРВОМ открытии меню, пока
  // список недавних команд ещё пуст и раздел заведомо не спутать ни с чем.
  console.log("\n[1] Меню: «Добавить голос…» — последний пункт раздела «Проект»")
  const projectIcons = await openMenuSection(page, "folder_special", PROJECT_SECTION)
  check("меню: раздел «Проект» на экране — это раздел реестра, ЦЕЛИКОМ и в его порядке (NP-D10)",
    JSON.stringify(projectIcons) === JSON.stringify(PROJECT_SECTION_COMMANDS.map((aCommand) => aCommand.icon)),
    describeMenuSection(PROJECT_SECTION_COMMANDS, projectIcons))
  // ЯКОРЬ ЭТОГО ШАГА, который не протухает: NP-D10 называет «Добавить голос…» ПОСЛЕДНИМ пунктом
  // раздела, и предмет NP5.2 — именно он.
  check("меню: «Добавить голос…» — ПОСЛЕДНИЙ пункт раздела «Проект» (NP-D10)",
    projectIcons[projectIcons.length - 1] === "person_add", JSON.stringify(projectIcons))
  await closeMenu(page)

  // ── ФАЗА 2. ТУЛБАР: ДОБАВИТЬ ГОЛОС (первая половина verify) ───────────────────────────────────
  console.log("\n[2] Тулбар: «Добавить голос…» → форма → голос, дорожка base+beat, шаг в журнале")
  check("тулбар: кнопка «Добавить голос…» есть и активна",
    (await addVoiceButton(page).count()) === 1 && (await addVoiceButton(page).isEnabled()),
    `кнопок ${await addVoiceButton(page).count()}`)

  await addVoiceFromToolbar(page, "NP52 две точки", "Две")
  const lanesAfterAdd = await waitLaneCount(page, 3, OPERATION_WAIT_MS)
  const addedLaneId = lanesAfterAdd.find((aId) => !lanesAtStart.includes(aId)) ?? -1
  check("ДОБАВИТЬ: появилась новая дорожка", addedLaneId >= 0 && lanesAfterAdd.length === 3,
    `было ${JSON.stringify(lanesAtStart)}, стало ${JSON.stringify(lanesAfterAdd)}`)

  // ГЛАВНАЯ ПРОВЕРКА NP-D9: значение раскладки доехало от чистого модуля до разметки.
  const addedGraphs = await laneGraphIds(page, addedLaneId)
  check("ДОБАВИТЬ: дорожка нового голоса — ровно base+beat (NP-D9)",
    JSON.stringify(addedGraphs) === JSON.stringify(["mode:base", "mode:beat"]),
    JSON.stringify(addedGraphs))
  check("ДОБАВИТЬ: соло-графики голоса выключены — их в дорожке нет вовсе (NP-D9)",
    !addedGraphs.includes("wave") && !addedGraphs.includes("spectrum"), JSON.stringify(addedGraphs))

  const addRows = await journalRows(page, "person_add", 1, OPERATION_WAIT_MS)
  check("ДОБАВИТЬ: в журнале появился шаг voice-add", addRows === 1, `строк с иконкой person_add: ${addRows}`)
  check("ДОБАВИТЬ: голос доехал до ФАЙЛА", (await waitFileVoiceCount(fixture, 3, OPERATION_WAIT_MS)) === 3,
    `<voice> в файле: ${await fileVoiceCount(fixture)}`)
  const afterAdd = await readStores(page)
  check("ДОБАВИТЬ: расписание перечитано без ошибки", afterAdd.scheduleError === null, String(afterAdd.scheduleError))

  // ── ФАЗА 3. ВЫПАДАШКА ДОРОЖКИ: ВОПРОС ПРИ НАЛИЧИИ ТОЧЕК (NP-D13) ──────────────────────────────
  console.log("\n[3] Выпадашка дорожки: «Удалить голос» с точками спрашивает, «Отмена» ничего не делает")
  await removeVoiceFromLaneDropdown(page, addedLaneId)
  await confirmDialog(page).waitFor({ timeout: 20_000 })
  check("У ГОЛОСА ЕСТЬ ТОЧКИ: подтверждение спрошено", await confirmDialog(page).isVisible(), "")
  check("подтверждение называет ГОЛОС и цену", (await confirmDialog(page).innerText()).includes("NP52 две точки"),
    (await confirmDialog(page).innerText()).replace(/\s+/g, " ").slice(0, 160))

  await confirmCancel(page).click({ timeout: 20_000 })
  await confirmDialog(page).waitFor({ state: "hidden", timeout: 20_000 })
  await page.waitForTimeout(NO_DIALOG_QUIET_MS)
  check("«ОТМЕНА» в подтверждении ничего не удаляет",
    (await laneIds(page)).length === 3 && (await fileVoiceCount(fixture)) === 3,
    `дорожек ${(await laneIds(page)).length}, <voice> ${await fileVoiceCount(fixture)}`)

  await removeVoiceFromLaneDropdown(page, addedLaneId)
  await confirmOk(page).click({ timeout: 20_000 })
  const lanesAfterRemove = await waitLaneCount(page, 2, OPERATION_WAIT_MS)
  check("УДАЛИТЬ: дорожка голоса ушла вместе с ним", lanesAfterRemove.length === 2 && !lanesAfterRemove.includes(addedLaneId),
    JSON.stringify(lanesAfterRemove))
  const removeRows1 = await journalRows(page, "person_remove", 1, OPERATION_WAIT_MS)
  check("УДАЛИТЬ: в журнале появился шаг voice-remove", removeRows1 === 1, `строк с иконкой person_remove: ${removeRows1}`)
  check("УДАЛИТЬ: состав доехал до ФАЙЛА", (await waitFileVoiceCount(fixture, 2, OPERATION_WAIT_MS)) === 2,
    `<voice> в файле: ${await fileVoiceCount(fixture)}`)

  // ── ФАЗА 4. ГОЛОС С НУЛЁМ ТОЧЕК: ВОПРОСА НЕТ (граница NP-D13) ─────────────────────────────────
  //
  // Ровно та половина решения, ради которой оно и записано дословно: «подтверждение ТОЛЬКО при
  // наличии точек». Без этой фазы зелень фазы 3 означала бы лишь «вопрос задаётся всегда».
  console.log("\n[4] Голос с НУЛЁМ точек: удаление без вопроса")
  await addVoiceFromToolbar(page, "NP52 пустой", "Ноль")
  const lanesWithEmpty = await waitLaneCount(page, 3, OPERATION_WAIT_MS)
  const emptyLaneId = lanesWithEmpty.find((aId) => !lanesAfterRemove.includes(aId)) ?? -1
  check("предусловие: пустой голос создан и показан дорожкой", emptyLaneId >= 0, JSON.stringify(lanesWithEmpty))
  check("предусловие: у пустого голоса дорожка та же — base+beat",
    JSON.stringify(await laneGraphIds(page, emptyLaneId)) === JSON.stringify(["mode:base", "mode:beat"]),
    JSON.stringify(await laneGraphIds(page, emptyLaneId)))

  await removeVoiceFromLaneDropdown(page, emptyLaneId)
  await page.waitForTimeout(NO_DIALOG_QUIET_MS)
  // ГЛАВНАЯ ПРОВЕРКА ФАЗЫ: окна нет, а голос уже ушёл.
  check("НОЛЬ ТОЧЕК: подтверждения НЕ СПРОСИЛИ — терять нечего",
    (await confirmDialog(page).count()) === 0 || !(await confirmDialog(page).isVisible()),
    `окон .q-dialog: ${await confirmDialog(page).count()}`)
  check("НОЛЬ ТОЧЕК: голос удалён сразу", (await waitLaneCount(page, 2, OPERATION_WAIT_MS)).length === 2,
    JSON.stringify(await laneIds(page)))
  const removeRows2 = await journalRows(page, "person_remove", 2, OPERATION_WAIT_MS)
  check("НОЛЬ ТОЧЕК: шагов voice-remove стало два", removeRows2 === 2, `строк с иконкой person_remove: ${removeRows2}`)

  // ── ФАЗА 5. ПОСЛЕДНИЙ ГОЛОС ЧЕРЕЗ МЕНЮ, ПРОЕКТ БЕЗ ГОЛОСОВ, UNDO (вторая половина verify) ─────
  console.log("\n[5] Меню «Голос → Удалить…»: до нуля голосов, затем undo")
  const remaining = await laneIds(page)
  for (const [at, laneId] of remaining.entries()) {
    await focusLane(page, laneId)
    const voiceIcons = await openMenuSection(page, "graphic_eq", VOICE_SECTION)
    if (at === 0) {
      check("меню: раздел «Голос» на экране — это раздел реестра, ЦЕЛИКОМ и в его порядке (NP-D10)",
        JSON.stringify(voiceIcons) === JSON.stringify(VOICE_SECTION_COMMANDS.map((aCommand) => aCommand.icon)),
        describeMenuSection(VOICE_SECTION_COMMANDS, voiceIcons))
      // ЯКОРЬ: предмет NP5.2 в этом разделе — «Удалить…», и жест ниже кликает именно её.
      check("меню: «Удалить…» есть в разделе «Голос» (NP-D13)",
        voiceIcons.includes("person_remove"), JSON.stringify(voiceIcons))
    }
    await page.locator(`${VOICE_SECTION} .q-item:has(i:text-is("person_remove"))`).first().click({ timeout: 20_000 })
    await confirmDialog(page).waitFor({ timeout: 20_000 })
    check(`МЕНЮ: у голоса с точками спрошено подтверждение (дорожка ${laneId})`, await confirmDialog(page).isVisible(), "")
    await confirmOk(page).click({ timeout: 20_000 })
    await waitLaneCount(page, remaining.length - at - 1, OPERATION_WAIT_MS)
  }

  const lanesAtZero = await waitLaneCount(page, 0, OPERATION_WAIT_MS)
  const atZero = await readStores(page)
  // ГЛАВНАЯ ПРОВЕРКА ФАЗЫ, дословно из verify: «удалить последний → проект без голосов».
  check("ПОСЛЕДНИЙ ГОЛОС УДАЛЁН: дорожек не осталось", lanesAtZero.length === 0, JSON.stringify(lanesAtZero))
  check("ПОСЛЕДНИЙ ГОЛОС УДАЛЁН: в файле не осталось ни одного <voice>",
    (await waitFileVoiceCount(fixture, 0, OPERATION_WAIT_MS)) === 0, `<voice> в файле: ${await fileVoiceCount(fixture)}`)
  check("ПОСЛЕДНИЙ ГОЛОС УДАЛЁН: расписание без голосов прочитано без ошибки",
    atZero.scheduleError === null, String(atZero.scheduleError))
  const removeRows4 = await journalRows(page, "person_remove", 4, OPERATION_WAIT_MS)
  check("ПОСЛЕДНИЙ ГОЛОС УДАЛЁН: шагов voice-remove стало четыре", removeRows4 === 4,
    `строк с иконкой person_remove: ${removeRows4}`)

  // …и undo возвращает — ВМЕСТЕ С ДОРОЖКОЙ (NP-D6/NP1.4: членство в дорожках едет в дельте).
  await page.keyboard.press("Control+z")
  const lanesAfterUndo = await waitLaneCount(page, 1, OPERATION_WAIT_MS)
  check("UNDO: голос вернулся, и вернулся ПОКАЗАННЫМ — со своей дорожкой",
    lanesAfterUndo.length === 1, JSON.stringify(lanesAfterUndo))
  check("UNDO: голос вернулся и в ФАЙЛ", (await waitFileVoiceCount(fixture, 1, OPERATION_WAIT_MS)) === 1,
    `<voice> в файле: ${await fileVoiceCount(fixture)}`)
  const afterUndo = await readStores(page)
  check("UNDO: расписание перечитано без ошибки", afterUndo.scheduleError === null, String(afterUndo.scheduleError))

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-np52-voice-add-remove: OK" : `scenario-np52-voice-add-remove: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
