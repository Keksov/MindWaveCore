// JPI7.1 — два симптома, о которых владелец сообщил 2026-08-05 после приёмки:
//   (1) после перезапуска ПОСЛЕДНЕЕ действие в журнале показано отменённым, хотя состояние верное;
//   (2) откат к исходному состоянию восстановил не всё — одна точка осталась смещённой.
//
// Улики с его машины, снятые до опыта:
//   refs.json:  "main": "msgggfhs-0",  "head": "smsgg72af-base"   <- head застрял на БАЗОВОМ СНИМКЕ
//               при main, ушедшем на 27 коммитов вперёд;
//   в журнале ДВА коммита kind=external, хотя правил он только редактором — то есть дважды при
//   открытии состояние файла не совпало с тем, что журнал считал текущим.
//
// Здесь та же форма сессии проходится автономно: правки -> откат к исходному -> ещё правки ->
// перезапуск. После каждого шага читаются refs.json и коммиты журнала, а состояние сверяется с
// файлом. Измеряем, не рассуждаем.
//
// Запуск: node src/scenario-journal-cursor.ts [--headed]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, laneCanvases } from "./canvas-drag.ts"
import { projectDirFor } from "./project-dir.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)
const GEOMETRY = { durationSec: 60 }
const SETTLE_MS = 1600

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `jpi7-${Date.now()}-${process.pid}`)
let sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

interface FilePoint { readonly t: number; readonly base: number }
const filePoints = async (): Promise<FilePoint[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  let t = 0
  return [...voice.matchAll(/<entry\b[^>]*\bduration="(-?[\d.]+)"[^>]*\bbasefreq="([\d.]+)"/g)].map((aM) => {
    const point: FilePoint = { t, base: Number(aM[2]) }
    t += Number(aM[1])
    return point
  })
}
const show = (aPoints: readonly FilePoint[]): string =>
  aPoints.map((aP) => `${aP.base}@${aP.t.toFixed(1)}`).join(", ")

/**
 * Журнал проекта в песочнице: refs + коммиты. Каталог адресуется ПО ЛИЧНОСТИ открытого файла.
 * NP4.4: прежняя оговорка «каталог проекта один — фикстура одна» перестала быть правдой, когда
 * NP3.2 завёл создание заготовки noname при старте; «первый по алфавиту» стал указывать на неё.
 */
const projectDir = async (): Promise<string | null> => projectDirFor(sandbox.sandboxDir, fixture)
const readRefs = async (): Promise<{ main?: string; head?: string } | null> => {
  const dir = await projectDir()
  if (dir === null) return null
  const raw = await readFile(join(dir, "undo-log", "refs.json"), "utf8").catch(() => null)
  return raw === null ? null : JSON.parse(raw) as { main?: string; head?: string }
}
const readCommits = async (): Promise<{ cid: string; type: string; kind: string }[]> => {
  const dir = await projectDir()
  if (dir === null) return []
  const raw = await readFile(join(dir, "undo-log", "seg-00000001.jsonl"), "utf8").catch(() => "")
  return raw.split("\n").filter((aL) => aL.trim() !== "").map((aL) => {
    const c = JSON.parse(aL) as { cid: string; type: string; payload?: { step?: { kind?: string }; kind?: string } }
    return { cid: c.cid, type: c.type, kind: c.payload?.step?.kind ?? c.payload?.kind ?? "-" }
  })
}

const journalRows = (aPage: Page): Locator => aPage.locator(".undo-journal-panel__list .q-item")
const applyItem = (aPage: Page): Locator =>
  aPage.locator('.q-item:has-text("откатить состояние к этой записи")').first()

