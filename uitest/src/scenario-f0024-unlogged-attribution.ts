// T-53 — замок F-0024 (владелец 2026-08-20: «делаем (а) + (в)»), живой путь. Стережёт QA-I22.
//
// Ночной прогон 2026-08-12: журнал перестал принимать записи, write-through продолжал писать файл, и
// следующее открытие записало расхождение как «Правку вне программы». Ярлык утверждал, что файл
// правил кто-то СНАРУЖИ, — а байты были наши собственные, и владелец читал ложную причину вместо
// истинной («журнал отстал»). Починка: происхождение решает ТЕНЬ (unloggedWriteKind), потому что
// сервер сверяет sha256 файла с хешем, снятым сразу после нашей же записи.
//
// Юнит f0024-shadow-attribution.test.ts запирает само правило; здесь проверяется то, чего юнит не
// достаёт, — что развилка открытия его ЗОВЁТ (память: зелёный юнит на функции ничего не значит, если
// живой путь идёт мимо неё).
//
// Окно создаётся КОНСТРУКЦИЕЙ, не темпом: маршрут append держится без ответа (приём T-52
// --mute-append), поэтому журнал отстаёт, пока файл пишется. Премисы проверяются явно и обязаны быть
// зелёными и ДО починки — иначе замок сторожит не ту ситуацию.
//
// Фазы: (1) правка при глушёном журнале -> премисы; (2) перезапуск клиента -> шаг обязан быть
// 'unlogged-write' и НЕ 'external', а в панели читаться «Правка мимо журнала»; (3) КОНТРОЛЬ —
// настоящая правка файла снаружи -> шаг снова 'external' (починка не съела случай JF7.11/F-0022).
//
// Запуск: node src/scenario-f0024-unlogged-attribution.ts [--headed]
import { readdir, readFile, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page, type Route } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { projectDirFor } from "./project-dir.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3394)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

// Своя одноразовая песочница: сценарий намеренно рвёт связь журнала с файлом — над персистентным
// корпусом такого делать нельзя (его журнал копится месяцами и им пользуется откат).
const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0024-attr-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

// NP4.4: каталог проекта — ПО ЛИЧНОСТИ открытого файла. Прежний «первый по алфавиту» с приходом
// заготовки noname (NP3.2) стал указывать на неё: журнала у неё нет, и мера давала ноль.
const projectDirOf = async (): Promise<string | null> => projectDirFor(sandbox.sandboxDir, fixture)
const refsOnDisk = async (): Promise<{ main?: string | null; head?: string | null }> => {
  const dir = await projectDirOf()
  if (dir === null) return {}
  const raw = await readFile(join(dir, "undo-log", "refs.json"), "utf8").catch(() => null)
  return raw === null ? {} : (JSON.parse(raw) as { main?: string | null; head?: string | null })
}
/** Коммиты журнала С ДИСКА: в инциденте сервер переставал отвечать, диск говорит правду. */
const commitsOnDisk = async (): Promise<{ cid: string; kind: string }[]> => {
  const dir = await projectDirOf()
  if (dir === null) return []
  const logDir = join(dir, "undo-log")
  const segs = (await readdir(logDir).catch(() => [] as string[]))
    .filter((aN) => aN.startsWith("seg-") && aN.endsWith(".jsonl")).sort()
  const out: { cid: string; kind: string }[] = []
  for (const seg of segs) {
    const raw = await readFile(join(logDir, seg), "utf8").catch(() => "")
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue
      try {
        const c = JSON.parse(line) as { cid: string; payload?: { step?: { kind?: string }; kind?: string } }
        out.push({ cid: c.cid, kind: c.payload?.step?.kind ?? c.payload?.kind ?? "-" })
      } catch { /* оборванный хвост при живой дозаписи — не ошибка */ }
    }
  }
  return out
}
const shadowMatches = async (): Promise<boolean> => {
  const res = await fetch(`${sandbox.baseUrl}/api/projects/open`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: fixture }),
  })
  const id = ((await res.json()) as { id: string }).id
  const shadow = await fetch(`${sandbox.baseUrl}/api/projects/shadow?id=${encodeURIComponent(id)}`)
  if (!shadow.ok) return false
  return ((await shadow.json()) as { matchesSource?: boolean }).matchesSource === true
}
const fileVal = async (): Promise<number> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  const m = voice.match(/<entry\b[^>]*\bbasefreq="([\d.]+)"/)
  return m === null ? Number.NaN : Number(m[1])
}
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))
const waitCond = async (aCond: () => Promise<boolean>, aMs = 15_000): Promise<boolean> => {
  const deadline = Date.now() + aMs
  while (Date.now() < deadline) {
    if (await aCond()) return true
    await sleep(200)
  }
  return aCond()
}

