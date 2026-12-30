// Регрессионный замок фичи schedule-props-commit (шаг SPC1.1) — два требования владельца
// 2026-08-20:
//   1) «При переименовании названия проекта в диалоге Свойства расписания, каждая новая буква
//      попадает в жунал изменений, если печатать с небольшой задержкой. Нужно сделать чтобы туда
//      попадало только финальное значение по аналогии с названием голоса» — это QA-I12
//      («Значение фиксируется по blur или Enter, и только так» — «единообразно на всех формах и
//      таблицах») + QA-I04 (один жест = один шаг журнала) на форме «Свойства расписания»;
//   2) «Диалог свойств расписания должен закрываться по Esc».
//
// SPC-D5: замок написан ДО починки и обязан быть КРАСНЫМ на сегодняшней сборке — красным ПО ДЕЛУ:
// в отчёте видно число лишних шагов журнала (шаг на букву) и то, что панель после Esc осталась
// открытой. Синхронизация — по УСЛОВИЯМ (урок F-0001): раунд записи отслеживается СЕТЬЮ
// (POST /api/audio/editor/save -> GET /api/audio/schedule), значение — ФАЙЛОМ, шаги журнала —
// ДИСКОМ (дельта-коммиты seg-*.jsonl до затишья дозаписи). Панель журнала для счёта не годится:
// «История трека» — удалённый источник, отстаёт от модели, и её список виртуальный.
//
// Проверки:
//   A. КОНТРОЛЬ: правка названия (ввод + Enter) доезжает в поле и в ФАЙЛ — зелёный и сегодня;
//      он же доказывает, что харнес жив и красный [B]/[C] — по делу, а не по поломке стенда.
//   B. QA-I12/QA-I04: набор названия ПО КЛАВИШАМ с задержкой (случай владельца) не порождает ни
//      одного шага журнала до Enter; Enter даёт РОВНО ОДИН шаг с финальным значением; уход из поля
//      следом (blur) не добавляет второго. Сегодня КРАСНЫЙ: одна буква = один шаг.
//   C. Требование 2 + SPC-D3: Esc из поля закрывает панель, и набранное перед Esc не теряется
//      (закрытие панели = уход из поля, фиксация). Сегодня КРАСНЫЙ: панель остаётся открытой.
//   D. SPC-D2: разбор и клампы числовых полей переехали с каждого нажатия на фиксацию и не
//      потерялись — «12» доезжает целиком, набранная громкость 5 подрезается до 1 и поле
//      показывает ПРИНЯТОЕ моделью, очищенное поле повторов даёт 1, а не NaN. Предусловия
//      сбрасываются явно: в фикстуре громкость уже 1, и без сброса проверка прошла бы сама собой.
//   E. SPC-D4 (guard 'panel'): Esc под открытым меню панели закрывает МЕНЮ и не смеет закрыть
//      панель из-под него; следующий Esc — уже панели. Регресс к guard 'always' виден только этим.
//
// Запуск: node src/scenario-schedule-props-commit.ts [--headed]   (раннер node, не bun)
// Порт: HK_UITEST_PORT (по умолчанию 3396 — свой, F-0001; 3393/3394/3395 заняты T-52/пробником/T-54).
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { projectDirFor } from "./project-dir.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const PORT = uitestPort(3396)
const headed = process.argv.includes("--headed")
/** Пауза между буквами: случай владельца — «если печатать с небольшой задержкой». */
const TYPE_DELAY_MS = 120

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

// ---------- наблюдатели: сеть (раунды записи) и ошибки страницы ------------------------------------
interface Evt { readonly at: number; readonly kind: "save" | "schedule"; readonly detail: string }
const events: Evt[] = []
const pageErrors: string[] = []

const wirePage = (aPage: Page): void => {
  aPage.on("pageerror", (aError) => pageErrors.push(String(aError)))
  aPage.on("console", (aM) => {
    const text = aM.text()
    if (aM.type() === "error" && !text.startsWith("Failed to load resource")) pageErrors.push(text)
  })
  aPage.on("response", (aRes) => {
    const url = aRes.url()
    if (url.includes("/api/audio/editor/save")) {
      const at = Date.now()
      void aRes.json()
        .then((aBody: { changed?: boolean }) => events.push({ at, kind: "save", detail: String(aBody.changed ?? "?") }))
        .catch(() => events.push({ at, kind: "save", detail: "?" }))
    } else if (url.includes("/api/audio/schedule?")) {
      events.push({ at: Date.now(), kind: "schedule", detail: String(aRes.status()) })
    }
  })
}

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

