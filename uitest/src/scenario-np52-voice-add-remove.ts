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
//   * секцию проекта `overallGraphs` (NP5.4) — её ещё нет.
//   * ДОК И ОТРЫВ формы создания: у панели выключен отрыв, место в дереве раскладки проверяет
//     probe-panel-dock.
//
// NP7.10 (NP-D37) ДОБАВИЛ ФАЗУ 6 — «Голос → Дублировать» через ТОТ ЖЕ диалог создания: форма
// открывается засеянной оригиналом (имя «… (копия)», тип погашен, блока точек нет), «Отмена» не
// делает ничего, выбранный цвет доезжает до копии (дамп сервера И файл), один шаг voice-add,
// один Ctrl+Z убирает копию.
//
// ПОЧЕМУ ФИКСТУРА, А НЕ noname. Предмет шага — состав голосов открытого документа, и он ни в чём
// не зависит от того, какой это документ. Локальная фикстура `points.gnaural` даёт литеральные
// точки (без preparse-генератора), то есть правки честно персистятся в файл, и он лежит внутри
// забора HK_WRITE_FENCE песочницы.
//
// Запуск: node src/scenario-np52-voice-add-remove.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { describeMenuSection, menuSection } from "./editor-commands-registry.ts"
import { readFileWhenStable, waitFileContent } from "./file-wait.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"
import { closeLaneForm, openLaneFormOf } from "./lane-form-kit.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3392)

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

/** Ждать, пока ДАМП (не дорожки и не файл) отдаст `aExpected` голосов; печатает, сколько ждали. */
async function waitDumpVoiceCount(aPage: Page, aExpected: number, aTimeoutMs: number): Promise<StoreSnapshot> {
  const started = Date.now()
  const deadline = started + aTimeoutMs
  let snapshot = await readStores(aPage)
  const first = snapshot.voiceIds
  while (Date.now() < deadline && snapshot.voiceIds.length !== aExpected) {
    await aPage.waitForTimeout(100)
    snapshot = await readStores(aPage)
  }
  info(`дамп: ${JSON.stringify(first)} → ${JSON.stringify(snapshot.voiceIds)} за ${Date.now() - started} мс`)
  return snapshot
}

/** Число блоков `<voice>` в тексте документа; нет файла — -1. */
const voiceCountOf = (aXml: string | null): number => aXml === null ? -1 : (aXml.match(/<voice>/g) ?? []).length

/**
 * Число блоков `<voice>` в ФАЙЛЕ — независимый от клиента оракул «состав доехал до диска».
 *
 * QF4: файл читается только в тихий момент (file-wait.ts). Прежний опрос `readFile`-ом каждые 200 мс
 * держал документ открытым как раз во время записей редактора — та же болезнь, что np33 вылечила на
 * NP6.4: атомарный `rename` сервера поверх открытого файла отказывает EPERM (класс F-0070).
 */
async function fileVoiceCount(aPath: string): Promise<number> {
  return voiceCountOf(await readFileWhenStable(aPath))
}

/** Ждать `aExpected` голосов в файле: опрос метаданными, чтение — только стабильной новой версии. */
async function waitFileVoiceCount(aPath: string, aExpected: number, aTimeoutMs: number): Promise<number> {
  return voiceCountOf(await waitFileContent(aPath, (aXml) => voiceCountOf(aXml) === aExpected, aTimeoutMs))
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
  // lane-panel LNP3.1: «Удалить голос» теперь жест формы в панели «Параметры дорожек», и плавающая панель остаётся открытой —
  // она легла бы поверх формы «Добавить голос». Закрыть её так, как закрыл бы человек.
  await closeLaneForm(aPage)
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
  await openLaneFormOf(aPage, aLaneId, 20_000)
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
  // lane-panel LNP3.1 (LNP-D7): клик по имени дорожки теперь ещё и открывает панель «Параметры дорожек» (умолчание настройки).
  // Открытая плавающая панель могла бы лежать поверх имени — сначала закрыть; кликнуть у правого края имени (где была
  // каретка меню-глаза, левую часть бара накрывают плавающие панели сценария); после — закрыть снова: фокус дорожки
  // остаётся, а панель не ляжет поверх формы «Добавить голос».
  await closeLaneForm(aPage)
  const name = aPage.locator(`[data-gtrack-lane-bar="${aLaneId}"] .tracks-panel__gtrack-header-title`).first()
  const box = await name.boundingBox()
  await name.click({ timeout: 20_000, ...(box === null ? {} : { position: { x: Math.max(2, box.width - 8), y: box.height / 2 } }) })
  await aPage.waitForTimeout(300)
  await closeLaneForm(aPage)
}

