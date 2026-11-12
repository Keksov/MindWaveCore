// lane-panel LNP2.3 (LNP-D1…D3, LNP-D6, LNP-D8, LNP-D10, LNP-D12, LNP-D13) — панель «Параметры дорожек» вместо «Списка треков»:
// мастер-деталь по ДОРОЖКАМ, жесты меняют стек на экране — в окне И в отсоединённом окне.
//
// Документ — PCM-фикстура (pcm-voice-fixture.ts): шумовой голос «Meditative voice» и PCM-голос nature-a.wav; без тональных
// голосов раскладка по умолчанию — ОДНА дорожка «Громкость» с обоими, и «Стерео-карта» есть в документе (спрятана по
// умолчанию, PCV-D9). Второй файл — тональный, для смены вкладки.
// Проверки (свидетель — стек на экране активной вкладки и строки самой панели):
//   [A] кнопка «Параметры дорожек» открывает панель; строки — дорожка и общие графики, «Стерео-карта» — скрытая строка (LNP-D13);
//   [B] глаз строки «Стерео-карта» показывает график и прячет обратно;
//   [C] глаз строки дорожки прячет её из стека (строка остаётся, приглушена — LNP-D6) и возвращает;
//   [D] выбор строки открывает форму справа; галка режима «Клипы» в форме меняет число графиков дорожки;
//   [E] снятая галка голоса в форме уводит голос в «Голоса без дорожки»; «+ Дорожка» даёт ему дорожку на экране и
//       выбирает её (LNP-D3);
//   [F] «Раскладка» → «Все голоса в одну дорожку» — в стеке одна дорожка (LNP-D10);
//   [G] скрытая дорожка: выпадашки «Скрытые дорожки» в тулбаре нет; после включения в Настройках → «Внешний вид» →
//       «Параметры дорожек» — есть (LNP-D6, LNP-D13);
//   [H] смена вкладки при открытой панели: строки — другого файла, возврат — свои, выбор строки вернулся (LNP-D12);
//   [I] отсоединённое окно (LNP-D8): глаз строки и галка режима в РЕБЁНКЕ меняют стек ГЛАВНОГО окна.
// До LNP2.3 падает [A]: кнопки «Параметры дорожек» нет (панель звалась «Список треков» и была по голосам).
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-lnp-lane-panel.ts [--headed]
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { ACTIVE_PANEL_SELECTOR, check, finish, gnauralXml, info, waitUntil } from "./et-scenario-kit.ts"
import { createPcmFixtureSandbox } from "./pcm-voice-fixture.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3458)

const sandboxDir = await createPcmFixtureSandbox("lnp-lane-panel")
const tonalPath = join(sandboxDir, "files", "LnpTonal", "lnp-tonal.gnaural")
await mkdir(join(sandboxDir, "files", "LnpTonal"), { recursive: true })
await writeFile(tonalPath, gnauralXml("lnp tonal", [
  { name: "TonalA", entries: [[20, 150, 4], [20, 170, 6]] },
  { name: "TonalB", entries: [[20, 90, 3], [20, 110, 5]] },
]), "utf8")
const sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const pcmPath = join(sandbox.filesDir, "PcmVoiceRef", "PcmVoiceRef.gnaural")
const browser = await chromium.launch({ headless: !headed })

interface Row { readonly id: string; readonly hidden: boolean; readonly selected: boolean; readonly label: string }

/** Строки панели «Параметры дорожек» в этом окне — как их видит человек. */
const rows = async (aPage: Page): Promise<Row[]> => await aPage.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>("[data-lane-panel-row]")].map((aEl) => ({
    id: aEl.getAttribute("data-lane-panel-row") ?? "",
    hidden: aEl.classList.contains("lane-panel__row--hidden"),
    selected: aEl.classList.contains("lane-panel__row--selected"),
    label: (aEl.querySelector(".lane-panel__label")?.textContent ?? "").trim(),
  })))
