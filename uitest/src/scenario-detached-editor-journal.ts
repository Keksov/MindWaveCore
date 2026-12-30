// QS4.1 — замок стыка: правка, сделанная в ОТСОЕДИНЁННОМ окне «Редактора трека», обязана дойти до
// файла и до журнала главного окна, а отмена из ГЛАВНОГО окна обязана её вернуть.
//
// Зачем отдельный сценарий, когда есть probe-track-editor-detach. Проба доказывает КРУГ: жест в
// ребёнке → применение в главном окне → новый снапшот → видимое изменение обратно в ребёнке. Круг
// замыкается целиком внутри экрана: ни файла, ни числа шагов журнала он не касается. А между
// жестом и моделью с фазы TD2 стоит мост (снапшот/action, use-panel-bridge), то есть ровно та
// машинерия, мимо которой раньше правка шла напрямую. Старые инварианты про неё ничего не знают:
//   QA-I03 — правка попадает в файл сама, без «Сохранить»;
//   QA-I04 — один жест = один шаг журнала = одна отмена;
// и оба проверялись только для правки в ГЛАВНОМ окне.
//
// Что здесь доказывается (каждый шаг — по файлу на диске и по списку журнала, не по DOM редактора):
//   1. значение, набранное в дочернем окне, доехало до .gnaural;
//   2. жест дал РОВНО ОДНУ запись журнала (а не ноль и не две — мост шлёт action, а не «правку»);
//   3. Ctrl+Z в ГЛАВНОМ окне вернул файл к исходному значению;
//   4. дочернее окно показало возврат — снапшот пришёл обратно (своей модели у него нет, PW-D11).
//
// Запуск: node src/scenario-detached-editor-journal.ts [--headed]
import { readFile, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { waitFileContent } from "./file-wait.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `detached-journal-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

/** Базовые частоты первого голоса ПО ФАЙЛУ — единственный свидетель, которому здесь верят. */
const freqsOf = (aXml: string): string[] => {
  const voice = aXml.slice(aXml.indexOf("<voice>"), aXml.indexOf("</voice>"))
  return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/gu)].map((aMatch) => aMatch[1]!)
}
const fileFreqs = async (): Promise<string[]> => freqsOf(await readFile(fixture, "utf8"))

/**
 * Ждать, пока ПЕРВАЯ частота файла станет `aFirst`, и вернуть частоты; печатает, сколько ждали.
 *
 * F-0097: «файл затих» после жеста ничего не значит — файл был тихим и ДО жеста, а write-through
 * пишет с дебаунсом и под нагрузкой серии запаздывает дольше окна тишины. Тогда проверка читала
 * прежнее значение, хотя отмена уже прошла (ребёнок в том же прогоне показал возврат). Ждём условие.
 */
const waitFirstFreq = async (aFirst: string, aTimeoutMs = 20_000): Promise<string[]> => {
  const started = Date.now()
  const xml = await waitFileContent(fixture, (aXml) => aXml !== null && freqsOf(aXml)[0] === aFirst, aTimeoutMs)
  info(`файл: первая частота ${aFirst} — ждали ${Date.now() - started} мс`)
  return xml === null ? [] : freqsOf(xml)
}

/**
 * Ждать, пока файл ПЕРЕСТАНЕТ меняться (та же мера, что в T-11): write-through пишет с дебаунсом,
 * а фиксированная пауза уже однажды выдала за находку собственную гонку.
 */
const waitFileSettled = async (aQuietMs = 1500, aTimeoutMs = 20_000): Promise<void> => {
  const deadline = Date.now() + aTimeoutMs
  let last = ""
  let stableSince = Date.now()
  while (Date.now() < deadline) {
    const s = await stat(fixture).catch(() => null)
    const now = s === null ? "" : `${s.mtimeMs}:${s.size}`
    if (now !== last) {
      last = now
      stableSince = Date.now()
    } else if (Date.now() - stableSince >= aQuietMs) {
      return
    }
    await new Promise((aResolve) => setTimeout(aResolve, 150))
  }
}

const pollUntil = async <T>(
  aPage: Page,
  aRead: () => Promise<T>,
  aMatches: (aValue: T) => boolean,
  aTimeoutMs = 12_000,
): Promise<T> => {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const value = await aRead()
    if (aMatches(value) || Date.now() >= deadline) return value
    await aPage.waitForTimeout(150)
  }
}

