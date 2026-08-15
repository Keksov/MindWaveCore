// track-editor-detach TD1.3: ВРАТА паритета «Редактора трека» в собранном приложении.
//
// Фаза 1 вынесла всё содержимое редактора из TrackEditorDialog в чистый TrackEditorView (снапшот +
// один action на жест) — рефакторинг обязан быть 1:1. Зелёный typecheck этого не доказывает: путь
// «жест → applier → живая модель → снапшот → перерисовка» проходит только в реальном приложении.
// Отсюда — настоящие жесты по каждому виду action, включая асинхронный XML-люк и хоткеи, которые
// по TD-D4 переехали в окно самого View.
//
// Что проверяется (in-window, до всякого detach):
//   1. Панель открывается по иконке трека; заголовок и мета-строки собраны из снапшота.
//   2. XML-люк: чтение блока голоса, живые линт-маркеры от `gnaural --validate-strict`,
//      Escape внутри диалога закрывает ДИАЛОГ и не трогает панель (guard 'panel').
//   3. Таблица точек: правка ячейки, затем Ctrl+Z/Ctrl+Y С ФОКУСОМ ВНУТРИ РЕДАКТОРА — то есть через
//      слушатель, который теперь живёт во View, и через маркер поверхности на его корне.
//   4. Переименование голоса доезжает до модели и возвращается в заголовок панели.
//   5. Моно и mute (mute идёт мимо модели, через voice-state патч AudioPage — TE-D4/TD-D6).
//   6. Кнопка «История трека» открывает и закрывает спутника.
//   7. Escape в поле редактора закрывает панель, спутник гаснет вместе с ней (TE-D3).
//
// Запуск: node src/probe-track-editor-parity.ts   (раннер node, не bun — chromium.launch под bun виснет)
import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const checks: Array<{ name: string; ok: boolean; detail: string }> = []
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  checks.push({ name: aName, ok: aOk, detail: aDetail })
  console.log(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail !== "" ? ` — ${aDetail}` : ""}`)
}

/** Перечитывает состояние до совпадения с ожиданием (правка едет на сервер и обратно), максимум 6с. */
const pollUntil = async <T>(
  aPage: Page,
  aRead: () => Promise<T>,
  aMatches: (aValue: T) => boolean,
  aTimeoutMs = 6000,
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
const pageErrors: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  // Редактор — плавающим окном в свободной зоне под тулбаром дорожек: задоченный он делит ширину с
  // дорожками, а таблице точек и XML-люку нужно место. Спутник истории — рядом, не перекрывая.
  await page.addInitScript(() => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 200, w: 820, h: 780 },
      "track-history": { x: 870, y: 200, w: 400, h: 420 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`mindwave-panel-${panelId}-mode`, "floating")
      localStorage.setItem(`mindwave-panel-${panelId}-float`, JSON.stringify(rect))
    }
  })
  page.on("pageerror", (aError) => pageErrors.push(`pageerror: ${String(aError)}`))
  page.on("console", (aMessage) => {
    if (aMessage.type() === "error" && !aMessage.text().startsWith("Failed to load resource")) {
      pageErrors.push(`console.error: ${aMessage.text()}`)
    }
  })

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) {
    throw new Error("нет фикстур в песочнице")
  }
  await preloadFixture(page, fixture)
  await page.waitForTimeout(1500)

  // --- 1. Открытие и мета -----------------------------------------------------------------------
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 5000 })
  const view = page.locator(".track-editor-view")
  await view.waitFor({ timeout: 10_000 })
  const panelWin = page.locator(".panel-window:has(.track-editor-view)")
  const panelTitle = panelWin.locator(".panel-window__title")

  check("панель редактора открылась, содержимое смонтировано", (await view.count()) === 1)
  check(
    "корень View несёт маркер поверхности хоткеев",
    (await view.getAttribute("data-hotkey-surface")) === "track-editor",
  )
  const titleText = (await panelTitle.textContent())?.trim() ?? ""
  check(
    "заголовок собран из снапшота: «Редактор трека: <голоса>»",
    titleText.startsWith("Редактор трека:") && titleText.includes("uitest voice"),
    titleText,
  )
  const metaText = (await view.locator(".track-editor-view__meta").innerText()).replace(/\s+/gu, " ").trim()
  check(
    "мета-строки: голоса и длительность m:ss",
    metaText.includes("Голоса:") && metaText.includes("Длительность:") && /\d+:\d{2}/u.test(metaText),
    metaText,
  )

  // Голосовой бар: при одном голосе он раскрыт сам (default-opened), иначе раскрываем первый.
  const firstBody = view.locator(".track-editor-view__voice-body").first()
  if (!(await firstBody.isVisible().catch(() => false))) {
    await view.locator(".q-expansion-item").first().locator(".q-item").first().click()
    await page.waitForTimeout(400)
  }
  await firstBody.waitFor({ timeout: 5000 })
  const nameInput = firstBody.locator("input").first()
  const monoToggle = firstBody.locator('.q-toggle:has-text("Моно")')
  const muteToggle = firstBody.locator('.q-toggle:has-text("Без звука")')
  check("бар голоса раскрыт: поле имени, тумблеры «Моно» и «Без звука»", (await nameInput.count()) === 1
    && (await monoToggle.count()) === 1 && (await muteToggle.count()) === 1)

  // --- 2. XML-люк (TD-D3: тот же код будет ходить через bridge-RPC) -----------------------------
  await firstBody.locator('button:has-text("XML голоса")').click({ timeout: 5000 })
  const xmlCard = page.locator(".track-editor-view__xml-card")
  await xmlCard.waitFor({ timeout: 10_000 })
  const cmContent = xmlCard.locator(".cm-content")
  const xmlText = await pollUntil(
    page,
    async () => (await cmContent.innerText().catch(() => "")).trim(),
    (aText) => aText.includes("<entry"),
    10_000,
  )
  check(
    "XML-люк прочитал блок голоса (документ, пропатченный живой моделью)",
    xmlText.includes("<entry") && xmlText.includes("<description>"),
    `${xmlText.length} символов`,
  )

  // Линт: volume_left="3" выше максимума — `gnaural --validate-strict` обязан пометить строку.
  // Текст вставляем insertText'ом: это не «набор клавиш», поэтому автоотступы CodeMirror не влезают.
  const broken = xmlText.replace(/volume_left="[^"]*"/u, 'volume_left="3"')
  check("подготовлен заведомо невалидный блок (volume_left=3)", broken !== xmlText)
  await cmContent.click()
  await page.keyboard.press("Control+a")
  await page.keyboard.insertText(broken)
  const markerCount = await pollUntil(
    page,
    async () => await xmlCard.locator(".cm-lint-marker-error, .cm-lintRange-error").count(),
    (aCount) => aCount > 0,
    12_000,
  )
  check("линт-маркеры от Gnaural появились в жёлобе", markerCount > 0, `${markerCount} маркеров`)

  // Escape под диалогом: закрывается ДИАЛОГ (его собственный обработчик), панель остаётся —
  // хоткей редактора c guard 'panel' обязан промолчать в оверлее (TE4.8-fix).
  await page.keyboard.press("Escape")
  await page.waitForTimeout(600)
  check("Escape в XML-люке закрыл диалог", (await xmlCard.count()) === 0)
  check("Escape в XML-люке НЕ закрыл панель редактора", (await view.count()) === 1)

  // --- 3. Таблица точек + хоткеи undo/redo из окна View -----------------------------------------
  const baseCell = view.locator('td[data-step-field="baseFreq"][data-step-row] input').first()
  await baseCell.waitFor({ timeout: 10_000 })
  const originalBase = await baseCell.inputValue()
  const editedBase = String(Number(originalBase) + 37)
  await baseCell.fill(editedBase)
  await baseCell.press("Enter")
  const afterEdit = await pollUntil(page, async () => await baseCell.inputValue(), (aV) => aV === editedBase)
  check("правка ячейки таблицы доехала до модели", afterEdit === editedBase, `${originalBase} → ${afterEdit}`)

  // Фокус ВНУТРИ редактора (поле имени) — событие обязано попасть в поверхность 'track-editor',
  // то есть в слушатель, который живёт во View. guard 'always': Ctrl+Z в поле отменяет ПРАВКУ.
  await nameInput.click()
  await page.keyboard.press("Control+z")
  const afterUndo = await pollUntil(page, async () => await baseCell.inputValue(), (aV) => aV === originalBase)
  check(
    "Ctrl+Z из поля редактора отменил правку (слушатель во View, TD-D4)",
    afterUndo === originalBase,
    `${afterEdit} → ${afterUndo}`,
  )
  await nameInput.click()
  await page.keyboard.press("Control+y")
  const afterRedo = await pollUntil(page, async () => await baseCell.inputValue(), (aV) => aV === editedBase)
  check("Ctrl+Y из поля редактора вернул правку", afterRedo === editedBase, `${afterUndo} → ${afterRedo}`)

  // Кнопки undo/redo снапшотные: после redo отменять есть что, повторять — нечего.
  const undoBtn = view.locator(".track-editor-view__actions button").nth(0)
  const redoBtn = view.locator(".track-editor-view__actions button").nth(1)
  const historyBtn = view.locator(".track-editor-view__actions button").nth(2)
  check("кнопка undo активна после правки", !(await undoBtn.isDisabled()))
  check("кнопка redo погашена после redo", await redoBtn.isDisabled())

  // --- 4. Переименование голоса ------------------------------------------------------------------
  // Пауза «покоя» перед жестом — не украшение: правка, набранная в первые ~0.5 с после Ctrl+Z/Ctrl+Y,
  // молча теряется (F-0027). Это НЕ следствие выделения View — то же самое воспроизводится на сборке
  // до рефакторинга, — но проба обязана мерить паритет, а не эту гонку.
  await page.waitForTimeout(2000)
  const newName = "voice renamed by probe"
  await nameInput.fill(newName)
  await page.waitForTimeout(600)
  const renamedTitle = await pollUntil(
    page,
    async () => (await panelTitle.textContent())?.trim() ?? "",
    (aText) => aText.includes(newName),
  )
  check(
    "переименование доехало до модели и вернулось в заголовок панели",
    renamedTitle.includes(newName),
    renamedTitle,
  )

  // --- 5. Моно и mute ----------------------------------------------------------------------------
  const monoBefore = await monoToggle.getAttribute("aria-checked")
  await monoToggle.click()
  const monoAfter = await pollUntil(
    page,
    async () => await monoToggle.getAttribute("aria-checked"),
    (aV) => aV !== monoBefore,
  )
  check("тумблер «Моно» переключился через модель", monoAfter !== monoBefore, `${monoBefore} → ${monoAfter}`)

  // mute идёт мимо модели: action → re-emit patch-voice-state → AudioPage → сервер → перечитанное
  // расписание → снапшот. Если бы адаптер потерял проброс, тумблер отскочил бы назад.
  const muteBefore = await muteToggle.getAttribute("aria-checked")
  await muteToggle.click()
  const muteAfter = await pollUntil(
    page,
    async () => await muteToggle.getAttribute("aria-checked"),
    (aV) => aV !== muteBefore,
    10_000,
  )
  check(
    "тумблер «Без звука» переключился через voice-state патч (TE-D4/TD-D6)",
    muteAfter !== muteBefore,
    `${muteBefore} → ${muteAfter}`,
  )

  // --- 6. Спутник «История трека» -----------------------------------------------------------------
  // TE-D3: спутник открывается ВМЕСТЕ с редактором и виден, пока тот открыт, — значит исходное
  // состояние «открыт», и кнопка TE5.4 сначала его гасит.
  const historyBody = page.locator(".track-history-dialog__body")
  check("спутник истории открылся вместе с редактором (TE-D3)", (await historyBody.count()) === 1)
  await historyBtn.click()
  await page.waitForTimeout(600)
  check("кнопка «История трека» закрыла спутника", (await historyBody.count()) === 0)
  await historyBtn.click()
  await historyBody.waitFor({ timeout: 5000 })
  check("повторный клик открыл его снова", (await historyBody.count()) === 1)

  // --- 7. Escape закрывает панель (и гасит спутника) ---------------------------------------------
  await nameInput.click()
  await page.keyboard.press("Escape")
  await page.waitForTimeout(800)
  check("Escape из поля редактора закрыл панель", (await view.count()) === 0)
  check("вместе с редактором погас и спутник истории (TE-D3)", (await historyBody.count()) === 0)

  check("страница без ошибок за весь прогон", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const failed = checks.filter((c) => !c.ok)
console.log(`\nИтог: ${checks.length - failed.length}/${checks.length} проверок прошло`)
if (failed.length > 0) {
  process.exitCode = 1
}
