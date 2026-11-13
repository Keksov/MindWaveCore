// lane-panel LNP3.9 (LNP-D22) — своя форма «Параметров полос» для полосы только из аудиоголосов (план, п. 14).
//
// Владелец: «Для аудио дорожек/клипов должен быть другой набор настроек (точно тут не нужны базовая частота и частота
// биений)» — выбран вариант «Своя форма для аудио». Документ — PCM-фикстура (pcm-voice-fixture.ts): шумовой голос
// «Meditative voice» и PCM-голос nature-a.wav, по умолчанию оба на одной полосе. Проверки:
//   [0] смешанная полоса (шум + аудио) — обычная форма: «Базовая частота» и «Частота биений» есть;
//   [1] голос nature-a.wav снят с полосы и получил свою (« + Полоса») — его форма аудиоформа: частотных режимов нет,
//       группы «Клипы» и «Уровни», «Показывать клипы», «Громкость», «Баланс», «Полоса баланса» — одна;
//   [2] «Показывать клипы» в аудиоформе меняет число графиков полосы на трекбаре;
//   [3] в полосу добавлен шумовой голос — форма снова обычная (частотные режимы вернулись).
// До LNP3.9 падает [1]: у аудиополосы те же частотные режимы и две «Полосы баланса».
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-lnp-audio-lane-form.ts [--headed]
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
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

interface FormView { readonly modes: string[]; readonly groups: string[]; readonly balanceBands: number; readonly selectedLabel: string }

const formView = async (aPage: Page): Promise<FormView> => await aPage.evaluate((aForm) => {
  const root = document.querySelector<HTMLElement>(aForm)
  return {
    modes: [...(root?.querySelectorAll<HTMLElement>(".lane-view__block--schedule .lane-view__mode-box") ?? [])].map((aEl) => (aEl.textContent ?? "").trim()),
    groups: [...(root?.querySelectorAll<HTMLElement>("[data-lane-form-group]") ?? [])].map((aEl) => aEl.getAttribute("data-lane-form-group") ?? ""),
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
  check("[0] смешанная полоса — обычная форма: частотные режимы есть, групп аудиоформы нет",
    mixed.value.modes.includes(BASE) && mixed.value.modes.includes(BEAT) && mixed.value.groups.length === 0, JSON.stringify(mixed.value))

  // [1] nature-a.wav — на свою полосу.
  const idsBefore = await stackLaneIds(page)
  const lanesBefore = idsBefore.length
  await voiceBox(page, "nature-a.wav").click()
  const orphan = page.locator("[data-lane-panel-orphan]", { hasText: "nature-a.wav" }).first()
  await orphan.waitFor({ timeout: 10_000 })
  await orphan.locator(".lane-panel__add-lane").click()
  const added = await waitUntil(async () => await stackLaneIds(page), (aIds) => aIds.length === lanesBefore + 1, 10_000)
  const audio = await waitUntil(async () => await formView(page), (aV) => aV.selectedLabel.includes("nature-a.wav") && aV.groups.length > 0, 10_000)
  info(`аудиополоса: ${JSON.stringify(audio.value)}`)
  check("[1] голос получил свою полосу, она выбрана", added.ok && audio.value.selectedLabel.includes("nature-a.wav"), audio.value.selectedLabel)
  check("[1] у аудиополосы нет «Базовой частоты» и «Частоты биений»",
    audio.ok && !audio.value.modes.includes(BASE) && !audio.value.modes.includes(BEAT), JSON.stringify(audio.value.modes))
  check("[1] группы «Клипы» и «Уровни»; режимы «Показывать клипы», «Громкость», «Баланс»",
    audio.value.groups.join("|") === "clips|levels" && audio.value.modes.join("|") === "Показывать клипы|Громкость|Баланс", JSON.stringify(audio.value))
  check("[1] «Полоса баланса» — одна", audio.value.balanceBands === 1, String(audio.value.balanceBands))

  // [2] «Показывать клипы» работает.
  const audioLaneId = added.value.find((aId) => !idsBefore.includes(aId)) ?? ""
  const clipsBox = page.locator(`${FORM} .lane-view__mode-box`, { hasText: "Показывать клипы" }).first()
  const wasOn = (await clipsBox.getAttribute("aria-checked")) === "true"
  const before = await laneCanvasCount(page, audioLaneId)
  await clipsBox.click()
  const changed = await waitUntil(async () => await laneCanvasCount(page, audioLaneId), (aN) => (wasOn ? aN < before : aN > before), 10_000)
  check(`[2] «Показывать клипы» ${wasOn ? "убрал" : "добавил"} полосе график`, changed.ok, `${before} → ${changed.value} (полоса ${audioLaneId})`)
  await clipsBox.click()

  // [3] Шумовой голос в аудиополосу — форма снова обычная.
  await voiceBox(page, "Meditative voice").click()
  const back = await waitUntil(async () => await formView(page), (aV) => aV.groups.length === 0 && aV.modes.includes(BASE), 10_000)
  check("[3] со вторым (шумовым) голосом полоса смешанная — форма обычная", back.ok, JSON.stringify(back.value))

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-lnp-audio-lane-form", "аудиополоса: своя форма без частот, группы «Клипы» и «Уровни», смешанная — обычная")
