// Регрессионный замок находки F-0027 (фича voice-name-commit, шаг VNC2.1).
//
// Находка: имя голоса, набранное сразу после Ctrl+Z/Ctrl+Y, через ~0.4 с молча откатывается.
// Диагноз VNC1.1/VNC1.2 (пробник probe-voice-name-commit.ts): откат приносит НАША post-save
// перезагрузка веткой «post-save REBASE» — patchGnauralXml не записывает voice-level поля
// (<description>, mono) в файл, поэтому дамп нашей же записи несёт старое имя, и модель,
// перестроенная по дампу, молча его воскрешает. Покадровый коммит поля (шаг журнала на каждую
// букву) — самостоятельное нарушение QA-I12, чинится той же фичей (требование владельца 2).
//
// VNC-D4: замок написан ДО починки и обязан быть КРАСНЫМ на сегодняшней сборке — красным ПО ДЕЛУ:
// в отчёте видно прежнее имя вместо набранного. Синхронизация — по УСЛОВИЯМ (урок F-0001), без
// фиксированных пауз в жестах: раунды записи/перезагрузки отслеживаются СЕТЬЮ (POST
// /api/audio/editor/save -> GET /api/audio/schedule -> ws audio_schedule_changed -> GET schedule),
// а не диаг-флагами — [journal]-след, если включён, идёт только в ДЕТАЛЬ отчёта (имя ветки).
//
// Проверки:
//   A. КОНТРОЛЬ: переименование в покое доезжает (поле + заголовок панели) — зелёный и сегодня;
//      он же доказывает, что харнес жив и красный [C] — по делу, а не по поломке стенда.
//   B. QA-I12: набор в поле имени БЕЗ Enter/blur не порождает шагов журнала; Enter даёт РОВНО
//      ОДИН шаг (QA-I04). Сегодня КРАСНЫЙ: одна буква = один шаг.
//   C. ГОНКА F-0027 (QA-I37): правка baseFreq -> Enter -> Ctrl+Z -> Ctrl+Y (ждём ТОЛЬКО значения
//      ячейки) -> НЕМЕДЛЕННО имя -> Enter -> оба раунда перезагрузок -> имя обязано удержаться
//      в поле и заголовке. Сегодня КРАСНЫЙ: возвращается прежнее имя.
//      Фиксация имени здесь — ОДНИМ вводом (fill+Enter): режим single VNC1.2 доказал, что и одна
//      фиксация откатывается, а окно жеста при этом не зависит от скорости набора — детерминизм
//      важнее пантомимы (по клавишам набирает проверка B).
//
// Шрам F-0035/QA-I15 замок не задевает: песочница — свежие фикстуры, отменяется СВОЯ правка.
// Запуск: node src/scenario-voice-name-commit.ts [--headed]   (раннер node, не bun)
// Порт: HK_UITEST_PORT (по умолчанию 3395 — свой, F-0001; 3393/3394 заняты T-52/T-53).
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { projectDirFor } from "./project-dir.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const PORT = uitestPort(3395)
const headed = process.argv.includes("--headed")

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

// ---------- наблюдатели: сеть и ws — ОСНОВА синхронизации; [journal] — только деталь отчёта -------
interface Evt { readonly at: number; readonly kind: "save" | "schedule" | "ws"; readonly detail: string }
const events: Evt[] = []
const journalLines: { at: number; text: string }[] = []
const pageErrors: string[] = []

const wirePage = (aPage: Page): void => {
  aPage.on("pageerror", (aError) => pageErrors.push(String(aError)))
  aPage.on("console", (aM) => {
    const text = aM.text()
    if (text.includes("[journal]")) journalLines.push({ at: Date.now(), text })
    else if (aM.type() === "error" && !text.startsWith("Failed to load resource")) pageErrors.push(text)
  })
  aPage.on("response", (aRes) => {
    const url = aRes.url()
    if (url.includes("/api/audio/editor/save")) {
      // detail = поле changed из ответа: запись только-имени сегодня файла НЕ меняет, и тогда
      // файловый сторож молчит — ждать ws-раунда можно только после changed=true.
      const at = Date.now()
      void aRes.json()
        .then((aBody: { changed?: boolean }) => events.push({ at, kind: "save", detail: String(aBody.changed ?? "?") }))
        .catch(() => events.push({ at, kind: "save", detail: "?" }))
    } else if (url.includes("/api/audio/schedule?")) {
      events.push({ at: Date.now(), kind: "schedule", detail: String(aRes.status()) })
    }
  })
  aPage.on("websocket", (aWs) => {
    aWs.on("framereceived", (aFrame) => {
      const payload = typeof aFrame.payload === "string" ? aFrame.payload : ""
      if (payload.includes("audio_schedule_changed")) events.push({ at: Date.now(), kind: "ws", detail: "" })
    })
  })
}

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

