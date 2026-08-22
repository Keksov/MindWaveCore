// Замечание владельца 2026-08-22 (предупреждение Vue в консоли):
//   «Extraneous non-props attributes (data-hotkey-surface) were passed to component but could not be
//    automatically inherited because component renders fragment or text or teleport root nodes.
//    at <PanelWindow …> at <TrackEditorDialog …>»
//
// TrackEditorDialog.vue:27 вешает data-hotkey-surface="track-editor" на <PanelWindow>, а тот
// рендерит <Teleport> корнем — атрибут в DOM не попадает вовсе. Комментарий TE4.6 над ним обещает:
// «Everything inside this panel belongs to the track editor». Редактор владеет тремя хоткеями
// (Ctrl+Z, Ctrl+Y, Escape), и классификация идёт через closest('[data-hotkey-surface]').
//
// Вопрос пробы: это ТОЛЬКО шум в консоли или ещё и потеря поведения на хроме панели?
//   [1] предупреждение вообще есть? (ловим console.warn)
//   [2] маркер есть в DOM у .panel-window? (обещание комментария)
//   [3] Escape с фокусом на титлбаре закрывает панель? (то, чем владеет редактор)
//   [4] контроль: Escape из поля редактора закрывает — так работает сегодня (T-34)
//
// Запуск: node src/probe-hotkey-surface-chrome.ts   (раннер node, не bun)
import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const say = (aText: string): void => console.log(aText)

const sandbox = await startSandboxServer({})
const browser = await chromium.launch({ headless: true })
const warns: string[] = []

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await page.addInitScript(() => {
    localStorage.setItem("mindwave-panel-track-editor-mode", "floating")
    localStorage.setItem("mindwave-panel-track-editor-float", JSON.stringify({ x: 20, y: 200, w: 820, h: 700 }))
  })
  page.on("console", (aMsg) => {
    if (aMsg.type() === "warning" && aMsg.text().includes("data-hotkey-surface")) warns.push(aMsg.text().slice(0, 120))
  })

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await preloadFixture(page, fixture)
  await page.waitForTimeout(1500)

  const openEditor = async (): Promise<void> => {
    await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 5000 })
    await page.locator(".track-editor-view").waitFor({ timeout: 10_000 })
    await page.waitForTimeout(500)
  }
  await openEditor()

  say(`[1] предупреждение Vue про data-hotkey-surface: ${warns.length > 0 ? `ЕСТЬ (${warns.length})` : "нет"}`)
  if (warns[0] !== undefined) say(`    ${warns[0]}…`)

  const panelWin = page.locator(".panel-window:has(.track-editor-view)")
  const onPanel = await panelWin.getAttribute("data-hotkey-surface")
  const onView = await page.locator(".track-editor-view").getAttribute("data-hotkey-surface")
  say(`[2] маркер в DOM: у .panel-window ${JSON.stringify(onPanel)}, у .track-editor-view ${JSON.stringify(onView)}`)

  // [3] Фокус на ХРОМЕ панели: кликаем по титлбару (у корня tabindex=0, pointerdown его фокусирует).
  await panelWin.locator(".panel-window__title").click()
  await page.waitForTimeout(300)
  const focused = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    return {
      cls: el?.className?.toString().slice(0, 60) ?? "(нет)",
      surface: el?.closest<HTMLElement>("[data-hotkey-surface]")?.dataset.hotkeySurface ?? null,
    }
  })
  say(`    фокус после клика по титлбару: ${focused.cls} | поверхность: ${JSON.stringify(focused.surface)}`)
  await page.keyboard.press("Escape")
  await page.waitForTimeout(700)
  const stillOpenAfterChrome = (await page.locator(".track-editor-view").count()) === 1
  say(`[3] Escape с фокусом на титлбаре: панель ${stillOpenAfterChrome ? "НЕ ЗАКРЫЛАСЬ" : "закрылась"}`)

  // [3b] ЖЕСТ ВЛАДЕЛЬЦА (2026-08-22: «Esc и сейчас работает, даже если кликнуть просто по
  // заголовку»): сперва поработать ВНУТРИ редактора, и только потом кликнуть по заголовку. Если
  // фокус при этом не уходит из содержимого, closest() по-прежнему находит маркер на View — и Esc
  // жив. Тогда оба наблюдения верны, а дефект условен: он проявляется, лишь когда фокус реально
  // переехал на хром.
  if (!stillOpenAfterChrome) await openEditor()
  await page.locator(".track-editor-view").waitFor({ timeout: 10_000 })
  const field = page.locator(".track-editor-view input").first()
  await field.waitFor({ timeout: 10_000 })
  await field.click()
  await page.waitForTimeout(200)
  const beforeTitle = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.tagName ?? "(нет)")
  await page.locator(".panel-window:has(.track-editor-view) .panel-window__title").click()
  await page.waitForTimeout(300)
  const afterTitle = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    return {
      tag: el?.tagName ?? "(нет)",
      cls: el?.className?.toString().slice(0, 40) ?? "",
      surface: el?.closest<HTMLElement>("[data-hotkey-surface]")?.dataset.hotkeySurface ?? null,
    }
  })
  say(`[3b] жест владельца — сперва поле редактора, потом клик по заголовку:`)
  say(`     фокус до клика: ${beforeTitle} -> после: ${afterTitle.tag} ${afterTitle.cls} | поверхность: ${JSON.stringify(afterTitle.surface)}`)
  await page.keyboard.press("Escape")
  await page.waitForTimeout(700)
  const closedOwnerGesture = (await page.locator(".track-editor-view").count()) === 0
  say(`     Escape: панель ${closedOwnerGesture ? "ЗАКРЫЛАСЬ (наблюдение владельца верно)" : "не закрылась"}`)

  // [4] Контроль: тот же Escape из поля самого редактора.
  if (!closedOwnerGesture) await openEditor()
  await page.locator(".track-editor-view input").first().click()
  await page.waitForTimeout(200)
  await page.keyboard.press("Escape")
  await page.waitForTimeout(700)
  const closedFromView = (await page.locator(".track-editor-view").count()) === 0
  say(`[4] контроль — Escape из поля редактора: панель ${closedFromView ? "закрылась" : "НЕ ЗАКРЫЛАСЬ"}`)
} finally {
  await browser.close()
  await sandbox.stop()
}
