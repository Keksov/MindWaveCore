// JF6.4 (journal-first, владелец 2026-08-03): «нужно создать этот диалог [общих свойств
// расписания], там и будет этот флажок. А кнопка вызова этого диалога должна отображаться в общем
// тулбаре правее иконки "Список треков"». Сценарий проверяет ровно это — кнопку на месте, диалог,
// флажок внутри него, правку описания и то, что обе правки становятся записями журнала.
// Запуск: node src/scenario-schedule-props.ts [--headed]
import { chromium, type Locator } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { checkInvariantIn } from "./schedule-invariant.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")

let failures = 0
function check(aName: string, aOk: boolean, aDetail = ""): void {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) {
    failures += 1
  }
}

const sandbox = await startSandboxServer()
const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, sandbox.fixturePaths[0])
  await page.waitForTimeout(1500)

  // (1) Кнопка стоит в общем тулбаре ПРАВЕЕ «Списка треков» — проверяем и наличие, и порядок.
  // lane-panel LNP2.3: «Список треков» стал панелью «Параметры дорожек» — та же кнопка (queue_music), новая подпись.
  const listBtn = page.locator('button[aria-label="Параметры дорожек"]').first()
  // NP3.5 (NP-D10): кнопка та же (иконка tune, тот же тумблер панели) — переехала ПОДПИСЬ:
  // audio.schedulePropsTitle «Свойства расписания» → audio.projectPropsTitle «Свойства проекта».
  const propsBtn = page.locator('button[aria-label="Свойства проекта"]').first()
  check("кнопка «Свойства проекта» есть в тулбаре", await propsBtn.isVisible().catch(() => false))
  const listBox = await listBtn.boundingBox()
  const propsBox = await propsBtn.boundingBox()
  check(
    "она правее «Дорожек» (бывший «Список треков»)",
    listBox !== null && propsBox !== null && propsBox.x > listBox.x,
    `x: список=${listBox?.x ?? "?"}, свойства=${propsBox?.x ?? "?"}`,
  )

  // Владелец 2026-08-04: «Поменяй иконку на кнопке "Параметры точки", а то она такая же как у
  // свойств файла» — цитата дословная, панель с тех пор переименована (NP4.2:
  // audio.gtrackPointDialog → «Свойства точки»), а требование о РАЗЛИЧИИ иконок не менялось.
  // Две кнопки в одном тулбаре не должны выглядеть одинаково — проверяем это, а не то, какая
  // именно иконка выбрана.
  // NP4.4: иконку берём у УЖЕ ОБЪЯВЛЕННОГО локатора кнопки, а не собираем aria-label из
  // переменной. Подпись в селекторе обязана оставаться литералом: замок
  // GnauralCore/ui/i18n/uitest-labels.test.ts сверяет литералы aria-label с локалями текстом и
  // собранный из переменной селектор для него невидим — ровно так эти две строки и умерли молча.
  const pointBtn = page.locator('button[aria-label="Свойства точки"]').first()
  const iconOf = async (aButton: Locator): Promise<string> =>
    (await aButton.locator("i").first().innerText().catch(() => "?")).trim()
  const propsIcon = await iconOf(propsBtn)
  const pointIcon = await iconOf(pointBtn)
  check("иконки «Свойств проекта» и «Свойств точки» различаются", propsIcon !== pointIcon,
    `проект=${propsIcon}, точка=${pointIcon}`)

  // (2) Диалог открывается и показывает свойства документа.
  await propsBtn.click()
  await page.waitForTimeout(800)
  const dialogText = await page.locator("body").innerText()
  for (const label of ["Описание", "Повторов", "Общая громкость L", "Циклическое расписание"]) {
    check(`в диалоге есть поле «${label}»`, dialogText.includes(label))
  }

  // (3) Флажок цикличности живёт здесь и переключается.
  const cyclic = page.locator('[data-testid="schedule-props-cyclic"]').first()
  check("флажок цикличности — внутри диалога", await cyclic.isVisible().catch(() => false))

  // Владелец 2026-08-04: «Поля "Повторов" и "Циклическое расписание" должны находиться рядом».
  // Проверяем именно СОСЕДСТВО: между ними не должно оказаться другого поля.
  const loopsBox = await page.locator('label:has-text("Повторов")').first().boundingBox()
  const cyclicBox = await cyclic.boundingBox()
  const volBox = await page.locator('label:has-text("Общая громкость L")').first().boundingBox()
  check(
    "«Циклическое расписание» стоит сразу за «Повторов», до громкостей",
    loopsBox !== null && cyclicBox !== null && volBox !== null
      && cyclicBox.y > loopsBox.y && cyclicBox.y < volBox.y,
    `y: повторов=${loopsBox?.y ?? "?"}, цикличность=${cyclicBox?.y ?? "?"}, громкость=${volBox?.y ?? "?"}`,
  )
  const wasChecked = (await cyclic.getAttribute("aria-checked")) === "true"
  check("по умолчанию расписание циклическое", wasChecked)
  await cyclic.click()
  await page.waitForTimeout(1200)
  check("после клика флаг снят", (await cyclic.getAttribute("aria-checked")) === "false")

  // (4) Правка описания — обычная правка документа.
  const description = page.locator('label:has-text("Описание") textarea').first()
  await description.fill("проверка свойств расписания")
  await description.blur()
  await page.waitForTimeout(1200)

  // (5) Обе правки обязаны быть в журнале, а не молчаливыми.
  await page.locator('button[aria-label="Журнал операций"]').first().click()
  await page.waitForTimeout(1000)
  // QS2.1 (2026-08-17): считаем СТРОКИ СПИСКА, а не вхождения слов в текст страницы. Прежняя мера
  // («вхождений ≥ 3») складывала записи журнала с заголовком открытого диалога и оттого зависела от
  // того, остался ли диалог на экране: как только клик по кнопке журнала стал закрывать его,
  // сценарий покраснел, ничего не сказав о самом журнале.
  const journalRows = page.locator(".undo-journal-panel__list .q-item")
  const rowTexts = (await journalRows.allInnerTexts()).map((aText) => aText.replace(/\s+/gu, " ").trim())
  const propRows = rowTexts.filter((aText) => aText.includes("Свойства расписания")).length
  check(
    "обе правки попали в журнал отдельными записями",
    propRows >= 2,
    `строк «Свойства расписания»: ${propRows} из ${rowTexts.length} (${rowTexts.slice(0, 4).join(" / ")})`,
  )
  { const v = await description.inputValue(); check("описание сохранилось в модели", v === "проверка свойств расписания", JSON.stringify(v)) }

  check("нет ошибок страницы", pageErrors.length === 0, pageErrors.join(" | "))
  // JPI3.1 (JPI-D4): общий оракул QA-I14 — точки упорядочены и не размножились. Стоит в КАЖДОМ
  // сценарии, а не только в своём: порча модели молчалива, и ловить её должен любой прогон.
  await checkInvariantIn(sandbox.fixturePaths[0], check)
} finally {
  await browser.close()
  await sandbox.stop()
}

process.exit(failures === 0 ? 0 : 1)
