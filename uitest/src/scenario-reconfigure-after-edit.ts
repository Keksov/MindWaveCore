// F-0108 — смена параметров спектра после правки показывает ТЕКУЩИЙ звук, а не звук первого открытия
// (замок QA-I85; план docs/spectrum-reconfigure-edit, SRE-D6 г).
//
// Дефект: правка точки обновляет график заплаткой (IR8.2) — кусок вклеивается в звук анализа в памяти
// воркера, а WAV первого открытия остаётся прежним. Смена окна анализа («Параметры» общего спектра)
// переоткрывала анализ ИЗ ЭТОГО WAV — и график показывал звук ДО правки. Ошибки нет, держится до
// следующего полного открытия файла.
//
// Мера — по образцу T-45 (probe-spectrum-stale-pixels.ts): пиксели канвы общего спектра, утверждения по
// ВЕЛИЧИНЕ расхождения (порог видимости 8/255), а не по точному равенству — спектр в плавающей точке.
// Три картинки в одних параметрах (окно W2 = 4096) и одной геометрии:
//   P — звук ДО правки: отдельный контекст браузера (свои «Параметры» в localStorage) и потому своя
//       сессия спектра на сервере, страница закрывается до правки;
//   A — экран после правки в окне W1 (2048, по умолчанию) и смены окна на W2 — предмет замка;
//   B — честный пересчёт: сервер перезапущен, страница контекста P открывает файл заново прямо в W2.
// Почему P не снимается сменой окна на той же странице до правки: на коде до исправления смена
// параметров теряла запись ревизии, правка шла полным рендером вместо заплатки — и дефект не
// воспроизводился бы, замок проходил сам собой (план, «Контекст»).
//
// Проверки: контроль меры (два чтения неизменной картинки совпадают); правка прошла заплаткой (строка
// `patch … ranges=` в следе — иначе замок ничего не проверяет); предпосылка — B заметно отличается от P
// (правка видна в W2); A совпадает с B до порога видимости; A заметно отличается от P. На коде до
// исправления A ≈ P.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-reconfigure-after-edit.ts [--headed]
import { chromium, type BrowserContext, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { viewKey } from "./hosts.ts"
import { startSandboxServer, uiDiagTrail, type SandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { createRenderWatch } from "./ui-diag-trail.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3408)
const VIEWPORT = { width: 1600, height: 1000 }
/** Канва ОБЩЕГО спектра (первый канал): лейновые спектры этих атрибутов не носят. */
const CANVAS = '[data-track-kind="spectrogram"] canvas.spectrogram-view__canvas'
const W2 = 4096

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

let sandbox: SandboxServer = await startSandboxServer({ port: PORT })
const fixture = sandbox.fixturePaths[0]!

/** Только завершённые строки: хвост, дописываемый прямо сейчас, иначе потерялся бы навсегда. */
const trailLines = async (): Promise<string[]> => {
  const text = await uiDiagTrail.readText()
  return text.slice(0, text.lastIndexOf("\n") + 1).split("\n").filter((aLine) => aLine !== "")
}
const trailStart = (await trailLines()).length
const trailSince = async (aMark: number): Promise<string[]> => (await trailLines()).slice(aMark)

/** Ждать, пока серверный след затихнет — «рендер, заплатка и переоткрытие закончились». */
const renderIsLive = createRenderWatch()
const waitQuiet = async (aQuietMs = 6000, aMaxMs = 120_000): Promise<void> => {
  const deadline = Date.now() + aMaxMs
  let mark = (await trailLines()).length
  let lastActivity = Date.now()
  for (;;) {
    const lines = await trailLines()
    const rendering = renderIsLive(lines.slice(mark))
    const fresh = lines.slice(mark).filter((aLine) => /source acquire|acquireMs|chunk |patch solo|tile warm|reconfigure/u.test(aLine))
    mark = lines.length
    if (rendering || fresh.length > 0) lastActivity = Date.now()
    if (Date.now() - lastActivity >= aQuietMs || Date.now() > deadline) return
    await sleep(500)
  }
}

interface Shot {
  readonly width: number
  readonly height: number
  readonly pixels: string
}

const shoot = async (aPage: Page): Promise<Shot> =>
  await aPage.evaluate((aSelector) => {
    const canvas = document.querySelector(aSelector) as HTMLCanvasElement | null
    const ctx = canvas?.getContext("2d") ?? null
    if (canvas === null || ctx === null) return { width: 0, height: 0, pixels: "" }
    const { width, height } = canvas
    const data = ctx.getImageData(0, 0, width, height).data
    let binary = ""
    for (let i = 0; i < data.length; i += 1) binary += String.fromCharCode(data[i]!)
    return { width, height, pixels: btoa(binary) }
  }, CANVAS)

/** НАСКОЛЬКО картинки различаются: столбцов с расхождением, видимым глазу, и наибольшее расхождение. */
const VISIBLE_DELTA = 8
const pixelDelta = (aLeft: Shot, aRight: Shot): { readonly maxDelta: number; readonly visibleColumns: number; readonly sameBytes: boolean } => {
  const left = Buffer.from(aLeft.pixels, "base64")
  const right = Buffer.from(aRight.pixels, "base64")
  let maxDelta = 0
  const visible = new Set<number>()
  for (let i = 0; i + 3 < Math.min(left.length, right.length); i += 4) {
    const d = Math.max(
      Math.abs(left[i]! - right[i]!),
      Math.abs(left[i + 1]! - right[i + 1]!),
      Math.abs(left[i + 2]! - right[i + 2]!),
    )
    if (d > maxDelta) maxDelta = d
    if (d >= VISIBLE_DELTA) visible.add(Math.floor(i / 4) % aLeft.width)
  }
  return { maxDelta, visibleColumns: visible.size, sameBytes: left.equals(right) }
}
const describeDelta = (aDelta: ReturnType<typeof pixelDelta>, aWidth: number): string =>
  `заметно иных столбцов ${aDelta.visibleColumns} из ${aWidth}, наибольшее ${aDelta.maxDelta}/255`

const openFile = async (aPage: Page): Promise<void> => {
  await aPage.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await aPage.waitForTimeout(1000)
  await preloadFixture(aPage, fixture)
  await aPage.locator(CANVAS).first().waitFor({ timeout: 30_000 })
}

/** «Параметры» общего спектра этого контекста, как они лежат в localStorage (null — уровень программы). */
const overrides = async (aPage: Page): Promise<string | null> =>
  await aPage.evaluate((aKey) => localStorage.getItem(aKey), viewKey("spectrogram-channel-overrides"))
const holdsWindow = (aRaw: string | null, aWindow: number): boolean => aRaw?.includes(`"window":${aWindow}`) === true

/**
 * «Параметры» общего спектра → поле «Окно» → aWindow, панель закрывается (снимки — в той же геометрии,
 * что у страницы без панели). Жест владельца: шестерёнка в шапке «Общий спектр».
 */
const setOverallWindow = async (aPage: Page, aWindow: number): Promise<void> => {
  const gear = aPage.locator('[data-focus-stop="overall:spectrum"] button.tracks-panel__gtrack-header-gear').first()
  await gear.click({ timeout: 20_000 })
  const panel = aPage.locator('[data-lane-panel-overall-form="spectrum"]')
  await panel.waitFor({ timeout: 15_000 })
  const field = panel
    .locator(".spectrogram-fields__field")
    .filter({ has: aPage.locator(".spectrogram-fields__label", { hasText: /^Окно$/u }) })
    .first()
  // lane-panel LNP4.2: форма спектра теперь в панели «Параметры полос»; в узкой колонке она «гармошкой», и «Окно»
  // может лежать в свёрнутой группе — раскрыть её заголовок.
  if (!(await field.isVisible())) {
    await panel.locator(".q-expansion-item--collapsed")
      .filter({ has: aPage.locator(".spectrogram-fields__label", { hasText: /^Окно$/u }) })
      .locator(".q-expansion-item__container > .q-item").first().click({ timeout: 15_000 })
    await field.waitFor({ state: "visible", timeout: 10_000 })
  }
  await field.locator(".q-select").click({ timeout: 15_000 })
  await aPage.locator(".q-menu .q-item").filter({ hasText: new RegExp(`^${aWindow}$`, "u") }).first().click({ timeout: 15_000 })
  await gear.click({ timeout: 20_000 })
  await panel.waitFor({ state: "detached", timeout: 15_000 })
}

const browser = await chromium.launch({ headless: !headed })
let contextP: BrowserContext | undefined
let contextA: BrowserContext | undefined
try {
  // --- P: звук ДО правки в окне W2, своя сессия ----------------------------------------------
  contextP = await browser.newContext({ viewport: VIEWPORT })
  const pageP = await contextP.newPage()
  await openFile(pageP)
  await waitQuiet()
  await setOverallWindow(pageP, W2)
  await waitQuiet()
  const overridesP = await overrides(pageP)
  check(`«Параметры» контекста P: окно ${W2}`, holdsWindow(overridesP, W2), String(overridesP))
  const shotP = await shoot(pageP)
  check("спектр отрисован: канва не пустая", shotP.width > 0 && shotP.pixels !== "", `канва ${shotP.width}×${shotP.height}`)
  // КОНТРОЛЬ меры: два чтения неизменной картинки совпадают до байта.
  const shotPAgain = await shoot(pageP)
  check("контроль меры: повторное чтение той же картинки совпадает", pixelDelta(shotP, shotPAgain).sameBytes)
  await pageP.close()

  // --- A: правка в окне W1, затем смена окна на W2 -------------------------------------------
  contextA = await browser.newContext({ viewport: VIEWPORT })
  const pageA = await contextA.newPage()
  await openFile(pageA)
  await waitQuiet()
  const overridesA0 = await overrides(pageA)
  check("контекст A начинает без окна W2 в «Параметрах»", !holdsWindow(overridesA0, W2), String(overridesA0))

  const editMark = (await trailLines()).length
  await pageA.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 20_000 })
  const cell = pageA.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.waitFor({ timeout: 20_000 })
  const was = await cell.inputValue()
  const now = String(Math.round((Number(was) + 17) * 1000) / 1000)
  await cell.fill(now)
  await cell.press("Enter")
  await pageA.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 20_000 })
  await waitQuiet()
  info(`правка baseFreq ${was} → ${now}`)
  const patched = (await trailSince(editMark)).filter((aLine) => /patch solo=\S+ ms=\d+ ranges=/u.test(aLine))
  check("правка прошла заплаткой (строка «patch … ranges=» в следе) — иначе замку нечего ловить", patched.length > 0,
    `строк заплатки ${patched.length}`)

  const reconfigureMark = (await trailLines()).length
  await setOverallWindow(pageA, W2)
  await waitQuiet()
  const overridesA = await overrides(pageA)
  check(`«Параметры» контекста A: окно ${W2}`, holdsWindow(overridesA, W2), String(overridesA))
  for (const line of (await trailSince(reconfigureMark)).filter((aLine) => aLine.includes("reconfigure solo="))) info(`след: ${line.trim()}`)
  const shotA = await shoot(pageA)
  await pageA.close()

  // --- B: честный пересчёт — сервер и страница заново, окно W2 из «Параметров» контекста P ----------
  await sandbox.stop()
  await sleep(1500)
  sandbox = await startSandboxServer({ port: PORT, sandboxDir: sandbox.sandboxDir, copyFixtures: false })
  const pageB = await contextP.newPage()
  await openFile(pageB)
  await waitQuiet()
  const shotB = await shoot(pageB)
  await pageB.close()

  check("три картинки в одной геометрии",
    shotA.width === shotP.width && shotA.height === shotP.height && shotB.width === shotP.width && shotB.height === shotP.height,
    `P ${shotP.width}×${shotP.height}, A ${shotA.width}×${shotA.height}, B ${shotB.width}×${shotB.height}`)

  const editEffect = pixelDelta(shotP, shotB)
  check("предпосылка: правка заметно меняет спектр в окне W2 — честный пересчёт отличается от картинки до правки",
    editEffect.visibleColumns > 0, describeDelta(editEffect, shotP.width))
  const truth = pixelDelta(shotA, shotB)
  check("после правки и смены окна экран показывает то же, что честный пересчёт (F-0108)",
    truth.visibleColumns === 0, describeDelta(truth, shotA.width))
  const stale = pixelDelta(shotA, shotP)
  check("после правки и смены окна экран заметно отличается от картинки ДО правки (F-0108)",
    stale.visibleColumns > 0, describeDelta(stale, shotA.width))
  info(`след прогона: ${(await trailSince(trailStart)).filter((aLine) => aLine.includes("reconfigure solo=")).length} строк reconfigure`)
} finally {
  await contextA?.close().catch(() => undefined)
  await contextP?.close().catch(() => undefined)
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}

console.log(failures === 0 ? "scenario-reconfigure-after-edit: OK" : `scenario-reconfigure-after-edit: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
