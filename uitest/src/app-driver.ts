// Общее для слоёв 1 и 2: открыть приложение и предзагрузить фикстуру тем же действием стора,
// каким пользуется диалог открытия (selectExternalPath, FB3.2). Доступ к Pinia — через публичный
// $pinia прод-сборки (корень приложения Quasar — #q-app).
//
// ADB2.1 (app-driver-preload-barrier): подъём приложения — барьер с диагнозом, по вердикту стенда
// ADB1.2. Два механизма провала, и лечатся они РАЗНЫМ:
//   «страница не та» (перегруженный сервер ответил не index.html) — решается СРАЗУ и без
//     константы: корень #q-app статичен в index.html, поэтому «документ распарсен И корня нет»
//     означает не ту страницу навсегда, ждать бессмысленно. Лечение — повторный заход (reload),
//     ограниченное число раз; безнадёжная страница даёт честный отказ с диагностикой за секунды.
//     Именно этот механизм валил стенд T-16 30.08 («no-#q-app» после goto с waitUntil:load).
//   медленный подъём JS (no-vue-app / no-store) — единственная ветка, которой помогает ожидание.
//     Потолок — страховка от зависания прогона, не порог качества (образец TSR-D4/LC-D5):
//     здоровый подъём — медиана 224 мс (замер ADB1.2, 5 прогонов), потолок взят кратно выше
//     любой наблюдавшейся задержки, а НАСТОЯЩЕЕ время печатается каждым прогоном.
// Провал предзагрузки — провал ОБВЯЗКИ, не вердикт теста (ADB-D4): ошибка называет стадию,
// реальное время, состояние страницы (readyState, href, body[0..200]) и число заходов.
import type { Locator, Page } from "playwright"

/** Страховка на подъём JS и на выбор файла: ~270× медианы здорового подъёма 224 мс (ADB1.2). */
const RISE_CEILING_MS = 60_000
/** Заходы на «не ту страницу»: транзиент перегрузки лечится повтором, безнадёжность — отказом. */
const WRONG_PAGE_ATTEMPTS = 3
const WRONG_PAGE_BACKOFF_MS = 1_000

/** Итог одного захода: вердикт + замеры стадий подъёма + состояние страницы (для провала). */
interface PreloadReport {
  readonly result: string
  /** мс от старта захода до появления стадии; null — стадия так и не наступила. */
  readonly stages: {
    readonly rootMs: number | null
    readonly appMs: number | null
    readonly storeMs: number | null
    readonly fileMs: number | null
  }
  readonly page: { readonly readyState: string; readonly href: string; readonly bodyHead: string }
}

const attemptPreload = (aPage: Page, aFixturePath: string, aCeilingMs: number): Promise<PreloadReport> =>
  aPage.evaluate(
    async ({ path, ceilingMs }): Promise<PreloadReport> => {
      type AudioStore = { selectExternalPath(aP: string, aKind: string): void; displayFilePath: string | null }
      const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
      const startedAt = Date.now()
      const stages: { rootMs: number | null; appMs: number | null; storeMs: number | null; fileMs: number | null } = {
        rootMs: null,
        appMs: null,
        storeMs: null,
        fileMs: null,
      }
      const pageState = (): { readyState: string; href: string; bodyHead: string } => ({
        readyState: document.readyState,
        href: location.href,
        bodyHead: (document.body?.innerHTML ?? "<body отсутствует>").slice(0, 200),
      })
      const getStore = (): AudioStore | undefined => {
        const appRoot = document.querySelector("#q-app") as { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, AudioStore> } } } } } | null
        if (appRoot !== null && stages.rootMs === null) stages.rootMs = Date.now() - startedAt
        const app = appRoot?.__vue_app__
        if (app !== undefined && stages.appMs === null) stages.appMs = Date.now() - startedAt
        const store = app?.config.globalProperties.$pinia?._s.get("audio")
        if (store !== undefined && stages.storeMs === null) stages.storeMs = Date.now() - startedAt
        return store
      }
      // Стор создаётся при монтировании ленивых компонентов #/audio — ждём его появления.
      let store: AudioStore | undefined
      const storeDeadline = Date.now() + ceilingMs
      while (store === undefined && Date.now() < storeDeadline) {
        store = getStore()
        if (store === undefined) {
          // РЕШАЮЩИЙ признак «не той страницы» (ADB1.2): корень статичен в index.html, поэтому
          // «документ распарсен, а корня нет» не лечится ожиданием — выходим сразу.
          if (stages.rootMs === null && document.readyState !== "loading") {
            return { result: "no-#q-app", stages, page: pageState() }
          }
          await sleep(200)
        }
      }
      if (store === undefined) {
        const appRoot = document.querySelector("#q-app") as { __vue_app__?: unknown } | null
        const result = appRoot === null ? "no-#q-app" : appRoot.__vue_app__ === undefined ? "no-vue-app" : "no-store"
        return { result, stages, page: pageState() }
      }
      store.selectExternalPath(path, "gnaural")
      const deadline = Date.now() + ceilingMs
      while (Date.now() < deadline) {
        if (store.displayFilePath === path) {
          stages.fileMs = Date.now() - startedAt
          return { result: "ok", stages, page: pageState() }
        }
        await sleep(200)
      }
      return { result: `timeout (displayFilePath=${store.displayFilePath})`, stages, page: pageState() }
    },
    { path: aFixturePath, ceilingMs: aCeilingMs },
  )