const laneRows = async (aPage: Page): Promise<Row[]> => (await rows(aPage)).filter((aR) => aR.id.startsWith("lane:"))
/** Дорожки в стеке АКТИВНОЙ вкладки главного окна. */
const stackLaneIds = async (aPage: Page): Promise<string[]> => await aPage.evaluate((aSel) =>
  [...document.querySelectorAll<HTMLElement>(`${aSel} [data-gtrack-lane-wrap]`)].map((aEl) => aEl.getAttribute("data-gtrack-lane-wrap") ?? ""), ACTIVE_PANEL_SELECTOR)
/** Графики дорожки в стеке: каждый помечен data-graph-lane (data-gtrack-lane-wrap — только на первом). */
const laneCanvasCount = async (aPage: Page, aLaneId: string): Promise<number> =>
  await aPage.locator(`${ACTIVE_PANEL_SELECTOR} [data-graph-lane="${aLaneId}"]`).count()
const stereoShown = async (aPage: Page): Promise<boolean> => (await aPage.locator(`${ACTIVE_PANEL_SELECTOR} .overall-stereo-map`).count()) > 0
const rowEye = (aPage: Page, aRowId: string): Locator => aPage.locator(`[data-lane-panel-row="${aRowId}"] .lane-panel__row-eye`).first()
// «Клипы» — режим, который у этой дорожки рисует график наверняка (в ней PCM-голос); у дорожки без тональных голосов
// «База»/«Биения» графика не дают, и галка по ним ничего бы не доказала.
const clipsMode = (aPage: Page): Locator => aPage.locator('[data-lane-panel] .lane-view__mode-box:has-text("Клипы")').first()
const hiddenDropdown = (aPage: Page): Locator => aPage.locator('button[aria-label="Скрытые дорожки"]')

