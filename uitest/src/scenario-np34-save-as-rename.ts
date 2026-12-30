// NP3.4 — ЗАМОК ЖИВОЙ ПОЛОВИНЫ «ПРОЕКТ→ПЕРЕИМЕНОВАТЬ…» И «ПРОЕКТ→СОХРАНИТЬ КАК…».
//
// Дословно verify шага: «живое приложение: после rename папка проекта переехала, журнал цел, undo
// работает; после save-as редактор в копии, noname пуст».
//
// ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ, ЧЕГО НЕ ВИДЯТ ЮНИТЫ. Юниты
// (GnauralCore/ui/composables/project-name-rules.test.ts и ui/stores/project-name.test.ts) запирают
// ПРАВИЛА и ПОРЯДОК ШАГОВ на подставной сети. Они не могут сказать, что:
//   * пункты меню вообще СУЩЕСТВУЮТ в дереве и доходят до стора — жест идёт через реестр команд,
//     сборку меню и AppMenuList, и ни одно из этих звеньев юнит не проходит (память «Lock the live
//     gesture path»);
//   * сервер ПРАВДА переносит папку проекта вместе с документом и журнал после переезда ЖИВОЙ —
//     это утверждение о файловой системе Windows и об очередях сервера, а не о клиенте;
//   * отмена ПОСЛЕ переезда работает: журнал в новой папке принят и продолжен, а не начат с нуля;
//   * «Сохранить как» из noname правда оставляет заготовку — то есть `reset-default` доехал ПОСЛЕ
//     открытия копии и ничего не сломал ни в копии, ни в noname.
//
// NP7.3 (NP-D26) — ФАЗЫ 3-5. Решение владельца дословно: «Слева от имени текщей папки нужна кнопка
// для выбора папки, если пользователь захочет выбрать другую, то он должен это суметь сделать», и
// два отказа, им найденные: «сообщение на двух языках: Не удалось сохранить копию проекта: имя уже
// занято (Cannot copy a project onto itself: noname.gnaural)» и «Невозможно сохранить проект,
// указав имя файла C:\…\documents\noname1.gnaural — Имя не может содержать разделители пути».
//   [3] папка выбрана КНОПКОЙ формы в ШТАТНОМ обозревателе (режим папки) → копия легла туда;
//   [4] полный путь набран В ПОЛЕ → копия легла туда (папки ещё нет — сервер её заводит);
//   [5] отказы ГОВОРЯТ ПО-РУССКИ, по живому серверу: копия в самого себя, диск, которого нет,
//       папка без права записи. Юнит запирает разбор по фразам сервера; здесь — что живой сервер
//       (Bun, настоящая ФС Windows) говорит именно те фразы и коды, по которым разбор различает.
//
// NP7.16 (NP-D46, NP-D47) — ФАЗЫ 3 и 3б. Замечание владельца дословно: «В диалоге выбора папки нужно
// добавить кнопку "Создать папку" и кнопку "Back" (стрелочку слева от стрелочки Up) для возврата к
// предыдущей папке».
//   [3]  «Back» в выборе папки: свежий показ — серый; после перехода по крошке возвращает в ПРЕДЫДУЩУЮ
//        папку (documents/), а не в родителя той, где стоим, — это история, а не «Вверх»;
//   [3б] «Создать папку»: негодное имя (CON) держит «Создать» серой и называет причину; занятое имя —
//        отказ по-русски, по живому серверу; годное — папка СРАЗУ на диске и открыта, «Back» ведёт в
//        папку, где её создали, и там она уже в списке; копия ложится в новую папку.
//
// NP7.15 (NP-D44) — ФАЗА 2б. Выбор владельца «Сбрасывать и раскладку»: пункт меню из noname
// возвращает noname к заготовке ЦЕЛИКОМ — и файл, и раскладку графиков, как «Очистить» (NP-D30).
// Раскладка noname перед копией испорчена «Громкостью»; после операции копия свою раскладку сохранила,
// хранилища noname (секции на диске, per-path запись localStorage) — заготовка, и noname, открытый
// снова — в сеансе и после перезапуска окна, — показывает base+beat.
//
// ЧЕГО ЭТОТ СЦЕНАРИЙ НЕ ПРОВЕРЯЕТ (названо нарочно):
//   * ФОРМУ ИМЕНИ как правило: запрещённые символы, зарезервированные имена (CON/NUL), длину и
//     хвостовую точку. Это чистая функция, и она заперта юнитом целиком; окно добавило бы к этому
//     только медленный способ набрать те же строки.
//   * Остальные ОТКАЗЫ ручек (EXDEV, старый сервер, молчание сети). В песочнице сервер всегда свой
//     и свежий, а том один; эти ветки заперты юнитом стора и `project-name-failure-text.test.ts`.
//   * ОТСОЕДИНЁННЫЙ обозреватель в режиме папки (снимок bridge-state): отрыв панели как механизм
//     проверяет probe-panel-dock, а режим едет тем же снимком, что и у остальных remote-панелей.
//     «Back» и «Создать папку» (NP7.16) живут целиком внутри панели и её стора — у отдельного окна
//     они свои, тем же кодом; наружу по мосту уходит только прежнее `folder`.
//   * «Back» и «Создать папку» в виде «Дерево» и отказы «нет прав / нет диска» у «Создать папку» —
//     их запирают юниты (fs-browser-history / fs-browser-create-folder в GnauralCore, fs-browser-local
//     в server); здесь — живой путь жеста и одна живая причина отказа (имя занято).
//   * ДИАЛОГ «Проект→Новый» и его кнопку «Сохранить как» — это NP3.3, следующий шаг. Здесь
//     проверяется только то, что механику можно позвать (её зовёт пункт меню).
//   * ДОК И ОТРЫВ формы: у панели выключен отрыв, а место в дереве раскладки проверяет
//     probe-panel-dock.
//
// ПОЧЕМУ КОРЕНЬ ПОЛЬЗОВАТЕЛЬСКИХ ДАННЫХ ПЕРЕНОСИТСЯ В ПЕСОЧНИЦУ ЯВНО — та же причина, что у
// scenario-np32-startup-noname: noname лежит в `<userDataRoot>/documents/`, а доступ сервера к
// аудиофайлам ограничен заборчиком HK_WRITE_FENCE = `<sandbox>/files`. Без переноса noname
// создался бы, но его расписание не загрузилось бы (403), и сценарий мерил бы не то.
//
// Запуск: node src/scenario-np34-save-as-rename.ts [--headed]
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync } from "node:fs"
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"

import { chromium, type Locator, type Page, type Request } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { readFileWhenStable, waitFileContent } from "./file-wait.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { sandboxDirFromEnv, uitestPort } from "./uitest-env.ts"
import { viewKey, viewKeyPrefix } from "./hosts.ts"
import { openLaneFormOf } from "./lane-form-kit.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)

/** Подъём страницы + сетевой круг + разбор расписания (та же страховка, что у NP3.2). */
const OPEN_WAIT_MS = 60_000
/** Переезд документа и папки проекта: стоп сессии, дренаж очередей, два `fs.rename`. */
const OPERATION_WAIT_MS = 45_000
/** Пауза после правки: write-through идёт дебаунсом в 250 мс, журнал — своей очередью. */
const SETTLE_MS = 1_500

/** Имена, которые набирает «владелец». Пробел внутри — нарочно: слаг папки его переваривает. */
const RENAMED_TO = "Вечер NP34"
const COPY_TO = "Копия NP34"
/** NP7.3: копия в папку, выбранную кнопкой, и копия по полному пути, набранному в поле. */
const PICKED_TO = "Папка NP73"
const TYPED_TO = "Путь NP73"
/** NP7.16: папка, созданная кнопкой «Создать папку», и копия, которая ложится в неё. */
const CREATED_DIR = "np716 Новая"
const CREATED_TO = "Новая NP716"
/** Подпись отказа «имя занято» — ru.json `fsBrowser.newFolderReasonExists` дословно. */
const NEW_FOLDER_EXISTS_REASON = "здесь уже есть папка или файл с таким именем"
/** Подпись отказа копии, когда писать в папку нельзя (нет прав или нет диска) — ru.json дословно. */
const ACCESS_TEXT =
  "Не удалось сохранить копию проекта: нет доступа на запись — такого диска нет, папка защищена от записи или занята другой программой"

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

const exists = async (aPath: string): Promise<boolean> => stat(aPath).then(() => true, () => false)

interface StoreSnapshot {
  readonly selectedPath: string | null
  readonly displayFilePath: string | null
  readonly recentFiles: readonly string[]
  readonly scheduleError: string | null
  readonly defaultProjectPath: string | null
  /** Живой запрос формы имени: null — формы нет. */
  readonly nameRequest: { readonly mode: string; readonly noname: boolean } | null
}

