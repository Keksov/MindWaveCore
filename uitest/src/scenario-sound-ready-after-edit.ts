// Замок цены F-0032 (wav-splice-assembly SA1.1, гвард QA-I03): после правки звук следующего
// открытия должен быть готов ЗА СЕКУНДЫ, а не за десятки секунд.
//
// Сценарий владельца (след 2026-08-19): правка точки → экран перестал меняться → выход через 17 с →
// вход → «wav ОТРЕНДЕРЕН ЗАНОВО ms=6591». Каждая правка обесценивает готовый WAV КАЖДОГО набора
// «соло» (у владельца их 2-3), и каждый пере-синтезируется целиком по 6-12 с — суммарно 13-35 с,
// молча. При этом изменившийся хвост звука УЖЕ синтезирован для заплатки графика и лежит в кэше
// кусков — полный WAV можно собрать из прошлого файла и куска дисковым копированием (~1-2 с).
//
// МЕРА: время от ПОСЛЕДНЕЙ успешной заплатки графика («patch solo=… ranges=…») до того, как ВСЕ
// наборы «соло» этой правки дойдут в следе до «background render … состояние=ГОТОВ». Именно ГОТОВ
// означает «звук текущего состояния в кэше, переживёт выход» (TW5.1) — только после него выходить
// из программы безопасно. Отсчёт от заплатки, а не от Enter: синтез куска и обновление графика —
// одна и та же работа до и после починки (её видно на экране, человек ждёт её в любом случае), и
// отсчёт от Enter растворял в ней предмет замка — МОЛЧАЛИВЫЙ хвост подготовки, который начинается,
// когда экран уже успокоился. Время от Enter печатается для контекста, но не утверждается.
//
// ПОРОГ: 5 с. Происхождение числа — ЗАМЕРОМ на этой копии корпусной дорожки (2026-08-19, правка
// точки 0:26 из 38, изменённый интервал 41909504+24240896): до починки SA2.2 хвост = 7.0 с (полный
// пере-синтез: mix ms=5907 + solo=0 ms=3942 после затишья 1.5 с), после = 3.2 с (затишье 1.5 с +
// «wav СОБРАН…» ms=142/503). Совпадает с оценкой SA-D6 (~3-4 с); 5 с отделяет сборку от
// пере-синтеза с запасом ~1.8 с в обе стороны.
//
// КОНТРОЛЬ ВНУТРИ: наборов «соло» ≥ 2 — иначе замок меряет не случай владельца (у него 2-3 набора:
// общий микс, все голоса, подмножество; правка обесценивает WAV каждого). На свежей песочнице
// общие графики оба идут mix-ом, поэтому второй набор сценарий создаёт сам: включает у первой
// дорожки подграфик «Волна» (чип в подформе вида, жест как в T-38) — её lane.voiceIds становится
// отдельным набором «соло». Малая фикстура порога не увидит — там и полный синтез мгновенный,
// поэтому копия КОРПУСНОЙ дорожки (25 минут, 31 голос). Копия, а не сам корпус: правка в корпусе
// пережила бы сценарий (откат делает только corpus-runner).
//
// Запуск: node src/scenario-sound-ready-after-edit.ts [--headed]
import { copyFile, mkdir, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { serverDir, startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3385)
const LOG_PATH = join(serverDir, "var", "ui-diag.log")
const READY_THRESHOLD_MS = 5000

const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))
const stamp = (): string => new Date().toISOString().slice(11, 23)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

// Копия корпусной дорожки (см. шапку).
const bigDir = join(tmpdir(), "mindwave-uitest", `sound-ready-${Date.now()}-${process.pid}`)
await mkdir(join(bigDir, "files"), { recursive: true })
await copyFile(
  join(import.meta.dirname, "..", "corpus", "forest", "files", "ForestMeditation", "ForestMeditation.gnaural"),
  join(bigDir, "files", "ForestMeditation.gnaural"),
)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: bigDir, copyFixtures: false })
const fixture = sandbox.fixturePaths[0]!

/**
 * Строки следа, появившиеся после прошлой отметки (образец probe-spectrum-restart-cache), но
 * ТОЛЬКО ЗАВЕРШЁННЫЕ: чтение наперегонки с дозаписью отдаёт последнюю строку обрезанной, прежний
 * счёт помечал её прочитанной, и дописанный остаток терялся навсегда — так в этом замке пропадали
 * строки заплаток, приходящие пачкой в момент самой активной записи следа.
 */
let logMark = 0
const takeTrail = async (): Promise<string[]> => {
  const text = await readFile(LOG_PATH, "utf8").catch(() => "")
  const lines = text.slice(0, text.lastIndexOf("\n") + 1).split("\n")
  lines.pop() // пустой хвост после завершающего \n
  if (lines.length < logMark) logMark = 0 // след начали заново (uiDiagReset)
  const fresh = lines.slice(logMark)
  logMark = lines.length
  return fresh
}

