// lane-panel LNP3.9 (LNP-D22) → LNP5.3 (LNP-D24) — форма «Параметров полос» для полосы только из аудиоголосов.
//
// Владелец, п. 14: «Для аудио дорожек/клипов должен быть другой набор настроек (точно тут не нужны базовая частота и
// частота биений)» — своя форма для аудио. П. 15 (PAUSE LNP5.2): «для PCM голосов настройки избыточны … зачем такой
// дорожке Полоса клипов, когда она сам и есть полоса клипов?» — выбран «Один график клипов»: строка «Клипы» с кнопками
// «Блоки | Капсулы | Скрыть», флажок «Баланс», одна «Полоса баланса»; ни флажка блока «Gnaural расписание», ни «Полосы
// клипов». Документ — PCM-фикстура (pcm-voice-fixture.ts): шумовой голос «Meditative voice» и PCM-голос nature-a.wav, по
// умолчанию оба на одной полосе. Проверки:
//   [0] смешанная полоса (шум + аудио) — обычная форма: «Базовая частота» и «Частота биений» есть, кнопок вида клипов нет;
//   [1] голос nature-a.wav снят с полосы и получил свою (« + Полоса») — аудиоформа: частотных режимов нет, флажка блока
//       нет, «Полосы клипов» нет, кнопки «Блоки | Капсулы | Скрыть» (горит «Блоки» — новая полоса PCM-голоса в «Клипах»,
//       PCV-D16), из флажков режимов — только «Баланс», «Полоса баланса» — одна;
//   [2] кнопки работают на трекбаре: «Капсулы» — один график (горит «Капсулы»), «Баланс» — два, «Скрыть» с балансом —
//       один, «Баланс» снят при «Скрыть» — графиков нет, но полоса остаётся в стопке; «Блоки» — график вернулся;
//   [3] LNP5.5 (LNP-D25, п. 16.1: «Для графика волны нужен переключатель в каких единицах отображать»): чип «Волна» —
//       в «Аудио-графиках» появилась строка шкалы lin | dB (горит lin); «dB» — волна полосы заметно выше (клип фикстуры
//       ≈ −12 dBFS: в линейной шкале ~четверть высоты), в раскладке у полосы soloWaveScale:"db";
//   [4] в полосу добавлен шумовой голос — форма снова обычная (частотные режимы вернулись).
// До LNP5.3 падает [1]: флажок блока, «Показывать клипы», «Капсулы на громкости» и «Полоса клипов» на месте, кнопок нет.
// До LNP5.5 падает [3]: строки шкалы в форме нет.
//   [5] LCL1.7 (план lane-color, LCL-D8; п. 3 владельца: «Слишком плотная форма получилась, текст идёт пости с
//       наложением»): обычная (в [0]) и аудиоформа (в [1]) не плотные — соседние элементы каждого блока не ближе 4px,
//       межстрочный интервал пояснений не меньше 1.4 кегля. До LCL1.7 падают обе.
// LNP5.6 (LNP-D26, п. 16.2): в [1] — пояснения под «Клипами» и «Аудио-графиками» на форме и подсказка по наведению на
// «Блоки»; до LNP5.6 падают эти две проверки.
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-lnp-audio-lane-form.ts [--headed]
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { FORM_MIN_GAP_PX, HINT_MIN_RATIO, formCrowding, type FormCrowding } from "./lane-form-kit.ts"
import { ACTIVE_PANEL_SELECTOR, check, finish, info, waitUntil } from "./et-scenario-kit.ts"
import { createPcmFixtureSandbox } from "./pcm-voice-fixture.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3462)

const sandboxDir = await createPcmFixtureSandbox("lnp-audio-lane-form")
const sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const pcmPath = join(sandbox.filesDir, "PcmVoiceRef", "PcmVoiceRef.gnaural")
const browser = await chromium.launch({ headless: !headed })

const FORM = "[data-lane-panel]"
const BASE = "Базовая частота"
const BEAT = "Частота биений"
const BALANCE = "Баланс"

interface FormView {
  readonly modes: string[]
  readonly clipViews: string[]
  readonly pressed: string
  readonly scheduleHead: number
  readonly clipStrip: number
  readonly balanceBands: number
  readonly selectedLabel: string
}