const openApp = async (): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-float`, JSON.stringify({ x: 1120, y: 110, w: 460, h: 830 }))
  }, viewKeyPrefix())
  const page = await context.newPage()
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(3500)
  await laneCanvases(page).first().waitFor({ timeout: 25_000 })
  const journalButton = page.locator('button:has(i:text-is("history"))').first()
  if (await journalButton.count() > 0) {
    await journalButton.click()
    await page.waitForTimeout(1200)
  }
  return page
}

/** Сколько строк журнала показаны ОТМЕНЁННЫМИ (класс с --undone/--dimmed по разметке панели). */
const undoneRows = async (aPage: Page): Promise<number> =>
  aPage.locator(".undo-journal-panel__list .q-item[class*='undone'], .undo-journal-panel__list .q-item[class*='redo']").count()

let page = await openApp()
const pageErrors: string[] = []
page.on("pageerror", (aError) => pageErrors.push(String(aError)))

// F-0024 (ночной прогон 2026-08-12): сценарий увидел лишний «внешний» шаг после перезапуска и не мог
// сказать, ПОЧЕМУ. По логу видно, что `main` не сдвинулся ни на одной фазе — журнал перестал
// принимать записи, а файл продолжал писаться, — но причина (отказ сервера? упавший запрос?) осталась
// невидимой: клиент жалуется на такое в console.warn, а сценарий консоль не слушал. Слушаем.
const clientWarnings: string[] = []
const watchConsole = (aPage: Page): void => {
  aPage.on("console", (aMessage) => {
    if (aMessage.type() !== "warning" && aMessage.type() !== "error") return
    const text = aMessage.text()
    if (text.includes("[use-project]") || text.includes("failed") || text.includes("Failed")) clientWarnings.push(text)
  })
}
watchConsole(page)

// FR3.2 (корпус): «записей kind=external не появилось» — про ЭТОТ прогон, а не про всю историю.
// Журнал корпуса персистентный и копится месяцами: две записи, оставшиеся от прогона накануне
// (msjd3mci — 2026-08-07T19:52:56Z, msjdd0y4 — 20:00:15Z), роняли бы проверку вечно, хотя к
// текущему коду отношения не имеют. Сравниваем с базой, снятой до жестов.
//
// F-0024 (починка атрибуции, 2026-08-20): считаем ОБА вида усыновления. Расхождение «файл не на
// цепочке» теперь называется по тени: чужие байты — «external», наши собственные (журнал отстал от
// своей же записи) — «unlogged-write». Для ЭТОГО сценария оба одинаково недопустимы: правок снаружи
// он не делает, а отставший журнал — та самая картина, ради которой T-13 и стережёт QA-I02. Считать
// по-прежнему один external значило бы отдать починке ярлыка ровно ту улику, по которой находка и
// была замечена в ночном прогоне.
const ADOPTION_KINDS = new Set(["external", "unlogged-write"])
const externalsAtStart = (await readCommits()).filter((aC) => ADOPTION_KINDS.has(aC.kind)).length

try {
  const original = await filePoints()
  info(`исходное состояние файла: ${show(original)}`)
  const refs0 = await readRefs()
  info(`refs до жестов: main=${refs0?.main} head=${refs0?.head}`)

  // --- серия правок ------------------------------------------------------------------------------
  console.log("\n[1] серия правок")
  await dragVertex(page, laneCanvases(page).first(), 25, 18, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  await dragVertex(page, laneCanvases(page).first(), 45, 38, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS)
  await dragVertex(page, laneCanvases(page).first(), 10, 6, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS + 800)
  const edited = await filePoints()
  info(`после правок: ${show(edited)}`)
  info(`строк журнала: ${await journalRows(page).count()}`)
  const refs1 = await readRefs()
  info(`refs: main=${refs1?.main} head=${refs1?.head}`)
  check("head не отстаёт от main после правок", refs1?.head === refs1?.main,
    `main=${refs1?.main}, head=${refs1?.head}`)
  // F-0024: равенство head==main НИЧЕГО не говорит, если оба стоят там же, где до жестов, — в ночном
  // прогоне 2026-08-12 журнал перестал принимать записи, и все три проверки равенства прошли на
  // застывшем main. Правки были — значит вершина обязана сдвинуться (память: «проверка после
  // действия ничего не значит, если ожидаемое состояние было истинным ДО него»).
  check("правки дошли до журнала: вершина сдвинулась", refs1?.main !== refs0?.main,
    `было main=${refs0?.main}, стало main=${refs1?.main}`)

  // --- откат к исходному состоянию ---------------------------------------------------------------
  console.log("\n[2] откат к САМОЙ РАННЕЙ записи журнала")
  const rows = await journalRows(page).count()
  await journalRows(page).nth(rows - 1).click()
  await page.waitForTimeout(800)
  if (await applyItem(page).count() > 0 && !(await applyItem(page).isDisabled().catch(() => true))) {
    await applyItem(page).click()
    await page.waitForTimeout(3200)
  }
  await page.keyboard.press("Escape")
  await page.waitForTimeout(SETTLE_MS + 800)
  const rolledBack = await filePoints()
  info(`после отката: ${show(rolledBack)}`)
  check("откат к исходной записи ВОССТАНОВИЛ состояние полностью", show(rolledBack) === show(original),
    `ожидалось ${show(original)}, получено ${show(rolledBack)}`)
  const refs2 = await readRefs()
  info(`refs: main=${refs2?.main} head=${refs2?.head}`)

  // --- правки поверх отката ----------------------------------------------------------------------
  console.log("\n[3] ещё правки поверх отката (рождается ветка)")
  await dragVertex(page, laneCanvases(page).first(), (await filePoints())[2]!.t, 32, GEOMETRY)
  await page.waitForTimeout(SETTLE_MS + 1200)
  const forked = await filePoints()
  info(`после правки: ${show(forked)}`)
  const refs3 = await readRefs()
  info(`refs: main=${refs3?.main} head=${refs3?.head}`)
  check("head догнал main после правки поверх отката", refs3?.head === refs3?.main,
    `main=${refs3?.main}, head=${refs3?.head}`)
  // F-0024, вторая половина того же урока: правка поверх отката — новая запись, вершина обязана уйти
  // и от той, что была после фазы 1.
  check("правка поверх отката дошла до журнала: вершина сдвинулась", refs3?.main !== refs1?.main,
    `после фазы 1 main=${refs1?.main}, сейчас main=${refs3?.main}`)

  // --- перезапуск ---------------------------------------------------------------------------------
  console.log("\n[4] перезапуск: гасим браузер и сервер, поднимаем поверх той же песочницы")
  const beforeRestart = await filePoints()
  await page.context().close()
  await browser.contexts().forEach?.(() => undefined)
  await sandbox.stop()
  await new Promise((aResolve) => setTimeout(aResolve, 1500))
  sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
  page = await openApp()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  watchConsole(page)

  const afterRestart = await filePoints()
  info(`файл после перезапуска: ${show(afterRestart)}`)
  check("перезапуск не тронул файл", show(afterRestart) === show(beforeRestart),
    `до ${show(beforeRestart)}, после ${show(afterRestart)}`)

  const commits = await readCommits()
  const externals = commits.filter((aC) => ADOPTION_KINDS.has(aC.kind))
  const appeared = externals.length - externalsAtStart
  info(`коммитов в журнале: ${commits.length}; из них усыновлений (external + unlogged-write): ${externals.length} (было до прогона ${externalsAtStart})`)
  check("перезапуск НЕ породил запись об усыновлении файла", appeared <= 0,
    appeared <= 0
      ? ""
      : `появилось ${appeared} (${externals.map((aC) => `${aC.cid}:${aC.kind}`).join(", ")}) — значит состояние файла не совпало с тем, что журнал считал текущим` +
        `; kind=unlogged-write означает ОТСТАВШИЙ ЖУРНАЛ (F-0024), kind=external — правку снаружи`)

  const undone = await undoneRows(page)
  const total = await journalRows(page).count()
  info(`строк журнала после перезапуска: ${total}, из них показаны отменёнными: ${undone}`)
  check("после перезапуска ни одна запись не показана отменённой", undone === 0, `отменённых: ${undone}`)

  const refs4 = await readRefs()
  info(`refs после перезапуска: main=${refs4?.main} head=${refs4?.head}`)
  check("head указывает на вершину линии, а не на снимок", refs4?.head === refs4?.main,
    `main=${refs4?.main}, head=${refs4?.head}`)

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
  // F-0024: жалобы клиента печатаются ВСЕГДА, даже когда всё зелёное — именно их отсутствие в логе
  // ночного прогона не дало сказать, отказал ли сервер в записи или запрос не дошёл.
  info(`жалоб клиента (warn/error): ${clientWarnings.length}`)
  for (const line of clientWarnings.slice(0, 20)) info(`  ! ${line.slice(0, 200)}`)
  // Клиент, который не смог записать шаг в журнал, обязан сказать об этом хотя бы в консоль. Если
  // такие строки есть — журнал молча отстал от файла, и это находка независимо от прочих проверок.
  const lostAppends = clientWarnings.filter((aLine) => aLine.includes("appendUndoLog") || aLine.includes("putUndoLogRefs"))
  check("ни одна запись журнала не потерялась по дороге", lostAppends.length === 0, lostAppends.join(" | "))
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "\nscenario-journal-cursor: OK" : `\nscenario-journal-cursor: ${failures} FAIL`)
process.exit(failures === 0 ? 0 : 1)