/** Ждать, пока след затихнет: рендеры открытия закончились. */
const waitQuiet = async (aQuietMs = 8000, aMaxMs = 300_000): Promise<void> => {
  const deadline = Date.now() + aMaxMs
  let lastActivity = Date.now()
  while (Date.now() < deadline) {
    const fresh = (await takeTrail()).filter((aLine) =>
      /source acquire|acquireMs|chunk |patch solo|background render|wav (взят|ОТРЕНДЕРЕН|дождался|СОБРАН)/u.test(aLine))
    if (fresh.length > 0) lastActivity = Date.now()
    else if (Date.now() - lastActivity >= aQuietMs) return
    await sleep(500)
  }
}

const BG_LINE = /^(\S+) server \| background render solo=(\S+) ms=\d+ состояние=(ГОТОВ|УСТАРЕЛ)/u
const PATCH_LINE = /^(\S+) server \| patch solo=\S+ ms=\d+ ranges=/u
// Страховка от ХОЛОСТОГО прогона: если правка неслышима (замьюченный голос — mute живёт в проекте,
// PR2.4), кэш законно отдаёт готовый WAV мгновенно, и порог хвоста проходит САМ СОБОЙ, ничего не
// измерив. Замок обязан видеть, что звук хоть одного набора действительно готовился.
const WORK_LINE = /wav (СОБРАН из прошлого WAV|ОТРЕНДЕРЕН ЗАНОВО)/u

