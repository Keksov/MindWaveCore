// ЗАМОК score-levels-wait SLW2.2 (F-0144; SLW-D9, D12–D17): ЗАСТОЙ РЕНДЕРА — единый диалог, автоповтор, «Остановить
// всё» / «Запустить снова» на НАСТОЯЩЕМ движке, замороженном по PID.
//
// Находка: рендер слоя партитуры мог встать навсегда, а пользователь не видел ничего. Исправление: сервер судит рендер по
// пульсу движка (serial стоит дольше RENDER_STALL_MS — застой: погасить и повторить, пока есть зритель), клиент показывает
// модальный диалог зависших рендеров в главном окне с PID и предметом, «Остановить всё» гасит и отмечает ключи
// «остановлено», «Запустить снова» снимает отметки.
//
// Подготовка: та же байтовая копия Forest, что у замка SLW2.1 (точка 16 голоса id 25 на 15 006 с), кэш файла удалён,
// партитура включена. Предусловие, красное громко: в расписании нет голоса-генератора (entry type="preparse": стадия
// generator не судится — заморозка в ней не дала бы застоя). Замораживается движок слоя PCM-клипов — строка следа
// «render процесс pid=… попытка=N вид=полный набор=solo:<PCM-голоса>» — через STALL_CHECK_MS после её появления
// (первая строка пульса к тому времени пришла: иначе сервер счёл бы процесс старым движком и не судил). Заморозку делает
// вспомогательный процесс под bun.exe хоста (freeze-pid.ts: NtSuspendProcess через bun:ffi — node его не умеет);
// замороженные PID записываются и при любом исходе снимаются в finally. Старый пропуск набора не знает: строка без
// «набор=» (красная копия) — замораживается каждый процесс рендера файла.
//
// Проход 1: [0] до заморозки диалога нет; [1] диалог «Рендер завис» не позже RENDER_STALL_MS + STALL_CHECK_MS + 3 000 мс
//   после заморозки, в строке — PID замороженного и предмет (файл), строка партитуры пишет «рендер завис»; Esc не
//   закрывает; [2] замороженный PID погашен, в следе «процесс pid=… попытка=2» с новым PID; [3] попытка 2 не заморожена
//   — уровни пришли, диалог закрылся сам.
// Проход 2 (кэш файла удалён, сервер песочницы перезапущен — память уровней пуста): заморожены попытка 1 и попытка 2 →
//   [4] «Остановить всё» — процесса нет, заголовок «Остановлено», строка партитуры — «остановлено»; «Закрыть»; скрыть и
//   снова показать партитуру — запрос ушёл и вернулся 409 render-stopped со своим ключом, строки «процесс» по этому ключу
//   нет до «Запустить снова»; щелчок по «остановлено» — диалог снова; «Запустить снова» — диалог закрылся, уровни пришли.
//
// Хост — gnauralcity (HK_UITEST_HOST=gnauralcity), порт 3479. Запуск из MindWaveCore/uitest:
//   HK_UITEST_HOST=gnauralcity node src/scenario-render-stall.ts
import { execFileSync } from "node:child_process"
import { readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"

import { chromium, type Browser, type Page } from "playwright"

import { corpusGnauralPath } from "./corpus-seed.ts"
import { check, finish, info, say } from "./et-scenario-kit.ts"
import { viewKeyPrefix } from "./hosts.ts"
import { PCM_TYPE_INDEX, firstOpen, forestSandbox, openForest, putSection, restartForest } from "./pcm-clip-kit.ts"
import type { SandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

/** Порог застоя сервера и шаг его проверки (render-pass.ts: RENDER_STALL_MS, STALL_CHECK_MS). */
const RENDER_STALL_MS = 10_000
const STALL_CHECK_MS = 1_000
/** Срок доставки (RETRY_TIMEOUT_MS клиента, как в SLW2.1). */
const DELIVERY_MS = 3_000
/** P — шаг опроса уровней: строка партитуры берёт застой из ответа опроса, диалог — из события. */
const P = 1_000
const DIALOG_MS = RENDER_STALL_MS + STALL_CHECK_MS + DELIVERY_MS
/** Страховка прогона (не порог качества). */
const LEVELS_SAFETY_MS = 600_000

const PORT = uitestPort(3479)
if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const FREEZE = fileURLToPath(new URL("./freeze-pid.ts", import.meta.url))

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

const seed = await readFile(await corpusGnauralPath())
const stretchedText = stretch(seed.toString("latin1"))
// Предусловие — до песочницы: генератор в расписании сделал бы замок пустым.
const generators = (stretchedText.match(/<entry\b[^>]*\btype="preparse"/giu) ?? []).length
if (generators !== 0) {
  check("ПРЕДУСЛОВИЕ: в расписании нет голоса-генератора (entry type=\"preparse\")", false, `найдено ${generators}`)
  finish("scenario-render-stall", "")
}
check("ПРЕДУСЛОВИЕ: в расписании нет голоса-генератора (entry type=\"preparse\")", true)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `render-stall-${Date.now()}-${process.pid}`)
let { sandbox, fixture } = await forestSandbox(PORT, sandboxDir, { "ForestMeditation.gnaural": Buffer.from(stretchedText, "latin1") })
const FILE = basename(fixture)
info(`хост ${sandbox.host.id}, порт ${PORT}, файл ${FILE}`)

// ── заморозка ──────────────────────────────────────────────────────────────────────────────────
const frozen = new Set<number>()
const freeze = (aPid: number, aAction: "suspend" | "resume"): string => {
  try {
    return execFileSync(sandbox.host.bunExe, [FREEZE, aAction, String(aPid)], { encoding: "utf8" }).trim()
  } catch (error) {
    return `ошибка: ${String((error as { stdout?: string }).stdout ?? error).trim()}`
  }
}
const alive = (aPid: number): boolean => {
  try {
    process.kill(aPid, 0)
    return true
  } catch {
    return false
  }
}
const waitGone = async (aPid: number, aMs: number): Promise<boolean> => {
  const deadline = Date.now() + aMs
  while (alive(aPid) && Date.now() < deadline) await new Promise((aResolve) => setTimeout(aResolve, 200))
  return !alive(aPid)
}

// ── след: свой курсор с отметки, только завершённые строки ───────────────────────────────────────
interface Spawn { readonly at: number; readonly pid: number; readonly attempt: number | null; readonly set: string | null; readonly key: string | null }
const spawns: Spawn[] = []
let traceMark = 0
const pollTrace = async (): Promise<void> => {
  const fresh = await sandbox.uiDiagTrail.since(traceMark)
  const end = fresh.lastIndexOf(0x0a) + 1
  if (end === 0) return
  traceMark += end
  for (const line of fresh.subarray(0, end).toString("utf8").split("\n")) {
    const m = /render процесс pid=(\d+)(?: попытка=(\d+))?(?: вид=\S+)?(?: набор=(\S+))?(?: ключ=(\S+))?.* файл=(.+?)\s*$/u.exec(line)
    if (m === null || m[5] !== FILE) continue
    const spawn: Spawn = { at: Date.now(), pid: Number(m[1]), attempt: m[2] === undefined ? null : Number(m[2]), set: m[3] ?? null, key: m[4] ?? null }
    spawns.push(spawn)
    info(`след: процесс pid=${spawn.pid} попытка=${spawn.attempt ?? "?"} набор=${(spawn.set ?? "?").slice(0, 20)}`)
  }
}

// ── страница ───────────────────────────────────────────────────────────────────────────────────
interface Exchange { readonly solo: string; readonly at: number; status: number | null; code: string | null; key: string | null }
const exchanges: Exchange[] = []
const normSolo = (aSolo: string): string => aSolo.split(",").filter((x) => x !== "").map(Number).sort((a, b) => a - b).join(",")
const openPage = async (aBrowser: Browser): Promise<Page> =>
  await openForest(aBrowser, sandbox, fixture, async (aPage) => {
    const prefix = viewKeyPrefix()
    await aPage.addInitScript((aKey) => { localStorage.setItem(aKey, "true") }, `${prefix}lane-hidden-toolbar-dropdown`)
    const byRequest = new Map<unknown, Exchange>()
    aPage.on("request", (aReq) => {
      if (!aReq.url().includes("/api/audio/solo-levels")) return
      const exchange: Exchange = { solo: normSolo(decodeURIComponent(/solo=([^&]*)/u.exec(aReq.url())?.[1] ?? "")), at: Date.now(), status: null, code: null, key: null }
      exchanges.push(exchange)
      byRequest.set(aReq, exchange)
    })
    aPage.on("response", async (aRes) => {
      const exchange = byRequest.get(aRes.request())
      if (exchange === undefined) return
      exchange.status = aRes.status()
      try {
        const body = (await aRes.json()) as { code?: string; key?: string }
        exchange.code = body.code ?? null
        exchange.key = body.key ?? null
      } catch {
        // тело не JSON — статуса достаточно
      }
    })
  })

const DIALOG = "[data-render-stall-mode]"
interface DialogView { readonly mode: string; readonly title: string; readonly rows: readonly { readonly pid: string; readonly state: string; readonly text: string }[] }
const dialogView = async (aPage: Page): Promise<DialogView | null> =>
  await aPage.evaluate(() => {
    const card = document.querySelector("[data-render-stall-mode]")
    if (card === null) return null
    return {
      mode: card.getAttribute("data-render-stall-mode") ?? "",
      title: (card.querySelector("[data-render-stall-title]")?.textContent ?? "").trim(),
      rows: [...card.querySelectorAll("[data-render-stall-row]")].map((aEl) => ({
        pid: aEl.getAttribute("data-render-stall-pid") ?? "",
        state: aEl.getAttribute("data-render-stall-state") ?? "",
        text: (aEl.textContent ?? "").replace(/\s+/gu, " ").trim(),
      })),
    }
  })
const waitDialog = async (aPage: Page, aOk: (aView: DialogView | null) => boolean, aMs: number, aOnTick?: () => Promise<void>): Promise<{ view: DialogView | null; ok: boolean }> => {
  const deadline = Date.now() + aMs
  for (;;) {
    await pollTrace()
    if (aOnTick !== undefined) await aOnTick()
    const view = await dialogView(aPage)
    if (aOk(view)) return { view, ok: true }
    if (Date.now() > deadline) return { view, ok: false }
    await aPage.waitForTimeout(150)
  }
}
const scoreLine = async (aPage: Page): Promise<{ text: string; kinds: string }> =>
  await aPage.evaluate(() => {
    const el = document.querySelector("[data-score-levels-wait]")
    const kinds = [...document.querySelectorAll("[data-score-levels-wait-layer]")].map((aEl) => `${aEl.getAttribute("data-score-levels-wait-layer")}:${aEl.getAttribute("data-score-levels-wait-kind")}`)
    return { text: el === null ? "" : (el.textContent ?? "").replace(/\s+/gu, " ").trim(), kinds: kinds.join(" ") }
  })
const waitScore = async (aPage: Page, aOk: (aLine: { text: string; kinds: string }) => boolean, aMs: number): Promise<{ text: string; kinds: string }> => {
  const deadline = Date.now() + aMs
  let line = await scoreLine(aPage)
  while (!aOk(line) && Date.now() < deadline) {
    await aPage.waitForTimeout(100)
    line = await scoreLine(aPage)
  }
  return line
}
const waitLevels = async (aPage: Page, aMs: number): Promise<string | null> => {
  const deadline = Date.now() + aMs
  let levels: string | null = null
  while (Date.now() < deadline) {
    await pollTrace()
    levels = await aPage.locator("[data-overall-score]").getAttribute("data-score-levels")
    if (levels === "pcm+others") return levels
    await aPage.waitForTimeout(500)
  }
  return levels
}

/** Процесс слоя PCM-клипов этого прохода; строка без «набор=» (старый пропуск) — тоже цель: замораживается всё. */
const isTarget = (aSpawn: Spawn, aPcmSet: string): boolean => aSpawn.set === null || aSpawn.set === aPcmSet
/** Заморозить цели, появившиеся после отметки и ещё не замороженные, — каждую через STALL_CHECK_MS после её строки. */
const freezeDue = async (aAfter: number, aPcmSet: string, aAttempt: number | null): Promise<void> => {
  for (const s of spawns) {
    if (s.at < aAfter || frozen.has(s.pid) || !isTarget(s, aPcmSet)) continue
    if (aAttempt !== null && s.attempt !== null && s.attempt !== aAttempt) continue
    if (Date.now() - s.at < STALL_CHECK_MS) continue
    frozen.add(s.pid)
    info(`ЗАМОРОЗКА pid=${s.pid} (попытка ${s.attempt ?? "?"}): ${freeze(s.pid, "suspend")}`)
  }
}
const firstTarget = async (aAfter: number, aPcmSet: string, aAttempt: number, aMs: number): Promise<Spawn | null> => {
  const deadline = Date.now() + aMs
  for (;;) {
    await pollTrace()
    const s = spawns.find((x) => x.at >= aAfter && isTarget(x, aPcmSet) && (x.attempt === null || x.attempt === aAttempt))
    if (s !== undefined) return s
    if (Date.now() > deadline) return null
    await new Promise((aResolve) => setTimeout(aResolve, 150))
  }
}

/** Включить партитуру секцией и удалить кэш рендеров файла. */
async function prepare(aBrowser: Browser): Promise<string> {
  const { projectId, voices } = await firstOpen(aBrowser, sandbox, fixture)
  const status = await putSection(sandbox, projectId, "overallGraphs", {
    wave: false, spectrum: false, waveHidden: false, spectrumHidden: false, graphs: { score: { folded: false, hidden: false } },
  })
  const del = await fetch(`${sandbox.baseUrl}/api/audio/cache?source=${encodeURIComponent(fixture)}`, { method: "DELETE" })
  const pcm = voices.filter((v) => v.typeIndex === PCM_TYPE_INDEX).map((v) => v.id).sort((a, b) => a - b).join(",")
  info(`партитура включена секцией (${status}); кэш файла удалён: ${del.status} ${await del.text()}; PCM-голоса: ${pcm}`)
  return `solo:${pcm}`
}

const browser = await chromium.launch({ headless: true })
try {
  // ════════ проход 1: застой → автоповтор → уровни ════════
  const pcmSet = await prepare(browser)
  traceMark = await sandbox.uiDiagTrail.size()
  let page = await openPage(browser)
  await page.locator("[data-overall-score]").waitFor({ timeout: 60_000 })
  const t1 = Date.now()
  const a1 = await firstTarget(t1, pcmSet, 1, 180_000)
  if (a1 === null) throw new Error("строки «render процесс» слоя PCM-клипов нет за 180 с")
  while (Date.now() - a1.at < STALL_CHECK_MS) await new Promise((aResolve) => setTimeout(aResolve, 50))
  await freezeDue(t1, pcmSet, 1)
  const frozenAt = Date.now()
  const before = await dialogView(page)
  check("[0] до заморозки диалога нет", before === null, before === null ? "" : `режим ${before.mode}`)
  // Красная копия: повторов нет, но каждый новый процесс файла тоже замораживается (проверка строже, ответ «диалога нет» от этого не зависит).
  const d1 = await waitDialog(page, (v) => v !== null && v.rows.some((r) => r.pid === String(a1.pid)), DIALOG_MS, async () => { if (a1.set === null) await freezeDue(t1, pcmSet, null) })
  const d1Ms = Date.now() - frozenAt
  const row1 = d1.view?.rows.find((r) => r.pid === String(a1.pid))
  check(`[1] модальный диалог «Рендер завис» открыт не позже ${DIALOG_MS} мс после заморозки, в строке — PID ${a1.pid} и предмет`,
    d1.ok && d1.view?.mode === "retrying" && /Рендер завис/u.test(d1.view.title) && row1 !== undefined && row1.text.includes(FILE.replace(/\.gnaural$/u, "")),
    `${d1.ok ? `через ${d1Ms} мс` : `за ${d1Ms} мс не открыт`}; заголовок «${d1.view?.title ?? "-"}»; строка «${(row1?.text ?? "-").slice(0, 160)}»`)
  if (!d1.ok) throw new Error("диалога нет — дальнейшие проверки прохода бессмысленны")
  const stallLine = await waitScore(page, (l) => /рендер завис/u.test(l.text), P + 2_000)
  check("[1] строка партитуры пишет «рендер завис»", /рендер завис/u.test(stallLine.text), `«${stallLine.text}»`)
  await page.keyboard.press("Escape")
  await page.waitForTimeout(700)
  check("[1] Esc диалог не закрыл", (await dialogView(page)) !== null)

  const a2 = await firstTarget(frozenAt, pcmSet, 2, 30_000)
  const gone1 = await waitGone(a1.pid, 10_000)
  if (gone1) frozen.delete(a1.pid)
  check("[2] замороженный PID погашен, в следе «процесс pid=… попытка=2» с новым PID",
    gone1 && a2 !== null && a2.pid !== a1.pid, `PID ${a1.pid} ${gone1 ? "погашен" : "ЖИВ"}; попытка 2: ${a2 === null ? "нет" : `pid=${a2.pid}`}`)
  const levels1 = await waitLevels(page, LEVELS_SAFETY_MS)
  const closed1 = await waitDialog(page, (v) => v === null, 10_000)
  check("[3] попытка 2 не заморожена — уровни пришли, диалог закрылся сам", levels1 === "pcm+others" && closed1.ok,
    `кривые ${levels1} за ${((Date.now() - frozenAt) / 1000).toFixed(1)} с после заморозки; диалог ${closed1.ok ? "закрыт" : `открыт (${closed1.view?.mode})`}`)
  await page.close()

  // ════════ проход 2: заморожены обе попытки → «Остановить всё» → «Закрыть» → повторный показ → «Запустить снова» ════════
  await fetch(`${sandbox.baseUrl}/api/audio/cache?source=${encodeURIComponent(fixture)}`, { method: "DELETE" })
  await sandbox.stop()
  ;({ sandbox, fixture } = await restartForest(PORT, sandboxDir))
  info("проход 2: кэш файла удалён, сервер песочницы перезапущен (память уровней пуста)")
  traceMark = await sandbox.uiDiagTrail.size()
  page = await openPage(browser)
  await page.locator("[data-overall-score]").waitFor({ timeout: 60_000 })
  const t2 = Date.now()
  const b1 = await firstTarget(t2, pcmSet, 1, 180_000)
  if (b1 === null) throw new Error("проход 2: строки «render процесс» слоя PCM-клипов нет за 180 с")
  while (Date.now() - b1.at < STALL_CHECK_MS) await new Promise((aResolve) => setTimeout(aResolve, 50))
  await freezeDue(t2, pcmSet, 1)
  const db = await waitDialog(page, (v) => v !== null && v.rows.some((r) => r.pid === String(b1.pid)), DIALOG_MS)
  const b2 = await firstTarget(t2, pcmSet, 2, 30_000)
  if (!db.ok || b2 === null) throw new Error(`проход 2: ${db.ok ? "нет попытки 2" : "диалога нет"}`)
  while (Date.now() - b2.at < STALL_CHECK_MS) await new Promise((aResolve) => setTimeout(aResolve, 50))
  await freezeDue(t2, pcmSet, 2)
  const stopAt = Date.now()
  await page.locator(`${DIALOG} [data-render-stall-action="stop-all"]`).click()
  const ds = await waitDialog(page, (v) => v !== null && v.mode === "stopped", 10_000)
  const gone2 = await waitGone(b2.pid, 10_000)
  if (gone2) frozen.delete(b2.pid)
  const stoppedLine = await waitScore(page, (l) => /stopped/u.test(l.kinds), P + 2_000)
  check("[4] «Остановить всё» — процесса нет, заголовок «Остановлено», строка партитуры — «остановлено»",
    gone2 && ds.ok && /Остановлено/u.test(ds.view?.title ?? "") && /stopped/u.test(stoppedLine.kinds) && /остановлено/u.test(stoppedLine.text),
    `PID ${b2.pid} ${gone2 ? "погашен" : "ЖИВ"}; заголовок «${ds.view?.title ?? "-"}»; строка «${stoppedLine.text}» (${stoppedLine.kinds})`)
  const key = b2.key ?? b1.key

  await page.locator(`${DIALOG} [data-render-stall-action="close"]`).click()
  const dc = await waitDialog(page, (v) => v === null, 5_000)
  check("[4] «Закрыть» — диалог убран", dc.ok)
  const sentFrom = exchanges.length
  await page.locator("[data-score-hide]").first().click()
  await page.locator("[data-overall-score]").waitFor({ state: "detached", timeout: 10_000 })
  await page.locator('button[aria-label="Скрытые полосы"]').first().click()
  await page.locator(".q-menu .q-item", { hasText: "Партитура" }).first().click()
  await page.locator("[data-overall-score]").waitFor({ timeout: 10_000 })
  const pcmSolo = pcmSet.slice("solo:".length)
  const refusalDeadline = Date.now() + 10_000
  let refusal: Exchange | undefined
  while (refusal === undefined && Date.now() < refusalDeadline) {
    refusal = exchanges.slice(sentFrom).find((e) => e.solo === pcmSolo && e.status !== null)
    if (refusal === undefined) await page.waitForTimeout(150)
  }
  check("[4] скрыть и снова показать партитуру — запрос ушёл и вернулся отказом render-stopped со своим ключом",
    refusal !== undefined && refusal.status === 409 && refusal.code === "render-stopped" && key !== null && basename(refusal.key ?? "") === key,
    refusal === undefined ? "запроса слоя нет" : `${refusal.status} ${refusal.code} ключ ${refusal.key === null ? "—" : basename(refusal.key)} (ожидался ${key})`)

  await page.locator('[data-score-levels-wait-kind="stopped"]').first().click()
  const dr = await waitDialog(page, (v) => v !== null, 5_000)
  check("[4] щелчок по «остановлено» — диалог снова", dr.ok && dr.view?.mode === "stopped", `режим ${dr.view?.mode ?? "-"}`)
  await pollTrace()
  const respawned = spawns.filter((s) => s.at > stopAt && s.key !== null && s.key === key)
  check("[4] после «Остановить всё» до «Запустить снова» строки «процесс» по этому ключу нет", respawned.length === 0, `строк ${respawned.length}`)
  await page.locator(`${DIALOG} [data-render-stall-action="restart-all"]`).click()
  const dz = await waitDialog(page, (v) => v === null, 10_000)
  const levels2 = await waitLevels(page, LEVELS_SAFETY_MS)
  check("[4] «Запустить снова» — диалог закрылся, уровни пришли", dz.ok && levels2 === "pcm+others", `диалог ${dz.ok ? "закрыт" : "открыт"}; кривые ${levels2}`)
  await page.close()
} catch (error) {
  check("сценарий дошёл до конца без исключения", false, String(error))
} finally {
  // Замороженные PID снимаются при любом исходе (разморозка; дерево гасит остановка песочницы).
  for (const pid of frozen) if (alive(pid)) info(`разморозка pid=${pid}: ${freeze(pid, "resume")}`)
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
  for (const pid of frozen) if (alive(pid)) info(`ВНИМАНИЕ: pid=${pid} жив после остановки песочницы`)
  if (sandboxDir.startsWith(join(tmpdir(), "mindwave-uitest", "render-stall-"))) await rm(sandboxDir, { recursive: true, force: true }).catch(() => undefined)
}
finish("scenario-render-stall", "замороженный движок слоя: диалог с PID за срок, автоповтор новым процессом и уровни; «Остановить всё» — процесса нет, «остановлено», отказ render-stopped без нового процесса; «Запустить снова» — уровни")
