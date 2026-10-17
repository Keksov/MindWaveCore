// PN1.4 (point-number-nav) — замок навигации по номеру точки в «Параметрах точки».
//
// Что доказывается (план docs/point-number-nav, решения PN-D2/PN-D3/PN-D9/PN-D10):
//   1. редактор позиционного номера ходит по точкам голоса: набор + Enter и клавиши
//      ArrowUp/ArrowDown (у нативных стрелок спиннера нет селектора, а mouse.* адресует вьюпорт —
//      probe-drag-needs-scroll; клавиши бьют в тот же @change, PN-D3). Селекция сверяется ПО МОДЕЛИ
//      (снапшот-производные data-point-number и поле «Время»), не по пикселям кружка: до
//      viewport-follow-point целевая точка законно бывает вне вьюпорта;
//   2. кламп: «99» → последняя точка И переход (owner req 3.4); «99» на ПОСЛЕДНЕЙ точке → в поле N,
//      не «99» (немедленный локальный пересев, PN-D3 — снапшот в этом случае не приходит);
//      «0» → первая; ArrowDown на первой — стоит (min=1);
//   3. PN-D11/PN-D12 (с NP-D21, F-0101): удаление предпоследней точки оставляет голосу ОДНУ точку — в файле
//      одна запись duration="0", строка «[1]/1» видна, редактор неактивен (QA-I68). До NP1.1 одинокая
//      точка не образовывала сегмента и голос пустел эхом записи — строка скрывалась целиком; теперь
//      требование владельца «шагать некуда» держит неактивный редактор (disable при pointCount===1);
//   4. ОТСОЕДИНЁННОЕ окно (линия TD3.3, прецедент scenario-detached-editor-journal): правка поля
//      формы, следом сразу переход и «протухший» blur — значения СТАРОЙ точки не попадают в НОВУЮ
//      (pristine-guard формы, PN-D9/PN1.0). Свидетель — файл на диске, не DOM.
//
// Запуск: node src/scenario-point-number-nav.ts [--headed]
import { readFile, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { findVertex, laneCanvases, laneDurationSecFromFile } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `point-number-nav-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]! // points.gnaural: голос A — 4 entry = 5 точек (t=0,10,25,45,60)

/** Первый <voice>-блок файла — свидетель сценария 4 (правки голоса A). */
const voiceABlock = async (): Promise<string> => {
  const xml = await readFile(fixture, "utf8")
  return xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
}
const voiceAFreqs = async (): Promise<string[]> =>
  [...(await voiceABlock()).matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/gu)].map((aMatch) => aMatch[1]!)

/** Ждать, пока файл ПЕРЕСТАНЕТ меняться (write-through пишет с дебаунсом — мера T-11). */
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

/** Снапшот-производный номер точки (модельный свидетель: data-point-number на корне строки). */
const modelNumber = async (aRoot: Page | Locator): Promise<string> => {
  const row = (aRoot as Page).locator(".point-inspector-panel__identity")
  return (await row.first().getAttribute("data-point-number")) ?? ""
}
/** Редактор номера: стабильный хук data-point-number-editor (заведён PN1.3 ровно для проб). */
const numberInput = (aRoot: Page | Locator): Locator =>
  (aRoot as Page).locator("input[data-point-number-editor], [data-point-number-editor] input").first()
const timeInput = (aRoot: Page | Locator): Locator =>
  (aRoot as Page).locator('span[data-step-field="timeSec"] input').first()
const baseInput = (aRoot: Page | Locator): Locator =>
  (aRoot as Page).locator('span[data-step-field="baseFreq"] input').first()

const errors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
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

  const durationA = await laneDurationSecFromFile(fixture)
  info(`длительность голоса A по файлу: ${durationA}с`)

  // Открыть «Параметры точки» и нацелить на вершину голоса A (t=25 — точка №3 из 5).
  await main.locator('button[aria-expanded]:has(i:text-is("adjust"))').first().click()
  await main.waitForTimeout(800)
  const canvasA = laneCanvases(main).first()
  const boxA = await canvasA.boundingBox()
  if (boxA === null) throw new Error("канвы дорожки A нет")
  const hitA = await findVertex(main, canvasA, 25, { durationSec: durationA })
  if (hitA === null) throw new Error("вершина t=25 не найдена")
  await main.mouse.click(boxA.x + hitA.x, boxA.y + hitA.y)
  await main.waitForTimeout(800)

  const editor = numberInput(main)
  await editor.waitFor({ timeout: 10_000 })
  check("редактор номера в строке идентификации есть (data-point-number-editor)", (await editor.count()) === 1)
  check(
    "значение редактора совпадает с модельным номером (data-point-number)",
    (await editor.inputValue()) === (await modelNumber(main)),
    `${await editor.inputValue()} vs ${await modelNumber(main)}`,
  )
  check("max редактора = числу точек голоса (5)", (await editor.getAttribute("max")) === "5",
    `max=${await editor.getAttribute("max")}`)

  // --- 1. Набор + Enter: переход по модели -------------------------------------------------------
  await editor.fill("2")
  await editor.press("Enter")
  await main.waitForTimeout(600)
  check("набор «2» + Enter: модельный номер стал 2", (await modelNumber(main)) === "2")
  check("набор «2» + Enter: форма показывает точку t=10 (модельные значения)",
    (await timeInput(main).inputValue()) === "10", `время ${await timeInput(main).inputValue()}`)

  // --- 2. Клавиши спиннера: ArrowUp/ArrowDown бьют в тот же @change (PN-D3) ---------------------
  await editor.focus()
  await editor.press("ArrowUp")
  await main.waitForTimeout(600)
  check("ArrowUp: модельный номер 3, селекция следует за спиннером", (await modelNumber(main)) === "3")
  check("ArrowUp: форма показывает точку t=25", (await timeInput(main).inputValue()) === "25",
    `время ${await timeInput(main).inputValue()}`)
  await editor.press("ArrowDown")
  await main.waitForTimeout(600)
  check("ArrowDown: модельный номер снова 2", (await modelNumber(main)) === "2")

  // --- 3. Кламп: «99» → последняя точка И переход (owner req 3.4) --------------------------------
  await editor.fill("99")
  await editor.press("Enter")
  await main.waitForTimeout(600)
  check("«99» + Enter: кламп к границе И переход — модельный номер 5", (await modelNumber(main)) === "5")
  check("«99» + Enter: в поле 5, не 99", (await editor.inputValue()) === "5",
    `в поле ${await editor.inputValue()}`)
  check("«99» + Enter: форма показывает последнюю точку t=60", (await timeInput(main).inputValue()) === "60",
    `время ${await timeInput(main).inputValue()}`)

  // «99» на ПОСЛЕДНЕЙ точке: селекция и pointNumber не меняются, снапшот не приходит —
  // поле обязан пересеять НЕМЕДЛЕННЫЙ локальный кламп (PN-D3), иначе «99» застревает.
  await editor.fill("99")
  await editor.press("Enter")
  await main.waitForTimeout(600)
  check("«99» на последней точке: в поле снова 5 (локальный пересев без снапшота)",
    (await editor.inputValue()) === "5", `в поле ${await editor.inputValue()}`)
  check("«99» на последней точке: модельный номер остался 5", (await modelNumber(main)) === "5")

  await editor.fill("0")
  await editor.press("Enter")
  await main.waitForTimeout(600)
  check("«0» + Enter: кламп к 1 — первая точка", (await modelNumber(main)) === "1")
  check("«0» + Enter: форма показывает точку t=0", (await timeInput(main).inputValue()) === "0",
    `время ${await timeInput(main).inputValue()}`)
  await editor.focus()
  await editor.press("ArrowDown")
  await main.waitForTimeout(500)
  check("ArrowDown на первой точке: min=1 держит — номер остался 1",
    (await modelNumber(main)) === "1" && (await editor.inputValue()) === "1",
    `в поле ${await editor.inputValue()}`)

  // --- 4. Нижняя граница (PN-D11): удаление до двух точек — редактор жив; предпоследняя точка
  //        уходит вместе с последней (сегмента больше нет), строка скрывается целиком ------------
  const canvasB = laneCanvases(main).nth(1)
  const boxB = await canvasB.boundingBox()
  if (boxB === null) throw new Error("канвы дорожки B нет")
  const hitB = await findVertex(main, canvasB, 12, { durationSec: 60 })
  if (hitB === null) throw new Error("вершина голоса B (t=12) не найдена")
  await main.mouse.click(boxB.x + hitB.x, boxB.y + hitB.y)
  await main.waitForTimeout(800)
  check("цель переехала на голос B (4 точки)", (await editor.getAttribute("max")) === "4",
    `max=${await editor.getAttribute("max")}`)
  const deleteBtn = main.locator('.point-inspector-panel__actions button:has(i:text-is("delete"))').first()
  for (let i = 0; i < 2; i += 1) {
    await deleteBtn.click()
    await main.waitForTimeout(500)
  }
  check("голос B доведён до двух точек — редактор ещё жив и активен",
    (await editor.getAttribute("max")) === "2" && !(await editor.isDisabled()),
    `max=${await editor.getAttribute("max")}`)
  await deleteBtn.click()
  // F-0101: предпосылка PN-D11 «одинокая точка не образует сегмента — голос пустеет» снята планом
  // new-project (NP1.1/NP1.6, NP-D21; QA-I68 — «ноль, одну, много: порога „минимум две“ нет ни в
  // одном слое»): одна точка — ровный тон на всё расписание, ОДНА запись duration="0". Голос B
  // остаётся с одной точкой, и требование PN1.4 «шагать некуда» держит неактивный редактор «[1]/1».
  // Ждём не затишья файла (оно истинно и до жеста — F-0097), а его конкретного состояния: у голоса B
  // одна запись, и это duration="0".
  const voiceBEntries = async (): Promise<string[]> => {
    const xml = await readFile(fixture, "utf8")
    const second = xml.indexOf("<voice>", xml.indexOf("</voice>"))
    const block = second < 0 ? "" : xml.slice(second, xml.indexOf("</voice>", second))
    return [...block.matchAll(/<entry\b[^>]*\bduration="([\d.]+)"/gu)].map((aMatch) => aMatch[1]!)
  }
  let entriesB = await voiceBEntries()
  const singleDeadline = Date.now() + 20_000
  while (!(entriesB.length === 1 && Number(entriesB[0]) === 0) && Date.now() < singleDeadline) {
    await main.waitForTimeout(150)
    entriesB = await voiceBEntries()
  }
  check("голос B с одной точкой дошёл до файла: одна запись duration=\"0\" (NP-D21, QA-I68)",
    entriesB.length === 1 && Number(entriesB[0]) === 0, `записи голоса B: [${entriesB.join(", ")}]`)
  await waitFileSettled()
  check(
    "PN-D11/PN-D12 (после NP-D21): одна точка остаётся — строка «[1]/1» на месте, редактор неактивен",
    (await main.locator(".point-inspector-panel__identity").count()) === 1 &&
      (await editor.getAttribute("max")) === "1" && (await editor.isDisabled()),
    `identity=${await main.locator(".point-inspector-panel__identity").count()} max=${await editor.getAttribute("max")}`,
  )

  // --- 5. Отсоединённое окно: правка + сразу переход + протухший blur (TD3.3 / PN-D9) -----------
  // Перецеливаемся на точку №3 голоса A (basefreq 200) и уводим панель в отдельное окно.
  const hitA2 = await findVertex(main, canvasA, 25, { durationSec: durationA })
  if (hitA2 === null) throw new Error("вершина t=25 не найдена повторно")
  await main.mouse.click(boxA.x + hitA2.x, boxA.y + hitA2.y)
  await main.waitForTimeout(600)
  const panel = main.locator(".panel-window:has(.point-inspector-panel)")
  await panel.locator(".panel-window__dock-menu-btn").click()
  await main.locator(".q-menu .panel-minimap").waitFor({ timeout: 5_000 })
  const detachItem = main.locator('.q-menu .q-item:has-text("Отдельное окно")')
  check("в меню панели есть «Отдельное окно»", (await detachItem.count()) === 1)
  const [child] = await Promise.all([context.waitForEvent("page"), detachItem.click()])
  watch(child, "дочернее")
  await child.waitForLoadState()
  const childEditor = numberInput(child)
  await childEditor.waitFor({ timeout: 20_000 })
  check("инспектор уехал в отдельное окно, редактор номера в ребёнке жив",
    (await main.locator(".point-inspector-panel").count()) === 0
      && (await modelNumber(child)) !== "",
    `в ребёнке номер ${await modelNumber(child)}`)

  // Нормализуем цель САМИМ редактором номера (клик по канве целится по пикселям и промахивается):
  // из ребёнка на точку №3 — заодно это проверка навигации набором через мост.
  await childEditor.fill("3")
  await childEditor.press("Enter")
  const childAt3 = await pollUntil(child, async () => await modelNumber(child), (aN) => aN === "3")
  check("набор «3» + Enter в РЕБЁНКЕ довёл цель до точки №3 (через мост)", childAt3 === "3",
    `номер ${childAt3}`)

  await waitFileSettled()
  const blockBefore = await voiceABlock()
  const freqsBefore = await voiceAFreqs()
  info(`голос A до правки: [${freqsBefore.join(", ")}]`)
  const childBase = baseInput(child)
  const originalBase = await pollUntil(child, async () => await childBase.inputValue(), (aV) => aV === "200")
  const edited = String(Math.round((Number(originalBase) + 37) * 1000) / 1000)
  check("исходная база точки №3 читается (200)", originalBase === "200", `в поле ${originalBase}`)

  // Правка поля → Enter (коммит в точку №3), СРАЗУ переход спиннером на №4 и «протухший» blur:
  // клик обратно в поле базы и Tab. Пересев буфера в ребёнке отстаёт на круг моста — без
  // pristine-guard (PN1.0) такой blur писал бы значения точки №3 в точку №4.
  await childBase.fill(edited)
  await childBase.press("Enter")
  await childEditor.focus()
  await childEditor.press("ArrowUp")
  await childBase.click()
  await childBase.press("Tab")

  const childNumber = await pollUntil(child, async () => await modelNumber(child), (aN) => aN === "4")
  check("переход из ОТСОЕДИНЁННОГО окна состоялся: модельный номер 4", childNumber === "4",
    `номер ${childNumber}`)
  const childBaseAfter = await pollUntil(child, async () => await childBase.inputValue(), (aV) => aV === "180")
  check("ребёнок показывает значения точки №4 (снапшот пришёл)", childBaseAfter === "180",
    `база ${childBaseAfter}`)
  await waitFileSettled()
  const blockAfter = await voiceABlock()
  const freqsAfter = await voiceAFreqs()
  info(`голос A после: [${freqsAfter.join(", ")}]`)
  check("правка легла в точку №3 (entry basefreq 200 → " + edited + ")", freqsAfter[2] === edited,
    `третья база ${freqsAfter[2]}`)
  check(
    "значения СТАРОЙ точки НЕ попали в НОВУЮ: голос A отличается только базой точки №3 (PN-D9)",
    blockAfter === blockBefore.replace('basefreq="200"', `basefreq="${edited}"`),
    "блок голоса A разошёлся сильнее одной базы",
  )

  check("ошибок страницы нет ни в одном окне", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-point-number-nav: OK" : `scenario-point-number-nav: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
