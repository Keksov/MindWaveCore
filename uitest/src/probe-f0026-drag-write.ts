// F-0026 — пробник записи файла после ДРАГА точки (QS2.1, 2026-08-17).
//
// Ночной прогон 17 августа дал три красных сценария подряд (T-11, T-12, T-14), и все три упираются
// в одно: жест есть в журнале, а в файле его нет. Пробник сводит вопрос к одному жесту и меряет
// ФАЙЛ (sha256 + разбор всех 31 голоса), а не экран, печатая рядом клиентский след.
//
// Четыре опыта, поставленные им 2026-08-17 (каждый воспроизводился повторно):
//   1. КОРПУС, первый жест — драг:        «auto-write fires» есть, «file written» НЕТ, файл не
//                                          менялся 30 с, ни одной строки «file NOT written: …»;
//   2. КОРПУС, первый жест — правка ячейки (`--table`):  файл записан за 400 мс;
//   3. КОРПУС, правка ячейки, потом драг (`--table --then-drag`): файл записан;
//   4. ЧИСТАЯ песочница с ТЕМ ЖЕ файлом (`--fresh`, и `--fresh --rewind` с отменой перед драгом):
//      файл записан за ~140 мс.
// То есть дело не в драге как таковом и не в перемотанном курсоре по отдельности, а в состоянии
// корпусного проекта (17 дорожек, журнал, принятый с диска) плюс драг ПЕРВЫМ жестом.
//
// Запуск (корпус): HK_SANDBOX_DIR=<...>/uitest/corpus/forest node src/probe-f0026-drag-write.ts
// Ключи: --fresh (чистая песочница с копией корпусного файла), --table, --then-drag, --rewind.
import { createHash } from "node:crypto"
import { copyFile, mkdir, readFile, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, laneCanvases } from "./canvas-drag.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const PORT = uitestPort(3392)
// --fresh: тот же ФАЙЛ корпуса, но в чистой песочнице — без журнала и без перемотанной головы.
const fresh = process.argv.includes("--fresh")
let freshDir: string | undefined
if (fresh) {
  withdrawSandboxDirEnv()
  freshDir = join(tmpdir(), "mindwave-uitest", `drag-fresh-${Date.now()}-${process.pid}`)
  await mkdir(join(freshDir, "files"), { recursive: true })
  await copyFile(
    join(import.meta.dirname, "..", "corpus", "forest", "files", "ForestMeditation", "ForestMeditation.gnaural"),
    join(freshDir, "files", "ForestMeditation.gnaural"),
  )
}
const sandbox = await startSandboxServer(
  fresh ? { port: PORT, sandboxDir: freshDir, copyFixtures: false } : { port: PORT },
)
const browser = await chromium.launch({ headless: true })
const fixture = sandbox.fixturePaths[0]!
console.log(`фикстура: ${fixture}`)

const voices = async (): Promise<string[][]> => {
  const xml = await readFile(fixture, "utf8")
  return [...xml.matchAll(/<voice>[\s\S]*?<\/voice>/gu)].map((aM) =>
    [...aM[0].matchAll(/<entry\b[^>]*\bduration="(-?[\d.]+)"[^>]*\bbasefreq="([\d.]+)"/gu)].map(
      (aE) => `${aE[2]}/${aE[1]}`,
    ),
  )
}
const sha = async (): Promise<string> =>
  createHash("sha256").update(await readFile(fixture)).digest("hex").slice(0, 12)
