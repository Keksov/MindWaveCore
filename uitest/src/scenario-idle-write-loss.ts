// IW1.1 — замок F-0026: правка, сделанная ПОСЛЕ ДОЛГОГО ПРОСТОЯ, обязана дойти до файла.
//
// Находка (измерена 2026-08-17, docs/idle-write-loss/): пока у клиента живо ws-соединение, Bun по
// истечении idleTimeout НЕ закрывает простаивающие HTTP-сокеты (netstat: ESTABLISHED с обеих
// сторон, FIN не отправлен) и при этом перестаёт по ним отвечать. Браузер переиспользует их из
// пула — и каждый запрос виснет навсегда. На пути записи первый await (GET /api/audio/editor)
// таймаута не имеет, saving остаётся true, и правка теряется МОЛЧА: на экране всё верно, в журнале
// запись есть, на диске — нет.
//
// Три фазы, и красными сегодня обязаны быть вторая и третья:
//   1. КОНТРОЛЬ — короткая пауза, обычная правка: зелёный и до починки. Без него замок не отличает
//      «починили» от «сломали иначе».
//   2. ЗАМОК — пауза дольше порога, та же самая правка: сегодня файл не меняется никогда.
//   3. УЩЕРБ — сразу следом ещё одна правка, уже без паузы: сегодня теряется и она (сессия
//      отравлена намертво). Это то, что делает находку тяжёлой, и это же первым позеленеет.
//
// Пауза НЕ зашита числом: берётся из настройки сервера (SERVER_IDLE_TIMEOUT_SEC + 20). Когда
// таймаут отключён (0 — так выглядит починка IW2.1), сценарий держит историческую паузу 150 с: она
// стережёт и молчаливый возврат конечного таймаута, и любой новый источник зависаний.
//
// Запуск: node src/scenario-idle-write-loss.ts [--headed] [--idle=<сек>]
import { readFile, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { serverDir, startSandboxServer } from "./sandbox.ts"
import { serverIdleTimeoutSec } from "./server-idle-setting.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)
/** Пауза заведомо короче любого порога: контрольная фаза обязана быть зелёной всегда. */
const SHORT_IDLE_SEC = 10
/** Пауза, на которой находка воспроизводилась исторически (при idleTimeout = 120). */
const HISTORIC_IDLE_SEC = 150

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

/**
 * Пауза выводится из настройки сервера, а не зашивается: тест обязан пережить и починку (0), и
 * любую будущую правку значения — иначе он тихо перестанет доставать до порога и станет зелёным
 * ни по чему.
 */
const idleSecFromServerSetting = async (): Promise<{ sec: number; why: string }> => {
  const override = process.argv.find((aArg) => aArg.startsWith("--idle="))
  if (override !== undefined) {
    return { sec: Number(override.split("=")[1]), why: "ключ --idle" }
  }
  // GCY3.3 (GCY-D34): неузнанная настройка — отказ, а не молчаливая «историческая пауза»; значение
  // считается так же, как его посчитает сервер песочницы (её окружение — process.env целиком).
  const source = await readFile(join(serverDir, "server.ts"), "utf8")
  const configured = serverIdleTimeoutSec(source, process.env)
  return configured.sec > 0
    ? { sec: configured.sec + 20, why: `${configured.source}: ${configured.sec} + 20` }
    : { sec: HISTORIC_IDLE_SEC, why: `${configured.source} — таймаут отключён (0), держим историческую паузу` }
}

const sandboxDir = join(tmpdir(), "mindwave-uitest", `idle-write-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!

/** Базовые частоты первого голоса ПО ФАЙЛУ — единственный свидетель, которому здесь верят. */
const fileFreqs = async (): Promise<string[]> => {
  const xml = await readFile(fixture, "utf8")
  const voice = xml.slice(xml.indexOf("<voice>"), xml.indexOf("</voice>"))
  return [...voice.matchAll(/<entry\b[^>]*\bbasefreq="([\d.]+)"/gu)].map((aMatch) => aMatch[1]!)
}

/** Ждать, пока файл ПЕРЕСТАНЕТ меняться: write-through пишет с дебаунсом. */
const waitFileSettled = async (aQuietMs = 1500, aTimeoutMs = 20_000): Promise<void> => {
  const deadline = Date.now() + aTimeoutMs
  let last = ""
  let stableSince = Date.now()
  while (Date.now() < deadline) {
    const s = await stat(fixture).catch(() => null)
    const now = s === null ? "" : `${s.mtimeMs}:${s.size}`
    if (now !== last) {
      last = now
      stableSince = Date.now()
    } else if (Date.now() - stableSince >= aQuietMs) {
      return
    }
    await new Promise((aResolve) => setTimeout(aResolve, 150))
  }
}

/**
 * Дать приложению ЧЕСТНОЕ время дописать правку до файла и вернуть, сколько её ждали. Мерять
 * «устоялось ли» тут нельзя: при находке файл не меняется вовсе, то есть «устоялся» он мгновенно —
 * и проверка прошла бы сама собой.
 */
const waitFileHas = async (aExpected: string, aTimeoutMs = 25_000): Promise<number> => {
  const started = Date.now()
  while (Date.now() - started < aTimeoutMs) {
    const freqs = await fileFreqs().catch(() => [])
    if (freqs[0] === aExpected) return Date.now() - started
    await new Promise((aResolve) => setTimeout(aResolve, 250))
  }
  return -1
}

/** Правка ячейки — самый обычный жест, никакой канвы и никаких драгов. */
const editCell = async (aPage: Page, aValue: string): Promise<void> => {
  const cell = aPage.locator('td[data-step-field="baseFreq"][data-step-row="0:0"] input').first()
  await cell.waitFor({ timeout: 20_000 })
  await cell.fill(aValue)
  await cell.press("Enter")
}

const errors: string[] = []
try {
  const { sec: idleSec, why } = await idleSecFromServerSetting()
  info(`длинная пауза: ${idleSec} с (${why}); контрольная: ${SHORT_IDLE_SEC} с`)

  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  page.on("console", (aMessage) => {
    if (aMessage.type() === "error" && !aMessage.text().startsWith("Failed to load resource")) {
      errors.push(`console.error: ${aMessage.text()}`)
    }
  })

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.waitForTimeout(2500)
  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  await page.locator(".track-editor-view").waitFor({ timeout: 20_000 })
  await waitFileSettled()

  const original = (await fileFreqs())[0]!
  const shortValue = String(Math.round((Number(original) + 11) * 1000) / 1000)
  const longValue = String(Math.round((Number(original) + 23) * 1000) / 1000)
  const afterValue = String(Math.round((Number(original) + 37) * 1000) / 1000)
  info(`в файле до всего: ${original}`)
  check(
    "все три значения различны и отличаются от исходного",
    new Set([original, shortValue, longValue, afterValue]).size === 4,
    `${original} / ${shortValue} / ${longValue} / ${afterValue}`,
  )

  // --- 1. КОНТРОЛЬ: короткая пауза ---------------------------------------------------------------
  info(`простой ${SHORT_IDLE_SEC} с (контроль)...`)
  await page.waitForTimeout(SHORT_IDLE_SEC * 1000)
  await editCell(page, shortValue)
  const shortMs = await waitFileHas(shortValue)
  check(
    `КОНТРОЛЬ: после короткой паузы (${SHORT_IDLE_SEC} с) правка дошла до файла (QA-I03)`,
    shortMs >= 0,
    shortMs >= 0 ? `за ${shortMs} мс` : `не дошла за 25 с, в файле ${(await fileFreqs())[0]}`,
  )
  await waitFileSettled()

  // --- 2. ЗАМОК: длинная пауза -------------------------------------------------------------------
  info(`простой ${idleSec} с без единого запроса...`)
  await page.waitForTimeout(idleSec * 1000)

  // Отдельная проверка ПРИЧИНЫ: обычный дешёвый запрос из страницы после простоя. Она не заменяет
  // проверку файла, а объясняет будущий провал — «виснет вся сеть» и «виснет запись» чинятся
  // по-разному.
  //
  // ВАЖНО: здесь намеренно ГОЛЫЙ fetch, мимо клиентской обёртки со сроком и повтором. Поэтому эта
  // проверка меряет РОВНО серверный рубеж (idleTimeout), а проверки файла ниже — оба рубежа сразу.
  // Так они и разделяются: прогон при временно возвращённом idleTimeout=120 дал канарейку красной,
  // а обе записи файла — зелёными (правка дошла за 17 с вместо «никогда»): это доказало, что
  // клиентский рубеж лечит отравленный пул сам, без серверного.
  const canary = await page
    .evaluate(
      async () =>
        await Promise.race([
          fetch("/api/projects").then((aResponse) => `HTTP ${aResponse.status}`),
          new Promise<string>((aResolve) => setTimeout(() => aResolve("ЗАВИС (5 с без ответа)"), 5000)),
        ]).catch((aError) => `ОШИБКА ${String(aError)}`),
    )
    .catch((aError) => `evaluate упал: ${String(aError).slice(0, 120)}`)
  check(`после простоя ${idleSec} с сервер отвечает на обычный запрос из страницы`,
    canary.startsWith("HTTP 200"), canary)

  await editCell(page, longValue)
  const longMs = await waitFileHas(longValue)
  check(
    `ЗАМОК: после простоя ${idleSec} с правка дошла до файла (QA-I03, F-0026)`,
    longMs >= 0,
    longMs >= 0 ? `за ${longMs} мс` : `не дошла за 25 с, в файле ${(await fileFreqs())[0]} — правка потеряна молча`,
  )

  // --- 3. УЩЕРБ: следующая правка, уже без паузы -------------------------------------------------
  // При находке saving остаётся true навсегда, поэтому теряется не только «та самая» правка, но и
  // всякая последующая до перезапуска. Проверяется отдельно: починка обязана снять и это.
  await editCell(page, afterValue)
  const afterMs = await waitFileHas(afterValue)
  check(
    "УЩЕРБ: следующая правка (уже без паузы) тоже доходит до файла — сессия не отравлена",
    afterMs >= 0,
    afterMs >= 0 ? `за ${afterMs} мс` : `не дошла за 25 с, в файле ${(await fileFreqs())[0]}`,
  )

  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-idle-write-loss: OK" : `scenario-idle-write-loss: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
