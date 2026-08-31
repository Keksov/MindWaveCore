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
import type { Page } from "playwright"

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
