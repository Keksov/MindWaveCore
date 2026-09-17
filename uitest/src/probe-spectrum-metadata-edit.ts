// FR4.1 (forest-run): детерминированный репро кандидата F-0009 — правка, НЕ меняющая звук
// (описание расписания), проходит конвейер спектрограммы как полный пересчёт.
//
// Это ПРОБНИК (как probe-spectrum-after-edit): ничего не чинит, печатает след и ВЕРДИКТ по
// наблюдению. Ожидание ДЕФЕКТНОГО поведения сегодня: patch declined «schedule-level tags changed»,
// source acquire с НОВЫМ отпечатком (fp), open localized=0 — при правке, которая не меняет ни
// одного сэмпла. Здоровое поведение после починки: отпечаток не двигается, рендер и тайлы живут.
//
// Механика дефекта (по коду, 2026-08-07):
//  - gnaural-changed-range.ts: parseSchedule.globals сравниваются ДОСЛОВНО -> любая правка
//    описания/названия/автора/повторов = kind:"full" («schedule-level tags changed»); shell голоса
//    включает имя и цвет -> переименование/перекраска = «voice N: settings outside the entries
//    changed».
//  - gnaural-audible-scope.ts: audibleScopeXml сохраняет «каждый байт между голосами» -> отпечаток
//    рендера меняется -> промах кэша WAV (264 МБ на Forest) + новый tileContentHash -> все тайлы и
//    чанки сиротеют.
//
// Запуск: node src/probe-spectrum-metadata-edit.ts [--headed]  (корпус должен быть посеян)
import { readFile, stat } from "node:fs/promises"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { serverDir, startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const uiDiagPath = join(serverDir, "var", "ui-diag.log")
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

const gnauralPath = await corpusGnauralPath()
const startOffset = await stat(uiDiagPath).then((aS) => aS.size, () => 0)

const trail = async (): Promise<string> => {
  const buf = await readFile(uiDiagPath).catch(() => null)
  if (buf === null) return ""
  const from = startOffset <= buf.byteLength ? startOffset : 0
  return buf.subarray(from).toString("utf8")
}
const waitTrail = async (aPattern: RegExp, aDeadlineMs: number): Promise<string | null> => {
  const deadline = Date.now() + aDeadlineMs
  while (Date.now() < deadline) {
    const m = (await trail()).match(aPattern)
    if (m !== null) return m[0]
    await sleep(1000)
  }
  return null
}

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on("pageerror", (aError) => console.log(`[probe][pageerror] ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, gnauralPath)

  console.log("[probe] ждём тёплый open (кэш корпуса)")
  const warmOpen = await waitTrail(/^.*server \| open solo=.*$/m, 120_000)
  console.log(`[probe] open при открытии: ${warmOpen?.trim() ?? "НЕ ДОЖДАЛИСЬ"}`)
  const fpBefore = (await trail()).match(/source acquire .* fp=([0-9a-f]+)/)?.[1] ?? null
  await page.waitForTimeout(2000)

  // Правка ТОЛЬКО описания — тем же путём, что T-04 (scenario-schedule-props).
  // NP3.5 (NP-D10): подпись кнопки — audio.projectPropsTitle «Свойства проекта» (была
  // audio.schedulePropsTitle «Свойства расписания»). Панель и путь правки те же.
  await page.locator('button[aria-label="Свойства проекта"]').first().click()
  await page.waitForTimeout(800)
  const descField = page.locator('label:has-text("Описание") textarea').first()
  const marker = `метадата-репро ${Date.now()}`
  await descField.fill(marker)
  await descField.blur()
  await page.waitForTimeout(600)
  await page.keyboard.press("Escape")
  console.log(`[probe] описание изменено на «${marker}», ждём вердикта сервера`)

  const declined = await waitTrail(/^.*server \| patch solo=.*(declined|FAILED).*$/m, 30_000)
  const acquire = await waitTrail(/^.*server \| source acquire .*$/m, 90_000)
  const fpAfter = acquire?.match(/fp=([0-9a-f]+)/)?.[1] ?? null
  const openAfter = await waitTrail(/^.*server \| open solo=.*(localized|warm).*$/m, 90_000)

  console.log("\n===================== ВЕРДИКТ =====================")
  console.log(`отпечаток до:    ${fpBefore ?? "?"}`)
  console.log(`patch:           ${declined?.trim() ?? "нет строки decline (возможно, patch прошёл)"}`)
  console.log(`source acquire:  ${acquire?.trim() ?? "нет (рендер не понадобился)"}`)
  console.log(`отпечаток после: ${fpAfter ?? "?"}`)
  console.log(`open:            ${openAfter?.trim() ?? "нет"}`)
  // Тёплый open при открытии не делает acquire (analysis=warm), поэтому fp «до» может быть
  // недоступен; вердикт по паре улик: правка описания ОТКЛОНЕНА из ranged-пути + после неё
  // случился НОВЫЙ acquire (рендер понадобился заново). Любая из двух при звук-нейтральной правке
  // уже означает ложный полный; вместе — весь механизм F-0009.
  const falseFull = (declined?.includes("schedule-level tags changed") ?? false) && acquire !== null
  console.log(falseFull
    ? "\n[probe] ЛОЖНЫЙ ПОЛНЫЙ ПОДТВЕРЖДЁН: правка описания отклонена из ranged-пути и повлекла новый acquire — кэш WAV и тайлы инвалидированы при неизменном звуке (F-0009)."
    : "\n[probe] ложного полного на этом жесте нет: патч не отклонён и/или нового acquire не было (после починки так и должно быть).")

  console.log("\n===================== СЛЕД (срез) =====================")
  for (const line of (await trail()).split("\n")) {
    if (/server \||panel \||meta#|store \|/.test(line) && line.trim() !== "") console.log(line.trim().slice(0, 200))
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
