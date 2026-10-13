// JF8.1 (владелец 2026-08-04): «если подвинуть точку на графике, то спектр начинает пересчитываться,
// но 1. только что сделанное обновление не отображается на графике, его становится видно только при
// следующей правке; 2. сначала перерисовывается нужный фрагмент графика, а потом появляются
// песочные часы и перерисовывается весь график целиком. Есть подозрение, что на это повлиял наш
// новый способ сохранять сразу в файл с небольшой задержкой».
//
// Это ПРОБНИК, а не приёмочный сценарий: он ничего не утверждает, он воспроизводит правку в
// настоящем браузере против настоящего бэкенда и печатает след из server/var/ui-diag.log — обе
// половины (клиент и сервер) в одном временном порядке. Жест — правка базовой частоты в таблице:
// путь коммита у неё тот же, что у перетаскивания вершины (refreshEditState → отложенная запись в
// файл → перезагрузка расписания → ключи перерисовки), а координаты вершины на canvas
// воспроизводимо не вычислить. ВСТАВКА узла (второй жест владельца) сюда не входит: выбрать вершину
// без координат нечем, и она проверена иначе — тестом computeChangedRange на реалистичной фикстуре
// с <entrycount> плюс прогоном настоящего патчера на файле владельца (JF8.2).
//
// Запуск: node src/probe-spectrum-after-edit.ts [--headed]
import { readFile } from "node:fs/promises"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer, uiDiagTrail } from "./sandbox.ts"

const headed = process.argv.includes("--headed")

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

const sandbox = await startSandboxServer()
// GCY3.3 (решение владельца 2026-10-13): след — общий `server/var/ui-diag.log`, в нём живая сессия
// владельца. Прежде первая правка слала `reset: true`, и сервер стирал файл целиком (uiDiagReset).
// Теперь файл не трогаем: всё читается от отметок `uiDiagTrail.size()` — от старта песочницы и от
// первой правки.
const trailAtStart = await uiDiagTrail.size()

/** Пишем маркер в тот же файл, куда пишут обе половины следа, — так гест виден внутри трассы. */
async function mark(aText: string): Promise<void> {
  await fetch(`${sandbox.baseUrl}/api/ui-diag`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lines: [`\n########## ${aText} ##########`] }),
  }).catch(() => undefined)
}

/** Строки следа от отметки aMark (`uiDiagTrail.size()`); прежняя история файла сюда не попадает. */
const readTrailSince = async (aMark: number): Promise<string[]> =>
  (await uiDiagTrail.since(aMark)).toString("utf8").split("\n")

/** Ждём, пока сервер реально отрендерит источник (строка «source acquire» — JF8.1). */
async function waitForRender(aDeadlineMs: number): Promise<boolean> {
  const deadline = Date.now() + aDeadlineMs
  while (Date.now() < deadline) {
    if ((await readTrailSince(trailAtStart)).some((line) => line.includes("source acquire"))) return true
    await sleep(500)
  }
  return false
}

// Опрос ФАЙЛА на диске: 4 раза в секунду, с отметкой стенных часов (у серверных строк следа они
// же). Показания поля и журнала уже есть — не хватало третьего свидетеля: что и КОГДА реально
// оказалось на диске. Каждая смена значения печатается отдельной строкой.
const fileHistory: string[] = []
let lastSeenInFile = ""
const filePoll = setInterval(() => {
  void readFile(sandbox.fixturePaths[0], "utf8").then((xml) => {
    const value = (/<entry\b[^>]*\/>\s*<entry\b[^>]*basefreq="([^"]*)"/.exec(xml) ?? [])[1] ?? "?"
    if (value !== lastSeenInFile) {
      lastSeenInFile = value
      fileHistory.push(`${new Date().toISOString()} файл: basefreq точки 0:1 = ${value}`)
    }
  }).catch(() => undefined)
}, 250)

