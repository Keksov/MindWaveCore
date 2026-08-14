// Owner 2026-08-14: «в заголовке трека список голосов полностью вытесняет иконки справа».
//
// Пробник меряет НАСТОЯЩИЙ заголовок дорожки в собранном приложении, а не свою копию вёрстки.
// Синтетична здесь ровно одна вещь — длина подписи, то есть та самая переменная, которую менял
// владелец (много голосов = длинный список имён).
//
// Что уже установлено первыми заходами (и опровергло первую версию диагноза):
//   * подпись .tracks-panel__gtrack-header-title сама по себе НИ ПРИ ЧЁМ: у неё overflow: hidden,
//     а значит её автоминимум как flex-элемента и так равен нулю — inline `min-width: auto` против
//     `min-width: 0` дают побайтово одинаковые числа;
//   * разъезжается КОЛОНКА ГРАФИКОВ: .audio-page__gtrack-stack растёт с 1494px до 4188px, заголовок
//     тянется за ней (width: 100%), и шестерёнка честно стоит у правого края — только этот край
//     уехал далеко за пределы окна. Иконки не «спрятаны», они вытолкнуты за горизонтальную прокрутку.
//
// Поэтому пробник примеряет кандидатов НА ЖИВОМ узле и печатает, какой возвращает стопку в окно.
//
// Запуск: node src/probe-header-icons.ts
import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"

// Заведомо шире окна: подпись из десяти имён (~900px при 11px) в окно 1500px ВЛЕЗАЕТ, и первый
// заход намерил четыре одинаковых строки просто потому, что переполнения не было вовсе.
const LONG_LABEL = "Кривая · " + Array.from({ length: 40 }, (_, i) => `Ветер в кронах ${i + 1}`).join(", ")

// Кандидаты примерялись инлайном при поиске причины; здесь остались двое: «как в таблице стилей»
// (правка, которую увидит владелец) и «max-width снят» — воспроизведение дефекта на том же узле,
// чтобы каждый прогон показывал обе стороны, а не только зелёную.
const CANDIDATES: Array<{ name: string; on: "stack" | "header"; css: Record<string, string> }> = [
  { name: "max-width снят (дефект)", on: "stack", css: { maxWidth: "none" } },
]

const VIEWPORTS = [
  { width: 1500, height: 880 },
  { width: 900, height: 700 },
]

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const fixture = await corpusGnauralPath()

const browser = await chromium.launch({ headless: true })
let allOk = true
try {
  const page = await browser.newPage({ viewport: VIEWPORTS[0] })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)

  for (const viewport of VIEWPORTS) {
  await page.setViewportSize(viewport)
  await page.waitForTimeout(1500)
  console.log(`\n--- окно ${viewport.width}x${viewport.height} ---`)

  const results = await page.evaluate(
    ({ aLongLabel, aCandidates }: { aLongLabel: string; aCandidates: typeof CANDIDATES }) => {
      const header = document.querySelector<HTMLElement>(".tracks-panel__gtrack-header")
      const stack = document.querySelector<HTMLElement>(".audio-page__gtrack-stack")
      const scroll = document.querySelector<HTMLElement>(".tracks-panel__scroll")
      if (!header || !stack || !scroll) return null
      const title = header.querySelector<HTMLElement>(".tracks-panel__gtrack-header-title")
      const gears = header.querySelectorAll<HTMLElement>(".tracks-panel__gtrack-header-gear")
      const gear = gears[gears.length - 1]
      if (!title || !gear) return null

      const measure = (aName: string) => {
        const hr = header.getBoundingClientRect()
        const gr = gear.getBoundingClientRect()
        const tr = title.getBoundingClientRect()
        return {
          name: aName,
          stackW: Math.round(stack.getBoundingClientRect().width),
          headerW: Math.round(hr.width),
          titleW: Math.round(tr.width),
          gearRight: Math.round(gr.right),
          // Иконка видна, только если её правый край лежит внутри ВИДИМОЙ области прокрутки: у
          // .tracks-panel__scroll overflow: auto, и всё, что правее его клиентской ширины, доступно
          // лишь горизонтальной прокруткой — для владельца это и есть «иконок нет».
          visible: gr.width > 0 && gr.right <= scroll.getBoundingClientRect().right + 0.5,
          scrollOverflow: scroll.scrollWidth - scroll.clientWidth,
          ellipsised: title.scrollWidth > title.clientWidth,
        }
      }

      const original = title.textContent
      const baseline = measure("короткая подпись, как есть")

      title.textContent = aLongLabel
      const rows = [measure("длинная подпись, стиль из CSS")]
      for (const c of aCandidates) {
        const el = c.on === "stack" ? stack : header
        const saved: Record<string, string> = {}
        for (const [k, v] of Object.entries(c.css)) {
          saved[k] = el.style.getPropertyValue(k)
          ;(el.style as unknown as Record<string, string>)[k] = v
        }
        rows.push(measure(`длинная подпись, ${c.name}`))
        for (const k of Object.keys(c.css)) (el.style as unknown as Record<string, string>)[k] = saved[k] ?? ""
      }
      title.textContent = original

      return { baseline, rows }
    },
    { aLongLabel: LONG_LABEL, aCandidates: CANDIDATES },
  )

  if (results === null) {
    console.log("НЕ ПРОШЛО: заголовок дорожки, стопка, подпись или шестерёнка не найдены в DOM")
    allOk = false
  } else {
    const line = (m: (typeof results.rows)[number]): string =>
      `${m.name.padEnd(32)} стопка ${String(m.stackW).padStart(5)}  заголовок ${String(m.headerW).padStart(5)}` +
      `  подпись ${String(m.titleW).padStart(5)}${m.ellipsised ? " (…)" : "    "}` +
      `  прав.край иконки ${String(m.gearRight).padStart(5)}  гориз.прокрутка ${String(m.scrollOverflow).padStart(5)}` +
      `  -> ${m.visible ? "ВИДНА" : "ЗА ЭКРАНОМ"}`

    console.log(line(results.baseline))
    for (const r of results.rows) console.log(line(r))

    const shipped = results.rows[0]!
    const defect = results.rows[1]!
    const ok =
      results.baseline.visible && // короткая подпись не сломана правкой
      shipped.visible &&
      shipped.ellipsised && // длинная подпись именно обрезана, а не растянула бар
      shipped.scrollOverflow === 0 &&
      !defect.visible // и дефект на этом же узле по-прежнему воспроизводится, если снять max-width
    console.log(ok ? "ПРОШЛО" : "НЕ ПРОШЛО: см. числа выше")
    if (!ok) allOk = false
  }
  }
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
if (!allOk) process.exitCode = 1
