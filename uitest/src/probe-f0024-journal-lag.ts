// F-0024 — нагрузочный стенд «журнал отстаёт от файла» (JLR2.1, docs/journal-lag-repro).
//
// Исходная картина (ночной прогон night-2026-08-12-18-12-32, T-13 на корпусе Forest): refs.main
// замер на msqf6xl5-0 при растущем mtime файла, клиентский след [journal] оборвался, после
// перезапуска появилась запись kind=external. Голое повторение T-13 трижды зелёное — этот стенд
// воспроизводит УСЛОВИЯ (JLR-D3: сервер занят настоящим рендером ВО ВРЕМЯ правок, разогрев без
// перезапуска сервера), а не последовательность.
//
// Оракул пожестовый (JLR-D4) — по КАЖДОЙ правке шесть колонок, каждая со временем закрытия:
//   (1) клиент поставил коммит в очередь      — консольная строка «[journal] journal queue»;
//   (2) POST /undo-log/append ушёл            — сетевое событие страницы (cid из тела запроса);
//   (3) POST вернулся и с чем                 — статус + refs.main из ответа, число попыток;
//   (4) main сдвинулся                        — refs.json НА ДИСКЕ (мимо HTTP: в инциденте сервер
//                                               переставал отвечать — диск говорит правду);
//   (5) mtime файла вырос                     — stat() исходника;
//   (6) тень описывает файл                   — sha256(.gnaural) == sourceHash в
//                                               schedule-shadow.json; проверяется ПОСЛЕ (5), иначе
//                                               тень старого содержимого сойдёт за свежую.
// Незакрытая колонка по истечении окна — ПОЙМАНО: exit 1 и имя звена (JLR-D6: детектор, а не
// демонстрация; exit 0 = не поймали). Отказ, видимый тостом (.request-failure-notice), печатается
// отдельно: это класс F-0026, а не искомое молчаливое отставание (риск из плана).
//
// Нагрузка: после каждой правки — GET /api/audio/file?format=wav&singleLoop=1 (fire-and-forget).
// Правка меняет содержимое, кэш рендера промахивается, Gnaural.exe рендерит большой файл секунды —
// сервер занят настоящей работой во время следующих правок, как в инциденте.
//
// Песочница: HK_SANDBOX_DIR (корпус, откатывает раннер) или своя одноразовая с КОПИЕЙ корпусного
// ForestMeditation.gnaural (риск из плана: корпус персистентный; счёт external — дельтой к базе).
// Финал: перезапуск КЛИЕНТА (сервер живёт весь прогон) — external не должен появиться (дельта 0).
//
// Самопроверка конструкцией (JLR2.2, JLR-D5): --mute-append держит маршрут append без ответа —
// стенд обязан покраснеть со звеном «POST не вернулся». Зелёный прогон стенда, не прошедшего эту
// проверку, не значит ничего.
//
// Запуск: node src/probe-f0024-journal-lag.ts [--cycles=8] [--pause=5] [--window=30]
//         [--mute-append] [--no-load] [--headed]
// Порт: HK_UITEST_PORT (по умолчанию 3393 — свой, F-0001). Раннер — node (память: bun виснет на
// chromium.launch). Археология JLR-D9: HK_IDLE_TIMEOUT_SEC=120 (до GCY4.4 — MW_IDLE_TIMEOUT_SEC, запасное)
// наследуется сервером песочницы.
import { createHash } from "node:crypto"
import { createWriteStream } from "node:fs"
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page, type Route } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { projectDirFor } from "./project-dir.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"
import { readHostEnv, sandboxDirFromEnv, uitestPort } from "./uitest-env.ts"

const PORT = uitestPort(3393)
const argNum = (aName: string, aDefault: number): number => {
  const raw = process.argv.find((aA) => aA.startsWith(`--${aName}=`))?.split("=")[1]
  return raw === undefined ? aDefault : Number(raw)
}
const CYCLES = argNum("cycles", 8)
const PAUSE_SEC = argNum("pause", 5)
const WINDOW_SEC = argNum("window", 30)
const muteAppend = process.argv.includes("--mute-append")
const noLoad = process.argv.includes("--no-load")
const headed = process.argv.includes("--headed")

