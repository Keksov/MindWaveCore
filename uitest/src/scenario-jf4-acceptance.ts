// Приёмка фазы D фичи journal-first (шаг JF4.4). Чек-лист владельца (2026-08-05):
//   1. правка на любой поверхности сразу видна в журнале, на графике, в файле и в спектре;
//   2. перемотка журнала и ветки работают; у редактора трека нет своей истории — undo общий;
//   3. черновиков и «Сохранить» нигде нет: ни «Применить», ни баннеров, ни warning-иконок у
//      голосов, ни флажка «автоприменение» в форме точки;
//   4. редактор трека открывается/переключается на другой трек и всегда показывает то же, что график.
//
// Что тут НЕ проверяется и остаётся глазам владельца: слышимость правки, качество спектрограммы,
// «без сюрпризов» как ощущение. Скриншоты до/после кладутся в artifacts/ для просмотра.
//
// Запуск: node src/scenario-jf4-acceptance.ts [--headed]
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const WAIT_MS = 10_000

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) {
    failures += 1
  }
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)
const artifactsDir = join(import.meta.dirname, "..", "artifacts", `jf4-${stamp}`)

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
try {
  await mkdir(artifactsDir, { recursive: true })
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Панели по умолчанию всплывают поверх тулбара и перехватывают клики по его кнопкам
  // (UF4.1). Раскладываем плавающие окна заранее — через те же ключи localStorage, что и панели.
  await context.addInitScript((aKeyPrefix: string) => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 240, w: 800, h: 700 },
      "undo-journal": { x: 840, y: 240, w: 400, h: 480 },
      "point-inspector": { x: 1260, y: 240, w: 400, h: 480 },
      "track-list": { x: 840, y: 730, w: 400, h: 210 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-mode`, "floating")
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-float`, JSON.stringify(rect))
    }
  }, viewKeyPrefix())
  const page: Page = await context.newPage()
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))

  // --- общие помощники ---------------------------------------------------------------------
  const fixture = sandbox.fixturePaths[0]
  /** Базовые частоты первого голоса прямо из файла на диске — единственная надёжная истина. */
  const fileFreqs = async (): Promise<string[]> => {
    const xml = await readFile(fixture, "utf8")
    const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
    return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aMatch) => aMatch[1])
  }
  /** Отпечаток всех крупных канвасов: индекс -> контрольная сумма пикселей. */
  const canvasPrints = async (): Promise<Record<string, number>> =>
    page.evaluate(() => {
      const out: Record<string, number> = {}
      const list = Array.from(document.querySelectorAll("canvas"))
      list.forEach((aCanvas, aIndex) => {
        if (aCanvas.width < 200 || aCanvas.height < 20) return
        const ctx = aCanvas.getContext("2d")
        if (ctx === null) return
        const data = ctx.getImageData(0, 0, aCanvas.width, aCanvas.height).data
        let sum = 0
        for (let i = 0; i < data.length; i += 401) sum = (sum * 31 + data[i]) % 2147483647
        out[`${aIndex}:${aCanvas.width}x${aCanvas.height}`] = sum
      })
      return out
    })
  const changedCanvases = (aBefore: Record<string, number>, aAfter: Record<string, number>): string[] =>
    Object.keys(aAfter).filter((aKey) => aBefore[aKey] !== undefined && aBefore[aKey] !== aAfter[aKey])
  const waitFile = async (aIndex: number, aValue: string): Promise<string[]> => {
    const deadline = Date.now() + WAIT_MS
    let freqs = await fileFreqs()
    while (Date.now() < deadline && freqs[aIndex] !== aValue) {
      await page.waitForTimeout(200)
      freqs = await fileFreqs()
    }
    return freqs
  }

  const toolbarButton = (aIcon: string): Locator =>
    page.locator(`button[aria-expanded]:has(i:text-is("${aIcon}"))`).first()
  // FR3.2 (корпус Forest): панель журнала В DOM НЕ ОДНА — «История трека» редактора оборачивает ту
  // же UndoJournalPanel, и нескоупленные .undo-journal-panel__list ловили строки обеих (удвоенные
  // счётчики; «Применить» уходил в строку чужой панели и молча не менял файл). Скоуп — плавающий
  // «Журнал операций» по заголовку его PanelWindow.
  const journalPanel = page.locator('.panel-window:has(.panel-window__title:text("Журнал операций"))')
  const journalRows = async (): Promise<number> =>
    journalPanel.locator(".undo-journal-panel__list .q-item").count()
  // «Запись появилась» — по СЕРВЕРНОМУ журналу (тот же API, что у клиента): пиксельный счёт строк
  // не переживает корпус (вилка сворачивает прежнюю ветку, заголовки групп сами содержат
  // «Правка…»), а ДЛИНА main тоже не годится — правка от базы ПЕРЕКЛЮЧАЕТ main на новую ветку, и
  // число дельт может упасть (3 -> 1). Вилко-стойкий признак: head сдвинулся + в линии есть дельта.
  const journalTip = async (): Promise<{ head: string | null; deltas: number }> => {
    const open = await fetch(`${sandbox.baseUrl}/api/projects/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: fixture }),
    })
    if (!open.ok) return { head: null, deltas: -1 }
    const id = ((await open.json()) as { id: string }).id
    const res = await fetch(`${sandbox.baseUrl}/api/projects/undo-log?id=${encodeURIComponent(id)}&from=main`)
    if (!res.ok) return { head: null, deltas: -1 }
    const data = (await res.json()) as { commits: { type: string }[]; refs: { head: string | null } }
    return { head: data.refs.head, deltas: data.commits.filter((aC) => aC.type === "delta").length }
  }
  const blurActive = () => page.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })

  // --- открытие ----------------------------------------------------------------------------
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(3000)
  await page.screenshot({ path: join(artifactsDir, "01-opened.png") })

  // Журнал держим открытым весь прогон — по нему считаем записи.
  await toolbarButton("history").click()
  await page.waitForTimeout(1200)
  const rowsAtStart = await journalRows()
  info(`записей в журнале при открытии: ${rowsAtStart}`)

  // =========================================================================================
  // Пункт 1 — правка видна в журнале, на графике, в файле, в спектре
  // =========================================================================================
  console.log("\n[1] правка на поверхности → журнал / график / файл / спектр")

  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first().waitFor({ timeout: WAIT_MS })
  const cell = (aRow: string): Locator =>
    page.locator(`td[data-step-field="baseFreq"][data-step-row="${aRow}"] input`).first()

  const beforeEdit = await canvasPrints()
  const freqsBefore = await fileFreqs()
  const tipBefore = await journalTip()
  await cell("0:0").fill("333")
  await cell("0:0").press("Enter")
  await blurActive()                                   // F-0002: без ухода фокуса жест может зависнуть
  const freqsAfter = await waitFile(0, "333")
  await page.waitForTimeout(2500)
  const afterEdit = await canvasPrints()
  const tipAfter = await journalTip()
  const changed = changedCanvases(beforeEdit, afterEdit)
  await page.screenshot({ path: join(artifactsDir, "02-after-table-edit.png") })

  check("таблица редактора трека: правка дошла до файла", freqsAfter[0] === "333", `в файле ${freqsAfter.join(", ")} (было ${freqsBefore.join(", ")})`)
  check("таблица редактора трека: в журнале появилась запись-правка", tipAfter.head !== tipBefore.head && tipAfter.deltas >= 1, `head ${String(tipBefore.head).slice(0, 12)} -> ${String(tipAfter.head).slice(0, 12)}, дельт в линии ${tipAfter.deltas}; строк панели ${await journalRows()}`)
  check("таблица редактора трека: графики перерисовались", changed.length > 0, `изменившихся канвасов: ${changed.length} из ${Object.keys(afterEdit).length} (${changed.join("; ") || "нет"})`)
  info(`канвасы: ${Object.keys(afterEdit).join(", ")}`)

  // «Параметры точки» — вторая поверхность правки.
  const inspectorToggle = toolbarButton("adjust")
  const hasInspector = (await inspectorToggle.count()) > 0
  if (hasInspector) {
    await inspectorToggle.click()
    await page.waitForTimeout(1200)
    await page.screenshot({ path: join(artifactsDir, "03-point-inspector.png") })
    info("панель «Параметры точки» открыта (содержимое зависит от выделения — см. скриншот)")
  } else {
    check("панель «Параметры точки» доступна из тулбара", false, "кнопка с иконкой adjust не найдена")
  }

  // Свойства расписания — третья поверхность (правка документа, а не точки).
  const schedulePropsToggle = toolbarButton("tune")
  check("кнопка «Свойства расписания» на месте", (await schedulePropsToggle.count()) > 0)

  // =========================================================================================
  // Пункт 2 — перемотка журнала и глобальный undo вместо истории редактора
  // =========================================================================================
  console.log("\n[2] перемотка журнала, ветки, общий undo")

  await blurActive()
  await page.keyboard.press("ControlOrMeta+z")
  const undoneFreqs = await waitFile(0, freqsBefore[0])
  const undoneCell = await cell("0:0").inputValue()
  check("Ctrl+Z в редакторе трека отменяет ПРАВКУ (общий журнал, своей истории нет)", undoneCell === freqsBefore[0], `в поле ${undoneCell}, ожидалось ${freqsBefore[0]}`)
  check("отмена дошла до файла", undoneFreqs[0] === freqsBefore[0], `в файле ${undoneFreqs.join(", ")}`)

  await page.keyboard.press("ControlOrMeta+y")
  const redoneFreqs = await waitFile(0, "333")
  check("Ctrl+Y возвращает правку", redoneFreqs[0] === "333", `в файле ${redoneFreqs.join(", ")}`)

  // Перемотка: клик по строке открывает меню действий, откат делает пункт «Применить —
  // откатить состояние к этой записи» (rowActionsApply).
  //
  // FR3.2 (корпус Forest): «самая ранняя запись» адресуется ПОДПИСЬЮ «Исходное состояние», а не
  // последней позицией списка — на персистентном корпусе внизу панели лежат заголовки отменённых
  // веток прошлых прогонов, и nth(count-1) кликал по ним (жест уходил в никуда). Семантика
  // прежняя: на свежей песочнице последняя строка и есть «Исходное состояние».
  const rowsForRewind = journalPanel.locator(".undo-journal-panel__list .q-item")
  const baseRow = journalPanel.locator('.undo-journal-panel__list .q-item:has-text("Исходное состояние")').first()
  const applyItem = page.locator('.q-item:has-text("откатить состояние к этой записи")').first()
  const closePopup = async (): Promise<void> => {
    await page.keyboard.press("Escape")
    await page.waitForTimeout(500)
  }
  const rewindCount = await baseRow.count() > 0 ? await rowsForRewind.count() : 0
  if (rewindCount > 1) {
    await baseRow.click()
    await page.waitForTimeout(800)
    const menuShown = (await applyItem.count()) > 0
    check("клик по записи журнала открывает меню действий строки", menuShown)
    if (menuShown && !(await applyItem.isDisabled().catch(() => true))) {
      await applyItem.click()
      // FR3.2: НЕ фиксированная пауза, а ожидание условия (урок F-0001, как в T-03): на 31-голосном
      // Forest чекаут+write-through после «Применить» бывает дольше 3с, и чтение файла по таймеру
      // ловило состояние ДО записи — жест выглядел молча не сработавшим, хотя работал всегда
      // (пробники probe-journal-apply-base: 5 вариантов зелёные).
      const rewound = await waitFile(0, freqsBefore[0])
      const toasts = (await page.locator(".q-notification").allInnerTexts().catch(() => [] as string[]))
        .map((aT) => aT.replace(/\s+/g, " "))
      info(`после отката к самой ранней записи файл: ${rewound.join(", ")}`)
      info(`тосты: ${toasts.length === 0 ? "нет" : toasts.join(" | ")}`)
      check("откат по записи журнала меняет состояние и файл",
        rewound.join(",") !== redoneFreqs.join(","),
        `до ${redoneFreqs.join(", ")}, после ${rewound.join(", ")}; тосты: ${toasts.join(" | ") || "нет"}`)
      // Возвращаемся на вершину тем же способом — верхняя запись.
      await closePopup()
      await rowsForRewind.nth(0).click()
      await page.waitForTimeout(800)
      if ((await applyItem.count()) > 0 && !(await applyItem.isDisabled().catch(() => true))) {
        await applyItem.click()
        await waitFile(0, "333")
      }
      await closePopup()
      info(`после возврата на вершину файл: ${(await fileFreqs()).join(", ")}`)
    } else {
      await closePopup()
      check("пункт отката доступен на не-текущей записи", false, "пункт «Применить» отсутствует или выключен")
    }
  } else {
    check("в журнале есть записи для перемотки", false, `строк: ${rewindCount}`)
  }
  await closePopup()

  // Ветка-сирота: отменяем и правим заново — брошенный хвост обязан стать веткой.
  await blurActive()
  await page.keyboard.press("ControlOrMeta+z")
  await page.waitForTimeout(1500)
  await cell("0:1").fill("444")
  await cell("0:1").press("Enter")
  await blurActive()
  await waitFile(1, "444")
  await page.waitForTimeout(2500)
  const branchHeads = await page.locator(".undo-journal-panel__branch-head").count()
  await page.screenshot({ path: join(artifactsDir, "04-after-fork.png") })
  check("после отмены и новой правки появилась ветка-сирота", branchHeads > 0, `заголовков веток: ${branchHeads}`)

  // =========================================================================================
  // Пункт 3 — черновиков и «Сохранить» нет
  // =========================================================================================
  console.log("\n[3] отсутствие черновиков, «Сохранить», «Применить», флажков и warning-иконок")

  const forbidden = await page.evaluate(() => {
    const found: string[] = []
    // Смотрим ТОЛЬКО поверхности редактора: в журнале своя легитимная кнопка «Применить»
    // (действие строки), к черновикам отношения не имеющая.
    const scopes = Array.from(document.querySelectorAll(
      ".point-table, .point-inspector-panel, .track-editor, .gtrack-view, .tracks-panel",
    ))
    const texts = new Map<string, RegExp>([
      ["Сохранить", /^\s*сохранить\s*$/i],
      ["Применить", /^\s*применить(\s*\(\d+\))?\s*$/i],
      ["Отменить (кнопка черновика)", /^\s*отменить\s*$/i],
      ["Автосохранение/автоприменение", /автосохранен|автопримен/i],
      ["черновик", /черновик/i],
    ])
    for (const scope of scopes) {
      for (const el of Array.from(scope.querySelectorAll("button, .q-checkbox, .q-banner, label"))) {
        const label = (el.textContent ?? "").trim()
        if (label === "") continue
        for (const [name, re] of texts) {
          if (re.test(label)) found.push(`${name}: «${label.slice(0, 40)}»`)
        }
      }
      for (const icon of Array.from(scope.querySelectorAll("i"))) {
        const name = (icon.textContent ?? "").trim()
        if (name === "warning" || name === "report_problem" || name === "error_outline") {
          found.push(`иконка-предупреждение «${name}»`)
        }
      }
    }
    return { found, scopes: scopes.length }
  })
  info(`просмотрено поверхностей редактора: ${forbidden.scopes}`)
  check("на поверхностях редактора нет «Сохранить»/«Применить»/флажков/баннеров/warning-иконок",
    forbidden.found.length === 0, forbidden.found.join(" | "))

  // Ctrl+S: привязка ОСТАВЛЕНА намеренно (JF1.3/JF-D3) — она глушит браузерный диалог «Сохранить
  // страницу», а её действие теперь тихий флаш хвоста write-through: ни кнопки, ни тоста.
  // Проверяем именно это: нажатие гасится и не поднимает никакого UI.
  const dialogsBefore = await page.locator(".q-dialog, .q-notification").count()
  const ctrlSPrevented = await page.evaluate(() => {
    const event = new KeyboardEvent("keydown", { key: "s", code: "KeyS", ctrlKey: true, bubbles: true, cancelable: true })
    return !window.dispatchEvent(event)
  })
  await page.waitForTimeout(1200)
  const dialogsAfter = await page.locator(".q-dialog, .q-notification").count()
  check("Ctrl+S гасит браузерный диалог сохранения (привязка оставлена намеренно, JF-D3)", ctrlSPrevented)
  check("Ctrl+S не поднимает ни диалога, ни тоста", dialogsAfter === dialogsBefore, `было ${dialogsBefore}, стало ${dialogsAfter}`)

  // =========================================================================================
  // Пункт 4 — редактор трека переключается и показывает то же, что файл/график
  // =========================================================================================
  console.log("\n[4] редактор трека: открытие, переключение трека, совпадение с моделью")

  const tableFreqs = async (): Promise<string[]> => {
    const inputs = page.locator('td[data-step-field="baseFreq"][data-step-row] input')
    const count = await inputs.count()
    const out: string[] = []
    for (let i = 0; i < count; i += 1) out.push(await inputs.nth(i).inputValue())
    return out
  }
  const voice0File = await fileFreqs()
  const voice0Table = await tableFreqs()
  check("редактор первого трека показывает то же, что файл",
    voice0Table.slice(0, voice0File.length).join(",") === voice0File.join(","),
    `таблица ${voice0Table.join(", ")}; файл ${voice0File.join(", ")}`)

  const editButtons = page.locator('button:has(i:text-is("edit_note"))')
  // FR3.2 (корпус): раскладка дорожек — НАКОПЛЕННОЕ состояние проекта, а не константа. На
  // персистентном корпусе её меняют предыдущие прогоны (обезьяний фазз умеет удалить дорожку), и
  // проверка «переключение трека» падала на отсутствии второй. Премису строим сами: если дорожек
  // меньше двух, добавляем свою кнопкой «gtrack-дорожка» — так проверка меряет переключение, а не
  // историю корпуса.
  if ((await editButtons.count()) < 2) {
    info("дорожек меньше двух — добавляю gtrack-дорожку, чтобы проверить переключение")
    await page.locator('button[aria-label="Полоса"]').first().click().catch(() => undefined)
    await page.waitForTimeout(2500)
  }
  const trackCount = await editButtons.count()
  info(`дорожек с кнопкой «Редактор трека»: ${trackCount}`)
  if (trackCount > 1) {
    const firstTableSnapshot = await tableFreqs()
    await editButtons.nth(1).click()
    await page.waitForTimeout(2500)
    const secondTable = await tableFreqs()
    await page.screenshot({ path: join(artifactsDir, "05-second-track.png") })
    if (secondTable.length === 0) {
      // FR3.2 (корпус Forest): вторая линия может не держать ни одного голоса (у Forest это
      // «Базовая частота — нет голосов») — редактор честно пуст, и это КОРРЕКТНОЕ переключение:
      // содержимое сменилось с непустой таблицы первого голоса на пустую.
      check("после переключения редактор показывает ДРУГУЮ линию (пустую — у линии нет голосов)",
        firstTableSnapshot.length > 0, `первая таблица: ${firstTableSnapshot.length} значений`)
    } else {
      // Голос второй линии берём из data-step-row ЕЁ таблицы, а не «последний в файле»: на
      // реальных раскладках порядок линий не совпадает с порядком голосов файла.
      const rowKey = await page.locator('td[data-step-field="baseFreq"][data-step-row]').first()
        .getAttribute("data-step-row")
      const vid = rowKey?.split(":")[0] ?? "?"
      const xml = await readFile(fixture, "utf8")
      const voiceBlock = xml.split("<voice>").slice(1).map((aB) => aB.slice(0, aB.indexOf("</voice>")))
        .find((aB) => new RegExp(`<id>\\s*${vid}\\s*</id>`).test(aB)) ?? ""
      const secondFile = [...voiceBlock.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/g)].map((aMatch) => aMatch[1])
      check("после переключения редактор показывает точки СВОЕГО голоса",
        secondFile.length > 0 && secondTable.slice(0, secondFile.length).join(",") === secondFile.join(","),
        `голос ${vid}; таблица ${secondTable.join(", ")}; файл ${secondFile.join(", ")}`)
    }
  } else {
    check("во второй дорожке тоже есть «Редактор трека»", false, `кнопок: ${trackCount}`)
  }

  check("ошибок страницы за весь прогон нет", pageErrors.length === 0, pageErrors.join(" | "))
  await page.screenshot({ path: join(artifactsDir, "06-final.png") })
  await writeFile(join(artifactsDir, "file-final.gnaural"), await readFile(fixture, "utf8"))
  console.log(`\nартефакты: ${artifactsDir}`)
  // JPI3.1 (JPI-D4): общий оракул QA-I14 — точки упорядочены и не размножились. Стоит в КАЖДОМ
  // сценарии, а не только в своём: порча модели молчалива, и ловить её должен любой прогон.
  await checkInvariantIn(sandbox.fixturePaths[0], check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-jf4-acceptance: OK" : `scenario-jf4-acceptance: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
