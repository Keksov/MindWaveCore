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
import { viewKeyPrefix } from "./hosts.ts"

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
  await context.addInitScript((aKeyPrefix: string) => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 200, w: 820, h: 760 },
      "track-history": { x: 870, y: 200, w: 420, h: 420 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-mode`, "floating")
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-float`, JSON.stringify(rect))
    }
  }, viewKeyPrefix())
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
  // Свидетель круга — журнал: он ведётся в ГЛАВНОМ окне, а показан (TD-D5r2) в окне редактора, так
  // что новая строка там доказывает сразу обе половины пути.
  const historyRows = child.locator(".track-history-remote .undo-journal-panel__list .q-item")
  const rowsBefore = await historyRows.count()
  const original = await childBase.inputValue()
  const edited = String(Number(original) + 41)
  await childBase.fill(edited)
  await childBase.press("Enter")
  const rowsAfter = await pollUntil(child, async () => await historyRows.count(), (aN) => aN > rowsBefore, 12_000)
  check(
    "правка из ребёнка попала в журнал главного окна и вернулась строкой (круг замкнулся)",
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
  // CP4.4: в полном прогоне R-2026-09-07 клик ждал «visible, enabled and stable» все 30 с и упал —
  // поле в детач-окне под нагрузкой не стабилизируется вовремя; в изоляции 2/2 зелёных. Нужен
  // только фокус для хоткея, поэтому короткий обычный клик и принудительный запасной.
  try {
    await childName.click({ timeout: 10_000 })
  } catch {
    await childName.click({ force: true })
  }
  await child.keyboard.press("ControlOrMeta+y")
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
  await child.keyboard.press("ControlOrMeta+a")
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

  // --- 5. «История трека» едет за редактором (TD-D5r2) --------------------------------------------
  // Владелец на приёмке TD3.5: «должна была открыться в том же окне, что и редактор».
  const historyInMain = main.locator(".track-history-dialog__body")
  const historyInChild = child.locator(".track-history-remote")
  await historyInChild.waitFor({ timeout: 10_000 })
  check("спутник истории открыт В ОКНЕ РЕДАКТОРА (TD-D5r2)", (await historyInChild.count()) === 1)
  check("в главном окне его при этом НЕТ", (await historyInMain.count()) === 0)
  // Он там именно панель, а не врезка: у него свой титлбар и своя ячейка дока (TD-D9).
  const historyCell = child.locator('[data-panel-cell="track-history"]')
  const editorCell = child.locator('[data-panel-cell="track-editor"]')
  check("в дочернем окне это ЯЧЕЙКА ДОКА со своим хромом", (await historyCell.count()) === 1
    && (await historyCell.locator(".panel-window__titlebar").count()) === 1)
  check("редактор в том же окне — тоже ячейка дока", (await editorCell.count()) === 1)
  check("между ними стандартный сплиттер", (await child.locator(".panel-dock__splitter").count()) >= 1)
  // TD-D7: шаги журнала лежат в ГЛУБОКО реактивной модели, поэтому на провод они идут только
  // очищенными; если бы этого не делали, DataCloneError упал бы в catch отправителя и список тут
  // остался бы пустым молча.
  check(
    "строки журнала доехали снапшотом (правки этой сессии видны в ребёнке)",
    (await historyInChild.locator(".undo-journal-panel__list .q-item").count()) > 0,
    `${await historyInChild.locator(".undo-journal-panel__list .q-item").count()} строк`,
  )

  // Док внутри дочернего окна: перевешиваем историю минимапой вправо — и она встаёт сбоку.
  const historyRectBefore = await historyCell.boundingBox()
  const editorRectBefore = await editorCell.boundingBox()
  check(
    "исходно история ПОД редактором",
    historyRectBefore !== null && editorRectBefore !== null && historyRectBefore.y > editorRectBefore.y,
    `y ${Math.round(historyRectBefore?.y ?? -1)} > ${Math.round(editorRectBefore?.y ?? -1)}`,
  )
  await historyCell.locator(".panel-window__dock-menu-btn").click()
  await child.locator(".q-menu .panel-minimap").waitFor({ timeout: 5000 })
  check(
    "в дочернем окне «Отдельное окно» из меню убрано (окно уже отдельное)",
    (await child.locator('.q-menu .q-item:has-text("Отдельное окно")').count()) === 0,
  )
  await child.locator(".q-menu .panel-minimap__edge--right").click()
  await child.waitForTimeout(600)
  const historyRectAfter = await historyCell.boundingBox()
  const editorRectAfter = await editorCell.boundingBox()
  check(
    "штатный минимап перевесил историю ВПРАВО от редактора",
    historyRectAfter !== null && editorRectAfter !== null
      && historyRectAfter.x > editorRectAfter.x
      && Math.abs(historyRectAfter.y - editorRectAfter.y) < 40,
    `x ${Math.round(historyRectAfter?.x ?? -1)} > ${Math.round(editorRectAfter?.x ?? -1)}`,
  )
  // Раскладка ГЛАВНОГО окна от этого не поехала (TD-D9: у ребёнка свой ключ).
  const mainLayoutKeys = await main.evaluate((aKeyPrefix: string) => ({
    main: localStorage.getItem(`${aKeyPrefix}panel-layout`),
    child: localStorage.getItem(`${aKeyPrefix}panel-layout@track-editor`),
  }), viewKeyPrefix())
  check(
    "у дочернего окна СВОЙ ключ раскладки, главный не тронут",
    mainLayoutKeys.child !== null && (mainLayoutKeys.child ?? "").includes("track-history")
      && !(mainLayoutKeys.main ?? "").includes("track-history"),
  )

  // Кнопка истории в редакторе гасит и зажигает спутника — теперь в СВОЁМ окне.
  await childHistoryBtn.click()
  await child.waitForTimeout(800)
  check("кнопка истории погасила спутника в окне редактора", (await historyInChild.count()) === 0)
  check("и в главном окне он тоже не появился", (await historyInMain.count()) === 0)
  await childHistoryBtn.click()
  await historyInChild.waitFor({ timeout: 8000 })
  check("повторный клик вернул его в окно редактора", (await historyInChild.count()) === 1)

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
  // TD-D5r2: спутник возвращается ВМЕСТЕ с редактором — снова панелью дока главного окна.
  check(
    "«История трека» вернулась в главное окно вместе с редактором",
    (await main.locator(".track-history-dialog__body").count()) === 1,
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
