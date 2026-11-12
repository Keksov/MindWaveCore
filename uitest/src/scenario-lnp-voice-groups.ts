// lane-panel LNP3.5 (LNP-D18) — группы голоса в панели «Параметры дорожек» (план, п. 11).
//
// Владелец: «мне кажется, что это избыточно показывать для каждого голоса строчку в этом списке» — голос, разложенный по
// режимам («Показать все режимы для каждого голоса»), давал по строке на режим, и в каждой повторялись имя голоса и
// кнопки звука/микса (они общие для голоса). Выбрано «Группа голоса»: заголовок с именем, звуком и миксом один раз, под
// ним режимы-дорожки с одним глазом; группа сворачивается. Проверки (своё расписание на два тональных голоса):
//   [0] (LNP3.6, LNP-D19, п. 12) одиночная дорожка голоса — обычная строка «Голос · режим», режим приглушён;
//   [1] после «Раскладка» → «Показать все режимы для каждого голоса» — по группе на голос; в заголовке ровно одна кнопка
//       звука и одна микса; у дорожек группы их нет, только глаз; подпись дорожки — режим без имени голоса;
//   [2] звук в заголовке глушит голос (иконка заголовка меняется), повторный — возвращает;
//   [3] свёртка: строк дорожек группы не видно, в заголовке сводка «N · видно M»; глаз дорожки до свёртки отражён в M;
//   [4] клик по имени дорожки на трекбаре при свёрнутой группе разворачивает её и выбирает строку;
//   [5] отсоединённое окно показывает те же группы.
// До LNP3.5 падает [1]: групп нет, у каждой дорожки свои звук и микс и имя голоса в подписи. До LNP3.6 падает [0]:
// подпись одиночной дорожки была «режим · голос».
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-lnp-voice-groups.ts [--headed]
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

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lnp-voice-groups-${Date.now()}-${process.pid}`)
const filesDir = join(sandboxDir, "files", "LnpGroups")
await mkdir(filesDir, { recursive: true })
const fixture = join(filesDir, "lnp-groups.gnaural")
await writeFile(fixture, gnauralXml("lnp groups", [
  { name: "GroupVoiceA", entries: [[20, 150, 4], [20, 170, 6]] },
  { name: "GroupVoiceB", entries: [[20, 90, 3], [20, 110, 5]] },
]), "utf8")
const sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser: Browser = await chromium.launch({ headless: !headed })

const BARS = ".tracks-panel__gtrack-header[data-gtrack-lane-bar]"
const listButton = (aPage: Page) => aPage.locator('button[aria-label="Параметры дорожек"]').first()

interface GroupView {
  readonly key: string
  readonly label: string
  readonly expanded: boolean
  readonly mutes: number
  readonly mixes: number
  readonly muteIcon: string
  readonly summary: string
}
interface LaneView { readonly id: string; readonly label: string; readonly inGroup: boolean; readonly mutes: number; readonly mixes: number; readonly eyes: number; readonly selected: boolean }

const listView = async (aPage: Page) => await aPage.evaluate(() => {
  const groups: GroupView[] = [...document.querySelectorAll<HTMLElement>("[data-lane-panel-group]")].map((aEl) => ({
    key: aEl.getAttribute("data-lane-panel-group") ?? "",
    label: (aEl.querySelector(".lane-panel__label")?.textContent ?? "").trim(),
    expanded: aEl.getAttribute("aria-expanded") === "true",
    mutes: aEl.querySelectorAll(".lane-panel__row-mute").length,
    mixes: aEl.querySelectorAll(".lane-panel__row-mix").length,
    muteIcon: (aEl.querySelector(".lane-panel__row-mute .q-icon")?.textContent ?? "").trim(),
    summary: (aEl.querySelector("[data-lane-panel-group-summary]")?.textContent ?? "").trim(),
  }))
  const lanes: LaneView[] = [...document.querySelectorAll<HTMLElement>("[data-lane-panel-row^='lane:']")].map((aEl) => ({
    id: aEl.getAttribute("data-lane-panel-row") ?? "",
    label: (aEl.querySelector(".lane-panel__label")?.textContent ?? "").trim(),
    inGroup: aEl.classList.contains("lane-panel__row--in-group"),
    mutes: aEl.querySelectorAll(".lane-panel__row-mute").length,
    mixes: aEl.querySelectorAll(".lane-panel__row-mix").length,
    eyes: aEl.querySelectorAll(".lane-panel__row-eye").length,
    selected: aEl.classList.contains("lane-panel__row--selected"),
  }))
  return { groups, lanes }
})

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

  // [0] Одиночные дорожки (раскладка по умолчанию — по дорожке на голос): голос первым, режим приглушён.
  const single = await waitUntil(async () => await main.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-lane-panel-row^='lane:']")].map((aEl) => ({
      label: (aEl.querySelector(".lane-panel__label")?.textContent ?? "").trim(),
      sub: (aEl.querySelector(".lane-panel__label-sub")?.textContent ?? "").trim(),
      subOpacity: (() => { const el = aEl.querySelector<HTMLElement>(".lane-panel__label-sub"); return el === null ? 1 : Number(getComputedStyle(el).opacity) })(),
    }))), (aR) => aR.length === 2, 10_000)
  info(`одиночные: ${JSON.stringify(single.value)}`)
  check("[0] одиночная дорожка — «Голос · режим», режим приглушён",
    single.ok && single.value.every((aR) => /^GroupVoice[AB] · \S/.test(aR.label) && aR.sub.startsWith("· ") && aR.subOpacity < 0.9),
    JSON.stringify(single.value))

  // [1] Все режимы по дорожке → группы голоса.
  await main.locator("[data-lane-panel] .lane-panel__layout").click()
  await main.locator('[data-lane-panel-preset="show-all-modes"]').click()
  const spread = await waitUntil(async () => await listView(main), (aV) => aV.groups.length === 2 && aV.lanes.length >= 6, 10_000)
  info(`после «все режимы»: ${JSON.stringify(spread.value)}`)
  const v1 = spread.value
  check("[1] по группе на голос", v1.groups.length === 2 && v1.groups.some((aG) => aG.label === "GroupVoiceA") && v1.groups.some((aG) => aG.label === "GroupVoiceB"),
    JSON.stringify(v1.groups.map((aG) => aG.label)))
  check("[1] в заголовке группы — одна кнопка звука и одна микса", v1.groups.length === 2 && v1.groups.every((aG) => aG.mutes === 1 && aG.mixes === 1 && aG.expanded),
    JSON.stringify(v1.groups))
  check("[1] у дорожек группы нет звука и микса, только глаз", v1.lanes.length >= 6 && v1.lanes.every((aL) => aL.inGroup && aL.mutes === 0 && aL.mixes === 0 && aL.eyes === 1),
    JSON.stringify(v1.lanes))
  check("[1] подпись дорожки группы — режим без имени голоса", v1.lanes.every((aL) => aL.label !== "" && !aL.label.includes("GroupVoice")),
    JSON.stringify(v1.lanes.map((aL) => aL.label)))

  // [2] Звук в заголовке — голоса.
  const groupA = () => main.locator("[data-lane-panel-group]", { hasText: "GroupVoiceA" }).first()
  const muteIconA = async () => (await listView(main)).groups.find((aG) => aG.label === "GroupVoiceA")?.muteIcon ?? ""
  const before = await muteIconA()
  await groupA().locator(".lane-panel__row-mute").click()
  const muted = await waitUntil(muteIconA, (aI) => aI !== before, 5_000)
  check("[2] звук в заголовке глушит голос", before === "volume_up" && muted.value === "volume_off", `${before} → ${muted.value}`)
  await groupA().locator(".lane-panel__row-mute").click()
  const unmuted = await waitUntil(muteIconA, (aI) => aI === "volume_up", 5_000)
  check("[2] повторный — возвращает", unmuted.ok, unmuted.value)

  // [3] Свёртка; глаз одной дорожки до свёртки отражён в сводке.
  const groupALaneIds = await main.evaluate(() => {
    const head = [...document.querySelectorAll<HTMLElement>("[data-lane-panel-group]")].find((aEl) => aEl.textContent?.includes("GroupVoiceA"))
    const ids: string[] = []
    let next = head?.nextElementSibling as HTMLElement | null
    while (next !== null && next !== undefined && next.classList.contains("lane-panel__row--in-group")) {
      ids.push(next.getAttribute("data-lane-panel-row") ?? "")
      next = next.nextElementSibling as HTMLElement | null
    }
    return ids
  })
  const total = groupALaneIds.length
  await main.locator(`[data-lane-panel-row="${groupALaneIds[0]}"] .lane-panel__row-eye`).click()
  await main.waitForTimeout(300)
  await groupA().locator(".lane-panel__label").click()
  const collapsed = await waitUntil(async () => await listView(main), (aV) => !aV.groups.find((aG) => aG.label === "GroupVoiceA")!.expanded, 5_000)
  const gA = collapsed.value.groups.find((aG) => aG.label === "GroupVoiceA")!
  check("[3] свёрнутая группа: строк её дорожек не видно", collapsed.ok && !collapsed.value.lanes.some((aL) => groupALaneIds.includes(aL.id)),
    JSON.stringify({ groupALaneIds, lanes: collapsed.value.lanes.map((aL) => aL.id) }))
  check("[3] сводка «N · видно M» учитывает скрытую дорожку", gA.summary === `${total} · видно ${total - 1}`, `${gA.summary} (дорожек ${total})`)

  // [4] Клик по имени дорожки на трекбаре разворачивает группу.
  const shownLaneId = groupALaneIds[1]!.slice("lane:".length)
  await main.locator(`[data-gtrack-lane-bar="${shownLaneId}"] .tracks-panel__gtrack-header-title--lane`).first().click()
  const expanded = await waitUntil(async () => await listView(main),
    (aV) => aV.groups.find((aG) => aG.label === "GroupVoiceA")!.expanded && aV.lanes.some((aL) => aL.id === `lane:${shownLaneId}` && aL.selected), 5_000)
  check("[4] клик по имени на трекбаре развернул группу и выбрал строку", expanded.ok, JSON.stringify(expanded.value.lanes.filter((aL) => aL.selected)))
  await main.locator(`[data-lane-panel-row="${groupALaneIds[0]}"] .lane-panel__row-eye`).click()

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
  const childView = await waitUntil(async () => await listView(child), (aV) => aV.groups.length === 2, 20_000)
  check("[5] отсоединённое окно — те же группы, звук и микс в заголовках",
    childView.ok && childView.value.groups.every((aG) => aG.mutes === 1 && aG.mixes === 1) && childView.value.lanes.every((aL) => aL.mutes === 0),
    JSON.stringify(childView.value.groups))

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} catch (aError) {
  check("сценарий дошёл до конца", false, String(aError))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-lnp-voice-groups", "группы голоса: звук и микс один раз в заголовке, свёртка, разворот по клику на трекбаре, отсоединённое окно")