// --- NP7.10: дубль через диалог ---------------------------------------------------------------------

interface DumpVoice {
  readonly id: number
  readonly description: string
  readonly color: string | null
}

/** Голос из ДАМПА (сервер подмешивает в него секцию voiceState — то, что владелец видит). */
const readVoice = (aPage: Page, aVoiceId: number): Promise<DumpVoice | null> =>
  aPage.evaluate((aId): DumpVoice | null => {
    type Audio = { gnauralSchedule: { voices: { id: number; description: string; color: string | null }[] } | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
      | null
    const audio = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio") as Audio | undefined
    const voice = audio?.gnauralSchedule?.voices.find((aVoice) => aVoice.id === aId)
    return voice === undefined ? null : { id: voice.id, description: voice.description, color: voice.color }
  }, aVoiceId)

/** Дождаться голоса, которого не было: id копии = единственный id дампа, кроме оригинала. */
async function waitCopyId(aPage: Page, aOriginId: number, aTimeoutMs: number): Promise<number> {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const other = (await readStores(aPage)).voiceIds.filter((aId) => aId !== aOriginId)
    if (other.length === 1 || Date.now() >= deadline) return other[0] ?? -1
    await aPage.waitForTimeout(200)
  }
}

/** Дождаться, что дамп отдаёт голосу ЭТОТ цвет (дамп перечитывается после записи файла). */
async function waitVoiceColor(aPage: Page, aVoiceId: number, aColor: string, aTimeoutMs: number): Promise<DumpVoice | null> {
  const deadline = Date.now() + aTimeoutMs
  let voice = await readVoice(aPage, aVoiceId)
  while (Date.now() < deadline && (voice?.color ?? "").toLowerCase() !== aColor) {
    await aPage.waitForTimeout(200)
    voice = await readVoice(aPage, aVoiceId)
  }
  return voice
}

/** Сфокусировать дорожку оригинала и нажать «Голос → Дублировать» (иконка `content_copy`). */
async function openDuplicateDialog(aPage: Page, aLaneId: number): Promise<void> {
  await focusLane(aPage, aLaneId)
  await openMenuSection(aPage, "graphic_eq", VOICE_SECTION)
  await aPage.locator(`${VOICE_SECTION} .q-item:has(i:text-is("content_copy"))`).first().click({ timeout: 20_000 })
  await createConfirm(aPage).waitFor({ timeout: 20_000 })
}

interface CreateForm {
  readonly name: string
  readonly typeDisabled: boolean
  readonly pointsToggles: number
  readonly pointEditors: number
  readonly colorAuto: boolean
  readonly confirmLabel: string
}

