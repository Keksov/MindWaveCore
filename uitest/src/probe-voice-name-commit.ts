// F-0027 / VNC1.1 (docs/voice-name-commit) — ДИАГНОСТИЧЕСКИЙ пробник, не замок (замок — VNC2.1).
//
// Жест находки: правка baseFreq → Enter → Ctrl+Z → Ctrl+Y (ждём ТОЛЬКО возврата значения в ячейке)
// → СРАЗУ набирать новое имя в «Название голоса». Через ~0.4 с поле молча откатывается к прежнему
// имени. Задача пробника — не доказать красноту, а СНЯТЬ СЛЕД и назвать:
//   (а) точную ветку buildModel, которая откатила модель (skip-BASE / markSaved / post-save BEHIND /
//       post-save REBASE / HELD / FULL REBUILD — по journalDiag-строкам, они включены бессрочно);
//   (б) перезагрузку, которая её принесла: наша post-save или ws audio_schedule_changed
//       (RESYNTH_DIAG выключен, поэтому атрибуция — по wall-clock-порядку сетевых событий:
//       POST /api/audio/editor/save → GET /api/audio/schedule → буква ветки, и отдельно ws-кадр);
//   (в) значения stepsMoved/cursorMoved на момент отката (ветка BEHIND печатает savedAtStep/lastStep/
//       savedAtCursor/cursor; REBASE означает «оба false»; для не-postSave веток — не применимо).
//
// Наблюдатели собраны по образцу probe-f0024-journal-lag.ts (T-52): консольные [journal]-строки
// клиента, сетевые события страницы, ws-кадры, срез server/var/ui-diag.log по офсету (только
// завершённые строки — память ui-diag-tail-partial-line). Перф-флаги клиента НЕ трогаются (JLR5.4:
// инструментовка искажает тайминги); journalDiag уже включён решением владельца 2026-08-13.
//
// Набор имени — ПО КЛАВИШАМ (Ctrl+A + буквы), как у человека: покадровый коммит (одна буква = один
// шаг журнала) — часть механизма находки. После каждой буквы значение поля перечитывается, после
// набора поле наблюдается ещё ~6 с — переходы значения пишутся с метками времени.
//
// Диагностика «Ctrl+Z не сработал» здесь НЕ ловится нарочно: песочница — свежие фикстуры, до
// границы шрама F-0035/QA-I15 (корпусной ForestMeditation) пробник не дотягивается по построению.
//
// Выходы: 0 — откат воспроизведён и след снят; 1 — НЕ воспроизведён (диагностировать нечего);
// 2 — отказ харнеса. Запуск: node src/probe-voice-name-commit.ts [--attempts=4] [--type-delay=35]
// [--headed]. Порт: MW_UITEST_PORT (по умолчанию 3394 — свой, F-0001). Раннер — node, не bun.
import { createWriteStream, existsSync } from "node:fs"
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer, serverDir } from "./sandbox.ts"

const PORT = Number(process.env.MW_UITEST_PORT ?? 3394)
const argNum = (aName: string, aDefault: number): number => {
  const raw = process.argv.find((aA) => aA.startsWith(`--${aName}=`))?.split("=")[1]
  return raw === undefined ? aDefault : Number(raw)
}
const ATTEMPTS = argNum("attempts", 4)
const TYPE_DELAY_MS = argNum("type-delay", 35)
const headed = process.argv.includes("--headed")

const uiDiagPath = join(serverDir, "var", "ui-diag.log")
const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)
const runDir = join(import.meta.dirname, "..", "artifacts", `voice-name-commit-${stamp}`)
await mkdir(runDir, { recursive: true })

const uiDiagOffset0 = await stat(uiDiagPath).then((aS) => aS.size, () => 0)
const sandbox = await startSandboxServer({ port: PORT })
const browser = await chromium.launch({ headless: !headed })

console.log(`фикстура: ${sandbox.fixturePaths[0]}`)
console.log(`режим: attempts=${ATTEMPTS} type-delay=${TYPE_DELAY_MS}мс`)
console.log(`артефакты: ${runDir}`)

// ---------- единый след с wall-clock-метками ------------------------------------------------------
const t0 = Date.now()
const trail: string[] = []
const note = (aLine: string, aEcho = true): void => {
  const line = `+${String(Date.now() - t0).padStart(6)}мс ${aLine}`
  trail.push(line)
  if (aEcho) console.log(`   ${line}`)
}

// buildModel-строки коллекционируются отдельно: они — ответ шага VNC1.1.
interface BuildModelEvt { readonly at: number; readonly text: string }
const buildModelEvts: BuildModelEvt[] = []

