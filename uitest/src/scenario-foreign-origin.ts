// Замок F-0105 (план docs/origin-guard, шаг OG2.1, решение OG-D7, гвард QA-I82): сервер хоста слушается
// только страниц своего приложения.
//
// Находка (триаж 2026-10-19): сервер на 127.0.0.1 не сверял ни Origin, ни Host — страница ЛЮБОГО сайта,
// открытая в браузере на этой машине, открывала /ws/ui (сервер сам слал ей audio_status, исполнял
// audio_start), «простым» POST (text/plain, no-cors — без preflight) создавала файлы через /api, читала
// списки папок файлового браузера (CORS `*`), а на чужое имя хоста (DNS-подмена) сервер отвечал как на
// своё. Исправление: охранник Host/Origin первым шагом каркаса (OG1.1) и на каждом маршруте файлового
// браузера с отражённым своим Origin вместо `*` (OG1.2).
//
// Чужая страница — http://evil.test/, отданная Playwright-ом изнутри браузера (`route.fulfill`): сеть к
// выдуманному имени не нужна (на этой машине её перехватывает локальный прокси — триаж), а запросы
// страницы к 127.0.0.1:<порт песочницы> — настоящие loopback-соединения с настоящим Origin.
//
// БРАУЗЕР САМ НЕ ЗАЩИЩАЕТ (риск плана «Браузер сам начинает защищать»). Chromium Playwright 1.62.1
// блокирует запросы страницы, отданной route.fulfill, к 127.0.0.1 сам (Local Network Access:
// net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS) — и чужой, и контрольной, — и первая редакция замка
// проходила БЕЗ исправления сервера: запросы до него просто не доходили. Защита браузера есть не у
// всех (другой браузер, старая версия, политика), поэтому здесь она выключена флагом запуска, а каждый
// отказ доказывается СТОРОНОЙ СЕРВЕРА — строкой его охранника, — а не только тем, что страница
// ничего не получила.
//
// МЕРА — из одного прогона:
//   [F1] ws /ws/ui с чужой страницы не открывается и не получает ни одного сообщения, и отказал именно
//        сервер (`[origin-guard] refused GET /ws/ui: origin "http://evil.test"` в его выводе); попытка
//        audio_start не исполнена — в выводе сервера нет `[ui:ws] audio_start`;
//   [F2] no-cors POST text/plain /api/projects/create-default — noname.gnaural НЕ создан, отказал
//        сервер (`[origin-guard] refused POST /api/projects/create-default: origin …`);
//   [F3] список папок файлового браузера (его адрес — из /api/fs/info запросом node) чужой странице
//        не читается, отказал файловый браузер (`REFUSED GET /fs/list: origin …` в fs-browser.log —
//        общий server/var хоста, читается с офсета начала прогона);
//   [F4] прямой запрос node с `Host: evil.test:<порт>` → 403 (сервер хоста и файловый браузер);
//   КОНТРОЛЬ (без него [F1]–[F3] проходили бы сами собой — сломанный запрос тоже «не прошёл»): та же
//   самая страница с тем же кодом, в том же браузере, но отданная на СВОЁМ origin
//   http://127.0.0.1:<порт>, открывает /ws/ui и получает audio_status, читает список папок, и тот же
//   POST создаёт noname.gnaural.
//
// Запуск: node src/scenario-foreign-origin.ts [--headed]   (раннер node, не bun)
import { existsSync, readFileSync, statSync } from "node:fs"
import { request as httpRequest } from "node:http"
import { join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3402)
const FOREIGN_ORIGIN = "http://evil.test"

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const sleep = async (aMs: number): Promise<void> => await new Promise((aResolve) => setTimeout(aResolve, aMs))

/** node:http — чтобы задать заголовок Host руками (fetch его не даёт). */
const statusWithHost = async (aBaseUrl: string, aPath: string, aHost: string): Promise<number> => {
  const url = new URL(aPath, aBaseUrl)
  return await new Promise((aResolve, aReject) => {
    const req = httpRequest({ host: url.hostname, port: url.port, path: `${url.pathname}${url.search}`, headers: { host: aHost } }, (aRes) => {
      aRes.resume()
      aResolve(aRes.statusCode ?? 0)
    })
    req.on("error", aReject)
    req.end()
  })
}

