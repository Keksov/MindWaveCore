// pcm-viz PCV2.4 — ЗАМОК T-172 (QA-I95): сервер старой сборки не знает сводок клипов — одна подсказка, клипов нет,
// редактор работает.
//
// PCV-D13: «Клиент распознаёт хвост `API route not found` для `AudioApiError` … и выключает клипы и новые графики
// с одной подсказкой «сервер старой сборки» — остальной редактор работает (урок «новая ручка ломает mounted»).»
//
//   1. страница открывается с перехватом `/api/audio/clip-summary`: ответ 404 `{"error":"API route not found"}` —
//      ровно то, что отвечает хвост каркаса HostKitCore на неизвестный /api-путь (createHostFetch);
//   2. раскладка: бинауральная + 21Nature + 26Nature (две PCM-дорожки «Громкости» — запросов несколько);
//   3. запросы сводок были (ворота пройдены, а не обойдены), но не больше предела параллельности стора (3): после
//      первого «нет ручки» сеть больше не трогается;
//   4. подсказка «сервер этой сборки не умеет считать сводки» — ровно одна;
//   5. капсул нет: 21Nature после конца клипа закрашен обычной заливкой;
//   6. редактор работает: Ctrl-драг вершины запуска 21Nature меняет её громкость (хит-тест приложения).
//
// КОНТРОЛЬ: без перехвата той же раскладке капсулы приходят — это держит T-170; здесь «капсул нет» отличимо от
// «ещё не пришли» тем, что перехват УЖЕ ответил (шаг 3) и подсказка показана (шаг 4).
//
// Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui. Звук не запускается.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-clips-old-server.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  baseLane, binauralVoice, clipSummary, firstOpen, forestSandbox, geometryOf, inkCount, laneCanvas, meanVol, openForest,
  pcmVoice, putSection, readCanvas, volumeLane, waitFor,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3430)
const WIN = { startSec: 100, endSec: 120 }
const HINT = "сервер этой сборки не умеет считать сводки"

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-clips-old-server-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const short = pcmVoice(voices, "21Nature.wav")
  const long = pcmVoice(voices, "26Nature.wav")
  const clipSec = (await clipSummary(sandbox, short.audioFilePath)).durationSec ?? 0
  const launch = short.entries.find((aE) => aE.startSec > WIN.startSec + 2 && aE.startSec + clipSec + 6 < WIN.endSec)
  if (launch === undefined) throw new Error("у 21Nature нет запуска в окне")
  const soundEnd = launch.startSec + clipSec
  info(`21Nature: запуск ${launch.startSec.toFixed(3)} с, клип ${clipSec.toFixed(3)} с (сводку сервер этой сборки умеет — её прячет перехват страницы)`)

  const lanesStatus = await putSection(sandbox, projectId, "gtrackLanes", { lanes: [baseLane(1, binauralVoice(voices).id), volumeLane(2, short.id), volumeLane(3, long.id)] })
  const viewStatus = await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })
  check("раскладка и окно записаны в проект песочницы", lanesStatus === 200 && viewStatus === 200, `${lanesStatus}/${viewStatus}`)

  let intercepted = 0
  const page: Page = await openForest(browser, sandbox, fixture, async (aPage) => {
    await aPage.route("**/api/audio/clip-summary**", async (aRoute) => {
      intercepted += 1
      await aRoute.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "API route not found" }) })
    })
  })
  const canvas = laneCanvas(page, 2)
  await canvas.waitFor({ timeout: 60_000 })
  await waitFor(async () => intercepted, (aN) => aN > 0, 30_000)
  await page.waitForTimeout(4000) // все запросы, что вообще пойдут, успевают; подсказка — показаться
  check("[3] запросы сводок были и получили «нет ручки»", intercepted >= 1, `перехвачено ${intercepted}`)
  check("[3] после первого «нет ручки» сеть не трогается (не больше предела параллельности 3)", intercepted <= 3, `перехвачено ${intercepted}`)
  const hints = await page.locator(".q-notification", { hasText: HINT }).count()
  check("[4] подсказка «сервер старой сборки» — ровно одна", hints === 1, `подсказок ${hints}`)

  const px = await readCanvas(canvas)
  const g = geometryOf(px, WIN)
  const silent = inkCount(px, g.timeToX(soundEnd + 0.4), g.timeToX(WIN.endSec - 0.4), g.yOf(meanVol(launch) * 0.5), g.y0 - 2)
  check("[5] капсул нет: после конца клипа — обычная заливка", silent.total > 500 && silent.ink > silent.total * 0.9, `${silent.ink}/${silent.total}`)

  // --- 6. Редактор работает: Ctrl-драг вершины запуска вверх ---
  await canvas.scrollIntoViewIfNeeded()
  const box = (await canvas.boundingBox())!
  const vx = g.timeToX(launch.startSec)
  const vy = g.yOf(meanVol(launch))
  const tip = async (): Promise<string> => await page.evaluate(() => [...document.querySelectorAll(".gtrack-view__tooltip-grid")].map((aG) => aG.textContent ?? "").join(" | "))
  const overVertex = async (): Promise<boolean> => await canvas.evaluate((aEl) => aEl.classList.contains("gtrack-view__canvas--point"))
  await page.mouse.move(box.x + vx, box.y + vy)
  const hit = await waitFor(overVertex, (aOn) => aOn, 3000)
  const before = await tip()
  check("[6] курсор над вершиной запуска (хит-тест приложения)", hit, before.slice(0, 100))
  await page.keyboard.down("ControlOrMeta")
  await page.mouse.down()
  for (let i = 1; i <= 8; i += 1) await page.mouse.move(box.x + vx, box.y + vy - (i * 20) / 8)
  await page.mouse.up()
  await page.keyboard.up("ControlOrMeta")
  await page.mouse.move(box.x + 2, box.y + 2)
  await page.waitForTimeout(600)
  let after = ""
  for (let y = 4; y < box.height - 4; y += 3) {
    await page.mouse.move(box.x + vx, box.y + y)
    if (await overVertex()) {
      after = await tip()
      break
    }
  }
  const lr = (aText: string): string | undefined => /L\/R\s*([\d.]+ \/ [\d.]+)/u.exec(aText)?.[1]
  check("[6] Ctrl-драг вершины поменял её громкость", lr(before) !== undefined && lr(after) !== undefined && lr(before) !== lr(after), `L/R ${lr(before)} → ${lr(after)}`)
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-clips-old-server", "старый сервер — одна подсказка, клипов нет, правка вершин работает")