const browser = await chromium.launch({ headless: !headed })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on("pageerror", (aError) => console.log(`[pageerror] ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, sandbox.fixturePaths[0])

  console.log(`[probe] ждём первый рендер спектра (${uiDiagTrail.path})`)
  console.log(`[probe] первый рендер: ${(await waitForRender(60_000)) ? "есть" : "НЕ ДОЖДАЛСЯ"}`)
  await page.waitForTimeout(3000)

  // Таблица точек первой дорожки — тот же коммит, что и у перетаскивания вершины.
  await page.locator('button:has(i:text-is("edit_note"))').first().click()
  await page.locator('td[data-step-field="baseFreq"][data-step-row]').first().waitFor({ timeout: 15_000 })
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:1"] input').first()
  const before = await cell.inputValue()

  // ТРИ правки подряд, каждая со своим маркером: одного раза мало. Первая запись write-through
  // ещё и НОРМАЛИЗУЕТ файл (модель сериализует свои числа), и надо видеть, ведут ли себя вторая и
  // третья иначе — иначе не отличить разовую нормализацию от того, что повторяется всегда.
  let value = 171
  const trailAtFirstEdit = await uiDiagTrail.size()
  for (const step of [1, 2, 3]) {
    await mark(`ПРАВКА ${step}: базовая частота точки 0:1 -> ${value}`)
    const seen = await cell.inputValue()
    await cell.fill(String(value))
    // Правка уходит в модель по потере фокуса (как в scenario-group-step перед Ctrl+Z): без blur
    // поле показывает новое значение, а коммита нет — измерено этим же пробником. Enter НЕ жмём:
    // с ним третья правка откатывалась к значению первой (Enter + blur = два коммита одного жеста),
    // а нас интересует обычный человеческий жест «ввёл и ушёл из поля».
    await page.evaluate(() => {
      const active = document.activeElement
      if (active instanceof HTMLElement) active.blur()
    })
    // Поле опрашиваем ЧАСТО: важно не итоговое значение, а момент, когда оно меняется. Если сразу
    // после ввода в поле стоит введённое число, а потом само откатывается — виновата перезагрузка;
    // если введённого там не было никогда — виноват коммит.
    let lastFieldValue = ""
    for (let tick = 0; tick < 36; tick += 1) {
      const seenNow = await cell.inputValue().catch(() => "?")
      if (seenNow !== lastFieldValue) {
        lastFieldValue = seenNow
        fileHistory.push(`${new Date().toISOString()} поле:  basefreq точки 0:1 = ${seenNow}`)
      }
      await page.waitForTimeout(250)
    }
    // Три независимых свидетеля одного и того же значения: поле в таблице (что видит человек),
    // вторая <entry> в файле (что легло на диск) и число шагов журнала (что знает модель).
    const inFile = (/<entry\b[^>]*basefreq="([^"]*)"[^>]*\/>\s*<entry\b[^>]*basefreq="([^"]*)"/
      .exec(await readFile(sandbox.fixturePaths[0], "utf8")) ?? [])[2] ?? "?"
    console.log(
      `[probe] правка ${step}: в поле было "${seen}", ввели ${value}` +
        ` -> поле "${await cell.inputValue()}", в файле "${inFile}"`,
    )
    value += 1
  }
  await mark("КОНЕЦ НАБЛЮДЕНИЯ")
  await page.waitForTimeout(1500)

  // От отметки перед первой правкой: прежний поиск «ПРАВКА:» не совпадал ни с одним маркером
  // («ПРАВКА 1: …»), и печать держалась только на том, что reset стирал файл.
  const trail = await readTrailSince(trailAtFirstEdit)
  console.log("\n===================== СЛЕД (от правки) =====================")
  for (const line of trail) {
    if (line.trim() !== "") console.log(line)
  }
  console.log("============================================================\n")
  console.log("\n=================== ИСТОРИЯ ФАЙЛА ===================")
  for (const line of fileHistory) console.log(line)
  console.log("=====================================================\n")
} finally {
  clearInterval(filePoll)
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