const wirePage = (aPage: Page): void => {
  aPage.on("console", (aM) => {
    const text = aM.text()
    if (text.includes("[journal]")) {
      // Полные строки — в след (тихо: их сотни); ветки buildModel — отдельно и громко.
      note(`client| ${text.slice(0, 400)}`, false)
      if (text.includes("buildModel:")) {
        buildModelEvts.push({ at: Date.now(), text })
        note(`>>> ${text.slice(text.indexOf("[journal]"), 400)}`)
      }
    } else if (aM.type() === "error" && !text.startsWith("Failed to load resource")) {
      note(`console.error| ${text.slice(0, 240)}`)
    }
  })
  aPage.on("pageerror", (aE) => note(`PAGEERROR ${String(aE).slice(0, 200)}`))
  aPage.on("request", (aReq) => {
    const url = aReq.url()
    if (url.includes("/api/audio/editor/save")) note("net| POST editor/save ушёл")
    else if (url.includes("/api/audio/schedule?")) note("net| GET schedule ушёл (перезагрузка)")
  })
  aPage.on("response", (aRes) => {
    const url = aRes.url()
    if (url.includes("/api/audio/editor/save")) note(`net| POST editor/save вернулся ${aRes.status()}`)
    else if (url.includes("/api/audio/schedule?")) note(`net| GET schedule вернулся ${aRes.status()}`)
  })
  aPage.on("websocket", (aWs) => {
    aWs.on("framereceived", (aFrame) => {
      const payload = typeof aFrame.payload === "string" ? aFrame.payload : ""
      if (payload.includes("audio_schedule_changed")) note("ws | audio_schedule_changed (файловый сторож сервера)")
    })
  })
}

/** Тугой опрос без пауз Playwright: окно гонки ~0.4 с, шаг 30 мс. */
const pollValue = async (
  aRead: () => Promise<string>,
  aMatches: (aV: string) => boolean,
  aTimeoutMs: number,
): Promise<string> => {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const value = await aRead()
    if (aMatches(value) || Date.now() >= deadline) return value
    await new Promise((aResolve) => setTimeout(aResolve, 30))
  }
}

interface AttemptResult {
  readonly attempt: number
  readonly origName: string
  readonly typedName: string
  /** Наблюдённые переходы значения поля после набора: [смещение мс от начала набора, значение]. */
  readonly transitions: [number, string][]
  readonly reverted: boolean
  readonly finalName: string
  readonly typingStartedAt: number
}
const attempts: AttemptResult[] = []

let exitCode = 1
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  // Редактор — плавающим окном (как в probe-track-editor-parity): таблице точек нужно место.
  await page.addInitScript(() => {
    localStorage.setItem("mindwave-panel-track-editor-mode", "floating")
    localStorage.setItem("mindwave-panel-track-editor-float", JSON.stringify({ x: 20, y: 200, w: 820, h: 780 }))
  })
  wirePage(page)
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await preloadFixture(page, fixture)
  await page.waitForTimeout(1500)

  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 10_000 })
  const view = page.locator(".track-editor-view")
  await view.waitFor({ timeout: 10_000 })
  const firstBody = view.locator(".track-editor-view__voice-body").first()
  if (!(await firstBody.isVisible().catch(() => false))) {
    await view.locator(".q-expansion-item").first().locator(".q-item").first().click()
    await page.waitForTimeout(400)
  }
  await firstBody.waitFor({ timeout: 5000 })
  const nameInput = firstBody.locator("input").first()
  const baseCell = view.locator('td[data-step-field="baseFreq"][data-step-row] input').first()
  await baseCell.waitFor({ timeout: 10_000 })

  for (let attempt = 1; attempt <= ATTEMPTS && exitCode !== 0; attempt += 1) {
    // Покой перед попыткой: все хвосты записи/перезагрузок предыдущего цикла должны приземлиться.
    await page.waitForTimeout(3000)
    const origName = await nameInput.inputValue()
    const originalBase = await baseCell.inputValue()
    const editedBase = String(Number(originalBase) + attempt)
    const typedName = `probe renamed ${attempt}`
    note(`=== попытка ${attempt}/${ATTEMPTS}: имя «${origName}», baseFreq ${originalBase} -> ${editedBase}`)

    // 1. Правка ячейки + Enter.
    await baseCell.fill(editedBase)
    await baseCell.press("Enter")
    await pollValue(() => baseCell.inputValue(), (aV) => aV === editedBase, 6000)
    note("правка ячейки применилась")

    // 2. Ctrl+Z / Ctrl+Y с фокусом в поле имени (как в repro находки), ждём ТОЛЬКО значения ячейки.
    await nameInput.click()
    await page.keyboard.press("Control+z")
    const afterUndo = await pollValue(() => baseCell.inputValue(), (aV) => aV === originalBase, 6000)
    note(`Ctrl+Z: ячейка ${afterUndo === originalBase ? "вернулась" : `НЕ вернулась (${afterUndo})`}`)
    await page.keyboard.press("Control+y")
    const afterRedo = await pollValue(() => baseCell.inputValue(), (aV) => aV === editedBase, 6000)
    note(`Ctrl+Y: ячейка ${afterRedo === editedBase ? "вернулась к правке" : `НЕ вернулась (${afterRedo})`}`)

    // 3. СРАЗУ — набор имени по клавишам (Ctrl+A заменяет текст первой же буквой).
    const typingStartedAt = Date.now()
    note(`набор «${typedName}» начат (окно гонки)`)
    await page.keyboard.press("Control+a")
    const transitions: [number, string][] = []
    let lastSeen = ""
    for (const ch of typedName) {
      await page.keyboard.press(ch === " " ? "Space" : ch, { delay: TYPE_DELAY_MS })
      const now = await nameInput.inputValue()
      if (now !== lastSeen) {
        transitions.push([Date.now() - typingStartedAt, now])
        lastSeen = now
      }
    }
    note(`набор закончен за ${Date.now() - typingStartedAt}мс, поле: «${lastSeen}»`)

    // 4. Наблюдение ~6 с: каждый переход значения — в след.
    const watchDeadline = Date.now() + 6000
    while (Date.now() < watchDeadline) {
      const now = await nameInput.inputValue()
      if (now !== lastSeen) {
        transitions.push([Date.now() - typingStartedAt, now])
        note(`ПЕРЕХОД поля: «${lastSeen}» -> «${now}» (+${Date.now() - typingStartedAt}мс от начала набора)`)
        lastSeen = now
      }
      await new Promise((aResolve) => setTimeout(aResolve, 50))
    }
    const finalName = lastSeen
    const reverted = finalName !== typedName
    attempts.push({ attempt, origName, typedName, transitions, reverted, finalName, typingStartedAt })
    note(`итог попытки ${attempt}: поле «${finalName}» — ${reverted ? "ОТКАТ ВОСПРОИЗВЕДЁН" : "имя доехало"}`)
    if (reverted) exitCode = 0
  }
} catch (error) {
  console.error(`ПРОБНИК СЛОМАЛСЯ (отказ харнеса, не «не воспроизвелось»): ${String(error)}`)
  exitCode = 2
} finally {
  // Хвост клиентского следа догоняет ui-diag.log с дебаунсом 250 мс — даём ему приземлиться.
  await new Promise((aResolve) => setTimeout(aResolve, 1500))
  await browser.close().catch(() => undefined)
  await copyFile(sandbox.serverLogPath, join(runDir, "server.log")).catch(() => undefined)
  await sandbox.stop()
}

