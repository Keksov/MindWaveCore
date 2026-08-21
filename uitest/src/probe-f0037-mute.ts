// Триаж F-0037: тумблер «Без звука» в «Редакторе трека» не переключается (T-34, 23/24).
//
// Три опыта, и каждый отделяет одно от другого:
//   [A] mute ПЕРВЫМ действием, модель чистая — «сломано всегда» против «сломано после правок».
//   [C] mute доехал, и ТОЛЬКО ПОТОМ правка модели — правка вызывает write-through и перезагрузку
//       расписания. Если mute отваливается здесь, дело не в гонке и не в порядке жестов: значит
//       перезагруженное расписание не несёт voiceState вовсе.
//   [B] порядок T-34 (правка -> переименование -> mono -> mute) — воспроизведение находки.
// Ожидание везде долгое (до 20 с), чтобы «не доехало» нельзя было списать на срок (F-0001).
//
// Инструментовка: запросы к проектному хранилищу (voiceState живёт секцией проекта, не в .gnaural),
// консоль (info «[undo-diag] schedule object replaced …» показывает, ЧЕМ заменено расписание:
// «voice-state patch» — оптимистичное применение, «load fetch» — перезагрузка) и тосты Quasar.
//
// Запуск: node src/probe-f0037-mute.ts   (раннер node, не bun)
import { chromium, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"

const line = (aText: string): void => console.log(aText)

const sandbox = await startSandboxServer({})
const browser = await chromium.launch({ headless: true })

const net: string[] = []
const logs: string[] = []

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  await page.addInitScript(() => {
    const floats: Record<string, { x: number; y: number; w: number; h: number }> = {
      "track-editor": { x: 20, y: 200, w: 820, h: 780 },
      "track-history": { x: 870, y: 200, w: 400, h: 420 },
    }
    for (const [panelId, rect] of Object.entries(floats)) {
      localStorage.setItem(`mindwave-panel-${panelId}-mode`, "floating")
      localStorage.setItem(`mindwave-panel-${panelId}-float`, JSON.stringify(rect))
    }
  })

  page.on("request", (aReq) => {
    const u = aReq.url()
    if (u.includes("/api/project")) net.push(`-> ${aReq.method()} ${u.replace(sandbox.baseUrl, "")}`)
  })
  page.on("response", (aRes) => {
    const u = aRes.url()
    if (u.includes("/api/project")) net.push(`<- ${aRes.status()} ${u.replace(sandbox.baseUrl, "")}`)
  })
  page.on("console", (aMsg) => {
    const t = aMsg.text()
    if (/voice-state|undo-diag|gtrack|saveEdits/iu.test(t)) logs.push(`[${aMsg.type()}] ${t}`)
  })
  page.on("pageerror", (aErr) => logs.push(`[pageerror] ${String(aErr)}`))

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await preloadFixture(page, fixture)
  await page.waitForTimeout(1500)

  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 5000 })
  const view = page.locator(".track-editor-view")
  await view.waitFor({ timeout: 10_000 })

  const firstBody = view.locator(".track-editor-view__voice-body").first()
  if (!(await firstBody.isVisible().catch(() => false))) {
    await view.locator(".q-expansion-item").first().locator(".q-item").first().click()
    await page.waitForTimeout(400)
  }
  await firstBody.waitFor({ timeout: 5000 })
  const nameInput = firstBody.locator("input").first()
  const monoToggle = firstBody.locator('.q-toggle:has-text("Моно")')
  const muteToggle = firstBody.locator('.q-toggle:has-text("Без звука")')
  const cell = view.locator('td[data-step-field="baseFreq"][data-step-row] input').first()
  await cell.waitFor({ timeout: 10_000 })

  const waitFlip = async (aToggle: Locator, aFrom: string | null, aMs: number): Promise<string | null> => {
    const deadline = Date.now() + aMs
    for (;;) {
      const v = await aToggle.getAttribute("aria-checked")
      if (v !== aFrom || Date.now() >= deadline) return v
      await page.waitForTimeout(200)
    }
  }

  const report = async (aLabel: string, aBefore: string | null, aAfter: string | null, aMs: number): Promise<void> => {
    line(`\n=== ${aLabel} ===`)
    line(`aria-checked: ${aBefore} -> ${aAfter}  ${aAfter !== aBefore ? `ДОЕХАЛО за ${aMs} мс` : "НЕ ДОЕХАЛО"}`)
    line(`запросы к проектному хранилищу (${net.length}):`)
    for (const n of net) line(`   ${n}`)
    line(`консоль (${logs.length}):`)
    for (const l of logs.slice(0, 10)) line(`   ${l}`)
    const toasts = await page.locator(".q-notification").allInnerTexts().catch(() => [])
    line(`тосты Quasar: ${toasts.length === 0 ? "нет" : JSON.stringify(toasts)}`)
  }

  // --- [A] mute первым действием, модель чистая -------------------------------------------------
  net.length = 0
  logs.length = 0
  const a0 = await muteToggle.getAttribute("aria-checked")
  let t0 = Date.now()
  await muteToggle.click()
  const a1 = await waitFlip(muteToggle, a0, 20_000)
  await report("[A] mute первым действием (модель чистая)", a0, a1, Date.now() - t0)

  // --- [C] РЕШАЮЩИЙ: mute уже доехал, теперь правим МОДЕЛЬ ---------------------------------------
  net.length = 0
  logs.length = 0
  await cell.fill(String(Number(await cell.inputValue()) + 11))
  await cell.press("Enter")
  await page.waitForTimeout(7000) // дать write-through и его перезагрузке приземлиться
  const c1 = await muteToggle.getAttribute("aria-checked")
  line("\n=== [C] mute доехал, затем ОДНА правка модели ===")
  line(
    `aria-checked: ${a1} -> ${c1}  ` +
      (c1 === a1 ? "УДЕРЖАЛСЯ" : "*** ОТВАЛИЛСЯ: перезагрузка расписания стёрла mute ***"),
  )
  line(`консоль (${logs.length}):`)
  for (const l of logs.slice(0, 10)) line(`   ${l}`)

  // Что при этом ЛЕЖИТ в проектном хранилище: если там muted=true, а тумблер показывает false —
  // расходятся не «клик и запись», а ЗАПИСЬ И КАРТИНКА. Рендер читает ту же секцию (server.ts:374,
  // 601), то есть звук пойдёт замьюченным, а интерфейс скажет «не замьючен».
  const projectId = (net.find((n) => n.includes("id=")) ?? "").replace(/^.*id=([^&]+).*$/u, "$1")
  const stored = await page.evaluate(async (aId: string) => {
    const r = await fetch(`/api/projects/section?id=${aId}&name=voiceState`)
    return r.ok ? JSON.stringify(await r.json()) : `HTTP ${r.status}`
  }, projectId)
  line(`тумблер показывает: ${c1}`)
  line(`в проектном хранилище (voiceState): ${stored}`)

  // --- [B] порядок T-34 --------------------------------------------------------------------------
  net.length = 0
  logs.length = 0
  await nameInput.fill("voice renamed by probe")
  await nameInput.press("Enter")
  await page.waitForTimeout(500)
  await monoToggle.click()
  await page.waitForTimeout(500)
  const b0 = await muteToggle.getAttribute("aria-checked")
  t0 = Date.now()
  await muteToggle.click()
  const b1 = await waitFlip(muteToggle, b0, 20_000)
  await report("[B] mute после правки+переименования+mono (порядок T-34)", b0, b1, Date.now() - t0)
} finally {
  await browser.close()
  await sandbox.stop()
}