const errors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  // Редактор и журнал — плавающими: у плавающей панели в меню титлбара есть «Отдельное окно»
  // (TD-D2), а журнал не отбирает ширину у дока.
  // Журнал стартует ЗАКРЫТЫМ и встаёт в нижний правый угол: плавающая панель поверх бара дорожки
  // перехватывает клик по иконке редактора (первый заход этого сценария так и упал).
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}panel-track-editor-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}panel-track-editor-float`, JSON.stringify({ x: 20, y: 180, w: 820, h: 700 }))
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-float`, JSON.stringify({ x: 1000, y: 520, w: 560, h: 440 }))
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-open`, "1")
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
  watch(main, "главное")
  await main.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await main.waitForTimeout(1000)
  await preloadFixture(main, fixture)
  await main.waitForTimeout(2500)

  await main.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 10_000 })
  await main.locator(".track-editor-view").waitFor({ timeout: 15_000 })

  // Журнал главного окна — счётчик шагов, и его список должен быть ВИДЕН до правки: пустой журнал
  // рисует не список, а «Операций пока нет», и счёт по невидимому списку молча дал бы 0 → 0.
  const journalRows = main.locator(".undo-journal-panel__list .q-item")
  const journalBody = main.locator(".undo-journal-panel__list, .undo-journal-panel__empty")
  if ((await journalBody.count()) === 0) {
    await main.locator('button:has(i:text-is("history"))').first().click()
    await main.waitForTimeout(800)
  }
  check("панель журнала главного окна открыта", (await journalBody.count()) > 0)

  // --- Детач ------------------------------------------------------------------------------------
  const editorWin = main.locator(".panel-window:has(.track-editor-view)")
  await editorWin.locator(".panel-window__dock-menu-btn").click()
  await main.locator(".q-menu .panel-minimap").waitFor({ timeout: 5000 })
  const detachItem = main.locator('.q-menu .q-item:has-text("Отдельное окно")')
  check("в меню панели есть «Отдельное окно»", (await detachItem.count()) === 1)
  const [child] = await Promise.all([context.waitForEvent("page"), detachItem.click()])
  watch(child, "дочернее")
  await child.waitForLoadState()
  const childView = child.locator(".track-editor-view")
  await childView.waitFor({ timeout: 20_000 })
  check("редактор уехал в отдельное окно", child.url().includes("/panel/track-editor")
    && (await main.locator(".track-editor-view").count()) === 0, child.url())

  const childCell = childView.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await childCell.waitFor({ timeout: 15_000 })

  // --- 1. Правка в ребёнке -> файл ---------------------------------------------------------------
  await waitFileSettled()
  const before = await fileFreqs()
  const original = before[0]!
  const warm = String(Math.round((Number(original) + 13) * 1000) / 1000)
  const edited = String(Math.round((Number(original) + 37) * 1000) / 1000)
  info(`в файле до правки: ${before.slice(0, 3).join(", ")}`)
  check("исходное значение в файле НЕ равно тому, что будем набирать", original !== edited,
    `${original} vs ${edited}`)

  // Разогревочная правка: на пустом журнале ПЕРВЫЙ коммит рождает ещё и корень («исходное
  // состояние»), и счёт «стало на один больше» был бы неверной мерой (0 → 2 — это корень плюс шаг).
  // Меряем прирост от состояния, где корень уже есть.
  await childCell.fill(warm)
  await childCell.press("Enter")
  const afterWarm = await waitFirstFreq(warm)
  check("разогревочная правка легла в файл", afterWarm[0] === warm, `в файле ${afterWarm.slice(0, 3).join(", ")}`)

  const rowsBefore = await journalRows.count()
  await childCell.fill(edited)
  await childCell.press("Enter")
  const afterEdit = await waitFirstFreq(edited)
  check(
    "правка из ОТСОЕДИНЁННОГО окна доехала до файла (QA-I03)",
    afterEdit[0] === edited,
    `в файле ${afterEdit.slice(0, 3).join(", ")}, ожидали первым ${edited}`,
  )
  check(
    "остальные точки файла не тронуты",
    afterEdit.length === before.length && afterEdit.slice(1).join(",") === before.slice(1).join(","),
    `точек было ${before.length}, стало ${afterEdit.length}`,
  )
  check("значение до и после мерной правки различаются", afterWarm[0] !== afterEdit[0], `${warm} → ${edited}`)

  // --- 2. Ровно один шаг журнала -----------------------------------------------------------------
  const rowsAfter = await pollUntil(main, async () => await journalRows.count(), (aN) => aN > rowsBefore)
  check(
    "жест из дочернего окна дал РОВНО ОДИН шаг журнала (QA-I04)",
    rowsAfter === rowsBefore + 1,
    `строк ${rowsBefore} → ${rowsAfter}`,
  )

  // --- 3. Отмена из ГЛАВНОГО окна ----------------------------------------------------------------
  // Хоткей уходит окну, у которого фокус: кликаем по фону главного окна, а не по полю.
  await main.locator(".audio-page__inner").first().click({ position: { x: 5, y: 5 } }).catch(async () => {
    await main.locator("body").click({ position: { x: 5, y: 5 } })
  })
  await main.keyboard.press("ControlOrMeta+z")
  const afterUndo = await waitFirstFreq(warm)
  check(
    "Ctrl+Z в ГЛАВНОМ окне отменил правку дочернего окна (файл вернулся на шаг назад)",
    afterUndo[0] === warm,
    `в файле ${afterUndo.slice(0, 3).join(", ")}, ожидали первым ${warm}`,
  )

  // --- 4. Ребёнок увидел возврат присланным снапшотом ---------------------------------------------
  const childValue = await pollUntil(child, async () => await childCell.inputValue(), (aV) => aV === warm)
  check(
    "дочернее окно показало возврат — снапшот пришёл обратно (PW-D11)",
    childValue === warm,
    `в поле ребёнка ${childValue}, ожидали ${warm}`,
  )

  check("ошибок страницы нет ни в одном окне", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-detached-editor-journal: OK" : `scenario-detached-editor-journal: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