const formView = async (aPage: Page): Promise<FormView> => await aPage.evaluate((aForm) => {
  const root = document.querySelector<HTMLElement>(aForm)
  const buttons = [...(root?.querySelectorAll<HTMLElement>(".lane-form__clip-view button") ?? [])]
  return {
    modes: [...(root?.querySelectorAll<HTMLElement>(".lane-view__block--schedule .lane-view__mode-box") ?? [])].map((aEl) => (aEl.textContent ?? "").trim()),
    clipViews: buttons.map((aEl) => (aEl.textContent ?? "").trim()),
    pressed: buttons.filter((aEl) => aEl.getAttribute("aria-pressed") === "true").map((aEl) => (aEl.textContent ?? "").trim()).join("|"),
    scheduleHead: root?.querySelectorAll(".lane-view__head--schedule").length ?? 0,
    clipStrip: root?.querySelectorAll(".lane-view__clip-strip").length ?? 0,
    balanceBands: root?.querySelectorAll(".lane-view__band--balance").length ?? 0,
    selectedLabel: (document.querySelector(".lane-panel__row--selected .lane-panel__label")?.textContent ?? "").trim(),
  }
}, FORM)
const stackLaneIds = async (aPage: Page): Promise<string[]> => await aPage.evaluate((aSel) =>
  [...document.querySelectorAll<HTMLElement>(`${aSel} [data-gtrack-lane-wrap]`)].map((aEl) => aEl.getAttribute("data-gtrack-lane-wrap") ?? ""), ACTIVE_PANEL_SELECTOR)
const laneCanvasCount = async (aPage: Page, aLaneId: string): Promise<number> =>
  await aPage.locator(`${ACTIVE_PANEL_SELECTOR} [data-graph-lane="${aLaneId}"]`).count()
const voiceBox = (aPage: Page, aLabel: string): Locator =>
  aPage.locator(`${FORM} [data-lane-form-voice]`, { hasText: aLabel }).first().locator(".lane-form__voice-box")
const clipViewButton = (aPage: Page, aLabel: string): Locator =>
  aPage.locator(`${FORM} .lane-form__clip-view button`, { hasText: aLabel }).first()
const balanceBox = (aPage: Page): Locator =>
  aPage.locator(`${FORM} .lane-view__block--schedule .lane-view__mode-box`, { hasText: BALANCE }).first()

// LCL1.7 (план lane-color, LCL-D8; владелец, п. 3: «Слишком плотная форма получилась, текст идёт пости с наложением»).
const roomy = (aC: FormCrowding): boolean => aC.minGap >= FORM_MIN_GAP_PX - 0.5 && aC.hintRatio >= HINT_MIN_RATIO
const crowdingText = (aC: FormCrowding): string => `наименьший зазор ${aC.minGap}px (${aC.pair}), интервал пояснений ${aC.hintRatio}, элементов ${aC.items}`