export async function preloadFixture(aPage: Page, aFixturePath: string): Promise<void> {
  const show = (aMs: number | null): string => (aMs === null ? "НЕТ" : `${aMs}мс`)
  let reloadError = ""
  for (let attempt = 1; ; attempt += 1) {
    const report = await attemptPreload(aPage, aFixturePath, RISE_CEILING_MS)
    const s = report.stages
    const timings = `корень ${show(s.rootMs)}, приложение ${show(s.appMs)}, стор ${show(s.storeMs)}, файл ${show(s.fileMs)}`
    if (report.result === "ok") {
      console.log(`  · подъём приложения: ${timings}${attempt > 1 ? ` (заход ${attempt})` : ""} из потолка ${RISE_CEILING_MS}мс`)
      return
    }
    const wrongPage = report.result === "no-#q-app"
    const diagnostics =
      `${report.result}; стадии: ${timings}; заходов: ${attempt}; ` +
      `страница: readyState=${report.page.readyState} href=${report.page.href} body[0..200]=${JSON.stringify(report.page.bodyHead)}` +
      (reloadError === "" ? "" : `; последний reload: ${reloadError}`)
    if (wrongPage && attempt < WRONG_PAGE_ATTEMPTS) {
      console.log(`  · подъём приложения: страница не та (заход ${attempt}) — повторный заход; ${diagnostics}`)
      await new Promise((aResolve) => setTimeout(aResolve, WRONG_PAGE_BACKOFF_MS))
      try {
        await aPage.reload({ waitUntil: "load" })
      } catch (aError) {
        reloadError = String(aError)
      }
      continue
    }
    // Провал обвязки, не вердикт теста (ADB-D4): в таблице прогона это «не запустился (почему)».
    throw new Error(`предзагрузка фикстуры не удалась: ${diagnostics}`)
  }
}

// ---------------------------------------------------------------------------------------------
// ET3.3 (editor-tabs): общее для сценариев, которые раньше жили на блоке «Текущий файл» строки меню
// (кнопка .audio-page__file-dropdown + список недавних .audio-page__recent-list). В ET3.1 блок
// заменён полосой вкладок (GnauralCore/ui/components/EditorTabStrip.vue); жест выбора файла теперь —
// «+» в конце полосы → недавний файл, ТА ЖЕ общая точка fileSelection.selectPath, что и у строки
// прежнего списка.
// ---------------------------------------------------------------------------------------------

/** Корень полосы вкладок. Готовность UI (прежняя «кнопка Текущий файл») = появление этого корня. */
export const EDITOR_TAB_STRIP_SELECTOR = "[data-editor-tab-strip]"

/**
 * Корень компонента TracksPanel (тело редактора: дорожки, общие стопки). ET-D11: DOM-запросы к
 * содержимому редактора идут ВНУТРИ панели, а не по документу. Сегодня смонтирована одна панель
 * (режим «Выгружать»), поэтому результат совпадает с прежним «по документу». При нескольких
 * смонтированных панелях (шаг ET4.1) помощник ОБЯЗАН выбирать панель АКТИВНОЙ вкладки — `.first()`
 * тогда станет неверным, и править его надо здесь, в одном месте.
 */
export const TRACKS_PANEL_SELECTOR = ".audio-page__output-section--spectrogram"

export const tracksPanel = (aPage: Page): Locator => aPage.locator(TRACKS_PANEL_SELECTOR).first()

/** Путь в сравнимом виде: без учёта регистра и направления слэшей (Windows-пути вкладок и списков). */
export const normalizeTabPath = (aPath: string): string => aPath.replace(/\\/gu, "/").toLowerCase()

/**
 * НАСТОЯЩИЙ жест владельца: раскрыть «+» в конце полосы вкладок и щёлкнуть недавний файл с этим
 * путём. Прямой аналог прежнего «раскрыть список «Текущий файл» и щёлкнуть строку». Файл обязан
 * быть в недавних (его кладёт туда предзагрузка/прежний выбор — как и для старого списка); иначе
 * честный отказ с перечнем того, что в меню есть.
 */
