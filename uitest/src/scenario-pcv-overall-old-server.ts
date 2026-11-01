// pcm-viz PCV3.6 — ЗАМОК T-183 (QA-I99): общие графики клипов на сервере старой сборки.
//
// PCV-D13: «Клиент распознаёт хвост `API route not found` … и выключает клипы и новые графики с одной подсказкой
// «сервер старой сборки» — остальной редактор работает.» PCV-D21: «старый сервер — кривых [слоёв] нет, одна
// подсказка». Две сборки старее нынешней, обе бывают у владельца на месте:
//
//   (а) сервер не знает сводок клипов (`/api/audio/clip-summary` → 404 «API route not found»). Все три общих графика
//       включены в секции проекта: страница их показывает, они запрашивают сводки, ответ «нет ручки» — и графиков
//       больше нет ни на экране, ни в «Скрытых дорожках» (восстанавливать нечего); запросов — не больше предела
//       параллельности стора (3); подсказка «не умеет считать сводки» — ровно одна; дорожка «Базы» на месте;
//   (б) сервер знает сводки, но не уровни (`/api/audio/solo-levels` → 404): партитура на месте со всеми строками, но
//       без кривых слоёв (data-score-levels = none); запросов уровней — не больше двух (по одному на слой), подсказка
//       «кривые слоёв недоступны» — ровно одна; «Громкость по голосам» (ей нужны только сводки) работает: 30 голосов.
//
// КОНТРОЛЬ: без перехватов те же графики на той же сборке есть и с кривыми — это держат T-179…T-182; здесь «графиков
// нет» отличимо от «ещё не пришли» тем, что перехват УЖЕ ответил и подсказка показана.
//
// Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui. Звук не запускается.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-pcv-overall-old-server.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, say } from "./et-scenario-kit.ts"
import { baseLane, binauralVoice, firstOpen, forestSandbox, laneCanvas, openForest, putSection, waitFor } from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3452)
const SUMMARY_HINT = "сервер этой сборки не умеет считать сводки"
const LEVELS_HINT = "Кривые слоёв в «Партитуре» недоступны"
const GRAPH_NAMES = ["Партитура", "Громкость по голосам", "Стерео-карта"]
const HIDDEN_BUTTON = 'button[aria-label="Скрытые дорожки"]'
const notFound = JSON.stringify({ error: "API route not found" })