const browser = await chromium.launch({ headless: !headed })
try {
  await takeTrail() // отметка: прошлые строки к делу не относятся
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })

  console.log(`${stamp()} === 1. Открываем копию корпусной дорожки и ждём конца рендеров открытия ===`)
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await waitQuiet()
  console.log(`${stamp()}   открытие отрендерилось, след затих`)

  console.log(`${stamp()} === 1б. Включаем у первой дорожки подграфик «Волна» — второй набор «соло» ===`)
  // Идемпотентно (образец T-38): на корпусе состояние вида переживает прогоны, и слепой клик по уже
  // включённому чипу ВЫКЛЮЧИЛ бы его. Признак активности — bg-primary, как меряет T-38.
  const waveChip = page.locator(".lane-view__menu .lane-view__chip").filter({ hasText: /^Волна$/u }).first()
  const chipOn = async (): Promise<boolean> => ((await waveChip.getAttribute("class")) ?? "").includes("bg-primary")
  await page.locator(".tracks-panel__gtrack-header .lane-view__caret").first().click({ timeout: 25_000 })
  await page.locator(".lane-view__menu").waitFor({ timeout: 10_000 })
  const waveChipWasOn = await chipOn()
  if (!waveChipWasOn) await waveChip.click()
  await page.keyboard.press("Escape")
  await waitQuiet() // рендер соло-набора дорожки — тоже полный, дождаться до правки
  console.log(`${stamp()}   волна дорожки отрендерилась, след затих (чип был ${waveChipWasOn ? "уже включён" : "выключен"})`)

  console.log(`${stamp()} === 2. Правим точку в СЕРЕДИНЕ дорожки и меряем время до ГОТОВ всех наборов ===`)
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 25_000 })
  // Точка на ~70% длины, как у владельца (его правки — 697 с и 766 с из 1494 с). Правка ПЕРВОЙ
  // точки (0:0) обесценивает звук с нулевого кадра: кусок заплатки = весь файл, его синтез съедает
  // всю экономию, и мера перестаёт отличать сборку от пере-синтеза. Ровно на неизменившемся начале
  // сборка и выигрывает (SA-D1). Последняя точка не годится тоже — QA-I01 (зеркало, no-op).
  await page.locator('td[data-step-field="baseFreq"][data-step-row^="0:"] input').first()
    .waitFor({ timeout: 25_000 })
  const rows = await page.locator('td[data-step-field="baseFreq"][data-step-row^="0:"]').count()
  const editRow = Math.min(Math.floor(rows * 0.7), rows - 2)
  console.log(`${stamp()}   строк у голоса 0: ${rows}, правим 0:${editRow}`)
  const cell = page.locator(`td[data-step-field="baseFreq"][data-step-row="0:${editRow}"] input`).first()
  await cell.waitFor({ timeout: 25_000 })
  const was = await cell.inputValue()
  await cell.fill(String(Math.round((Number(was) + 19) * 1000) / 1000))
  await cell.press("Enter")
  const editAt = Date.now()
  console.log(`${stamp()}   правка зафиксирована (${was} → +19)`)

  // Наборы «соло» этой правки — те, что след объявил участниками: каждая строка
  // «background render solo=X состояние=…» — завершившийся круг подготовки набора X.
  // Ждём, пока (а) хоть один набор объявился, (б) у КАЖДОГО объявившегося последнее
  // состояние — ГОТОВ, (в) после этого след молчит ≥ 6 с (наборы стартуют не разом:
  // затишье 1.5 с у каждого своё, и поздний участник не должен ускользнуть от меры).
  const lastState = new Map<string, { state: string; atMs: number }>()
  let lastPatchAtMs: number | null = null
  let readyAtMs: number | null = null
  let workLines = 0
  const deadline = Date.now() + 300_000
  let lastLineAt = Date.now()
  while (Date.now() < deadline) {
    let sawNew = false
    for (const line of await takeTrail()) {
      if (WORK_LINE.test(line)) workLines += 1
      const patch = PATCH_LINE.exec(line.trim())
      if (patch !== null) {
        sawNew = true
        lastPatchAtMs = Math.max(lastPatchAtMs ?? 0, Date.parse(patch[1]!))
        continue
      }
      const match = BG_LINE.exec(line.trim())
      if (match === null) continue
      sawNew = true
      const atMs = Date.parse(match[1]!)
      lastState.set(match[2]!, { state: match[3]!, atMs })
      console.log(`${stamp()}   след: solo=${match[2]} состояние=${match[3]} (+${((atMs - editAt) / 1000).toFixed(1)} с от правки)`)
    }
    if (sawNew) lastLineAt = Date.now()
    const states = [...lastState.values()]
    if (states.length > 0 && states.every((aEach) => aEach.state === "ГОТОВ")) {
      readyAtMs = Math.max(...states.map((aEach) => aEach.atMs))
      if (Date.now() - lastLineAt >= 6000) break // все ГОТОВ и след молчит — поздних участников нет
    } else {
      readyAtMs = null
    }
    await sleep(250)
  }

  // Корпусное правило (AGENTS.md п.4, урок T-35/T-38): вид дорожки — СЕКЦИЯ ПРОЕКТА, и откат
  // корпуса её не возвращает. Чип «Волна» возвращается КАК НАЙДЕН — только если 1б его включал.
  if (!waveChipWasOn) {
    await page.locator(".tracks-panel__gtrack-header .lane-view__caret").first().click({ timeout: 25_000 })
    await page.locator(".lane-view__menu").waitFor({ timeout: 10_000 })
    if (await chipOn()) await waveChip.click()
    await page.keyboard.press("Escape")
    await sleep(1500) // секция проекта пишется дебаунсом — дать записи уйти до закрытия
  }

  const sets = [...lastState.keys()]
  console.log(`\n${stamp()} === ОТВЕТ ===`)
  console.log(`  наборов «соло» участвовало: ${sets.length} (${sets.join("; ") || "ни одного"})`)
  if (readyAtMs !== null) {
    console.log(`  от правки (Enter) до ГОТОВ всех наборов: ${((readyAtMs - editAt) / 1000).toFixed(1)} с (контекст, не утверждается)`)
  }
  const tailMs = readyAtMs === null || lastPatchAtMs === null ? null : readyAtMs - lastPatchAtMs
  console.log(`  молчаливый хвост подготовки (от последней заплатки до ГОТОВ всех): ${tailMs === null ? "НЕ ИЗМЕРЕН" : `${(tailMs / 1000).toFixed(1)} с`}`)

  // --- Замок SA1.1 -------------------------------------------------------------------------------
  check(
    "наборов «соло» у правки ≥ 2 (иначе замок меряет не случай владельца)",
    sets.length >= 2,
    `наборов: ${sets.length}`,
  )
  check(
    "правка прошла путём заплатки (случай владельца; без неё хвост мерить не от чего)",
    lastPatchAtMs !== null,
    lastPatchAtMs === null ? "ни одной строки «patch solo=… ranges=…» в следе" : "",
  )
  check(
    "звук хоть одного набора ДЕЙСТВИТЕЛЬНО готовился (сборка или синтез), а не взят из кэша",
    workLines > 0,
    workLines > 0
      ? `строк работы: ${workLines}`
      : "все наборы ответили из кэша — правка неслышима (замьюченный голос?), порог прошёл бы сам собой",
  )
  check(
    `звук всех наборов ГОТОВ не позже ${READY_THRESHOLD_MS / 1000} с после последней заплатки (F-0032)`,
    tailMs !== null && tailMs <= READY_THRESHOLD_MS,
    tailMs === null
      ? "подготовка не дошла до ГОТОВ за 300 с"
      : tailMs <= READY_THRESHOLD_MS
        ? `хвост ${(tailMs / 1000).toFixed(1)} с`
        : `хвост ${(tailMs / 1000).toFixed(1)} с — полный пере-синтез вместо сборки из прошлого WAV + куска`,
  )
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}

console.log(failures === 0 ? "scenario-sound-ready-after-edit: OK" : `scenario-sound-ready-after-edit: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