const errors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const main = await context.newPage()
  main.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await main.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await main.waitForTimeout(1000)
  await preloadFixture(main, pcmPath)
  await main.waitForTimeout(2000)

  // [A] Панель «Параметры дорожек».
  const panelButton = main.locator('button[aria-label="Параметры дорожек"]').first()
  const hasButton = await panelButton.isVisible().catch(() => false)
  check("[A] в тулбаре есть кнопка «Параметры дорожек»", hasButton)
  if (!hasButton) throw new Error("кнопки «Параметры дорожек» нет — дальше проверять нечем")
  await panelButton.click()
  const opened = await waitUntil(async () => await rows(main), (aR) => aR.length >= 3, 10_000)
  info(`строки: ${JSON.stringify(opened.value.map((aR) => `${aR.id}${aR.hidden ? "(скр)" : ""}`))}`)
  const lane0 = (await laneRows(main))[0]
  check("[A] панель открыта: строка дорожки и строки общих графиков", lane0 !== undefined && opened.value.some((aR) => aR.id === "overall-wave"))
  if (lane0 === undefined) throw new Error("в панели нет строки дорожки")
  const laneId = lane0.id.slice("lane:".length)
  check("[A] «Стерео-карта» — строка панели, скрытая (её нет в стеке)",
    opened.value.some((aR) => aR.id === "overall-stereo-map" && aR.hidden) && !(await stereoShown(main)))

  // [B] Глаз строки «Стерео-карта».
  await rowEye(main, "overall-stereo-map").click()
  const stereoOn = await waitUntil(async () => await stereoShown(main), (aV) => aV, 10_000)
  check("[B] глаз строки «Стерео-карта» показал график", stereoOn.ok, `за ${stereoOn.ms} мс`)
  await rowEye(main, "overall-stereo-map").click()
  const stereoOff = await waitUntil(async () => await stereoShown(main), (aV) => !aV, 10_000)
  check("[B] повторный клик спрятал его", stereoOff.ok)

  // [C] Глаз строки дорожки.
  check("ПРЕДУСЛОВИЕ: дорожка в стеке", (await stackLaneIds(main)).includes(laneId), JSON.stringify(await stackLaneIds(main)))
  await rowEye(main, lane0.id).click()
  const gone = await waitUntil(async () => await stackLaneIds(main), (aIds) => !aIds.includes(laneId), 10_000)
  check("[C] глаз строки убрал дорожку из стека", gone.ok, JSON.stringify(gone.value))
  check("[C] строка осталась в панели, приглушённой", (await laneRows(main)).some((aR) => aR.id === lane0.id && aR.hidden))
  await rowEye(main, lane0.id).click()
  const back = await waitUntil(async () => await stackLaneIds(main), (aIds) => aIds.includes(laneId), 10_000)
  check("[C] повторный клик вернул дорожку", back.ok)

  // [D] Выбор строки → форма; галка режима добавляет график.
  await main.locator(`[data-lane-panel-row="${lane0.id}"] .lane-panel__label`).click()
  await main.locator("[data-lane-panel] [data-lane-form-voices]").waitFor({ timeout: 10_000 })
  check("[D] выбор строки открыл форму дорожки справа", (await rows(main)).some((aR) => aR.id === lane0.id && aR.selected))
  const canvasesBefore = await laneCanvasCount(main, laneId)
  const clipsWasOn = (await clipsMode(main).getAttribute("aria-checked")) === "true"
  await clipsMode(main).click()
  const more = await waitUntil(async () => await laneCanvasCount(main, laneId), (aN) => (clipsWasOn ? aN < canvasesBefore : aN > canvasesBefore), 10_000)
  check(`[D] галка «Клипы» в форме ${clipsWasOn ? "убрала" : "добавила"} дорожке график`, more.ok, `${canvasesBefore} → ${more.value}`)

  // [E] Голос из дорожки → «Голоса без дорожки» → «+ Дорожка».
  await main.locator('[data-lane-panel] [data-lane-form-voice="1"] .lane-form__voice-box').click()
  const orphan = main.locator('[data-lane-panel-orphan="1"]')
  const orphaned = await waitUntil(async () => await orphan.count(), (aN) => aN === 1, 10_000)
  check("[E] снятая галка увела nature-a.wav в «Голоса без дорожки»", orphaned.ok)
  const lanesBeforeAdd = (await stackLaneIds(main)).length
  await orphan.locator(".lane-panel__add-lane").click()
  const added = await waitUntil(async () => await stackLaneIds(main), (aIds) => aIds.length === lanesBeforeAdd + 1, 10_000)
  check("[E] «+ Дорожка» дала голосу дорожку в стеке", added.ok, `${lanesBeforeAdd} → ${added.value.length}`)
  const selectedAfterAdd = (await rows(main)).find((aR) => aR.selected)
  check("[E] новая дорожка выбрана в панели", selectedAfterAdd?.label.includes("nature-a.wav") === true, selectedAfterAdd?.label ?? "нет выбора")
  check("[E] голосов без дорожки не осталось", (await orphan.count()) === 0)

  // [F] «Раскладка» → «Все голоса в одну дорожку».
  await main.locator("[data-lane-panel] .lane-panel__layout").click()
  await main.locator('[data-lane-panel-preset="merge-all"]').click()
  const merged = await waitUntil(async () => await stackLaneIds(main), (aIds) => aIds.length === 1, 10_000)
  check("[F] «Все голоса в одну дорожку» — в стеке одна дорожка", merged.ok, JSON.stringify(merged.value))

  // [G] Выпадашка «Скрытые дорожки» — только по настройке.
  const onlyLane = (await laneRows(main))[0]!
  await rowEye(main, onlyLane.id).click()
  await waitUntil(async () => await stackLaneIds(main), (aIds) => aIds.length === 0, 10_000)
  await main.waitForTimeout(400)
  check("[G] дорожка скрыта, а выпадашки «Скрытые дорожки» по умолчанию нет", (await hiddenDropdown(main).count()) === 0)
  await main.locator('button:has-text("Меню")').first().click({ timeout: 15_000 })
  await main.locator('.q-item:has-text("Настройки")').first().click({ timeout: 15_000 })
  await main.locator('.q-item:has-text("Внешний вид")').first().click({ timeout: 15_000 })
  const flag = main.locator('[data-lane-flag="hidden-toolbar-dropdown"] .q-toggle').first()
  await flag.waitFor({ timeout: 15_000 })
  await flag.click()
  await main.keyboard.press("Escape")
  const dropdown = await waitUntil(async () => await hiddenDropdown(main).count(), (aN) => aN === 1, 10_000)
  check("[G] после включения в Настройках выпадашка есть", dropdown.ok)
  // Escape закрыл «Настройки» — и плавающие панели тоже (команда окна); панель «Параметры дорожек» открывается снова.
  if ((await main.locator("[data-lane-panel]").count()) === 0) await panelButton.click()
  await waitUntil(async () => await rows(main), (aR) => aR.length > 0, 10_000)
  await rowEye(main, onlyLane.id).click()
  await waitUntil(async () => await stackLaneIds(main), (aIds) => aIds.length === 1, 10_000)
  // Выбираем дорожку — её выбор должен вернуться после смены вкладки.
  await main.locator(`[data-lane-panel-row="${onlyLane.id}"] .lane-panel__label`).click()
  await waitUntil(async () => await rows(main), (aR) => aR.some((aRow) => aRow.selected), 5_000)

  // [H] Смена вкладки при открытой панели.
  await preloadFixture(main, tonalPath)
  const tonalRows = await waitUntil(async () => await laneRows(main), (aR) => aR.some((aRow) => aRow.label.includes("TonalA")), 15_000)
  check("[H] другая вкладка — строки её файла", tonalRows.ok && !tonalRows.value.some((aR) => aR.label.includes("nature-a.wav")), JSON.stringify(tonalRows.value.map((aR) => aR.label)))
  check("[H] выбор чужого файла на другой вкладке не показан", !tonalRows.value.some((aR) => aR.selected))
  await preloadFixture(main, pcmPath)
  const pcmRows = await waitUntil(async () => await laneRows(main), (aR) => aR.some((aRow) => aRow.label.includes("nature-a.wav")), 15_000)
  check("[H] возврат — строки своего файла", pcmRows.ok)
  check("[H] выбор строки вернулся вместе с вкладкой", pcmRows.value.some((aR) => aR.id === onlyLane.id && aR.selected), JSON.stringify(pcmRows.value))

  // [I] Отсоединённое окно.
  const panelWindow = main.locator(".panel-window:has([data-lane-panel])")
  await panelWindow.locator(".panel-window__dock-menu-btn").click()
  await main.locator(".q-menu .panel-minimap").waitFor({ timeout: 5_000 })
  const [child] = await Promise.all([
    context.waitForEvent("page"),
    main.locator('.q-menu .q-item:has-text("Отдельное окно")').click(),
  ])
  child.on("pageerror", (aError) => errors.push(`[ребёнок] pageerror: ${String(aError)}`))
  await child.waitForLoadState()
  const childRows = await waitUntil(async () => await laneRows(child), (aR) => aR.length > 0, 20_000)
  check("[I] панель уехала в отдельное окно и показывает строки", childRows.ok && (await main.locator("[data-lane-panel]").count()) === 0)
  const childLane = childRows.value[0]!
  const childLaneId = childLane.id.slice("lane:".length)
  await rowEye(child, childLane.id).click()
  const childHid = await waitUntil(async () => await stackLaneIds(main), (aIds) => !aIds.includes(childLaneId), 10_000)
  check("[I] глаз строки в ОТСОЕДИНЁННОМ окне убрал дорожку из стека ГЛАВНОГО", childHid.ok)
  await rowEye(child, childLane.id).click()
  const childBack = await waitUntil(async () => await stackLaneIds(main), (aIds) => aIds.includes(childLaneId), 10_000)
  check("[I] и вернул её", childBack.ok)
  await child.locator(`[data-lane-panel-row="${childLane.id}"] .lane-panel__label`).click()
  await child.locator("[data-lane-panel] [data-lane-form-voices]").waitFor({ timeout: 10_000 })
  const childCanvasesBefore = await laneCanvasCount(main, childLaneId)
  const childClipsWasOn = (await clipsMode(child).getAttribute("aria-checked")) === "true"
  await clipsMode(child).click()
  const childMore = await waitUntil(async () => await laneCanvasCount(main, childLaneId),
    (aN) => (childClipsWasOn ? aN < childCanvasesBefore : aN > childCanvasesBefore), 10_000)
  check("[I] галка «Клипы» в ОТСОЕДИНЁННОМ окне поменяла графики дорожки в ГЛАВНОМ", childMore.ok, `${childCanvasesBefore} → ${childMore.value}`)

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-lnp-lane-panel", "панель «Параметры дорожек»: жесты в окне и в отсоединённом окне меняют стек")