const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)
const runDir = join(import.meta.dirname, "..", "artifacts", `f0024-journal-lag-${stamp}`)
await mkdir(runDir, { recursive: true })

// Песочница: корпус, если его дал раннер; иначе — одноразовая с копией корпусного файла (как
// probe-f0026 --fresh): большой файл = длинные рендеры, а откат не нужен — каталог одноразовый.
let freshDir: string | undefined
if (sandboxDirFromEnv() === undefined) {
  freshDir = join(tmpdir(), "mindwave-uitest", `f0024-lag-${Date.now()}-${process.pid}`)
  await mkdir(join(freshDir, "files"), { recursive: true })
  await copyFile(
    join(import.meta.dirname, "..", "corpus", "forest", "files", "ForestMeditation", "ForestMeditation.gnaural"),
    join(freshDir, "files", "ForestMeditation.gnaural"),
  )
}
// Отметка до старта песочницы: файла ещё может не быть — это ноль (GCY3.3, ui-diag-trail.ts).
const uiDiagOffset0 = await uiDiagTrail.size()
const sandbox = await startSandboxServer(
  freshDir === undefined ? { port: PORT } : { port: PORT, sandboxDir: freshDir, copyFixtures: false },
)
const fixture = sandbox.fixturePaths[0]!
const browser = await chromium.launch({ headless: !headed })

console.log(`фикстура: ${fixture}`)
console.log(`режим: cycles=${CYCLES} pause=${PAUSE_SEC}s window=${WINDOW_SEC}s` +
  `${muteAppend ? " MUTE-APPEND (самопроверка JLR-D5)" : ""}${noLoad ? " без нагрузки" : ""}` +
  ` idle=${readHostEnv("HK_IDLE_TIMEOUT_SEC", { fallback: "MW_IDLE_TIMEOUT_SEC" }) ?? "0 (боевой)"}`)
console.log(`артефакты: ${runDir}`)

// ---------- дисковая правда: refs.json, сегменты журнала, тень -----------------------------------
// NP4.4: каталог проекта — ПО ЛИЧНОСТИ открытого файла. Прежний «первый по алфавиту» с приходом
// заготовки noname (NP3.2) стал указывать на неё: журнала у неё нет, и мера давала ноль.
const projectDirOf = async (): Promise<string | null> => projectDirFor(sandbox.sandboxDir, fixture)
const refsOnDisk = async (): Promise<{ main?: string | null; head?: string | null }> => {
  const dir = await projectDirOf()
  if (dir === null) return {}
  const raw = await readFile(join(dir, "undo-log", "refs.json"), "utf8").catch(() => null)
  return raw === null ? {} : (JSON.parse(raw) as { main?: string | null; head?: string | null })
}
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
const shadowDescribesFile = async (): Promise<boolean> => {
  const dir = await projectDirOf()
  if (dir === null) return false
  const raw = await readFile(join(dir, "schedule-shadow.json"), "utf8").catch(() => null)
  if (raw === null) return false
  let sourceHash = ""
  try { sourceHash = (JSON.parse(raw) as { sourceHash?: string }).sourceHash ?? "" } catch { return false }
  const bytes = await readFile(fixture).catch(() => null)
  if (bytes === null) return false
  return createHash("sha256").update(bytes).digest("hex") === sourceHash
}

// ---------- сетевые и консольные наблюдатели ------------------------------------------------------
interface QueueEvt { readonly at: number; readonly first: string; readonly commits: number }
interface PostEvt { at: number; firstCid: string; returnedAt: number | null; status: number | string; refsMain: string | null }
const queueEvts: QueueEvt[] = []
const postEvts: PostEvt[] = []
const heldRoutes: Route[] = []
const trail: string[] = []
const t0 = Date.now()
const note = (aLine: string): void => {
  const line = `+${String(Date.now() - t0).padStart(6)}мс ${aLine}`
  trail.push(line)
  console.log(`   ${line}`)
}