// Срез ui-diag.log: только завершённые строки (память ui-diag-tail-partial-line).
if (existsSync(uiDiagPath)) {
  const buf = await readFile(uiDiagPath).catch(() => null)
  if (buf !== null) {
    const from = uiDiagOffset0 <= buf.byteLength ? uiDiagOffset0 : 0
    const slice = buf.subarray(from)
    const lastNl = slice.lastIndexOf(0x0a)
    if (lastNl >= 0) await writeFile(join(runDir, "ui-diag.slice.log"), slice.subarray(0, lastNl + 1))
  }
}

// ---------- сводка: ветки buildModel вокруг каждого отката ---------------------------------------
const lines: string[] = []
lines.push("\n===== СВОДКА VNC1.1 =====")
for (const a of attempts) {
  lines.push(`\nпопытка ${a.attempt}: «${a.origName}» -> набрано «${a.typedName}» -> итог «${a.finalName}»` +
    ` — ${a.reverted ? "ОТКАТ" : "доехало"}`)
  for (const [ms, v] of a.transitions) lines.push(`  +${String(ms).padStart(5)}мс поле=«${v}»`)
  const windowFrom = a.typingStartedAt - 1500
  const near = buildModelEvts.filter((aE) => aE.at >= windowFrom && aE.at <= a.typingStartedAt + 8000)
  lines.push(near.length === 0
    ? "  (ни одной ветки buildModel в окне попытки)"
    : "  ветки buildModel в окне попытки (началo набора = 0):")
  for (const evt of near) {
    lines.push(`  ${String(evt.at - a.typingStartedAt).padStart(6)}мс ${evt.text.slice(evt.text.indexOf("buildModel:"), 400)}`)
  }
}
const summary = lines.join("\n")
console.log(summary)
await writeFile(join(runDir, "trail.log"), `${trail.join("\n")}\n`)
await writeFile(join(runDir, "summary.md"), `${summary}\n`)
await writeFile(join(runDir, "summary.json"), JSON.stringify({ attempts, exitCode }, null, 2))

console.log(`\nprobe-voice-name-commit: ${exitCode === 0 ? "откат воспроизведён, след снят (exit 0)"
  : exitCode === 1 ? "НЕ воспроизведено (exit 1)" : "ОТКАЗ ХАРНЕСА (exit 2)"}`)
process.exit(exitCode)
