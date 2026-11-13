// lane-panel LNP3.7 (LNP-D20) — панель «Параметры дорожек»: раздел «Полосы» и раздел «Голоса» (план, п. 13).
//
// Владелец: «Полная путаница между понятиями Голос и Дорожка» — строка списка была то полосой трекбара с кнопками голоса,
// то голосом, разложенным на полосы (группы LNP-D18), и один голос выглядел по-разному в зависимости от раскладки.
// Выбрано «Список = полосы»: строка — ровно одна полоса трекбара в порядке стека, подпись «Голос: режим + режим» (что на
// ней нарисовано), у строки только глаз; звук и микс — в отдельном разделе «Голоса». Проверки (своё расписание на два
// тональных голоса):
//   [0] раскладка по умолчанию: разделы «Полосы» и «Голоса»; по строке на полосу, подпись «GroupVoiceX: режим», у строки
//       полосы ровно один глаз и ни звука, ни микса; групп (заголовков со стрелкой) нет;
//   [1] раздел «Голоса»: по строке на голос, у каждой одна кнопка звука и одна микса, «+ полоса» нет (у голосов есть полосы);
//   [2] «Все режимы — на одной полосе голоса»: строк полос столько же, сколько голосов, а совмещение видно в подписи («+»);
//   [3] «Показать все режимы для каждого голоса»: строк полос — сколько полос на трекбаре, у каждой имя голоса и один
//       режим, групп нет, голосов по-прежнему два;
//   [4] звук голоса в разделе «Голоса» глушит голос, повторный — возвращает;
//   [5] отсоединённое окно — те же разделы.
// До LNP3.7 падает [0]: разделов нет, у строки полосы свои звук и микс, подпись «GroupVoiceA · режим»; на [3] — группы.
// Сценарий заменил прежний T-193 (scenario-lnp-voice-groups.ts, группы голоса — их больше нет).
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-lnp-strips-voices.ts [--headed]
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { check, finish, gnauralXml, info, waitUntil } from "./et-scenario-kit.ts"
import { viewKeyPrefix } from "./hosts.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3461)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lnp-strips-voices-${Date.now()}-${process.pid}`)
const filesDir = join(sandboxDir, "files", "LnpStrips")
await mkdir(filesDir, { recursive: true })
const fixture = join(filesDir, "lnp-strips.gnaural")
await writeFile(fixture, gnauralXml("lnp strips", [
  { name: "GroupVoiceA", entries: [[20, 150, 4], [20, 170, 6]] },
  { name: "GroupVoiceB", entries: [[20, 90, 3], [20, 110, 5]] },
]), "utf8")
const sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser: Browser = await chromium.launch({ headless: !headed })

const BARS = ".tracks-panel__gtrack-header[data-gtrack-lane-bar]"
const listButton = (aPage: Page) => aPage.locator('button[aria-label="Параметры дорожек"]').first()

interface StripView { readonly id: string; readonly label: string; readonly eyes: number; readonly sounds: number }
interface VoiceView { readonly id: string; readonly label: string; readonly mutes: number; readonly mixes: number; readonly muteIcon: string; readonly adds: number }
interface PanelView {
  readonly sections: string[]
  readonly groups: number
  readonly strips: StripView[]
  readonly voices: VoiceView[]
  readonly bars: number
}

const panelView = async (aPage: Page): Promise<PanelView> => await aPage.evaluate((aBars) => ({
  sections: [...document.querySelectorAll<HTMLElement>("[data-lane-panel-section]")].map((aEl) => (aEl.textContent ?? "").trim()),
  groups: document.querySelectorAll("[data-lane-panel-group]").length,
  strips: [...document.querySelectorAll<HTMLElement>("[data-lane-panel-row^='lane:']")].map((aEl) => ({
    id: aEl.getAttribute("data-lane-panel-row") ?? "",
    label: (aEl.querySelector(".lane-panel__label")?.textContent ?? "").trim(),
    eyes: aEl.querySelectorAll(".lane-panel__row-eye").length,
    sounds: aEl.querySelectorAll(".lane-panel__row-mute, .lane-panel__row-mix, .lane-panel__voice-mute, .lane-panel__voice-mix").length,
  })),
  voices: [...document.querySelectorAll<HTMLElement>("[data-lane-panel-voice]")].map((aEl) => ({
    id: aEl.getAttribute("data-lane-panel-voice") ?? "",
    label: (aEl.querySelector(".lane-panel__label")?.textContent ?? "").trim(),
    mutes: aEl.querySelectorAll(".lane-panel__voice-mute").length,
    mixes: aEl.querySelectorAll(".lane-panel__voice-mix").length,
    muteIcon: (aEl.querySelector(".lane-panel__voice-mute .q-icon")?.textContent ?? "").trim(),
    adds: aEl.querySelectorAll(".lane-panel__add-lane").length,
  })),
  bars: document.querySelectorAll(aBars).length,
}), BARS)

const applyPreset = async (aPage: Page, aKind: string): Promise<void> => {
  await aPage.locator("[data-lane-panel] .lane-panel__layout").click()
  await aPage.locator(`[data-lane-panel-preset="${aKind}"]`).click()
}