const wirePage = (aPage: Page): void => {
  aPage.on("console", (aM) => {
    const text = aM.text()
    const m = text.match(/\[journal\] journal queue commits=(\d+).*?first=(\S+)/u)
    if (m !== null) {
      queueEvts.push({ at: Date.now(), first: m[2]!, commits: Number(m[1]) })
      note(`очередь: commits=${m[1]} first=${m[2]}`)
    } else if (text.includes("[journal]") || aM.type() === "error") {
      trail.push(`+${String(Date.now() - t0).padStart(6)}мс client|${aM.type()} ${text.slice(0, 240)}`)
    }
  })
  aPage.on("pageerror", (aE) => note(`PAGEERROR ${String(aE).slice(0, 200)}`))
  aPage.on("request", (aReq) => {
    if (!aReq.url().includes("/undo-log/append")) return
    let firstCid = "?"
    try {
      const body = aReq.postDataJSON() as { commits?: { cid?: string }[] }
      firstCid = body.commits?.[0]?.cid ?? "?"
    } catch { /* тело недоступно — cid останется ? */ }
    postEvts.push({ at: Date.now(), firstCid, returnedAt: null, status: "—", refsMain: null })
    note(`append ушёл: first=${firstCid}`)
  })
  aPage.on("response", (aRes) => {
    if (!aRes.url().includes("/undo-log/append")) return
    const evt = [...postEvts].reverse().find((aE) => aE.returnedAt === null)
    if (evt === undefined) return
    evt.returnedAt = Date.now()
    evt.status = aRes.status()
    void aRes.json().then((aBody: { refs?: { main?: string | null } }) => {
      evt.refsMain = aBody.refs?.main ?? null
      note(`append вернулся: ${String(evt.status)} refs.main=${String(evt.refsMain)}`)
    }).catch(() => note(`append вернулся: ${String(evt.status)} (тело не разобрано)`))
  })
  aPage.on("requestfailed", (aReq) => {
    if (!aReq.url().includes("/undo-log/append")) return
    const evt = [...postEvts].reverse().find((aE) => aE.returnedAt === null)
    if (evt !== undefined) { evt.returnedAt = Date.now(); evt.status = `ОБОРВАН ${aReq.failure()?.errorText ?? ""}` }
    note(`append оборван: ${aReq.failure()?.errorText ?? "?"}`)
  })
}

// ---------- нагрузка рендером (JLR-D3) ------------------------------------------------------------
interface RenderJob { readonly firedAfterGesture: number; startedAt: number; ms: number | null; status: string }
const renderJobs: RenderJob[] = []
const fireRenderLoad = (aGesture: number): void => {
  if (noLoad) return
  const job: RenderJob = { firedAfterGesture: aGesture, startedAt: Date.now(), ms: null, status: "в полёте" }
  renderJobs.push(job)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 120_000)
  void fetch(
    `${sandbox.baseUrl}/api/audio/file?path=${encodeURIComponent(fixture)}&format=wav&singleLoop=1`,
    { signal: controller.signal },
  ).then(async (aRes) => {
    await aRes.arrayBuffer().catch(() => undefined)
    job.ms = Date.now() - job.startedAt
    job.status = `HTTP ${aRes.status}`
  }).catch((aE) => {
    job.ms = Date.now() - job.startedAt
    job.status = `ОШИБКА ${String(aE).slice(0, 60)}`
  }).finally(() => clearTimeout(timer))
}

// ---------- пожестовая таблица (JLR-D4) -----------------------------------------------------------
const COLUMNS = [
  "клиент поставил в очередь",
  "POST ушёл",
  "POST вернулся",
  "main сдвинулся",
  "mtime вырос",
  "тень описывает файл",
] as const
interface Row {
  readonly gesture: number
  readonly value: number
  /** мс от жеста до закрытия колонки; null — НЕ закрылась за окно. */
  readonly closedMs: (number | null)[]
  readonly attempts: number
  readonly status: string
  readonly refsMainAfter: string
  readonly toast: boolean
}
const rows: Row[] = []
const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

