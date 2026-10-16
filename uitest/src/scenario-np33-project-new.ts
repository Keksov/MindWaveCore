// NP3.3 — ЗАМОК ЖИВОЙ ПОЛОВИНЫ «ПРОЕКТ→НОВЫЙ».
//
// Дословно verify шага: «живое приложение: пустой noname → без вопросов; после правки → диалог;
// «Очистить» обнуляет журнал (панель журнала пуста); юнит на критерий «непуст»». Юнит живёт в
// `GnauralCore/ui/composables/project-new-rules.test.ts`; здесь — три живых утверждения.
//
// ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ, ЧЕГО НЕ ВИДЯТ ЮНИТЫ. Юниты
// (`composables/project-new-rules.test.ts` и `stores/project-new.test.ts`) запирают ПРАВИЛО и
// ПОРЯДОК ШАГОВ на подставной сети. Они не могут сказать, что:
//   * пункт меню «Новый» вообще СУЩЕСТВУЕТ в дереве, стоит первым в разделе «Проект» и доходит до
//     стора — жест идёт через реестр команд, сборку меню и AppMenuList, и ни одно из этих звеньев
//     юнит не проходит (память «Lock the live gesture path»);
//   * критерий «непуст» получает НАСТОЯЩИЙ счёт шагов живой модели: юнит кормит его числом, а
//     здесь число берётся у редактора, который только что пережил правку;
//   * `reset-default` ПРАВДА возвращает файл к заготовке и сносит папку журнала — это утверждение
//     о сервере и файловой системе Windows, а не о клиенте;
//   * после сноса панель журнала действительно ПУСТА: журнал живёт на сервере, клиент держит его
//     зеркало, и «забыли» ли мы его — видно только в живом окне;
//   * ВТОРАЯ ПОЛОВИНА критерия NP-D3 работает на НАСТОЯЩИХ подписях: журнал сносится с диска, окно
//     перезапускается — и «Новый» обязан спросить, хотя шагов ноль. Юнит кормит критерий строками,
//     которые придумал сам; здесь обе подписи настоящие — одну клиент собрал из умолчаний
//     Настроек, другую снял с расписания, пришедшего из файла через движок.
//
// NP7.4 — ФАЗЫ 6 И 7, два решения владельца дословно:
//   [6] NP-D27 «Проект → Новый → „Сохранить как“: после копии открывается чистый noname» — копия
//       легла на диск (с правкой и журналом), редактор её НЕ открывал, noname очищен и перечитан, и
//       плашка говорит правду: где копия и что открыт новый проект;
//   [7] NP-D30 «„Очистить“ всегда возвращает раскладку графиков к заготовке, даже если файл уже
//       совпадал с ней» — раскладка перекроена, правка сделана и отменена (журнал непуст, содержимое
//       снова заготовка), и «Очистить» всё равно возвращает base+beat — и в секцию проекта тоже.
// NP7.15 — фаза 6 дополнена решением NP-D45 («Добавлять»): копия — в «Недавних», первой, хотя её не
// открывали. Оракул «не открывали» поэтому сменён: теперь это запись каждого выбора файла за операцию.
//
// ЧЕГО ЭТОТ СЦЕНАРИЙ НЕ ПРОВЕРЯЕТ (названо нарочно):
//   * СТЫК «модель заготовки == файл сервера» сам по себе: подписи сходятся на живом движке, и
//     это `MindWaveCore/server/noname-template.test.ts`. Здесь проверяется, что ЖИВОЙ клиент этим
//     стыком пользуется, — а не то, что стык верен.
//   * МЕХАНИКУ КОПИИ как таковую (имя, папка, отказы ручки copy) — её живая половина заперта
//     сценарием `scenario-np34-save-as-rename.ts`, делегирование — юнитами сторов. Кнопка
//     «Сохранить как» ЭТОГО диалога проверяется здесь (фаза 6, NP7.4) ровно в том, чем её путь
//     отличается от пункта меню: после копии открыт чистый noname, а не копия (NP-D27).
//   * ВЕТКИ ОТКАЗА ручки `reset-default` (старый сервер, молчание сети) как поведение клиента: они
//     заперты юнитом стора. Но САМ отказ здесь больше не считается невозможным — NP6.4 переписал
//     эту строку по замеру. Прежняя редакция говорила «в песочнице сервер всегда свой и свежий», и
//     это оказалось неверной посылкой: 409 «held by another process (EPERM)» приходит и в
//     песочнице — `writeTextFileAtomic` переименовывает заготовку ПОВЕРХ документа, а на Windows
//     это отказывает, если файл в это мгновение открыт кем угодно (хоть опросом самого раннера).
//     Папка проекта к этому моменту уже снесена, поэтому снаружи отказ выглядит как «Очистить не
//     доделало». Отсюда две проверки фазы 4 — на статус ручки и на `failure` формы: ЧТО случилось,
//     а не только ЧТО из этого вышло.
//   * ДОК И ОТРЫВ формы: у панели выключен отрыв, а место в дереве раскладки проверяет
//     probe-panel-dock.
//
// ПОЧЕМУ КОРЕНЬ ПОЛЬЗОВАТЕЛЬСКИХ ДАННЫХ ПЕРЕНОСИТСЯ В ПЕСОЧНИЦУ ЯВНО — та же причина, что у
// scenario-np32-startup-noname и scenario-np34-save-as-rename: noname лежит в
// `<userDataRoot>/documents/`, а доступ сервера к аудиофайлам ограничен заборчиком
// HK_WRITE_FENCE = `<sandbox>/files`. Без переноса noname создался бы, но его расписание не
// загрузилось бы (403), и сценарий мерил бы не то.
//
// Запуск: node src/scenario-np33-project-new.ts [--headed]
import { rmSync } from "node:fs"
import { mkdir, readFile, readdir, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { describeMenuSection, menuSection } from "./editor-commands-registry.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
// 3377/3378 заняты прогонами владельца (NP3.2/NP3.4) — этот сценарий живёт выше.
const PORT = uitestPort(3379)

/** Подъём страницы + сетевой круг + разбор расписания (та же страховка, что у NP3.2/NP3.4). */
const OPEN_WAIT_MS = 60_000
/** Снос папки проекта, перезапись файла заготовкой и перечитывание расписания. */
const OPERATION_WAIT_MS = 45_000
/** Пауза после правки: write-through идёт дебаунсом в 250 мс, журнал — своей очередью. */
const SETTLE_MS = 1_500
/**
 * Затишье, после которого «диалога нет» означает «не появился», а не «не успел». Пункт меню ведёт
 * в стор СИНХРОННО (единственный `await` в ветке «уже пуст» отсутствует вовсе), так что запас
 * здесь кратный, а не подогнанный.
 */
const NO_DIALOG_QUIET_MS = 3_000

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

/** Есть ли файл — метаданными, без чтения (NP6.4: чтение поверх переименования ломает ручку). */
const exists = (aPath: string): Promise<boolean> => stat(aPath).then(() => true, () => false)

interface StoreSnapshot {
  readonly selectedPath: string | null
  readonly scheduleError: string | null
  readonly defaultProjectPath: string | null
  /** Живой запрос формы NP3.3: null — формы нет. */
  readonly newRequest: {
    readonly nonamePath: string
    readonly journalStepCount: number
    readonly contentDiffers: boolean
  } | null
  /** Живой запрос формы имени NP3.4 — чтобы «Новый» нельзя было спутать с «Сохранить как». NP7.4:
   *  с ним — опознан ли noname и КТО продолжит после копии (`afterCopy`, NP-D27). */
  readonly nameRequest: { readonly mode: string; readonly noname: boolean; readonly afterCopy: string | null } | null
  /** Отказ последней попытки «Очистить» (`project-new.failure`): форма при отказе ОСТАЁТСЯ, и без
   *  этого поля её отказ виден только следствиями (NP6.4). */
  readonly failure: { readonly kind: string; readonly message: string } | null
  /** NP7.4: «недавние» — открытие ШТАТНОЙ точкой всегда записывает туда путь, поэтому «копии в них
   *  нет» и есть оракул «редактор копию не открывал». */
  readonly recentFiles: readonly string[]
}

/** Читает сторы через публичный `$pinia` прод-сборки — тем же способом, что app-driver.ts. */
const readStores = (aPage: Page): Promise<StoreSnapshot> =>
  aPage.evaluate((): StoreSnapshot => {
    type Audio = { selectedPath: string | null; gnauralScheduleError: string | null; recentFiles: string[] }
    type Startup = { defaultProjectPath: string | null }
    type ProjectNew = {
      request: { nonamePath: string; journalStepCount: number; contentDiffers: boolean } | null
      failure: { kind: string; message: string } | null
    }
    type ProjectName = { request: { mode: string; noname: boolean; afterCopy?: string } | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
      | null
    const stores = root?.__vue_app__?.config.globalProperties.$pinia?._s
    const audio = stores?.get("audio") as Audio | undefined
    const startup = stores?.get("startup-project") as Startup | undefined
    const projectNew = stores?.get("project-new") as ProjectNew | undefined
    const projectName = stores?.get("project-name") as ProjectName | undefined

    return {
      selectedPath: audio?.selectedPath ?? null,
      scheduleError: audio?.gnauralScheduleError ?? null,
      defaultProjectPath: startup?.defaultProjectPath ?? null,
      newRequest: projectNew?.request === undefined || projectNew.request === null
        ? null
        : {
          nonamePath: projectNew.request.nonamePath,
          journalStepCount: projectNew.request.journalStepCount,
          contentDiffers: projectNew.request.contentDiffers,
        },
      nameRequest: projectName?.request === undefined || projectName.request === null
        ? null
        : {
          mode: projectName.request.mode,
          noname: projectName.request.noname,
          afterCopy: projectName.request.afterCopy ?? null,
        },
      failure: projectNew?.failure === undefined || projectNew.failure === null
        ? null
        : { kind: projectNew.failure.kind, message: projectNew.failure.message },
      recentFiles: audio === undefined ? [] : [...audio.recentFiles],
    }
  })

/**
 * NP7.13: дождаться, пока стор аудио ДОЧИТАЕТ расписание выбранного файла и первая точка первого
 * голоса в нём будет `aBase` (так опознаётся заготовка — тем же полем, что `firstBaseFreq` читает с
 * диска). Модель дорожек перестраивается наблюдателем этого же расписания, поэтому после условия
 * выжидается ещё один кадр — наблюдатель успевает отработать.
 */
async function waitScheduleFirstBase(aPage: Page, aBase: number, aTimeoutMs: number): Promise<boolean> {
  const probe = (): Promise<boolean> =>
    aPage.evaluate((aExpected: number): boolean => {
      type Audio = {
        gnauralScheduleLoading: boolean
        gnauralSchedule: { voices: { entries: { baseFreqStart: number }[] }[] } | null
      }
      const root = document.querySelector("#q-app") as
        | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
        | null
      const audio = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio") as Audio | undefined
      const first = audio?.gnauralSchedule?.voices[0]?.entries[0]?.baseFreqStart
      return audio?.gnauralScheduleLoading === false && first !== undefined && Math.abs(first - aExpected) < 1e-6
    }, aBase)
  const deadline = Date.now() + aTimeoutMs
  let ok = await probe()
  while (!ok && Date.now() < deadline) {
    await aPage.waitForTimeout(100)
    ok = await probe()
  }
  if (ok) await aPage.evaluate(() => new Promise((aResolve) => requestAnimationFrame(() => aResolve(null))))
  return ok
}

async function waitForSelected(aPage: Page, aPath: string, aTimeoutMs: number): Promise<StoreSnapshot> {
  const deadline = Date.now() + aTimeoutMs
  let snapshot = await readStores(aPage)
  while (!samePath(snapshot.selectedPath, aPath) && Date.now() < deadline) {
    await aPage.waitForTimeout(200)
    snapshot = await readStores(aPage)
  }

  return snapshot
}

// --- состояние проектов НА ДИСКЕ ----------------------------------------------------------------
//
// Папка проекта называется `<slug>-<hash8>` от ПУТИ документа, и повторять эту арифметику здесь
// значило бы завести вторую правду о ней. Поэтому папки не вычисляются, а ЧИТАЮТСЯ: у каждой есть
// `project.scp.json` с `source.path`, и по нему папка и опознаётся (тот же приём, что у NP3.4).

interface ProjectOnDisk {
  readonly id: string
  readonly sourcePath: string
  /** Имена файлов журнала (`seg-*.jsonl`, refs) — по ним видно, снесён журнал или нет. */
  readonly journalFiles: readonly string[]
}

async function readProjectsOnDisk(aProjectsRoot: string): Promise<ProjectOnDisk[]> {
  const out: ProjectOnDisk[] = []
  const entries = await readdir(aProjectsRoot, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = join(aProjectsRoot, entry.name)
    const raw = await readFile(join(dir, "project.scp.json"), "utf8").catch(() => null)
    if (raw === null) continue
    const data = JSON.parse(raw) as { source?: { path?: string } }
    const journalFiles = (await readdir(join(dir, "undo-log")).catch(() => [])).slice().sort()
    out.push({ id: entry.name, sourcePath: data.source?.path ?? "", journalFiles })
  }

  return out
}

const projectFor = (aProjects: readonly ProjectOnDisk[], aPath: string): ProjectOnDisk | undefined =>
  aProjects.find((aProject) => samePath(aProject.sourcePath, aPath))

// --- жесты --------------------------------------------------------------------------------------

/** Разбор строки документа: базовая частота первой точки ПЕРВОГО голоса. Объявлен ДО обоих
 *  вызывающих — и до чтения файла, и до ожидания по метаданным. */
const baseFreqOf = (aXml: string | null): string | null => {
  if (aXml === null) return null
  const voice = aXml.slice(aXml.indexOf("<voice>"), aXml.indexOf("</voice>"))
  return /<entry\b[^>]*\bbasefreq="([\d.]+)"/.exec(voice)?.[1] ?? null
}

/** Первая базовая частота ПЕРВОГО голоса прямо из файла — оракул «правка дошла до диска». */
async function firstBaseFreq(aPath: string): Promise<string | null> {
  return baseFreqOf(await readFile(aPath, "utf8").catch(() => null))
}

/**
 * ОЖИДАНИЕ, КОТОРОЕ НЕ ДЕРЖИТ ДОКУМЕНТ ОТКРЫТЫМ (NP6.4).
 *
 * ЗАЧЕМ. Прежний опрос читал файл каждые 200 мс, начиная с САМОГО жеста, — то есть ровно поверх
 * того мгновения, в которое сервер переименовывает заготовку на место документа
 * (`writeTextFileAtomic`: temp + rename). На Windows `rename` ПОВЕРХ файла, открытого кем угодно,
 * отказывает, и ручка `reset-default` возвращает свой 409 «held by another process (EPERM)», уже
 * снеся папку проекта. ЗАМЕРЕНО (np64, 150 сбросов на каждый режим): без читателя — 0 отказов;
 * `readFile` в непрерывном цикле — 93 отказа; `stat` в непрерывном цикле (43 962 опроса) — 0.
 * То есть измерительный прибор пробы МОГ ломать измеряемую операцию, а `stat` не может.
 *
 * КАК. Опрашиваются МЕТАДАННЫЕ (`stat`), а содержимое читается только тогда, когда файл на диске
 * СМЕНИЛСЯ, — то есть уже ПОСЛЕ переименования, а не во время него. Исходное состояние снимается
 * `stat`-ом, без чтения. По истечении срока файл дочитывается один раз: к этому моменту операция
 * давно кончилась, а вызывающему нужно, ЧТО в файле оказалось, — иначе отказ нечем объяснить.
 *
 * СЛУЧАЙ «УЖЕ СОВПАДАЕТ И НЕ ИЗМЕНИТСЯ» не потерян: он доживает до дочитывания по сроку и
 * возвращается как совпадение — медленнее, но с тем же вердиктом.
 */
async function waitFileContent(
  aPath: string,
  aMatches: (aContent: string | null) => boolean,
  aTimeoutMs: number,
): Promise<string | null> {
  const deadline = Date.now() + aTimeoutMs
  const mark = async (): Promise<string> => {
    const info = await stat(aPath).catch(() => null)
    return info === null ? "нет файла" : `${info.mtimeMs}/${info.size}`
  }

  let seen = await mark()
  while (Date.now() < deadline) {
    await new Promise((aResolve) => setTimeout(aResolve, 100))
    const now = await mark()
    if (now === seen) continue
    seen = now
    const content = await readFile(aPath, "utf8").catch(() => null)
    if (aMatches(content)) return content
  }

  return await readFile(aPath, "utf8").catch(() => null)
}

async function waitFileBaseFreq(aPath: string, aValue: string, aTimeoutMs = 15_000): Promise<string | null> {
  return baseFreqOf(await waitFileContent(aPath, (aContent) => baseFreqOf(aContent) === aValue, aTimeoutMs))
}

/** Дождаться, пока файл станет ПОБАЙТОВО равен эталону заготовки. */
async function waitFileEquals(aPath: string, aExpected: string, aTimeoutMs: number): Promise<string | null> {
  return waitFileContent(aPath, (aContent) => aContent === aExpected, aTimeoutMs)
}

const cell = (aPage: Page, aRow: string): Locator =>
  aPage.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()

/**
 * Открыть редактор дорожки — идемпотентно (кнопка ТОГГЛ: повторный клик по той же дорожке закрывает
 * панель, а после перезагрузки окна панель восстанавливается открытой — TE4.8-fix). Скопировано по
 * смыслу из scenario-np34-save-as-rename, где эта ловушка уже стоила прогона.
 */
async function openTrackEditor(aPage: Page): Promise<void> {
  const field = cell(aPage, "0:0")
  if (await field.isVisible().catch(() => false)) return
  await aPage.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 20_000 })
  await field.waitFor({ timeout: 20_000 })
}

