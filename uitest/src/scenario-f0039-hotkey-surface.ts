// HSL1.1 — замок находки F-0039 (hotkey-surface-lock): контракт маркера поверхности хоткеев на
// хроме панели редактора трека.
//
// Что стережётся и почему двумя утверждениями (HSL-D1). Комментарий TE4.6 в TrackEditorDialog.vue
// обещает «всё внутри этой панели принадлежит редактору трека», но до починки маркер
// data-hotkey-surface вешался АТРИБУТОМ на <PanelWindow>, чей корень — <Teleport>: Vue такой
// атрибут отбрасывает (и предупреждает в дев-сборке), маркер не попадал в DOM вовсе, и хром
// панели жил на ГЛАВНОЙ поверхности. Починка (MindWaveCore b89ae29 + GnauralCore 265e668) везёт
// маркер пропом. Шумную форму регресса (атрибут → предупреждение) стережёт полоса T-66; этот
// замок стережёт БЕЗЗВУЧНУЮ — строку hotkey-surface="track-editor" при переработке просто
// выкинули: предупреждения нет, T-66 зелёный, а обещание TE4.6 снова ложно.
//   (а) ДОМ: маркер "track-editor" стоит на .panel-window редактора — ловит потерю маркера любым
//       способом;
//   (б) ПОВЕДЕНИЕ: Escape при фокусе на элементе хрома закрывает редактор — доказывает, что
//       маркер не декорация: именно по нему классифицирует closest('[data-hotkey-surface]') в
//       editor-hotkeys.ts. Замок только на (а) зазеленел бы от маркера, который перестал
//       что-либо значить; только на (б) — не отличил бы потерю маркера от смены поведения хоткея.
//
// Жест в (б) — HSL-D2: НЕ клик по заголовку (он не перемещает фокус вовсе — исход Escape после
// него зависит от того, где фокус был раньше; слово владельца 2026-08-22: «Esc и сейчас работает,
// даже если кликнуть просто по заголовку»). Единственный элемент хрома, который берёт фокус и
// оставляет панель открытой, — кнопка меню дока (.panel-window__dock-menu-btn; крестик панель
// закрывает, заголовок фокус не берёт). Фокусируется она ЯВНО через locator.focus(), не кликом:
// клик открыл бы q-menu, и Escape закрыл бы сначала меню, а не панель.
//
// Перед прогоном пересобрать UI: песочница отдаёт server/public, без пересборки замок проверяет
// вчерашний бандл — ровно так находка и пряталась от сценариев.
//
// Запуск: node src/scenario-f0039-hotkey-surface.ts [--headed]   (раннер node, не bun)
import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
const pageErrors: string[] = []

/** Открывает панель редактора по иконке трека и ждёт монтирования содержимого. */
const openEditor = async (aPage: Page): Promise<void> => {
  await aPage.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 5000 })
  await aPage.locator(".track-editor-view").waitFor({ timeout: 10_000 })
  await aPage.waitForTimeout(400)
}

/** Ждёт исчезновения панели редактора (Escape закрывает её асинхронно), максимум aMs. */
const editorClosed = async (aPage: Page, aMs = 5000): Promise<boolean> => {
  const deadline = Date.now() + aMs
  while (Date.now() < deadline) {
    if ((await aPage.locator(".track-editor-view").count()) === 0) return true
    await aPage.waitForTimeout(150)
  }
  return (await aPage.locator(".track-editor-view").count()) === 0
}

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  // Редактор — плавающим окном (образец T-34): задоченный делит ширину с дорожками.
  await page.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}panel-track-editor-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}panel-track-editor-float`, JSON.stringify({ x: 20, y: 200, w: 820, h: 700 }))
  }, viewKeyPrefix())
  page.on("pageerror", (aError) => pageErrors.push(`pageerror: ${String(aError)}`))
  page.on("console", (aMessage) => {
    if (aMessage.type() === "error" && !aMessage.text().startsWith("Failed to load resource")) {
      pageErrors.push(`console.error: ${aMessage.text()}`)
    }
  })

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await preloadFixture(page, fixture)
  await page.waitForTimeout(1500)

  // ================= (в) КОНТРОЛЬ штатного пути: Escape из поля внутри редактора =================
  // Так работает сегодня (T-34, проверка 7). Если красен и контроль — сломан сам хоткей Escape,
  // а не контракт маркера; замок обязан различать эти два исхода.
  console.log("\n[в] контроль: Escape из поля внутри редактора закрывает панель")
  await openEditor(page)
  const view = page.locator(".track-editor-view")
  const firstBody = view.locator(".track-editor-view__voice-body").first()
  if (!(await firstBody.isVisible().catch(() => false))) {
    await view.locator(".q-expansion-item").first().locator(".q-item").first().click()
    await page.waitForTimeout(400)
  }
  await firstBody.waitFor({ timeout: 5000 })
  await firstBody.locator("input").first().click()
  await page.keyboard.press("Escape")
  check("в: Escape из поля редактора закрыл панель (штатный путь жив)", await editorClosed(page))

  // ================= (а) ДОМ: маркер стоит на .panel-window редактора =================
  console.log("\n[а] маркер поверхности в DOM на хроме панели")
  await openEditor(page)
  const panelWin = page.locator(".panel-window:has(.track-editor-view)")
  const onPanel = await panelWin.getAttribute("data-hotkey-surface")
  check(
    'а: data-hotkey-surface="track-editor" стоит на .panel-window (обещание TE4.6)',
    onPanel === "track-editor",
    `реально ${JSON.stringify(onPanel)}`,
  )

  // ================= (б) ПОВЕДЕНИЕ: Escape с фокуса на кнопке меню дока =================
  console.log("\n[б] Escape при фокусе на элементе хрома закрывает редактор")
  const dockBtn = panelWin.locator(".panel-window__dock-menu-btn")
  await dockBtn.waitFor({ timeout: 5000 })
  await dockBtn.focus()
  await page.waitForTimeout(200)
  // Премисы жеста: фокус действительно на кнопке, её поверхность — редактора, q-menu НЕ открылось
  // (иначе Escape закрыл бы сначала меню и проверка лгала бы).
  const focusState = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    return {
      onDockBtn: el?.closest(".panel-window__dock-menu-btn") !== null && el !== null,
      surface: el?.closest<HTMLElement>("[data-hotkey-surface]")?.dataset.hotkeySurface ?? null,
    }
  })
  const menuOpen = (await page.locator(".q-menu").count()) > 0
  check("б: фокус встал на кнопку меню дока (премиса)", focusState.onDockBtn)
  check(
    'б: поверхность под фокусом — "track-editor" (closest по маркеру, премиса)',
    focusState.surface === "track-editor",
    `реально ${JSON.stringify(focusState.surface)}`,
  )
  check("б: q-menu от focus() не открылось (премиса, HSL-D2)", !menuOpen)
  await page.keyboard.press("Escape")
  check("б: Escape с фокуса на хроме закрыл панель редактора", await editorClosed(page))

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
  if (pageErrors.length > 0) pageErrors.slice(0, 5).forEach((aLine) => info(aLine))
} finally {
  await browser.close()
  await sandbox.stop()
}

if (failures > 0) {
  console.log(`\nscenario-f0039-hotkey-surface: ${failures} FAILURES`)
  process.exit(1)
}
console.log("\nscenario-f0039-hotkey-surface: OK")
