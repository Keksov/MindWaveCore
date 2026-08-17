// IW2.4 (F-0026) — проба видимого признака: когда запись правки не удаётся, человек обязан узнать
// об этом СРАЗУ, а не при следующем открытии файла.
//
// Отказ вызывается честно, но искусственно: путь записи глушится в самом браузере — fetch к
// эндпоинтам записи начинает молчать (ровно так вёл себя отравленный сокет). Обёртка отработает
// свои попытки, сдастся и сообщит; проба ищет сообщение в DOM. Настоящий сервер при этом жив, а
// сама подмена снимается в конце — чтобы падение пробы не выглядело как дефект записи.
//
// Запуск: node src/probe-write-failure-notice.ts [--headed]
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const headed = process.argv.includes("--headed")
const PORT = Number(process.env.MW_UITEST_PORT ?? 3379)

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `write-notice-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

const fileFirstFreq = async (): Promise<string> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return /<entry\b[^>]*\bbasefreq="([\d.]+)"/u.exec(voice)?.[1] ?? ""
}

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2500)
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  const cell = page.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.waitFor({ timeout: 20_000 })

  const before = await fileFirstFreq()
  check("признака отказа НЕТ до того, как что-то сломалось",
    (await page.locator(".request-failure-notice").count()) === 0)

  // Глушим ровно путь записи: остальное приложение продолжает работать, как при живом сервере.
  await page.evaluate(() => {
    const realFetch = globalThis.fetch.bind(globalThis)
    ;(globalThis as unknown as { __realFetch: typeof fetch }).__realFetch = realFetch
    globalThis.fetch = ((aInput: RequestInfo | URL, aInit?: RequestInit) => {
      const url = String(typeof aInput === "string" ? aInput : (aInput as Request).url ?? aInput)
      if (url.includes("/api/audio/editor")) {
        return new Promise<Response>((_aResolve, aReject) => {
          aInit?.signal?.addEventListener("abort", () => aReject(new DOMException("нет ответа", "TimeoutError")))
        })
      }
      return realFetch(aInput as RequestInfo, aInit)
    }) as typeof fetch
  })

  await cell.fill(String(Number(before) + 19))
  await cell.press("Enter")

  // Обёртка отрабатывает восемь попыток: щедрая первая (10 с) плюс семь коротких — около 31 с.
  const notice = page.locator(".request-failure-notice")
  await notice.first().waitFor({ timeout: 60_000 }).catch(() => undefined)
  const shown = await notice.count()
  check("после отказа записи признак ВИДЕН на экране (IW-D5)", shown > 0, `элементов: ${shown}`)
  if (shown > 0) {
    const text = (await notice.first().innerText()).replace(/\s+/gu, " ").trim()
    console.log(`  · текст признака: ${text}`)
    check("в тексте сказано, что правка НЕ записана", /не записана/iu.test(text), text)
  }
  check("файл при этом действительно не изменился (признак не врёт)",
    (await fileFirstFreq()) === before, `в файле ${await fileFirstFreq()}, было ${before}`)

  // Возвращаем настоящий fetch БЕЗ перезагрузки страницы: проверяется именно то, что отказ не
  // оставил приложение сломанным — та же сессия, тот же редактор, следующая правка обязана дойти.
  // (Перезагрузка тут была бы поблажкой: она чинит что угодно.)
  await page.evaluate(() => {
    globalThis.fetch = (globalThis as unknown as { __realFetch: typeof fetch }).__realFetch
  })
  const target = String(Number(before) + 23)
  await cell.fill(target)
  await cell.press("Enter")
  const deadline = Date.now() + 20_000
  let after = ""
  while (Date.now() < deadline) {
    after = await fileFirstFreq()
    if (after === target) break
    await page.waitForTimeout(250)
  }
  check("после снятия помехи запись снова работает", after === target, `в файле ${after}, ожидали ${target}`)
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "probe-write-failure-notice: OK" : `probe-write-failure-notice: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
