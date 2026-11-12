// lane-panel LNP1.2 (LNP-D5, владелец п. 3: «В «Свойства проекта»») — настройки редактора переехали из низа «Списка
// треков» в «Свойства проекта», раздел «Редактор», и ДЕЙСТВУЮТ оттуда на редактор.
//
// Проверки:
//   [1] в «Списке треков» (с LNP2.3 — панель «Параметры дорожек») трёх настроек больше нет (ни «Перенос точек», ни «Шкала
//       базовой частоты», ни флажка «Показывать выбранную точку»);
//   [2] в «Свойствах проекта» есть раздел «Редактор» со всеми тремя;
//   [3] шкала базовой частоты: «Линейная» перерисовывает дорожку голоса A (картинка канвы меняется — ось и кривая
//       строятся иначе), «Логарифмическая» возвращает прежнюю картинку. Свидетель — пиксели самой канвы, мера —
//       ДОЛЯ различающихся пикселей с порогом видимости, а не точное равенство (память exact-equality-on-float);
//   [4] режим переноса «В пределах соседей»: точку t=10 голоса A тащат к t=32 мимо соседки t=25 — в файле порядок
//       точек не изменился (нетронутая 200 осталась третьей), точка не ушла дальше соседки (entry[0].duration в
//       (10, 25]; замер 2026-11-11 — встаёт ровно на t=25);
//   [5] режим «Через соседа» (из того же раздела): точку t=12 голоса B тащат к t=40 мимо соседки t=30 — в файле
//       точки переставились (нетронутая соседка 100 стала второй). Контроль к [4]: тот же жест, другой режим —
//       другой результат. Значение САМОЙ перетащенной точки не сверяется: захват идёт по строке скана, а не по
//       центру вершины, и драг законно сдвигает и его.
// «Показывать выбранную точку» на новом месте стережёт T-89 (scenario-viewport-follow-point.ts, части 5–6).
// До LNP1.2 падают [1] и [2] (настройки внизу «Списка треков», раздела «Редактор» нет), а [3]–[5] — по отсутствию
// контролов.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-lnp-editor-settings.ts [--headed]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, laneCanvases, laneDurationSecFromFile } from "./canvas-drag.ts"
import { check, finish, info, waitUntil } from "./et-scenario-kit.ts"
import { readCanvas, type CanvasPixels } from "./pcm-clip-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3457)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lnp-editor-settings-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
// points.gnaural: голос A — точки t=0(140),10(160),25(200),45(180); голос B — t=0(90),12(110),30(100).
const fixture = sandbox.fixturePaths[0]!

interface Entry { readonly duration: number; readonly base: number }

/** Точки голосов ПО ФАЙЛУ (write-through кладёт правки редактора в исходный .gnaural, JF-D2). */
async function fileVoices(): Promise<Entry[][]> {
  const xml = await readFile(fixture, "utf8")
  return [...xml.matchAll(/<voice>([\s\S]*?)<\/voice>/gu)].map((aVoice) =>
    [...aVoice[1]!.matchAll(/<entry\b[^>]*\bduration="(-?[\d.]+)"[^>]*\bbasefreq="(-?[\d.]+)"/gu)]
      .map((aM) => ({ duration: Number(aM[1]), base: Number(aM[2]) })))
}

/** Доля пикселей, различающихся заметно (порог видимости ~8/255 по любому каналу). */
function differingShare(aLeft: CanvasPixels, aRight: CanvasPixels): number {
  if (aLeft.data.length !== aRight.data.length || aLeft.data.length === 0) return 1
  let differing = 0
  for (let i = 0; i < aLeft.data.length; i += 4) {
    if (Math.abs(aLeft.data[i]! - aRight.data[i]!) > 8
      || Math.abs(aLeft.data[i + 1]! - aRight.data[i + 1]!) > 8
      || Math.abs(aLeft.data[i + 2]! - aRight.data[i + 2]!) > 8) differing += 1
  }
  return differing / (aLeft.data.length / 4)
}

const propsButton = (aPage: Page): Locator => aPage.locator('button[aria-label="Свойства проекта"]').first()
// LNP2.3: «Список треков» стал панелью «Параметры дорожек» — та же кнопка тулбара, новая подпись.
const listButton = (aPage: Page): Locator => aPage.locator('button[aria-label="Параметры дорожек"]').first()
const editorSection = (aPage: Page): Locator => aPage.locator("[data-schedule-props-editor]").first()
const settingButton = (aPage: Page, aSetting: string, aLabel: string): Locator =>
  aPage.locator(`[data-editor-setting="${aSetting}"] button:has-text("${aLabel}")`).first()

/** Открыть/закрыть панель тумблером тулбара и дождаться её состояния (aria-expanded кнопки). */
async function setPanel(aButton: Locator, aOpen: boolean): Promise<void> {
  if (((await aButton.getAttribute("aria-expanded")) === "true") !== aOpen) await aButton.click()
  await waitUntil(async () => await aButton.getAttribute("aria-expanded"), (aV) => aV === String(aOpen), 5_000)
}

/** Канва голоса A без наведения (подсветка вершины под курсором меняла бы картинку). */
async function laneA(aPage: Page): Promise<CanvasPixels> {
  await aPage.mouse.move(1, 1)
  await aPage.waitForTimeout(150)
  return await readCanvas(laneCanvases(aPage).first())
}

