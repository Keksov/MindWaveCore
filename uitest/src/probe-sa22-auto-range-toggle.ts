// spectrum-auto-range SA2.2 — приёмочная проба тумблера «Авто-диапазон Y» в собранном приложении.
//
// Что доказывается (реальными жестами, по кругу — как probe-track-editor-detach):
//   1. У спектр-саб-лейна в его «Параметрах» появился тумблер «Авто-диапазон Y» с подписью
//      вычисленных границ (SA-D5/SA-D2 rev).
//   2. Тумблер работает в ГЛАВНОМ окне: off пишет spectrumAutoRange:false в сохранённый лейн,
//      on ВОЗВРАЩАЕТ отсутствие ключа (трисостояние, PR-D13 — дефолт не досеивается).
//   3. Тумблер работает в ОТКРЕПЛЁННОМ окне (R6: контракт моста, а не fallthrough): жест ребёнка
//      меняет сохранённый лейн главного окна, и новый снапшот возвращается в ребёнка.
//   4. В настройках ОБЩЕГО стека тумблера НЕТ (гейт присутствием snapshot.autoRange — фаза 4).
//
// Запуск: node src/probe-sa22-auto-range-toggle.ts   (раннер node, не bun; нужен свежий build)
import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { viewKey } from "./hosts.ts"
import { openLaneFormAt } from "./lane-form-kit.ts"

