// QF1 (F-0070, решение владельца QF-D1) — ЖИВОЙ ЗАМОК: запись документа, который держит другая
// программа, повторяется сама и говорит о себе плашкой.
//
// Находка: автозапись noname упала `EPERM` на rename временного файла поверх документа и НЕ
// повторялась 18 с — правка дошла до диска только при выходе. На Windows rename поверх документа
// отказывает, пока документ открыт кем угодно (QF1 замерил: держатель цели с любым FileShare даёт
// EPERM). Решение владельца дословно: «молча повторять с растущей паузой (доли секунды → несколько
// секунд); если файл занят дольше нескольких секунд — плашка «Файл занят другой программой — правки
// пока не записаны, повторяю…», повторы продолжаются; после успеха плашка уходит.»
//
// Сцена — та, которую юнит видеть не может: НАСТОЯЩИЙ сервер пишет через временный файл и rename, а
// документ держит открытым ДРУГОЙ процесс (Windows PowerShell, .NET FileStream с FileShare.Read — та
// же подстановка держателя, что в замере NP6.4). Порядок и времена отказов задаёт держатель, а не
// стаб; поэтому оракулы здесь — то, что видно снаружи: число и паузы отказавших POST записи, плашка
// в DOM (не раньше порога и ровно одна), содержимое файла после освобождения (ПОСЛЕДНЯЯ правка, а не
// первая) и отсутствие диалога «Файл изменён снаружи» — ни после повтора, ни на следующей правке
// (NP7.13: повтор своей записи обязан двигать базу mtime так же, как первая попытка).
//
// Файл читается только после смены его stat (NP6.4: чтение поверх rename само ломает запись).
//
// Запуск: node src/scenario-f0070-busy-write.ts [--headed]   (HK_UITEST_PORT — порт песочницы)
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { readFile, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3395)

/** Порог плашки «занят» в продакшене (write-retry.ts, WRITE_BUSY_NOTICE_AFTER_MS). Нижняя граница
 *  проверяется с запасом на доставку ответа до раннера: отказ виден раннеру чуть позже, чем клиенту. */
const BUSY_NOTICE_AFTER_MS = 3_000
const NOTICE_EARLY_SLACK_MS = 500
/** Сколько держим файл: дольше порога плашки и дольше нескольких пауз до потолка (5 с). */
const HOLD_MS = 9_000
/** Потолок паузы повтора «занят» — 5 с; после освобождения запись обязана лечь не позже этого с запасом. */
const AFTER_RELEASE_WAIT_MS = 15_000

const BUSY_TEXT = /Файл занят другой программой|The file is busy in another program/u
const CONFLICT_TITLE = /Файл изменён снаружи|File changed on disk/u

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

const baseFreqOf = (aXml: string | null): string | null => {
  if (aXml === null) return null
  const voice = aXml.slice(aXml.indexOf("<voice>"), aXml.indexOf("</voice>"))
  return /<entry\b[^>]*\bbasefreq="([\d.]+)"/u.exec(voice)?.[1] ?? null
}

/** Ждать содержимого, не держа файл открытым: stat-опрос, чтение — только после смены (NP6.4). */
async function waitFileBaseFreq(aPath: string, aValue: string, aTimeoutMs: number): Promise<string | null> {
  const deadline = Date.now() + aTimeoutMs
  const mark = async (): Promise<string> => {
    const s = await stat(aPath).catch(() => null)
    return s === null ? "нет файла" : `${s.mtimeMs}/${s.size}`
  }
  let seen = await mark()
  while (Date.now() < deadline) {
    await sleep(100)
    const now = await mark()
    if (now === seen) continue
    seen = now
    const freq = baseFreqOf(await readFile(aPath, "utf8").catch(() => null))
    if (freq === aValue) return freq
  }
  return baseFreqOf(await readFile(aPath, "utf8").catch(() => null))
}

/**
 * Держатель документа — ОТДЕЛЬНЫЙ процесс: .NET FileStream с FileShare.Read (читать другим можно,
 * писать и удалять — нет). Отпускается закрытием stdin; PID записан, и на крайний случай снимается
 * ровно он (правило: процессы — только по записанному PID).
 */