/** Показать «Журнал операций». Тоже тоггл — состояние читается из `aria-expanded` самой кнопки. */
async function openUndoJournal(aPage: Page): Promise<void> {
  const button = aPage.locator('button[aria-expanded]:has(i:text-is("history"))').first()
  await button.waitFor({ timeout: 20_000 })
  if ((await button.getAttribute("aria-expanded")) !== "true") {
    await button.click({ timeout: 20_000 })
  }
  await aPage.waitForTimeout(1_200)
}

/** Правка с уходом фокуса — единственный путь, который сегодня надёжно фиксируется (F-0002). */
async function editFirstPoint(aPage: Page, aValue: string): Promise<void> {
  await cell(aPage, "0:0").fill(aValue)
  await cell(aPage, "0:0").press("Enter")
  await cell(aPage, "0:1").click()
  await aPage.waitForTimeout(SETTLE_MS)
}

/** «Панель журнала пуста» — это её собственная заглушка (UndoJournalPanel: `rows.length === 1`,
 *  то есть одна строка «Исходное состояние» и ни одного шага). */
const journalEmptyNote = (aPage: Page): Locator => aPage.locator(".undo-journal-panel__empty").first()

async function journalPanelIsEmpty(aPage: Page): Promise<boolean> {
  return journalEmptyNote(aPage).isVisible().catch(() => false)
}