let exitCode = 0
try {
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
  wirePage(page)
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(3500)

  if (muteAppend) {
    // JLR-D5: маршрут держится БЕЗ ответа (не abort: обрыв клиент видит и честно повторяет — нам
    // нужен именно молчаливо повисший POST, неотличимый снаружи от инцидента).
    await page.route("**/api/projects/undo-log/append*", (aRoute) => { heldRoutes.push(aRoute) })
    note("маршрут append ЗАГЛУШЁН (--mute-append): запросы держатся без ответа")
  }

  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 20_000 })
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.waitFor({ timeout: 25_000 })
  const initial = Number(await cell.inputValue())
  note(`точка 0:0 = ${initial}; правки: ${initial}+0.1…+${(CYCLES * 0.1).toFixed(1)}`)

  const externalsAtStart = (await commitsOnDisk()).filter((aC) => aC.kind === "external").length

  for (let g = 1; g <= CYCLES; g += 1) {
    const value = Math.round((initial + g * 0.1) * 1000) / 1000
    const mainBefore = (await refsOnDisk()).main ?? null
    const mtimeBefore = await stat(fixture).then((aS) => aS.mtimeMs, () => 0)
    const queueCount0 = queueEvts.length
    const postCount0 = postEvts.length

    await cell.fill(String(value))
    await cell.press("Enter")
    const gestureAt = Date.now()
    note(`--- жест ${g}/${CYCLES}: 0:0 -> ${value}`)

    const closedMs: (number | null)[] = [null, null, null, null, null, null]
    const deadline = gestureAt + WINDOW_SEC * 1000
    while (Date.now() < deadline && closedMs.some((aC) => aC === null)) {
      const now = Date.now() - gestureAt
      if (closedMs[0] === null && queueEvts.length > queueCount0) closedMs[0] = now
      if (closedMs[1] === null && postEvts.length > postCount0) closedMs[1] = now
      if (closedMs[2] === null && postEvts.slice(postCount0).some((aE) => aE.returnedAt !== null && typeof aE.status === "number")) closedMs[2] = now
      if (closedMs[3] === null && ((await refsOnDisk()).main ?? null) !== mainBefore) closedMs[3] = now
      if (closedMs[4] === null && (await stat(fixture).then((aS) => aS.mtimeMs, () => 0)) > mtimeBefore) closedMs[4] = now
      // (6) — только после (5): тень старого содержимого не должна сойти за свежую.
      if (closedMs[5] === null && closedMs[4] !== null && (await shadowDescribesFile())) closedMs[5] = now
      await sleep(200)
    }

    const gesturePosts = postEvts.slice(postCount0)
    const last = gesturePosts.at(-1)
    const toast = (await page.locator(".request-failure-notice").count().catch(() => 0)) > 0
    rows.push({
      gesture: g,
      value,
      closedMs,
      attempts: gesturePosts.length,
      status: last === undefined ? "—" : String(last.status),
      refsMainAfter: String((await refsOnDisk()).main ?? "null"),
      toast,
    })
    const open = COLUMNS.filter((_, aI) => closedMs[aI] === null)
    if (open.length > 0) {
      exitCode = 1
      note(`ПОЙМАНО на жесте ${g}: не закрылось «${open.join("», «")}» за ${WINDOW_SEC}с`)
    }
    fireRenderLoad(g)
    await page.waitForTimeout(PAUSE_SEC * 1000)
  }

  // Срез следа ДО перезапуска клиента: новая сессия может сбросить ui-diag.log (память
  // copy-artifact-before-enabling-trace: след с живыми данными гибнет молча).
  await sliceUiDiag(uiDiagOffset0, join(runDir, "ui-diag.slice.log"))

  // ---------- перезапуск клиента: исходная картина кончалась записью kind=external ----------------
  if (!muteAppend) {
    note("перезапуск клиента (сервер не трогаем)")
    await page.context().close()
    const page2 = await browser.newPage({ viewport: { width: 1700, height: 1000 } })
    wirePage(page2)
    await page2.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
    await page2.waitForTimeout(1000)
    await preloadFixture(page2, fixture)
    await page2.waitForTimeout(4000)
    const externalsNow = (await commitsOnDisk()).filter((aC) => aC.kind === "external").length
    const appeared = externalsNow - externalsAtStart
    const refs = await refsOnDisk()
    note(`после перезапуска: external дельта=${appeared}, main=${String(refs.main)}, head=${String(refs.head)}`)
    if (appeared > 0) {
      exitCode = 1
      note(`ПОЙМАНО: перезапуск породил ${appeared} запись(и) kind=external — исходная картина F-0024`)
    }
    if (refs.head !== refs.main) {
      exitCode = 1
      note(`ПОЙМАНО: после перезапуска head=${String(refs.head)} != main=${String(refs.main)}`)
    }
    await sliceUiDiag(uiDiagOffset0, join(runDir, "ui-diag.restart.slice.log"))
    await page2.context().close()
  }
} catch (error) {
  console.error(`СТЕНД СЛОМАЛСЯ (это не «поймано», это отказ харнеса): ${String(error)}`)
  exitCode = 2
} finally {
  for (const route of heldRoutes) void route.abort().catch(() => undefined)
  await browser.close().catch(() => undefined)
  await copyFile(sandbox.serverLogPath, join(runDir, "server.log")).catch(() => undefined)
  await sandbox.stop()
}