const errors: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, pcmPath)
  await waitUntil(async () => (await stackLaneIds(page)).length, (aN) => aN >= 1, 30_000)
  await page.locator('button[aria-label="Параметры полос"]').first().click()
  await page.locator("[data-lane-panel-row^='lane:']").first().waitFor({ timeout: 10_000 })

  // [0] Смешанная полоса — обычная форма.
  await page.locator("[data-lane-panel-row^='lane:'] .lane-panel__label").first().click()
  const mixed = await waitUntil(async () => await formView(page), (aV) => aV.modes.length > 0, 10_000)
  info(`смешанная: ${JSON.stringify(mixed.value)}`)
  check("[0] смешанная полоса — обычная форма: частотные режимы и флажок блока есть, кнопок вида клипов нет",
    mixed.value.modes.includes(BASE) && mixed.value.modes.includes(BEAT) && mixed.value.scheduleHead === 1 && mixed.value.clipViews.length === 0,
    JSON.stringify(mixed.value))
  const mixedRoom = await formCrowding(page)
  check(`[5] обычная форма не плотная: соседи блока не ближе ${FORM_MIN_GAP_PX}px, интервал пояснений ≥ ${HINT_MIN_RATIO}`, roomy(mixedRoom), crowdingText(mixedRoom))

  // [1] nature-a.wav — на свою полосу.
  const idsBefore = await stackLaneIds(page)
  const lanesBefore = idsBefore.length
  await voiceBox(page, "nature-a.wav").click()
  const orphan = page.locator("[data-lane-panel-orphan]", { hasText: "nature-a.wav" }).first()
  await orphan.waitFor({ timeout: 10_000 })
  await orphan.locator(".lane-panel__add-lane").click()
  const added = await waitUntil(async () => await stackLaneIds(page), (aIds) => aIds.length === lanesBefore + 1, 10_000)
  const audio = await waitUntil(async () => await formView(page), (aV) => aV.selectedLabel.includes("nature-a.wav") && aV.clipViews.length > 0, 10_000)
  info(`аудиополоса: ${JSON.stringify(audio.value)}`)
  check("[1] голос получил свою полосу, она выбрана", added.ok && audio.value.selectedLabel.includes("nature-a.wav"), audio.value.selectedLabel)
  check("[1] у аудиополосы нет «Базовой частоты» и «Частоты биений»",
    audio.ok && !audio.value.modes.includes(BASE) && !audio.value.modes.includes(BEAT), JSON.stringify(audio.value.modes))
  check("[1] кнопки «Блоки | Капсулы | Скрыть», горит «Блоки»; из флажков режимов — только «Баланс»",
    audio.value.clipViews.join("|") === "Блоки|Капсулы|Скрыть" && audio.value.pressed === "Блоки" && audio.value.modes.join("|") === BALANCE,
    JSON.stringify(audio.value))
  check("[1] нет флажка блока «Gnaural расписание» и «Полосы клипов»; «Полоса баланса» — одна",
    audio.value.scheduleHead === 0 && audio.value.clipStrip === 0 && audio.value.balanceBands === 1, JSON.stringify(audio.value))

  const audioRoom = await formCrowding(page)
  check(`[5] аудиоформа не плотная: соседи блока не ближе ${FORM_MIN_GAP_PX}px, интервал пояснений ≥ ${HINT_MIN_RATIO}`, roomy(audioRoom), crowdingText(audioRoom))

  // [1] LNP5.6 (LNP-D26, п. 16.2): пояснения прямо на форме и подсказка по наведению на кнопку вида клипов.
  const about = async (aWhich: string): Promise<string> =>
    ((await page.locator(`${FORM} [data-lane-form-about="${aWhich}"]`).first().textContent({ timeout: 5_000 }).catch(() => "")) ?? "").trim()
  const clipsAbout = await about("clips")
  const audioAbout = await about("audio")
  check("[1] пояснения на форме: под «Клипами» — где стоят клипы, под «Аудио-графиками» — что получилось в звуке",
    clipsAbout.startsWith("Где в расписании стоят клипы") && audioAbout.startsWith("Что получилось в звуке"), `«${clipsAbout}» | «${audioAbout}»`)
  await clipViewButton(page, "Блоки").hover()
  const tip = await waitUntil(async () => ((await page.locator(".app-tooltip").first().textContent().catch(() => "")) ?? "").trim(),
    (aT) => aT.includes("во всю высоту"), 5_000)
  check("[1] наведение на «Блоки» — подсказка про блок во всю высоту", tip.ok, `«${tip.value}»`)
  await page.mouse.move(2, 2)

  // [2] Кнопки и «Баланс» работают на трекбаре.
  const audioLaneId = added.value.find((aId) => !idsBefore.includes(aId)) ?? ""
  const graphs = async (aExpected: number): Promise<{ ok: boolean; value: number }> =>
    await waitUntil(async () => await laneCanvasCount(page, audioLaneId), (aN) => aN === aExpected, 10_000)
  const blocksCount = await laneCanvasCount(page, audioLaneId)
  info(`графиков полосы ${audioLaneId} в «Блоках»: ${blocksCount}`)
  await clipViewButton(page, "Капсулы").click()
  const capsules = await graphs(blocksCount)
  const capsulesForm = await waitUntil(async () => await formView(page), (aV) => aV.pressed === "Капсулы", 10_000)
  check("[2] «Капсулы»: горит «Капсулы», график один", capsules.ok && capsulesForm.ok, `${capsules.value}, горит «${capsulesForm.value.pressed}»`)
  await balanceBox(page).click()
  const withBalance = await graphs(blocksCount + 1)
  check("[2] «Баланс» добавил полосе график", withBalance.ok, `${blocksCount} → ${withBalance.value}`)
  await clipViewButton(page, "Скрыть").click()
  const hiddenWithBalance = await graphs(blocksCount)
  check("[2] «Скрыть» с балансом — остался график баланса", hiddenWithBalance.ok, String(hiddenWithBalance.value))
  await balanceBox(page).click()
  const none = await graphs(0)
  // Стопка — по шапке полосы: `data-gtrack-lane-wrap` стоит на ПЕРВОМ графике кривых, а их сейчас нет.
  const stillInStack = (await page.locator(`${ACTIVE_PANEL_SELECTOR} [data-gtrack-lane-bar="${audioLaneId}"]`).count()) > 0
  check("[2] «Скрыть» без баланса — графиков нет, полоса остаётся в стопке", none.ok && stillInStack, `${none.value}, в стопке: ${stillInStack}`)
  await clipViewButton(page, "Блоки").click()
  const back = await graphs(blocksCount)
  const blocksForm = await waitUntil(async () => await formView(page), (aV) => aV.pressed === "Блоки", 10_000)
  check("[2] «Блоки» — график вернулся, горит «Блоки»", back.ok && blocksForm.ok, `${back.value}, горит «${blocksForm.value.pressed}»`)

  // [3] Шкала волны полосы (LNP-D25).
  const SCALE = `${FORM} .lane-form__wave-scale button`
  await page.locator(`${FORM} .lane-view__chip`, { hasText: /^Волна$/ }).first().click()
  const scaleShown = await waitUntil(async () => await page.locator(SCALE).count(), (aN) => aN === 2, 10_000)
  const scalePressed = async (): Promise<string> =>
    (await page.locator(`${SCALE}[aria-pressed="true"]`).allTextContents()).map((aT) => aT.trim()).join("|")
  check("[3] чип «Волна» — строка шкалы lin | dB, горит lin", scaleShown.ok && (await scalePressed()) === "lin", `${scaleShown.value} кнопок, горит «${await scalePressed()}»`)
  const waveCanvas = page.locator(`${ACTIVE_PANEL_SELECTOR} .tracks-panel__sublane[data-graph-lane="${audioLaneId}"] canvas`).first()
  /** Пиксели волны: отличие от фона холста (угол) больше 24 по любому каналу. */
  const waveInk = async (): Promise<number> => await waveCanvas.evaluate((aEl) => {
    const c = aEl as HTMLCanvasElement
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data
    const bg = [d[0]!, d[1]!, d[2]!]
    let ink = 0
    for (let i = 0; i < d.length; i += 4) {
      if (Math.max(Math.abs(d[i]! - bg[0]!), Math.abs(d[i + 1]! - bg[1]!), Math.abs(d[i + 2]! - bg[2]!)) > 24) ink += 1
    }
    return ink
  }).catch(() => 0)
  await waveCanvas.waitFor({ timeout: 30_000 })
  await waveCanvas.scrollIntoViewIfNeeded()
  const lin = await waitUntil(waveInk, (aN) => aN > 200, 60_000, 500)
  info(`волна полосы ${audioLaneId}, lin: ${lin.value} пикс.`)
  await page.locator(SCALE, { hasText: "dB" }).first().click()
  const db = await waitUntil(waveInk, (aN) => aN > lin.value * 1.5, 15_000, 300)
  check("[3] «dB» — волна полосы заметно выше (пикселей волны больше в 1,5+ раза)", lin.ok && db.ok, `lin ${lin.value} → dB ${db.value}`)
  const storedScale = await page.evaluate((aId) => {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)!
      if (!key.endsWith("gtrack-lanes")) continue
      const byFile = JSON.parse(localStorage.getItem(key)!) as Record<string, Array<Record<string, unknown>>>
      for (const lanes of Object.values(byFile)) {
        const found = lanes.find((aL) => String(aL.id) === aId)
        if (found !== undefined) return found.soloWaveScale ?? null
      }
    }
    return null
  }, audioLaneId)
  check("[3] в раскладке у полосы soloWaveScale:\"db\", горит dB", storedScale === "db" && (await scalePressed()) === "dB", `${JSON.stringify(storedScale)}, горит «${await scalePressed()}»`)

  // [4] Шумовой голос в аудиополосу — форма снова обычная.
  await voiceBox(page, "Meditative voice").click()
  const regular = await waitUntil(async () => await formView(page), (aV) => aV.clipViews.length === 0 && aV.modes.includes(BASE), 10_000)
  check("[4] со вторым (шумовым) голосом полоса смешанная — форма обычная", regular.ok, JSON.stringify(regular.value))

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-lnp-audio-lane-form", "аудиополоса: один график клипов «Блоки | Капсулы | Скрыть», «Баланс», смешанная — обычная форма")