export async function pickRecentFile(aPage: Page, aPath: string): Promise<void> {
  const menu = aPage.locator(".editor-tab-strip__menu")
  // Меню прошлого жеста может ещё закрываться (переход q-menu): ждём его исчезновения ДО клика по «+»,
  // иначе «+» сработал бы как закрытие, а локатор поймал бы старое меню. На момент самого жеста
  // это не влияет — ожидание стоит перед ним.
  await menu.first().waitFor({ state: "detached", timeout: 10_000 }).catch(() => undefined)
  await aPage.locator("[data-editor-tab-add]").first().click({ timeout: 15_000 })
  await menu.first().waitFor({ timeout: 15_000 })
  const recents = menu.locator("[data-editor-tab-recent]")
  const paths = await recents.evaluateAll((aEls) => aEls.map((aEl) => aEl.getAttribute("data-recent-path") ?? ""))
  const wanted = normalizeTabPath(aPath)
  const index = paths.findIndex((aItem) => normalizeTabPath(aItem) === wanted)
  if (index < 0) {
    throw new Error(`pickRecentFile: «${aPath}» нет среди недавних меню «+» (есть: ${JSON.stringify(paths)})`)
  }
  await recents.nth(index).click({ timeout: 15_000 })
}

/** Вкладки полосы глазами пользователя: [{path, name, active, playing, temporary}] по порядку. */
export interface EditorStripTab {
  readonly path: string
  readonly name: string
  readonly active: boolean
  readonly playing: boolean
  readonly temporary: boolean
}

export async function readEditorStrip(aPage: Page): Promise<EditorStripTab[]> {
  return await aPage.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-editor-tab-strip] [data-editor-tab]")].map((aEl) => ({
      path: aEl.getAttribute("data-tab-path") ?? "",
      name: (aEl.querySelector(".editor-tab-strip__name")?.textContent ?? "").trim(),
      active: aEl.getAttribute("data-tab-active") === "true",
      playing: aEl.getAttribute("data-tab-playing") === "true",
      temporary: aEl.getAttribute("data-tab-temporary") === "true",
    })))
}

/**
 * НАСТОЯЩИЙ жест: щелчок по вкладке полосы с этим путём (сравнение без регистра и направления слэшей).
 * Индексом, а не CSS-селектором по `data-tab-path`: обратные слэши Windows-пути ломают селектор.
 */
export async function clickEditorTab(aPage: Page, aPath: string): Promise<void> {
  const tabs = aPage.locator("[data-editor-tab-strip] [data-editor-tab]")
  const paths = await tabs.evaluateAll((aEls) => aEls.map((aEl) => aEl.getAttribute("data-tab-path") ?? ""))
  const index = paths.findIndex((aItem) => normalizeTabPath(aItem) === normalizeTabPath(aPath))
  if (index < 0) throw new Error(`clickEditorTab: вкладки «${aPath}» в полосе нет (есть: ${JSON.stringify(paths)})`)
  await tabs.nth(index).locator(".editor-tab-strip__name").first().click({ timeout: 15_000 })
}

/** Полоса одной строкой — ТОЛЬКО для контрольных строк вывода, вердикта она не выносит. */
export async function describeEditorStrip(aPage: Page): Promise<string> {
  const tabs = await readEditorStrip(aPage)
  if (tabs.length === 0) return "вкладки: (нет)"
  const names = tabs.map((aTab) =>
    `${aTab.name}${aTab.temporary ? "~" : ""}${aTab.playing ? "♪" : ""}`).join(", ")
  const active = tabs.find((aTab) => aTab.active)
  return `вкладки: ${names}; активна: ${active === undefined ? "(нет)" : active.name}`
}

/**
 * Бывшая надпись «Текущий файл» = ВЫБОР ПОЛЬЗОВАТЕЛЯ (audio.selectedPath), а не «что активно в полосе»:
 * временная вкладка файла, играющего по запуску ДРУГОГО окна, активна в полосе, только пока выбора нет
 * (ET3.4: снимок сервера выбранную вкладку не перебивает), и выбором не является. null — выбора нет.
 */
export async function readSelectedPath(aPage: Page): Promise<string | null> {
  return await aPage.evaluate(() => {
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, { selectedPath?: string | null }> } } } } }
      | null
    return root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")?.selectedPath ?? null
  })
}

/**
 * Прежняя надпись «Текущий файл» по смыслу: имя ВЫБРАННОГО пользователем файла (basename от
 * audio.selectedPath) или «файл не выбран». Читается из стора, не из полосы (см. readSelectedPath).
 */
export async function selectedFileLabel(aPage: Page): Promise<string> {
  const selected = await readSelectedPath(aPage)
  if (selected === null || selected === "") return "файл не выбран"
  return selected.split(/[\\/]/u).pop() ?? selected
}