const settled = async (aQuietMs = 2000, aTimeoutMs = 25_000): Promise<void> => {
  const deadline = Date.now() + aTimeoutMs
  let last = ""
  let since = Date.now()
  while (Date.now() < deadline) {
    const s = await stat(fixture).catch(() => null)
    const now = s === null ? "" : `${s.mtimeMs}:${s.size}`
    if (now !== last) { last = now; since = Date.now() } else if (Date.now() - since >= aQuietMs) return
    await new Promise((aR) => setTimeout(aR, 150))
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  page.on("console", (aM) => {
    const t = aM.text()
    if (t.includes("[journal]") || aM.type() === "error" || t.includes("[gtrack]")) {
      console.log(`   client|${aM.type() === "error" ? "ERR" : ""} ${t.slice(0, 300)}`)
    }
  })
  page.on("pageerror", (aE) => console.log(`   PAGEERROR ${String(aE).slice(0, 300)}`))
  // Сеть: между «auto-write fires» и первым сторожем saveEdits() код синхронный, значит молчание —
  // это «не вернулись», а первый await на пути записи — запрос документа редактора. Здесь видно,
  // ушёл ли он и пришёл ли ответ.
  const inFlight = new Map<string, number>()
  const t00 = Date.now()
  const short = (aUrl: string): string => aUrl.replace(/^https?:\/\/[^/]+/u, "").slice(0, 90)
  page.on("request", (aReq) => {
    if (!aReq.url().includes("/api/")) return
    inFlight.set(aReq.url() + aReq.method(), Date.now())
    console.log(`   →  ${Date.now() - t00}мс ${aReq.method()} ${short(aReq.url())}`)
  })
  page.on("response", (aRes) => {
    if (!aRes.url().includes("/api/")) return
    const key = aRes.url() + aRes.request().method()
    const started = inFlight.get(key)
    inFlight.delete(key)
    console.log(`   ←  ${Date.now() - t00}мс ${aRes.status()} ${short(aRes.url())}${started === undefined ? "" : ` за ${Date.now() - started}мс`}`)
  })
  page.on("requestfailed", (aReq) => {
    if (!aReq.url().includes("/api/")) return
    inFlight.delete(aReq.url() + aReq.method())
    console.log(`   ✗  ${Date.now() - t00}мс ОБОРВАН ${short(aReq.url())} — ${aReq.failure()?.errorText ?? ""}`)
  })
  // --no-ws: задушить WebSocket ДО загрузки приложения. Проверка гипотезы «зомби-сокеты запускает
  // ws-таймаут Bun (по умолчанию 120 с — тот же порог)»: если без ws сокеты после простоя честно
  // закрываются и канарейка отвечает — спусковой крючок именно ws, а не HTTP idleTimeout.
  if (process.argv.includes("--no-ws")) {
    await page.addInitScript(() => {
      // @ts-expect-error намеренная подмена
      window.WebSocket = class {
        constructor() {
          throw new Error("WebSocket задушен пробой (--no-ws)")
        }
      }
    })
    console.log("--- WebSocket задушен (--no-ws)")
  }
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(3500)
  await laneCanvases(page).first().waitFor({ timeout: 25_000 })
  await settled()

  const canvasCount = await laneCanvases(page).count()
  const before = await voices()
  const shaBefore = await sha()
  console.log(`канв: ${canvasCount}; голосов в файле: ${before.length}; sha=${shaBefore}`)
  console.log(`голос 0 до: ${before[0]!.slice(0, 6).join(" ")}`)

  if (process.argv.includes("--rewind")) {
    // Перемотанное состояние БЕЗ корпуса: правка таблицы → Ctrl+Z → курсор позади головы, и только
    // потом драг. Так проверяется, что дело в состоянии журнала, а не в проекте корпуса.
    await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
    const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
    await cell.waitFor({ timeout: 20_000 })
    const was = await cell.inputValue()
    await cell.fill(String(Number(was) + 7))
    await cell.press("Enter")
    await settled()
    await page.locator("body").click({ position: { x: 5, y: 5 } })
    await page.keyboard.press("ControlOrMeta+z")
    await settled()
    console.log(`--- перемотано: правка ${was}→${Number(was) + 7} отменена, sha=${await sha()}`)
  }
  // --idle=<сек>: НИЧЕГО не делать заданное время, потом обычная правка ячейки. Проверяет гипотезу
  // «дело не в драге, а в ПАУЗЕ»: у сервера idleTimeout = 120 с, и запрос по переиспользованной
  // мёртвой keep-alive-сокете уходит в никуда (тот же почерк, что у зависавшего файлового браузера).
  // netstat-снимок TCP-соединений к порту песочницы: видно, живы ли keep-alive сокеты браузера
  // (ESTABLISHED), получили ли они FIN сервера (CLOSE_WAIT) или пул пуст. Сырой сокет-опыт
  // (tmp-idle-socket) показал: сервер честно шлёт FIN на 120-й секунде — значит вопрос в том,
  // что видит и делает браузер.
  const netSnap = async (aTag: string): Promise<void> => {
    const { execSync } = await import("node:child_process")
    let out = ""
    try {
      out = execSync(`netstat -ano -p TCP | findstr :${PORT}`, { encoding: "utf8" })
    } catch {
      out = "" // findstr выходит с кодом 1, когда совпадений нет
    }
    const lines = out.split(/\r?\n/u).map((aL) => aL.trim()).filter((aL) => aL !== "")
    console.log(`   netstat [${aTag}]: ${lines.length} строк`)
    for (const line of lines) console.log(`      ${line}`)
  }
  const idleArg = process.argv.find((aA) => aA.startsWith("--idle="))
  if (idleArg !== undefined) {
    const sec = Number(idleArg.split("=")[1])
    await netSnap("до простоя")
    console.log(`--- простой ${sec} с без единого запроса...`)
    await page.waitForTimeout(sec * 1000)
    console.log(`--- простой кончился`)
    await netSnap("после простоя, до канарейки")
    // Канарейка: дешёвый GET из САМОЙ страницы (тот же пул соединений, что у пути записи).
    // Отвечает — значит пул жив и вопрос к конкретному обработчику; виснет — вопрос к соединениям.
    const canary = await page
      .evaluate(async () => {
        const t0 = performance.now()
        try {
          const res = await Promise.race([
            fetch("/api/projects").then((aR) => `HTTP ${aR.status}`),
            new Promise<string>((aResolve) => setTimeout(() => aResolve("ТАЙМАУТ 5с"), 5000)),
          ])
          return `${res} за ${Math.round(performance.now() - t0)}мс`
        } catch (error) {
          return `ОШИБКА ${String(error)} за ${Math.round(performance.now() - t0)}мс`
        }
      })
      .catch((aE) => `evaluate упал: ${String(aE).slice(0, 120)}`)
    console.log(`--- канарейка из страницы: ${canary}`)
    await netSnap("после канарейки")

    // --burn=<N>: замер для IW-D4 — сколько повторов нужно, чтобы пробиться сквозь пул зомби.
    // «Просто повторить» уже измерено как недостаточное: повтор append после честного таймаута завис
    // так же. Гипотеза, которую этот опыт проверяет: обрыв убивает ОДИН зомби, следующая попытка
    // берёт из пула следующего, и потому число попыток обязано превышать размер пула браузера (6).
    // Если это так — параметры обёртки (срок на попытку × число попыток) выводятся из замера, а не
    // из веры в поведение браузера.
    const burnArg = process.argv.find((aA) => aA.startsWith("--burn="))
    if (burnArg !== undefined) {
      const attempts = Number(burnArg.split("=")[1])
      const perAttemptMs = 3000
      const trail = await page.evaluate(
        async ([aAttempts, aPerAttemptMs]) => {
          const lines: string[] = []
          for (let n = 1; n <= aAttempts; n += 1) {
            const started = performance.now()
            try {
              const response = await fetch(`/api/projects?burn=${n}`, {
                cache: "no-store",
                signal: AbortSignal.timeout(aPerAttemptMs),
              })
              lines.push(`попытка ${n}: HTTP ${response.status} за ${Math.round(performance.now() - started)}мс`)
              break
            } catch (error) {
              lines.push(
                `попытка ${n}: оборвана за ${Math.round(performance.now() - started)}мс (${String(error).slice(0, 60)})`,
              )
            }
          }
          return lines
        },
        [attempts, perAttemptMs] as const,
      )
      console.log(`--- ЗАМЕР ПОВТОРОВ (срок ${perAttemptMs} мс на попытку, до ${attempts} попыток):`)
      for (const line of trail) console.log(`      ${line}`)
      await netSnap("после замера повторов")
    }
    console.log(`--- правим ячейку`)
  }
  if (process.argv.includes("--table")) {
    // Тот же вопрос, но жест другой: правка ячейки таблицы вместо драга.
    await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
    const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
    await cell.waitFor({ timeout: 20_000 })
    const was = await cell.inputValue()
    await cell.fill(String(Number(was) + 7))
    await cell.press("Enter")
    console.log(`правка таблицы: ${was} → ${Number(was) + 7}`)
    if (process.argv.includes("--then-drag")) {
      await settled()
      console.log(`--- теперь драг, состояние уже НЕ перемотанное (sha=${await sha()})`)
      const hit2 = await dragVertex(page, laneCanvases(page).first(), 25, 5, { durationSec: 60 })
      console.log(`захват: x=${hit2.x} y=${hit2.y} подсказка="${hit2.timeLabel} ${hit2.baseLabel}"`)
    }
  } else {
    const hit = await dragVertex(page, laneCanvases(page).first(), 25, 5, { durationSec: 60 })
    console.log(`захват: x=${hit.x} y=${hit.y} подсказка="${hit.timeLabel} ${hit.baseLabel}"`)
  }
  await settled()
  // Ждём ДОЛГО: вопрос в том, не приходит ли запись позже (или не приходит вовсе).
  //
  // И заодно спрашиваем страницу, ЖИВА ЛИ ОНА. Между «auto-write fires» и первым сторожем saveEdits()
  // синхронный код, поэтому молчание следа означает не «вышли по ветке», а «не вернулись» — и первая
  // развилка разбора именно здесь: замер главного потока (сколько идёт пустой evaluate и тикает ли
  // requestAnimationFrame) отделяет «поток занят» от «запись просто не состоялась».
  for (let i = 1; i <= 6; i += 1) {
    await page.waitForTimeout(5000)
    const t0 = Date.now()
    const ticks = await page
      .evaluate(
        () =>
          new Promise<number>((aResolve) => {
            let n = 0
            const start = performance.now()
            const step = (): void => {
              n += 1
              if (performance.now() - start < 500) requestAnimationFrame(step)
              else aResolve(n)
            }
            requestAnimationFrame(step)
          }),
      )
      .catch(() => -1)
    console.log(`   +${i * 5}с: sha=${await sha()}; evaluate ${Date.now() - t0} мс, кадров за 0.5 с: ${ticks}`)
  }

  // Жив ли сам сервер? Спрашиваем СВЕЖИМ соединением мимо браузера (сырой сокет — мимо всякого
  // прокси, память dev-loopback-proxy-gotcha). Это отделяет «сервер перестал отвечать» от
  // «у браузера отравлен пул keep-alive».
  {
    const { connect } = await import("node:net")
    const answer = await new Promise<string>((aResolve) => {
      const socket = connect(PORT, "127.0.0.1", () => {
        socket.write("GET /api/projects HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
      })
      let data = ""
      const done = (aWhy: string): void => {
        socket.destroy()
        aResolve(data === "" ? aWhy : data.split("\r\n")[0]!)
      }
      socket.setTimeout(8000, () => done("ТАЙМАУТ — сервер не ответил и свежему соединению"))
      socket.on("data", (aChunk) => {
        data += aChunk.toString()
        if (data.includes("\r\n")) done("")
      })
      socket.on("error", (aError) => done(`ОШИБКА ${String(aError)}`))
    })
    console.log(`свежее соединение (мимо браузера): ${answer}`)
  }
  if (inFlight.size > 0) {
    console.log(`ЗАПРОСЫ БЕЗ ОТВЕТА на момент конца прогона (${inFlight.size}):`)
    for (const [key, started] of inFlight) console.log(`   висит ${Date.now() - started}мс: ${short(key)}`)
  } else {
    console.log("запросов без ответа нет — каждый /api/ получил ответ")
  }
  const after = await voices()
  const shaAfter = await sha()
  console.log(`sha после: ${shaAfter} (${shaAfter === shaBefore ? "ФАЙЛ НЕ ИЗМЕНИЛСЯ" : "файл изменился"})`)
  console.log(`голос 0 после: ${after[0]!.slice(0, 6).join(" ")}`)
  const changed = after.map((aV, aI) => (aV.join(",") === (before[aI] ?? []).join(",") ? null : aI)).filter((aI) => aI !== null)
  console.log(`изменились голоса: ${changed.length === 0 ? "(ни одного)" : changed.join(", ")}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
