// track-editor-detach TD3.3/TD3.4: «Редактор трека» в ОТДЕЛЬНОМ окне — приёмочная проба на двух
// настоящих окнах собранного приложения.
//
// Главное, что здесь доказывается, — что в дочернем окне нет своего состояния (PW-D11): оно рисует
// снапшот, присланный главным окном, и каждый жест возвращает туда одним action. Поэтому почти
// каждая проверка построена как КРУГ: жест в ребёнке → применение в главном окне → новый снапшот →
// видимое изменение обратно в ребёнке (или в главном окне — там, где ему и место, как «История
// трека», TD-D5). Значение, набранное в поле ребёнка, само по себе не значит ничего: оно осталось
// бы в DOM и при полностью оборванном мосте.
//
// Отдельно проверяется XML-люк (TD-D3) — единственный асинхронный запрос-ответ: читать документ и
// звать `gnaural --validate-strict` может только главное окно, ребёнок спрашивает по мосту.
//
// Запуск: node src/probe-track-editor-detach.ts   (раннер node, не bun)
import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const checks: Array<{ name: string; ok: boolean; detail: string }> = []
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  checks.push({ name: aName, ok: aOk, detail: aDetail })
  console.log(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail !== "" ? ` — ${aDetail}` : ""}`)
}
const skip = (aName: string, aWhy: string): void => {
  console.log(`ПРОПУЩЕНО ${aName} — ${aWhy}`)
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
    if (aMatches(value) || Date.now() >= deadline) {
      return value
    }
    await aPage.waitForTimeout(150)
  }
}

const sandbox = await startSandboxServer({})
const browser = await chromium.launch({ headless: true })
const errors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  await context.addInitScript(() => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 200, w: 820, h: 760 },
      "track-history": { x: 870, y: 200, w: 420, h: 420 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`mindwave-panel-${panelId}-mode`, "floating")
      localStorage.setItem(`mindwave-panel-${panelId}-float`, JSON.stringify(rect))
    }
  })
  const watch = (aPage: Page, aTag: string): void => {
    aPage.on("pageerror", (aError) => errors.push(`[${aTag}] pageerror: ${String(aError)}`))
    aPage.on("console", (aMessage) => {
      if (aMessage.type() === "error" && !aMessage.text().startsWith("Failed to load resource")) {
        errors.push(`[${aTag}] console.error: ${aMessage.text()}`)
      }
    })
  }

  const main = await context.newPage()
  watch(main, "main")
  await main.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await main.waitForTimeout(1000)
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) {
    throw new Error("нет фикстур в песочнице")
  }
  await preloadFixture(main, fixture)
  await main.waitForTimeout(1500)

  const editIcons = main.locator('button:has(i:text-is("edit_note"))')
  await editIcons.first().click({ timeout: 5000 })
  await main.locator(".track-editor-view").waitFor({ timeout: 10_000 })
  const laneCount = await editIcons.count()

  // --- 1. Детач ----------------------------------------------------------------------------------
  const editorWin = main.locator(".panel-window:has(.track-editor-view)")
  await editorWin.locator(".panel-window__dock-menu-btn").click()
  await main.locator(".q-menu .panel-minimap").waitFor({ timeout: 5000 })
  const detachItem = main.locator('.q-menu .q-item:has-text("Отдельное окно")')
  check("пункт «Отдельное окно» появился в меню панели (TD-D2: detach включён)", (await detachItem.count()) === 1)
  const [child] = await Promise.all([context.waitForEvent("page"), detachItem.click()])
  watch(child, "child")
  await child.waitForLoadState()
  await main.waitForTimeout(800)
  check("дочернее окно открылось на /panel/track-editor", child.url().includes("/panel/track-editor"), child.url())

  const childView = child.locator(".track-editor-view")
  await childView.waitFor({ timeout: 15_000 })
  check("в главном окне содержимое редактора размонтировано", (await main.locator(".track-editor-view").count()) === 0)
  const childMeta = await pollUntil(
    child,
    async () => (await childView.locator(".track-editor-view__meta").innerText().catch(() => "")).replace(/\s+/gu, " ").trim(),
    (aText) => aText.includes("uitest voice"),
    15_000,
  )
  check("ребёнок отрисовал ПРИСЛАННЫЙ снапшот (голоса и длительность)", childMeta.includes("uitest voice"), childMeta)
  const childTitle = await child.title()
  check("подпись дочернего окна — динамический заголовок панели (VS2.8)", childTitle.includes("uitest voice"), childTitle)

  const childBody = childView.locator(".track-editor-view__voice-body").first()
  if (!(await childBody.isVisible().catch(() => false))) {
    await childView.locator(".q-expansion-item").first().locator(".q-item").first().click()
    await child.waitForTimeout(400)
  }
  await childBody.waitFor({ timeout: 5000 })
  const childName = childBody.locator("input").first()
  const childBase = childView.locator('td[data-step-field="baseFreq"][data-step-row] input').first()
  const childUndo = childView.locator(".track-editor-view__actions button").nth(0)
  const childHistoryBtn = childView.locator(".track-editor-view__actions button").nth(2)
  await childBase.waitFor({ timeout: 10_000 })

  // --- 2. Круг: правка таблицы из ребёнка -> модель главного окна -> снапшот обратно ---------------
  const historyRows = main.locator(".track-history-dialog__body .undo-journal-panel__list .q-item")
  const rowsBefore = await historyRows.count()
  const original = await childBase.inputValue()
  const edited = String(Number(original) + 41)
  await childBase.fill(edited)
  await childBase.press("Enter")
  const rowsAfter = await pollUntil(main, async () => await historyRows.count(), (aN) => aN > rowsBefore)
  check(
    "правка из ребёнка попала в журнал ГЛАВНОГО окна (действие применено там)",
    rowsAfter > rowsBefore,
    `строк истории ${rowsBefore} → ${rowsAfter}`,
  )
  // Отмена кнопкой ребёнка: значение может вернуться только присланным снапшотом — своей модели у
  // ребёнка нет, а в DOM у него лежит именно набранное число.
  await childUndo.click()
  const afterUndo = await pollUntil(child, async () => await childBase.inputValue(), (aV) => aV === original)
  check(
    "undo из ребёнка вернул значение (круг: action → главное окно → снапшот → ребёнок)",
    afterUndo === original,
    `${edited} → ${afterUndo}`,
  )
  // Хоткей в РЕАЛМЕ РЕБЁНКА (TD-D4: слушатель во View, поэтому он там же, где и вид).
  await childName.click()
  await child.keyboard.press("Control+y")
  const afterRedo = await pollUntil(child, async () => await childBase.inputValue(), (aV) => aV === edited)
  // Проверка не должна проходить сама собой: если undo не сработал, значение УЖЕ равно edited.
  check(
    "Ctrl+Y внутри дочернего окна вернул правку (хоткеи во View, TD-D4)",
    afterUndo === original && afterRedo === edited,
    `${afterUndo} → ${afterRedo}`,
  )

  // --- 3. XML-люк через bridge-RPC (TD-D3) --------------------------------------------------------
  await childBody.locator('button:has-text("XML голоса")').click({ timeout: 5000 })
  const xmlCard = child.locator(".track-editor-view__xml-card")
  await xmlCard.waitFor({ timeout: 10_000 })
  const cmContent = xmlCard.locator(".cm-content")
  const xmlText = await pollUntil(
    child,
    async () => (await cmContent.innerText().catch(() => "")).trim(),
    (aText) => aText.includes("<entry"),
    15_000,
  )
  check(
    "read-voice-xml: блок приехал из главного окна по мосту",
    xmlText.includes("<entry") && xmlText.includes("<description>"),
    `${xmlText.length} символов`,
  )
  const broken = xmlText.replace(/volume_left="[^"]*"/u, 'volume_left="3"')
  await cmContent.click()
  await child.keyboard.press("Control+a")
  await child.keyboard.insertText(broken)
  const markers = await pollUntil(
    child,
    async () => await xmlCard.locator(".cm-lint-marker-error, .cm-lintRange-error").count(),
    (aN) => aN > 0,
    15_000,
  )
  check("lint-voice-xml: вердикт Gnaural доехал до жёлоба дочернего окна", markers > 0, `${markers} маркеров`)
  await child.keyboard.press("Escape")
  await child.waitForTimeout(600)
  check("Escape под XML-диалогом закрыл диалог, а не окно", (await xmlCard.count()) === 0 && !child.isClosed())

  // --- 4. mute из ребёнка (TD-D6: путь voice-state патча главного окна) --------------------------
  const childMute = childBody.locator('.q-toggle:has-text("Без звука")')
  const muteBefore = await childMute.getAttribute("aria-checked")
  await childMute.click()
  const muteAfter = await pollUntil(
    child,
    async () => await childMute.getAttribute("aria-checked"),
    (aV) => aV !== muteBefore,
    12_000,
  )
  check("mute из ребёнка: круг через AudioPage и сервер замкнулся", muteAfter !== muteBefore, `${muteBefore} → ${muteAfter}`)

  // --- 5. «История трека» открывается в ГЛАВНОМ окне (TD-D5) --------------------------------------
  const historyBody = main.locator(".track-history-dialog__body")
  check("спутник истории виден в главном окне", (await historyBody.count()) === 1)
  await childHistoryBtn.click()
  await main.waitForTimeout(800)
  check("кнопка истории в ДОЧЕРНЕМ окне погасила спутника в ГЛАВНОМ (TD-D5)", (await historyBody.count()) === 0)
  check("спутник не открылся в дочернем окне", (await child.locator(".track-history-dialog__body").count()) === 0)
  await childHistoryBtn.click()
  await historyBody.waitFor({ timeout: 5000 })
  check("повторный клик из ребёнка снова открыл его в главном окне", (await historyBody.count()) === 1)

  // --- 6. Ретаргет на другой трек, пока панель отсоединена ---------------------------------------
  if (laneCount < 2) {
    skip("ретаргет при detached", `в фикстуре одна дорожка (${laneCount})`)
  } else {
    const before = childMeta
    await editIcons.nth(1).click({ timeout: 5000 })
    const retargeted = await pollUntil(
      child,
      async () => (await childView.locator(".track-editor-view__meta").innerText().catch(() => "")).replace(/\s+/gu, " ").trim(),
      (aText) => aText !== before,
      10_000,
    )
    check("клик по иконке другого трека перенацелил ОТСОЕДИНЁННУЮ панель", retargeted !== before, `${before} → ${retargeted}`)
    const retitled = await pollUntil(child, async () => await child.title(), (aT) => aT !== childTitle, 8000)
    check("подпись дочернего окна поехала за целью (VS2.8)", retitled !== childTitle, `${childTitle} → ${retitled}`)
    await editIcons.first().click({ timeout: 5000 })
    await child.waitForTimeout(600)
  }

  // --- 7. F5 главного окна: ребёнок переживает перезагрузку (PW-D2) ------------------------------
  await main.reload({ waitUntil: "load" })
  await main.waitForTimeout(3000)
  check("после F5 главного окна ребёнок жив (усыновлён заново)", !child.isClosed())
  check("после F5 второе дочернее окно не открылось", context.pages().filter((p) => p.url().includes("/panel/track-editor")).length === 1)
  await preloadFixture(main, fixture)
  await main.waitForTimeout(2000)
  const afterReload = await pollUntil(
    child,
    async () => (await childView.locator(".track-editor-view__meta").innerText().catch(() => "")).replace(/\s+/gu, " ").trim(),
    (aText) => aText.includes("uitest voice"),
    15_000,
  )
  check("после F5 снапшоты снова идут в ребёнка", afterReload.includes("uitest voice"), afterReload)

  // --- 8. Escape в ребёнке закрывает окно, панель возвращается в главное -------------------------
  const childBody2 = childView.locator(".track-editor-view__voice-body").first()
  if (!(await childBody2.isVisible().catch(() => false))) {
    await childView.locator(".q-expansion-item").first().locator(".q-item").first().click()
    await child.waitForTimeout(400)
  }
  await childBody2.locator("input").first().click()
  // Окно закрывается прямо во время нажатия — Playwright считает это ошибкой действия, поэтому
  // ждём событие закрытия и глотаем гонку самого press.
  await Promise.all([
    child.waitForEvent("close", { timeout: 10_000 }).catch(() => undefined),
    child.keyboard.press("Escape").catch(() => undefined),
  ])
  await main.waitForTimeout(3000) // дебаунс возврата 1000 мс (PW-D6) + рендер
  check("Escape в дочернем окне закрыл его", child.isClosed())
  check(
    "панель вернулась в главное окно (PW-D6)",
    (await main.locator(".track-editor-view").count()) === 1,
  )

  check("оба окна без ошибок за весь прогон", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const failed = checks.filter((c) => !c.ok)
console.log(`\nИтог: ${checks.length - failed.length}/${checks.length} проверок прошло`)
if (failed.length > 0) {
  process.exitCode = 1
}