async function waitJournalPanelEmpty(aPage: Page, aTimeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + aTimeoutMs
  while (Date.now() < deadline) {
    if (await journalPanelIsEmpty(aPage)) return true
    await aPage.waitForTimeout(200)
  }

  return false
}

/**
 * ПОДМЕНЮ «ПРОЕКТ» — ИМЕННО ОНО, А НЕ «ЛЮБОЙ СПИСОК МЕНЮ НА ЭКРАНЕ».
 *
 * Раскрытое подменю уезжает в собственный `q-menu` (телепорт в body), поэтому на экране
 * одновременно живут ТРИ списка `.app-menu-list`: корневой (разделы + «Настройки»/«Выход»),
 * список недавних команд (MRU, MR3.1) и само подменю. ЗАМЕРЕНО в первом прогоне этого сценария:
 * после первого же вызова «Нового» его иконка `note_add` появляется И в списке недавних, так что
 * неквалифицированный `.app-menu-list .q-item:has(i:text-is("note_add"))` начинает адресовать
 * строку MRU, а не пункт раздела. Раздел опознаётся по соседу, которого нет ни в корне, ни (в
 * этом сценарии) в MRU, — «Сохранить как…» (`save_as`).
 */
const PROJECT_SECTION = '.app-menu-list:has(.q-item i:text-is("save_as"))'

/** Раздел «Проект» по реестру команд — ожидание состава и порядка (NP6.4). Читается на старте
 *  прогона: негодный разбор обязан упасть здесь, а не притвориться пустым ожиданием. */
const PROJECT_SECTION_COMMANDS = menuSection("project")

/**
 * НАСТОЯЩИЙ ЖЕСТ ВЛАДЕЛЬЦА: Меню → Проект → «Новый». Возвращает иконки пунктов РАЗДЕЛА в порядке
 * отрисовки — по ним вызывающий проверяет порядок NP-D10.
 *
 * Пункты адресуются ИКОНКАМИ, а не подписями: подписи зависят от языка (тот же приём, что у
 * scenario-np34 и scenario-f0043). Раздел «Проект» — `folder_special`, «Новый» — `note_add`
 * (реестр `GnauralCore/ui/composables/editor-commands.ts`; уникальность иконки внутри раздела
 * заперта юнитом там же).
 */
async function invokeProjectNew(aPage: Page): Promise<string[]> {
  await aPage.locator(".audio-page__menu-file").first().click({ timeout: 20_000 })
  await aPage.locator('.app-menu-list .q-item:has(i:text-is("folder_special"))').first().click({ timeout: 20_000 })
  const section = aPage.locator(PROJECT_SECTION).first()
  const item = section.locator('.q-item:has(i:text-is("note_add"))').first()
  try {
    await item.waitFor({ timeout: 20_000 })
  } catch (aError) {
    // Провал ОБВЯЗКИ, не вердикт теста (ADB-D4): голый таймаут молчит о том, что именно не
    // случилось — пункта нет в реестре, меню не раскрылось или иконка другая. Спрашиваем DOM.
    const diag = await aPage.evaluate(() => [...document.querySelectorAll(".app-menu-list")].map(
      (aList) => [...aList.querySelectorAll(".q-item")].map(
        (aItem) => `${[...aItem.querySelectorAll("i")].map((i) => i.textContent).join("/")}:${aItem.getAttribute("aria-disabled") ?? "ok"}`,
      ),
    ))
    throw new Error(`пункт «Новый» не найден в разделе «Проект»: ${JSON.stringify(diag)} (исходно: ${String(aError)})`)
  }

  const icons = await section.evaluate((aList) => [...aList.querySelectorAll(".q-item")].map(
    (aItem) => [...aItem.querySelectorAll("i")].map((i) => i.textContent ?? "").join("/"),
  ))
  await item.click({ timeout: 20_000 })

  return icons
}

/** Форма NP3.3 на экране? Кнопка «Очистить» — её единственный обязательный элемент. */
const clearButton = (aPage: Page): Locator => aPage.locator('[data-testid="project-new-clear"]').first()

// --- NP7.4: форма имени, плашки исхода, раскладка дорожек ------------------------------------------

/** Поле имени формы NP3.4 — `data-testid` QInput проваливает на НАТИВНЫЙ input (замер NP3.4). */
const nameField = (aPage: Page): Locator => aPage.locator('input[data-testid="project-name-input"]').first()

/** ru.json дословно: подсказка формы имени, когда её попросила форма «Новый» (NP-D27). */
const NONAME_NEW_HINT = "Копия сохранится, а noname вернётся к заготовке и откроется как новый проект."
/** ru.json `audio.projectNewSavedAsCopy` дословно, до имени — и хвост, который называет открытое. */
const savedAsCopyPrefix = (aFileName: string): string => `Копия сохранена: «${aFileName}» в папке `
const SAVED_AS_COPY_TAIL = ". Открыт новый проект."
/** ru.json `audio.projectNewSavedAsCopyClearFailed` — отличительный кусок: копия есть, очистки нет. */
const SAVED_AS_COPY_CLEAR_FAILED = "но noname не удалось очистить"

/**
 * КОНЕЦ РАЗГОВОРА «Новый → Сохранить как» — плашка исхода, а не смена выбранного файла: выбранным
 * файлом этот путь и не должен становиться (NP-D27). Плашка ставится ПОСЛЕ сброса noname, поэтому
 * к моменту, когда она видна, диск уже в итоговом состоянии. Опрос частый: плашка живёт секунды.
 */
