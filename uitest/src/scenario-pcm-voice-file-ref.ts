// Регрессионный замок находки F-0036 (фича pcm-voice-file-ref, шаг PVF1.2) — живая половина
// инварианта QA-I43.
//
// Находка: у голоса vtPCM (`<type>2</type>`) тег <description> — не подпись, а АДРЕС wav:
// GnauralSchedule.pas:790-802 превращает его в voice.AudioFilePath. Шаг VNC3.2 (F-0027) научил
// патчер записывать <description> — и с тех пор имя, набранное в поле «Название голоса»,
// затирает путь к звуку. Вердикт владельца 2026-08-21 читается двумя требованиями вместе:
// «Переименовать можно только в том случае, если есть файл с новым именем» + «Запретить
// переименование PCM» — поле перестаёт быть подписью и становится ссылкой, а «переименование» —
// переуказанием на ДРУГОЙ СУЩЕСТВУЮЩИЙ файл.
//
// PVF-D1: замок написан ДО починки и обязан быть КРАСНЫМ на сегодняшней сборке — красным ПО ДЕЛУ:
// в отчёте видно набранное имя на месте пути к wav В ФАЙЛЕ. Юнитная половина (PVF1.1) стоит на
// самом патчере; здесь — живой путь целиком, от клавиатуры до байтов на диске.
//
// PVF-D9 (отступление от риска плана, записано в ледджер): фикстура СВОЯ, а не корпусная дорожка
// ForestMeditation. Причины: (1) корпус не лежит в гите (uitest/.gitignore) — замок профиля fast
// обязан идти на любой машине; (2) 31 голос и 1500 с означают полный синтез на каждую правку,
// то есть минуты и мигание вместо детерминизма; (3) предмет находки — байт в файле и видимость
// отказа, а не масштаб. Фикстура при этом НАСТОЯЩАЯ: wav генерируется здесь же (16-бит PCM,
// формат, который читает GnauralWavReader), и путь разрешает НАСТОЯЩИЙ парсер — проверено
// `Gnaural.exe --dump-schedule`: audioFilePath у голоса 1 непустой.
//
// Синхронизация — по УСЛОВИЯМ (урок F-0001), без фиксированных пауз в жестах: раунд записи виден
// СЕТЬЮ (POST /api/audio/editor/save -> GET /api/audio/schedule), а состояние снимается по
// ЗАТИШЬЮ сети. Ждать самой записи после жеста НЕЛЬЗЯ: после починки правка может быть отвергнута
// на месте, и записи не будет вовсе — ожидание POST'а стало бы ложным красным.
//
// Проверки:
//   A. КОНТРОЛЬ: переименование НЕ-PCM голоса доезжает до файла — зелёный и сегодня, и после
//      починки (запрет обязан быть точечным, а не глухим замком на всё поле). Он же доказывает,
//      что харнесс жив и красное ниже — по делу, а не по поломке стенда.
//   B. ДАННЫЕ (F-0036): набор подписи в поле PCM-голоса НЕ трогает путь к wav в файле.
//      Сегодня КРАСНЫЙ: в файле оказывается набранное имя.
//   C. ОТКАЗ ВИДЕН (QA-I37): поверхность либо не приняла набор вовсе (поле заперто), либо сказала
//      человеку «нет» (уведомление/ошибка поля), и уж точно не показывает набранное принятым.
//      Сегодня КРАСНЫЙ: набор принят молча, поле несёт подпись вместо ссылки на файл.
//   D. ЗАКОННАЯ ОПЕРАЦИЯ (требование владельца 1): переуказание на ДРУГОЙ СУЩЕСТВУЮЩИЙ файл
//      принимается, доезжает до файла, и ПАРСЕР снова разрешает путь — голос остался со звуком.
//      Сегодня зелёный (принимается вообще всё) и обязан быть зелёным в конце. МЕЖДУ PVF2.1 и
//      PVF4.2 он ожидаемо красен — это ровно то промежуточное состояние, которое PVF-D2 запрещает
//      выпускать как конечное (правка молча не доезжает).
//   E. XML-ЛЮК (PVF4.3): <description> пишется ДВУМЯ путями, и правило обязано стоять на обоих.
//      Блок, переуказывающий голос на несуществующий файл, отвергается с ВИДИМЫМ сообщением, а
//      ссылка в файле остаётся прежней. Добавлен на шаге PVF4.3 и проверен на красноту снятием
//      ворот люка (прецедент RS1.1).
//   F. РЕПЛЕЙ ЖУРНАЛА НЕ ХОДИТ ЧЕРЕЗ ВОРОТА (PVF-D4): wav прежней ссылки УДАЛЯЕТСЯ с диска, и
//      Ctrl+Z обязан вернуть её и в поле, и в файл. Ворота стоят на пользовательской правке;
//      попади они на реплей — отмена ломалась бы на каждом файле с переехавшим wav, и ни типчек,
//      ни сборка этого бы не показали.
//
// Запуск: node src/scenario-pcm-voice-file-ref.ts [--headed]   (раннер node, не bun)
// Порт: HK_UITEST_PORT (по умолчанию 3398 — свой, F-0001; 3393-3397 заняты соседями).
import { readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { AUDIO_A, AUDIO_B, createPcmFixtureSandbox, wavBytes } from "./pcm-voice-fixture.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const PORT = uitestPort(3398)
const headed = process.argv.includes("--headed")

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

// ---------- наблюдатели: сеть (раунды записи) и ошибки страницы ------------------------------------
// Записи считаются С НАЧАЛА (request), а не только по ответу: ответ приходит с задержкой, и
// «тишина» сразу после жеста означала бы лишь то, что запись ещё не успела уйти. Первая редакция
// этого сценария на том и обожглась — файл читался ДО дебаунса auto-write (250 мс) и проверка
// «путь цел» проходила сама собой.
interface Evt { readonly at: number; readonly kind: "save-start" | "save" | "schedule"; readonly detail: string }
const events: Evt[] = []
let savesStarted = 0
let savesFinished = 0
/** URL последнего запроса расписания — им же спрашиваем ПАРСЕР (PVF-D3), а не вторую реализацию. */
let scheduleUrl: string | null = null
const pageErrors: { at: number; text: string }[] = []
/** Провал write-through (EPERM на подмене файла и т.п.) делает прогон НЕВАЛИДНЫМ, а не зелёным:
 *  файл не изменился не потому, что программа уберегла путь, а потому, что запись не состоялась. */
const writeFailuresSince = (aFrom: number): number =>
  pageErrors.filter((aE) => aE.at > aFrom && aE.text.includes("auto-write failed")).length

const wirePage = (aPage: Page): void => {
  aPage.on("pageerror", (aError) => pageErrors.push({ at: Date.now(), text: String(aError) }))
  aPage.on("console", (aM) => {
    const text = aM.text()
    if (aM.type() === "error" && !text.startsWith("Failed to load resource")) {
      pageErrors.push({ at: Date.now(), text })
    }
  })
  aPage.on("request", (aReq) => {
    const url = aReq.url()
    if (url.includes("/api/audio/editor/save")) {
      savesStarted += 1
      events.push({ at: Date.now(), kind: "save-start", detail: "" })
    } else if (url.includes("/api/audio/schedule?")) {
      scheduleUrl = url
    }
  })
  aPage.on("response", (aRes) => {
    const url = aRes.url()
    if (url.includes("/api/audio/editor/save")) {
      const at = Date.now()
      savesFinished += 1
      void aRes.json()
        .then((aBody: { changed?: boolean }) => events.push({ at, kind: "save", detail: String(aBody.changed ?? "?") }))
        .catch(() => events.push({ at, kind: "save", detail: "?" }))
    } else if (url.includes("/api/audio/schedule?")) {
      events.push({ at: Date.now(), kind: "schedule", detail: String(aRes.status()) })
    }
  })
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

/**
 * Затишье сети после жеста — УСЛОВИЕ, а не пауза, и отсчёт идёт ОТ ЖЕСТА: ждём, пока не пройдёт
 * QUIET_MS без единого события сети и без незавершённой записи. Дебаунс auto-write — 250 мс
 * (UNDO_PUT_DEBOUNCE_MS), поэтому такая тишина отличает «записи не будет» от «запись ещё не ушла».
 * Незавершённая запись держит ожидание независимо от тишины: ответ приходит позже запроса.
 */
const QUIET_MS = 2000
const settleAfterGesture = async (aFrom: number, aTimeoutMs = 30_000): Promise<string> => {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const lastAt = events.length === 0 ? 0 : events[events.length - 1]!.at
    const inFlight = savesStarted > savesFinished
    const quietFor = Date.now() - Math.max(aFrom, lastAt)
    if ((!inFlight && quietFor >= QUIET_MS) || Date.now() >= deadline) break
    await sleep(120)
  }
  const since = events.filter((aE) => aE.at > aFrom)
  const starts = since.filter((aE) => aE.kind === "save-start").length
  const saves = since.filter((aE) => aE.kind === "save")
  return starts === 0
    ? "записи не было"
    : `записей ${starts} (ответы: ${saves.map((aE) => aE.detail).join(",") || "нет"})`
}

const sandbox = await startSandboxServer({
  port: PORT,
  sandboxDir: await createPcmFixtureSandbox("pcm-voice-file-ref"),
  copyFixtures: false,
})
const browser = await chromium.launch({ headless: !headed })

try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  // Редактору трека нужна вся высота: два голоса раскрываются по очереди, поле имени должно быть
  // в кадре (жест адресует ВЬЮПОРТ — урок probe-drag-needs-scroll).
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}panel-track-editor-mode`, "floating")
    localStorage.setItem(
      `${aKeyPrefix}panel-track-editor-float`,
      JSON.stringify({ x: 20, y: 60, w: 820, h: 900 }),
    )
    // [G] жмёт кнопку выбора файла, и канонический диалог обязан открыться НЕ ПОД редактором:
    // плавающая панель поверх ряда файлов перехватывает клик (жест адресует вьюпорт). Ключи у
    // этой панели легаси — `<префикс хоста>fs-browser-*` (PW1.2 сохранил их без миграции).
    localStorage.setItem(`${aKeyPrefix}fs-browser-win-mode`, "floating")
    localStorage.setItem(
      `${aKeyPrefix}fs-browser-float`,
      JSON.stringify({ x: 880, y: 60, w: 660, h: 820 }),
    )
  }, viewKeyPrefix())
  const page = await context.newPage()
  wirePage(page)

  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)

  /** Что о голосе 1 говорит ПАРСЕР — ответ той же стороны, что превращает файл в звук (PVF-D3). */
  const parsedAudioFilePath = async (): Promise<string> => {
    if (scheduleUrl === null) return "(запроса расписания ещё не было)"
    try {
      const res = await fetch(scheduleUrl)
      const body = (await res.json()) as { voices?: { id: number; audioFilePath?: string }[] }
      return body.voices?.find((aV) => aV.id === 1)?.audioFilePath ?? ""
    } catch (error) {
      return `(расписание не прочиталось: ${String(error)})`
    }
  }

  /** <description> голоса, как он лежит в ФАЙЛЕ, — истина о том, что доехало (JPI-D5). */
  const fileVoiceDescription = async (aVoiceId: number): Promise<string> => {
    const xml = await readFile(fixture, "utf8").catch(() => "")
    for (const m of xml.matchAll(/<voice\b[^>]*>([\s\S]*?)<\/voice>/gu)) {
      const body = m[1] ?? ""
      const id = /<id>\s*(-?\d+)\s*<\/id>/u.exec(body)?.[1]
      if (id === undefined || Number(id) !== aVoiceId) continue
      return (/<description>([\s\S]*?)<\/description>/u.exec(body)?.[1] ?? "").trim()
    }
    return "(голос не найден в файле)"
  }

  // Редактор трека; готовность — по условиям (селекторы), не по времени.
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  const view = page.locator(".track-editor-view")
  await view.waitFor({ timeout: 20_000 })

  /** Раскрывает бар голоса по порядковому номеру и отдаёт его поле имени. */
  const openVoice = async (aIndex: number) => {
    const item = view.locator(".q-expansion-item").nth(aIndex)
    const body = item.locator(".track-editor-view__voice-body")
    if (!(await body.isVisible().catch(() => false))) {
      await item.locator(".q-item").first().click()
    }
    await body.waitFor({ timeout: 10_000 })
    const input = body.locator("input").first()
    await input.waitFor({ timeout: 10_000 })
    return { item, body, input }
  }

  // --- A. КОНТРОЛЬ: не-PCM голос переименовывается и доезжает до файла ---------------------------
  console.log("\n[A] контроль — переименование НЕ-PCM голоса доезжает до файла")
  const toneVoice = await openVoice(0)
  const toneStart = await toneVoice.input.inputValue()
  check("поле имени не-PCM голоса несёт его подпись", toneStart === "Meditative voice", `поле=«${toneStart}»`)
  const toneName = `binaural renamed ${Date.now() % 100_000}`
  const toneFrom = Date.now()
  await toneVoice.input.fill(toneName)
  await toneVoice.input.press("Enter")
  const toneTraffic = await settleAfterGesture(toneFrom)
  const toneInFile = await pollUntil(() => fileVoiceDescription(0), (aV) => aV === toneName, 8000)
  check(
    "подпись не-PCM голоса доехала до файла",
    toneInFile === toneName,
    `в файле «${toneInFile}», набрано «${toneName}»; сеть: ${toneTraffic}`,
  )

  // --- B/C. PCM-голос: путь к wav — не подпись ---------------------------------------------------
  console.log("\n[B/C] PCM-голос — набор подписи не смеет затереть путь к wav")
  const pcmVoice = await openVoice(1)
  const pcmStart = await pcmVoice.input.inputValue()
  check("поле имени PCM-голоса несёт ССЫЛКУ на файл", pcmStart === AUDIO_A, `поле=«${pcmStart}»`)
  const pcmBefore = await fileVoiceDescription(1)
  check("в файле у PCM-голоса лежит путь к wav (предусловие)", pcmBefore === AUDIO_A, `в файле «${pcmBefore}»`)

  const notifications = async (): Promise<number> => await page.locator(".q-notification").count()
  const fieldHasError = async (): Promise<boolean> =>
    await pcmVoice.body.locator(".q-field--error").first().isVisible().catch(() => false)

  const caption = `подпись ${Date.now() % 100_000}` // не имя файла: такого файла рядом нет
  const notifyBefore = await notifications()
  const pcmFrom = Date.now()
  const fieldEditable = await pcmVoice.input.isEditable()
  let typedShown = ""
  if (fieldEditable) {
    await pcmVoice.input.fill(caption)
    typedShown = await pcmVoice.input.inputValue()
    await pcmVoice.input.press("Enter")
  }
  const pcmTraffic = await settleAfterGesture(pcmFrom)
  // Отказ мог мигнуть уведомлением и погаснуть — считаем максимум за время жеста.
  const notifyAfter = await notifications()
  const errorShown = await fieldHasError()
  const pcmInFile = await fileVoiceDescription(1)
  const pcmFieldAfter = fieldEditable ? await pcmVoice.input.inputValue() : pcmStart

  // Проверка, которая может пройти сама собой: если write-through упал (EPERM на подмене файла),
  // путь уцелел не потому, что программа его уберегла, а потому, что записи не случилось вовсе.
  // Такой прогон НЕВАЛИДЕН и обязан быть красным здесь, а не зелёным (урок «assertions that pass
  // by themselves»).
  const pcmWriteFails = writeFailuresSince(pcmFrom)
  check(
    "путь к wav в файле цел после набора подписи (F-0036)",
    pcmInFile === AUDIO_A && pcmWriteFails === 0,
    `в файле «${pcmInFile}», ожидался «${AUDIO_A}»; набрано «${caption}»` +
      ` (поле принимало набор: ${fieldEditable ? "да" : "нет"}, показало «${typedShown}»); сеть: ${pcmTraffic}` +
      (pcmWriteFails === 0 ? "" : ` — ПРОГОН НЕВАЛИДЕН: write-through падал (${pcmWriteFails})`),
  )
  check(
    "отказ ВИДЕН человеку: поле заперто, либо уведомление/ошибка поля (QA-I37)",
    !fieldEditable || notifyAfter > notifyBefore || errorShown,
    `поле принимает набор: ${fieldEditable ? "да" : "нет"}, уведомлений ${notifyBefore} -> ${notifyAfter},` +
      " ошибка поля: " + (errorShown ? "да" : "нет") + " — правка принята молча",
  )
  check(
    "поле не показывает подпись принятой — в нём ссылка на файл",
    pcmFieldAfter === AUDIO_A,
    `поле=«${pcmFieldAfter}», ожидалась ссылка «${AUDIO_A}»`,
  )
  // Владелец 2026-08-21, по скриншоту: «Текст ошибки рисуется поверх других контролов». Низ q-field
  // позиционирован АБСОЛЮТНО и места под себя не занимает — Quasar резервирует под него ровно 20px
  // (padding-bottom), и ОДНОСТРОЧНОЕ сообщение в них влезает. Ложится на тумблеры «Моно»/«Без звука»
  // только сообщение, УШЕДШЕЕ В ПЕРЕНОС, — поэтому мерить надо именно на переносе, иначе проверка
  // проходит сама собой (первая её редакция была зелёной и БЕЗ починки — снято прогоном).
  // Мера — ГЕОМЕТРИЯ в живом DOM: низ сообщения обязан быть выше верха тумблеров. Скоуп — этот бар
  // (панелей редактора в DOM бывает две, урок T-08).
  const longName = `${"nature-old-take-3-final-mixdown-".repeat(4)}${Date.now() % 1000}.wav`
  const longFrom = Date.now()
  await pcmVoice.input.fill(longName)
  await pcmVoice.input.press("Enter")
  await settleAfterGesture(longFrom)
  await pcmVoice.body.locator(".q-field--error").first().waitFor({ timeout: 15_000 }).catch(() => {})
  const messageBox = await pcmVoice.body.locator(".q-field__bottom").first().boundingBox()
  const togglesBox = await pcmVoice.body.locator(".track-editor-view__voice-toggles").first().boundingBox()
  const lines = messageBox === null ? 0 : Math.round(messageBox.height / 16)
  const overlapPx = messageBox === null || togglesBox === null
    ? null
    : Math.round(messageBox.y + messageBox.height - togglesBox.y)
  check(
    "сообщение об отказе ушло в перенос (иначе проверка ниже прошла бы сама собой)",
    messageBox !== null && messageBox.height > 24,
    `высота сообщения ${messageBox === null ? "?" : Math.round(messageBox.height)}px (~${lines} строк)`,
  )
  check(
    "многострочное сообщение об отказе стоит В ПОТОКЕ и не накрывает тумблеры",
    overlapPx !== null && overlapPx <= 0,
    overlapPx === null
      ? "не нашлись сообщение или тумблеры"
      : `перекрытие ${overlapPx}px (нужно <= 0: низ сообщения выше верха тумблеров)`,
  )

  // --- D. ЗАКОННАЯ ОПЕРАЦИЯ: переуказание на ДРУГОЙ СУЩЕСТВУЮЩИЙ файл ----------------------------
  console.log("\n[D] законная операция — переуказание на другой существующий файл")
  const repointEditable = await pcmVoice.input.isEditable()
  if (repointEditable) {
    const repointFrom = Date.now()
    await pcmVoice.input.fill(AUDIO_B)
    await pcmVoice.input.press("Enter")
    const repointTraffic = await settleAfterGesture(repointFrom)
    const repointInFile = await pollUntil(() => fileVoiceDescription(1), (aV) => aV === AUDIO_B, 8000)
    const repointWriteFails = writeFailuresSince(repointFrom)
    check(
      "переуказание на существующий файл доехало до файла (требование владельца 1)",
      repointInFile === AUDIO_B,
      `в файле «${repointInFile}», указан «${AUDIO_B}»; сеть: ${repointTraffic}` +
        (repointWriteFails === 0 ? "" : ` — write-through падал (${repointWriteFails})`),
    )
    // Спрашиваем ПАРСЕР (PVF-D3), а не свою реализацию разрешения путей: тем же запросом
    // расписания, каким ходит сам клиент. Пустой audioFilePath = путь не разрешился, то есть
    // «переуказание» оставило голос без звука.
    const resolved = await pollUntil(parsedAudioFilePath, (aV) => aV.includes(AUDIO_B), 8000)
    check(
      "парсер снова разрешает путь к wav — голос остался со звуком",
      resolved.includes(AUDIO_B),
      `audioFilePath=«${resolved}»`,
    )
  } else {
    check(
      "переуказание на существующий файл доехало до файла (требование владельца 1)",
      false,
      "поле больше не принимает набор — жест обязан быть переписан под выбранную владельцем" +
        " поверхность (PVF3.1/PVF4.2): переуказание должно оставаться возможным",
    )
  }

  // --- E. XML-ЛЮК: та же проверка на втором пути записи <description> (PVF4.3) --------------------
  console.log("\n[E] XML-люк — вставка блока со ссылкой на несуществующий файл")
  const beforeHatch = await fileVoiceDescription(1)
  await pcmVoice.body.locator('button:has-text("XML")').first().click({ timeout: 10_000 })
  const xmlCard = page.locator(".track-editor-view__xml-card")
  await xmlCard.waitFor({ timeout: 10_000 })
  const code = xmlCard.locator(".cm-content")
  await code.waitFor({ timeout: 15_000 })
  const shown = await pollUntil(() => code.innerText(), (aT) => aT.includes(beforeHatch), 10_000)
  const hatchFrom = Date.now()
  await code.click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.insertText(shown.replace(beforeHatch, "nature-zzz.wav"))
  await xmlCard.locator('button:has-text("Проверить и заменить")').first().click()
  const hatchError = xmlCard.locator(".track-editor-view__xml-error")
  const hatchMessage = await pollUntil(
    async () => ((await hatchError.textContent().catch(() => "")) ?? "").trim(),
    (aT) => aT !== "",
    10_000,
  )
  check(
    "люк отверг блок с неразрешимой ссылкой, и отказ ВИДЕН (PVF4.3)",
    hatchMessage !== "" && hatchMessage.includes("аудиофайл"),
    `сообщение люка: «${hatchMessage}»`,
  )
  await page.keyboard.press("Escape")
  await settleAfterGesture(hatchFrom)
  const afterHatch = await fileVoiceDescription(1)
  check("ссылка в файле не тронута люком", afterHatch === beforeHatch, `в файле «${afterHatch}»`)

  // --- F. РЕПЛЕЙ ЖУРНАЛА НЕ ХОДИТ ЧЕРЕЗ ВОРОТА (PVF-D4) -----------------------------------------
  console.log("\n[F] отмена возвращает прежнюю ссылку — даже когда её wav уже переехал")
  // Именно тот случай из риска плана: файл, на который указывала прежняя ссылка, исчез с диска.
  // Ворота стоят на ПОЛЬЗОВАТЕЛЬСКОЙ правке; отмена восстанавливает состояние как оно было, иначе
  // Ctrl+Z сломался бы на каждом файле с переехавшим wav.
  await rm(join(dirname(fixture), AUDIO_A), { force: true })
  const undoFrom = Date.now()
  await pcmVoice.input.click()
  await page.keyboard.press("ControlOrMeta+z")
  const undoneField = await pollUntil(() => pcmVoice.input.inputValue(), (aV) => aV === AUDIO_A, 8000)
  check("поле вернулось к прежней ссылке", undoneField === AUDIO_A, `поле=«${undoneField}»`)
  await settleAfterGesture(undoFrom)
  const undoneInFile = await pollUntil(() => fileVoiceDescription(1), (aV) => aV === AUDIO_A, 8000)
  check(
    "прежняя ссылка вернулась и в файл — реплей не проходит через ворота (PVF-D4)",
    undoneInFile === AUDIO_A,
    `в файле «${undoneInFile}», ожидалась «${AUDIO_A}» (её wav удалён с диска)`,
  )

  // --- G. ОТКАЗ ГАСНЕТ, КОГДА ЗНАЧЕНИЕ СМЕНИЛОСЬ ДРУГИМ ПУТЁМ -----------------------------------
  // Владелец на приёмке 2026-08-21: «руками указать неправильный файл — отобразится сообщение об
  // ошибке — выбрать правильный файл через диалог выбора файла — сообщение об ошибке не гаснет».
  // Отказ относится к ЗНАЧЕНИЮ, а не к голосу, поэтому жест здесь идёт через НАСТОЯЩИЙ канонический
  // диалог (кнопка у поля -> список файлов -> двойной клик), а не через обход модели.
  console.log("\n[G] отказ гаснет, когда файл выбран диалогом")
  // Возвращаем на диск wav, удалённый в [F], — диалогу нужен настоящий существующий файл.
  await writeFile(join(dirname(fixture), AUDIO_A), wavBytes(4, 220))
  const staleFrom = Date.now()
  await pcmVoice.input.fill("nature-zzz-missing.wav")
  await pcmVoice.input.press("Enter")
  await settleAfterGesture(staleFrom)
  const errorShownBeforePick = await pcmVoice.body.locator(".q-field--error").first().isVisible().catch(() => false)
  check("отказ показан после набора несуществующего файла (предусловие [G])", errorShownBeforePick, "")

  await pcmVoice.body.locator('button:has(i:text-is("folder_open"))').first().click({ timeout: 10_000 })
  const picker = page.locator(".file-open-panel")
  await picker.waitFor({ timeout: 15_000 })
  const pickFrom = Date.now()
  const row = picker.locator(`.fs-entry-list__row-name:text-is("${AUDIO_B}")`).first()
  await row.waitFor({ timeout: 15_000 })
  await row.dblclick()
  await settleAfterGesture(pickFrom)
  const fieldAfterPick = await pollUntil(() => pcmVoice.input.inputValue(), (aV) => aV === AUDIO_B, 10_000)
  check("выбор в диалоге доехал до поля голоса", fieldAfterPick === AUDIO_B, `поле=«${fieldAfterPick}»`)
  const errorAfterPick = await pollUntil(
    async () => await pcmVoice.body.locator(".q-field--error").first().isVisible().catch(() => false),
    (aV) => !aV,
    8000,
  )
  check(
    "прежний отказ ПОГАС — он относился к значению, которого больше нет",
    !errorAfterPick,
    errorAfterPick ? "сообщение об ошибке всё ещё висит над принятой ссылкой" : "",
  )
  const pickedInFile = await pollUntil(() => fileVoiceDescription(1), (aV) => aV === AUDIO_B, 8000)
  check("выбранный файл доехал и до расписания", pickedInFile === AUDIO_B, `в файле «${pickedInFile}»`)

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 3).map((aE) => aE.text).join(" | "))
  // JPI3.1 (JPI-D4): общий оракул QA-I14 — точки упорядочены и не размножились, в каждом сценарии.
  await checkInvariantIn(fixture, check)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-pcm-voice-file-ref: OK" : `scenario-pcm-voice-file-ref: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
