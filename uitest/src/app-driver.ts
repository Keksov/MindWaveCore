// Общее для слоёв 1 и 2: открыть приложение и предзагрузить фикстуру тем же действием стора,
// каким пользуется диалог открытия (selectExternalPath, FB3.2). Доступ к Pinia — через публичный
// $pinia прод-сборки (корень приложения Quasar — #q-app).
import type { Page } from "playwright"

export async function preloadFixture(aPage: Page, aFixturePath: string): Promise<void> {
  const result = await aPage.evaluate(async (aPath) => {
    type AudioStore = { selectExternalPath(aP: string, aKind: string): void; displayFilePath: string | null }
    const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
    const getStore = (): AudioStore | undefined => {
      const appRoot = document.querySelector("#q-app") as { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, AudioStore> } } } } } | null
      return appRoot?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio")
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
      return appRoot === null ? "no-#q-app" : appRoot.__vue_app__ === undefined ? "no-vue-app" : "no-store"
    }
    store.selectExternalPath(aPath, "gnaural")
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      if (store.displayFilePath === aPath) {
        return "ok"
      }
      await sleep(200)
    }
    return `timeout (displayFilePath=${store.displayFilePath})`
  }, aFixturePath)
  if (result !== "ok") {
    throw new Error(`предзагрузка фикстуры не удалась: ${result}`)
  }
}