async function waitSavedAsCopyOutcome(
  aPage: Page,
  aFileName: string,
  aTimeoutMs: number,
): Promise<{ readonly text: string | null; readonly notices: readonly string[] }> {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const notices = (await aPage.locator(".q-notification__message").allInnerTexts()).map((aText) => aText.trim())
    const text = notices.find((aText) => aText.startsWith(savedAsCopyPrefix(aFileName))) ?? null
    if (text !== null || Date.now() > deadline) return { text, notices }
    await aPage.waitForTimeout(100)
  }
}

/** Id дорожек В ПОРЯДКЕ ОТРИСОВКИ (приём scenario-np56): бар есть у каждой видимой дорожки. */
const laneIds = (aPage: Page): Promise<number[]> =>
  aPage.evaluate(() => [...document.querySelectorAll("[data-gtrack-lane-bar]")]
    .map((aEl) => Number(aEl.getAttribute("data-gtrack-lane-bar"))))

/** Все графики ВСЕХ дорожек (`mode:base`, `mode:beat`, …) — число дорожек и что в каждой. */
async function laneGraphs(aPage: Page): Promise<string[][]> {
  const out: string[][] = []
  for (const id of await laneIds(aPage)) {
    out.push(await aPage.evaluate((aId) => [...document.querySelectorAll(`[data-graph-lane="${aId}"]`)]
      .map((aEl) => aEl.getAttribute("data-graph-id") ?? ""), id))
  }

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

/** Раскладка заготовки NP-D9 глазами экрана: одна дорожка, две кривые (scenario-np56). */
const TEMPLATE_GRAPHS = JSON.stringify([["mode:base", "mode:beat"]])
const hasTemplateGraphs = (aGraphs: string[][]): boolean => JSON.stringify(aGraphs) === TEMPLATE_GRAPHS
const hasVolume = (aGraphs: string[][]): boolean => aGraphs[0]?.includes("mode:volume") === true

/**
 * Добавить дорожке режим «Громкость» в её выпадашке — режим, которого у заготовки НЕ бывает никогда
 * (довод scenario-np56: снять «биения» было бы негодной порчей — тоггл). Строки режимов идут в
 * каноническом порядке GTRACK_MODES, «Громкость» — третья.
 */
async function addVolumeMode(aPage: Page): Promise<void> {
  const laneId = (await laneIds(aPage))[0]
  if (laneId === undefined) throw new Error("на экране нет ни одной дорожки — добавлять режим некуда")
  await aPage.locator(`[data-gtrack-lane-bar="${laneId}"] .lane-view__caret`).first().click({ timeout: 20_000 })
  const menu = aPage.locator(".lane-view__menu").first()
  await menu.waitFor({ timeout: 20_000 })
  await menu.locator(".lane-view__mode-row .lane-view__mode-box").nth(2).click({ timeout: 20_000 })
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(600)
}

/**
 * NP7.15: записывать КАЖДУЮ смену выбранного файла стора аудио — синхронно, подпиской Pinia. Оракул
 * «копию не открывали»: открытие идёт только штатной точкой выбора, а она всегда меняет `selectedPath`.
 * Опрос вместо подписки пропустил бы короткий заход в копию и обратно.
 */
async function startSelectionRecorder(aPage: Page): Promise<void> {
  await aPage.evaluate(() => {
    type Audio = { selectedPath: string | null; $subscribe: (aCb: (aMutation: unknown, aState: { selectedPath: string | null }) => void, aOptions: { detached: boolean; flush: string }) => () => void }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
      | null
    const audio = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio") as Audio | undefined
    const host = window as unknown as { __np715Selected?: (string | null)[]; __np715Stop?: () => void }
    host.__np715Stop?.()
    host.__np715Selected = []
    if (audio === undefined) throw new Error("стор аудио не найден — записывать выбор нечем")
    let last = audio.selectedPath
    host.__np715Stop = audio.$subscribe((_aMutation, aState) => {
      if (aState.selectedPath === last) return
      last = aState.selectedPath
      host.__np715Selected?.push(aState.selectedPath)
    }, { detached: true, flush: "sync" })
  })
}

async function readSelectionRecord(aPage: Page): Promise<(string | null)[]> {
  return aPage.evaluate(() => {
    const host = window as unknown as { __np715Selected?: (string | null)[]; __np715Stop?: () => void }
    host.__np715Stop?.()
    host.__np715Stop = undefined
    return host.__np715Selected ?? []
  })
}

/** Ctrl+Z с убранным фокусом (приём scenario-np34): в поле ввода сочетание ушло бы полю. */
async function undoByKeyboard(aPage: Page): Promise<void> {
  await aPage.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await aPage.keyboard.press("Control+z")
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `np33-new-${Date.now()}-${process.pid}`)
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
  const projectsRoot = join(userDataRoot, "projects")
  const nonamePath = join(userDataRoot, "documents", "noname.gnaural")
  info(`ожидаемый noname: ${nonamePath}`)
  info(`фикстура владельца: ${fixture}`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Формы и панели — плавающими в известных местах: доковые ячейки зависят от раскладки владельца,
  // а жест обязан быть воспроизводимым (тот же приём, что у scenario-np34).
  await context.addInitScript((aKeyPrefix: string) => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 240, w: 800, h: 700 },
      "undo-journal": { x: 840, y: 240, w: 400, h: 480 },
      "project-new": { x: 900, y: 760, w: 560, h: 320 },
      // NP7.4: форма имени — в правом верхнем углу, как у scenario-np34: плашки всплывают снизу.
      "project-name": { x: 1250, y: 40, w: 440, h: 320 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-mode`, "floating")
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-float`, JSON.stringify(rect))
    }
  }, viewKeyPrefix())

  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))

  // ОТВЕТЫ РУЧКИ «ОЧИСТИТЬ» (NP6.4). Запись заводится СИНХРОННО, а тело дописывается, когда его
  // отдаст браузер: иначе быстрый прогон успел бы прочитать список до того, как в нём что-то
  // появилось, и «ручку не звали» нельзя было бы отличить от «ещё не дочитали».
  interface ResetCall { status: number; body: string }
  const resetDefaultCalls: ResetCall[] = []
  page.on("response", (aResponse) => {
    if (!aResponse.url().endsWith("/api/projects/reset-default")) return
    const call: ResetCall = { status: aResponse.status(), body: "(тело ещё читается)" }
    resetDefaultCalls.push(call)
    void aResponse.text().then(
      (aBody) => { call.body = aBody.slice(0, 300) },
      (aError) => { call.body = `(тело недоступно: ${String(aError)})` },
    )
  })

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const started = await waitForSelected(page, nonamePath, OPEN_WAIT_MS)
  check("предусловие: старт открыл noname и путь заготовки известен клиенту",
    samePath(started.defaultProjectPath, nonamePath), String(started.defaultProjectPath))

  // Эталон заготовки снимается СЕЙЧАС, до единой правки: именно с ним сверяется «Очистить».
  const nonameTemplate = await readFile(nonamePath, "utf8")
  const nonameTemplateFreq = await firstBaseFreq(nonamePath)
  info(`эталон noname: basefreq первой точки = ${String(nonameTemplateFreq)}`)

  await page.waitForTimeout(SETTLE_MS)
  await openUndoJournal(page)
  check("предусловие: у свежего noname панель журнала пуста",
    await journalPanelIsEmpty(page), `заглушка «журнал пуст» видна: ${await journalPanelIsEmpty(page)}`)

  // ── ФАЗА 1. ПУСТОЙ noname → БЕЗ ВОПРОСОВ (первая половина verify) ─────────────────────────────
  console.log("\n[1] Пустой noname: Проект→Новый не спрашивает")
  const sectionIcons = await invokeProjectNew(page)
  // ПОРЯДОК NP-D10 — НА ЭКРАНЕ, а не только в реестре: между реестром и меню стоят buildMenuModel и
  // AppMenuList, и ни один из них юнитом не проходит. Проверяется здесь один раз — на ПЕРВОМ вызове,
  // пока список недавних команд ещё пуст и раздел заведомо не спутать ни с чем.
  //
  // ОЖИДАНИЕ БЕРЁТСЯ ИЗ РЕЕСТРА, А НЕ ПИШЕТСЯ СПИСКОМ (NP6.4): литеральный список был третьей копией
  // NP-D10 и протух на первой же законной команде — NP5.2 привёл в раздел «Добавить голос…», и проба
  // покраснела не на своём предмете. Разбор и довод — в `editor-commands-registry.ts`.
  check("меню: раздел «Проект» на экране — это раздел реестра, ЦЕЛИКОМ и в его порядке (NP-D10)",
    JSON.stringify(sectionIcons) === JSON.stringify(PROJECT_SECTION_COMMANDS.map((aCommand) => aCommand.icon)),
    describeMenuSection(PROJECT_SECTION_COMMANDS, sectionIcons))
  // ЯКОРЬ ЭТОГО ШАГА, который не протухает: NP-D3 называет «Новый» ПЕРВЫМ пунктом раздела, и этим
  // он останется, сколько бы команд в раздел ни приехало.
  check("меню: «Новый» — ПЕРВЫЙ пункт раздела «Проект» (NP-D3)",
    sectionIcons[0] === "note_add", JSON.stringify(sectionIcons))
  await page.waitForTimeout(NO_DIALOG_QUIET_MS)
  const afterEmpty = await readStores(page)

  // ГЛАВНАЯ ПРОВЕРКА ФАЗЫ. Она не «зелёная пустота»: тем же жестом в фазе 3 диалог ПОЯВЛЯЕТСЯ, а
  // сам жест доказан кликом (ненайденный пункт меню роняет обвязку с диагностикой).
  check("ПУСТОЙ noname: диалога НЕТ — ни в сторе, ни на экране",
    afterEmpty.newRequest === null && !(await clearButton(page).isVisible().catch(() => false)),
    JSON.stringify(afterEmpty.newRequest))
  check("ПУСТОЙ noname: и формы имени тоже нет — «Новый» не то же самое, что «Сохранить как»",
    afterEmpty.nameRequest === null, JSON.stringify(afterEmpty.nameRequest))
  check("ПУСТОЙ noname: файл заготовки не тронут",
    (await readFile(nonamePath, "utf8")) === nonameTemplate, `basefreq ${String(await firstBaseFreq(nonamePath))}`)
  check("ПУСТОЙ noname: редактор остался на нём же",
    samePath(afterEmpty.selectedPath, nonamePath), String(afterEmpty.selectedPath))

  // ── ФАЗА 2. ЧУЖОЙ ФАЙЛ → ПЕРЕКЛЮЧЕНИЕ БЕЗ ВОПРОСОВ (NP-D3, п.13 владельца) ────────────────────
  console.log("\n[2] Чужой файл: Проект→Новый переключает на noname без вопросов")
  await preloadFixture(page, fixture)
  await page.waitForTimeout(SETTLE_MS)
  await openTrackEditor(page)
  const fixtureFreqBefore = await firstBaseFreq(fixture)
  await editFirstPoint(page, "321")
  const editedFixture = await waitFileBaseFreq(fixture, "321")
  // ПРЕДПОСЫЛКА: у чужого файла есть СВОЙ непустой журнал. Без неё «не спросили» ничего не значит —
  // спрашивать было бы не о чем и так (память «Assertions that pass by themselves»).
  check("предусловие: у файла владельца есть правка и журнал",
    editedFixture === "321" && editedFixture !== fixtureFreqBefore,
    `в файле ${String(editedFixture)}, было ${String(fixtureFreqBefore)}`)
  check("предусловие: панель журнала чужого файла НЕ пуста",
    !(await journalPanelIsEmpty(page)), `заглушка «журнал пуст» видна: ${await journalPanelIsEmpty(page)}`)

  // NP7.15: запись выбора файлов проверяется ЗДЕСЬ, где выбор заведомо меняется: в фазе 6 она служит
  // оракулом «копию не открывали», и пустая запись там ничего бы не значила, не умей она записывать.
  await startSelectionRecorder(page)
  await invokeProjectNew(page)
  const afterSwitch = await waitForSelected(page, nonamePath, OPERATION_WAIT_MS)
  const selected2 = await readSelectionRecord(page)
  check("обвязка: запись выбора файлов ловит смену документа (её оракул нужен фазе 6)",
    selected2.some((aPath) => samePath(aPath, nonamePath)), JSON.stringify(selected2))

  check("ЧУЖОЙ ФАЙЛ: редактор переключился на noname", samePath(afterSwitch.selectedPath, nonamePath),
    String(afterSwitch.selectedPath))
  check("ЧУЖОЙ ФАЙЛ: диалога не было — про чужой журнал не спрашивают",
    afterSwitch.newRequest === null, JSON.stringify(afterSwitch.newRequest))
  check("ЧУЖОЙ ФАЙЛ: расписание noname загружено без ошибки",
    afterSwitch.scheduleError === null, String(afterSwitch.scheduleError))
  check("ЧУЖОЙ ФАЙЛ: его правка на диске цела — переключение ничего не стирает",
    (await firstBaseFreq(fixture)) === "321", String(await firstBaseFreq(fixture)))

  // ── ФАЗА 3. ПОСЛЕ ПРАВКИ → ДИАЛОГ (вторая половина verify) ────────────────────────────────────
  console.log("\n[3] Непустой noname: Проект→Новый спрашивает")
  await page.waitForTimeout(SETTLE_MS)
  await openTrackEditor(page)
  await editFirstPoint(page, "777")
  const nonameEdited = await waitFileBaseFreq(nonamePath, "777")
  check("предусловие: правка дошла до noname — есть что терять",
    nonameEdited === "777" && nonameEdited !== nonameTemplateFreq,
    `в файле ${String(nonameEdited)}, эталон ${String(nonameTemplateFreq)}`)

  await openUndoJournal(page)
  check("предусловие: панель журнала noname НЕ пуста",
    !(await journalPanelIsEmpty(page)), `заглушка «журнал пуст» видна: ${await journalPanelIsEmpty(page)}`)
  const nonameProjectBefore = projectFor(await readProjectsOnDisk(projectsRoot), nonamePath)
  check("предусловие: у noname на диске появился журнал",
    (nonameProjectBefore?.journalFiles.length ?? 0) > 0,
    `${String(nonameProjectBefore?.id)}: ${JSON.stringify(nonameProjectBefore?.journalFiles ?? [])}`)

  await invokeProjectNew(page)
  await clearButton(page).waitFor({ timeout: 20_000 })
  const asked = await readStores(page)

  // ГЛАВНАЯ ПРОВЕРКА ФАЗЫ.
  check("НЕПУСТОЙ noname: диалог появился и адресован ЗАГОТОВКЕ",
    asked.newRequest !== null && samePath(asked.newRequest.nonamePath, nonamePath),
    JSON.stringify(asked.newRequest))
  // Критерий «непуст» получил НАСТОЯЩИЙ счёт живой модели, а не единицу «на всякий случай».
  check("НЕПУСТОЙ noname: вопрос обоснован счётом шагов журнала (> 0)",
    (asked.newRequest?.journalStepCount ?? 0) > 0, JSON.stringify(asked.newRequest))
  // И ВТОРАЯ половина согласна: файл на диске уже не заготовка. Проверяется отдельно, потому что
  // в фазе 5 она обязана сработать ОДНА, без журнала.
  check("НЕПУСТОЙ noname: содержательная половина критерия тоже сказала «отличается»",
    asked.newRequest?.contentDiffers === true, JSON.stringify(asked.newRequest))
  // Три кнопки NP-D3 на месте — «Отмена» это отказ от действия, а не судьба данных.
  const buttons = {
    clear: await page.locator('[data-testid="project-new-clear"]').count(),
    saveAs: await page.locator('[data-testid="project-new-save-as"]').count(),
    cancel: await page.locator('[data-testid="project-new-cancel"]').count(),
  }
  check("НЕПУСТОЙ noname: в диалоге все три кнопки NP-D3",
    buttons.clear === 1 && buttons.saveAs === 1 && buttons.cancel === 1, JSON.stringify(buttons))

  // ── ФАЗА 4. «ОЧИСТИТЬ» ОБНУЛЯЕТ ЖУРНАЛ (третья половина verify) ───────────────────────────────
  console.log("\n[4] «Очистить»: файл к заготовке, журнал в ноль")
  await clearButton(page).click({ timeout: 20_000 })
  const restored = await waitFileEquals(nonamePath, nonameTemplate, OPERATION_WAIT_MS)

  check("ОЧИСТИТЬ: файл ПОБАЙТОВО вернулся к заготовке",
    restored === nonameTemplate,
    `basefreq ${String(await firstBaseFreq(nonamePath))}, эталон ${String(nonameTemplateFreq)}`)

  const journalEmpty = await waitJournalPanelEmpty(page, OPERATION_WAIT_MS)
  check("ОЧИСТИТЬ: ПАНЕЛЬ ЖУРНАЛА ПУСТА (дословно из verify шага)", journalEmpty,
    `заглушка «журнал пуст» видна: ${journalEmpty}`)

  // ОТВЕТ РУЧКИ — ПЕРВЫМ (NP6.4). Отказ `reset-default` виден снаружи только следствиями («файл не
  // тот», «панель не пуста»), и разбирать их по очереди значит гадать. Спрашиваем прямо: что
  // ответил сервер и не показывает ли форма отказ.
  const resetCalls = resetDefaultCalls.slice()
  const afterClearFailure = (await readStores(page)).failure
  check("ОЧИСТИТЬ: ручка reset-default позвана и ответила 200",
    resetCalls.length === 1 && resetCalls[0]?.status === 200,
    resetCalls.length === 0 ? "ручку не звали вовсе" : JSON.stringify(resetCalls))
  check("ОЧИСТИТЬ: форма не показывает отказа", afterClearFailure === null, JSON.stringify(afterClearFailure))

  // ПАПКА ПРОЕКТА ОБЯЗАНА БЫТЬ НА МЕСТЕ (NP6.4). `reset-default` сносит её вместе с журналом и тут
  // же заводит заново штатным openProject — то есть «папки нет» это НЕ успех операции, а признак
  // того, что она оборвалась посередине. Без этой проверки «журнала нет» сходилось само собой:
  // ЗАМЕРЕНО в прогоне владельца 2026-09-19 — проверка ПРОШЛА, напечатав `undefined: []`, ровно в
  // том прогоне, где «Очистить» не довело дело до конца (память «Assertions that pass by themselves»).
  const nonameProjectAfter = projectFor(await readProjectsOnDisk(projectsRoot), nonamePath)
  check("ОЧИСТИТЬ: папка проекта noname НА ДИСКЕ ЕСТЬ — она заведена заново",
    nonameProjectAfter !== undefined,
    nonameProjectAfter === undefined ? `проекта по пути ${nonamePath} на диске НЕТ ВОВСЕ` : nonameProjectAfter.id)
  check("ОЧИСТИТЬ: журнал снесён и НА ДИСКЕ вместе с папкой проекта",
    nonameProjectAfter !== undefined && nonameProjectAfter.journalFiles.length === 0,
    `${String(nonameProjectAfter?.id)}: ${JSON.stringify(nonameProjectAfter?.journalFiles ?? [])}`)

  const afterClear = await readStores(page)
  check("ОЧИСТИТЬ: форма ушла", afterClear.newRequest === null, JSON.stringify(afterClear.newRequest))
  check("ОЧИСТИТЬ: редактор остался на noname и расписание загружено без ошибки",
    samePath(afterClear.selectedPath, nonamePath) && afterClear.scheduleError === null,
    `${String(afterClear.selectedPath)} / ${String(afterClear.scheduleError)}`)

  // И круг замыкается: очищенный noname снова «пуст», то есть вопроса больше не будет.
  //
  // NP7.13: сначала ДОЖДАТЬСЯ, пока редактор перечитает файл. «Очистить» кончается вызовом
  // `reloadSchedule`, а он асинхронный: файл на диске и пустая панель журнала (обе проверки выше)
  // истинны СРАЗУ после ручки, а модель доезжает до заготовки только с ответом GET расписания.
  // Вопрос «пуст ли noname» критерий задаёт МОДЕЛИ (подпись её содержимого), и спрошенный раньше
  // ответа он честно видит прежнее содержимое: `journalStepCount 0, contentDiffers true`. ЗАМЕРЕНО
  // 2026-09-26: этот сценарий с задержкой ответа расписания на 1,5 с краснеет ровно этой строкой; в
  // следе красных прогонов перечитывание шло 370–1440 мс, в зелёных — 30–70 мс. Ждём УСЛОВИЕ
  // (стор держит расписание заготовки, загрузка закончена), а сколько ждали — печатаем.
  const reloadWaitStarted = Date.now()
  const reloaded = await waitScheduleFirstBase(page, Number(nonameTemplateFreq), OPERATION_WAIT_MS)
  check("ОЧИСТИТЬ: редактор перечитал файл — в сторе расписание заготовки",
    reloaded, `ждали ${Date.now() - reloadWaitStarted} мс из ${OPERATION_WAIT_MS} мс`)
  await invokeProjectNew(page)
  await page.waitForTimeout(NO_DIALOG_QUIET_MS)
  const afterClearAgain = await readStores(page)
  check("ОЧИСТИТЬ: очищенный noname снова считается пустым — вопроса нет",
    afterClearAgain.newRequest === null, JSON.stringify(afterClearAgain.newRequest))
  check("ОЧИСТИТЬ: и файл при этом по-прежнему равен заготовке",
    (await readFile(nonamePath, "utf8")) === nonameTemplate, `basefreq ${String(await firstBaseFreq(nonamePath))}`)

  // ── ФАЗА 5. ЖУРНАЛА НЕТ, А ДАННЫЕ ЕСТЬ — ВТОРАЯ ПОЛОВИНА КРИТЕРИЯ ОДНА (NP-D3) ────────────────
  //
  // Ровно тот случай, ради которого половина заведена, и в жизни он достижим пятью путями (разбор в
  // шапке `composables/project-new-rules.ts`): настройка «очищать журнал при закрытии», авточистка
  // по сроку или размеру, отказ усыновления, правка файла при закрытой программе. Здесь он изображён
  // самым прямым из них — папка проекта СНОСИТСЯ С ДИСКА, а окно перезапускается: для клиента это и
  // есть «журнала нет», и особого состояния ему выдумывать не пришлось.
  console.log("\n[5] Журнала нет, а данные есть: спрашиваем по содержимому")
  await page.waitForTimeout(SETTLE_MS)
  await openTrackEditor(page)
  await editFirstPoint(page, "432")
  check("предусловие: правка снова дошла до noname",
    (await waitFileBaseFreq(nonamePath, "432")) === "432", String(await firstBaseFreq(nonamePath)))

  const doomed = projectFor(await readProjectsOnDisk(projectsRoot), nonamePath)
  check("предусловие: папка проекта noname с журналом на диске есть",
    (doomed?.journalFiles.length ?? 0) > 0,
    `${String(doomed?.id)}: ${JSON.stringify(doomed?.journalFiles ?? [])}`)
  // Сносится ПАПКА ПРОЕКТА (журнал), сам документ не трогаем: правка владельца остаётся в файле.
  rmSync(join(projectsRoot, doomed?.id ?? "нет-такой-папки"), { recursive: true, force: true })
  check("предусловие: журнал снесён с диска, а документ цел",
    projectFor(await readProjectsOnDisk(projectsRoot), nonamePath) === undefined &&
      (await firstBaseFreq(nonamePath)) === "432",
    String(await firstBaseFreq(nonamePath)))

  // Перезапуск окна — новый экземпляр программы: сторы чистые, журнала нет ни на диске, ни в памяти.
  await page.reload({ waitUntil: "load" })
  const reopened = await waitForSelected(page, nonamePath, OPEN_WAIT_MS)
  check("предусловие: после перезапуска редактор снова в noname, расписание прочитано",
    samePath(reopened.selectedPath, nonamePath) && reopened.scheduleError === null,
    `${String(reopened.selectedPath)} / ${String(reopened.scheduleError)}`)
  await openUndoJournal(page)
  check("предусловие: ЖУРНАЛ ПУСТ — журнальной половине критерия сказать нечего",
    await journalPanelIsEmpty(page), `заглушка «журнал пуст» видна: ${await journalPanelIsEmpty(page)}`)

  await invokeProjectNew(page)
  await clearButton(page).waitFor({ timeout: 20_000 })
  const askedByContent = await readStores(page)

  // ГЛАВНАЯ ПРОВЕРКА ФАЗЫ: спросили, хотя шагов НОЛЬ. До второй половины критерия «Очистить» стёрло
  // бы эту правку молча.
  check("БЕЗ ЖУРНАЛА: диалог появился — сработала содержательная половина критерия",
    askedByContent.newRequest !== null && askedByContent.newRequest.journalStepCount === 0 &&
      askedByContent.newRequest.contentDiffers,
    JSON.stringify(askedByContent.newRequest))

  // …и срабатывает она не «всегда»: очистим и спросим ещё раз — теперь содержимое РАВНО заготовке,
  // журнала по-прежнему нет, и вопроса быть не должно. Без этой пары зелёное выше могло бы означать
  // «подписи не сходятся никогда» (память «Assertions that pass by themselves»).
  await clearButton(page).click({ timeout: 20_000 })
  check("БЕЗ ЖУРНАЛА: «Очистить» вернуло файл к заготовке",
    (await waitFileEquals(nonamePath, nonameTemplate, OPERATION_WAIT_MS)) === nonameTemplate,
    `basefreq ${String(await firstBaseFreq(nonamePath))}`)
  // NP7.13: та же гонка, что в фазе 4, — вопрос задаётся модели, а она доезжает до заготовки только
  // с ответом перечитывания. Ждём условие и печатаем, сколько ждали.
  const reloadWaitStarted5 = Date.now()
  const reloaded5 = await waitScheduleFirstBase(page, Number(nonameTemplateFreq), OPERATION_WAIT_MS)
  check("БЕЗ ЖУРНАЛА: редактор перечитал файл — в сторе расписание заготовки",
    reloaded5, `ждали ${Date.now() - reloadWaitStarted5} мс из ${OPERATION_WAIT_MS} мс`)
  await invokeProjectNew(page)
  await page.waitForTimeout(NO_DIALOG_QUIET_MS)
  const quiet = await readStores(page)
  check("БЕЗ ЖУРНАЛА: подписи СХОДЯТСЯ на нетронутой заготовке — вопроса нет",
    quiet.newRequest === null, JSON.stringify(quiet.newRequest))

  // ── ФАЗА 6. NP7.4 (NP-D27): «НОВЫЙ» → «СОХРАНИТЬ КАК» ОТКРЫВАЕТ ЧИСТЫЙ noname ────────────────
  //
  // Решение владельца дословно: «Проект → Новый → „Сохранить как“: после копии открывается чистый
  // noname» — «владелец нажимал „Новый“ и ждёт новый проект». Пункт меню «Сохранить как…» при этом
  // НЕ меняется (его круг — scenario-np34, фаза 2: там редактор уходит В КОПИЮ).
  console.log("\n[6] «Новый» → «Сохранить как»: копия на диске, открыт чистый noname")
  const COPY_NAME = "Копия NP74"
  const copyPath = join(userDataRoot, "documents", `${COPY_NAME}.gnaural`)
  check("предусловие: копии под этим именем ещё нет", !(await exists(copyPath)), copyPath)

  await page.waitForTimeout(SETTLE_MS)
  const graphsBefore6 = await waitLaneGraphsWhere(page, hasTemplateGraphs, OPEN_WAIT_MS)
  check("предусловие: у очищенного noname раскладка заготовки (база + биения)",
    hasTemplateGraphs(graphsBefore6), JSON.stringify(graphsBefore6))
  // Владелец перекраивает ВИД и правит ДАННЫЕ — и то и другое новый проект наследовать не должен.
  await addVolumeMode(page)
  const spoiled6 = await waitLaneGraphsWhere(page, hasVolume, 10_000)
  check("предусловие: раскладка перекроена — добавлена «Громкость»", hasVolume(spoiled6), JSON.stringify(spoiled6))
  await openTrackEditor(page)
  await editFirstPoint(page, "555")
  check("предусловие: правка дошла до noname",
    (await waitFileBaseFreq(nonamePath, "555")) === "555", String(await firstBaseFreq(nonamePath)))
  const resetCallsBefore6 = resetDefaultCalls.length

  await invokeProjectNew(page)
  await clearButton(page).waitFor({ timeout: 20_000 })
  await page.locator('[data-testid="project-new-save-as"]').first().click({ timeout: 20_000 })
  await nameField(page).waitFor({ timeout: 20_000 })
  const askedName = await readStores(page)
  check("ИЗ «НОВОГО»: форма имени в режиме «Сохранить как», noname опознан, разговор вернётся «Новому»",
    askedName.nameRequest?.mode === "save-as" && askedName.nameRequest.noname &&
      askedName.nameRequest.afterCopy === "hand-over",
    JSON.stringify(askedName.nameRequest))
  // Нет подсказки — это вердикт, а не провал обвязки: читаем с запасным значением, а не бросаем.
  const hint = (await page.locator('[data-testid="project-name-noname-hint"]').first()
    .innerText({ timeout: 10_000 }).catch(() => "(подсказки noname в форме нет)")).trim()
  check("ИЗ «НОВОГО»: подсказка формы обещает НОВЫЙ проект, а не работу в копии", hint === NONAME_NEW_HINT, hint)

  await nameField(page).fill(COPY_NAME)
  // NP7.15: с этого мгновения записывается КАЖДЫЙ выбранный файл — оракул «копию не открывали».
  await startSelectionRecorder(page)
  await page.locator('[data-testid="project-name-confirm"]').first().click({ timeout: 20_000 })
  const outcome6 = await waitSavedAsCopyOutcome(page, `${COPY_NAME}.gnaural`, OPERATION_WAIT_MS)
  for (const notice of outcome6.notices) info(`плашка: ${notice}`)
  check("ИЗ «НОВОГО»: операция ЗАВЕРШЕНА — плашка исхода появилась", outcome6.text !== null,
    outcome6.text !== null ? "" : `за ${OPERATION_WAIT_MS} мс плашки нет; плашки: ${JSON.stringify(outcome6.notices)}`)
  // ПЛАШКА ГОВОРИТ ПРАВДУ: где лежит копия и что открыто теперь. Папка вынимается из текста и
  // сверяется как путь (разделители и регистр буквы диска приходят разные).
  const text6 = outcome6.text ?? ""
  const folder6 = text6.endsWith(SAVED_AS_COPY_TAIL)
    ? text6.slice(savedAsCopyPrefix(`${COPY_NAME}.gnaural`).length, text6.length - SAVED_AS_COPY_TAIL.length)
    : null
  check("ПЛАШКА: копия — в documents/, и открыт НОВЫЙ проект (очистка не отказала)",
    folder6 !== null && samePath(folder6, join(userDataRoot, "documents")) && !text6.includes(SAVED_AS_COPY_CLEAR_FAILED),
    text6)

  const afterSaveAs = await readStores(page)
  check("ИЗ «НОВОГО»: ни одной формы на экране", afterSaveAs.newRequest === null && afterSaveAs.nameRequest === null,
    `${JSON.stringify(afterSaveAs.newRequest)} / ${JSON.stringify(afterSaveAs.nameRequest)}`)
  // ГЛАВНЫЕ ПРОВЕРКИ ФАЗЫ.
  check("ИЗ «НОВОГО»: РЕДАКТОР НА noname, расписание без ошибки",
    samePath(afterSaveAs.selectedPath, nonamePath) && afterSaveAs.scheduleError === null,
    `${String(afterSaveAs.selectedPath)} / ${String(afterSaveAs.scheduleError)}`)
  // «Редактор сейчас на noname» прошло бы и тогда, когда копию открыли, а потом вернулись: оракул
  // того, что копию НЕ ОТКРЫВАЛИ, — запись каждого выбора файла за всю операцию. До NP7.15 им были
  // «недавние», но NP-D45 («Добавлять») кладёт туда копию нарочно — и без открытия.
  const selected6 = await readSelectionRecord(page)
  check("ИЗ «НОВОГО»: КОПИЮ РЕДАКТОР НЕ ОТКРЫВАЛ — ни один выбор файла за операцию не был копией",
    !selected6.some((aPath) => samePath(aPath, copyPath)), JSON.stringify(selected6))
  // NP7.15 (NP-D45): «сохранил работу и захочет к ней вернуться» — копия в «Недавних», ПЕРВОЙ, а
  // открытый noname — следом.
  check("ИЗ «НОВОГО»: КОПИЯ В «НЕДАВНИХ» — первой, открытый noname следом (NP-D45)",
    samePath(afterSaveAs.recentFiles[0] ?? null, copyPath) && samePath(afterSaveAs.recentFiles[1] ?? null, nonamePath),
    JSON.stringify(afterSaveAs.recentFiles))
  check("ИЗ «НОВОГО»: КОПИЯ НА ДИСКЕ — с правкой владельца",
    (await firstBaseFreq(copyPath)) === "555", `${copyPath}: ${String(await firstBaseFreq(copyPath))}`)

  const restored6 = await waitFileEquals(nonamePath, nonameTemplate, OPERATION_WAIT_MS)
  check("ИЗ «НОВОГО»: noname ПОБАЙТОВО вернулся к заготовке",
    restored6 === nonameTemplate, `basefreq ${String(baseFreqOf(restored6))}, эталон ${String(nonameTemplateFreq)}`)
  const projects6 = await readProjectsOnDisk(projectsRoot)
  const copyProject6 = projectFor(projects6, copyPath)
  const nonameProject6 = projectFor(projects6, nonamePath)
  check("ИЗ «НОВОГО»: журнал уехал В КОПИЮ — работу можно продолжить с историей",
    (copyProject6?.journalFiles.length ?? 0) > 0,
    `${String(copyProject6?.id)}: ${JSON.stringify(copyProject6?.journalFiles ?? [])}`)
  check("ИЗ «НОВОГО»: папка noname заведена заново и журнал в ней пуст",
    nonameProject6 !== undefined && nonameProject6.journalFiles.length === 0,
    nonameProject6 === undefined ? `проекта по пути ${nonamePath} на диске НЕТ ВОВСЕ` : JSON.stringify(nonameProject6.journalFiles))
  const reset6 = resetDefaultCalls.slice(resetCallsBefore6)
  check("ИЗ «НОВОГО»: reset-default позвана ОДИН раз и ответила 200",
    reset6.length === 1 && reset6[0]?.status === 200, JSON.stringify(reset6))
  check("ИЗ «НОВОГО»: панель журнала пуста", await waitJournalPanelEmpty(page, OPERATION_WAIT_MS))
  const reload6Started = Date.now()
  const reloaded6 = await waitScheduleFirstBase(page, Number(nonameTemplateFreq), OPERATION_WAIT_MS)
  check("ИЗ «НОВОГО»: редактор перечитал noname — в сторе расписание заготовки",
    reloaded6, `ждали ${Date.now() - reload6Started} мс из ${OPERATION_WAIT_MS} мс`)
  const graphs6 = await waitLaneGraphsWhere(page, hasTemplateGraphs, OPERATION_WAIT_MS)
  check("ИЗ «НОВОГО»: вид нового проекта — раскладка заготовки, «Громкость» не унаследована",
    hasTemplateGraphs(graphs6), JSON.stringify(graphs6))
  await invokeProjectNew(page)
  await page.waitForTimeout(NO_DIALOG_QUIET_MS)
  const fresh6 = await readStores(page)
  check("ИЗ «НОВОГО»: открытый noname — уже новый проект, «Новый» больше не спрашивает",
    fresh6.newRequest === null, JSON.stringify(fresh6.newRequest))

  // ── ФАЗА 7. NP7.4 (NP-D30): «ОЧИСТИТЬ» ПРИ СОДЕРЖИМОМ, УЖЕ РАВНОМ ЗАГОТОВКЕ ─────────────────
  //
  // Решение владельца дословно: «„Очистить“ всегда возвращает раскладку графиков к заготовке, даже
  // если файл уже совпадал с ней». Состояние собирается так, как его собирает владелец: раскладка
  // перекроена, точка поправлена и правка ОТМЕНЕНА — журнал непуст (иначе «Новый» не спросил бы
  // вовсе), а содержимое снова заготовка. Перечитанный после «Очистить» файл совпадает с базой
  // модели, и до правки ворота buildModel пропускали его без перестройки — раскладка оставалась.
  console.log("\n[7] «Очистить» при файле, уже равном заготовке: раскладка всё равно возвращается")
  await addVolumeMode(page)
  const spoiled7 = await waitLaneGraphsWhere(page, hasVolume, 10_000)
  check("предусловие: раскладка перекроена — добавлена «Громкость»", hasVolume(spoiled7), JSON.stringify(spoiled7))
  await openTrackEditor(page)
  await editFirstPoint(page, "444")
  check("предусловие: правка дошла до noname",
    (await waitFileBaseFreq(nonamePath, "444")) === "444", String(await firstBaseFreq(nonamePath)))
  await undoByKeyboard(page)
  // Запись файла форматирует числа по-своему, поэтому сверка ЧИСЛОМ, а не строкой.
  const sameFreq = (aValue: string | null): boolean =>
    aValue !== null && nonameTemplateFreq !== null && Math.abs(Number(aValue) - Number(nonameTemplateFreq)) < 1e-6
  const undoneFreq = baseFreqOf(await waitFileContent(nonamePath, (aContent) => sameFreq(baseFreqOf(aContent)), 15_000))
  check("предусловие: отмена вернула в файл значение заготовки",
    sameFreq(undoneFreq), `в файле ${String(undoneFreq)}, эталон ${String(nonameTemplateFreq)}`)
  await page.waitForTimeout(SETTLE_MS)

  await invokeProjectNew(page)
  await clearButton(page).waitFor({ timeout: 20_000 })
  const asked7 = await readStores(page)
  // ПРЕДПОСЫЛКА ФАЗЫ ЦЕЛИКОМ: спросил ЖУРНАЛ, а содержимое — заготовка. Без неё «раскладка вернулась»
  // ниже ничего не значит: при отличающемся содержимом перестройка была и до правки (фаза 4).
  check("предусловие: «Новый» спросил из-за ЖУРНАЛА, а содержимое равно заготовке",
    asked7.newRequest !== null && asked7.newRequest.journalStepCount > 0 && !asked7.newRequest.contentDiffers,
    JSON.stringify(asked7.newRequest))
  const resetCallsBefore7 = resetDefaultCalls.length
  await clearButton(page).click({ timeout: 20_000 })

  const graphs7 = await waitLaneGraphsWhere(page, hasTemplateGraphs, OPERATION_WAIT_MS)
  check("ОЧИСТИТЬ ПРИ ФАЙЛЕ = ЗАГОТОВКЕ: раскладка вернулась к заготовке (NP-D30)",
    hasTemplateGraphs(graphs7), JSON.stringify(graphs7))
  const reset7 = resetDefaultCalls.slice(resetCallsBefore7)
  check("ОЧИСТИТЬ ПРИ ФАЙЛЕ = ЗАГОТОВКЕ: reset-default позвана ОДИН раз и ответила 200",
    reset7.length === 1 && reset7[0]?.status === 200, JSON.stringify(reset7))
  check("ОЧИСТИТЬ ПРИ ФАЙЛЕ = ЗАГОТОВКЕ: панель журнала пуста", await waitJournalPanelEmpty(page, OPERATION_WAIT_MS))
  const state7 = await readStores(page)
  check("ОЧИСТИТЬ ПРИ ФАЙЛЕ = ЗАГОТОВКЕ: редактор на noname, расписание без ошибки",
    samePath(state7.selectedPath, nonamePath) && state7.scheduleError === null,
    `${String(state7.selectedPath)} / ${String(state7.scheduleError)}`)

  // Раскладка принадлежит ПРОЕКТУ: перезапуск окна (метки нет — файл лежит, `created: false`)
  // поднимает её из секции. До правки в секции и в per-path записи осталась бы «Громкость».
  await page.waitForTimeout(SETTLE_MS)
  await page.reload({ waitUntil: "load" })
  const reopened7 = await waitForSelected(page, nonamePath, OPEN_WAIT_MS)
  check("предусловие: после перезапуска редактор снова в noname",
    samePath(reopened7.selectedPath, nonamePath) && reopened7.scheduleError === null,
    `${String(reopened7.selectedPath)} / ${String(reopened7.scheduleError)}`)
  const graphsRestart7 = await waitLaneGraphsWhere(page, hasTemplateGraphs, OPEN_WAIT_MS)
  check("ПЕРЕЗАПУСК: раскладка заготовки приехала из проекта — «Громкость» не вернулась",
    hasTemplateGraphs(graphsRestart7), JSON.stringify(graphsRestart7))

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-np33-project-new: OK" : `scenario-np33-project-new: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