const errors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(([aPrefix]: [string]) => {
    localStorage.setItem(`${aPrefix}panel-track-list-mode`, "floating")
    localStorage.setItem(`${aPrefix}panel-track-list-float`, JSON.stringify({ x: 1060, y: 60, w: 600, h: 820 }))
  }, [viewKeyPrefix()] as [string])
  const main = await context.newPage()
  main.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await main.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await main.waitForTimeout(1000)
  await preloadFixture(main, fixture)
  await waitUntil(async () => await main.locator(BARS).count(), (aN) => aN >= 2, 30_000)
  await listButton(main).click()
  await main.locator("[data-lane-panel]").first().waitFor({ timeout: 5_000 })

  // [0] Раскладка по умолчанию — полоса на голос.
  const v0 = (await waitUntil(async () => await panelView(main), (aV) => aV.strips.length === 2, 10_000)).value
  info(`по умолчанию: ${JSON.stringify(v0)}`)
  check("[0] разделы «Полосы» и «Голоса»", v0.sections.join("|") === "Полосы|Голоса", JSON.stringify(v0.sections))
  check("[0] подпись полосы — «Голос: режим»", v0.strips.length === 2 && v0.strips.every((aS) => /^GroupVoice[AB]: \S/.test(aS.label)),
    JSON.stringify(v0.strips.map((aS) => aS.label)))
  check("[0] у строки полосы только глаз — ни звука, ни микса", v0.strips.length === 2 && v0.strips.every((aS) => aS.eyes === 1 && aS.sounds === 0),
    JSON.stringify(v0.strips))
  check("[0] групп нет", v0.groups === 0, String(v0.groups))

  // [1] Раздел «Голоса».
  check("[1] по строке на голос, у каждой один звук и один микс, «+ полоса» нет",
    v0.voices.length === 2 && v0.voices.every((aV) => /^GroupVoice[AB]$/.test(aV.label) && aV.mutes === 1 && aV.mixes === 1 && aV.adds === 0),
    JSON.stringify(v0.voices))

  // [2] Все режимы на одной полосе голоса — совмещение видно в подписи.
  await applyPreset(main, "show-all-modes-stacked")
  const stacked = await waitUntil(async () => await panelView(main), (aV) => aV.strips.length === 2 && aV.strips.every((aS) => aS.label.includes(" + ")), 10_000)
  info(`все режимы на полосе: ${JSON.stringify(stacked.value.strips)}`)
  check("[2] полос — по одной на голос, совмещённые режимы видны в подписи через «+»", stacked.ok,
    JSON.stringify(stacked.value.strips.map((aS) => aS.label)))

  // [3] Все режимы — по полосе на режим.
  await applyPreset(main, "show-all-modes")
  const spread = await waitUntil(async () => await panelView(main), (aV) => aV.strips.length >= 6 && aV.strips.length === aV.bars, 10_000)
  const v3 = spread.value
  info(`по полосе на режим: ${JSON.stringify(v3)}`)
  check("[3] строк полос — столько же, сколько полос на трекбаре", spread.ok, `${v3.strips.length} строк, ${v3.bars} полос`)
  check("[3] у каждой — имя голоса и один режим, только глаз", v3.strips.length >= 6 && v3.strips.every((aS) => /^GroupVoice[AB]: [^+]+$/.test(aS.label) && aS.eyes === 1 && aS.sounds === 0),
    JSON.stringify(v3.strips.map((aS) => aS.label)))
  check("[3] групп нет, голосов по-прежнему два", v3.groups === 0 && v3.voices.length === 2, `групп ${v3.groups}, голосов ${v3.voices.length}`)

  // [4] Звук голоса.
  const voiceA = () => main.locator("[data-lane-panel-voice]", { hasText: "GroupVoiceA" }).first()
  const muteIconA = async () => (await panelView(main)).voices.find((aV) => aV.label === "GroupVoiceA")?.muteIcon ?? ""
  const before = await muteIconA()
  await voiceA().locator(".lane-panel__voice-mute").click()
  const muted = await waitUntil(muteIconA, (aI) => aI === "volume_off", 5_000)
  check("[4] звук в разделе «Голоса» глушит голос", before === "volume_up" && muted.ok, `${before} → ${muted.value}`)
  await voiceA().locator(".lane-panel__voice-mute").click()
  const unmuted = await waitUntil(muteIconA, (aI) => aI === "volume_up", 5_000)
  check("[4] повторный — возвращает", unmuted.ok, unmuted.value)

  // [5] Отсоединённое окно.
  const panelWindow = main.locator(".panel-window:has([data-lane-panel])")
  await panelWindow.locator(".panel-window__dock-menu-btn").click()
  await main.locator(".q-menu .panel-minimap").waitFor({ timeout: 5_000 })
  const [child] = await Promise.all([
    context.waitForEvent("page"),
    main.locator('.q-menu .q-item:has-text("Отдельное окно")').click(),
  ])
  child.on("pageerror", (aError) => errors.push(`[ребёнок] pageerror: ${String(aError)}`))
  await child.waitForLoadState()
  const childView = await waitUntil(async () => await panelView(child), (aV) => aV.strips.length === v3.strips.length && aV.voices.length === 2, 20_000)
  check("[5] отсоединённое окно — те же полосы и раздел «Голоса»",
    childView.ok && childView.value.sections.join("|") === "Полосы|Голоса" && childView.value.strips.every((aS) => aS.sounds === 0)
      && childView.value.voices.every((aV) => aV.mutes === 1 && aV.mixes === 1),
    JSON.stringify({ sections: childView.value.sections, strips: childView.value.strips.length, voices: childView.value.voices }))

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-lnp-strips-voices", "полосы и голоса: строка = полоса трекбара, звук и микс — в разделе «Голоса», отсоединённое окно")
