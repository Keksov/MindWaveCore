// Замок плана docs/point-time-bound (шаг PTB1.3, PTB-D4; находка F-0121, инвариант QA-I108).
//
// Владелец 2026-11-22: «Баг: граница в поле + движок (Recommended)» — «Поле времени отказывает понятным текстом на
// значении, которое движок не посчитает. … Плюс замок uitest», затем «27 ч, как в движке (Recommended)».
//
// Что было: фазз (gremlins formFiller, R-2026-11-22-01, T-05) набрал в поле «Время» формы точки 1.5e31; с PCV2.12
// (PCV-D18) набранное сразу становится живой правкой и уходит в автозапись, движок падал «Invalid floating point
// operation», сервер отклонял запись, клиент повторял её без конца («[gtrack] auto-write failed; retry scheduled»).
//
// Жест — настоящий: клик по вершине на графике открывает «Параметры точки», время набирается С КЛАВИАТУРЫ по символу,
// как это делает фазз и человек, — значит, через законные промежуточные значения («1.5e3» = 1500 с уходит в модель
// живой правкой) к отказанному.
//
// Раскладка: свой файл (имя с отметкой прогона) с одним голосом, точки 0, 30, 60 и замыкающая 90 с; дорожка 1 —
// «Громкость» (первая в стопке, с осью времени, не меряется), дорожка 2 — «Громкость» того же голоса; окно 0..100 с.
//   [0] предпосылки: форма открыта на точке 2 (t=30); «Отменить» серая;
//   [1] контроль жеста: ввод «45» с клавиатуры меняет холст дорожки 2 ДО ухода фокуса, Tab — шаг журнала, файл
//       переписан; «Отменить» возвращает холст байт в байт (без контроля «холст не изменился» в [2] прошёл бы сам);
//   [2] ввод «1.5e31»: поле в состоянии ошибки и говорит словами («предела движка»), фокус в поле; холст — как до ввода
//       (промежуточные 1500 с возвращены, модель считает от состояния до ввода); Tab — шага нет, поле по-прежнему
//       показывает отказ; файл за паузу автозаписи не изменился (sha); в следе ui-diag нет «auto-write FAILED», в
//       консоли — «auto-write failed»;
//   [3] модельный свидетель: уход на точку 1 и возврат на 2 (редактор номера) — поле показывает модельное 30 без ошибки.
// До PTB1.2 падают [2] (ошибки нет, холст сдвинут, шаг есть, файл переписан/запись отклонена) и [3].
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-point-time-bound.ts [--headed]
import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { check, finish, gnauralXml, info, newRunMark, sleep, startTrail, waitUntil } from "./et-scenario-kit.ts"
import { firstOpen, geometryOf, laneCanvas, openForest, putSection, readCanvas, volumeLane, type CanvasPixels } from "./pcm-clip-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3466)
const WIN = { startSec: 0, endSec: 100 }
const FUZZ_TEXT = "1.5e31" // F-0121: 1.5003827962299739e+31 в журнале корпуса; набор — его начало, тот же порядок величины

const runMark = newRunMark()
const stem = `ptb-${runMark}`

/** Сколько пикселей двух снимков холста различаются заметно (порог видимости ~8/255). */
function pixelDiff(aA: CanvasPixels, aB: CanvasPixels): number {
  if (aA.w !== aB.w || aA.data.length !== aB.data.length) return Number.POSITIVE_INFINITY
  let n = 0
  for (let o = 0; o < aA.data.length; o += 4) {
    if (Math.max(Math.abs(aA.data[o]! - aB.data[o]!), Math.abs(aA.data[o + 1]! - aB.data[o + 1]!), Math.abs(aA.data[o + 2]! - aB.data[o + 2]!)) > 8) n += 1
  }
  return n
}

const sha = async (aPath: string): Promise<string> => createHash("sha256").update(await readFile(aPath)).digest("hex").slice(0, 12)