// ---------- дисковая правда о шагах журнала (образец T-52/T-54) ----------------------------------
// NP4.4: каталог проекта — ПО ЛИЧНОСТИ открытого файла. Прежний «первый по алфавиту» сломался,
// когда NP3.2 завёл заготовку noname при старте: «noname» сортируется раньше «points», журнала у
// свежей заготовки нет — и три проверки ниже читали ноль шагов при восьми дельтах kind=schedule-props
// в соседнем каталоге.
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
  const context = await browser.newContext({ viewport: { width: 1600, height: 950 } })
  // Панель — плавающая с предсказуемым прямоугольником: жест адресует ВЬЮПОРТ, и «где-то внизу»
  // означало бы проверку не того, что задумано.
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}panel-schedule-props-mode`, "floating")
    localStorage.setItem(
      `${aKeyPrefix}panel-schedule-props-float`,
      JSON.stringify({ x: 380, y: 80, w: 640, h: 700 }),
    )
  }, viewKeyPrefix())
  const page = await context.newPage()
  wirePage(page)

  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)

  /** Название расписания, как оно лежит в ФАЙЛЕ (истина о доезде правки). */
  const fileTitle = async (): Promise<string> => {
    const xml = await readFile(fixture, "utf8").catch(() => "")
    return (/<title>([\s\S]*?)<\/title>/.exec(xml)?.[1] ?? "").trim()
  }

  // Открыть панель — той же кнопкой тулбара, что и владелец (T-04 проверяет её место).
  // NP3.5 (NP-D10): подпись кнопки и заголовок панели — audio.projectPropsTitle «Свойства
  // проекта»; требования владельца выше процитированы дословно и потому зовут её по-старому.
  const propsBtn = page.locator('button[aria-label="Свойства проекта"]').first()
  await propsBtn.click({ timeout: 15_000 })
  const panel = page.locator(".panel-window:has(.schedule-props__body)")
  await panel.waitFor({ timeout: 15_000 })
  const titleInput = panel.locator('label:has-text("Название") input').first()
  await titleInput.waitFor({ timeout: 10_000 })

  /** Ждёт раунд записи после момента aFrom и доезда значения в файл; вернёт описание пропажи. */
  const waitLanded = async (aFrom: number, aExpected: string): Promise<string | null> => {
    const save = await waitEvent("save", aFrom, 12_000)
    if (save === null) return "POST editor/save не случился за 12с"
    const inFile = await pollUntil(fileTitle, (aT) => aT === aExpected, 12_000)
    return inFile === aExpected ? null : `в файле «${inFile}», ожидалось «${aExpected}»`
  }

  // --- A. КОНТРОЛЬ: правка названия доезжает в поле и в файл (зелёный и сегодня) -----------------
  console.log("\n[A] контроль — правка названия доезжает в модель и в файл")
  const controlTitle = "spc control title"
  const controlFrom = Date.now()
  await titleInput.click()
  await titleInput.fill(controlTitle)
  await titleInput.press("Enter")
  const missingControl = await waitLanded(controlFrom, controlTitle)
  check("правка названия доехала до файла", missingControl === null, missingControl ?? "")
  check(
    "поле показывает введённое название",
    (await titleInput.inputValue()) === controlTitle,
    `поле=«${await titleInput.inputValue()}»`,
  )

  // --- B. QA-I12/QA-I04: набор по клавишам не коммитит, Enter даёт РОВНО один шаг ----------------
  console.log("\n[B] QA-I12 — набор названия по клавишам (с задержкой) не порождает шагов журнала")
  const typedTitle = "spc typed title"
  await titleInput.click()
  await page.keyboard.press("ControlOrMeta+a")
  const stepsBefore = await settledStepCount()
  const typedFrom = Date.now()
  for (const ch of typedTitle) {
    await page.keyboard.press(ch === " " ? "Space" : ch)
    await sleep(TYPE_DELAY_MS) // «с небольшой задержкой» — ровно случай владельца
  }
  check(
    "набор по клавишам виден в поле",
    (await titleInput.inputValue()) === typedTitle,
    `поле=«${await titleInput.inputValue()}»`,
  )
  const stepsDuring = await settledStepCount()
  check(
    "набор названия (до Enter) не породил ни одного шага журнала",
    stepsDuring === stepsBefore,
    `шагов было ${stepsBefore}, во время набора стало ${stepsDuring} (покадровый коммит: ` +
      `+${stepsDuring - stepsBefore} на ${typedTitle.length} букв)`,
  )
  await titleInput.press("Enter")
  const missingTyped = await waitLanded(typedFrom, typedTitle)
  check("набранное название доехало до файла", missingTyped === null, missingTyped ?? "")
  const stepsAfterEnter = await settledStepCount()
  const kindsTail = (await stepCommitsOnDisk()).slice(-3).join(", ")
  check(
    "одно переименование = ровно один шаг журнала после Enter",
    stepsAfterEnter === stepsBefore + 1,
    `шагов было ${stepsBefore}, после Enter стало ${stepsAfterEnter} (хвост видов: ${kindsTail})`,
  )
  // Enter, а следом уход из поля — ОДИН коммит (повторная фиксация тем же значением не рождает шага).
  const authorInput = panel.locator('label:has-text("Автор") input').first()
  await authorInput.click()
  const stepsAfterBlur = await settledStepCount()
  check(
    "уход из поля после Enter не добавил второго шага",
    stepsAfterBlur === stepsAfterEnter,
    `после Enter ${stepsAfterEnter}, после blur ${stepsAfterBlur}`,
  )

  // Вторая половина QA-I12: BLUR фиксирует сам по себе — путь мышью, без Enter вообще.
  const blurredTitle = "spc blurred title"
  await titleInput.click()
  await page.keyboard.press("ControlOrMeta+a")
  const blurFrom = Date.now()
  for (const ch of blurredTitle) {
    await page.keyboard.press(ch === " " ? "Space" : ch)
    await sleep(TYPE_DELAY_MS)
  }
  const stepsBeforeLeave = await settledStepCount()
  check(
    "набор перед уходом мышью тоже не породил шагов",
    stepsBeforeLeave === stepsAfterBlur,
    `было ${stepsAfterBlur}, стало ${stepsBeforeLeave}`,
  )
  await authorInput.click() // уход из поля мышью — и есть фиксация
  const missingBlur = await waitLanded(blurFrom, blurredTitle)
  check("уход из поля (без Enter) зафиксировал набранное", missingBlur === null, missingBlur ?? "")
  const stepsAfterLeave = await settledStepCount()
  check(
    "фиксация по blur дала ровно один шаг",
    stepsAfterLeave === stepsBeforeLeave + 1,
    `было ${stepsBeforeLeave}, стало ${stepsAfterLeave}`,
  )

  // --- C. Требование 2: Esc закрывает панель, набранное перед Esc не теряется --------------------
  console.log("\n[C] Esc закрывает «Свойства проекта», набранное фиксируется")
  const escTitle = "spc esc title"
  await titleInput.click()
  await page.keyboard.press("ControlOrMeta+a")
  const stepsBeforeEsc = await settledStepCount()
  const escFrom = Date.now()
  for (const ch of escTitle) {
    await page.keyboard.press(ch === " " ? "Space" : ch)
    await sleep(TYPE_DELAY_MS)
  }
  await page.keyboard.press("Escape") // из ПОЛЯ — guard 'panel' обязан жить в полях своей панели
  const stillOpen = await pollUntil(
    async () => await panel.isVisible().catch(() => false),
    (aVisible) => !aVisible,
    6000,
  )
  check("Esc закрыл панель «Свойства проекта»", !stillOpen, stillOpen ? "панель осталась открытой" : "")
  check(
    "кнопка тулбара показывает панель закрытой",
    (await propsBtn.getAttribute("aria-expanded")) === "false",
    `aria-expanded=${await propsBtn.getAttribute("aria-expanded")}`,
  )
  const missingEsc = await waitLanded(escFrom, escTitle)
  check(
    "набранное перед Esc не потерялось — закрытие панели фиксирует (SPC-D3)",
    missingEsc === null,
    missingEsc ?? "",
  )
  const stepsAfterEsc = await settledStepCount()
  check(
    "закрытие по Esc дало ровно один шаг журнала",
    stepsAfterEsc === stepsBeforeEsc + 1,
    `шагов было ${stepsBeforeEsc}, после Esc стало ${stepsAfterEsc}`,
  )

  // --- D. Числовые поля: разбор и клампы переехали на фиксацию, а не потерялись ------------------
  console.log("\n[D] числовые поля — разбор и клампы на фиксации")
  await propsBtn.click({ timeout: 15_000 })
  await panel.waitFor({ timeout: 15_000 })
  const loopsInput = panel.locator('label:has-text("Повторов") input').first()
  const volLInput = panel.locator('label:has-text("Общая громкость L") input').first()
  const fileTag = async (aTag: string): Promise<string> => {
    const xml = await readFile(fixture, "utf8").catch(() => "")
    return (new RegExp(`<${aTag}>([\\s\\S]*?)</${aTag}>`).exec(xml)?.[1] ?? "").trim()
  }

  const stepsBeforeLoops = await settledStepCount()
  await loopsInput.click()
  await page.keyboard.press("ControlOrMeta+a")
  for (const ch of "12") {
    await page.keyboard.press(ch)
    await sleep(TYPE_DELAY_MS)
  }
  const stepsDuringLoops = await settledStepCount()
  check(
    "набор числа повторов (до Enter) не породил шагов журнала",
    stepsDuringLoops === stepsBeforeLoops,
    `шагов было ${stepsBeforeLoops}, во время набора стало ${stepsDuringLoops}` +
      " (покадровый коммит дал бы промежуточный «1»)",
  )
  await loopsInput.press("Enter")
  const loopsInFile = await pollUntil(() => fileTag("loops"), (aV) => aV === "12", 12_000)
  check("число повторов доехало до файла целиком", loopsInFile === "12", `в файле «${loopsInFile}»`)

  // Клампа громкости: набранное 5 модель обязана принять как 1 — и поле обязано показать ПРИНЯТОЕ,
  // а не набранное (иначе форма врёт о содержимом документа). Предусловие сбрасывается явно:
  // в фикстуре громкость уже 1, и без этого проверка прошла бы сама собой.
  await volLInput.click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.type("0.5")
  await volLInput.press("Enter")
  const volPre = await pollUntil(() => fileTag("overallvolume_left"), (aV) => Number(aV) === 0.5, 12_000)
  check("предусловие: громкость в файле стала 0.5", Number(volPre) === 0.5, `в файле «${volPre}»`)
  await volLInput.click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.press("5")
  await volLInput.press("Enter")
  const volInFile = await pollUntil(() => fileTag("overallvolume_left"), (aV) => Number(aV) === 1, 12_000)
  check("громкость подрезана до 1 при фиксации", Number(volInFile) === 1, `в файле «${volInFile}»`)
  const volShown = await pollUntil(() => volLInput.inputValue(), (aV) => Number(aV) === 1, 6000)
  check("поле показывает принятое моделью значение, а не набранное", Number(volShown) === 1, `поле=«${volShown}»`)

  // Пустое поле — не NaN в документе: правило «повторов не меньше одного» осталось прежним.
  // Предусловие честное: в файле сейчас 12, так что возврат к 1 — это результат жеста.
  await loopsInput.click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.press("Delete")
  await loopsInput.press("Enter")
  const loopsAfterEmpty = await pollUntil(() => fileTag("loops"), (aV) => aV === "1", 12_000)
  check("очищенное поле повторов дало 1, а не NaN", loopsAfterEmpty === "1", `в файле «${loopsAfterEmpty}»`)

  // --- E. guard 'panel': Esc под открытым меню закрывает МЕНЮ, а не панель ------------------------
  console.log("\n[E] Esc под меню панели не закрывает панель (guard 'panel')")
  await panel.locator(".panel-window__dock-menu-btn").first().click()
  const dockMenu = page.locator(".q-menu:visible").first()
  await dockMenu.waitFor({ timeout: 10_000 })
  await page.keyboard.press("Escape")
  const menuGone = await pollUntil(
    async () => await dockMenu.isVisible().catch(() => false),
    (aVisible) => !aVisible,
    6000,
  )
  check("Esc закрыл меню панели", !menuGone, menuGone ? "меню осталось открытым" : "")
  const panelUnderMenu = await panel.isVisible().catch(() => false)
  check(
    "панель под меню осталась открытой — Esc не прошёл сквозь меню",
    panelUnderMenu,
    panelUnderMenu ? "" : "панель закрылась из-под собственного меню",
  )
  await page.keyboard.press("Escape") // меню закрыто — теперь Esc принадлежит панели
  const panelGone = await pollUntil(
    async () => await panel.isVisible().catch(() => false),
    (aVisible) => !aVisible,
    6000,
  )
  check("следующий Esc закрыл панель", !panelGone, panelGone ? "панель осталась открытой" : "")

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "))
  // JPI3.1 (JPI-D4): общий оракул QA-I14 — точки упорядочены и не размножились, в каждом сценарии.
  await checkInvariantIn(fixture, check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-schedule-props-commit: OK" : `scenario-schedule-props-commit: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