/** Строки списка «Скрытые дорожки» (кнопки нет — список пуст). */
const hiddenItems = async (aPage: Page): Promise<string[]> => {
  const button = aPage.locator(HIDDEN_BUTTON).first()
  if ((await button.count()) === 0) return []
  await button.click()
  await aPage.locator(".q-menu .q-item").first().waitFor({ timeout: 10_000 }).catch(() => undefined)
  const items = await aPage.evaluate(() => [...document.querySelectorAll(".q-menu .q-item")].map((aEl) => (aEl.textContent ?? "").trim()))
  await aPage.keyboard.press("Escape")
  await aPage.waitForTimeout(300)
  return items
}

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv-overall-old-server-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const status = [
    await putSection(sandbox, projectId, "gtrackLanes", { lanes: [baseLane(1, binauralVoice(voices).id)] }),
    await putSection(sandbox, projectId, "overallGraphs", {
      wave: false, spectrum: false, waveHidden: false, spectrumHidden: false,
      graphs: { score: { folded: false, hidden: false }, "voice-levels": { folded: false, hidden: false }, "stereo-map": { folded: false, hidden: false } },
    }),
  ]
  check("раскладка и три общих графика клипов включены в секциях проекта", status.every((aS) => aS === 200), status.join("/"))

  // --- (а) нет ручки сводок ---
  {
    let intercepted = 0
    const page: Page = await openForest(browser, sandbox, fixture, async (aPage) => {
      await aPage.route("**/api/audio/clip-summary**", async (aRoute) => {
        intercepted += 1
        await aRoute.fulfill({ status: 404, contentType: "application/json", body: notFound })
      })
    })
    await laneCanvas(page, 1).waitFor({ timeout: 60_000 })
    await waitFor(async () => intercepted, (aN) => aN > 0, 30_000)
    await page.waitForTimeout(4000) // все запросы, что вообще пойдут, успевают; подсказка — показаться
    check("(а) запросы сводок были и получили «нет ручки»", intercepted >= 1, `перехвачено ${intercepted}`)
    check("(а) после первого «нет ручки» сеть не трогается (не больше предела параллельности 3)", intercepted <= 3, `перехвачено ${intercepted}`)
    const shown = [
      await page.locator("[data-overall-score]").count(),
      await page.locator("[data-overall-voice-levels]").count(),
      await page.locator("[data-overall-stereo-map]").count(),
    ]
    check("(а) ни одного общего графика клипов на экране", shown.every((aN) => aN === 0), shown.join("/"))
    const hidden = await hiddenItems(page)
    check("(а) в «Скрытых дорожках» их тоже нет — восстанавливать нечего", GRAPH_NAMES.every((aName) => !hidden.some((aItem) => aItem.includes(aName))), hidden.join(" | ") || "(пусто)")
    const hints = await page.locator(".q-notification", { hasText: SUMMARY_HINT }).count()
    check("(а) подсказка «сервер старой сборки» — ровно одна", hints === 1, `подсказок ${hints}`)
    check("(а) редактор работает: дорожка «Базы» на экране", (await laneCanvas(page, 1).count()) === 1)
    await page.close()
  }

  // --- (б) сводки есть, уровней нет ---
  {
    let intercepted = 0
    const page: Page = await openForest(browser, sandbox, fixture, async (aPage) => {
      await aPage.route("**/api/audio/solo-levels**", async (aRoute) => {
        intercepted += 1
        await aRoute.fulfill({ status: 404, contentType: "application/json", body: notFound })
      })
      // Подсказка живёт 10 с, а ожидание «Громкости по голосам» под нагрузкой дольше — счёт на экране в конце
      // промахивался (0 подсказок в прогоне по два, PCV3.9). Страница сама запоминает каждую показанную подсказку.
      await aPage.addInitScript((aHint) => {
        const seen = new WeakSet<Element>()
        const w = window as unknown as { __levelsHints: number }
        w.__levelsHints = 0
        setInterval(() => {
          for (const el of document.querySelectorAll(".q-notification")) {
            if (!seen.has(el) && (el.textContent ?? "").includes(aHint)) { seen.add(el); w.__levelsHints += 1 }
          }
        }, 200)
      }, LEVELS_HINT)
    })
    const score = page.locator("[data-overall-score]")
    await score.waitFor({ timeout: 60_000 })
    await waitFor(async () => intercepted, (aN) => aN > 0, 60_000)
    const voicesReady = await waitFor(async () => Number(await page.locator("[data-overall-voice-levels]").getAttribute("data-voice-levels-voices")), (aN) => aN === 30, 120_000)
    await page.waitForTimeout(2000)
    check("(б) запросы уровней были и получили «нет ручки», не больше одного на слой", intercepted >= 1 && intercepted <= 2, `перехвачено ${intercepted}`)
    check("(б) партитура на месте со всеми строками", (await score.getAttribute("data-score-rows")) === "30")
    check("(б) кривых слоёв нет", (await score.getAttribute("data-score-levels")) === "none", String(await score.getAttribute("data-score-levels")))
    const hints = await page.evaluate(() => (window as unknown as { __levelsHints: number }).__levelsHints)
    check("(б) подсказка «кривые слоёв недоступны» — ровно одна", hints === 1, `подсказок ${hints}`)
    check("(б) «Громкость по голосам» работает (ей нужны только сводки): 30 голосов", voicesReady === 30, String(voicesReady))
    await page.close()
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("scenario-pcv-overall-old-server", "старый сервер: без сводок общих графиков клипов нет, без уровней — партитура без кривых; по одной подсказке")