/** Ждёт события `aKind` СТРОГО ПОЗЖЕ момента aAfter; вернёт само событие или null по таймауту. */
const waitEvent = async (aKind: Evt["kind"], aAfter: number, aTimeoutMs: number): Promise<Evt | null> => {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const hit = events.find((aE) => aE.kind === aKind && aE.at > aAfter)
    if (hit !== undefined) return hit
    if (Date.now() >= deadline) return null
    await sleep(40)
  }
}

/**
 * Раунды перезагрузки после жеста (условие, не пауза): наша post-save (save -> schedule) всегда;
 * ответ файлового сторожа (ws -> schedule) — только когда запись изменила файл (changed=true в
 * ответе save). Именно после ПОСЛЕДНЕГО раунда состояние поля окончательное — до него красный
 * откат ещё может не отрисоваться. Возвращает описание недостающего звена или null.
 */
const waitReloadRounds = async (aFrom: number): Promise<string | null> => {
  const save = await waitEvent("save", aFrom, 10_000)
  if (save === null) return "POST editor/save не случился за 10с"
  const reload1 = await waitEvent("schedule", save.at, 10_000)
  if (reload1 === null) return "post-save GET schedule не случился за 10с"
  if (save.detail !== "true") return null // файл не менялся — сторожу нечего отвечать
  const ws = await waitEvent("ws", aFrom, 10_000)
  if (ws === null) return "ws audio_schedule_changed не пришёл за 10с (запись меняла файл)"
  const reload2 = await waitEvent("schedule", ws.at, 10_000)
  if (reload2 === null) return "GET schedule после ws-события не случился за 10с"
  return null
}

/** buildModel-ветки следа [journal] после момента aFrom — деталь для отчёта (если след включён). */
const branchesSince = (aFrom: number): string =>
  journalLines
    .filter((aL) => aL.at > aFrom && aL.text.includes("buildModel:"))
    .map((aL) => aL.text.slice(aL.text.indexOf("buildModel:"), aL.text.indexOf("buildModel:") + 90))
    .join(" | ") || "(след [journal] молчит)"

/** Перечитывает состояние до совпадения с ожиданием, максимум aTimeoutMs (условие, не пауза). */
const pollUntil = async <T>(
  aRead: () => Promise<T>,
  aMatches: (aValue: T) => boolean,
  aTimeoutMs: number,
): Promise<T> => {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const value = await aRead()
    if (aMatches(value) || Date.now() >= deadline) return value
    await sleep(60)
  }
}

const sandbox = await startSandboxServer({ port: PORT })
const browser = await chromium.launch({ headless: !headed })

// ---------- дисковая правда о шагах журнала (образец T-52) ----------------------------------------
// Панельные счётчики для QA-I12 не годятся: «История трека» — УДАЛЁННЫЙ источник и отстаёт от
// модели (0 строк во время набора — лаг, а не отсутствие шагов), а список виртуальный. Считаем
// дельта-коммиты в seg-*.jsonl на диске, дождавшись затишья дозаписи (условие, не пауза).
// NP4.4: каталог проекта — ПО ЛИЧНОСТИ открытого файла. Прежний «первый по алфавиту» с приходом
// заготовки noname (NP3.2) стал указывать на неё: журнала у неё нет, и мера давала ноль.
const projectDirOf = async (): Promise<string | null> =>
  projectDirFor(sandbox.sandboxDir, sandbox.fixturePaths[0]!)
