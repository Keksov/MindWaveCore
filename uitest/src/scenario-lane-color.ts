// Замок плана docs/lane-color (шаг LCL1.5): свой цвет полосы, цвет голоса с точки в форме полосы, закреплённая палитра.
//
// Владелец 2026-11-14: «1. Какой смысл в цвете у голоса, если он может лежать на нескольких полосах разного цвета?
// 2. Нужно добавить возможность изменить цвет в панель настроек полосы»; ответы — «Свой цвет, кривые — голосов»
// (LCL-D1), «Пикер на точке голоса» (LCL-D4), «Закрепить при создании» (LCL-D5).
//
// Раскладка: свой файл (имя с отметкой прогона — след хоста общий с запущенной программой владельца) из трёх голосов без
// цвета; полосы: 1 — голос 0, 2 — голос 1, 3 — все три. Палитра по индексу: #67e8f9, #fbbf24, #a3be8c, #f472b6.
//   [0] контроль: три полосы; полоски — цвет голоса у одноголосых, нейтральная #64748b у многоголосой;
//   [1] форма полосы 3 — строка «Цвет полосы», свотч «своего нет»; выбор цвета из палитры пикера: полоска полосы 3 и её
//       строка в панели — выбранный цвет, в раскладке проекта у полосы 3 color — он; кривые не перекрашены: на холсте
//       полосы 3 выбранного цвета нет, а цвет голоса 0 есть; голоса в дампе без цвета;
//   [2] «Как по умолчанию» — полоска снова нейтральная, поля color в раскладке нет;
//   [3] форма полосы 2 — точка голоса 1 — пикер: выбранный цвет в дампе у голоса 1, полоска одноголосой полосы 2 и её
//       кривая — этот цвет, полоска полосы 3 — по-прежнему нейтральная;
//   [4] новый голос из тулбара (цвет не выбран) — свой цвет палитры по индексу вставки (3 → #f472b6) в дампе; после
//       удаления голоса 0 (выше) — тот же; после перезагрузки страницы — тот же.
//   [5] LCL1.7 (LCL-D9, п. 3): в строке «Цвет полосы» кружок слева от подписи, крестик у правого края; LCL1.9 (LCL-D10,
//       п. 4) — нажатие закрывает только форму полосы (выбор снят), панель «Параметры полос» со списком остаётся.
//       Плотность формы мерит T-194 [5].
// До LCL1.1–LCL1.4 падают [1]–[4]: строки цвета и пикера на точке нет, новый голос в дампе без цвета. До LCL1.7 — [5]; до LCL1.9 — [5] «крестик закрывает только форму» (закрывал всю панель).
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-lane-color.ts [--headed]
import { readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { check, finish, gnauralXml, info, newRunMark, waitUntil } from "./et-scenario-kit.ts"
import { LANE_FORM, closeLaneForm, openLaneFormOf } from "./lane-form-kit.ts"
import { firstOpen, laneCanvas, openForest, putSection, readCanvas, readSection } from "./pcm-clip-kit.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3465)
const PALETTE = ["#67e8f9", "#fbbf24", "#a3be8c", "#f472b6"]
const NEUTRAL = "#64748b"

const runMark = newRunMark()
const stem = `lcl-${runMark}`
const VOICE_NAMES = [0, 1, 2].map((aI) => `lcl${runMark} v${aI}`)
const NEW_VOICE = `lcl${runMark} new`

const toHex = (aCss: string): string => {
  const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(aCss)
  return rgb === null ? `<${aCss}>` : `#${[rgb[1], rgb[2], rgb[3]].map((aP) => Number(aP).toString(16).padStart(2, "0")).join("")}`
}
const bgOf = async (aLocator: Locator): Promise<string> =>
  toHex(await aLocator.first().evaluate((aEl) => getComputedStyle(aEl).backgroundColor).catch(() => "нет"))
const stripe = (aPage: Page, aLaneId: number): Locator =>
  aPage.locator(`[data-gtrack-lane-bar="${aLaneId}"] .tracks-panel__gtrack-header-stripe`)
const rowStripe = (aPage: Page, aLaneId: number): Locator =>
  aPage.locator(`[data-lane-panel-row="lane:${aLaneId}"] .lane-panel__stripe`)
const laneSwatch = (aPage: Page): Locator => aPage.locator(`${LANE_FORM} .lane-form__color-picker .color-swatch`)
const voiceSwatch = (aPage: Page, aVoiceId: number): Locator =>
  aPage.locator(`${LANE_FORM} [data-lane-form-voice="${aVoiceId}"] .lane-form__voice-color .color-swatch`)

/** Голос из ДАМПА (сервер подмешивает в него секцию voiceState — то, что видит владелец). */
interface DumpVoice { readonly id: number; readonly description: string; readonly color: string | null }
const dumpVoices = async (aPage: Page): Promise<DumpVoice[]> =>
  await aPage.evaluate((): DumpVoice[] => {
    type Audio = { gnauralSchedule: { voices: DumpVoice[] } | null }
    const root = document.querySelector("#q-app") as
      | { __vue_app__?: { config: { globalProperties: { $pinia?: { _s: Map<string, unknown> } } } } }
      | null
    const audio = root?.__vue_app__?.config.globalProperties.$pinia?._s.get("audio") as Audio | undefined
    return (audio?.gnauralSchedule?.voices ?? []).map((aV) => ({ id: aV.id, description: aV.description, color: aV.color }))
  })

/** Открыть пикер свотча, кликнуть клетку палитры, закрыть пикер; вернуть цвет свотча после выбора. */
async function pickFromPalette(aPage: Page, aSwatch: Locator, aCell: number): Promise<string> {
  await aSwatch.first().click({ timeout: 10_000 })
  await aPage.locator(".color-swatch__popup .q-color-picker__cube").nth(aCell).click({ timeout: 10_000 })
  await aPage.locator(".color-swatch__popup button").first().click({ timeout: 10_000 })
  await aPage.locator(".color-swatch__popup").first().waitFor({ state: "detached", timeout: 10_000 })
  return await bgOf(aSwatch)
}

/** Цвет на холсте полосы: сколько пикселей совпадают с ним (±6 на канал — сглаживание линий). */
async function pixelsOf(aPage: Page, aLaneId: number, aHex: string): Promise<number> {
  const px = await readCanvas(laneCanvas(aPage, aLaneId))
  const want = [1, 3, 5].map((aI) => Number.parseInt(aHex.slice(aI, aI + 2), 16))
  let n = 0
  for (let o = 0; o < px.data.length; o += 4) {
    if (Math.abs(px.data[o]! - want[0]!) <= 6 && Math.abs(px.data[o + 1]! - want[1]!) <= 6 && Math.abs(px.data[o + 2]! - want[2]!) <= 6) n += 1
  }
  return n
}

const laneColorOf = async (aSandbox: SandboxServer, aProjectId: string, aLaneId: number): Promise<unknown> => {
  const section = (await readSection(aSandbox, aProjectId, "gtrackLanes")) as { lanes?: { id: number; color?: unknown }[] } | null
  return section?.lanes?.find((aL) => aL.id === aLaneId)?.color
}

if (withdrawSandboxDirEnv()) info("снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `lane-color-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
try {
  const file = join(sandbox.filesDir, `${stem}.gnaural`)
  await writeFile(file, gnauralXml(stem, VOICE_NAMES.map((aName, aI) => ({ name: aName, entries: [[30, 150 + aI * 60, 4], [30, 180 + aI * 60, 6]] }))), "utf8")
  const { voices, projectId } = await firstOpen(browser, sandbox, file)
  check("расписание загружено: три голоса", voices.length === 3, `голосов ${voices.length}`)
  const lanes = [
    { id: 1, voiceIds: [0], mode: "base", modes: ["base"], hidden: false },
    { id: 2, voiceIds: [1], mode: "base", modes: ["base"], hidden: false },
    { id: 3, voiceIds: [0, 1, 2], mode: "base", modes: ["base"], hidden: false },
  ]
  check("раскладка из трёх полос записана", (await putSection(sandbox, projectId, "gtrackLanes", { lanes })) === 200)

  let page = await openForest(browser, sandbox, file)
  const errors: string[] = []
  page.on("pageerror", (aError) => errors.push(String(aError)))
  await page.setViewportSize({ width: 1600, height: 1300 })
  const ready = await waitUntil(async () => await stripe(page, 3).count(), (aN) => aN === 1, 30_000)

  // [0] Контроль.
  const s0 = [await bgOf(stripe(page, 1)), await bgOf(stripe(page, 2)), await bgOf(stripe(page, 3))]
  check("[0] контроль: три полосы, полоски — цвет голоса у одноголосых и нейтральная у многоголосой",
    ready.ok && s0.join(",") === [PALETTE[0], PALETTE[1], NEUTRAL].join(","), s0.join(","))

  // [1] Цвет полосы 3 из формы.
  await openLaneFormOf(page, 3)
  const hasLaneRow = (await laneSwatch(page).count()) === 1
  check("[1] в форме полосы — строка «Цвет полосы», свотч «своего нет»",
    hasLaneRow && (await laneSwatch(page).first().getAttribute("class"))?.includes("color-swatch--auto") === true)
  if (hasLaneRow) {
    const chosen = await pickFromPalette(page, laneSwatch(page), 10)
    info(`выбран цвет полосы ${chosen}`)
    const striped = await waitUntil(async () => await bgOf(stripe(page, 3)), (aC) => aC === chosen, 10_000)
    check("[1] полоска полосы 3 и её строка в панели — выбранный цвет",
      striped.ok && (await bgOf(rowStripe(page, 3))) === chosen && !PALETTE.includes(chosen) && chosen !== NEUTRAL,
      `полоска ${striped.value}, строка ${await bgOf(rowStripe(page, 3))}, выбран ${chosen}`)
    const stored = await waitUntil(async () => await laneColorOf(sandbox, projectId, 3), (aC) => typeof aC === "string" && aC.toLowerCase() === chosen, 10_000)
    check("[1] в раскладке проекта у полосы 3 color — выбранный", stored.ok, JSON.stringify(stored.value))
    const own = await pixelsOf(page, 3, chosen)
    const voice0 = await pixelsOf(page, 3, PALETTE[0]!)
    const dump = await dumpVoices(page)
    check("[1] кривые полосы 3 — цвета голосов: выбранного цвета на холсте нет, цвета голоса 0 есть; голоса без цвета",
      own === 0 && voice0 > 0 && dump.every((aV) => aV.color === null), `выбранный ${own} пикс., голос 0 ${voice0} пикс., дамп ${JSON.stringify(dump.map((aV) => aV.color))}`)

    // [2] Сброс.
    await page.locator(`${LANE_FORM} .lane-form__color .color-swatch__reset`).first().click({ timeout: 10_000 })
    const back = await waitUntil(async () => await bgOf(stripe(page, 3)), (aC) => aC === NEUTRAL, 10_000)
    const gone = await waitUntil(async () => await laneColorOf(sandbox, projectId, 3), (aC) => aC === undefined, 10_000)
    check("[2] «Как по умолчанию» — полоска нейтральная, поля color в раскладке нет", back.ok && gone.ok, `${back.value} / ${JSON.stringify(gone.value)}`)
  }

  // [5] LCL1.7 (LCL-D9; п. 3 владельца: «Кружок с выбором цвета перенеси влево, а на его месте сделай кнопку-крестик для
  // закрыти япанели настроек»): кружок слева от подписи, крестик у правого края строки — и закрывает панель.
  await openLaneFormOf(page, 3)
  const geom = await page.evaluate((aForm) => {
    const row = document.querySelector(`${aForm} [data-lane-form-color]`)
    const box = (aEl: Element | null | undefined): { l: number; r: number } | null => {
      const rect = aEl?.getBoundingClientRect()
      return rect === undefined ? null : { l: Math.round(rect.left), r: Math.round(rect.right) }
    }
    return { row: box(row), swatch: box(row?.querySelector(".color-swatch")), label: box(row?.querySelector(".lane-view__label")), close: box(row?.querySelector(".lane-form__close")) }
  }, LANE_FORM)
  const layoutOk = geom.row !== null && geom.swatch !== null && geom.label !== null && geom.close !== null &&
    geom.swatch.r <= geom.label.l && geom.close.l >= geom.label.r && geom.row.r - geom.close.r <= 8
  check("[5] строка «Цвет полосы»: кружок слева от подписи, крестик у правого края", layoutOk, JSON.stringify(geom))
  if (geom.close !== null) {
    // LCL1.9 (LCL-D10; п. 4: «Крестик должен закрывать только панель натроек полосы/голоса, а не всю большую
    // панель"Параметры полос"»): форма уходит (выбора нет), панель и список полос остаются, кнопка тулбара нажата.
    await page.locator(`${LANE_FORM} .lane-form__close`).first().click({ timeout: 10_000 })
    const closed = await waitUntil(async () => ({
      panel: await page.locator(LANE_FORM).count(),
      toolbar: await page.locator('button[aria-label="Параметры полос"]').first().getAttribute("aria-expanded"),
      form: await page.locator(`${LANE_FORM} [data-lane-form-color]`).count(),
      selected: await page.locator(".lane-panel__row--selected").count(),
      rows: await page.locator("[data-lane-panel-row^='lane:']").count(),
    }), (aV) => aV.panel === 1 && aV.toolbar === "true" && aV.form === 0 && aV.selected === 0 && aV.rows === 3, 10_000)
    check("[5] крестик закрывает только форму полосы: выбора и формы нет, панель со списком полос открыта", closed.ok, JSON.stringify(closed.value))
  } else {
    check("[5] крестик закрывает только форму полосы: выбора и формы нет, панель со списком полос открыта", false, "крестика нет")
  }

  // [3] Цвет голоса 1 с точки в форме полосы 2.
  await openLaneFormOf(page, 2)
  const hasDot = (await voiceSwatch(page, 1).count()) === 1
  check("[3] у голоса в форме полосы — точка-пикер", hasDot)
  if (hasDot) {
    const chosen = await pickFromPalette(page, voiceSwatch(page, 1), 20)
    info(`выбран цвет голоса 1 ${chosen}`)
    const dumped = await waitUntil(async () => (await dumpVoices(page)).find((aV) => aV.id === 1)?.color ?? null,
      (aC) => (aC ?? "").toLowerCase() === chosen, 15_000)
    check("[3] выбранный цвет — в дампе у голоса 1", dumped.ok && !PALETTE.includes(chosen), `${dumped.value} / ${chosen}`)
    const striped = await waitUntil(async () => await bgOf(stripe(page, 2)), (aC) => aC === chosen, 10_000)
    const curve = await waitUntil(async () => await pixelsOf(page, 2, chosen), (aN) => aN > 0, 10_000)
    check("[3] полоска одноголосой полосы 2 и её кривая — цвет голоса; многоголосая полоса 3 — нейтральная",
      striped.ok && curve.ok && (await bgOf(stripe(page, 3))) === NEUTRAL, `полоска ${striped.value}, пикс. кривой ${curve.value}, полоса 3 ${await bgOf(stripe(page, 3))}`)
  }

  // [4] Закреплённая палитра: новый голос, удаление голоса выше, перезагрузка.
  await closeLaneForm(page)
  await page.locator('.audio-page__spectrogram-header button:has(i:text-is("person_add"))').first().click({ timeout: 20_000 })
  const confirm = page.locator('[data-testid="voice-create-confirm"]').first()
  await confirm.waitFor({ timeout: 20_000 })
  await page.locator('input[data-testid="voice-create-name"]').first().fill(NEW_VOICE)
  await confirm.click({ timeout: 20_000 })
  await confirm.waitFor({ state: "detached", timeout: 20_000 })
  const created = await waitUntil(async () => (await dumpVoices(page)).find((aV) => aV.description === NEW_VOICE) ?? null, (aV) => aV !== null, 20_000)
  const newId = created.value?.id ?? -1
  check("[4] новый голос (цвет не выбран) — свой цвет палитры по индексу вставки 3", created.value?.color?.toLowerCase() === PALETTE[3],
    JSON.stringify(created.value))

  await openLaneFormOf(page, 1)
  await page.locator(".lane-view__remove-voice").first().click({ timeout: 20_000 })
  const ok = page.locator('.q-dialog button:has-text("Удалить голос")').first()
  // Вопрос «Удалить голос» — подтверждение с кнопкой того же имени (NP5.2); isVisible не ждёт — ждём явно.
  if (await ok.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false)) await ok.click({ timeout: 10_000 })
  const removed = await waitUntil(async () => (await dumpVoices(page)).map((aV) => aV.id), (aIds) => !aIds.includes(0), 20_000)
  const afterRemove = (await dumpVoices(page)).find((aV) => aV.id === newId)
  check("[4] после удаления голоса 0 (выше) цвет нового прежний", removed.ok && afterRemove?.color?.toLowerCase() === PALETTE[3],
    `голоса ${JSON.stringify(removed.value)}, новый ${JSON.stringify(afterRemove)}`)
  await closeLaneForm(page)

  // Перезагрузка: запись файла (write-through) должна успеть — ждём, что тег цвета нового голоса в файле.
  const inFile = await waitUntil(async () => await readFile(file, "utf8"), (aXml) => aXml.includes(`<mindwave_color>${PALETTE[3]}</mindwave_color>`) && !aXml.includes(`${VOICE_NAMES[0]}<`), 20_000)
  info(`в файле тег цвета нового голоса: ${inFile.ok} (${inFile.ms} мс)`)
  await page.close()
  page = await openForest(browser, sandbox, file)
  const reloaded = await waitUntil(async () => (await dumpVoices(page)).find((aV) => aV.id === newId) ?? null, (aV) => aV !== null, 30_000)
  check("[4] после перезагрузки цвет нового голоса прежний", reloaded.value?.color?.toLowerCase() === PALETTE[3], JSON.stringify(reloaded.value))
  check("ошибок на странице нет", errors.length === 0, errors.slice(0, 2).join(" | "))
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-lane-color", "свой цвет полосы, цвет голоса с точки, закреплённая палитра")
