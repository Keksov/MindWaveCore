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
// аудиофайлам ограничен заборчиком MW_WRITE_FENCE = `<sandbox>/files`. Без переноса noname
// создался бы, но его расписание не загрузилось бы (403), и сценарий мерил бы не то.
//
// Запуск: node src/scenario-np34-save-as-rename.ts [--headed]
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readFile, readdir, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3377)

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
    out.push({ id: entry.name, dir, sourcePath: data.source?.path ?? "", journalFiles })
  }

  return out
}

const projectFor = (aProjects: readonly ProjectOnDisk[], aPath: string): ProjectOnDisk | undefined =>
  aProjects.find((aProject) => samePath(aProject.sourcePath, aPath))

// --- жесты --------------------------------------------------------------------------------------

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

/** Буква диска, которого на этой машине нет: на неё «сохранить» нельзя по построению. */
function missingDriveLetter(): string | null {
  for (const letter of "QRSTUVWXYZ") {
    if (!existsSync(`${letter}:\\`)) return letter
  }
  return null
}

/** Папка песочницы, в которую текущему пользователю запрещено ДОБАВЛЯТЬ файлы (icacls, Everyone). */
function denyWrite(aDir: string, aDeny: boolean): boolean {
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
  await aPage.locator(`[data-gtrack-lane-bar="${laneId}"] .lane-view__caret`).first().click({ timeout: 20_000 })
  const menu = aPage.locator(".lane-view__menu").first()
  await menu.waitFor({ timeout: 20_000 })
  await menu.locator(".lane-view__mode-row .lane-view__mode-box").nth(2).click({ timeout: 20_000 })
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(600)
}

/** Секции проекта документа С ДИСКА (`project.scp.json` → `sections`). Ждать, пока сойдётся условие:
 *  запись секции идёт дебаунсом. Папка опознаётся по `source.path`, как и в `readProjectsOnDisk`. */
async function waitProjectSections(
  aProjectsRoot: string,
  aSourcePath: string,
  aOk: (aSections: Record<string, unknown>) => boolean,
  aTimeoutMs: number,
): Promise<Record<string, unknown> | null> {
  const read = async (): Promise<Record<string, unknown> | null> => {
    const project = projectFor(await readProjectsOnDisk(aProjectsRoot), aSourcePath)
    if (project === undefined) return null
    const raw = await readFile(join(project.dir, "project.scp.json"), "utf8").catch(() => null)
    return raw === null ? null : ((JSON.parse(raw) as { sections?: Record<string, unknown> }).sections ?? {})
  }
  const deadline = Date.now() + aTimeoutMs
  let sections = await read()
  while (Date.now() < deadline && (sections === null || !aOk(sections))) {
    await new Promise((aResolve) => setTimeout(aResolve, 250))
    sections = await read()
  }

  return sections
}

const laneModesOf = (aLanes: unknown): unknown =>
  Array.isArray(aLanes) ? aLanes.map((aLane) => (aLane as { modes?: unknown }).modes ?? null) : null

/** Per-path записи дорожек в localStorage, чей ключ — ЭТОТ путь (сверка как у путей: разделитель и
 *  регистр буквы диска). Несколько ключей на один документ — уже находка: первая краска взяла бы один. */