/** Дельта-коммиты журнала (шаги правок; снапшоты/базы не в счёт) с их видами. */
const stepCommitsOnDisk = async (): Promise<string[]> => {
  const dir = await projectDirOf()
  if (dir === null) return []
  const logDir = join(dir, "undo-log")
  const segs = (await readdir(logDir).catch(() => [] as string[]))
    .filter((aN) => aN.startsWith("seg-") && aN.endsWith(".jsonl")).sort()
  const kinds: string[] = []
  for (const seg of segs) {
    const raw = await readFile(join(logDir, seg), "utf8").catch(() => "")
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue
      try {
        const c = JSON.parse(line) as { type?: string; payload?: { kind?: string } }
        if (c.type === "delta") kinds.push(c.payload?.kind ?? "-")
      } catch { /* оборванный хвост при живой дозаписи — не ошибка */ }
    }
  }
  return kinds
}
/** Число шагов на диске после затишья: три подряд одинаковых замера с шагом 250мс (макс. aTimeoutMs). */
const settledStepCount = async (aTimeoutMs = 8000): Promise<number> => {
  const deadline = Date.now() + aTimeoutMs
  let last = -1
  let stable = 0
  for (;;) {
    const now = (await stepCommitsOnDisk()).length
    stable = now === last ? stable + 1 : 0
    last = now
    if (stable >= 2 || Date.now() >= deadline) return now
    await sleep(250)
  }
}
try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  // Плавающие панели: редактору нужна таблица точек, журнал открыт для проверки B (счёт шагов).
  await context.addInitScript((aKeyPrefix: string) => {
    // Шаги считаются по спутнику «История трека» (открывается ВМЕСТЕ с редактором, TE-D3) — в DOM
    // ДВЕ панели журнала (урок T-08), и скоуп обязателен. Спутнику — почти вся высота: список
    // ВИРТУАЛЬНЫЙ (q-virtual-scroll рендерит только видимый срез), счёт по DOM видит максимум
    // вмещающееся; зелёные ожидания оперируют числами меньше окна, красный рост виден и обрезанным.
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 200, w: 820, h: 760 },
      "track-history": { x: 860, y: 60, w: 400, h: 900 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-mode`, "floating")
      localStorage.setItem(`${aKeyPrefix}panel-${panelId}-float`, JSON.stringify(rect))
    }
  }, viewKeyPrefix())
  const page = await context.newPage()
  wirePage(page)

  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)

  // Редактор трека + журнал операций; готовность — по условиям (селекторы), не по времени.
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  const view = page.locator(".track-editor-view")
  await view.waitFor({ timeout: 15_000 })
  const firstBody = view.locator(".track-editor-view__voice-body").first()
  if (!(await firstBody.isVisible().catch(() => false))) {
    await view.locator(".q-expansion-item").first().locator(".q-item").first().click()
  }
  await firstBody.waitFor({ timeout: 10_000 })
  const nameInput = firstBody.locator("input").first()
  const baseCell = view.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await baseCell.waitFor({ timeout: 10_000 })
  const panelTitle = page.locator('.panel-window:has(.track-editor-view) .panel-window__title')
  // Спутник «История трека» открыт вместе с редактором (TE-D3) — но шаги для QA-I12 считаются
  // ДИСКОМ (см. stepCommitsOnDisk выше), панель здесь только для глаз при --headed.

  const nameSurvived = async (aName: string): Promise<{ ok: boolean; field: string; title: string }> => {
    // Красный исход — ОТСУТСТВИЕ смены заголовка: ждать можно только позитивного условия, поэтому
    // ждём его с запасом (отрисовка отставала от ветки buildModel на ~0.4 с в следе VNC1.1) и
    // после таймаута честно перечитываем оба значения.
    await pollUntil(async () => (await panelTitle.textContent()) ?? "", (aT) => aT.includes(aName), 6000)
    const field = await nameInput.inputValue()
    const title = ((await panelTitle.textContent()) ?? "").trim()
    return { ok: field === aName && title.includes(aName), field, title }
  }

  // --- A. КОНТРОЛЬ: переименование в покое доезжает (зелёный и сегодня) --------------------------
  console.log("\n[A] контроль — переименование в покое (набор по клавишам + Enter)")
  const quietName = "voice quiet rename"
  await nameInput.click()
  const stepsBeforeQuiet = await settledStepCount()
  // Якорь раундов — ДО набора: сегодня запись порождается самим набором (дебаунс от последней
  // буквы) и может уйти раньше Enter; после починки — Enter'ом. Оба случая позже этого якоря.
  const quietFrom = Date.now()
  await page.keyboard.press("ControlOrMeta+a")
  for (const ch of quietName) await page.keyboard.press(ch === " " ? "Space" : ch)
  const typedQuiet = await nameInput.inputValue()
  check("набор по клавишам виден в поле", typedQuiet === quietName, `поле=«${typedQuiet}»`)
  // Замер «шагов во время набора» — ДО Enter, по затишью дозаписи на диске.
  const stepsDuringQuiet = await settledStepCount()
  await page.keyboard.press("Enter")
  const missingQuiet = await waitReloadRounds(quietFrom)
  check("оба раунда перезагрузки после Enter прошли", missingQuiet === null, missingQuiet ?? "")
  const quietOutcome = await nameSurvived(quietName)
  check(
    "имя, зафиксированное в покое, удержалось в поле и заголовке",
    quietOutcome.ok,
    `поле=«${quietOutcome.field}», заголовок=«${quietOutcome.title}»; ветки: ${branchesSince(quietFrom)}`,
  )

  // --- B. QA-I12: фиксация по Enter/blur, И ТОЛЬКО ТАК (сегодня КРАСНЫЙ: шаг на каждую букву) ----
  console.log("\n[B] QA-I12 — набор без Enter/blur не порождает шагов журнала")
  check(
    "набор имени (до Enter) не породил ни одного шага журнала",
    stepsDuringQuiet === stepsBeforeQuiet,
    `шагов было ${stepsBeforeQuiet}, во время набора стало ${stepsDuringQuiet} (покадровый коммит)`,
  )
  // Ровно один шаг за жест (QA-I04): счёт — после затишья дозаписи (замер [A] раундов уже прошёл).
  const stepsAfterQuiet = await settledStepCount()
  const kindsTail = (await stepCommitsOnDisk()).slice(-3).join(", ")
  check(
    "одно переименование = ровно один шаг журнала после Enter",
    stepsAfterQuiet === stepsBeforeQuiet + 1,
    `шагов было ${stepsBeforeQuiet}, после Enter стало ${stepsAfterQuiet} (хвост видов: ${kindsTail})`,
  )

  // --- C. ГОНКА F-0027 (QA-I37): имя сразу после Ctrl+Z/Ctrl+Y обязано доехать -------------------
  console.log("\n[C] гонка F-0027 — имя сразу после Ctrl+Z/Ctrl+Y")
  // Покой перед жестом — по УСЛОВИЮ: хвост раундов [A] уже дождались; дополнительно убеждаемся,
  // что за 1.2 с не приходит новых save/schedule/ws (все записи приземлились, дебаунсов не висит).
  await pollUntil(
    async () => events.filter((aE) => aE.at > Date.now() - 1200).length,
    (aN) => aN === 0,
    15_000,
  )
  const raceName = "voice raced rename"
  const originalBase = await baseCell.inputValue()
  const editedBase = String(Number(originalBase) + 17)
  const raceEditAt = Date.now()
  await baseCell.fill(editedBase)
  await baseCell.press("Enter")
  await pollUntil(() => baseCell.inputValue(), (aV) => aV === editedBase, 6000)
  await nameInput.click() // фокус в поле имени — хоткеи идут через поверхность View (как в repro)
  await page.keyboard.press("ControlOrMeta+z")
  const afterUndo = await pollUntil(() => baseCell.inputValue(), (aV) => aV === originalBase, 6000)
  check("Ctrl+Z вернул ячейку (жест состоялся)", afterUndo === originalBase, `ячейка=«${afterUndo}»`)
  await page.keyboard.press("ControlOrMeta+y")
  const afterRedo = await pollUntil(() => baseCell.inputValue(), (aV) => aV === editedBase, 6000)
  check("Ctrl+Y вернул правку (жест состоялся)", afterRedo === editedBase, `ячейка=«${afterRedo}»`)
  // НЕМЕДЛЕННО (ждали только значения ячейки — как в repro находки): имя одним вводом + Enter.
  const raceStartAt = Date.now()
  await nameInput.fill(raceName)
  await page.keyboard.press("Enter")
  // Целостность окна: правка точки и имя обязаны уйти ОДНОЙ записью (дебаунс auto-write
  // сдвигается каждым действием жеста). Запись, успевшая уйти до фиксации имени, означает, что
  // жест распался (например, зависание >250мс между действиями) — тогда прогон невалиден и красен
  // ЭТОЙ проверкой, а не проверкой имени: перезапустить, а не верить зелёному имени.
  const savesInWindow = events.filter((aE) => aE.kind === "save" && aE.at > raceEditAt && aE.at <= raceStartAt).length
  check(
    "окно жеста цело: запись не ушла до фиксации имени",
    savesInWindow === 0,
    savesInWindow === 0 ? "" : `auto-write выстрелил внутри жеста (${savesInWindow}) — гонка не состоялась, прогон невалиден`,
  )
  const missingRace = await waitReloadRounds(raceStartAt)
  check("оба раунда перезагрузки после жеста прошли", missingRace === null, missingRace ?? "")
  const raceOutcome = await nameSurvived(raceName)
  check(
    "имя, набранное сразу после Ctrl+Z/Ctrl+Y, удержалось в поле и заголовке (F-0027)",
    raceOutcome.ok,
    `набрано «${raceName}», поле=«${raceOutcome.field}», заголовок=«${raceOutcome.title}»` +
      ` — прежнее имя вместо набранного; ветки: ${branchesSince(raceStartAt)}`,
  )

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
  // JPI3.1 (JPI-D4): общий оракул QA-I14 — точки упорядочены и не размножились, в каждом сценарии.
  await checkInvariantIn(fixture, check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-voice-name-commit: OK" : `scenario-voice-name-commit: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