async function holdFile(aPath: string): Promise<{ readonly pid: number; release(): Promise<void> }> {
  const script = `$f=[System.IO.File]::Open('${aPath.replace(/'/g, "''")}','Open','Read','Read'); ` +
    "[Console]::Out.WriteLine('HELD'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()"
  const child: ChildProcessWithoutNullStreams = spawn(
    "C:/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { stdio: ["pipe", "pipe", "pipe"] },
  )
  const pid = child.pid ?? -1
  let exited = false
  const exitedPromise = new Promise<void>((aResolve) => child.on("exit", () => { exited = true; aResolve() }))
  await new Promise<void>((aResolve, aReject) => {
    let out = ""
    let err = ""
    const timer = setTimeout(() => aReject(new Error(`держатель не ответил за 20 с; stderr: ${err}`)), 20_000)
    child.stderr.on("data", (aChunk: Buffer) => { err += aChunk.toString() })
    child.stdout.on("data", (aChunk: Buffer) => {
      out += aChunk.toString()
      if (out.includes("HELD")) { clearTimeout(timer); aResolve() }
    })
    child.on("exit", (aCode) => { clearTimeout(timer); aReject(new Error(`держатель вышел с кодом ${aCode}; stderr: ${err}`)) })
  })
  return {
    pid,
    async release() {
      if (exited) return
      child.stdin.end("\n")
      await Promise.race([exitedPromise, sleep(5_000)])
      if (!exited && pid > 0) {
        const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" })
        await new Promise((aResolve) => killer.on("exit", aResolve))
      }
    },
  }
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `f0070-busy-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
let holder: Awaited<ReturnType<typeof holdFile>> | null = null

try {
  const page: Page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))

  // Каждый ответ ручки записи с его временем раннера: отказы, их паузы и успех — оракул повтора.
  const saveAnswers: { readonly at: number; readonly status: number }[] = []
  page.on("response", (aResponse) => {
    if (aResponse.url().includes("/api/audio/editor/save")) saveAnswers.push({ at: Date.now(), status: aResponse.status() })
  })

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2500)
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  /** Редактор дорожки — идемпотентно: кнопка-тоггл, а после возврата на страницу панель восстанавливается сама. */
  const openTrackEditor = async (): Promise<void> => {
    if (await cell.isVisible().catch(() => false)) return
    await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
    await cell.waitFor({ timeout: 20_000 })
  }
  await openTrackEditor()

  // QF1 (замечание критика 7): плашка — ГЛОБАЛЬНОЕ уведомление приложения (Notify с этим классом), а
  // не часть страницы редактора: слой дорожек повторяет запись и на других страницах.
  const notice = page.locator(".write-retry-notice")
  const conflictDialogs = async (): Promise<number> => await page.locator(".q-dialog").filter({ hasText: CONFLICT_TITLE }).count()
  const edit = async (aValue: string): Promise<void> => {
    await cell.fill(aValue)
    await cell.press("Enter")
  }

  // ── 0. Предусловие: штатная запись проходит, база mtime задана своей записью ──────────────────
  const original = baseFreqOf(await readFile(fixture, "utf8"))
  const base = Number(original)
  check("предусловие: в фикстуре есть базовая частота первой точки", Number.isFinite(base), String(original))
  const v0 = String(base + 7)
  await edit(v0)
  check("предусловие: штатная правка доходит до файла", (await waitFileBaseFreq(fixture, v0, 15_000)) === v0)
  check("предусловие: плашки нет", (await notice.count()) === 0)
  check("предусловие: диалога «Файл изменён снаружи» нет", (await conflictDialogs()) === 0)
  await sleep(1_000) // перезагрузка post-save успевает отработать

  // ── 1. Файл держит другая программа; правка; повторы и плашка ──────────────────────────────────
  holder = await holdFile(fixture)
  info(`держатель: PID ${holder.pid}`)
  const answersBefore = saveAnswers.length
  const v1 = String(base + 19)
  await edit(v1)
  // Вторая правка, пока файл занят: пишется ТЕКУЩЕЕ состояние, а второго цикла повторов нет.
  await sleep(1_200)
  const v2 = String(base + 23)
  await edit(v2)

  let noticeAt: number | null = null
  let maxNotices = 0
  const holdUntil = Date.now() + HOLD_MS
  while (Date.now() < holdUntil) {
    const count = await notice.count()
    maxNotices = Math.max(maxNotices, count)
    if (count > 0 && noticeAt === null) noticeAt = Date.now()
    await sleep(100)
  }
  const held = saveAnswers.slice(answersBefore)
  const refused = held.filter((aAnswer) => aAnswer.status >= 400)
  const gaps = refused.slice(1).map((aAnswer, aIndex) => aAnswer.at - refused[aIndex]!.at)
  info(`ответы записи, пока файл занят: ${held.map((aAnswer) => aAnswer.status).join(", ")}; паузы между отказами, мс: ${gaps.join(", ")}`)
  check("пока файл занят, запись ОТКАЗЫВАЕТ (держатель действует)", refused.length >= 1 && held.every((aAnswer) => aAnswer.status >= 400),
    `ответов ${held.length}, отказов ${refused.length}`)
  check("запись ПОВТОРЯЕТСЯ сама, без новых правок (не меньше трёх отказов за время удержания)", refused.length >= 3, `отказов ${refused.length}`)
  check("паузы между повторами растут (последняя больше первой)", gaps.length >= 2 && gaps[gaps.length - 1]! > gaps[0]!, gaps.join(", "))
  const firstRefusalAt = refused[0]?.at ?? null
  check("плашка появилась, пока файл занят", noticeAt !== null)
  if (noticeAt !== null && firstRefusalAt !== null) {
    const after = noticeAt - firstRefusalAt
    check(`плашка — не на первом отказе, а спустя порог (≥ ${BUSY_NOTICE_AFTER_MS - NOTICE_EARLY_SLACK_MS} мс от первого отказа)`,
      after >= BUSY_NOTICE_AFTER_MS - NOTICE_EARLY_SLACK_MS, `${after} мс`)
  }
  check("плашка ОДНА, не по штуке на повтор", maxNotices === 1, `видели одновременно: ${maxNotices}`)
  if ((await notice.count()) > 0) {
    const text = (await notice.first().innerText()).replace(/\s+/gu, " ").trim()
    info(`текст плашки: ${text}`)
    check("текст плашки — «Файл занят другой программой — правки пока не записаны, повторяю…»", BUSY_TEXT.test(text), text)
  }
  check("пока файл занят, в нём прежнее значение", baseFreqOf(await readFile(fixture, "utf8").catch(() => null)) === v0)

  // ── 2. Другая страница приложения: повторы идут и там, и плашка там видна (замечание критика 7) ──
  // GCY5.2: `#/log` — у MindWave страница логов, у Gnauralcity маршрута нет вовсе (пустой экран, GCY-D21);
  // в обоих случаях страница Аудио размонтирована — это и есть предпосылка шага, она проверяется.
  await page.evaluate(() => { location.hash = "#/log" })
  await page.waitForFunction(() => location.hash.startsWith("#/log"), undefined, { timeout: 10_000 })
  await sleep(1_500)
  check("предусловие: на чужом маршруте страница Аудио размонтирована", (await page.locator(".audio-page").count()) === 0)
  const answersOnLog = saveAnswers.length
  check("на чужом маршруте (#/log) плашка ВИДНА (повторы идут и там)", (await notice.count()) === 1, `элементов: ${await notice.count()}`)

  // ── 3. Освобождение — там же, на чужой странице: правка ложится сама, плашка уходит ─────────────
  const releasedAt = Date.now()
  await holder.release()
  holder = null
  const written = await waitFileBaseFreq(fixture, v2, AFTER_RELEASE_WAIT_MS)
  check("после освобождения в файле ПОСЛЕДНЯЯ правка (без новых жестов)", written === v2, `в файле ${written}, ждали ${v2} (первая правка была ${v1})`)
  info(`запись легла через ${Date.now() - releasedAt} мс после освобождения`)
  let gone = false
  for (const deadline = Date.now() + 5_000; Date.now() < deadline;) {
    if ((await notice.count()) === 0) { gone = true; break }
    await sleep(100)
  }
  // Привязано к показу: на коде без плашки «ушла» было бы истинно само собой (замечание критика 8).
  check("после успеха плашка ушла (а до того — была)", noticeAt !== null && gone)
  check("записал повтор, шедший с чужого маршрута (редактор не смонтирован)",
    saveAnswers.slice(answersOnLog).some((aAnswer) => aAnswer.status === 200),
    saveAnswers.slice(answersOnLog).map((aAnswer) => aAnswer.status).join(", "))
  check("после повтора диалога «Файл изменён снаружи» нет", (await conflictDialogs()) === 0)

  // ── 4. Назад в редактор; следующая правка: база mtime сдвинута повтором — без ложного конфликта ──
  await page.evaluate(() => { location.hash = "#/audio" })
  await page.waitForFunction(() => location.hash.startsWith("#/audio"), undefined, { timeout: 10_000 })
  await sleep(1_500)
  await openTrackEditor()
  await sleep(1_000)
  const v3 = String(base + 29)
  await edit(v3)
  check("следующая правка доходит до файла", (await waitFileBaseFreq(fixture, v3, 15_000)) === v3)
  await sleep(500)
  check("и на ней диалога «Файл изменён снаружи» нет (NP7.13 не вернулся)", (await conflictDialogs()) === 0)
  check("плашки нет", (await notice.count()) === 0)
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await holder?.release().catch(() => undefined)
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-f0070-busy-write: OK" : `scenario-f0070-busy-write: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
