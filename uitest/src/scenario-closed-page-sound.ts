// T-271 — замок F-0186: ЗАКРЫЛИ ПОСЛЕДНЮЮ СТРАНИЦУ — ЗВУК ОСТАНОВЛЕН; ВЫГРУЗИЛ ВКЛАДКУ БРАУЗЕР — ИГРАЕТ ДАЛЬШЕ.
//
// Правила прощания стережёт юнит (`GnauralCore/server/server-ws.test.ts`), срок — `page-absence.test.ts`. Здесь то, чего
// юнит не видит: настоящая страница настоящего браузера успевает попрощаться, сервер её слышит, движок замолкает.
//
//   1. вкладка погибла (chrome://crash) — прощания нет, и через срок с запасом движок играет. Это и контроль: сервер без
//      единой страницы сам по себе звук не гасит, значит, во второй части его погасило прощание;
//   2. страницу перезагрузили — она вернулась, движок играет;
//   3. страницу закрыли — движок играет ещё весь срок и только потом останавливается.
//
// Состояние движка спрашивается своим сокетом: сервер шлёт `audio_status` на открытии. Такой сокет сервер считает
// страницей, поэтому, пока идёт срок (часть 3), его не открываем, а ждём строку в выводе сервера.
// Файл почти беззвучный и длиннее прогона. Нужен живой движок. Прогон — около 75 с: два настоящих срока.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-closed-page-sound.ts [--headed]
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { check, finish, gnauralXml, info, newRunMark, openAppWindow, say, sleep, transportButton, waitUntil } from "./et-scenario-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { countLines, logSize, logTail } from "./ws-break-stand.ts"

const headed = process.argv.includes("--headed")
/** `PAGE_ABSENCE_MS` сервера (`GnauralCore/server/page-absence.ts`): раннер — node, серверный модуль ему не импортировать. */
const ABSENCE_MS = 30_000
const STOPPED_LINE = "[audio] все страницы закрыты"

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий запускает движок")
const mark = newRunMark()
const sandbox = await startSandboxServer({
  port: uitestPort(3427), sandboxDir: join(tmpdir(), "mindwave-uitest", `closed-page-sound-${Date.now()}-${process.pid}`),
})
const file = join(sandbox.filesDir, `closed-page-${mark}.gnaural`)
await writeFile(file, gnauralXml(mark, [{ name: mark, entries: [[600, 120, 4]] }]).replaceAll("0.5\"", "0.0005\""), "utf8")

/** Состояние транспорта из первого `audio_status` нового сокета. */
const transportState = async (): Promise<string> =>
  await new Promise((aResolve) => {
    const socket = new WebSocket(`${sandbox.baseUrl.replace(/^http/u, "ws")}/ws/ui`)
    const done = (aState: string): void => { clearTimeout(limit); aResolve(aState); socket.close() }
    const limit = setTimeout(() => { done("нет ответа за 10 с") }, 10_000)
    socket.onmessage = (aEvent) => {
      const message = JSON.parse(String(aEvent.data)) as { type?: string; transportState?: string }
      if (message.type === "audio_status") done(String(message.transportState))
    }
    socket.onerror = () => { done("сокет не открылся") }
  })
const stoppedByServer = (aOffset: number): boolean => countLines(logTail(sandbox.serverLogPath, aOffset), STOPPED_LINE) > 0

const browser = await chromium.launch({ headless: !headed })
try {
  const first = await openAppWindow(browser, sandbox)
  await preloadFixture(first.page, file)
  check("до Пуска движок молчит", (await transportState()) === "idle")
  await transportButton(first.page, "play_arrow").click({ timeout: 15_000 })
  const started = await waitUntil(transportState, (aState) => aState === "playing", 30_000, 500)
  check("Пуск: движок играет", started.ok, `${started.value}, ${started.ms} мс`)

  say("\n1. Вкладка погибла")
  const beforeCrash = logSize(sandbox.serverLogPath)
  const crashed = new Promise((aResolve) => { first.page.once("crash", aResolve) })
  void first.page.goto("chrome://crash").catch(() => undefined)
  await crashed
  await sleep(ABSENCE_MS + 5_000)
  check("срок прошёл — движок играет", (await transportState()) === "playing" && !stoppedByServer(beforeCrash))

  say("\n2. Перезагрузка, затем 3. закрытие")
  const second = await openAppWindow(browser, sandbox, { context: first.context })
  const goodbyes = (aOffset: number): number => countLines(logTail(sandbox.serverLogPath, aOffset), "[ui:ws] audio_page_closing")
  const beforeReload = logSize(sandbox.serverLogPath)
  await second.page.reload({ waitUntil: "load" })
  const said = await waitUntil(async () => goodbyes(beforeReload), (aCount) => aCount > 0, 10_000)
  check("перезагружаясь, страница попрощалась", said.ok)
  await transportButton(second.page, "stop").waitFor({ timeout: 30_000 })
  check("после перезагрузки движок играет", (await transportState()) === "playing")

  const beforeClose = logSize(sandbox.serverLogPath)
  const closedAt = Date.now()
  await second.page.close()
  const stopped = await waitUntil(async () => stoppedByServer(beforeClose), (aDone) => aDone, ABSENCE_MS * 3, 250)
  const waitedMs = Date.now() - closedAt
  info(`от закрытия до остановки: ${(waitedMs / 1000).toFixed(1)} с`)
  check("страницу закрыли — сервер остановил звук", stopped.ok)
  check("не раньше срока", waitedMs >= ABSENCE_MS - 500)
  const idle = await waitUntil(transportState, (aState) => aState === "idle", 10_000, 250)
  check("движок молчит", idle.ok, idle.value)
  check("ошибок страниц нет", first.errors.length + second.errors.length === 0, [...first.errors, ...second.errors].slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

finish("scenario-closed-page-sound", "закрытая страница уносит звук с собой, погибшая вкладка — нет")