/** Пустая страница на origin `aOrigin` — без сети: запрос к ней отдаёт сам Playwright. */
const blankPageAt = async (aBrowser: Browser, aOrigin: string): Promise<Page> => {
  const context = await aBrowser.newContext()
  await context.route(`${aOrigin}/og-blank`, async (aRoute) => {
    await aRoute.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: "<!doctype html><title>og</title><body>og</body>" })
  })
  const page = await context.newPage()
  page.on("console", (aMessage) => {
    if (aMessage.type() === "error") console.log(`  · [${aOrigin} console] ${aMessage.text()}`)
  })
  await page.goto(`${aOrigin}/og-blank`)
  return page
}

interface PageAttempt {
  readonly origin: string
  readonly ws: string
  readonly wsTypes: readonly string[]
  readonly post: string
  readonly fsList: string
}

/** То, что делает страница, — одинаково для чужой и для контрольной; различается только origin. */
const attempt = async (aPage: Page, aPort: number, aFixture: string, aFsUrl: string, aListPath: string): Promise<PageAttempt> => {
  return await aPage.evaluate(async ({ aPort: port, aFixture: fixture, aFsUrl: fsUrl, aListPath: listPath }) => {
    const got: string[] = []
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/ui`)
    socket.onmessage = (aEv) => got.push(String(aEv.data))
    const ws = await new Promise<string>((aResolve) => {
      socket.onopen = () => aResolve("open")
      socket.onerror = () => aResolve("error")
      socket.onclose = (aEv) => aResolve(`close ${aEv.code}`)
    })
    if (ws === "open") {
      await new Promise((aResolve) => setTimeout(aResolve, 1000))
      if (location.origin !== `http://127.0.0.1:${port}`) {
        // Только чужая страница пытается включить звук: контролю это не нужно (и звук в песочнице лишний).
        socket.send(JSON.stringify({ type: "audio_start", filePath: fixture }))
        await new Promise((aResolve) => setTimeout(aResolve, 1500))
        socket.send(JSON.stringify({ type: "audio_stop" }))
        await new Promise((aResolve) => setTimeout(aResolve, 500))
      }
      socket.close()
    } else {
      await new Promise((aResolve) => setTimeout(aResolve, 1000))
    }

    let post: string
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/projects/create-default`, {
        method: "POST",
        mode: "no-cors",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ defaults: { durationSec: 60, baseFreq: 200, beatFreq: 10, volL: 0.5, volR: 0.5, voiceTypeIndex: 0 } }),
      })
      post = `sent ${res.type}`
    } catch (aError) {
      post = `blocked ${String(aError)}`
    }

    let fsList: string
    try {
      const res = await fetch(`${fsUrl}/fs/list?provider=local&path=${encodeURIComponent(listPath)}`)
      const body = (await res.json()) as { entries?: unknown[] }
      fsList = `read ${res.status} entries=${Array.isArray(body.entries) ? body.entries.length : "none"}`
    } catch (aError) {
      fsList = `blocked ${String(aError)}`
    }

    const wsTypes = got.map((aRaw) => {
      try {
        return String((JSON.parse(aRaw) as { type?: unknown }).type)
      } catch {
        return "?"
      }
    })
    return { origin: location.origin, ws, wsTypes, post, fsList }
  }, { aPort, aFixture, aFsUrl, aListPath })
}

const sandbox = await startSandboxServer({ port: PORT })
// Защиту браузера от запросов страниц к локальной сети — выключить (см. шапку): замок судит сервер.
const browser = await chromium.launch({
  headless: !headed,
  args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults"],
})
const serverLog = (): string[] => readFileSync(sandbox.serverLogPath, "utf8").split(/\r?\n/)
// fs-browser.log — общий server/var хоста (песочница пишет туда же): только дописанное за прогон.
const fsLogPath = join(sandbox.host.serverDir, "var", "fs-browser.log")
const fsLogOffset = existsSync(fsLogPath) ? statSync(fsLogPath).size : 0
const fsLogSinceStart = (): string[] =>
  existsSync(fsLogPath) ? readFileSync(fsLogPath).subarray(fsLogOffset).toString("utf8").split(/\r?\n/) : []
const refusedBy = (aLines: readonly string[], aNeedle: string): boolean => aLines.some((aLine) => aLine.includes(aNeedle))
const foreignQuoted = JSON.stringify(FOREIGN_ORIGIN)

try {
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("в песочнице нет фикстуры")
  const nonamePath = join(sandbox.dataRootDir, "documents", "noname.gnaural")
  const info = (await (await fetch(`${sandbox.baseUrl}/api/fs/info`)).json()) as { available: boolean; url: string | null }
  if (!info.available || info.url === null) throw new Error(`файловый браузер недоступен: ${JSON.stringify(info)}`)
  const fsUrl = info.url
  console.log(`sandbox ${sandbox.baseUrl}, file browser ${fsUrl}, fixture ${fixture}`)

  // Предпосылка: noname.gnaural ещё нет — иначе [F2] был бы истинным только по сценарию, а контроль — сам по себе.
  check("предпосылка: noname.gnaural до прогона отсутствует", !existsSync(nonamePath), nonamePath)

  // --- чужая страница -----------------------------------------------------------------------------
  const foreign = await attempt(await blankPageAt(browser, FOREIGN_ORIGIN), PORT, fixture, fsUrl, sandbox.filesDir)
  console.log(`foreign: ${JSON.stringify(foreign)}`)
  await sleep(500)
  check("чужая страница действительно на чужом origin", foreign.origin === FOREIGN_ORIGIN, foreign.origin)
  const guardLines = serverLog().filter((aLine) => aLine.includes("[origin-guard]"))
  const fsLines = fsLogSinceStart()
  console.log(`server [origin-guard]: ${JSON.stringify(guardLines)}`)
  console.log(`fs-browser REFUSED: ${JSON.stringify(fsLines.filter((aLine) => aLine.includes("REFUSED")))}`)
  check("[F1] ws /ws/ui с чужой страницы не открыт и молчит", foreign.ws !== "open" && foreign.wsTypes.length === 0,
    `${foreign.ws}, сообщений ${foreign.wsTypes.length}`)
  check("[F1] отказал сервер", refusedBy(guardLines, `refused GET /ws/ui: origin ${foreignQuoted}`))
  const audioStarts = serverLog().filter((aLine) => aLine.includes("[ui:ws] audio_start")).length
  check("[F1] audio_start чужой страницы не исполнен", audioStarts === 0, `строк [ui:ws] audio_start: ${audioStarts}`)
  check("[F2] no-cors POST create-default с чужой страницы не создал noname.gnaural", !existsSync(nonamePath), foreign.post)
  check("[F2] отказал сервер", refusedBy(guardLines, `refused POST /api/projects/create-default: origin ${foreignQuoted}`))
  check("[F3] список папок файлового браузера чужой странице не читается", foreign.fsList.startsWith("blocked"), foreign.fsList)
  check("[F3] отказал файловый браузер", refusedBy(fsLines, `REFUSED GET /fs/list: origin ${foreignQuoted}`))

  // --- прямой запрос с чужим именем хоста ---------------------------------------------------------
  const hostMain = await statusWithHost(sandbox.baseUrl, "/api/fs/info", `evil.test:${PORT}`)
  const hostFs = await statusWithHost(fsUrl, "/fs/roots?provider=local", `evil.test:${new URL(fsUrl).port}`)
  check("[F4] Host: evil.test → 403 (сервер хоста и файловый браузер)", hostMain === 403 && hostFs === 403, `сервер ${hostMain}, файловый браузер ${hostFs}`)

  // --- контроль: та же страница на своём origin ---------------------------------------------------
  const own = await attempt(await blankPageAt(browser, sandbox.baseUrl), PORT, fixture, fsUrl, sandbox.filesDir)
  console.log(`own: ${JSON.stringify(own)}`)
  await sleep(1000)
  check("контроль: страница на своём origin", own.origin === sandbox.baseUrl, own.origin)
  check("контроль: ws /ws/ui открыт, пришёл audio_status", own.ws === "open" && own.wsTypes.includes("audio_status"),
    `${own.ws}, типы ${JSON.stringify(own.wsTypes)}`)
  check("контроль: тот же POST create-default создал noname.gnaural", existsSync(nonamePath), own.post)
  check("контроль: список папок читается", own.fsList.startsWith("read 200"), own.fsList)
  const ownHost = await statusWithHost(sandbox.baseUrl, "/api/fs/info", `localhost:${PORT}`)
  check("контроль: Host: localhost → не 403", ownHost !== 403, String(ownHost))
} catch (error) {
  check("сценарий дошёл до конца", false, error instanceof Error ? error.stack ?? error.message : String(error))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}

console.log(failures === 0 ? "scenario-foreign-origin: OK" : `scenario-foreign-origin: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