/** Читает сторы через публичный `$pinia` прод-сборки — тем же способом, что app-driver.ts. */
const readStores = (aPage: Page): Promise<StoreSnapshot> =>
  aPage.evaluate((): StoreSnapshot => {
    type Audio = {
      selectedPath: string | null
      displayFilePath: string | null
      recentFiles: string[]
      gnauralScheduleError: string | null
    }
    type Startup = { defaultProjectPath: string | null }
    type ProjectName = { request: { mode: string; noname: boolean } | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
      | null
    const stores = root?.__vue_app__?.config.globalProperties.$pinia?._s
    const audio = stores?.get("audio") as Audio | undefined
    const startup = stores?.get("startup-project") as Startup | undefined
    const projectName = stores?.get("project-name") as ProjectName | undefined

    return {
      selectedPath: audio?.selectedPath ?? null,
      displayFilePath: audio?.displayFilePath ?? null,
      recentFiles: audio === undefined ? [] : [...audio.recentFiles],
      scheduleError: audio?.gnauralScheduleError ?? null,
      defaultProjectPath: startup?.defaultProjectPath ?? null,
      nameRequest: projectName?.request === undefined || projectName.request === null
        ? null
        : { mode: projectName.request.mode, noname: projectName.request.noname },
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

// --- состояние проектов НА ДИСКЕ ----------------------------------------------------------------
//
// Папка проекта называется `<slug>-<hash8>` от ПУТИ документа, и повторять эту арифметику здесь
// значило бы завести вторую правду о ней. Поэтому папки не вычисляются, а ЧИТАЮТСЯ: у каждой есть
// `project.scp.json` с `source.path`, и по нему папка и опознаётся.

interface ProjectOnDisk {
  readonly id: string
  readonly dir: string
  readonly sourcePath: string
  /** Имена файлов журнала (`seg-*.jsonl`, refs) — по ним видно, что журнал переехал ЦЕЛИКОМ. */
  readonly journalFiles: readonly string[]
}

/** `project.scp.json` → объект; битый или пустой текст — null (атомарная запись его не оставляет, но
 *  проба не имеет права упасть на чужом файле голым исключением). */
function parseProjectFile(aRaw: string | null): { source?: { path?: string }; sections?: Record<string, unknown> } | null {
  if (aRaw === null) return null
  try {
    return JSON.parse(aRaw) as { source?: { path?: string }; sections?: Record<string, unknown> }
  } catch {
    return null
  }
}

/**
 * QF4: за один вызов каждый `project.scp.json` открывается один раз и только в тихий момент
 * (file-wait.ts). Версий между вызовами функция не помнит: повторный вызов читает все файлы заново.
 * Сервер пишет его тем же атомарным `rename`, что и документ, а `rename` поверх открытого кем угодно
 * файла отказывает EPERM. Первый прогон QF4 так и покраснел: «[use-project] putSection failed: EPERM
 * … rename '…\.project.scp.json.tmp-…'» — секция дорожек заготовки noname не легла на диск, фаза 2б
 * «секция дорожек на диске — null». КТО держал файл, НЕ установлено: тот же отказ повторился и после
 * перевода пробы на `stat` (1 из 10 прогонов, без красного), так что проба — лишь один из возможных
 * держателей. Своё окно она сужает; отказ записи секции продукт не повторяет — это отдельный вопрос
 * (QF4, отчёт координатору).
 */
async function readProjectsOnDisk(aProjectsRoot: string): Promise<ProjectOnDisk[]> {
  const out: ProjectOnDisk[] = []
  const entries = await readdir(aProjectsRoot, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = join(aProjectsRoot, entry.name)
    const data = parseProjectFile(await readFileWhenStable(join(dir, "project.scp.json")))
    if (data === null) continue
    const journalFiles = (await readdir(join(dir, "undo-log")).catch(() => [])).slice().sort()
    out.push({ id: entry.name, dir, sourcePath: data.source?.path ?? "", journalFiles })
  }

  return out
}

const projectFor = (aProjects: readonly ProjectOnDisk[], aPath: string): ProjectOnDisk | undefined =>
  aProjects.find((aProject) => samePath(aProject.sourcePath, aPath))

// --- жесты --------------------------------------------------------------------------------------

/** Первая базовая частота ПЕРВОГО голоса в тексте документа. */
function baseFreqOf(aXml: string | null): string | null {
  if (aXml === null) return null
  const voice = aXml.slice(aXml.indexOf("<voice>"), aXml.indexOf("</voice>"))
  return /<entry\b[^>]*\bbasefreq="([\d.]+)"/.exec(voice)?.[1] ?? null
}

/**
 * Первая базовая частота прямо из файла — оракул «правка дошла до диска».
 *
 * QF4: файл читается только в тихий момент (file-wait.ts) — прежний опрос `readFile`-ом каждые 200 мс
 * держал документ открытым во время записей редактора, а атомарный `rename` сервера поверх открытого
 * файла отказывает EPERM (NP6.4, класс F-0070). Та же правка, что у np52, по тому же поводу.
 */
async function firstBaseFreq(aPath: string): Promise<string | null> {
  return baseFreqOf(await readFileWhenStable(aPath))
}

async function waitFileBaseFreq(aPath: string, aValue: string, aTimeoutMs = 15_000): Promise<string | null> {
  return baseFreqOf(await waitFileContent(aPath, (aXml) => baseFreqOf(aXml) === aValue, aTimeoutMs))
}

const cell = (aPage: Page, aRow: string): Locator =>
  aPage.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()

/**
 * Открыть редактор дорожки — та же кнопка, что у scenario-restart-journal, НО идемпотентно.
 *
 * Кнопка — ТОГГЛ (TracksPanel.openTrackEditor: повторный клик по той же дорожке закрывает панель),
 * а после перезагрузки окна панель восстанавливается открытой на своей дорожке (TE4.8-fix).
 * Безусловный клик во второй фазе ЗАКРЫЛ бы редактор, и ожидание ячейки истекло бы по сроку —
 * прогон упал бы обвязкой, а не вердиктом.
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

/**
 * ПОЛЕ ИМЕНИ. Селектор БЕЗ вложенного `input`, и это ЗАМЕРЕНО, а не выведено из привычки.
 *
 * `data-testid` поставлен на `<q-input>`, но QInput — не QToggle: непропсовые атрибуты он проваливает
 * на НАТИВНЫЙ контрол, а не на корень поля. Замер (проба probe-np34-menu-diag, 2026-09-17):
 *   markedTag=INPUT, markedClass="q-field__native q-placeholder",
 *   chainUp=[INPUT.q-field__native, DIV.q-field__control-container, DIV.q-field__control, …]
 * поэтому `[data-testid="project-name-input"] input` не находит НИЧЕГО (count=0), хотя форма
 * открыта и видима. У кнопок иначе — корень QBtn и есть `<button>`, там testid садится на него.
 */
const nameField = (aPage: Page): Locator => aPage.locator('input[data-testid="project-name-input"]').first()

/**
 * НАСТОЯЩИЙ ЖЕСТ ВЛАДЕЛЬЦА: Меню → Проект → «Сохранить как…» / «Переименовать…».
 *
 * Пункты адресуются ИКОНКАМИ, а не подписями: подписи зависят от языка (тот же приём, что у
 * scenario-f0043). Раздел «Проект» — `folder_special`, «Сохранить как…» — `save_as`,
 * «Переименовать…» — `drive_file_rename_outline` (реестр composables/editor-commands.ts).
 */
async function invokeProjectCommand(aPage: Page, aIcon: "save_as" | "drive_file_rename_outline"): Promise<void> {
  // NP7.3: пункт бывает СЕРЫМ — сразу после «Сохранить как» копия уже выбрана, но её проект и
  // расписание ещё открываются (`enabled: hasSchedule() && hasProject()`), а клик по серому QItem не
  // делает ничего. Замерено второй редакцией пробы: фаза 4 звала пункт через доли секунды после
  // фазы 3 и ждала форму, которой никто не просил. Ждём, пока пункт станет доступен, — тем же жестом.
  const deadline = Date.now() + OPEN_WAIT_MS
  let greyed = 0
  for (;;) {
    await aPage.locator(".audio-page__menu-file").first().click({ timeout: 20_000 })
    await aPage.locator('.app-menu-list .q-item:has(i:text-is("folder_special"))').first().click({ timeout: 20_000 })
    const item = aPage.locator(`.app-menu-list .q-item:has(i:text-is("${aIcon}"))`).first()
    await item.waitFor({ timeout: 20_000 })
    const disabled = await item.evaluate((aElement) =>
      aElement.classList.contains("disabled") || aElement.getAttribute("aria-disabled") === "true")
    if (!disabled) {
      if (greyed > 0) info(`пункт «${aIcon}» был серым ${greyed} раз(а) — ждали открытия проекта`)
      await item.click({ timeout: 20_000 })
      break
    }
    greyed += 1
    if (Date.now() > deadline) throw new Error(`пункт «${aIcon}» так и остался серым`)
    await aPage.keyboard.press("Escape")
    await aPage.keyboard.press("Escape")
    await aPage.locator(".app-menu-list").first().waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined)
    await aPage.waitForTimeout(500)
  }
  try {
    await nameField(aPage).waitFor({ timeout: 20_000 })
  } catch (aError) {
    // Провал ОБВЯЗКИ, не вердикт теста (ADB-D4, как у preloadFixture): голый таймаут молчит о том,
    // что именно не случилось — пункт оказался серым, меню не раскрылось или форма не отрисовалась.
    // Спрашиваем сам стор и сам DOM и называем причину.
    const diag = await aPage.evaluate(() => {
      const root = document.querySelector("#q-app") as
        | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
        | null
      const store = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("project-name") as
        | { request: unknown }
        | undefined
      const marked = document.querySelector('[data-testid="project-name-input"]')
      return {
        storeInPinia: store !== undefined,
        request: store?.request ?? null,
        markedTag: marked?.tagName ?? null,
        panelWindows: document.querySelectorAll(".panel-window").length,
        menuItems: [...document.querySelectorAll(".app-menu-list .q-item")].map(
          (aItem) => `${[...aItem.querySelectorAll("i")].map((i) => i.textContent).join("/")}:${aItem.getAttribute("aria-disabled") ?? "ok"}`,
        ),
      }
    })
    throw new Error(`форма имени не появилась после «${aIcon}»: ${JSON.stringify(diag)} (исходно: ${String(aError)})`)
  }
}

/** Набрать имя и подтвердить. Форма уходит вместе с запросом — по нему и ждём. */
async function submitProjectName(aPage: Page, aName: string): Promise<void> {
  await nameField(aPage).fill(aName)
  await aPage.locator('[data-testid="project-name-confirm"]').first().click({ timeout: 20_000 })
}

/** Строка «Будет: …» формы — итоговый путь, который форма обещает ручке. Без подписи «Будет: ». */
async function formTargetPath(aPage: Page): Promise<string> {
  const text = (await aPage.locator('[data-testid="project-name-target"]').first().innerText({ timeout: 10_000 })).trim()
  return text.replace(/^[^:]*:\s*/, "")
}

/**
 * NP7.16: подвал обозревателя в режиме папки называет папку, которую возьмёт «Выбрать эту папку»;
 * ждём, пока он назовёт ожидаемую (листинг асинхронен), и возвращаем то, что он назвал в итоге.
 */
async function waitFolderTarget(aPage: Page, aExpected: string, aTimeoutMs = 25_000): Promise<string> {
  await aPage.waitForFunction(
    (aWanted) => {
      const text = document.querySelector('[data-testid="file-open-folder-target"]')?.textContent ?? ""
      return text.trim().replace(/\\/g, "/").toLowerCase() === aWanted
    },
    aExpected.replace(/\\/g, "/").toLowerCase(),
    { timeout: aTimeoutMs },
  ).catch(() => undefined)
  return (await aPage.locator('[data-testid="file-open-folder-target"]').first().innerText()).trim()
}

/** NP7.16: поле имени в форме «Создать папку» (штатный prompt): testid проваливается на нативный input. */
const newFolderField = (aPage: Page): Locator => aPage.locator('input[data-testid="file-open-new-folder-name"]')
const newFolderOk = (aPage: Page): Locator => aPage.locator('button[data-testid="file-open-new-folder-ok"]')

/** NP7.16: дождаться ОДНОЙ формы «Создать папку» — между закрытием прежней и показом новой их бывает две. */
async function waitSingleNewFolderForm(aPage: Page): Promise<void> {
  await aPage.waitForFunction(
    () => document.querySelectorAll('input[data-testid="file-open-new-folder-name"]').length === 1,
    undefined,
    { timeout: 20_000 },
  )
}

/** Плашка успеха «Сохранить как» — ru.json `audio.projectNameSavedAs` дословно, до конца имени. */
const savedAsText = (aFileName: string): string => `Проект сохранён как «${aFileName}»`
/** Плашка отказа сброса noname — ru.json `audio.projectNameNonameResetFailed` дословно, до причины. */
const NONAME_RESET_FAILED_TEXT = "Копия создана, но noname не удалось вернуть к заготовке"

interface CommitOutcome {
  /** Появилась плашка успеха ИМЕННО этой операции (по имени файла). */
  readonly savedAs: boolean
  /** Текст плашки «noname не вернулся к заготовке» — или null, если её нет. */
  readonly resetFailure: string | null
  /** Все плашки страницы в момент исхода — чтобы красное называло причину. */
  readonly notices: readonly string[]
}

/**
 * КОНЕЦ РАЗГОВОРА «Сохранить как», а не смена выбранного файла.
 *
 * Редактор уходит в копию ДО `reset-default` (stores/project-name.ts: сначала `openPath`, потом
 * сброс noname), а плашки AudioPage показывает только когда `commit` РАЗРЕШИЛСЯ — после сброса. Поэтому
 * «выбор сменился» + фиксированная пауза сверяла диск с операцией на полпути: замерено (NP7.5, задержка
 * 2.5 с на входе reset-default) — «noname ПУСТ … basefreq 777» и «журнал noname … ["refs.json",…]» при
 * сбросе, который доезжал позже, а в окне между отодвиганием папки и её новым заведением — «проекта
 * на диске НЕТ ВОВСЕ». Ждём ТЕРМИНАЛЬНЫЙ исход: плашку успеха этой операции ИЛИ плашку отказа сброса.
 * Обе ставятся одним синхронным блоком (успех первой), так что в момент, когда видна плашка успеха,
 * плашка отказа — если она есть — уже в DOM. Опрос частый: плашка успеха живёт считанные секунды.
 */
async function waitCommitOutcome(aPage: Page, aFileName: string, aTimeoutMs: number): Promise<CommitOutcome> {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const notices = (await aPage.locator(".q-notification__message").allInnerTexts()).map((aText) => aText.trim())
    const savedAs = notices.some((aText) => aText.startsWith(savedAsText(aFileName)))
    const resetFailure = notices.find((aText) => aText.startsWith(NONAME_RESET_FAILED_TEXT)) ?? null
    if (savedAs || resetFailure !== null || Date.now() > deadline) {
      return { savedAs, resetFailure, notices }
    }
    await aPage.waitForTimeout(100)
  }
}

/** Отказ ручки В ФОРМЕ (q-banner): ждём его появления — ручка асинхронна. */
async function formFailureText(aPage: Page): Promise<string> {
  const banner = aPage.locator('[data-testid="project-name-failure"]').first()
  await banner.waitFor({ timeout: OPERATION_WAIT_MS })
  return (await banner.innerText()).trim()
}

/** Правила имени и путей — той системы, где работает сервер песочницы, то есть этой (LMX-D17). */
const ON_WINDOWS = process.platform === "win32"

/** Папка вне песочницы, куда «сохранить» нельзя по построению: диск, которого нет; на Linux и macOS — корень системы. */
function unreachableDir(): string | null {
  if (!ON_WINDOWS) return "/np73"
  for (const letter of "QRSTUVWXYZ") {
    if (!existsSync(`${letter}:\\`)) return `${letter}:\\np73`
  }
  return null
}

/** Папка песочницы, в которую текущему пользователю запрещено ДОБАВЛЯТЬ файлы (icacls, Everyone; на Linux и macOS — права 555). */
function denyWrite(aDir: string, aDeny: boolean): boolean {
  if (!ON_WINDOWS) {
    chmodSync(aDir, aDeny ? 0o555 : 0o755)
    return process.getuid?.() !== 0 // root пишет и сюда: запрета нет
  }
  // Только «создать файл» и «создать папку» (WD, AD): полное (W) несёт SYNCHRONIZE и запрещает даже
  // перечислить папку — замерено первой редакцией пробы (EPERM на scandir).
  const args = aDeny ? [aDir, "/deny", "*S-1-1-0:(WD,AD)"] : [aDir, "/remove:d", "*S-1-1-0"]
  return spawnSync("icacls", args, { stdio: "ignore" }).status === 0
}

// --- NP7.15 (NP-D44): раскладка дорожек на экране и в хранилищах ----------------------------------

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
const hasTemplateGraphs = (aGraphs: string[][]): boolean =>
  JSON.stringify(aGraphs) === JSON.stringify([["mode:base", "mode:beat"]])
const hasVolume = (aGraphs: string[][]): boolean => aGraphs[0]?.includes("mode:volume") === true

/** Добавить первой дорожке режим «Громкость» в её выпадашке (третья строка GTRACK_MODES). */
async function addVolumeMode(aPage: Page): Promise<void> {
  const laneId = (await laneIds(aPage))[0]
  if (laneId === undefined) throw new Error("на экране нет ни одной дорожки — добавлять режим некуда")
  await openLaneFormOf(aPage, laneId, 20_000)
  const menu = aPage.locator("[data-lane-panel]").first()
  await menu.waitFor({ timeout: 20_000 })
  await menu.locator(".lane-view__mode-row .lane-view__mode-box").nth(2).click({ timeout: 20_000 })
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(600)
}

/** Секции проекта документа С ДИСКА (`project.scp.json` → `sections`). Ждать, пока сойдётся условие:
 *  запись секции идёт дебаунсом. Папка опознаётся по `source.path`, как и в `readProjectsOnDisk`.
 *
 *  QF4: прежний цикл перечитывал КАЖДЫЙ `project.scp.json` раз в 250 мс — ровно в то окно, когда
 *  клиент дописывает секции заготовки после «Сохранить как», то есть мог сам ронять эту запись EPERM
 *  (разбор — у readProjectsOnDisk). Теперь папка ищется, пока не найдётся (каждая попытка — вызов
 *  readProjectsOnDisk, то есть по одному чтению всех `project.scp.json`; к фазе 2б папка noname уже
 *  заведена заново, и цикл обычно выходит с первой попытки), а её файл дальше ждётся опросом
 *  метаданных: в этом ожидании читается только новая версия и только в тихий момент. */
async function waitProjectSections(
  aProjectsRoot: string,
  aSourcePath: string,
  aOk: (aSections: Record<string, unknown>) => boolean,
  aTimeoutMs: number,
): Promise<Record<string, unknown> | null> {
  const deadline = Date.now() + aTimeoutMs
  let project = projectFor(await readProjectsOnDisk(aProjectsRoot), aSourcePath)
  while (project === undefined && Date.now() < deadline) {
    await new Promise((aResolve) => setTimeout(aResolve, 250))
    project = projectFor(await readProjectsOnDisk(aProjectsRoot), aSourcePath)
  }
  if (project === undefined) return null

  const sectionsOf = (aRaw: string | null): Record<string, unknown> | null => {
    const data = parseProjectFile(aRaw)
    return data === null ? null : (data.sections ?? {})
  }
  const raw = await waitFileContent(join(project.dir, "project.scp.json"), (aRaw) => {
    const sections = sectionsOf(aRaw)
    return sections !== null && aOk(sections)
  }, Math.max(0, deadline - Date.now()))

  return sectionsOf(raw)
}

// QF2 (QF-D7): секция `gtrackLanes` — `{ lanes, journalAt }`; per-path запись localStorage и секции до
// QF-D7 — голый массив. Читаем обе формы.
const laneModesOf = (aLanes: unknown): unknown => {
  const list = Array.isArray(aLanes) ? aLanes : (aLanes as { lanes?: unknown } | null | undefined)?.lanes
  return Array.isArray(list) ? list.map((aLane) => (aLane as { modes?: unknown }).modes ?? null) : null
}

/** Per-path записи дорожек в localStorage, чей ключ — ЭТОТ путь (сверка как у путей: разделитель и
 *  регистр буквы диска). Несколько ключей на один документ — уже находка: первая краска взяла бы один. */
async function storedLaneModesFor(aPage: Page, aPath: string): Promise<{ key: string; modes: unknown }[]> {
  const all = await aPage.evaluate((aKey) => {
    try {
      return JSON.parse(localStorage.getItem(aKey) ?? "{}") as Record<string, unknown>
    } catch {
      return {}
    }
  }, viewKey("gtrack-lanes"))
  return Object.entries(all)
    .filter(([aKey]) => samePath(aKey, aPath))
    .map(([aKey, aLanes]) => ({ key: aKey, modes: laneModesOf(aLanes) }))
}

// --- QF4 (F-0069): СЛЕД СТАРТА И АРТЕФАКТЫ ПРИ ПАДЕНИИ -------------------------------------------
//
// F-0069: однажды фаза 0 упала «старт открыл noname … — null», следующей строкой проба рухнула на
// ENOENT (эталон noname читался без проверки), и все остальные фазы пропали без отчёта. Назвать
// причину было нечем: проба читала только два поля стора, а внешний след — server/var/ui-diag.log —
// пуст ПО ПОСТРОЕНИЮ, пока ни один файл не открыт: баннер «UI session start» пишет первый
// `journalDiag`, а на пути старта он звучит только из buildModel (journal-diag.ts, use-gtrack-lanes).
// «В следе ни строки» поэтому не отличало «клиент не стартовал» от «create-default не ответил».
//
// Теперь КАЖДЫЙ запуск окна (фаза 0, перезапуски фаз 2 и 2б, окно владельца фазы 6) трассируется ПО
// ШАГАМ С ВРЕМЕНАМИ (мс от начала отрезка), и следующий раз сам скажет, что именно не наступило:
//   сервер песочницы → браузер → корень данных → страница (load) → приложение смонтировано →
//   AudioPage завела стор старта → create-default ушёл → ответил (код, время) → клиент знает путь →
//   noname на диске → редактор выбрал noname → дорожки noname на экране.
// Ждать `failed` дальше незачем: create-default идёт через resilientFetch ОДНОЙ попыткой (QF12, F-0080:
// неидемпотентен по ответу) — на молчание её срок ≈32 с (`singleAttemptTimeoutMs`), обрыв отказывает сразу,
// — и стор старта сам приходит в терминальное состояние с причиной.
//
// АРТЕФАКТЫ (по образцу fuzz.ts и scenario-jf4-acceptance) кладутся в uitest/artifacts/np34-…, а не
// в песочницу: песочница живёт в %TEMP%, и именно чистка %TEMP% унесла server.log прогона F-0069.
// Там: скриншот, DOM, консоль страницы (включая строки журнального следа клиента), разговор с /api,
// сбойные запросы ресурсов, ошибки страницы, трассы старта и полный server.log песочницы; хвост
// server.log печатается и в вывод пробы. Снимаются при любом красном, при обрыве — и при зелёном,
// если в консоли отказ записи EPERM/EBUSY, который продукт проглотил предупреждением.

const probeStartedAt = Date.now()
const runStamp = new Date(probeStartedAt).toISOString().replace(/[:T]/g, "-").slice(0, 19)
const plus = (aAt: number, aFrom: number): string => `+${aAt - aFrom}`
const stamp = (): string => plus(Date.now(), probeStartedAt)

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

/** `page.evaluate` над зависшей страницей не вернётся никогда — трасса не имеет права зависнуть с ней. */
async function withTimeout<T>(aPromise: Promise<T>, aMs: number, aWhat: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      aPromise,
      new Promise<never>((_aResolve, aReject) => {
        timer = setTimeout(() => aReject(new Error(`${aWhat}: нет ответа ${aMs} мс`)), aMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** Провал предусловия, после которого остальные фазы мерить не на чем: отчёт есть, падения нет. */
class ProbeAbort extends Error {}

const CREATE_DEFAULT = "/api/projects/create-default"
/** Пакеты журнального следа (раз в 250 мс) — шум для разговора с /api; их строки и так в консоли. */
const API_NOISE = new Set(["/api/ui-diag"])
const CONSOLE_KEEP = 4_000
const API_KEEP = 2_000

interface ApiCall {
  readonly method: string
  readonly path: string
  readonly sentAt: number
  status: number | null
  doneAt: number | null
  failure: string | null
  body: string | null
}

/** Что страница пишет в консоль, её ошибки, разговор с /api и сбойные загрузки — по каждой странице. */
interface PageWatch {
  readonly label: string
  readonly console: string[]
  readonly errors: string[]
  readonly api: ApiCall[]
  /** Любой запрос (не только /api) со сбоем сети или кодом ≥ 400: чанк, который не загрузился, — тоже ответ. */
  readonly problems: string[]
}

const watches: PageWatch[] = []

function watchPage(aPage: Page, aLabel: string): PageWatch {
  const watch: PageWatch = { label: aLabel, console: [], errors: [], api: [], problems: [] }
  const calls = new WeakMap<Request, ApiCall>()
  const apiPath = (aRequest: Request): string | null => {
    try {
      const url = new URL(aRequest.url())
      return url.pathname.startsWith("/api/") ? url.pathname + url.search : null
    } catch {
      return null
    }
  }
  aPage.on("console", (aMessage) => {
    watch.console.push(`${stamp()} [${aMessage.type()}] ${aMessage.text()}`)
    if (watch.console.length > CONSOLE_KEEP) watch.console.shift()
  })
  aPage.on("pageerror", (aError) => watch.errors.push(`${stamp()} ${String(aError)}`))
  aPage.on("request", (aRequest) => {
    const path = apiPath(aRequest)
    if (path === null || API_NOISE.has(path.split("?")[0] ?? path)) return
    // Запись секции адресует проект и секцию ТЕЛОМ, а не адресом: без них в следе не различить,
    // чья запись отказала (отказ EPERM записи секции — QF4).
    let shown = path
    if (aRequest.method() === "POST" && path === "/api/projects/section") {
      try {
        const body = JSON.parse(aRequest.postData() ?? "{}") as { id?: unknown; name?: unknown }
        shown = `${path} [${String(body.id)} · ${String(body.name)}]`
      } catch {
        // тело не JSON — оставляем адрес как есть
      }
    }
    const call: ApiCall = { method: aRequest.method(), path: shown, sentAt: Date.now(), status: null, doneAt: null, failure: null, body: null }
    calls.set(aRequest, call)
    watch.api.push(call)
    if (watch.api.length > API_KEEP) watch.api.shift()
  })
  aPage.on("response", (aResponse) => {
    const call = calls.get(aResponse.request())
    if (call !== undefined) {
      call.status = aResponse.status()
      call.doneAt = Date.now()
      // Ответ ручки старта мал и решает всё — его тело (путь, created) идёт в след целиком.
      if (call.path === CREATE_DEFAULT) aResponse.text().then((aText) => { call.body = aText.slice(0, 600) }, () => undefined)
    }
    if (aResponse.status() >= 400) watch.problems.push(`${stamp()} HTTP ${aResponse.status()} ${aResponse.request().method()} ${aResponse.url()}`)
  })
  aPage.on("requestfailed", (aRequest) => {
    const failure = aRequest.failure()?.errorText ?? "?"
    const call = calls.get(aRequest)
    if (call !== undefined) {
      call.failure = failure
      call.doneAt = Date.now()
    }
    watch.problems.push(`${stamp()} СБОЙ ${failure} ${aRequest.method()} ${aRequest.url()}`)
  })
  watches.push(watch)

  return watch
}

const describeCall = (aCall: ApiCall, aFrom: number): string =>
  `${plus(aCall.sentAt, aFrom)} ${aCall.method} ${aCall.path} → ${
    aCall.status !== null
      ? `${aCall.status} за ${(aCall.doneAt ?? aCall.sentAt) - aCall.sentAt} мс`
      : aCall.failure !== null ? `СБОЙ ${aCall.failure} через ${(aCall.doneAt ?? aCall.sentAt) - aCall.sentAt} мс` : "ОТВЕТА НЕТ"
  }`

/** Что видно на странице в момент опроса — ровно то, по чему различимы шаги старта. */
interface StartupView {
  readonly appMounted: boolean
  readonly startupStore: boolean
  readonly startupState: string | null
  readonly startupFailure: string | null
  readonly defaultProjectPath: string | null
  readonly selectedPath: string | null
  readonly scheduleError: string | null
  /** Баров дорожек на экране: есть — значит расписание доехало и раскладка собрана. */
  readonly lanes: number
  readonly notices: readonly string[]
}

const readStartupView = (aPage: Page): Promise<StartupView> =>
  aPage.evaluate((): StartupView => {
    type Audio = { selectedPath: string | null; gnauralScheduleError: string | null }
    type Startup = {
      state: string
      failure: { kind: string; message: string } | null
      defaultProjectPath: string | null
    }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
      | null
    const stores = root?.__vue_app__?.config.globalProperties.$pinia?._s
    const audio = stores?.get("audio") as Audio | undefined
    const startup = stores?.get("startup-project") as Startup | undefined

    return {
      appMounted: root?.__vue_app__ !== undefined,
      startupStore: startup !== undefined,
      startupState: startup?.state ?? null,
      startupFailure: startup?.failure === undefined || startup.failure === null
        ? null
        : `${startup.failure.kind}: ${startup.failure.message}`,
      defaultProjectPath: startup?.defaultProjectPath ?? null,
      selectedPath: audio?.selectedPath ?? null,
      scheduleError: audio?.gnauralScheduleError ?? null,
      lanes: document.querySelectorAll("[data-gtrack-lane-bar]").length,
      notices: [...document.querySelectorAll(".q-notification__message")].map((aEl) => (aEl.textContent ?? "").trim()),
    }
  })

/** Шаги старта в порядке их наступления: ключ, короткая метка строки следа, полное имя для «не наступило». */
const STARTUP_STEPS: readonly (readonly [string, string, string])[] = [
  ["server", "сервер", "сервер песочницы поднялся"],
  ["browser", "браузер", "браузер запущен"],
  ["root", "корень", "корень пользовательских данных переставлен"],
  ["load", "load", "страница загрузилась (load)"],
  ["app", "приложение", "приложение смонтировано (#q-app.__vue_app__)"],
  ["store", "стор старта", "AudioPage завела стор старта (pinia «startup-project»)"],
  ["request", "create-default ушёл", "клиент отправил create-default"],
  ["response", "ответил", "сервер ответил на create-default"],
  ["path", "путь", "клиент знает путь noname (defaultProjectPath)"],
  ["disk", "на диске", "noname лежит на диске"],
  ["selected", "выбран", "редактор выбрал noname (selectedPath)"],
  ["lanes", "дорожки", "дорожки noname на экране (расписание доехало, раскладка собрана)"],
]
/**
 * Перезагрузка окна: сервер, браузер и корень — те же, след начинается со страницы. «На диске» тоже
 * выброшен: noname лежит там с фазы 0, метка была бы истинна до всякого старта и о нём не говорила бы.
 */
const RELOAD_STEPS = STARTUP_STEPS.filter(([aKey]) => !["server", "browser", "root", "disk"].includes(aKey))

interface StartupTrace {
  readonly label: string
  readonly from: number
  readonly steps: readonly (readonly [string, string, string])[]
  readonly marks: Map<string, number>
  view: StartupView | null
  evalFailures: number
  lastEvalError: string | null
  createDefaultCalls: ApiCall[]
}

const newTrace = (aLabel: string, aFrom: number, aSteps: StartupTrace["steps"]): StartupTrace => ({
  label: aLabel, from: aFrom, steps: aSteps, marks: new Map(), view: null, evalFailures: 0, lastEvalError: null, createDefaultCalls: [],
})
const mark = (aTrace: StartupTrace, aKey: string, aAt = Date.now()): void => {
  if (!aTrace.marks.has(aKey)) aTrace.marks.set(aKey, aAt)
}
/**
 * Старт СОСТОЯЛСЯ, когда клиент знает путь noname, редактор его выбрал И дорожки noname на экране.
 *
 * Последнее — предусловие предмета, а не страж гонки. Метка раскладки заготовки живёт ровно ОДНО
 * восстановление модели (GnauralCore/ui/composables/gtrack-lanes-template.ts, `takeGtrackLanesTemplate`;
 * снимается в buildModel use-gtrack-lanes безусловно, чьим бы файлом перестройка ни была). До QF10 она
 * была ЕДИНСТВЕННЫМ носителем раскладки заготовки: прежняя проба уходила в фикстуру сразу после
 * «выбран noname», и если дамп noname ещё не доехал, метку съедала перестройка ФИКСТУРЫ, раскладка
 * заготовки noname не писалась вовсе, и фаза 2 краснела «у noname раскладка заготовки (база + биения)
 * — [["mode:base"]]» (QF4: 1 из 5 прогонов HEAD-пробы). Это дефект продукта F-0076 (критик QF4
 * воспроизвёл его детерминированно: дамп noname задержан, файл открыт до его прихода → после
 * перезапуска noname с умолчанием [["mode:base"]]).
 *
 * QF10 его закрыл: раскладка заготовки пишется в хранилища noname в момент рождения
 * (`applyNonameViewTemplate` с умолчаниями старта), и порядок «метку съела чужая перестройка» больше
 * ничего не теряет. ГОНКУ СТАРТА ТЕПЕРЬ СТЕРЕЖЁТ ЗАМОК QF10 — np56-noname-lanes.test.ts, describe
 * «QF10 (F-0076)», с задаваемым, а не выпадающим порядком событий (входы «старт» и «Очистить», плюс
 * ответ `create-default`, пришедший, когда редактор уже занят). Ожидание дорожек здесь оставлено
 * как предусловие: предмет этого сценария — «Сохранить как»/«Переименовать», и его фазам нужен
 * открывшийся noname, а не наполовину открытый; ловить гонку случайным порядком прогонов — не его дело.
 */
const startupDone = (aTrace: StartupTrace): boolean =>
  aTrace.marks.has("path") && aTrace.marks.has("selected") && aTrace.marks.has("lanes")

/**
 * Опрашивать страницу и диск, пока старт не состоится (`startupDone`), пока стор старта не скажет
 * `failed` или не выйдет срок. Ничего не бросает: что не наступило — видно по меткам.
 */
async function traceStartup(
  aPage: Page,
  aWatch: PageWatch,
  aTrace: StartupTrace,
  aNonamePath: string,
  aTimeoutMs: number,
): Promise<StartupTrace> {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    try {
      aTrace.view = await withTimeout(readStartupView(aPage), 5_000, "page.evaluate")
    } catch (aError) {
      aTrace.evalFailures += 1
      aTrace.lastEvalError = String(aError)
    }
    const view = aTrace.view
    if (view !== null) {
      if (view.appMounted) mark(aTrace, "app")
      if (view.startupStore) mark(aTrace, "store")
      if (samePath(view.defaultProjectPath, aNonamePath)) mark(aTrace, "path")
      if (samePath(view.selectedPath, aNonamePath)) mark(aTrace, "selected")
      // Дорожки считаются только при выбранном noname: свежая страница другого файла не открывала.
      if (samePath(view.selectedPath, aNonamePath) && view.lanes > 0) mark(aTrace, "lanes")
    }
    aTrace.createDefaultCalls = aWatch.api.filter((aCall) => aCall.path === CREATE_DEFAULT && aCall.sentAt >= aTrace.from)
    const first = aTrace.createDefaultCalls[0]
    if (first !== undefined) mark(aTrace, "request", first.sentAt)
    const answered = aTrace.createDefaultCalls.find((aCall) => aCall.status !== null)
    if (answered !== undefined) mark(aTrace, "response", answered.doneAt ?? Date.now())
    // Метаданными, без чтения: проба не держит документ открытым (file-wait.ts).
    if (await exists(aNonamePath)) mark(aTrace, "disk")

    // Ошибка расписания ВЫБРАННОГО noname — тоже исход: дорожек без расписания не будет, и ждать срок
    // незачем (разбор назовёт «дорожки» первым ненаступившим и покажет scheduleError).
    const scheduleFailed = view !== null && samePath(view.selectedPath, aNonamePath) && view.scheduleError !== null
    if (startupDone(aTrace) || view?.startupState === "failed" || scheduleFailed || Date.now() >= deadline) return aTrace
    await sleep(150)
  }
}

/** Метки, замеченные ОПРОСОМ (раз в 150 мс): их время — верхняя граница, а не мгновение события. */
const POLLED_STEPS = new Set(["app", "store", "path", "disk", "selected", "lanes"])

/** Одна строка следа: метки по порядку, у ненаступивших — «НЕТ», у замеченных опросом — «≤». */
function describeTrace(aTrace: StartupTrace): string {
  const parts = aTrace.steps.map(([aKey, aShort]) => {
    const at = aTrace.marks.get(aKey)
    if (aKey === "response") {
      const answered = aTrace.createDefaultCalls.find((aCall) => aCall.status !== null)
      return at === undefined || answered === undefined
        ? `ответил НЕТ`
        : `ответил ${answered.status} ${plus(at, aTrace.from)}`
    }
    return `${aShort} ${at === undefined ? "НЕТ" : `${POLLED_STEPS.has(aKey) ? "≤" : ""}${plus(at, aTrace.from)}`}`
  })
  // «Итого» — мгновение, когда старт СОСТОЯЛСЯ (`startupDone`): позднейшая из трёх его меток.
  const doneAt = startupDone(aTrace)
    ? Math.max(...["path", "selected", "lanes"].map((aKey) => aTrace.marks.get(aKey) ?? 0))
    : null
  return `след старта [${aTrace.label}], мс от начала отрезка: ${parts.join(" · ")} — ` +
    (doneAt === null ? "старт НЕ СОСТОЯЛСЯ" : `итого ${doneAt - aTrace.from} мс`)
}

/** Полный разбор несостоявшегося старта — в вывод пробы, а не только в файлы (их может унести чистка). */
async function reportStartupFailure(aTrace: StartupTrace, aWatch: PageWatch, aBaseUrl: string, aDocumentsDir: string): Promise<string[]> {
  const lines: string[] = []
  const say = (aLine: string): void => {
    lines.push(aLine)
    info(aLine)
  }
  const missing = aTrace.steps.find(([aKey]) => !aTrace.marks.has(aKey))
  say(missing === undefined
    // Все шаги наступили, а зовут сюда — значит, файла заготовки не оказалось на диске при чтении.
    ? `СТАРТ [${aTrace.label}]: все шаги наступили, но заготовки noname на диске при чтении НЕ оказалось`
    : `СТАРТ НЕ СОСТОЯЛСЯ [${aTrace.label}]: первое, что НЕ наступило, — ${missing[2]}`)
  const view = aTrace.view
  say(`стор старта: ${view === null ? "страница не ответила ни разу" : `state=${String(view.startupState)} failure=${String(view.startupFailure)}`}` +
    ` · defaultProjectPath=${String(view?.defaultProjectPath ?? null)} · selectedPath=${String(view?.selectedPath ?? null)}` +
    ` · scheduleError=${String(view?.scheduleError ?? null)}`)
  say(`плашки: ${JSON.stringify(view?.notices ?? [])}`)
  if (aTrace.evalFailures > 0) say(`опрос страницы не удался ${aTrace.evalFailures} раз; последний: ${String(aTrace.lastEvalError)}`)
  say(`create-default: ${aTrace.createDefaultCalls.length === 0 ? "НЕ ОТПРАВЛЯЛСЯ" : `попыток ${aTrace.createDefaultCalls.length}`}`)
  for (const call of aTrace.createDefaultCalls) say(`  ${describeCall(call, aTrace.from)}${call.body === null ? "" : ` тело: ${call.body}`}`)
  // Жив ли сервер песочницы ПРЯМО СЕЙЧАС — вопрос, на который ui-diag ответить не мог.
  const pingAt = Date.now()
  const ping = await fetch(`${aBaseUrl}/api/project-settings`, { signal: AbortSignal.timeout(5_000) })
    .then(async (aResponse) => `${aResponse.status} за ${Date.now() - pingAt} мс, ${(await aResponse.text()).slice(0, 300)}`)
    .catch((aError: unknown) => `НЕ ОТВЕЧАЕТ (${String(aError)}) через ${Date.now() - pingAt} мс`)
  say(`сервер песочницы сейчас: GET /api/project-settings → ${ping}`)
  const documents = await readdir(aDocumentsDir).then((aNames) => JSON.stringify(aNames), () => "КАТАЛОГА НЕТ")
  say(`каталог documents/: ${documents}`)
  const sinceTrace = aWatch.api.filter((aCall) => aCall.sentAt >= aTrace.from)
  say(`разговор с /api с начала отрезка: ${sinceTrace.length} запросов${sinceTrace.length > 25 ? " (последние 25)" : ""}`)
  for (const call of sinceTrace.slice(-25)) say(`  ${describeCall(call, aTrace.from)}`)
  // Ниже времена — от начала ПРОБЫ (так их пишет watchPage), а не от начала отрезка, как выше.
  say(`сбойные загрузки страницы (мс от начала пробы): ${aWatch.problems.length === 0 ? "нет" : aWatch.problems.length}`)
  for (const problem of aWatch.problems.slice(-15)) say(`  ${problem}`)
  const loud = aWatch.console.filter((aLine) => /^\S+ \[(error|warning)\] /.test(aLine))
  say(`консоль страницы: строк ${aWatch.console.length}, из них error/warning ${loud.length}${loud.length > 20 ? " (последние 20)" : ""}`)
  for (const line of loud.slice(-20)) say(`  ${line.slice(0, 400)}`)
  say(`ошибки страницы: ${aWatch.errors.length === 0 ? "нет" : aWatch.errors.length}`)
  for (const error of aWatch.errors.slice(-10)) say(`  ${error.slice(0, 400)}`)

  return lines
}

// Артефакты одного прогона — один каталог; сохраняются при любом красном и при обрыве.
let artifactsDir: string | null = null
let artifactsSaved = 0
/** Сколько красных уже снято артефактами: новый снимок — только если с тех пор покраснело ещё. */
let failuresSaved = 0
const traces: StartupTrace[] = []
const reportLines: string[] = []

async function saveArtifacts(aReason: string, aPage: Page | null): Promise<void> {
  failuresSaved = failures
  try {
    artifactsSaved += 1
    const dir = artifactsDir ?? join(import.meta.dirname, "..", "artifacts", `np34-${runStamp}-${process.pid}`)
    artifactsDir = dir
    await mkdir(dir, { recursive: true })
    const n = String(artifactsSaved)
    if (aPage !== null && !aPage.isClosed()) {
      await aPage.screenshot({ path: join(dir, `${n}-screenshot.png`), timeout: 10_000 }).catch(() => undefined)
      const dom = await withTimeout(aPage.content(), 10_000, "page.content").catch((aError: unknown) => `<!-- нет DOM: ${String(aError)} -->`)
      await writeFile(join(dir, `${n}-dom.html`), dom)
    }
    for (const watch of watches) {
      await writeFile(join(dir, `${n}-console-${watch.label}.txt`), `${watch.console.join("\n")}\n`)
      await writeFile(join(dir, `${n}-api-${watch.label}.txt`), `${watch.api.map((aCall) => describeCall(aCall, probeStartedAt)).join("\n")}\n`)
      await writeFile(join(dir, `${n}-problems-${watch.label}.txt`), `${[...watch.problems, ...watch.errors.map((aError) => `pageerror ${aError}`)].join("\n")}\n`)
    }
    await writeFile(join(dir, `${n}-reason.txt`),
      `${aReason}\n\n${traces.map(describeTrace).join("\n")}\n\n${reportLines.join("\n")}\n`)
    info(`АРТЕФАКТЫ (${aReason}): ${dir}`)
  } catch (aError) {
    info(`артефакты не сохранились: ${String(aError)}`)
  }
}

/** Хвост server.log песочницы — в вывод пробы; сам файл — в артефакты (его %TEMP% не переживёт). */
async function keepServerLog(aServerLogPath: string): Promise<void> {
  if (artifactsDir === null) return
  await copyFile(aServerLogPath, join(artifactsDir, "server.log")).catch(() => undefined)
  const text = await readFile(aServerLogPath, "utf8").catch((aError: unknown) => `<нет server.log: ${String(aError)}>`)
  const tail = text.split(/\r?\n/).filter((aLine) => aLine !== "").slice(-40)
  info(`хвост server.log песочницы (${tail.length} строк):`)
  for (const line of tail) console.log(`    | ${line.slice(0, 400)}`)
}

interface StartOutcome {
  readonly stores: StoreSnapshot
  /** Старт СОСТОЯЛСЯ по `startupDone` (путь, выбор И дорожки), а не только «selectedPath совпал». */
  readonly done: boolean
  /** Деталь для проверки вызывающего: что видно на странице и сколько дорожек. */
  readonly detail: string
}

/**
 * Новый запуск окна (перезагрузка или свежее окно), который обязан снова открыть noname, — с тем же
 * следом, что у фазы 0. Не бросает; провал старта сам печатает разбор и кладёт артефакты, а вердикт
 * вызывающий выносит по `done` — иначе «выбран noname, дорожек нет» проходил бы по одному selectedPath
 * (замечание 3 критика QF4: в фазе 6 после старта других проверок дорожек нет).
 */
/** editor-tabs ET-D26: снять сохранённый список вкладок — следующий запуск окна стартует без вкладок (noname). */
async function forgetSavedTabs(aPage: Page): Promise<void> {
  await aPage.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.endsWith("editor-tabs")) localStorage.removeItem(key)
  })
}

async function startToNoname(
  aPage: Page,
  aWatch: PageWatch,
  aLabel: string,
  aNonamePath: string,
  aGo: () => Promise<unknown>,
): Promise<StartOutcome> {
  const trace = newTrace(aLabel, Date.now(), RELOAD_STEPS)
  traces.push(trace)
  await aGo()
  mark(trace, "load")
  await traceStartup(aPage, aWatch, trace, aNonamePath, OPEN_WAIT_MS)
  info(describeTrace(trace))
  const done = startupDone(trace)
  if (!done) {
    reportLines.push(...await reportStartupFailure(trace, aWatch, sandbox.baseUrl, dirname(aNonamePath)))
    await saveArtifacts(`${aLabel}: старт не открыл noname`, aPage)
  }
  const stores = await readStores(aPage)

  return {
    stores,
    done,
    detail: `${String(stores.selectedPath)}; дорожек ${String(trace.view?.lanes ?? null)}; ` +
      `scheduleError ${String(stores.scheduleError)}${done ? "" : " — СТАРТ НЕ СОСТОЯЛСЯ (разбор выше)"}`,
  }
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `np34-name-${Date.now()}-${process.pid}`)
const phase0 = newTrace("фаза 0 — запуск", probeStartedAt, STARTUP_STEPS)
traces.push(phase0)
let sandbox: SandboxServer
try {
  sandbox = await startSandboxServer({ port: PORT, sandboxDir })
} catch (aError) {
  // Сервер не поднялся — это тоже провал фазы 0, и он обязан назвать себя, а не уйти голым стеком.
  check("предусловие: сервер песочницы поднялся", false, String(aError))
  artifactsDir = join(import.meta.dirname, "..", "artifacts", `np34-${runStamp}-${process.pid}`)
  await mkdir(artifactsDir, { recursive: true })
  // sandbox.ts берёт HK_SANDBOX_DIR раньше явного sandboxDir (FR-D8) — server.log лежит там же.
  await keepServerLog(join(sandboxDirFromEnv() ?? sandboxDir, "server.log"))
  console.log(`scenario-np34-save-as-rename: 1 FAILURES (ПРЕРВАН: сервер песочницы не поднялся)`)
  process.exit(1)
}
mark(phase0, "server")
const browser = await chromium.launch({ headless: !headed }).catch(async (aError: unknown) => {
  // Шаг «браузер» следа — тоже провал фазы 0 со своим именем, а не голый стек.
  check("предусловие: браузер запущен", false, String(aError).split("\n").slice(0, 4).join(" | "))
  await sandbox.stop() // иначе bun песочницы остаётся сиротой на порту
  info(describeTrace(phase0))
  console.log(`ПРЕРВАН: браузер не запустился — фазы 0–6 НЕ ИСПОЛНЯЛИСЬ`)
  console.log(`scenario-np34-save-as-rename: ${failures} FAILURES`)
  process.exit(1)
})
mark(phase0, "browser")
const fixture = sandbox.fixturePaths[0]!
const errors: string[] = []
/** Страница, которую снимать при падении: первая, а после фазы 6 — окно в раскладке владельца. */
let activePage: Page | null = null
let aborted: string | null = null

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
  mark(phase0, "root")
  const projectsRoot = join(userDataRoot, "projects")
  const nonamePath = join(userDataRoot, "documents", "noname.gnaural")
  const renamedPath = join(dirname(fixture), `${RENAMED_TO}.gnaural`)
  const copyPath = join(userDataRoot, "documents", `${COPY_TO}.gnaural`)
  info(`фикстура владельца: ${fixture}`)
  info(`ожидаемый путь после переименования: ${renamedPath}`)
  info(`ожидаемый путь копии: ${copyPath}`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Формы и панели — плавающими в известных местах: доковые ячейки зависят от раскладки владельца,
  // а жест обязан быть воспроизводимым (тот же приём, что у scenario-restart-journal).
  await context.addInitScript((aKeyPrefix: string) => {
    // NP7.3: форма имени — в правом верхнем углу, в стороне от остальных панелей: плашки отказов
    // (фаза 5) всплывают снизу, и у нижнего края они накрывали бы её кнопки.
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 240, w: 800, h: 700 },
      "undo-journal": { x: 840, y: 240, w: 400, h: 480 },
      "project-name": { x: 1250, y: 40, w: 440, h: 320 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-mode`, "floating")
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-float`, JSON.stringify(rect))
    }
    // NP7.3: штатный обозреватель (у него legacy-ключи PW-D3) — плавающим, поверх редактора дорожки.
    localStorage.setItem(`${aKeyPrefix}fs-browser-win-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}fs-browser-float`, JSON.stringify({ x: 20, y: 20, w: 820, h: 560 }))
  }, viewKeyPrefix())

  const page = await context.newPage()
  activePage = page
  const pageWatch = watchPage(page, "окно")
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  mark(phase0, "load")
  // Старт открывает noname (NP3.2) — дожидаемся его, чтобы клиент УЗНАЛ путь заготовки: без него
  // «текущий проект — noname» недоказуемо, и ветка NP-D5 не включилась бы (это заперто юнитом).
  await traceStartup(page, pageWatch, phase0, nonamePath, OPEN_WAIT_MS)
  info(describeTrace(phase0))
  const startedView = phase0.view
  // Начало имени прежнее нарочно: по нему F-0069 и её подпись ищутся в старых логах.
  check("предусловие: старт открыл noname и путь заготовки известен клиенту, дорожки на экране", startupDone(phase0),
    `путь=${String(startedView?.defaultProjectPath ?? null)} выбран=${String(startedView?.selectedPath ?? null)} ` +
      `дорожек=${String(startedView?.lanes ?? null)} ` +
      `стор старта=${String(startedView?.startupState ?? null)}${startedView?.startupFailure == null ? "" : ` (${startedView.startupFailure})`}`)

  // Эталон заготовки снимается СЕЙЧАС, до единой правки: именно с ним сверяется «noname пуст». И
  // только если его есть что снимать: F-0069 читал его без проверки, и провал старта превращался в
  // ENOENT, который обрывал прогон без единой строки отчёта об остальных фазах.
  const nonameTemplate = startupDone(phase0) ? await readFileWhenStable(nonamePath) : null
  if (startupDone(phase0)) check("предусловие: заготовка noname лежит на диске", nonameTemplate !== null, nonamePath)
  if (nonameTemplate === null) {
    reportLines.push(...await reportStartupFailure(phase0, pageWatch, sandbox.baseUrl, join(userDataRoot, "documents")))
    await saveArtifacts("фаза 0: старт не открыл noname", page)
    throw new ProbeAbort("фаза 0 — старт не открыл noname; фазы 1–6 НЕ ИСПОЛНЯЛИСЬ, их проверки не сосчитаны ни зелёными, ни красными")
  }
  const nonameTemplateFreq = baseFreqOf(nonameTemplate)
  info(`эталон noname: basefreq первой точки = ${String(nonameTemplateFreq)}`)

  // ── ФАЗА 1. ПЕРЕИМЕНОВАНИЕ ОБЫЧНОГО ПРОЕКТА (NP-D5) ───────────────────────────────────────────
  console.log("\n[1] Переименование файла владельца")
  await preloadFixture(page, fixture)
  await page.waitForTimeout(SETTLE_MS)
  await openTrackEditor(page)

  const fixtureFreqBefore = await firstBaseFreq(fixture)
  await editFirstPoint(page, "321")
  const editedFreq = await waitFileBaseFreq(fixture, "321")
  check("предусловие: правка дошла до файла (значит, есть что переносить и что отменять)",
    editedFreq === "321", `в файле ${String(editedFreq)}, было ${String(fixtureFreqBefore)}`)

  const beforeRename = await readProjectsOnDisk(projectsRoot)
  const fixtureProject = projectFor(beforeRename, fixture)
  check("предусловие: у файла владельца есть папка проекта с непустым журналом",
    fixtureProject !== undefined && fixtureProject.journalFiles.length > 0,
    `${String(fixtureProject?.id)}: журнал ${JSON.stringify(fixtureProject?.journalFiles ?? [])}`)

  // ПРЕДПОСЫЛКА ДЛЯ ПРОВЕРКИ ПЕРЕНОСА per-path КЛЮЧЕЙ, И ОНА СТАВИТСЯ ЯВНО.
  //
  // Первая редакция сценария проверяла `mindwave-gtrack-lanes` — и падала на `null`: этот ключ
  // пишет ТОЛЬКО `persist()` в use-gtrack-lanes, то есть правка РАСКЛАДКИ дорожек, которой владелец
  // в сценарии не делает (PR-D13: умолчания не засеиваются). Проверять перенос записи, которой
  // никогда не было, бессмысленно — и тем более опасно в обратную сторону: сойдись оно «само»,
  // замок был бы зелёной пустотой (память «Assertions that pass by themselves»).
  //
  // Поэтому запись КЛАДЁТСЯ здесь, руками, и берётся самый безобидный из шести переносимых ключей
  // (`composables/per-path-storage.ts`): формат показа позиции — `Record<путь, TimeFormat>`. Он
  // только отображение, читается через фильтр допустимых значений и переписывается ИСКЛЮЧИТЕЛЬНО
  // по выбору владельца в шестерёнке (`setTimeFormat`), которого здесь нет. Раскладку дорожек
  // засеивать было бы нельзя: её читают синхронно на открытии, и выдуманный снимок сдвинул бы
  // сами дорожки, по которым сценарий адресует точки.
  const TIME_FORMAT_KEY = viewKey("tracks-timeformat")
  await page.evaluate(
    ({ key, path }) => localStorage.setItem(key, JSON.stringify({ [path]: "hms" })),
    { key: TIME_FORMAT_KEY, path: fixture },
  )
  const seeded = await page.evaluate((aKey) => localStorage.getItem(aKey), TIME_FORMAT_KEY)
  check("предусловие: per-path запись существует и указывает на СТАРЫЙ путь",
    seeded !== null && (JSON.parse(seeded) as Record<string, string>)[fixture] === "hms", String(seeded))

  await invokeProjectCommand(page, "drive_file_rename_outline")
  const opened = await readStores(page)
  check("форма имени открылась в режиме «Переименовать» и не считает проект noname",
    opened.nameRequest?.mode === "rename" && opened.nameRequest.noname === false,
    JSON.stringify(opened.nameRequest))

  await submitProjectName(page, RENAMED_TO)
  const afterRename = await waitForSelected(page, renamedPath, OPERATION_WAIT_MS)

  // ГЛАВНЫЕ ПРОВЕРКИ ФАЗЫ — дословно из verify шага.
  check("ПЕРЕИМЕНОВАНИЕ: редактор переехал на новый путь",
    samePath(afterRename.selectedPath, renamedPath), String(afterRename.selectedPath))
  check("ПЕРЕИМЕНОВАНИЕ: расписание нового пути загружено без ошибки",
    afterRename.scheduleError === null, String(afterRename.scheduleError))
  check("ПЕРЕИМЕНОВАНИЕ: документ на диске переехал (старого пути нет, новый есть)",
    (await exists(renamedPath)) && !(await exists(fixture)),
    `новый=${await exists(renamedPath)} старый=${await exists(fixture)}`)

  const projectsAfterRename = await readProjectsOnDisk(projectsRoot)
  const renamedProject = projectFor(projectsAfterRename, renamedPath)
  check("ПЕРЕИМЕНОВАНИЕ: ПАПКА ПРОЕКТА ПЕРЕЕХАЛА — новый id есть, старого нет",
    renamedProject !== undefined && renamedProject.id !== fixtureProject?.id &&
      !projectsAfterRename.some((aProject) => aProject.id === fixtureProject?.id),
    `было ${String(fixtureProject?.id)}, стало ${String(renamedProject?.id)}`)
  check("ПЕРЕИМЕНОВАНИЕ: ЖУРНАЛ ЦЕЛ — те же файлы в новой папке",
    renamedProject !== undefined &&
      JSON.stringify(renamedProject.journalFiles) === JSON.stringify(fixtureProject?.journalFiles ?? []),
    `было ${JSON.stringify(fixtureProject?.journalFiles ?? [])}, стало ${JSON.stringify(renamedProject?.journalFiles ?? [])}`)
  check("ПЕРЕИМЕНОВАНИЕ: правка уехала вместе с документом",
    (await firstBaseFreq(renamedPath)) === "321", String(await firstBaseFreq(renamedPath)))

  // Клиентская половина (NP-D5): «недавние» поехали за документом, и мёртвого пути в них нет.
  check("ПЕРЕИМЕНОВАНИЕ: «недавние» знают новый путь и забыли старый",
    afterRename.recentFiles.some((aPath) => samePath(aPath, renamedPath)) &&
      !afterRename.recentFiles.some((aPath) => samePath(aPath, fixture)),
    JSON.stringify(afterRename.recentFiles))

  // Вторая половина клиентской работы (NP-D5): per-path запись переехала на новый путь, а мёртвого
  // пути в хранилище не осталось. Проверяется ПО ХРАНИЛИЩУ, а не по виду редактора: и перенесённое
  // состояние, и состояние по умолчанию выглядят на экране одинаково.
  const movedKey = await page.evaluate((aKey) => {
    const raw = localStorage.getItem(aKey)
    return raw === null ? null : Object.entries(JSON.parse(raw) as Record<string, string>)
  }, TIME_FORMAT_KEY)
  check("ПЕРЕИМЕНОВАНИЕ: per-path запись переехала на новый путь и старого не осталось",
    movedKey !== null &&
      movedKey.some(([aPath, aValue]) => samePath(aPath, renamedPath) && aValue === "hms") &&
      !movedKey.some(([aPath]) => samePath(aPath, fixture)),
    JSON.stringify(movedKey))

  // ЖУРНАЛ НЕ ПРОСТО ЛЕЖИТ, А РАБОТАЕТ. Панель — оракул того, что клиент журнал ПРИНЯЛ; отмена —
  // того, что сервер продолжает ТУ ЖЕ цепочку, а не начал новую с переезда.
  await openUndoJournal(page)
  const journalRows = await page.locator(".undo-journal-panel__list .q-item").count()
  check("ПЕРЕИМЕНОВАНИЕ: панель журнала после переезда не пуста", journalRows > 0, `строк: ${journalRows}`)

  await page.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await page.keyboard.press("ControlOrMeta+z")
  const undone = await waitFileBaseFreq(renamedPath, fixtureFreqBefore ?? "")
  check("ПЕРЕИМЕНОВАНИЕ: ОТМЕНА РАБОТАЕТ — Ctrl+Z вернул прежнее значение в НОВОМ файле",
    undone === fixtureFreqBefore,
    `в файле ${String(undone)}, ожидалось ${String(fixtureFreqBefore)}`)
  await checkInvariantIn(renamedPath, check, undefined, "после переименования: точки упорядочены и не размножились (QA-I14)")

  // ── ФАЗА 2. «СОХРАНИТЬ КАК» ИЗ noname (NP-D4) ─────────────────────────────────────────────────
  console.log("\n[2] «Сохранить как» из noname")
  // Перезагрузка окна — новый запуск программы: SF20 не восстанавливает выбор, и старт открывает
  // noname. Это и есть штатный способ оказаться в noname, а не присваивание пути мимо интерфейса.
  // editor-tabs ET-D26: с вкладками перезапуск открывает вкладки прошлого запуска (ET-D6), а noname —
  // при старте без сохранённых вкладок; поэтому список вкладок перед этим перезапуском снимается.
  const onNoname = await startToNoname(page, pageWatch, "фаза 2 — перезапуск окна", nonamePath,
    async () => {
      await forgetSavedTabs(page)
      return await page.reload({ waitUntil: "load" })
    })
  check("предусловие: после перезапуска редактор снова в noname — и его дорожки на экране",
    onNoname.done && samePath(onNoname.stores.selectedPath, nonamePath), onNoname.detail)

  await page.waitForTimeout(SETTLE_MS)
  await openTrackEditor(page)
  await editFirstPoint(page, "777")
  const nonameEdited = await waitFileBaseFreq(nonamePath, "777")
  // ПРЕДПОСЫЛКА, БЕЗ КОТОРОЙ «noname пуст» НИЧЕГО НЕ ЗНАЧИТ (память «Assertions that pass by
  // themselves»): заготовка обязана быть ИСПОРЧЕНА до операции, иначе сравнение с эталоном сойдётся
  // само собой.
  check("предусловие: noname отличается от заготовки — есть что сбрасывать",
    nonameEdited === "777" && nonameEdited !== nonameTemplateFreq,
    `в файле ${String(nonameEdited)}, эталон ${String(nonameTemplateFreq)}`)

  const nonameProjectBefore = projectFor(await readProjectsOnDisk(projectsRoot), nonamePath)
  check("предусловие: у noname появился журнал", (nonameProjectBefore?.journalFiles.length ?? 0) > 0,
    JSON.stringify(nonameProjectBefore?.journalFiles ?? []))

  // NP7.15 (NP-D44): РАСКЛАДКА noname тоже обязана быть ИСПОРЧЕНА до операции — иначе «после сброса
  // noname снова base+beat» сошлось бы само собой. Порча — «Громкость», режим, которого у заготовки не
  // бывает (довод scenario-np56: снять «биения» было бы тогглом и негодной порчей).
  const graphsBeforeCopy = await waitLaneGraphsWhere(page, hasTemplateGraphs, OPEN_WAIT_MS)
  check("предусловие: у noname раскладка заготовки (база + биения) — есть что портить",
    hasTemplateGraphs(graphsBeforeCopy), JSON.stringify(graphsBeforeCopy))
  await addVolumeMode(page)
  const spoiledNoname = await waitLaneGraphsWhere(page, hasVolume, 10_000)
  check("предусловие: раскладка noname перекроена — добавлена «Громкость»", hasVolume(spoiledNoname),
    JSON.stringify(spoiledNoname))
  await page.waitForTimeout(SETTLE_MS)

  await invokeProjectCommand(page, "save_as")
  const openedSaveAs = await readStores(page)
  check("форма имени открылась в режиме «Сохранить как» и ОПОЗНАЛА noname",
    openedSaveAs.nameRequest?.mode === "save-as" && openedSaveAs.nameRequest.noname === true,
    JSON.stringify(openedSaveAs.nameRequest))

  await submitProjectName(page, COPY_TO)
  const afterCopy = await waitForSelected(page, copyPath, OPERATION_WAIT_MS)

  // ГЛАВНЫЕ ПРОВЕРКИ ФАЗЫ — дословно из verify шага.
  check("СОХРАНИТЬ КАК: РЕДАКТОР В КОПИИ", samePath(afterCopy.selectedPath, copyPath), String(afterCopy.selectedPath))
  check("СОХРАНИТЬ КАК: расписание копии загружено без ошибки",
    afterCopy.scheduleError === null, String(afterCopy.scheduleError))
  check("СОХРАНИТЬ КАК: копия лежит в каталоге documents/ (NP-D1)",
    await exists(copyPath), copyPath)
  check("СОХРАНИТЬ КАК: правка владельца — в копии",
    (await firstBaseFreq(copyPath)) === "777", String(await firstBaseFreq(copyPath)))

  // Диск noname сверяется только ПОСЛЕ исхода всей операции: сброс noname идёт ПОСЛЕ ухода редактора
  // в копию (см. waitCommitOutcome). Отказ сброса — красное с его же текстом, а не повод ждать дальше.
  const copyOutcome = await waitCommitOutcome(page, basename(copyPath), OPERATION_WAIT_MS)
  for (const notice of copyOutcome.notices) info(`плашка: ${notice}`)
  const copyFinished = copyOutcome.savedAs || copyOutcome.resetFailure !== null
  check("СОХРАНИТЬ КАК: операция ЗАВЕРШЕНА — плашка исхода появилась", copyFinished,
    copyFinished
      ? `плашек: ${copyOutcome.notices.length}`
      : `за ${OPERATION_WAIT_MS} мс ни плашки «${savedAsText(basename(copyPath))}», ни плашки отказа сброса; плашки: ${JSON.stringify(copyOutcome.notices)}`)
  check("СОХРАНИТЬ КАК: сброс noname НЕ отказал", copyOutcome.resetFailure === null, String(copyOutcome.resetFailure))

  // «noname пуст» — ДВА независимых оракула: содержимое файла и отсутствие журнала.
  // Без проверки здесь был бы тот же обрыв, что в F-0069: нет файла → ENOENT вместо красного.
  const nonameAfter = await readFileWhenStable(nonamePath)
  check("СОХРАНИТЬ КАК: noname ПУСТ — файл побайтово вернулся к заготовке",
    nonameAfter === nonameTemplate,
    nonameAfter === null ? `файла ${nonamePath} НЕТ` : `basefreq ${String(baseFreqOf(nonameAfter))}, эталон ${String(nonameTemplateFreq)}`)

  const projectsAfterCopy = await readProjectsOnDisk(projectsRoot)
  const nonameAfterProject = projectFor(projectsAfterCopy, nonamePath)
  // «Папки нет» — это НЕ успех сброса (NP6.4): `reset-default` сносит папку и тут же заводит её
  // заново штатным openProject, поэтому её отсутствие означает оборванную посередине операцию.
  // Без этого требования пустой журнал сходился бы сам собой на отсутствующем проекте — ровно тот
  // класс, который в соседней пробе NP3.3 прикрыл настоящую поломку.
  check("СОХРАНИТЬ КАК: папка проекта noname на диске ЕСТЬ — она заведена заново",
    nonameAfterProject !== undefined,
    nonameAfterProject === undefined ? `проекта по пути ${nonamePath} на диске НЕТ ВОВСЕ` : nonameAfterProject.id)
  check("СОХРАНИТЬ КАК: журнал noname снесён вместе с папкой (NP-D3 «Очистить»)",
    nonameAfterProject !== undefined && nonameAfterProject.journalFiles.length === 0,
    `${String(nonameAfterProject?.id)}: ${JSON.stringify(nonameAfterProject?.journalFiles ?? [])}`)

  const copyProject = projectFor(projectsAfterCopy, copyPath)
  check("СОХРАНИТЬ КАК: журнал уехал В КОПИЮ — работа продолжается с историей (NP-D4)",
    (copyProject?.journalFiles.length ?? 0) > 0,
    `${String(copyProject?.id)}: ${JSON.stringify(copyProject?.journalFiles ?? [])}`)
  check("СОХРАНИТЬ КАК: исходный noname и копия — РАЗНЫЕ проекты",
    copyProject !== undefined && nonameAfterProject !== undefined && copyProject.id !== nonameAfterProject.id,
    `${String(nonameAfterProject?.id)} / ${String(copyProject?.id)}`)
  check("СОХРАНИТЬ КАК: «недавние» знают копию", afterCopy.recentFiles.some((aPath) => samePath(aPath, copyPath)),
    JSON.stringify(afterCopy.recentFiles))

  await checkInvariantIn(copyPath, check, undefined, "в копии: точки упорядочены и не размножились (QA-I14)")
  info(`имя копии на диске: ${basename(copyPath)}`)

  // ── ФАЗА 2б. NP7.15 (NP-D44): noname сброшен ЦЕЛИКОМ — и файл, и раскладка ──────────────────
  //
  // Выбор владельца «Сбрасывать и раскладку»: пункт меню из noname возвращает к заготовке не только
  // файл, но и раскладку графиков, как «Очистить» (NP-D30). Сброс идёт, когда на экране уже КОПИЯ,
  // поэтому проверяется с трёх сторон: копия свою раскладку сохранила (заготовка на неё не легла);
  // хранилища noname — заготовка (секции на диске и per-path запись localStorage); и noname,
  // открытый снова — в этом сеансе и после перезапуска окна (`created: false`), — показывает её.
  console.log("\n[2б] NP-D44: noname после «Сохранить как» — раскладка тоже заготовка")
  const copyGraphs = await waitLaneGraphsWhere(page, hasVolume, OPEN_WAIT_MS)
  check("КОПИЯ: раскладка владельца на месте — заготовка noname на неё не легла",
    hasVolume(copyGraphs), JSON.stringify(copyGraphs))

  const nonameSections = await waitProjectSections(projectsRoot, nonamePath,
    (aSections) => aSections.gtrackLanes !== undefined && aSections.overallGraphs !== undefined, 15_000)
  check("ХРАНИЛИЩА noname: секция дорожек на диске — заготовка (база + биения)",
    JSON.stringify(laneModesOf(nonameSections?.gtrackLanes)) === JSON.stringify([["base", "beat"]]),
    JSON.stringify(nonameSections?.gtrackLanes ?? null))
  check("ХРАНИЛИЩА noname: секция общих блоков на диске — заготовка (волна свёрнута, спектр открыт)",
    JSON.stringify(nonameSections?.overallGraphs ?? null) ===
      JSON.stringify({ wave: true, spectrum: false, waveHidden: false, spectrumHidden: false }),
    JSON.stringify(nonameSections?.overallGraphs ?? null))
  const storedNoname = await storedLaneModesFor(page, nonamePath)
  check("ХРАНИЛИЩА noname: per-path запись дорожек в localStorage — заготовка, и ключ ровно один",
    storedNoname.length === 1 && JSON.stringify(storedNoname[0]?.modes) === JSON.stringify([["base", "beat"]]),
    JSON.stringify(storedNoname))

  await preloadFixture(page, nonamePath)
  const reopenedNoname = await waitForSelected(page, nonamePath, OPEN_WAIT_MS)
  check("предусловие: noname открыт снова в том же сеансе", samePath(reopenedNoname.selectedPath, nonamePath),
    String(reopenedNoname.selectedPath))
  const reopenedGraphs = await waitLaneGraphsWhere(page, hasTemplateGraphs, OPEN_WAIT_MS)
  check("ПЕРЕОТКРЫТИЕ noname: раскладка заготовки, «Громкость» не вернулась",
    hasTemplateGraphs(reopenedGraphs), JSON.stringify(reopenedGraphs))

  await page.waitForTimeout(SETTLE_MS)
  const restarted = await startToNoname(page, pageWatch, "фаза 2б — перезапуск окна", nonamePath,
    async () => {
      await forgetSavedTabs(page) // ET-D26 — см. фазу 2
      return await page.reload({ waitUntil: "load" })
    })
  check("предусловие: после перезапуска окна редактор в noname — и его дорожки на экране",
    restarted.done && samePath(restarted.stores.selectedPath, nonamePath), restarted.detail)
  const restartedGraphs = await waitLaneGraphsWhere(page, hasTemplateGraphs, OPEN_WAIT_MS)
  check("ПЕРЕЗАПУСК: раскладка noname — заготовка (`created: false`, меток нет)",
    hasTemplateGraphs(restartedGraphs), JSON.stringify(restartedGraphs))

  // Фазы 3–5 копируют ТЕКУЩИЙ документ и ждут в копиях правку 777 — возвращаемся в копию.
  await preloadFixture(page, copyPath)
  const backToCopy = await waitForSelected(page, copyPath, OPEN_WAIT_MS)
  check("предусловие фаз 3–5: редактор снова в копии", samePath(backToCopy.selectedPath, copyPath),
    String(backToCopy.selectedPath))
  const copyGraphsAgain = await waitLaneGraphsWhere(page, hasVolume, OPEN_WAIT_MS)
  check("КОПИЯ после перезапуска: её раскладка по-прежнему владельца («Громкость»)",
    hasVolume(copyGraphsAgain), JSON.stringify(copyGraphsAgain))

  // ── ФАЗА 3. NP7.3: ПАПКА ВЫБРАНА КНОПКОЙ В ШТАТНОМ ОБОЗРЕВАТЕЛЕ (NP-D26) ─────────────────────
  console.log("\n[3] «Сохранить как»: папка — кнопкой формы, в штатном обозревателе")
  // Папка вне documents/, но внутри заборчика HK_WRITE_FENCE: иначе копия создалась бы, а её
  // расписание не открылось бы (403), и фаза мерила бы не то.
  const pickedDir = join(sandbox.filesDir, "np73-picked")
  await mkdir(pickedDir, { recursive: true })
  const pickedPath = join(pickedDir, `${PICKED_TO}.gnaural`)
  // Предпосылка «копия легла ТУДА» (память «Assertions that pass by themselves»): до жеста её нет.
  check("предусловие: в выбранной папке копии ещё нет", !(await exists(pickedPath)), pickedPath)

  await invokeProjectCommand(page, "save_as")
  const defaultTarget = await formTargetPath(page)
  check("форма предлагает documents/ по умолчанию (NP-D1)",
    samePath(dirname(defaultTarget), join(userDataRoot, "documents")), defaultTarget)

  await page.locator('[data-testid="project-name-folder"]').first().click({ timeout: 20_000 })
  const pickButton = page.locator('[data-testid="file-open-pick-folder"]').first()
  await pickButton.waitFor({ timeout: 25_000 })
  const folderTarget = page.locator('[data-testid="file-open-folder-target"]').first()
  // Обозреватель начинает с ТЕКУЩЕЙ папки копии — с того, от чего владелец отталкивается.
  await page.waitForFunction(
    (aExpected) => {
      const text = document.querySelector('[data-testid="file-open-folder-target"]')?.textContent ?? ""
      return text.trim().replace(/\\/g, "/").toLowerCase() === aExpected
    },
    join(userDataRoot, "documents").replace(/\\/g, "/").toLowerCase(),
    { timeout: 25_000 },
  ).catch(() => undefined)
  check("обозреватель открылся в РЕЖИМЕ ПАПКИ и начал с папки копии",
    samePath((await folderTarget.innerText()).trim(), join(userDataRoot, "documents")),
    (await folderTarget.innerText()).trim())
  check("в режиме папки кнопки «Открыть» нет — открыть файл отсюда нельзя",
    (await page.locator('.file-open-panel .file-open-panel__footer button:not([data-testid])').count()) === 1,
    `кнопок без testid в подвале: ${await page.locator('.file-open-panel .file-open-panel__footer button:not([data-testid])').count()}`)

  // NP7.16 (NP-D46): «Back» — по истории переходов. Свежий показ диалога начинает её заново.
  const backButton = page.locator('.file-open-panel [data-testid="file-open-back"]').first()
  check("BACK: свежий показ обозревателя — «Назад» серый, истории ещё нет", await backButton.isDisabled())

  // Жест владельца: крошка «files» (вверх по пути), клик по папке, «Выбрать эту папку».
  const filesCrumb = page.locator(".file-open-panel .fs-entry-list__crumb").filter({ hasText: /^files$/ }).first()
  await filesCrumb.click({ timeout: 20_000 })
  const pickedRow = page.locator('.file-open-panel .fs-entry-list__row-name:text-is("np73-picked")').first()
  await pickedRow.waitFor({ timeout: 25_000 })

  // NP7.16 (NP-D46): шаг назад из files/ — в ПРЕДЫДУЩУЮ папку (documents/), а не в родителя files/:
  // «Вверх» отсюда увёл бы в корень песочницы, «Назад» обязан вернуть туда, откуда пришли.
  check("BACK: после перехода по крошке «Назад» доступен", await backButton.isEnabled())
  await backButton.click({ timeout: 20_000 })
  const afterBack = await waitFolderTarget(page, join(userDataRoot, "documents"))
  check("BACK: вернул в ПРЕДЫДУЩУЮ папку — documents/, а не в родителя files/",
    samePath(afterBack, join(userDataRoot, "documents")), afterBack)
  check("BACK: шагов назад больше нет — «Назад» снова серый", await backButton.isDisabled())

  await filesCrumb.click({ timeout: 20_000 })
  await pickedRow.waitFor({ timeout: 25_000 })
  await pickedRow.click({ timeout: 20_000 })
  check("подвал обозревателя называет ВЫБРАННУЮ папку", samePath((await folderTarget.innerText()).trim(), pickedDir),
    (await folderTarget.innerText()).trim())
  await pickButton.click({ timeout: 20_000 })

  await page.locator(".file-open-panel").first().waitFor({ state: "detached", timeout: 20_000 }).catch(() => undefined)
  check("плавающий обозреватель закрылся после выбора (то же правило, что у «Открыть»)",
    (await page.locator(".file-open-panel").count()) === 0, `панелей: ${await page.locator(".file-open-panel").count()}`)
  const pickedTarget = await formTargetPath(page)
  check("ВЫБОР ПАПКИ МЕНЯЕТ ИТОГОВЫЙ ПУТЬ: «Будет:» — в выбранной папке",
    samePath(dirname(pickedTarget), pickedDir), pickedTarget)

  await submitProjectName(page, PICKED_TO)
  const afterPicked = await waitForSelected(page, pickedPath, OPERATION_WAIT_MS)
  check("ПАПКА КНОПКОЙ: копия ЛЕГЛА В ВЫБРАННУЮ ПАПКУ", await exists(pickedPath), pickedPath)
  check("ПАПКА КНОПКОЙ: редактор в копии, расписание загружено без ошибки",
    samePath(afterPicked.selectedPath, pickedPath) && afterPicked.scheduleError === null,
    `${String(afterPicked.selectedPath)} / ${String(afterPicked.scheduleError)}`)
  check("ПАПКА КНОПКОЙ: в documents/ под этим именем ничего не появилось",
    !(await exists(join(userDataRoot, "documents", `${PICKED_TO}.gnaural`))))

  // ── ФАЗА 3б. NP7.16 (NP-D47): «СОЗДАТЬ ПАПКУ» В ВЫБОРЕ ПАПКИ → КОПИЯ ЛЕГЛА В НОВУЮ ПАПКУ ──────
  console.log("\n[3б] «Сохранить как»: «Создать папку» в штатном обозревателе, «Назад» из новой папки")
  // Внутри заборчика HK_WRITE_FENCE (files/ песочницы) — по той же причине, что np73-picked.
  const createdDir = join(sandbox.filesDir, CREATED_DIR)
  const createdPath = join(createdDir, `${CREATED_TO}.gnaural`)
  // Предпосылка «папка появилась ОТ ЖЕСТА» (память «Assertions that pass by themselves»): до него её нет.
  check("предусловие: папки, которую создадим, на диске ещё нет", !(await exists(createdDir)), createdDir)

  await invokeProjectCommand(page, "save_as")
  await page.locator('[data-testid="project-name-folder"]').first().click({ timeout: 20_000 })
  await page.locator('[data-testid="file-open-pick-folder"]').first().waitFor({ timeout: 25_000 })
  const newFolderButton = page.locator('.file-open-panel [data-testid="file-open-new-folder"]').first()
  check("«Создать папку» есть в режиме выбора папки", await newFolderButton.isVisible())

  // Туда, где создаём: files/ песочницы — крошкой, как владелец.
  await page.locator(".file-open-panel .fs-entry-list__crumb").filter({ hasText: /^files$/ }).first().click({ timeout: 20_000 })
  const inFiles = await waitFolderTarget(page, sandbox.filesDir)
  check("предусловие: обозреватель стоит в files/ песочницы — там и появится папка",
    samePath(inFiles, sandbox.filesDir), inFiles)

  // (а) Негодное имя: «Создать» серая, поле называет причину — до всякого запроса.
  await newFolderButton.click({ timeout: 20_000 })
  await waitSingleNewFolderForm(page)
  const badName = ON_WINDOWS ? "CON" : "а/б" // имя устройства — запрет Windows, «/» — запрет Linux и macOS
  await newFolderField(page).fill(badName)
  // Сама подпись, а не её контейнер: ЗАМЕРЕНО (разовая проба np716-diag) — на время анимации у поля
  // ДВА `.q-field__messages`, первый (уходящий) пуст, и `.first()` читал пустоту при живой подписи.
  const conAlert = page.locator('.q-dialog .q-field__messages [role="alert"]').first()
  await conAlert.waitFor({ timeout: 10_000 }).catch(() => undefined)
  check(`ИМЯ «${badName}»: «Создать» серая — негодное имя не уходит на сервер`,
    await newFolderOk(page).isDisabled())
  const conMessage = (await conAlert.innerText().catch(() => "")).trim()
  check(`ИМЯ «${badName}»: поле называет причину по-русски`,
    conMessage === (ON_WINDOWS
      ? "Имя папки «CON» недопустимо (точка или пробел в конце, имя устройства)."
      : "Символ / в имени файла или папки запрещён."), conMessage)

  // (б) Занятое имя — отказ ЖИВОГО сервера (EEXIST → reason «exists»), подпись по-русски, форма снова
  // открыта с набранным именем: владелец правит имя, а не начинает заново.
  await newFolderField(page).fill("np73-picked")
  await newFolderOk(page).click({ timeout: 20_000 })
  const failureMessage = page.locator(".q-dialog .q-dialog__message").filter({ hasText: /^Не удалось создать папку/ }).first()
  await failureMessage.waitFor({ timeout: 20_000 })
  await waitSingleNewFolderForm(page)
  const failureText = (await failureMessage.innerText()).trim()
  const failureParts = /^Не удалось создать папку «(.+)» в (.+): (.+)$/.exec(failureText)
  check("ИМЯ ЗАНЯТО: отказ называет имя, папку и причину — по-русски, без текста сервера",
    failureParts !== null && failureParts[1] === "np73-picked" && samePath(failureParts[2] ?? null, sandbox.filesDir) &&
      failureParts[3] === NEW_FOLDER_EXISTS_REASON,
    failureText)
  check("ИМЯ ЗАНЯТО: форма снова открыта с набранным именем",
    (await newFolderField(page).inputValue()) === "np73-picked", await newFolderField(page).inputValue())

  // (в) Годное имя — папка СРАЗУ на диске и ОТКРЫТА: подвал называет её, «Назад» доступен.
  await newFolderField(page).fill(CREATED_DIR)
  await newFolderOk(page).click({ timeout: 20_000 })
  const inCreated = await waitFolderTarget(page, createdDir)
  check("СОЗДАТЬ ПАПКУ: папка ПОЯВИЛАСЬ НА ДИСКЕ", await stat(createdDir).then((aStat) => aStat.isDirectory(), () => false), createdDir)
  check("СОЗДАТЬ ПАПКУ: новая папка ОТКРЫТА — подвал называет её", samePath(inCreated, createdDir), inCreated)
  // Форма уходит с анимацией: подвал успевает назвать новую папку, пока поле ещё в DOM (замерено
  // первым прогоном) — ждём ухода, а не считаем мгновенно.
  await newFolderField(page).first().waitFor({ state: "detached", timeout: 10_000 }).catch(() => undefined)
  check("СОЗДАТЬ ПАПКУ: форма имени закрылась", (await newFolderField(page).count()) === 0)

  // «Назад» из новой папки — в ту, где её создали; там она уже в списке (листинг свежий).
  const backFromCreated = page.locator('.file-open-panel [data-testid="file-open-back"]').first()
  check("BACK из новой папки доступен", await backFromCreated.isEnabled())
  await backFromCreated.click({ timeout: 20_000 })
  const backInFiles = await waitFolderTarget(page, sandbox.filesDir)
  check("BACK: вернул в папку, где новая создана (files/)", samePath(backInFiles, sandbox.filesDir), backInFiles)
  const createdRow = page.locator(`.file-open-panel .fs-entry-list__row-name:text-is("${CREATED_DIR}")`).first()
  check("BACK: новая папка уже в списке files/",
    await createdRow.waitFor({ timeout: 20_000 }).then(() => true, () => false))

  // Войти в неё снова и выбрать — жест владельца: двойной клик, «Выбрать эту папку».
  await createdRow.dblclick({ timeout: 20_000 })
  const reentered = await waitFolderTarget(page, createdDir)
  check("двойной клик вернул в новую папку", samePath(reentered, createdDir), reentered)
  await page.locator('[data-testid="file-open-pick-folder"]').first().click({ timeout: 20_000 })
  await page.locator(".file-open-panel").first().waitFor({ state: "detached", timeout: 20_000 }).catch(() => undefined)
  const createdTarget = await formTargetPath(page)
  check("ВЫБОР НОВОЙ ПАПКИ: «Будет:» — в созданной папке", samePath(dirname(createdTarget), createdDir), createdTarget)

  await submitProjectName(page, CREATED_TO)
  const afterCreated = await waitForSelected(page, createdPath, OPERATION_WAIT_MS)
  check("СОЗДАТЬ ПАПКУ: КОПИЯ ЛЕГЛА В НОВУЮ ПАПКУ", await exists(createdPath), createdPath)
  check("СОЗДАТЬ ПАПКУ: редактор в копии, расписание загружено без ошибки",
    samePath(afterCreated.selectedPath, createdPath) && afterCreated.scheduleError === null,
    `${String(afterCreated.selectedPath)} / ${String(afterCreated.scheduleError)}`)
  check("СОЗДАТЬ ПАПКУ: правка владельца доехала и в эту копию",
    (await firstBaseFreq(createdPath)) === "777", String(await firstBaseFreq(createdPath)))

  // ── ФАЗА 4. NP7.3: ПОЛНЫЙ ПУТЬ В ПОЛЕ ИМЕНИ ───────────────────────────────────────────────────
  console.log("\n[4] «Сохранить как»: полный путь — прямо в поле имени")
  // Папки `новая` НЕТ: сервер (`copyFileAtomic` → mkdir recursive) заводит её сам, и форма этому
  // не мешает — решение NP7.3, названное в отчёте шага.
  const typedDir = join(sandbox.filesDir, "np73-typed", "новая")
  const typedPath = join(typedDir, `${TYPED_TO}.gnaural`)
  check("предусловие: папки из набранного пути ещё нет", !(await exists(typedDir)), typedDir)

  await invokeProjectCommand(page, "save_as")
  await nameField(page).fill(join(typedDir, TYPED_TO))
  const typedTarget = await formTargetPath(page)
  check("форма разобрала путь: «Будет:» — ровно набранный путь с расширением", samePath(typedTarget, typedPath), typedTarget)
  check("полный путь в поле — не ошибка: кнопка «Сохранить» доступна",
    await page.locator('[data-testid="project-name-confirm"]').first().isEnabled())
  await page.locator('[data-testid="project-name-confirm"]').first().click({ timeout: 20_000 })

  const afterTyped = await waitForSelected(page, typedPath, OPERATION_WAIT_MS)
  check("ПОЛНЫЙ ПУТЬ: копия ЛЕГЛА ПО НАБРАННОМУ ПУТИ", await exists(typedPath), typedPath)
  check("ПОЛНЫЙ ПУТЬ: редактор в копии, расписание загружено без ошибки",
    samePath(afterTyped.selectedPath, typedPath) && afterTyped.scheduleError === null,
    `${String(afterTyped.selectedPath)} / ${String(afterTyped.scheduleError)}`)
  check("ПОЛНЫЙ ПУТЬ: правка владельца доехала и в эту копию",
    (await firstBaseFreq(typedPath)) === "777", String(await firstBaseFreq(typedPath)))

  // ── ФАЗА 5. NP7.3: ОТКАЗЫ — НА ЯЗЫКЕ ИНТЕРФЕЙСА, ПО ЖИВОМУ СЕРВЕРУ ──────────────────────────
  console.log("\n[5] Отказы «Сохранить как» — по-русски и со своей причиной")
  await invokeProjectCommand(page, "save_as")

  // (а) Отказ владельца: копия в самого себя. Путь текущего документа — полным путём в поле.
  await submitProjectName(page, typedPath)
  const selfText = await formFailureText(page)
  check("КОПИЯ В САМОГО СЕБЯ: своя причина, ни одного латинского слова",
    selfText === "Не удалось сохранить копию проекта: это тот же самый файл — укажите другое имя или другую папку",
    selfText)

  // (б) Путь ВНЕ ЗАБОРА песочницы — на диск, которого нет. До QF3 здесь проходила серверная ветка
  // «mkdir на нет-диск → EPERM → 409 held by another process (EPERM)»; с QF3 (F-0071) цель вне
  // HK_WRITE_FENCE отвергается раньше mkdir — 403 «outside the sandbox write fence (EACCES)», — и
  // подпись та же: «нет доступа на запись…». Ветка «нет диска» без забора заперта теперь серверным
  // юнитом (project-store.test.ts, «нет диска» БЕЗ забора). Здесь — что отказ забора дошёл до формы
  // словами интерфейса. Диск взят несуществующим нарочно: даже если забор пропадёт, сценарий ничего
  // не запишет вне песочницы (а сама пропажа забора красит T-07, sandbox-check.ts).
  const outside = unreachableDir()
  if (outside === null) {
    info("свободной буквы диска Q..Z нет — ветка «вне забора» пропущена")
  } else {
    await submitProjectName(page, join(outside, "Диск NP73"))
    const driveText = await formFailureText(page)
    check(`ВНЕ ЗАБОРА (${outside}) — «нет доступа на запись…», по-русски`,
      driveText === ACCESS_TEXT, driveText)
  }

  // (в) Папка без права записи: EPERM/EACCES под 409 «held by another process» → «нет доступа».
  const lockedDir = join(sandbox.filesDir, "np73-locked")
  await mkdir(lockedDir, { recursive: true })
  const locked = denyWrite(lockedDir, true)
  try {
    if (!locked) {
      info("запрет записи не поставлен — ветка «нет прав» пропущена")
    } else {
      await submitProjectName(page, join(lockedDir, "Замок NP73"))
      const accessText = await formFailureText(page)
      check("ПАПКА БЕЗ ПРАВ — «нет доступа на запись», по-русски", accessText === ACCESS_TEXT, accessText)
      check("ПАПКА БЕЗ ПРАВ: на диске ничего не осталось", (await readdir(lockedDir)).length === 0,
        JSON.stringify(await readdir(lockedDir)))
    }
  } finally {
    if (locked) denyWrite(lockedDir, false)
  }

  check("после отказов форма ОТКРЫТА — владелец правит, а не начинает заново",
    (await readStores(page)).nameRequest?.mode === "save-as")
  await page.locator('[data-testid="project-name-cancel"]').first().click({ timeout: 20_000 })

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))

  // ── ФАЗА 6. NP7.16-fix: ВЫБОР ПАПКИ ЖЕСТОМ И В РАСКЛАДКЕ ВЛАДЕЛЬЦА ───────────────────────────
  //
  // Приёмка 2026-10-02, дословно: «Выбор папки не работает, при выборе/создании папки путь к текущему
  // gnaural файлу никак не меняется. Если оставить имя файла noname и нажать Сохранить, то появляется
  // сообщение об ошибке "Не удалось сохранить копию проекта: это тот же самый файл…"». Фаза 3 зелёной
  // была и тогда: она шла ДРУГИМ путём — плавающий обозреватель, открытый кнопкой формы, и выбор
  // нажатием «Выбрать эту папку». У владельца (раскладка снята из его localStorage WebView2):
  // обозреватель ДОКНУТ слева узкой колонкой (row-split) и открыт с запуска, форма ДОКНУТА рядом, вид
  // «список»; папку он выбирает тем, что в ней оказывается, и жмёт «Сохранить» ФОРМЫ. Здесь — ровно
  // это: свежее окно в его раскладке, переход крошкой, «Создать папку», «Сохранить» формы — и сверка
  // по «Будет:» формы И по месту копии на диске. Плюс обратная сторона: отмена выбора возвращает папку.
  console.log("\n[6] NP7.16-fix: выбор папки в раскладке владельца (докнутые обозреватель и форма)")
  // Красное фаз 1–5 снимается ДО закрытия их окна: после этой строки снимать будет нечего.
  if (failures > failuresSaved) await saveArtifacts("FAIL в фазах 0–5", page)
  activePage = null
  await context.close()
  const OWNER_LAYOUT = JSON.stringify({ v: 1, root: { kind: "split", axis: "row", sizePx: null, children: [
    { kind: "cell", panelId: "file-open", sizePx: 382 },
    { kind: "split", axis: "column", sizePx: null, children: [
      { kind: "split", axis: "row", sizePx: null, children: [
        { kind: "cell", panelId: "project-name", sizePx: 320 },
        { kind: "cell", panelId: "tracks", sizePx: null },
      ] },
      { kind: "cell", panelId: "point-inspector", sizePx: 243 },
    ] },
    { kind: "cell", panelId: "undo-journal", sizePx: 440 },
    { kind: "cell", panelId: "track-editor", sizePx: 380 },
    { kind: "cell", panelId: "track-history", sizePx: 386 },
  ] } })
  const ownerContext = await browser.newContext({ viewport: { width: 1536, height: 864 } })
  await ownerContext.addInitScript(([aLayout, aLastDir, aKeyPrefix]) => {
    if (localStorage.getItem("np34-owner-seeded") !== null) return
    localStorage.setItem("np34-owner-seeded", "1")
    localStorage.setItem(`${aKeyPrefix}panel-layout`, aLayout)
    localStorage.setItem(`${aKeyPrefix}fs-browser-win-mode`, "docked")
    localStorage.setItem(`${aKeyPrefix}fs-browser-open`, "1")
    localStorage.setItem(`${aKeyPrefix}fs-browser-view`, "list")
    localStorage.setItem(`${aKeyPrefix}fs-browser-last-dir`, aLastDir)
    localStorage.setItem(`${aKeyPrefix}panel-project-name-mode`, "docked")
    localStorage.setItem(`${aKeyPrefix}panel-project-name-open`, "1")
  }, [OWNER_LAYOUT, join(userDataRoot, "documents"), viewKeyPrefix()])
  const owner = await ownerContext.newPage()
  activePage = owner
  const ownerWatch = watchPage(owner, "окно-владельца")
  const ownerErrors: string[] = []
  owner.on("pageerror", (aError) => ownerErrors.push(`pageerror: ${String(aError)}`))
  const ownerStart = await startToNoname(owner, ownerWatch, "фаза 6 — окно в раскладке владельца", nonamePath,
    () => owner.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" }))
  // В фазе 6 других проверок дорожек после старта нет — вердикт старта здесь единственный.
  check("предусловие: окно в раскладке владельца стартовало в noname — и его дорожки на экране",
    ownerStart.done && samePath(ownerStart.stores.selectedPath, nonamePath), ownerStart.detail)
  const dockedBrowser = owner.locator('[data-panel-cell="file-open"] .file-open-panel')
  check("предусловие: обозреватель ДОКНУТ и открыт с запуска, в режиме открытия файла",
    (await dockedBrowser.count()) === 1 && (await owner.locator('[data-testid="file-open-pick-folder"]').count()) === 0)

  await invokeProjectCommand(owner, "save_as")
  check("предусловие: форма «Сохранить как» ДОКНУТА рядом",
    (await owner.locator('[data-panel-cell="project-name"] input[data-testid="project-name-input"]').count()) === 1)
  const ownerDocs = join(userDataRoot, "documents")
  const ownerOpenTarget = await formTargetPath(owner)
  check("предусловие: форма предлагает documents/", samePath(dirname(ownerOpenTarget), ownerDocs), ownerOpenTarget)

  await owner.locator('[data-testid="project-name-folder"]').first().click({ timeout: 20_000 })
  await owner.locator('[data-panel-cell="file-open"] [data-testid="file-open-pick-folder"]').first().waitFor({ timeout: 25_000 })
  await waitFolderTarget(owner, ownerDocs)

  // Жест владельца № 1: перейти в другую папку (крошка). «Выбрать эту папку» НЕ нажимается.
  await owner.locator('[data-panel-cell="file-open"] .fs-entry-list__crumb').filter({ hasText: /^files$/ }).first().click({ timeout: 20_000 })
  await waitFolderTarget(owner, sandbox.filesDir)
  const waitFormDir = async (aDir: string): Promise<string> => {
    const deadline = Date.now() + 10_000
    let target = await formTargetPath(owner)
    while (!samePath(dirname(target), aDir) && Date.now() < deadline) {
      await owner.waitForTimeout(200)
      target = await formTargetPath(owner)
    }
    return target
  }
  const afterNavigate = await waitFormDir(sandbox.filesDir)
  check("ВЛАДЕЛЕЦ: переход в обозревателе СРАЗУ меняет «Будет:» формы", samePath(dirname(afterNavigate), sandbox.filesDir), afterNavigate)

  // Подвал узкой колонки называет папку ЦЕЛИКОМ, а не «C:…».
  const footerCut = await owner.evaluate(() => {
    const el = document.querySelector('[data-panel-cell="file-open"] [data-testid="file-open-folder-target"]') as HTMLElement | null
    return el === null ? null : { scroll: el.scrollWidth, client: el.clientWidth, height: el.clientHeight }
  })
  check("ВЛАДЕЛЕЦ: подвал узкой колонки показывает папку целиком (не «C:…»)",
    footerCut !== null && footerCut.scroll <= footerCut.client + 1, JSON.stringify(footerCut))

  // Жест владельца № 2: «Создать папку» — новая папка открыта, и форма уже смотрит в неё.
  const ownerCreatedDir = join(sandbox.filesDir, "np716 Владелец")
  const ownerCopyPath = join(ownerCreatedDir, "Владелец NP716.gnaural")
  check("предусловие: папки владельца ещё нет", !(await exists(ownerCreatedDir)), ownerCreatedDir)
  await owner.locator('[data-panel-cell="file-open"] [data-testid="file-open-new-folder"]').first().click({ timeout: 20_000 })
  await waitSingleNewFolderForm(owner)
  await newFolderField(owner).fill("np716 Владелец")
  await newFolderOk(owner).click({ timeout: 20_000 })
  await waitFolderTarget(owner, ownerCreatedDir)
  const afterCreate = await waitFormDir(ownerCreatedDir)
  check("ВЛАДЕЛЕЦ: «Создать папку» — папка на диске и «Будет:» формы уже в ней",
    (await exists(ownerCreatedDir)) && samePath(dirname(afterCreate), ownerCreatedDir), afterCreate)

  // Жест владельца № 3: «Сохранить» ФОРМЫ — копия ложится в выбранную так папку.
  await submitProjectName(owner, "Владелец NP716")
  const afterOwnerCopy = await waitForSelected(owner, ownerCopyPath, OPERATION_WAIT_MS)
  check("ВЛАДЕЛЕЦ: КОПИЯ ЛЕГЛА В ПАПКУ, ВЫБРАННУЮ В ОБОЗРЕВАТЕЛЕ (без «Выбрать эту папку»)",
    await exists(ownerCopyPath), ownerCopyPath)
  check("ВЛАДЕЛЕЦ: в documents/ под этим именем ничего нет, «тот же самый файл» не случился",
    !(await exists(join(ownerDocs, "Владелец NP716.gnaural"))) && samePath(afterOwnerCopy.selectedPath, ownerCopyPath),
    String(afterOwnerCopy.selectedPath))

  // Обратная сторона: прогулка по папкам и «Отмена» обозревателя — форма возвращается к своей папке.
  await invokeProjectCommand(owner, "save_as")
  const cancelOpenTarget = await formTargetPath(owner)
  await owner.locator('[data-testid="project-name-folder"]').first().click({ timeout: 20_000 })
  await owner.locator('[data-panel-cell="file-open"] [data-testid="file-open-pick-folder"]').first().waitFor({ timeout: 25_000 })
  await waitFolderTarget(owner, dirname(cancelOpenTarget))
  await owner.locator('[data-panel-cell="file-open"] .fs-entry-list__crumb').filter({ hasText: /^files$/ }).first().click({ timeout: 20_000 })
  await waitFolderTarget(owner, sandbox.filesDir)
  const walked = await waitFormDir(sandbox.filesDir)
  check("предусловие отмены: прогулка увела «Будет:» в files/", samePath(dirname(walked), sandbox.filesDir), walked)
  await owner.locator('[data-panel-cell="file-open"] .file-open-panel__footer button:not([data-testid])').first().click({ timeout: 20_000 })
  const reverted = await waitFormDir(dirname(cancelOpenTarget))
  check("ОТМЕНА выбора возвращает «Будет:» к папке, с которой выбор начался",
    samePath(dirname(reverted), dirname(cancelOpenTarget)), `${reverted} (было ${cancelOpenTarget})`)
  await owner.locator('[data-testid="project-name-cancel"]').first().click({ timeout: 20_000 })
  check("ошибок страницы в раскладке владельца нет", ownerErrors.length === 0, ownerErrors.slice(0, 3).join(" | "))
  if (failures > failuresSaved) {
    await saveArtifacts("FAIL в фазе 6", activePage)
  } else if (artifactsDir === null && watches.some((aWatch) => aWatch.console.some((aLine) =>
    // Только error/warning: фаза 5 НАРОЧНО получает EPERM от папки без прав, и тот пишется как info.
    /^\S+ \[(error|warning)\] .*\b(EPERM|EBUSY)\b/.test(aLine)))) {
    // Отказ записи, который продукт проглотил предупреждением, не красит проверок — но разбирать его
    // без разговора с /api и консоли нечем (QF4: так выглядел EPERM записи секции noname).
    await saveArtifacts("зелёный, но в консоли отказ записи EPERM/EBUSY", activePage)
  }
} catch (aError) {
  // Ни провал предусловия, ни таймаут обвязки не имеют права уносить прогон голым стеком: красное
  // называет себя, остальные фазы сказаны НЕ исполненными, артефакты лежат.
  if (aError instanceof ProbeAbort) {
    aborted = aError.message
  } else {
    const where = aError instanceof Error ? (aError.stack ?? aError.message) : String(aError)
    check("прогон дошёл до конца без исключения", false, where.split("\n").slice(0, 6).join(" | "))
    aborted = "исключение посреди прогона — фазы после него НЕ ИСПОЛНЯЛИСЬ"
    await saveArtifacts("исключение посреди прогона", activePage)
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  await keepServerLog(sandbox.serverLogPath)
}

// Сводка консоли страниц — каждый прогон, зелёный тоже: отказ, который продукт глотает предупреждением
// (так выглядел EPERM записи секции), не красит ни одной проверки, но обязан быть виден в серии.
for (const watch of watches) {
  const loud = watch.console.filter((aLine) => /^\S+ \[(error|warning)\] /.test(aLine))
  const distinct = [...new Set(loud.map((aLine) => aLine.replace(/^\S+ /, "").slice(0, 220)))]
  info(`консоль [${watch.label}]: строк ${watch.console.length}, error/warning ${loud.length}` +
    `${distinct.length === 0 ? "" : `: ${distinct.slice(0, 3).join(" ‖ ")}${distinct.length > 3 ? ` ‖ …ещё ${distinct.length - 3}` : ""}`}`)
}
if (aborted !== null) console.log(`ПРЕРВАН: ${aborted}`)
console.log(failures === 0 ? "scenario-np34-save-as-rename: OK" : `scenario-np34-save-as-rename: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