if (withdrawSandboxDirEnv()) info("снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `point-time-bound-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
try {
  const file = join(sandbox.filesDir, `${stem}.gnaural`)
  await writeFile(file, gnauralXml(stem, [{ name: `ptb${runMark}`, entries: [[30, 200, 4], [30, 230, 6], [30, 260, 8]] }]), "utf8")
  const { voices, projectId } = await firstOpen(browser, sandbox, file)
  check("расписание загружено: один голос, три entry", voices.length === 1 && voices[0]!.entries.length === 3,
    `голосов ${voices.length}, entry ${voices[0]?.entries.length}`)
  const status = [
    await putSection(sandbox, projectId, "gtrackLanes", { lanes: [volumeLane(1, 0), volumeLane(2, 0)] }),
    await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null }),
  ]
  check("раскладка и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  // «Показывать выбранную точку» выключена: иначе выбор точки сдвигает окно, и карта время → x расходится с экраном.
  const page: Page = await openForest(browser, sandbox, file, async (aPage) => {
    await aPage.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
  })
  const consoleErrors: string[] = []
  page.on("console", (aMessage) => { if (aMessage.type() === "error") consoleErrors.push(aMessage.text()) })
  page.on("pageerror", (aError) => consoleErrors.push(`pageerror: ${String(aError)}`))
  for (const id of [1, 2]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await page.mouse.move(2, 2)
  await sleep(2000)

  const canvas = laneCanvas(page, 2)
  await canvas.scrollIntoViewIfNeeded()
  /** Снимок холста, дождавшись, пока два подряд не совпадут (перерисовка по кадру). */
  const settled = async (): Promise<CanvasPixels> => {
    let prev = await readCanvas(canvas)
    for (let i = 0; i < 60; i += 1) {
      await sleep(300)
      const cur = await readCanvas(canvas)
      if (pixelDiff(prev, cur) === 0) return cur
      prev = cur
    }
    return prev
  }
  /** Файл перестал меняться (автозапись пишет с дебаунсом): sha после тишины aQuietMs. */
  const settledSha = async (aQuietMs = 2500, aTimeoutMs = 30_000): Promise<string> => {
    const deadline = Date.now() + aTimeoutMs
    let last = await sha(file)
    let since = Date.now()
    while (Date.now() < deadline) {
      await sleep(250)
      const cur = await sha(file)
      if (cur !== last) { last = cur; since = Date.now() } else if (Date.now() - since >= aQuietMs) return cur
    }
    return last
  }

  // [0] Форма на точке 2.
  const px0 = await settled()
  const g = geometryOf(px0, WIN)
  const box = (await canvas.boundingBox())!
  await page.mouse.click(box.x + g.timeToX(30), box.y + g.yOf(0.5))
  const panel = page.locator(".point-inspector-panel").first()
  // Обёртка QInput (`.q-field`) несёт класс ошибки и подпись; data-атрибуты Quasar отдал бы самому <input>.
  const timeField: Locator = panel.locator('[data-step-field="timeSec"] .q-field').first()
  const timeInput = panel.locator('[data-step-field="timeSec"] input').first()
  const undoBtn = panel.locator('button[aria-label="Отменить"]')
  const undoEnabled = async (): Promise<boolean> => (await undoBtn.count()) > 0 && !(await undoBtn.isDisabled())
  const opened = await waitUntil(async () => await timeInput.count(), (aN) => aN > 0, 10_000)
  const head = opened.ok ? await panel.locator("[data-point-number]").first().getAttribute("data-point-number") : null
  check("[0] «Параметры точки» открыты на точке 2 (t=30)", head === "2" && (await timeInput.inputValue()) === "30",
    `точка ${head}, время ${opened.ok ? await timeInput.inputValue() : "—"}`)
  if (!opened.ok) throw new Error("форма точки не открылась — дальше мерить нечего")
  check("[0] до ввода «Отменить» серая (журнал песочницы пуст)", !(await undoEnabled()))
  const sha0 = await settledSha()

  const typeTime = async (aText: string): Promise<void> => {
    await timeInput.click()
    await page.keyboard.press("ControlOrMeta+A")
    await page.keyboard.type(aText, { delay: 60 })
  }

  // [1] Контроль жеста: законное время проходит путь до холста, журнала и файла.
  const before1 = await settled()
  await typeTime("45")
  const typed1 = await settled()
  check("[1] контроль: ввод «45» меняет холст ДО ухода фокуса", pixelDiff(before1, typed1) > 50, `${pixelDiff(before1, typed1)} пикс.`)
  await page.keyboard.press("Tab")
  const stepped1 = await waitUntil(undoEnabled, (aOn) => aOn, 5000)
  const sha1 = await settledSha()
  check("[1] контроль: Tab — шаг журнала есть, файл переписан", stepped1.ok && sha1 !== sha0, `шаг ${stepped1.ok}, sha ${sha0} → ${sha1}`)
  await undoBtn.click()
  const restored1 = await waitUntil(async () => pixelDiff(before1, await settled()), (aN) => aN === 0, 10_000)
  check("[1] контроль: «Отменить» возвращает холст байт в байт", restored1.ok, `${restored1.value} пикс.`)
  await page.mouse.move(2, 2)

  // [2] Отказ: 1.5e31 с клавиатуры.
  const shaBase = await settledSha()
  const trail = await startTrail()
  const errorsFrom = consoleErrors.length
  const undoBefore = await undoEnabled() // после отмены [1] есть повтор, но не отмена
  const before2 = await settled()
  await typeTime(FUZZ_TEXT)
  const shown = await waitUntil(async () => ({
    error: ((await timeField.getAttribute("class")) ?? "").includes("q-field--error"),
    text: (await timeField.locator(".q-field__messages").textContent().catch(() => "")) ?? "",
  }), (aV) => aV.error && aV.text.includes("предела движка"), 5000)
  check("[2] поле в состоянии ошибки и говорит словами", shown.ok, JSON.stringify(shown.value))
  check("[2] фокус всё ещё в поле, в нём набранное", (await timeInput.evaluate((aEl) => aEl === document.activeElement))
    && (await timeInput.inputValue()) === FUZZ_TEXT, `в поле «${await timeInput.inputValue()}»`)
  const typed2 = await settled()
  check("[2] холст — как до ввода (промежуточное возвращено, отказанное в модель не попало)", pixelDiff(before2, typed2) === 0,
    `${pixelDiff(before2, typed2)} пикс.`)
  await page.keyboard.press("Tab")
  await sleep(1500)
  check("[2] Tab — шага журнала нет («Отменить» как до ввода)", (await undoEnabled()) === undoBefore && !undoBefore,
    `было ${undoBefore}, стало ${await undoEnabled()}`)
  // На уходе фокуса число пишется заново («1.5e+31») — сверяется значение, а не написание.
  check("[2] после ухода фокуса поле по-прежнему показывает отказ",
    ((await timeField.getAttribute("class")) ?? "").includes("q-field--error") && Number(await timeInput.inputValue()) === Number(FUZZ_TEXT),
    `в поле «${await timeInput.inputValue()}»`)
  const after2 = await settled()
  check("[2] холст после ухода фокуса — как до ввода", pixelDiff(before2, after2) === 0, `${pixelDiff(before2, after2)} пикс.`)
  const sha2 = await settledSha(4000)
  check("[2] файл за паузу автозаписи не изменился", sha2 === shaBase, `sha ${shaBase} → ${sha2}`)
  await trail.pump()
  const failedLines = trail.grep(/auto-write FAILED/u)
  check("[2] в следе ui-diag нет «auto-write FAILED»", failedLines.length === 0, failedLines.slice(0, 2).join(" | "))
  const failedConsole = consoleErrors.slice(errorsFrom).filter((aT) => aT.includes("auto-write failed"))
  check("[2] в консоли нет «auto-write failed»", failedConsole.length === 0, failedConsole.slice(0, 2).join(" | "))

  // [3] Модельный свидетель: уход на точку 1 и возврат на 2 пересевают форму из модели.
  const numberEditor = panel.locator("input[data-point-number-editor], [data-point-number-editor] input").first()
  for (const n of ["1", "2"]) {
    await numberEditor.fill(n)
    await numberEditor.press("Enter")
    await waitUntil(async () => await panel.locator("[data-point-number]").first().getAttribute("data-point-number"), (aH) => aH === n, 5000)
  }
  const back = await waitUntil(async () => await timeInput.inputValue(), (aV) => aV === "30", 5000)
  check("[3] возврат на точку 2 — в поле модельное 30, ошибки нет",
    back.ok && !((await timeField.getAttribute("class")) ?? "").includes("q-field--error"), `в поле «${back.value}»`)

  await page.close()
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-point-time-bound", "поле «Время» отказывает на 1.5e31 словами; модель, журнал и файл не тронуты, автозапись не падала")
