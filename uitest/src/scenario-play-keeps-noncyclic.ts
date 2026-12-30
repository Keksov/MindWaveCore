// F-0179 (QA-I130, T-242) — ЗАМОК: ВОСПРОИЗВЕДЕНИЕ НЕ ДЕЛАЕТ РАСПИСАНИЕ ЦИКЛИЧЕСКИМ. И подсказка о последней точке.
//
// Владелец, 2026-12-27: «Почему нельзя изменить базовую частоту у второй точки в SAM графике? Она всегда
// возврщается в прежнее значение, как через график так и через таблицу»; «да, исправь ошибку с воспроизведением и
// добавь подсказку».
//
// Голос звучит с громкостью 0: движок играет по-настоящему, но в колонках тишина.
//
//   [1] не циклический файл, голос из двух точек: у последней подсказки нет, её частота правится;
//   [2] «Воспроизвести» и «Стоп»: отметка в файле цела, лишней точки нет, последняя точка правится и дальше;
//   [3] цикличность включена в «Свойствах проекта»: подсказка есть у последней точки в панели, в таблице выбранных
//       точек, в «Редакторе трека» и у второй точки диалога «Добавить голос…»; у первой точки её нет.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-play-keeps-noncyclic.ts [--headed] [--shots=<папка>]
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { findVertex } from "./canvas-drag.ts"
import {
  check, finish, gnauralXml, newRunMark, openAppWindow, removeOwnSandbox, say, storeView, transportButton, waitUntil,
} from "./et-scenario-kit.ts"
import { waitFileContent } from "./file-wait.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const shotsDir = process.argv.find((aArg) => aArg.startsWith("--shots="))?.slice("--shots=".length)
const PORT = uitestPort(3499)
const DURATION = 60
const FLAG = /<mindwave_cyclic>\s*0\s*<\/mindwave_cyclic>/u

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свою фикстуру")
if (shotsDir !== undefined) await mkdir(shotsDir, { recursive: true })
const runMark = newRunMark()
const sandboxDir = join(tmpdir(), "mindwave-uitest", `noncyclic-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })

const shot = async (aPage: Page, aName: string): Promise<void> => {
  if (shotsDir !== undefined) await aPage.screenshot({ path: join(shotsDir, `${aName}.png`) })
}
/** Базовые частоты записей голоса в файле. */
const bases = (aXml: string): number[] => [...aXml.matchAll(/<entry\b[^>]*\bbasefreq="([^"]+)"/gu)].map((aM) => Number(aM[1]))

try {
  const file = join(sandbox.filesDir, `noncyclic-${runMark}.gnaural`)
  await writeFile(file, gnauralXml("noncyclic", [{ name: `V-${runMark}`, entries: [[DURATION, 210, 5], [0, 210, 5]] }])
    .replace(/volume_left="0\.5" volume_right="0\.5"/gu, 'volume_left="0" volume_right="0"')
    .replace("  <voice>", "  <mindwave_cyclic>0</mindwave_cyclic>\n  <voice>"), "utf8")
  const { page, errors } = await openAppWindow(browser, sandbox, {
    floatingPanels: { "point-inspector": { x: 1330, y: 120, w: 340, h: 520 }, "track-list": { x: 1000, y: 700, w: 300, h: 200 } },
  })
  await preloadFixture(page, file)
  await page.locator("[data-gtrack-lane-bar]").first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)

  const canvas = page.locator("canvas.gtrack-view__canvas").first()
  const panel = page.locator(".point-inspector-panel").first()
  const hint = panel.locator("[data-point-mirrors-first]")
  const baseField = panel.locator('[data-step-field="baseFreq"]:not(td) input')
  const clickPoint = async (aSec: number, aShift = false): Promise<void> => {
    const hit = await findVertex(page, canvas, aSec, { durationSec: DURATION })
    if (hit === null) throw new Error(`точка на ${aSec} с не найдена`)
    const box = (await canvas.boundingBox())!
    // Крайняя точка стоит на самом краю холста: клик — на два пикселя внутрь.
    const x = Math.min(box.width - 2, Math.max(2, hit.x))
    if (aShift) await page.keyboard.down("Shift")
    await page.mouse.click(box.x + x, box.y + hit.y)
    if (aShift) await page.keyboard.up("Shift")
    await page.waitForTimeout(400)
  }
  const pointCount = async (): Promise<number> =>
    Number(/\/\s*(\d+)/u.exec(await panel.locator(".point-inspector-panel__identity").innerText())?.[1] ?? "NaN")
  const setLastBase = async (aValue: number): Promise<string> => {
    await baseField.fill(String(aValue))
    await baseField.press("Enter")
    return await waitFileContent(file, (aXml) => bases(aXml).at(-1) === aValue, 10_000) ?? await readFile(file, "utf8")
  }

  say("── 1. не циклический файл")
  await clickPoint(DURATION)
  await baseField.waitFor({ timeout: 10_000 })
  check("[1] предусловие: выбрана вторая точка из двух", (await pointCount()) === 2 && (await panel.locator("[data-point-number]").getAttribute("data-point-number")) === "2")
  check("[1] подсказки у последней точки нет", (await hint.count()) === 0)
  let xml = await setLastBase(150)
  check("[1] частота последней точки правится", bases(xml).join("/") === "210/150" && FLAG.test(xml), bases(xml).join("/"))

  say("── 2. воспроизведение")
  // Эхо своей записи (вотчер, ~0,3 с) обязано отойти ДО пуска: пришедшее после него перечитывание файла вернуло бы
  // модели потерянный признак, и сценарий был бы зелёным на дефектном коде (так и вышло при первой проверке замка).
  await page.waitForTimeout(2500)
  await transportButton(page, "play_arrow").click({ timeout: 15_000 })
  const playing = await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "playing" && aV.positionSec > 0.5, 60_000)
  if (!playing.ok) throw new Error(`движок не заиграл (нет звукового устройства?): ${playing.value.remoteTransportState}`)
  await transportButton(page, "stop").click({ timeout: 15_000 })
  await waitUntil(() => storeView(page), (aV) => aV.remoteTransportState === "idle", 20_000)
  await page.waitForTimeout(1500)
  await clickPoint(DURATION)
  check("[2] лишней точки не появилось", (await pointCount()) === 2, `точек ${await pointCount()}`)
  check("[2] подсказки по-прежнему нет", (await hint.count()) === 0)
  xml = await setLastBase(170)
  check("[2] частота последней точки правится и после воспроизведения", bases(xml).join("/") === "210/170", bases(xml).join("/"))
  check("[2] отметка «не циклическое» в файле цела", FLAG.test(xml))
  await shot(page, "2-after-play")

  say("── 3. цикличность включена")
  await page.locator('button[aria-label="Свойства проекта"]').first().click()
  const toggle: Locator = page.locator('[data-testid="schedule-props-cyclic"]').first()
  await toggle.click({ timeout: 10_000 })
  xml = await waitFileContent(file, (aXml) => !FLAG.test(aXml), 10_000) ?? ""
  check("[3] предусловие: отметки в файле больше нет", xml !== "")
  await page.locator('.panel-window:has([data-testid="schedule-props-cyclic"]) .panel-window__titlebar .q-btn:has(i:text-is("close"))').first().click()
  await toggle.waitFor({ state: "detached", timeout: 10_000 })
  await clickPoint(DURATION)
  await baseField.waitFor({ timeout: 10_000 })
  const text = (await hint.count()) === 1 ? await hint.innerText() : ""
  check("[3] в панели у последней точки — подсказка", text.includes("последняя точка повторяет первую") && text.includes("«Циклическое расписание»"), text)
  // Мера — та же форма без подсказки: подсказка вправе занять место, но не увести поля под прокрутку.
  const room = await panel.evaluate((aRoot) => {
    const body = aRoot.querySelector<HTMLElement>(".point-inspector-panel__body")!
    const note = aRoot.querySelector<HTMLElement>("[data-point-mirrors-first]")
    const over = (): string => `${aRoot.scrollWidth - aRoot.clientWidth}/${body.scrollWidth - body.clientWidth}/${body.scrollHeight - body.clientHeight}`
    const withNote = over()
    const noteHeight = note?.offsetHeight ?? 0
    if (note !== null) note.style.display = "none"
    const without = over()
    if (note !== null) note.style.display = ""
    return { withNote, without, noteHeight }
  })
  check("[3] форма с подсказкой помещается в окно без прокрутки", room.withNote === room.without, JSON.stringify(room))
  await shot(page, "3-point")
  await clickPoint(0)
  check("[3] у первой точки подсказки нет", (await waitUntil(() => hint.count(), (aN) => aN === 0, 5000)).ok)
  await clickPoint(DURATION, true)
  await panel.locator(".point-table").waitFor({ timeout: 10_000 })
  check("[3] в таблице выбранных точек подсказка под строками", (await panel.locator(".point-table [data-point-mirrors-first]").count()) === 1)
  /** Текст подсказки целиком внутри видимой части таблицы — и до прокрутки вбок, и после. Прокрутка дробная: край уходит на долю пикселя. */
  const noteInside = async (aRoot: Locator): Promise<string> => await aRoot.locator(".point-table__table").first().evaluate((aBox) => {
    const parts: string[] = []
    for (const left of [0, aBox.scrollWidth]) {
      aBox.scrollLeft = left
      const box = aBox.getBoundingClientRect()
      const note = aBox.querySelector("[data-point-mirrors-first] div")!.getBoundingClientRect()
      parts.push(note.width > 50 && note.left >= box.left - 1 && note.right <= box.left + aBox.clientWidth + 1 ? "да" : `нет ${Math.round(note.left - box.left)}…${Math.round(note.right - box.left)} из ${aBox.clientWidth}`)
    }
    const scrolled = aBox.scrollLeft
    aBox.scrollLeft = 0
    return `${parts.join("/")}, прокрутка ${Math.round(scrolled)}`
  })
  const inside = await noteInside(panel)
  check("[3] подсказка в узкой таблице видна целиком, без прокрутки вбок и после неё", inside.startsWith("да/да"), inside)
  await shot(page, "3-table")

  await page.locator('.audio-page__spectrogram-header button:has(i:text-is("person_add"))').first().click()
  const confirm = page.locator('[data-testid="voice-create-confirm"]').first()
  await confirm.waitFor({ timeout: 20_000 })
  const forms = page.locator(".voice-create__point")
  const marks = await forms.evaluateAll((aForms) => aForms.map((aEl) => aEl.querySelectorAll("[data-point-mirrors-first]").length))
  check("[3] в «Добавить голос…» подсказка — у второй точки", marks.join("/") === "0/1", marks.join("/"))
  await shot(page, "3-create")
  await page.locator('[data-testid="voice-create-cancel"]').first().click()
  await confirm.waitFor({ state: "detached", timeout: 10_000 })

  // Кнопкой, а не помощником оснастки: тот принял бы ячейку открытой таблицы выбранных точек за редактор.
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  await page.locator(".track-editor-view .point-table").first().waitFor({ timeout: 20_000 })
  const editorHint = page.locator(".track-editor-view [data-point-mirrors-first]")
  check("[3] в «Редакторе трека» подсказка под строками", (await waitUntil(() => editorHint.count(), (aN) => aN === 1, 10_000)).ok, `${await editorHint.count()}`)
  await shot(page, "3-editor")
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
  await removeOwnSandbox(sandboxDir, "noncyclic-")
}
finish("scenario-play-keeps-noncyclic", "воспроизведение не меняет цикличность; о последней точке циклического расписания форма, таблицы и диалог говорят словами")
