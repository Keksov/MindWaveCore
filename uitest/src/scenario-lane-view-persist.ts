// QS4.2 — замок: то, ЧТО дорожка показывает, переживает перезапуск окна.
//
// Поверхность новая (lane-solo-eye, 2026-08-14): подформа глаза управляет и кривыми расписания
// (`curvesHidden`, LS-D14), и аудио-графиками (`soloMode`), а глаз канала в тайтлбаре общего графика
// прячет канал (LS-D9). Всё это — настройки ОТОБРАЖЕНИЯ, и живут они в двух разных хранилищах:
// флаги дорожки — в секции проекта `lanes` (на сервере, per-file), высоты общих каналов — в
// localStorage. Проба probe-lane-solo-eye проверяет их ВНУТРИ одной сессии; переживают ли они
// перезагрузку — не проверял никто.
//
// Почему это стоит теста. Дефект LS-D13 владелец нашёл руками ровно здесь: массив высот следовал
// списку ВИДИМЫХ каналов, и после hide/show канал получал чужую высоту или дефолтную. Починка
// (ключ по каналу) закрыта пробой только для цикла hide/show в живом окне — перезагрузка не
// проверялась вовсе.
//
// Что проверяется (каждый пункт — сначала СОЗДАЁМ отличие от умолчания, потом перезагружаем):
//   1. снятый чекбокс «Gnaural расписание» (кривые спрятаны, трек на месте) переживает reload;
//   2. включённый чип «Волна» (аудио-график дорожки) переживает reload;
//   3. разные высоты каналов общей волны переживают reload — обе, а не «одна и дефолт».
//
// Запуск: node src/scenario-lane-view-persist.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKey } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)
/** Высоты общих каналов в localStorage — ключ вида хоста (GCY5.2). */
const WAVE_HEIGHTS_KEY = viewKey("tracks-waveform-track-heights")

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `lane-view-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

const errors: string[] = []

const curveCount = (aPage: Page): Promise<number> => aPage.locator(".tracks-panel__gtrack-inline").count()
const barCount = (aPage: Page): Promise<number> => aPage.locator(".tracks-panel__gtrack-header").count()
const waveHeights = (aPage: Page): Promise<number[]> =>
  aPage.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".audio-page__waveform-stack .waveform-view")].map((aEl) =>
      Math.round(aEl.getBoundingClientRect().height),
    ),
  )

const openMenu = async (aPage: Page): Promise<void> => {
  await aPage.locator(".tracks-panel__gtrack-header .lane-view__caret").first().click()
  await aPage.locator(".lane-view__menu").waitFor({ timeout: 10_000 })
}
const closeMenu = async (aPage: Page): Promise<void> => {
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(400)
}
const chip = (aPage: Page, aLabel: string) =>
  aPage.locator(".lane-view__menu .lane-view__chip", { hasText: aLabel }).first()
const chipOn = async (aPage: Page, aLabel: string): Promise<boolean> =>
  ((await chip(aPage, aLabel).getAttribute("class")) ?? "").includes("bg-primary")
const scheduleOn = async (aPage: Page): Promise<boolean> =>
  await aPage.evaluate(() => {
    const head = document.querySelector<HTMLElement>(".lane-view__head--schedule")
    if (head === null) return false
    return head.classList.contains("q-checkbox--truthy")
      || head.querySelector(".q-checkbox__inner--truthy") !== null
      || head.querySelector('[aria-checked="true"]') !== null
      || head.getAttribute("aria-checked") === "true"
  })

const openApp = async (aContext: import("playwright").BrowserContext): Promise<Page> => {
  const page = await aContext.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)
  return page
}

try {
  // Контекст ОДИН на обе сессии: localStorage (высоты общих каналов) обязан пережить перезагрузку
  // окна, а не создаваться заново — новый контекст стёр бы половину предмета проверки.
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  const page = await openApp(context)

  // --- Готовим ОТЛИЧИЕ от умолчания ---------------------------------------------------------------
  // Правило «проверка не должна проходить сама собой»: каждое состояние ниже создаётся жестом и
  // сверяется ДО перезагрузки.
  //
  // И сразу запоминаем исходное, чтобы вернуть его в конце. На КОРПУСЕ настройки вида живут в секции
  // проекта, а откат корпуса восстанавливает файл и журнал — не её: первый же прогон подряд оставил
  // дорожку со снятым «Gnaural расписание», и следующий за ним T-38 упал на своём же ожидании
  // «кривые были показаны» (16 → 17 вместо 17 → 16). Прибирать за собой обязан тот, кто наследил.
  await openMenu(page)
  const wasSchedule = await scheduleOn(page)
  const wasWaveChip = await chipOn(page, "Волна")
  const heights0 = await page.evaluate((aKey) => localStorage.getItem(aKey), WAVE_HEIGHTS_KEY)
  info(`исходно: «Gnaural расписание»=${wasSchedule}, чип «Волна»=${wasWaveChip}, высоты=${String(heights0)}`)
  if (!(await chipOn(page, "Волна"))) {
    await chip(page, "Волна").click()
    await page.waitForTimeout(600)
  }
  check("чип «Волна» включён жестом", await chipOn(page, "Волна"))

  // Предусловие СОЗДАЁТСЯ, а не предполагается: на корпусе состояние вида переживает прогоны, и
  // сценарий, начавшийся с уже снятой галочки, «спрятал бы» то, что и так спрятано (первый заход
  // так и получил 16 → 16 и упал на верном поведении).
  if (!(await scheduleOn(page))) {
    await page.locator(".lane-view__head--schedule").first().click()
    await page.waitForTimeout(900)
  }
  check("предусловие: «Gnaural расписание» отмечено, кривые на экране", await scheduleOn(page))
  const curvesShown = await curveCount(page)
  const bars = await barCount(page)
  await page.locator(".lane-view__head--schedule").first().click()
  await page.waitForTimeout(900)
  const curvesHidden = await curveCount(page)
  check(
    "снятое «Gnaural расписание» спрятало кривые, бар дорожки остался",
    curvesHidden < curvesShown && (await barCount(page)) === bars,
    `кривых ${curvesShown} → ${curvesHidden}, баров ${bars}`,
  )
  await closeMenu(page)

  // Высоты каналов общей волны: делаем их РАЗНЫМИ настоящим драгом разделителя.
  const divider = page.locator(".audio-page__waveform-stack .audio-page__spectrogram-divider").first()
  await divider.scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  const dbox = await divider.boundingBox()
  if (dbox !== null) {
    await page.mouse.move(dbox.x + 200, dbox.y + dbox.height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 12; i += 1) await page.mouse.move(dbox.x + 200, dbox.y + dbox.height / 2 + i * 5)
    await page.mouse.up()
    await page.waitForTimeout(800)
  }
  const heightsBefore = await waveHeights(page)
  check(
    "высоты каналов общей волны стали разными (драг разделителя)",
    heightsBefore.length === 2 && heightsBefore[0] !== heightsBefore[1],
    `высоты: ${heightsBefore.join(" / ")}`,
  )
  const storedHeights = (): Promise<string | null> =>
    page.evaluate((aKey) => localStorage.getItem(aKey), WAVE_HEIGHTS_KEY)
  info(`до перезагрузки: кривых ${curvesHidden}, высоты ${heightsBefore.join(" / ")}`)
  const storedBefore = await storedHeights()
  info(`до перезагрузки: в localStorage высоты = ${String(storedBefore)}`)

  // Секция проекта пишется с дебаунсом — даём ей долететь до сервера.
  await page.waitForTimeout(2500)

  // --- Перезагрузка окна --------------------------------------------------------------------------
  await page.reload({ waitUntil: "load" })
  await page.waitForTimeout(1200)
  await preloadFixture(page, fixture)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(3000)

  // --- Что вернулось ------------------------------------------------------------------------------
  check(
    "кривые расписания остались спрятанными (curvesHidden пережил перезапуск)",
    (await curveCount(page)) === curvesHidden && (await barCount(page)) === bars,
    `кривых ${await curveCount(page)}, ожидали ${curvesHidden}`,
  )
  await openMenu(page)
  check("чекбокс «Gnaural расписание» вернулся снятым", !(await scheduleOn(page)))
  check("чип «Волна» вернулся включённым (soloMode пережил перезапуск)", await chipOn(page, "Волна"))
  await closeMenu(page)

  // CH3.1 (channel-height-persist, CH-D7): хранилище сверяется как check, а не печатается как info —
  // QA-I33 требует различать «не сохранилось» и «сохранилось и затёрлось», это разные починки.
  // F-0028 был именно вторым: [170,110] доезжали до ключа и гибли в обрезке на стартовом транзиенте.
  const storedAfter = await storedHeights()
  info(`после перезагрузки: в localStorage высоты = ${String(storedAfter)}`)
  check(
    "значение ключа localStorage пережило перезагрузку нетронутым (CH-D7)",
    storedAfter !== null && storedAfter === storedBefore,
    `до ${String(storedBefore)}, после ${String(storedAfter)}`,
  )
  const heightsAfter = await waveHeights(page)
  check(
    "высоты каналов общей волны вернулись ОБЕ и прежними (LS-D13)",
    heightsAfter.join("/") === heightsBefore.join("/"),
    `было ${heightsBefore.join(" / ")}, стало ${heightsAfter.join(" / ")}`,
  )

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))

  // --- Прибираем за собой -------------------------------------------------------------------------
  // Возвращаем дорожку и высоты в то состояние, в каком нашли: на корпусе за этим сценарием идут
  // другие, и настройки вида откат корпуса не восстанавливает.
  await openMenu(page)
  if ((await scheduleOn(page)) !== wasSchedule) {
    await page.locator(".lane-view__head--schedule").first().click()
    await page.waitForTimeout(700)
  }
  if ((await chipOn(page, "Волна")) !== wasWaveChip) {
    await chip(page, "Волна").click()
    await page.waitForTimeout(700)
  }
  const restoredSchedule = await scheduleOn(page)
  const restoredChip = await chipOn(page, "Волна")
  await closeMenu(page)
  await page.evaluate(({ aKey, aStored }) => {
    if (aStored === null) localStorage.removeItem(aKey)
    else localStorage.setItem(aKey, aStored)
  }, { aKey: WAVE_HEIGHTS_KEY, aStored: heights0 })
  // Секции проекта пишутся с дебаунсом — уходим не раньше, чем уборка успеет доехать до сервера.
  await page.waitForTimeout(2500)
  check(
    "состояние дорожки возвращено таким, каким было до сценария",
    restoredSchedule === wasSchedule && restoredChip === wasWaveChip,
    `расписание ${restoredSchedule} (было ${wasSchedule}), чип ${restoredChip} (было ${wasWaveChip})`,
  )
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-lane-view-persist: OK" : `scenario-lane-view-persist: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