const checks: Array<{ name: string; ok: boolean; detail: string }> = []
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  checks.push({ name: aName, ok: aOk, detail: aDetail })
  console.log(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail !== "" ? ` — ${aDetail}` : ""}`)
}

const pollUntil = async <T>(
  aPage: Page,
  aRead: () => Promise<T>,
  aMatches: (aValue: T) => boolean,
  aTimeoutMs = 8000,
): Promise<T> => {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const value = await aRead()
    if (aMatches(value) || Date.now() >= deadline) return value
    await aPage.waitForTimeout(150)
  }
}

// Флаг лейна из сохранённого снапшота (localStorage — синхронное зеркало проектной секции).
// Раскладка берётся ПО ФАЙЛУ фикстуры: в карте лежит и стартовый noname (Gnauralcity пишет его раскладку при старте,
// сверено 2026-11-12 и на сборке до lane-panel), и «первый файл карты» был noname — проба читала не тот документ.
let fixtureName = ""
const storedAutoFlag = async (aPage: Page): Promise<string> =>
  await aPage.evaluate(([aKey, aFile]) => {
    const raw = localStorage.getItem(aKey)
    if (raw === null) return "no-store"
    const all = JSON.parse(raw) as Record<string, Array<Record<string, unknown>>>
    const key = Object.keys(all).find((k) => k.split("\\").join("/").toLowerCase().endsWith("/" + aFile.toLowerCase()))
    if (key === undefined) return "no-file"
    const lane = (all[key] ?? [])[0]
    if (lane === undefined) return "no-lane"
    return "spectrumAutoRange" in lane ? String(lane["spectrumAutoRange"]) : "absent"
  }, [viewKey("gtrack-lanes"), fixtureName] as const)

const sandbox = await startSandboxServer({})
const browser = await chromium.launch({ headless: true })
const errors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  const watch = (aPage: Page, aTag: string): void => {
    aPage.on("pageerror", (aError) => errors.push(`[${aTag}] pageerror: ${String(aError)}`))
  }
  const main = await context.newPage()
  watch(main, "main")
  await main.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await main.waitForTimeout(1000)
  const fixture = sandbox.fixturePaths[0]
  fixtureName = (fixture ?? "").split("\\").join("/").split("/").pop() ?? ""
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await preloadFixture(main, fixture)
  await main.waitForTimeout(1500)

  // --- 0. Предпосылка (CP4.4, F-0058/CP-D2): авто-диапазон считается ТОЛЬКО по незамьюченным
  // голосам лейна (laneAutoRanges → autoSpectrumRange(…, isVoiceMuted)). На посевном входе корпуса
  // единственный голос дефолтной дорожки Forest замьючен проектом (владелец: voiceState «как есть»),
  // и подпись «авто» законно пуста. Раньше проба наследовала чужую раскладку с незамьюченными
  // голосами; теперь предпосылку ставит сама — размьючивает дорожку кнопкой её бара, а откат
  // корпуса возвращает mute вместе с персистом.
  {
    const header = main.locator(".tracks-panel__gtrack-header").first()
    const muteBtn = header.locator('.tracks-panel__gtrack-header-act:has(i:text-is("volume_off"))')
    if ((await muteBtn.count()) > 0) {
      await muteBtn.first().click({ timeout: 10_000 })
      await header.locator('.tracks-panel__gtrack-header-act:has(i:text-is("volume_up"))').first().waitFor({ timeout: 10_000 })
      await main.waitForTimeout(500)
      console.log("  · дорожка была замьючена проектом — размьючена для предпосылки авто-диапазона")
    }
  }

  // --- 1. Спектр-саб-лейн + его «Параметры» ------------------------------------------------------
  await openLaneFormAt(main, 0)
  await main.locator("[data-lane-panel]").waitFor({ timeout: 10_000 })
  await main.waitForTimeout(500) // дать меню доехать (анимация Quasar — иначе клик ждёт «stable» вечно)
  const spectrumChip = main.locator("[data-lane-panel] .lane-view__chip", { hasText: "Спектр" }).first()
  try {
    await spectrumChip.click({ timeout: 5000 })
  } catch {
    await spectrumChip.click({ timeout: 10_000, force: true })
  }
  await main.keyboard.press("Escape")
  const sublane = main.locator(".tracks-panel__sublane .spectrogram-view, .tracks-panel__sublane canvas")
  await sublane.first().waitFor({ timeout: 15_000 })

  // SA3.1 (SA-D7 «только вверх»): голоса фикстуры высокие — их минимальная частота укладывается в
  // >=N бинов уже при глобальном окне, так что включение спектра НЕ должно посеять авто-окно.
  const windowSeedStore = await main.evaluate((aKey) => {
    const raw = localStorage.getItem(aKey)
    if (raw === null) return "absent"
    const all = JSON.parse(raw) as Record<string, Record<string, unknown>>
    const nonEmpty = Object.values(all).filter((m) => Object.keys(m ?? {}).length > 0)
    return nonEmpty.length === 0 ? "empty" : JSON.stringify(nonEmpty)
  }, viewKey("gtrack-lane-spectrum-window"))
  check(
    "высокое расписание не сеет авто-окно (SA3.1: слот laneSpectrumWindow пуст)",
    windowSeedStore === "absent" || windowSeedStore === "empty",
    windowSeedStore,
  )

  // F-0063: клик по шестерёнке ждёт УСЛОВИЕ, а не срок. Пока лейну готовят спектр, оверлей
  // `.spectrogram-view__loading` (inset:0, и у него НЕТ pointer-events:none — в отличие от углового
  // `__fetching`) перехватывает указатель. Размьючивание выше — предпосылка самой пробы — обесценивает
  // ДВА рендера: микс и соло-рендер голоса лейна, по которому считается спектр. На холодном кэше
  // приложение честно считает их подряд (измерено 2026-09-09: 6.4 с + ~6 с), и голого срока 10 с не
  // хватало: тест краснел ровно тогда, когда кэш корпуса остывал, и зеленел от собственного прошлого
  // прогона, согревшего кэш (ночной прогон night-2026-09-09-16-36-00, повтор на остуженных рендерах).
  const sublanePreparing = main.locator(".tracks-panel__sublane .spectrogram-view__loading")
  const prepStart = Date.now()
  const prepLeft = await pollUntil(main, async () => await sublanePreparing.count(), (n) => n === 0, 60_000)
  console.log(`  · подготовка спектра саб-лейна ушла за ${Date.now() - prepStart} мс (оверлеев осталось: ${prepLeft})`)
  const sublaneGear = main.locator('.tracks-panel__sublane button:has(i:text-is("settings"))').first()
  await sublaneGear.click({ timeout: 30_000 })
  const panel = main.locator(".panel-window:has(.spectrum-overrides)")
  await panel.waitFor({ timeout: 15_000 })
  const toggle = panel.locator('.q-toggle:has-text("Авто-диапазон Y")')
  check("тумблер «Авто-диапазон Y» есть в параметрах саб-лейна", (await toggle.count()) === 1)
  // CP4.4 (F-0058/CP-D2): подпись рождается из вычисленного авто-диапазона, а он приходит асинхронно
  // из спектра саб-лейна. На дрейфовавшем корпусе кэш был тёплым и подпись стояла к моменту чтения;
  // на посевном входе (дефолтная раскладка, холодный спектр Forest на 1500 с) читать сразу — читать
  // пустоту. Ждём условие, а не паузу; время ожидания печатается.
  const captionLocator = panel.locator(".spectrum-overrides__auto-caption")
  const captionWaitStart = Date.now()
  await captionLocator.filter({ hasText: /Гц$/u }).first().waitFor({ timeout: 30_000 }).catch(() => undefined)
  const caption = (await captionLocator.innerText().catch(() => "")).trim()
  console.log(`  · подпись «авто» появилась через ${Date.now() - captionWaitStart} мс: «${caption}»`)
  check("подпись «авто» показывает вычисленные границы (…Гц)", /Гц$/u.test(caption), caption)

  // --- 2. Круг в главном окне: off -> false, on -> ключ исчезает (PR-D13) -------------------------
  check("до жеста флаг в сохранённом лейне ОТСУТСТВУЕТ (дефолт ON без досева)", (await storedAutoFlag(main)) === "absent")
  await toggle.click()
  const offFlag = await pollUntil(main, () => storedAutoFlag(main), (v) => v === "false")
  check("выключение записало spectrumAutoRange:false", offFlag === "false", offFlag)
  await toggle.click()
  const onFlag = await pollUntil(main, () => storedAutoFlag(main), (v) => v === "absent")
  check("включение ВЕРНУЛО отсутствие ключа (трисостояние, ничего не досеяно)", onFlag === "absent", onFlag)

  // --- 3. Открепление: жест ребёнка -> главный writer -> снапшот назад ----------------------------
  await panel.locator(".panel-window__dock-menu-btn").click()
  const detachItem = main.locator('.q-menu .q-item:has-text("Отдельное окно")')
  await detachItem.waitFor({ timeout: 5000 })
  const [child] = await Promise.all([context.waitForEvent("page"), detachItem.click()])
  watch(child, "child")
  await child.waitForLoadState()
  check("дочернее окно на /panel/lane-spectrum-settings", child.url().includes("/panel/lane-spectrum-settings"), child.url())
  const childToggle = child.locator('.q-toggle:has-text("Авто-диапазон Y")')
  await childToggle.waitFor({ timeout: 15_000 })
  check("тумблер отрисован в откреплённом окне", (await childToggle.count()) === 1)
  await childToggle.click()
  const childOff = await pollUntil(main, () => storedAutoFlag(main), (v) => v === "false")
  check("жест ребёнка дошёл до главного окна (spectrumAutoRange:false)", childOff === "false", childOff)
  const childAria = await pollUntil(
    child,
    async () => (await childToggle.getAttribute("aria-checked")) ?? "?",
    (v) => v === "false",
  )
  check("новый снапшот вернулся в ребёнка (aria-checked=false — круг замкнулся)", childAria === "false", childAria)
  await childToggle.click()
  const childOn = await pollUntil(main, () => storedAutoFlag(main), (v) => v === "absent")
  check("обратное включение из ребёнка тоже прошло мостом", childOn === "absent", childOn)
  await child.close()

  // --- 4. Общий стек (SA4.1, фаза 4 разгейчена): тумблер ЕСТЬ и пишет глобальную настройку --------
  // Шестерёнка общего спектр-стека сидит в шапке с data-focus-stop="overall:spectrum"
  // (заголовок «Общий спектр») — лейновые шестерёнки живут в шапках лейнов и открывают другое.
  const clicked = await main.evaluate(() => {
    const header = document.querySelector<HTMLElement>('[data-focus-stop="overall:spectrum"]')
    const gear = header?.querySelector<HTMLElement>("button.tracks-panel__gtrack-header-gear") ?? null
    if (gear === null) return false
    gear.click()
    return true
  })
  check("шестерёнка общего спектр-стека найдена и нажата", clicked)
  const overallPanel = main.locator(".panel-window:has(.spectrum-settings-dialog__body)")
  await overallPanel.waitFor({ timeout: 15_000 })
  const overallToggle = overallPanel.locator('.q-toggle:has-text("Авто-диапазон Y")').first()
  const overallToggles = await overallPanel.locator('.q-toggle:has-text("Авто-диапазон Y")').count()
  check("в настройках ОБЩЕГО стека тумблер «Авто-диапазон Y» появился (SA4.1)", overallToggles === 1, `найдено: ${overallToggles}`)
  const overallFlag = async (): Promise<string> =>
    await main.evaluate((aKey) => localStorage.getItem(aKey) ?? "absent", viewKey("overall-spectrum-auto-range"))
  check("до жеста глобальная настройка не записана (дефолт ON)", (await overallFlag()) === "absent")
  await overallToggle.click()
  const offOverall = await pollUntil(main, overallFlag, (v) => v === "false")
  check("выключение записало глобальную editor-настройку false", offOverall === "false", offOverall)
  await overallToggle.click()
  const onOverall = await pollUntil(main, overallFlag, (v) => v === "true")
  check("включение записало true (глобальная настройка, зеркало pointDragMode)", onOverall === "true", onOverall)

  // owner на SA4.2 (2026-09-03): при выключенном «Применить к обоим каналам» авто к одному каналу
  // не применяется по тех. причинам — тумблер «Авто-диапазон Y» обязан ГАСНУТЬ.
  const autoToggleDisabled = async (): Promise<boolean> =>
    ((await overallToggle.getAttribute("aria-disabled")) ?? "") === "true"
  check("при включённой связке тумблер авто активен", !(await autoToggleDisabled()))
  const linkToggle = overallPanel.locator('.q-toggle:has-text("Применить к обоим каналам")').first()
  await linkToggle.click()
  const disabledAfter = await pollUntil(main, autoToggleDisabled, (v) => v)
  check("связка каналов выключена -> тумблер авто ЗАБЛОКИРОВАН", disabledAfter)
  await linkToggle.click()
  const enabledBack = await pollUntil(main, autoToggleDisabled, (v) => !v)
  check("связка возвращена -> тумблер авто снова активен", !enabledBack)
} finally {
  await browser.close()
  await sandbox.stop()
}

const failed = checks.filter((c) => !c.ok)
if (errors.length > 0) console.log(`ошибки страниц:\n${errors.join("\n")}`)
console.log(`итог: ${checks.length - failed.length}/${checks.length} прошло`)
process.exit(failed.length > 0 || errors.length > 0 ? 1 : 0)
