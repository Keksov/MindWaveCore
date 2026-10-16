// VWG3.1 (VWG-D4): ворота на предупреждения консоли — ОБЩАЯ обвязка всех прогонов.
//
// ПОЧЕМУ ПРИ ИМПОРТЕ, А НЕ ВЫЗОВОМ ИЗ СЦЕНАРИЯ. Общей обвязки у сценариев нет вовсе:
// `page.on("pageerror", …)` встречается в uitest/src 68 раз в 30+ файлах, и каждый вешает
// слушатели сам, а app-driver.ts умеет только предзагрузку фикстуры. Ворота, которые надо
// подключать руками, новый сценарий однажды забудет — а VWG-D4 требует ровно обратного:
// «её получают ВСЕ сценарии разом и ни один новый не забудет её подключить». Единственное, что
// импортирует каждый прогон без исключения, — sandbox.ts: без сервера песочницы прогона нет.
// Поэтому модуль импортируется оттуда РАДИ ПОБОЧНОГО ДЕЙСТВИЯ и патчит chromium.launch до того,
// как сценарий его позовёт. Патч ставится на свойство объекта, а не на импортированную ссылку,
// поэтому порядок импортов значения не имеет.
//
// ЧТО СТЕРЕЖЁТСЯ: console.warn (тип "warning"). Ошибки — не сюда: pageerror и console.error уже
// ловят сами сценарии, и дублировать их вторым механизмом VWG-D4 запрещает.
//
// ПРАВИЛО ПАДЕНИЯ — решение владельца 2026-08-24, дословно «Согласен с п.1»: падать на ЛЮБОМ
// предупреждении. СПИСКА ИСКЛЮЧЕНИЙ НЕТ, и заводить его нельзя без нового решения владельца:
// список исключений без разбора превращает ворота в глушилку (VWG-D6). Вместо исключения для
// единственного известного предупреждения ([intlify] Detected HTML) переписаны сами сообщения.
//
// МОЛЧАНИЕ НА ПРОД-СБОРКЕ НЕ ВЫДАЁТСЯ ЗА ЗЕЛЁНОЕ. Предупреждений Vue в ней физически нет — их
// вырезает process.env.NODE_ENV, — поэтому на такой сборке ворота ничего не проверяют и говорят
// об этом вслух. Иначе зелёный прогон читался бы как «предупреждений нет», хотя означал бы лишь
// «их неоткуда было взять».
import { readFileSync } from "node:fs"

import { chromium, type Browser, type BrowserContext, type ConsoleMessage, type Page } from "playwright"

import { processHost } from "./hosts.ts"

/** Метку кладёт ui/quasar.config.ts тем же флагом MW_VUE_WARN, что включает предупреждения. */
const WARN_BUILD_MARKER = "__MW_WARN_BUILD__"
// GCY5.1 (GCY-D31): сборка, которую отдаёт сервер песочницы, — сборка хоста процесса (у MindWave — прежний
// MindWaveCore/server/public). Метку кладёт только сборка MindWave; у другого хоста ворота честно говорят,
// что не стерегут.
const indexHtmlPath = processHost().publicIndexHtml

interface Violation {
  count: number
  location: string
}

const violations = new Map<string, Violation>()
let pagesWatched = 0

function servedBuildIsWarnBuild(): boolean {
  try {
    return readFileSync(indexHtmlPath, "utf8").includes(WARN_BUILD_MARKER)
  } catch {
    return false
  }
}

function remember(aMessage: ConsoleMessage): void {
  if (aMessage.type() !== "warning") {
    return
  }
  const text = aMessage.text()
  const known = violations.get(text)
  if (known !== undefined) {
    known.count += 1
    return
  }
  let location = ""
  try {
    const at = aMessage.location()
    location = `${at.url}:${at.lineNumber}`
  } catch {
    // место сообщения не обязательно
  }
  violations.set(text, { count: 1, location })
}

function watchPage(aPage: Page): void {
  pagesWatched += 1
  aPage.on("console", remember)
}

function watchPageFactory(aFactory: Browser | BrowserContext): void {
  const openPage = aFactory.newPage.bind(aFactory)
  aFactory.newPage = async (...aArgs: Parameters<typeof openPage>): Promise<Page> => {
    const page = await openPage(...aArgs)
    watchPage(page)
    return page
  }
}

const launchBrowser = chromium.launch.bind(chromium)
chromium.launch = async (...aArgs: Parameters<typeof launchBrowser>): Promise<Browser> => {
  const browser = await launchBrowser(...aArgs)
  watchPageFactory(browser)
  const openContext = browser.newContext.bind(browser)
  browser.newContext = async (...aContextArgs: Parameters<typeof openContext>): Promise<BrowserContext> => {
    const context = await openContext(...aContextArgs)
    watchPageFactory(context)
    // Страницы, открытые самим приложением (window.open, второй клиент), тоже под наблюдением.
    context.on("page", watchPage)
    return context
  }
  return browser
}

process.on("exit", () => {
  if (pagesWatched === 0 && violations.size === 0) {
    return // прогон без браузера — воротам нечего сказать
  }
  if (!servedBuildIsWarnBuild()) {
    console.log(
      "[warn-gate] НЕ СТЕРЕЖЁТ: сборка собрана без MW_VUE_WARN, предупреждений Vue в ней физически нет. " +
      "Зелёный прогон здесь НИЧЕГО не говорит о предупреждениях.",
    )
    return
  }
  if (violations.size === 0) {
    console.log(`[warn-gate] warn-сборка, страниц под наблюдением ${pagesWatched}: предупреждений нет.`)
    return
  }
  const total = [...violations.values()].reduce((aSum, aItem) => aSum + aItem.count, 0)
  console.log(`[warn-gate] ПРЕДУПРЕЖДЕНИЯ КОНСОЛИ: ${total} шт., уникальных ${violations.size} (страниц ${pagesWatched}).`)
  console.log("[warn-gate] Правило владельца: падать на любом. Исключений нет.")
  for (const [text, item] of violations) {
    console.log(`[warn-gate]   x${item.count} @${item.location}`)
    console.log(`[warn-gate]   ${text}`)
  }
  process.exitCode = 1
})