const pageErrors: string[] = []
const openEditor = async (): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "floating")
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-float`, JSON.stringify({ x: 1120, y: 110, w: 460, h: 830 }))
  }, viewKeyPrefix())
  const page = await context.newPage()
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(3500)
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 20_000 })
  await page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first().waitFor({ timeout: 25_000 })
  return page
}
const editCell = async (aPage: Page, aValue: number): Promise<void> => {
  const cell = aPage.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.fill(String(aValue))
  await cell.press("Enter")
}
/** Вид ПОСЛЕДНЕГО коммита, появившегося после базы: именно его пишет усыновление на открытии. */
const kindsSince = async (aBase: readonly { cid: string }[]): Promise<string[]> => {
  const seen = new Set(aBase.map((aC) => aC.cid))
  return (await commitsOnDisk()).filter((aC) => !seen.has(aC.cid)).map((aC) => aC.kind)
}

const held: Route[] = []
try {
  // ================= Фаза 1: журнал отстал от файла (конструкцией) =================
  console.log("\n[1] правка при глушёном журнале: файл пишется, журнал стоит")
  const page1 = await openEditor()
  const initial = Number(await page1.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first().inputValue())
  const v1 = Math.round((initial + 0.1) * 1000) / 1000
  const v2 = Math.round((initial + 0.2) * 1000) / 1000
  info(`точка 0:0 = ${initial}; V1=${v1} (журнал жив), V2=${v2} (журнал глушён)`)

  await editCell(page1, v1)
  check("1: первая правка дошла до файла", await waitCond(async () => Math.abs((await fileVal()) - v1) < 1e-9), `файл ${await fileVal()}`)
  await waitCond(async () => ((await refsOnDisk()).main ?? null) !== null)
  const mainAfterV1 = (await refsOnDisk()).main ?? null
  const commitsAfterV1 = await commitsOnDisk()
  info(`main после V1: ${String(mainAfterV1)}; коммитов: ${commitsAfterV1.length}`)

  // Держим БЕЗ ответа, а не обрываем: обрыв клиент видит и честно повторяет — нужен именно
  // молчаливо повисший POST, каким он был в инциденте.
  await page1.route("**/api/projects/undo-log/append*", (aRoute) => { held.push(aRoute) })
  info("маршрут append заглушён")

  await editCell(page1, v2)
  check("1: вторая правка дошла до ФАЙЛА (премиса)",
    await waitCond(async () => Math.abs((await fileVal()) - v2) < 1e-9), `файл ${await fileVal()}`)
  check("1: журнал ОТСТАЛ — main не сдвинулся (премиса)", ((await refsOnDisk()).main ?? null) === mainAfterV1,
    `было ${String(mainAfterV1)}, стало ${String((await refsOnDisk()).main)}`)
  // Премиса ЖДЁТ, а не спрашивает мгновенно: тень пишется fire-and-forget сразу после файла
  // (use-gtrack-lanes.ts, `void writeProjectShadowFor`), поэтому проверка вплотную за записью файла
  // попадает в окно между сохранением и PUT тени. Первая редакция этого сценария так и мигала —
  // премиса падала через раз, хотя тень доезжала следом. Задержка ПЕЧАТАЕТСЯ: если однажды она
  // поедет в секунды, это будет видно здесь, а не станет загадочным миганием ночного профиля.
  const shadowAt = Date.now()
  const shadowOk = await waitCond(shadowMatches, 15_000)
  check("1: тень описывает лежащий на диске файл — байты НАШИ (премиса ворот)", shadowOk,
    `ждали ${Date.now() - shadowAt}мс`)
  info(`тень догнала файл за ${Date.now() - shadowAt}мс после записи`)

  const before2 = await commitsOnDisk()
  await page1.context().close()

  // ================= Фаза 2: перезапуск клиента — ЗАМОК =================
  console.log("\n[2] перезапуск клиента: расхождение записано СВОИМ именем")
  const page2 = await openEditor()
  await page2.waitForTimeout(2500)
  const appeared = await kindsSince(before2)
  info(`видов шагов, появившихся после перезапуска: ${appeared.length === 0 ? "(ни одного)" : appeared.join(", ")}`)

  check("2: расхождение записано как «правка мимо журнала»", appeared.includes("unlogged-write"),
    `появилось: ${appeared.join(", ") || "ничего"}`)
  // ЗАМОК, красный до починки: тот же шаг записывался как external и врал про происхождение.
  check("2: и НЕ как «Правка вне программы» — файл никто снаружи не трогал", !appeared.includes("external"),
    appeared.includes("external") ? "записан external при matchesSource=true" : "")
  check("2: файл не переписан журналом", Math.abs((await fileVal()) - v2) < 1e-9, `файл ${await fileVal()}`)

  // То, что владелец реально читает в панели: ярлык строки, а не вид в JSON.
  const journalButton = page2.locator('button:has(i:text-is("history"))').first()
  if (await journalButton.count() > 0) {
    await journalButton.click()
    await page2.waitForTimeout(1200)
  }
  const rowsText = await page2.locator(".undo-journal-panel__list .q-item").allInnerTexts().catch(() => [] as string[])
  check("2: в панели строка читается «Правка мимо журнала»",
    rowsText.some((aT) => aT.includes("Правка мимо журнала")),
    `строки: ${rowsText.map((aT) => aT.replace(/\s+/gu, " ").slice(0, 40)).join(" | ") || "(пусто)"}`)
  check("2: и ни одна строка не говорит «Правка вне программы»",
    !rowsText.some((aT) => aT.includes("Правка вне программы")))

  const before3 = await commitsOnDisk()
  await page2.context().close()

  // ================= Фаза 3: КОНТРОЛЬ — настоящая правка снаружи =================
  // Без неё замок не отличает «починили» от «перестали замечать чужие правки»: если бы гейт по тени
  // стоял безусловно, эта фаза осталась бы зелёной сама собой.
  console.log("\n[3] контроль: файл правит кто-то снаружи — вид обязан вернуться к external")
  const xml = await readFile(fixture, "utf8")
  const v3 = Math.round((initial + 0.7) * 1000) / 1000
  const at = xml.indexOf('basefreq="')
  const end = xml.indexOf('"', at + 10)
  await writeFile(fixture, `${xml.slice(0, at)}basefreq="${v3}${xml.slice(end)}`, "utf8")
  await sleep(1200)
  info(`файл правлен мимо программы: ${v2} -> ${v3} (mtime ${new Date((await stat(fixture)).mtimeMs).toISOString()})`)
  check("3: тень БОЛЬШЕ не описывает файл (премиса контроля)", !(await shadowMatches()))

  const page3 = await openEditor()
  await page3.waitForTimeout(2500)
  const appeared3 = await kindsSince(before3)
  info(`видов шагов после внешней правки: ${appeared3.length === 0 ? "(ни одного)" : appeared3.join(", ")}`)
  check("3: чужая правка по-прежнему «Правка вне программы»", appeared3.includes("external"),
    `появилось: ${appeared3.join(", ") || "ничего"}`)
  check("3: и НЕ выдана за нашу собственную", !appeared3.includes("unlogged-write"))

  check("ошибок страницы нет (QA-I13)", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
  await page3.context().close()
} finally {
  for (const route of held) void route.abort().catch(() => undefined)
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "\nscenario-f0024-unlogged-attribution: OK" : `\nscenario-f0024-unlogged-attribution: ${failures} FAIL`)
process.exit(failures === 0 ? 0 : 1)