const errors: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2000)
  const duration = await laneDurationSecFromFile(fixture)
  check("ПРЕДУСЛОВИЕ: две дорожки голосов на экране", (await laneCanvases(page).count()) === 2, `канв ${await laneCanvases(page).count()}`)

  // [1] «Параметры дорожек» (бывший «Список треков») — без настроек редактора.
  await setPanel(listButton(page), true)
  const list = page.locator("[data-lane-panel]").first()
  await list.waitFor({ timeout: 5_000 })
  const listText = await list.innerText()
  check("[1] панель «Параметры дорожек» открыта и показывает голоса", listText.includes("uitest voice A"), listText.slice(0, 80))
  check("[1] в панели «Параметры дорожек» нет «Перенос точек» и «Шкала базовой частоты»",
    !listText.includes("Перенос точек") && !listText.includes("Шкала базовой частоты"))
  check("[1] в панели «Параметры дорожек» нет флажка «Показывать выбранную точку»", (await list.locator("[data-follow-viewport]").count()) === 0)
  await setPanel(listButton(page), false)

  // [2] «Свойства проекта» → «Редактор».
  const before = await laneA(page)
  await setPanel(propsButton(page), true)
  const section = editorSection(page)
  const sectionShown = await section.isVisible().catch(() => false)
  check("[2] в «Свойствах проекта» есть раздел «Редактор»", sectionShown)
  if (!sectionShown) throw new Error("раздела «Редактор» нет — дальше проверять нечем")
  const sectionText = await section.innerText()
  check("[2] в разделе все три настройки",
    sectionText.includes("Перенос точек") && sectionText.includes("Шкала базовой частоты")
      && (await section.locator("[data-follow-viewport]").count()) === 1,
    sectionText.replace(/\s+/gu, " ").slice(0, 160))

  // [3] Шкала базовой частоты действует на дорожку.
  await settingButton(page, "base-scale", "Линейная").click()
  const linear = await waitUntil(async () => await laneA(page), (aPx) => differingShare(before, aPx) > 0.002, 5_000)
  const linearShare = differingShare(before, linear.value)
  check("[3] «Линейная» перерисовала дорожку голоса A", linearShare > 0.002, `различается ${(linearShare * 100).toFixed(2)}% пикселей`)
  await settingButton(page, "base-scale", "Логарифмическая").click()
  const back = await waitUntil(async () => await laneA(page), (aPx) => differingShare(before, aPx) < 0.0005, 5_000)
  const backShare = differingShare(before, back.value)
  check("[3] «Логарифмическая» вернула прежнюю картинку", backShare < 0.0005, `различается ${(backShare * 100).toFixed(3)}% пикселей`)

  // [4] «В пределах соседей»: точка не проходит сквозь соседку.
  await settingButton(page, "point-drag-mode", "В пределах соседей").click()
  await page.waitForTimeout(300)
  await setPanel(propsButton(page), false) // панель не должна лежать поверх канвы во время жеста
  const filesBefore = await fileVoices()
  check("ПРЕДУСЛОВИЕ: в файле голос A — базы 140, 160, 200, 180", filesBefore[0]?.map((aE) => aE.base).join(",") === "140,160,200,180",
    JSON.stringify(filesBefore[0]))
  await dragVertex(page, laneCanvases(page).first(), 10, 32, { durationSec: duration }, { steps: 10 })
  const clamped = await waitUntil(fileVoices, (aV) => aV[0]?.[0]?.duration !== 10, 10_000)
  const a = clamped.value[0] ?? []
  info(`голос A после переноса: ${JSON.stringify(a)}`)
  check("[4] точка сдвинулась (entry[0].duration > 10)", (a[0]?.duration ?? 0) > 10, String(a[0]?.duration))
  // Перетащенная точка законно меняет и значение (захват — по строке скана, не по центру вершины), поэтому
  // порядок читается по НЕТРОНУТЫМ соседкам: 200 осталась третьей, а перетащенная — второй, не дальше t=25.
  check("[4] «В пределах соседей»: порядок точек тот же, точка не ушла дальше соседки t=25",
    a.length === 4 && a[0]?.base === 140 && Math.abs((a[1]?.base ?? 0) - 160) < 20 && a[2]?.base === 200 && a[3]?.base === 180
      && (a[0]?.duration ?? 99) <= 25,
    `базы ${a.map((aE) => aE.base).join(",")}, entry[0].duration ${a[0]?.duration}`)

  // [5] «Через соседа» — тот же жест на голосе B переставляет точки.
  await setPanel(propsButton(page), true)
  await settingButton(page, "point-drag-mode", "Через соседа").click()
  await page.waitForTimeout(300)
  await setPanel(propsButton(page), false)
  check("ПРЕДУСЛОВИЕ: в файле голос B — базы 90, 110, 100", clamped.value[1]?.map((aE) => aE.base).join(",") === "90,110,100",
    JSON.stringify(clamped.value[1]))
  await dragVertex(page, laneCanvases(page).nth(1), 12, 40, { durationSec: duration }, { steps: 10 })
  const crossed = await waitUntil(fileVoices, (aV) => aV[1]?.[0]?.duration !== 12, 10_000)
  const b = crossed.value[1] ?? []
  info(`голос B после переноса: ${JSON.stringify(b)}`)
  // Та же оговорка: свидетель — нетронутая соседка (база 100, была на t=30), которая стала ВТОРОЙ точкой.
  check("[5] «Через соседа»: точка прошла сквозь соседку — соседка (100, t=30) стала второй",
    b.length === 3 && b[0]?.base === 90 && b[0]?.duration === 30 && b[1]?.base === 100,
    `базы ${b.map((aE) => aE.base).join(",")}, entry[0].duration ${b[0]?.duration}`)

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-lnp-editor-settings", "настройки редактора живут в «Свойствах проекта» и действуют на редактор")
