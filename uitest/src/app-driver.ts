// Общее для слоёв 1 и 2: открыть приложение и предзагрузить фикстуру тем же действием стора,
// каким пользуется диалог открытия (selectExternalPath, FB3.2). Доступ к Pinia — через публичный
// $pinia прод-сборки (корень приложения Quasar — #q-app).
//
// ADB1.1 (app-driver-preload-barrier): инструментация БЕЗ изменения поведения — потолки (15 с на
// подъём стора, 15 с на выбор файла) и throw при провале те же, что и раньше. Добавлены только
// замеры стадий (печатаются каждым прогоном) и состояние страницы при провале. Зачем: 30.08 стенд
// T-16 упал «no-#q-app» без вердикта, и по одному слову было не понять даже, ТА ли страница была
// открыта — а корень #q-app статичен в index.html, так что 15 с без корня означают не медленный
// бандл, а не ту страницу. Диагноз ставится замерами, форма починки — после них (ADB-D1).
import type { Page } from "playwright"

/** Итог evaluate: вердикт + замеры стадий подъёма + состояние страницы (для провала). */
interface PreloadReport {
  readonly result: string
  /** мс от старта до появления стадии; null — стадия так и не наступила. */
  readonly stages: {
    readonly rootMs: number | null
    readonly appMs: number | null
    readonly storeMs: number | null
    readonly fileMs: number | null
  }
  readonly page: { readonly readyState: string; readonly href: string; readonly bodyHead: string }
}

export async function preloadFixture(aPage: Page, aFixturePath: string): Promise<void> {
  const report = await aPage.evaluate(async (aPath): Promise<PreloadReport> => {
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
    const storeDeadline = Date.now() + 15_000
    while (store === undefined && Date.now() < storeDeadline) {
      store = getStore()
      if (store === undefined) {
        await sleep(200)
      }
    }
    if (store === undefined) {
      const appRoot = document.querySelector("#q-app") as { __vue_app__?: unknown } | null
      const result = appRoot === null ? "no-#q-app" : appRoot.__vue_app__ === undefined ? "no-vue-app" : "no-store"
      return { result, stages, page: pageState() }
    }
    store.selectExternalPath(aPath, "gnaural")
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      if (store.displayFilePath === aPath) {
        stages.fileMs = Date.now() - startedAt
        return { result: "ok", stages, page: pageState() }
      }
      await sleep(200)
    }
    return { result: `timeout (displayFilePath=${store.displayFilePath})`, stages, page: pageState() }
  }, aFixturePath)
  const s = report.stages
  const show = (aMs: number | null): string => (aMs === null ? "НЕТ" : `${aMs}мс`)
  const timings = `корень ${show(s.rootMs)}, приложение ${show(s.appMs)}, стор ${show(s.storeMs)}, файл ${show(s.fileMs)}`
  if (report.result !== "ok") {
    throw new Error(
      `предзагрузка фикстуры не удалась: ${report.result}; стадии: ${timings}; ` +
        `страница: readyState=${report.page.readyState} href=${report.page.href} body[0..200]=${JSON.stringify(report.page.bodyHead)}`,
    )
  }
  console.log(`  · подъём приложения: ${timings}`)
}