async function sliceUiDiag(aFromOffset: number, aTargetPath: string): Promise<void> {
  // GCY3.3 (GCY-D34): нет файла — отказ (стенд сломан), а не молча пропущенный срез; файл короче
  // отметки — срез с начала (как было).
  const slice = await uiDiagTrail.since(aFromOffset)
  // Только завершённые строки (память ui-diag-tail-partial-line): дозапись жива, хвост режем по \n.
  const lastNl = slice.lastIndexOf(0x0a)
  if (lastNl >= 0) await writeFile(aTargetPath, slice.subarray(0, lastNl + 1))
}

// ---------- сводка --------------------------------------------------------------------------------
const fmt = (aMs: number | null): string => (aMs === null ? "НЕТ" : `${aMs}мс`)
const lines: string[] = []
lines.push(`\n===== ПОЖЕСТОВАЯ ТАБЛИЦА (JLR-D4; окно ${WINDOW_SEC}с) =====`)
lines.push(`жест | правка | ${COLUMNS.join(" | ")} | попыток | статус | тост`)
for (const row of rows) {
  lines.push(
    `${row.gesture} | 0:0->${row.value} | ${row.closedMs.map(fmt).join(" | ")}` +
    ` | ${row.attempts} | ${row.status} | ${row.toast ? "ДА (класс F-0026)" : "нет"}`,
  )
}
lines.push(`\nнагрузка рендером: ${renderJobs.length} запросов`)
for (const job of renderJobs) {
  lines.push(`  после жеста ${job.firedAfterGesture}: ${job.status}${job.ms === null ? "" : ` за ${job.ms}мс`}`)
}
const summary = lines.join("\n")
console.log(summary)
await writeFile(join(runDir, "table.md"), `${summary}\n\n===== СОБЫТИЯ =====\n${trail.join("\n")}\n`)
await writeFile(join(runDir, "summary.json"), JSON.stringify({ rows, renderJobs, exitCode }, null, 2))

console.log(`\nprobe-f0024-journal-lag: ${exitCode === 0 ? "не поймано (exit 0)" : exitCode === 1 ? "ПОЙМАНО ОТСТАВАНИЕ (exit 1)" : "ОТКАЗ ХАРНЕСА (exit 2)"}`)
process.exit(exitCode)
