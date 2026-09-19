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
// ЧЕГО ЭТОТ СЦЕНАРИЙ НЕ ПРОВЕРЯЕТ (названо нарочно):
//   * ФОРМУ ИМЕНИ как правило: запрещённые символы, зарезервированные имена (CON/NUL), длину и
//     хвостовую точку. Это чистая функция, и она заперта юнитом целиком; окно добавило бы к этому
//     только медленный способ набрать те же строки.
//   * ОТКАЗЫ ручек (409 «имя занято», EXDEV, старый сервер, молчание сети). В песочнице сервер
//     всегда свой и свежий, а том один; все четыре ветки заперты юнитом стора.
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
  await aPage.locator(".audio-page__menu-file").first().click({ timeout: 20_000 })
  await aPage.locator('.app-menu-list .q-item:has(i:text-is("folder_special"))').first().click({ timeout: 20_000 })
  await aPage.locator(`.app-menu-list .q-item:has(i:text-is("${aIcon}"))`).first().click({ timeout: 20_000 })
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
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 240, w: 800, h: 700 },
      "undo-journal": { x: 840, y: 240, w: 400, h: 480 },
      "project-name": { x: 900, y: 740, w: 560, h: 300 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`mindwave-panel-${panelId}-mode`, "floating")
      localStorage.setItem(`mindwave-panel-${panelId}-float`, JSON.stringify(rect))
    }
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
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
  info(`имя копии на диске: ${basename(copyPath)}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-np34-save-as-rename: OK" : `scenario-np34-save-as-rename: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
