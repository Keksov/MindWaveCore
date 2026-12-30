// ЗАМОК score-levels-wait SLW2.1 (F-0144): на 4-часовом расписании «Партитура» получает уровни ОБОИХ слоёв.
//
// Находка: рендер набора голосов слоя дольше срока одной попытки клиента (32 050 мс старого кода) — клиент бросал
// запрос, сервер дорендеривал в пустоту, кривые слоёв не приходили никогда. Исправление (SLW1.1–SLW1.6): ответ «ещё
// считается» с ходом раз в P = 1 000 мс, переспрос, пока ответ нужен, строка хода внизу партитуры.
//
// Подготовка: песочница с байтовой копией Forest вместе с его WAV (НЕ junction и не корпус — память «Junction на корпус
// в копии сносит настоящий корпус»): ForestMeditation.gnaural — точка 16 голоса id 25 уведена на 15 006 с (как
// пробник A2), ForestControl.gnaural — нерастянутая копия того же расписания (контроль). У каждого файла — DELETE
// /api/audio/cache?source=… в начале (кэш песочницы переживает прогоны — второй зелёный иначе взял бы WAV из кэша),
// партитура включена секцией проекта; жестов правки нет: страница открывается и ждёт.
//
// Проверки (растянутый файл):
//   [1] оба слоя получили уровни. Ожидание — от первого запроса уровней; ход — из ответов сети страницы (`serial`), не
//       из следа; тишина (ни ответа, ни роста `serial`) дольше RENDER_STALL_MS + P + 3 000 мс — провал; абсолютный
//       потолок — по следу: уровни набора не позже P + 3 000 мс после конца его чтения;
//   [2] ни одного console.error и console.warn `[resilient-request]` по solo-levels;
//   [3] до уровней строка внизу партитуры показывала ход (DOM-текст с процентом), `serial` в ответах рос в пределах
//       попытки и не убывал;
//   [4] контроль (нерастянутая копия): уровни ≤ P + 3 000 мс после конца чтения (по следу), без ошибок.
// Предусловия, красные громко: максимум по слоям «рендер + чтение» по следу > 32 050 мс и рендер > 10 000 мс — иначе
// замок ничего не стережёт (рендер уложился бы в одну попытку и старого кода).
//
// Хост — gnauralcity (HK_UITEST_HOST=gnauralcity), порт 3477. Запуск из MindWaveCore/uitest:
//   HK_UITEST_HOST=gnauralcity node src/scenario-score-levels-wait.ts
import { readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { corpusGnauralPath } from "./corpus-seed.ts"
import { check, finish, info, say } from "./et-scenario-kit.ts"
import { firstOpen, forestSandbox, openForest, putSection } from "./pcm-clip-kit.ts"
import type { SandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

/** P — удержание ответа и шаг опроса (SOLO_LEVELS_POLL_MS, SLW-D6). */
const P = 1000
/** Срок доставки одного ответа (RETRY_TIMEOUT_MS клиента). */
const DELIVERY_MS = 3000
/** Порог застоя сервера (RENDER_STALL_MS, render-pass.ts). */
const RENDER_STALL_MS = 10_000
/** Срок одной попытки старого клиента (singleAttemptTimeoutMs до SLW1.1) — предусловие: рендер + чтение дольше. */
const OLD_ATTEMPT_MS = 32_050
/** Тишина: ни ответа, ни роста serial дольше этого — провал [1]. */
const SILENCE_MS = RENDER_STALL_MS + P + DELIVERY_MS
/** Страховка от зависания прогона (не порог качества): потолок качества — по следу. */
const SAFETY_MS = 900_000
const CONTROL = "ForestControl.gnaural"
/** С 2026-12-28 движок собран с -O2: на всех потоках слой готов за 28 с, и старый срок в 32 с не проверялся бы. */
const ENGINE_THREADS = 2

const PORT = uitestPort(3477)
if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")

/** Конец точки 16 голоса id 25 — на 15 006 с: длительность точки 16 = 15 006 − сумма длительностей точек 1…15. */
const stretch = (aText: string): string => {
  const voiceAt = aText.indexOf("<id>25</id>")
  if (voiceAt < 0) throw new Error("нет голоса id 25")
  const voiceEnd = aText.indexOf("</voice>", voiceAt)
  const re = /<entry duration="([0-9.]+)"/gu
  re.lastIndex = voiceAt
  let sum = 0
  for (let n = 1; n <= 16; n += 1) {
    const m = re.exec(aText)
    if (m === null || m.index > voiceEnd) throw new Error(`у голоса 25 нет точки ${n}`)
    if (n < 16) {
      sum += Number(m[1])
      continue
    }
    const at = m.index + '<entry duration="'.length
    return aText.slice(0, at) + (15006 - sum).toFixed(3) + aText.slice(at + m[1]!.length)
  }
  throw new Error("недостижимо")
}

interface Progress { readonly phase: string; readonly serial: number | null; readonly attempt: number }
interface Exchange {
  readonly solo: string
  arrivedAt: number | null
  kind: "pending" | "levels" | "error" | null
  progress: Progress | null
}
interface Watch {
  readonly exchanges: Exchange[]
  consoleErrors: string[]
  resilientWarns: string[]
}
/** Набор голосов — отсортированные id через запятую (так его пишет след сервера). */
const normSolo = (aSolo: string): string => aSolo.split(",").filter((x) => x !== "").map(Number).sort((a, b) => a - b).join(",")

/** Страница с наблюдателями: ответы solo-levels (ход, serial), console.error и warn [resilient-request] по solo-levels. */
async function watchedPage(aBrowser: Browser, aSandbox: SandboxServer, aFixture: string, aWatch: Watch): Promise<Page> {
  return await openForest(aBrowser, aSandbox, aFixture, async (aPage) => {
    const byRequest = new Map<unknown, Exchange>()
    aPage.on("console", (aMsg) => {
      const line = aMsg.text()
      const source = aMsg.location().url ?? ""
      const ours = /solo-levels/u.test(line) || /solo-levels/u.test(source)
      if (aMsg.type() === "error" && ours) aWatch.consoleErrors.push(line.slice(0, 200))
      if (aMsg.type() === "warning" && /resilient-request/u.test(line) && /solo-levels/u.test(line)) aWatch.resilientWarns.push(line.slice(0, 200))
    })
    aPage.on("request", (aReq) => {
      if (!aReq.url().includes("/api/audio/solo-levels")) return
      const solo = normSolo(decodeURIComponent(/solo=([^&]*)/u.exec(aReq.url())?.[1] ?? ""))
      const exchange: Exchange = { solo, arrivedAt: null, kind: null, progress: null }
      aWatch.exchanges.push(exchange)
      byRequest.set(aReq, exchange)
    })
    aPage.on("response", async (aRes) => {
      const exchange = byRequest.get(aRes.request())
      if (exchange === undefined) return
      try {
        const body = (await aRes.json()) as { pending?: boolean; progress?: Progress }
        exchange.kind = !aRes.ok() ? "error" : body.pending === true ? "pending" : "levels"
        exchange.progress = body.progress ?? null
      } catch {
        exchange.kind = "error"
      }
      exchange.arrivedAt = Date.now()
    })
    aPage.on("requestfailed", (aReq) => {
      const exchange = byRequest.get(aReq)
      if (exchange === undefined) return
      exchange.kind = "error"
      exchange.arrivedAt = Date.now()
    })
  })
}

/** Строки следа «solo-levels рендер|чтение файл=<имя> solo=<ids> ms=N» этого файла — с отметки прогона. */
interface LevelsTrace { readonly renderMs: number | null; readonly readMs: number | null; readonly readEndAt: number | null }
async function levelsTrace(aSandbox: SandboxServer, aMark: number, aFile: string, aSolo: string): Promise<LevelsTrace> {
  const fresh = await aSandbox.uiDiagTrail.since(aMark)
  const text = fresh.subarray(0, fresh.lastIndexOf(0x0a) + 1).toString("utf8")
  let renderMs: number | null = null
  let readMs: number | null = null
  let readEndAt: number | null = null
  for (const line of text.split("\n")) {
    const m = / solo-levels (рендер|чтение) файл=(.+?) solo=(\S+) ms=(\d+)/u.exec(line)
    if (m === null || m[2] !== aFile || normSolo(m[3]!) !== aSolo) continue
    if (m[1] === "рендер") renderMs = Number(m[4])
    else {
      readMs = Number(m[4])
      readEndAt = Date.parse(line.slice(0, 24))
    }
  }
  return { renderMs, readMs, readEndAt }
}

/** Первое прибытие уровней набора. */
const levelsAt = (aWatch: Watch, aSolo: string): number | null =>
  aWatch.exchanges.find((e) => e.solo === aSolo && e.kind === "levels")?.arrivedAt ?? null

/** Включить партитуру секцией проекта, удалить кэш рендеров файла, отметить след. */
async function prepare(aBrowser: Browser, aSandbox: SandboxServer, aFixture: string): Promise<number> {
  const { projectId } = await firstOpen(aBrowser, aSandbox, aFixture)
  const status = await putSection(aSandbox, projectId, "overallGraphs", {
    wave: false, spectrum: false, waveHidden: false, spectrumHidden: false, graphs: { score: { folded: false, hidden: false } },
  })
  const del = await fetch(`${aSandbox.baseUrl}/api/audio/cache?source=${encodeURIComponent(aFixture)}`, { method: "DELETE" })
  info(`${basename(aFixture)}: партитура включена секцией (${status}); кэш файла удалён: ${del.status} ${await del.text()}`)
  return await aSandbox.uiDiagTrail.size()
}

/** Ждать уровней обоих слоёв; тишина (ни ответа, ни роста serial) дольше SILENCE_MS — конец ожидания. */
async function waitLevels(aPage: Page, aWatch: Watch, aLines: Set<string>): Promise<{ levels: string | null; silentMs: number | null; ms: number }> {
  const score = aPage.locator("[data-overall-score]")
  await score.waitFor({ timeout: 60_000 })
  const startedAt = Date.now()
  let firstAt: number | null = null
  let lastActivity = Date.now()
  let seenResponses = 0
  const lastSerial = new Map<string, number>()
  let levels: string | null = null
  while (Date.now() - startedAt < SAFETY_MS) {
    levels = await score.getAttribute("data-score-levels")
    if (levels === "pcm+others") return { levels, silentMs: null, ms: Date.now() - startedAt }
    if (firstAt === null && aWatch.exchanges.length > 0) {
      firstAt = Date.now()
      lastActivity = firstAt
    }
    const arrived = aWatch.exchanges.filter((e) => e.arrivedAt !== null)
    if (arrived.length > seenResponses) {
      seenResponses = arrived.length
      lastActivity = Date.now()
    }
    for (const e of arrived) {
      const serial = e.progress?.serial ?? null
      if (serial === null) continue
      const key = `${e.solo}|${e.progress!.attempt}`
      if (serial > (lastSerial.get(key) ?? -1)) {
        lastSerial.set(key, serial)
        lastActivity = Date.now()
      }
    }
    if (firstAt !== null && Date.now() - lastActivity > SILENCE_MS) return { levels, silentMs: Date.now() - lastActivity, ms: Date.now() - startedAt }
    const line = await aPage.evaluate(() => {
      const el = document.querySelector("[data-score-levels-wait]")
      return el === null ? null : (el.textContent ?? "").replace(/\s+/gu, " ").trim()
    })
    if (line !== null && !aLines.has(line)) {
      aLines.add(line)
      info(`+${((Date.now() - startedAt) / 1000).toFixed(1)} с строка: ${line}`)
    }
    await aPage.waitForTimeout(250)
  }
  return { levels, silentMs: null, ms: Date.now() - startedAt }
}

/** След чтения обоих наборов: ждать, пока сервер дочитает (и после провала [1] — ради предусловия). */
async function traceOfSets(aSandbox: SandboxServer, aMark: number, aFile: string, aSets: readonly string[], aMs: number): Promise<Map<string, LevelsTrace>> {
  const deadline = Date.now() + aMs
  const out = new Map<string, LevelsTrace>()
  for (;;) {
    for (const solo of aSets) out.set(solo, await levelsTrace(aSandbox, aMark, aFile, solo))
    if ([...out.values()].every((t) => t.readEndAt !== null) || Date.now() > deadline) return out
    await new Promise((aResolve) => setTimeout(aResolve, 1000))
  }
}

const seed = await readFile(await corpusGnauralPath())
const stretched = Buffer.from(stretch(seed.toString("latin1")), "latin1")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `score-levels-wait-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir, { "ForestMeditation.gnaural": stretched, [CONTROL]: seed }, ENGINE_THREADS)
const control = join(dirname(fixture), CONTROL)
info(`хост ${sandbox.host.id}, порт ${PORT}; растянутый ${basename(fixture)}, контроль ${CONTROL}`)
const browser = await chromium.launch({ headless: true })
try {
  // ── [4] контроль: нерастянутая копия ───────────────────────────────────────────────────────────
  {
    const mark = await prepare(browser, sandbox, control)
    const watch: Watch = { exchanges: [], consoleErrors: [], resilientWarns: [] }
    const page = await watchedPage(browser, sandbox, control, watch)
    const result = await waitLevels(page, watch, new Set())
    const sets = [...new Set(watch.exchanges.map((e) => e.solo))]
    const traces = await traceOfSets(sandbox, mark, CONTROL, sets, 30_000)
    const late = sets.map((solo) => {
      const at = levelsAt(watch, solo)
      const end = traces.get(solo)?.readEndAt ?? null
      return { solo, after: at !== null && end !== null ? at - end : null }
    })
    info(`контроль: кривые ${result.levels} за ${(result.ms / 1000).toFixed(1)} с; уровни после конца чтения: ${late.map((x) => `solo=${x.solo.slice(0, 12)} ${x.after ?? "-"} мс`).join(", ")}`)
    check("[4] контроль (нерастянутая копия): оба слоя получили уровни не позже P + 3 000 мс после конца чтения, без ошибок",
      result.levels === "pcm+others" && sets.length === 2 && late.every((x) => x.after !== null && x.after <= P + DELIVERY_MS) &&
        watch.consoleErrors.length === 0 && watch.resilientWarns.length === 0,
      `кривые=${result.levels}, наборов ${sets.length}, console.error ${watch.consoleErrors.length}, warn ${watch.resilientWarns.length}`)
    await page.close()
  }

  // ── [1]–[3] растянутый файл ────────────────────────────────────────────────────────────────────
  const mark = await prepare(browser, sandbox, fixture)
  const watch: Watch = { exchanges: [], consoleErrors: [], resilientWarns: [] }
  const lines = new Set<string>()
  const page = await watchedPage(browser, sandbox, fixture, watch)
  const result = await waitLevels(page, watch, lines)
  if (result.silentMs !== null) info(`тишина ${result.silentMs} мс (ни ответа, ни роста serial) — ожидание прекращено на ${(result.ms / 1000).toFixed(1)} с`)
  const sets = [...new Set(watch.exchanges.map((e) => e.solo))]
  // Сервер дорендеривает и без зрителя на старом коде: след нужен для предусловия и потолка — ждать его до SAFETY_MS.
  const traces = await traceOfSets(sandbox, mark, basename(fixture), sets, result.levels === "pcm+others" ? 30_000 : SAFETY_MS)
  for (const solo of sets) {
    const t = traces.get(solo)!
    info(`след solo=${solo.slice(0, 24)}: рендер ${t.renderMs ?? "-"} мс, чтение ${t.readMs ?? "-"} мс`)
  }

  // Предусловия: без них замок ничего не стережёт.
  const spans = sets.map((solo) => (traces.get(solo)!.renderMs ?? 0) + (traces.get(solo)!.readMs ?? 0))
  const maxRender = Math.max(0, ...sets.map((solo) => traces.get(solo)!.renderMs ?? 0))
  const maxSpan = Math.max(0, ...spans)
  check(`ПРЕДУСЛОВИЕ: максимум «рендер + чтение» по слоям > ${OLD_ATTEMPT_MS} мс и рендер > ${RENDER_STALL_MS} мс`,
    sets.length === 2 && maxSpan > OLD_ATTEMPT_MS && maxRender > RENDER_STALL_MS, `наборов ${sets.length}, «рендер + чтение» max ${maxSpan} мс, рендер max ${maxRender} мс`)

  const late = sets.map((solo) => {
    const at = levelsAt(watch, solo)
    const end = traces.get(solo)!.readEndAt
    return { solo, after: at !== null && end !== null ? at - end : null }
  })
  check("[1] оба слоя получили уровни; тишины дольше RENDER_STALL_MS + P + 3 000 мс не было; уровни набора — не позже P + 3 000 мс после конца его чтения (след)",
    result.levels === "pcm+others" && result.silentMs === null && sets.length === 2 && late.every((x) => x.after !== null && x.after <= P + DELIVERY_MS),
    `кривые=${result.levels} за ${(result.ms / 1000).toFixed(1)} с; ${late.map((x) => `solo=${x.solo.slice(0, 12)} +${x.after ?? "-"} мс`).join(", ")}`)
  check("[2] ни одного console.error и console.warn [resilient-request] по solo-levels",
    watch.consoleErrors.length === 0 && watch.resilientWarns.length === 0,
    `console.error ${watch.consoleErrors.length}${watch.consoleErrors.length > 0 ? ` («${watch.consoleErrors[0]}»)` : ""}, warn ${watch.resilientWarns.length}${watch.resilientWarns.length > 0 ? ` («${watch.resilientWarns[0]}»)` : ""}`)

  const withPercent = [...lines].filter((l) => /\d\s?%/u.test(l))
  let grew = 0
  let shrank = 0
  for (const solo of sets) {
    const prev = new Map<number, number>()
    for (const e of watch.exchanges) {
      if (e.solo !== solo || e.progress === null || e.progress.serial === null || e.progress.phase !== "rendering") continue
      const was = prev.get(e.progress.attempt)
      if (was !== undefined && e.progress.serial > was) grew += 1
      if (was !== undefined && e.progress.serial < was) shrank += 1
      prev.set(e.progress.attempt, e.progress.serial)
    }
  }
  check("[3] до уровней строка внизу партитуры показывала ход с процентом; serial в ответах рос в пределах попытки и не убывал",
    withPercent.length > 0 && grew > 0 && shrank === 0,
    `строк с процентом ${withPercent.length}${withPercent.length > 0 ? ` (первая «${withPercent[0]}»)` : ""}; роста serial ${grew}, убыли ${shrank}; ответов ${watch.exchanges.filter((e) => e.arrivedAt !== null).length}`)
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
  // Песочница — гигабайты WAV рендеров: убрать СВОЮ папку (полный путь, префикс проверен).
  if (sandboxDir.startsWith(join(tmpdir(), "mindwave-uitest", "score-levels-wait-"))) await rm(sandboxDir, { recursive: true, force: true }).catch(() => undefined)
}
finish("scenario-score-levels-wait", "4-часовое расписание: оба слоя партитуры получили уровни, ход виден строкой с процентом, ошибок по solo-levels нет; контроль на нерастянутой копии — уровни сразу после чтения")