/** Что показывает форма. Селекторы — `data-testid` самой формы (NP5.1). */
const readCreateForm = (aPage: Page): Promise<CreateForm> =>
  aPage.evaluate((): CreateForm => {
    const type = document.querySelector('[data-testid="voice-create-type"]')
    // QSelect кладёт непропсовые атрибуты не на корень поля — берём ближайшее поле в обе стороны.
    const field = type?.closest(".q-field") ?? type?.querySelector(".q-field") ?? null
    return {
      name: (document.querySelector('input[data-testid="voice-create-name"]') as HTMLInputElement | null)?.value ?? "<нет поля>",
      typeDisabled: field?.classList.contains("q-field--disabled") ?? false,
      pointsToggles: document.querySelectorAll('[data-testid="voice-create-points"]').length,
      pointEditors: document.querySelectorAll("[data-point-editor]").length,
      colorAuto: document.querySelector('[data-testid="voice-create-color"]')?.classList.contains("voice-create__swatch--auto") ?? false,
      confirmLabel: (document.querySelector('[data-testid="voice-create-confirm"]')?.textContent ?? "").trim(),
    }
  })

/** Открыть пикер цвета формы, кликнуть N-ю клетку палитры, закрыть пикер; вернуть цвет свотча (#rrggbb). */
async function pickPaletteColor(aPage: Page, aCell: number): Promise<string> {
  await aPage.locator('[data-testid="voice-create-color"]').first().click({ timeout: 20_000 })
  const cube = aPage.locator(".voice-create__color-popup .q-color-picker__cube").nth(aCell)
  await cube.click({ timeout: 20_000 })
  await aPage.locator(".voice-create__color-popup button").first().click({ timeout: 20_000 })
  await aPage.locator(".voice-create__color-popup").first().waitFor({ state: "detached", timeout: 20_000 })
  return aPage.evaluate(() => {
    const swatch = document.querySelector('[data-testid="voice-create-color"]') as HTMLElement | null
    const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(swatch === null ? "" : getComputedStyle(swatch).backgroundColor)
    return rgb === null ? "<нет цвета>" : `#${[rgb[1], rgb[2], rgb[3]].map((aPart) => Number(aPart).toString(16).padStart(2, "0")).join("")}`
  })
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
  await context.addInitScript((aKeyPrefix: string) => {
    // Журнал стоит НИЖЕ тулбара нарочно: он плавающий, и в первом прогоне окно, поставленное у
    // верхнего края, перекрыло и кнопку «Добавить голос…», и собственный тоггл в тулбаре — панель
    // нельзя было даже закрыть. Тулбар — верхняя полоса панели дорожек, поэтому окно живёт в
    // нижней правой четверти экрана.
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "undo-journal": { x: 1200, y: 520, w: 460, h: 440 },
      "voice-create": { x: 120, y: 120, w: 640, h: 620 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-mode`, "floating")
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-float`, JSON.stringify(rect))
    }
  }, viewKeyPrefix())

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
  const voicesAfterAdd = await waitFileVoiceCount(fixture, 3, OPERATION_WAIT_MS)
  check("ДОБАВИТЬ: голос доехал до ФАЙЛА", voicesAfterAdd === 3, `<voice> в файле: ${voicesAfterAdd}`)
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
  const lanesAfterCancel = await laneIds(page)
  const voicesAfterCancel = await fileVoiceCount(fixture)
  check("«ОТМЕНА» в подтверждении ничего не удаляет",
    lanesAfterCancel.length === 3 && voicesAfterCancel === 3,
    `дорожек ${lanesAfterCancel.length}, <voice> ${voicesAfterCancel}`)

  await removeVoiceFromLaneDropdown(page, addedLaneId)
  await confirmOk(page).click({ timeout: 20_000 })
  const lanesAfterRemove = await waitLaneCount(page, 2, OPERATION_WAIT_MS)
  check("УДАЛИТЬ: дорожка голоса ушла вместе с ним", lanesAfterRemove.length === 2 && !lanesAfterRemove.includes(addedLaneId),
    JSON.stringify(lanesAfterRemove))
  const removeRows1 = await journalRows(page, "person_remove", 1, OPERATION_WAIT_MS)
  check("УДАЛИТЬ: в журнале появился шаг voice-remove", removeRows1 === 1, `строк с иконкой person_remove: ${removeRows1}`)
  const voicesAfterRemove = await waitFileVoiceCount(fixture, 2, OPERATION_WAIT_MS)
  check("УДАЛИТЬ: состав доехал до ФАЙЛА", voicesAfterRemove === 2, `<voice> в файле: ${voicesAfterRemove}`)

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
  const voicesAtZero = await waitFileVoiceCount(fixture, 0, OPERATION_WAIT_MS)
  check("ПОСЛЕДНИЙ ГОЛОС УДАЛЁН: в файле не осталось ни одного <voice>", voicesAtZero === 0,
    `<voice> в файле: ${voicesAtZero}`)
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
  const voicesAfterUndo = await waitFileVoiceCount(fixture, 1, OPERATION_WAIT_MS)
  check("UNDO: голос вернулся и в ФАЙЛ", voicesAfterUndo === 1, `<voice> в файле: ${voicesAfterUndo}`)
  // F-0096: дорожка и файл НЕ означают, что клиент уже получил новый дамп — его перечитывают по
  // событию наблюдателя за файлом, ПОСЛЕ записи. Снимок, взятый сразу за файлом, видел дамп «без
  // голосов»: фаза 6 оставалась без оригинала и ждала копию двумя полными сроками (60–89 с вместо 30).
  const afterUndo = await waitDumpVoiceCount(page, 1, OPERATION_WAIT_MS)
  check("UNDO: расписание перечитано без ошибки", afterUndo.scheduleError === null, String(afterUndo.scheduleError))

  // ── ФАЗА 6. «ГОЛОС → ДУБЛИРОВАТЬ» ЧЕРЕЗ ДИАЛОГ (NP7.10, NP-D37) ────────────────────────────────
  //
  // Владелец: «При дублировании нужно показать диалог со свойствами голоса чтобы пользователь мог
  // выбрать цвет, название и все остальные свойства, если потребуется». Юниты запирают засев и
  // спецификацию; здесь — живой путь: пункт меню → тот же диалог → модель → файл → журнал → undo.
  console.log("\n[6] Меню «Голос → Дублировать»: диалог, «Отмена», выбор цвета, копия, undo")
  const [originLane] = await laneIds(page)
  const origin = await readVoice(page, afterUndo.voiceIds[0] ?? -1)
  check("предусловие: один голос, одна дорожка, цвет оригинала — «по палитре»",
    originLane !== undefined && origin !== null && origin.color === null,
    `дорожка ${String(originLane)}, голос ${JSON.stringify(origin)}`)
  const addRowsBeforeDup = await journalRows(page, "person_add", -1, 0)

  await openDuplicateDialog(page, originLane!)
  const form = await readCreateForm(page)
  const lanesWithForm = await laneIds(page)
  const voicesWithForm = await fileVoiceCount(fixture)
  check("ДИАЛОГ: «Дублировать» открывает форму, а не делает копию сразу",
    lanesWithForm.length === 1 && voicesWithForm === 1,
    `дорожек ${lanesWithForm.length}, <voice> ${voicesWithForm}`)
  check("ДИАЛОГ: имя — оригинала с пометкой копии", form.name === `${origin?.description ?? "?"} (копия)`, JSON.stringify(form.name))
  check("ДИАЛОГ: тип показан, но погашен («Тип как у оригинала»)", form.typeDisabled, JSON.stringify(form))
  check("ДИАЛОГ: блока стартовых точек нет — точки копируются целиком", form.pointsToggles === 0 && form.pointEditors === 0,
    JSON.stringify(form))
  check("ДИАЛОГ: цвет — оригинала, «по палитре»", form.colorAuto, JSON.stringify(form))
  check("ДИАЛОГ: кнопка называет жест — «Дублировать»", form.confirmLabel === "Дублировать", JSON.stringify(form.confirmLabel))

  // «Отмена» — ничего.
  await page.locator('[data-testid="voice-create-cancel"]').first().click({ timeout: 20_000 })
  await createConfirm(page).waitFor({ state: "detached", timeout: 20_000 })
  await page.waitForTimeout(NO_DIALOG_QUIET_MS)
  const lanesAfterDupCancel = await laneIds(page)
  const voicesAfterDupCancel = await fileVoiceCount(fixture)
  const dumpAfterDupCancel = (await readStores(page)).voiceIds
  check("«ОТМЕНА» в диалоге дубля ничего не создаёт",
    lanesAfterDupCancel.length === 1 && voicesAfterDupCancel === 1 && dumpAfterDupCancel.length === 1,
    `дорожек ${lanesAfterDupCancel.length}, <voice> ${voicesAfterDupCancel}, голосов в дампе ${dumpAfterDupCancel.length}`)

  // Снова — и на этот раз выбрать цвет и подтвердить.
  await openDuplicateDialog(page, originLane!)
  const chosen = await pickPaletteColor(page, 10)
  check("ДИАЛОГ: цвет выбран в пикере", /^#[0-9a-f]{6}$/.test(chosen), chosen)
  await createConfirm(page).click({ timeout: 20_000 })
  await createConfirm(page).waitFor({ state: "detached", timeout: 20_000 })

  const lanesAfterDup = await waitLaneCount(page, 2, OPERATION_WAIT_MS)
  check("ДУБЛЬ: дорожка копии встала сразу за дорожкой оригинала (NP1.4)",
    lanesAfterDup.length === 2 && lanesAfterDup[0] === originLane, JSON.stringify(lanesAfterDup))
  const voicesAfterDup = await waitFileVoiceCount(fixture, 2, OPERATION_WAIT_MS)
  check("ДУБЛЬ: копия доехала до ФАЙЛА", voicesAfterDup === 2, `<voice> в файле: ${voicesAfterDup}`)
  const copyId = await waitCopyId(page, origin?.id ?? -1, OPERATION_WAIT_MS)
  const copy = await waitVoiceColor(page, copyId, chosen, OPERATION_WAIT_MS)
  check("ДУБЛЬ: выбранный в диалоге цвет — у копии в дампе сервера (правило NP5.5 его не стёрло)",
    copy !== null && (copy.color ?? "").toLowerCase() === chosen, `дамп ${JSON.stringify(copy)}, выбрано ${chosen}`)
  check("ДУБЛЬ: имя копии — из диалога", copy?.description === `${origin?.description ?? "?"} (копия)`, JSON.stringify(copy?.description))
  const xml = ((await readFileWhenStable(fixture)) ?? "").toLowerCase()
  check("ДУБЛЬ: выбранный цвет записан в ФАЙЛ", xml.includes(`<mindwave_color>${chosen}</mindwave_color>`),
    `тегов mindwave_color: ${(xml.match(/<mindwave_color>[^<]*<\/mindwave_color>/g) ?? []).join(" ")}`)
  const addRowsAfterDup = await journalRows(page, "person_add", addRowsBeforeDup + 1, OPERATION_WAIT_MS)
  check("ДУБЛЬ: в журнале ровно ОДИН новый шаг voice-add", addRowsAfterDup === addRowsBeforeDup + 1,
    `было ${addRowsBeforeDup}, стало ${addRowsAfterDup}`)

  await page.keyboard.press("Control+z")
  const lanesAfterDupUndo = await waitLaneCount(page, 1, OPERATION_WAIT_MS)
  check("ДУБЛЬ → UNDO: один Ctrl+Z убирает копию вместе с её дорожкой",
    lanesAfterDupUndo.length === 1 && lanesAfterDupUndo[0] === originLane, JSON.stringify(lanesAfterDupUndo))
  const voicesAfterDupUndo = await waitFileVoiceCount(fixture, 1, OPERATION_WAIT_MS)
  check("ДУБЛЬ → UNDO: копия ушла и из ФАЙЛА", voicesAfterDupUndo === 1, `<voice> в файле: ${voicesAfterDupUndo}`)

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-np52-voice-add-remove: OK" : `scenario-np52-voice-add-remove: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