async function storedLaneModesFor(aPage: Page, aPath: string): Promise<{ key: string; modes: unknown }[]> {
  const all = await aPage.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem("mindwave-gtrack-lanes") ?? "{}") as Record<string, unknown>
    } catch {
      return {}
    }
  })
  return Object.entries(all)
    .filter(([aKey]) => samePath(aKey, aPath))
    .map(([aKey, aLanes]) => ({ key: aKey, modes: laneModesOf(aLanes) }))
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `np34-name-${Date.now()}-${process.pid}`)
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
  const renamedPath = join(dirname(fixture), `${RENAMED_TO}.gnaural`)
  const copyPath = join(userDataRoot, "documents", `${COPY_TO}.gnaural`)
  info(`фикстура владельца: ${fixture}`)
  info(`ожидаемый путь после переименования: ${renamedPath}`)
  info(`ожидаемый путь копии: ${copyPath}`)

  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Формы и панели — плавающими в известных местах: доковые ячейки зависят от раскладки владельца,
  // а жест обязан быть воспроизводимым (тот же приём, что у scenario-restart-journal).
  await context.addInitScript(() => {
    // NP7.3: форма имени — в правом верхнем углу, в стороне от остальных панелей: плашки отказов
    // (фаза 5) всплывают снизу, и у нижнего края они накрывали бы её кнопки.
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 240, w: 800, h: 700 },
      "undo-journal": { x: 840, y: 240, w: 400, h: 480 },
      "project-name": { x: 1250, y: 40, w: 440, h: 320 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`mindwave-panel-${panelId}-mode`, "floating")
      localStorage.setItem(`mindwave-panel-${panelId}-float`, JSON.stringify(rect))
    }
    // NP7.3: штатный обозреватель (у него legacy-ключи PW-D3) — плавающим, поверх редактора дорожки.
    localStorage.setItem("mindwave-fs-browser-win-mode", "floating")
    localStorage.setItem("mindwave-fs-browser-float", JSON.stringify({ x: 20, y: 20, w: 820, h: 560 }))
  })

  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  // Старт открывает noname (NP3.2) — дожидаемся его, чтобы клиент УЗНАЛ путь заготовки: без него
  // «текущий проект — noname» недоказуемо, и ветка NP-D5 не включилась бы (это заперто юнитом).
  const started = await waitForSelected(page, nonamePath, OPEN_WAIT_MS)
  check("предусловие: старт открыл noname и путь заготовки известен клиенту",
    samePath(started.defaultProjectPath, nonamePath), String(started.defaultProjectPath))

  // Эталон заготовки снимается СЕЙЧАС, до единой правки: именно с ним сверяется «noname пуст».
  const nonameTemplate = await readFile(nonamePath, "utf8")
  const nonameTemplateFreq = await firstBaseFreq(nonamePath)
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
  const TIME_FORMAT_KEY = "mindwave-tracks-timeformat"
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
  await page.keyboard.press("Control+z")
  const undone = await waitFileBaseFreq(renamedPath, fixtureFreqBefore ?? "")
  check("ПЕРЕИМЕНОВАНИЕ: ОТМЕНА РАБОТАЕТ — Ctrl+Z вернул прежнее значение в НОВОМ файле",
    undone === fixtureFreqBefore,
    `в файле ${String(undone)}, ожидалось ${String(fixtureFreqBefore)}`)
  await checkInvariantIn(renamedPath, check, undefined, "после переименования: точки упорядочены и не размножились (QA-I14)")

  // ── ФАЗА 2. «СОХРАНИТЬ КАК» ИЗ noname (NP-D4) ─────────────────────────────────────────────────
  console.log("\n[2] «Сохранить как» из noname")
  // Перезагрузка окна — новый запуск программы: SF20 не восстанавливает выбор, и старт открывает
  // noname. Это и есть штатный способ оказаться в noname, а не присваивание пути мимо интерфейса.
  await page.reload({ waitUntil: "load" })
  const onNoname = await waitForSelected(page, nonamePath, OPEN_WAIT_MS)
  check("предусловие: после перезапуска редактор снова в noname",
    samePath(onNoname.selectedPath, nonamePath), String(onNoname.selectedPath))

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
  const nonameAfter = await readFile(nonamePath, "utf8")
  check("СОХРАНИТЬ КАК: noname ПУСТ — файл побайтово вернулся к заготовке",
    nonameAfter === nonameTemplate,
    `basefreq ${String(await firstBaseFreq(nonamePath))}, эталон ${String(nonameTemplateFreq)}`)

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
  await page.reload({ waitUntil: "load" })
  const restarted = await waitForSelected(page, nonamePath, OPEN_WAIT_MS)
  check("предусловие: после перезапуска окна редактор в noname", samePath(restarted.selectedPath, nonamePath),
    String(restarted.selectedPath))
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
  // Папка вне documents/, но внутри заборчика MW_WRITE_FENCE: иначе копия создалась бы, а её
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
  // Внутри заборчика MW_WRITE_FENCE (files/ песочницы) — по той же причине, что np73-picked.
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
  await newFolderField(page).fill("CON")
  // Сама подпись, а не её контейнер: ЗАМЕРЕНО (разовая проба np716-diag) — на время анимации у поля
  // ДВА `.q-field__messages`, первый (уходящий) пуст, и `.first()` читал пустоту при живой подписи.
  const conAlert = page.locator('.q-dialog .q-field__messages [role="alert"]').first()
  await conAlert.waitFor({ timeout: 10_000 }).catch(() => undefined)
  check("ИМЯ «CON»: «Создать» серая — имя устройства Windows не уходит на сервер",
    await newFolderOk(page).isDisabled())
  const conMessage = (await conAlert.innerText().catch(() => "")).trim()
  check("ИМЯ «CON»: поле называет причину по-русски",
    conMessage === "Имя папки «CON» недопустимо в Windows (точка или пробел в конце, имя устройства).", conMessage)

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
  // MW_WRITE_FENCE отвергается раньше mkdir — 403 «outside the sandbox write fence (EACCES)», — и
  // подпись та же: «нет доступа на запись…». Ветка «нет диска» без забора заперта теперь серверным
  // юнитом (project-store.test.ts, «нет диска» БЕЗ забора). Здесь — что отказ забора дошёл до формы
  // словами интерфейса. Диск взят несуществующим нарочно: даже если забор пропадёт, сценарий ничего
  // не запишет вне песочницы (а сама пропажа забора красит T-07, sandbox-check.ts).
  const letter = missingDriveLetter()
  if (letter === null) {
    info("свободной буквы диска Q..Z нет — ветка «вне забора» пропущена")
  } else {
    await submitProjectName(page, `${letter}:\\np73\\Диск NP73`)
    const driveText = await formFailureText(page)
    check(`ВНЕ ЗАБОРА (${letter}:\\np73) — «нет доступа на запись…», по-русски`,
      driveText === ACCESS_TEXT, driveText)
  }

  // (в) Папка без права записи: EPERM/EACCES под 409 «held by another process» → «нет доступа».
  const lockedDir = join(sandbox.filesDir, "np73-locked")
  await mkdir(lockedDir, { recursive: true })
  const locked = denyWrite(lockedDir, true)
  try {
    if (!locked) {
      info("icacls не поставил запрет записи — ветка «нет прав» пропущена")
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
  await ownerContext.addInitScript(([aLayout, aLastDir]) => {
    if (localStorage.getItem("np34-owner-seeded") !== null) return
    localStorage.setItem("np34-owner-seeded", "1")
    localStorage.setItem("mindwave-panel-layout", aLayout)
    localStorage.setItem("mindwave-fs-browser-win-mode", "docked")
    localStorage.setItem("mindwave-fs-browser-open", "1")
    localStorage.setItem("mindwave-fs-browser-view", "list")
    localStorage.setItem("mindwave-fs-browser-last-dir", aLastDir)
    localStorage.setItem("mindwave-panel-project-name-mode", "docked")
    localStorage.setItem("mindwave-panel-project-name-open", "1")
  }, [OWNER_LAYOUT, join(userDataRoot, "documents")])
  const owner = await ownerContext.newPage()
  const ownerErrors: string[] = []
  owner.on("pageerror", (aError) => ownerErrors.push(`pageerror: ${String(aError)}`))
  await owner.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const ownerStart = await waitForSelected(owner, nonamePath, OPEN_WAIT_MS)
  check("предусловие: окно в раскладке владельца стартовало в noname", samePath(ownerStart.selectedPath, nonamePath),
    String(ownerStart.selectedPath))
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
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-np34-save-as-rename: OK" : `scenario-np34-save-as-rename: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
