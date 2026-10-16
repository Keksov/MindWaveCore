// Мера шага PVF4.1 (pcm-voice-file-ref, F-0036 / QA-I43): ЧТО отвечает правило «годная ли это
// ссылка на аудиофайл этого документа» на четырёх входах — и СКОЛЬКО этот ответ стоит.
//
// Правило спрашивает парсер (PVF-D3): кандидат-документ уходит в validateEditorDocument, и у голоса
// в разобранном ответе смотрится audioFilePath. Пробник дёргает НЕ свою копию этого кода, а живую
// поверхность — набирает ссылку в поле «Аудиофайл голоса» и нажимает Enter (правило
// «зови настоящую функцию»: переписанный помощник в пробнике уже дважды давал уверенный неверный
// диагноз).
//
// Четыре входа, и четвёртый — тот, ради которого мера и делается:
//   1) относительный СУЩЕСТВУЮЩИЙ (nature-b.wav)          — обязан пройти;
//   2) абсолютный СУЩЕСТВУЮЩИЙ (…\files\PcmVoiceRef\…)    — обязан пройти;
//   3) несуществующий (nature-zzz.wav)                    — обязан быть отвергнут;
//   4) ВЫВОДЯЩИЙ ЗА baseDir (..\outside.wav)              — файл ЕСТЬ, но лежит выше каталога
//      расписания, и парсер такой путь гасит (GnauralSchedule.pas:790-802). Отказ здесь обязан
//      быть отказом ПРАВИЛА, а не «файла нет» — иначе правило проверено не полностью.
//
// Цена: длительность POST /api/audio/editor/validate (внутри — запуск Gnaural.exe). Ответ на вопрос
// риска плана «цена проверки»: годится ли она на КАЖДУЮ фиксацию имени.
//
// Запуск: node src/probe-pcm-audio-ref.ts [--headed]   (раннер node, не bun)
// Порт: HK_UITEST_PORT (по умолчанию 3399 — свой, F-0001).
import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"

import { chromium, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { AUDIO_A, AUDIO_B, AUDIO_OUTSIDE, createPcmFixtureSandbox } from "./pcm-voice-fixture.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKeyPrefix } from "./hosts.ts"

const PORT = uitestPort(3399)
const headed = process.argv.includes("--headed")

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}

const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => setTimeout(aResolve, aMs))

// ---------- наблюдатели: цена проверки и раунды записи --------------------------------------------
const validateMs: number[] = []
let savesStarted = 0
let savesFinished = 0
let lastNetworkAt = 0

const wirePage = (aPage: Page): void => {
  const startedAt = new Map<string, number>()
  aPage.on("request", (aReq) => {
    const url = aReq.url()
    if (url.includes("/api/audio/editor/validate")) startedAt.set(String(aReq), Date.now())
    if (url.includes("/api/audio/editor/save")) savesStarted += 1
    if (url.includes("/api/audio/")) lastNetworkAt = Date.now()
  })
  aPage.on("response", (aRes) => {
    const url = aRes.url()
    if (url.includes("/api/audio/editor/validate")) {
      const began = startedAt.get(String(aRes.request()))
      if (began !== undefined) validateMs.push(Date.now() - began)
    }
    if (url.includes("/api/audio/editor/save")) savesFinished += 1
    if (url.includes("/api/audio/")) lastNetworkAt = Date.now()
  })
}

/** Затишье сети от жеста (условие, не пауза) — как в замке T-59. */
const settle = async (aFrom: number, aTimeoutMs = 30_000): Promise<void> => {
  const deadline = Date.now() + aTimeoutMs
  for (;;) {
    const quietFor = Date.now() - Math.max(aFrom, lastNetworkAt)
    if ((savesStarted === savesFinished && quietFor >= 2000) || Date.now() >= deadline) return
    await sleep(120)
  }
}

const sandboxDir = await createPcmFixtureSandbox("probe-pcm-audio-ref")
const sandbox = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser = await chromium.launch({ headless: !headed })

try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  await context.addInitScript((aKeyPrefix: string) => {
    localStorage.setItem(`${aKeyPrefix}panel-track-editor-mode`, "floating")
    localStorage.setItem(
      `${aKeyPrefix}panel-track-editor-float`,
      JSON.stringify({ x: 40, y: 60, w: 900, h: 900 }),
    )
  }, viewKeyPrefix())
  const page = await context.newPage()
  wirePage(page)

  const fixture = sandbox.fixturePaths[0]
  if (fixture === undefined) throw new Error("нет фикстур в песочнице")
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await preloadFixture(page, fixture)

  const fileVoiceDescription = async (aVoiceId: number): Promise<string> => {
    const xml = await readFile(fixture, "utf8").catch(() => "")
    for (const m of xml.matchAll(/<voice\b[^>]*>([\s\S]*?)<\/voice>/gu)) {
      const body = m[1] ?? ""
      const id = /<id>\s*(-?\d+)\s*<\/id>/u.exec(body)?.[1]
      if (id === undefined || Number(id) !== aVoiceId) continue
      return (/<description>([\s\S]*?)<\/description>/u.exec(body)?.[1] ?? "").trim()
    }
    return "(голос не найден)"
  }

  await page.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  const view = page.locator(".track-editor-view")
  await view.waitFor({ timeout: 20_000 })
  const pcmItem = view.locator(".q-expansion-item").nth(1)
  const pcmBody = pcmItem.locator(".track-editor-view__voice-body")
  if (!(await pcmBody.isVisible().catch(() => false))) {
    await pcmItem.locator(".q-item").first().click()
  }
  await pcmBody.waitFor({ timeout: 10_000 })
  const nameInput = pcmBody.locator("input").first()
  await nameInput.waitFor({ timeout: 10_000 })

  /** Один вход правила: набрать ссылку, зафиксировать, снять ответ поверхности и файла. */
  const measure = async (aReference: string): Promise<{ accepted: boolean; inFile: string; refused: boolean }> => {
    const from = Date.now()
    await nameInput.fill(aReference)
    await nameInput.press("Enter")
    await settle(from)
    const refused = await pcmBody.locator(".q-field--error").first().isVisible().catch(() => false)
    return { accepted: !refused, inFile: await fileVoiceDescription(1), refused }
  }

  const docDir = dirname(fixture)
  const absoluteExisting = join(docDir, AUDIO_A)

  console.log("\n[1] относительный СУЩЕСТВУЮЩИЙ")
  const relative = await measure(AUDIO_B)
  check("принят и доехал до файла", relative.accepted && relative.inFile === AUDIO_B,
    `в файле «${relative.inFile}», отказ показан: ${relative.refused ? "да" : "нет"}`)

  console.log("\n[2] абсолютный СУЩЕСТВУЮЩИЙ")
  const absolute = await measure(absoluteExisting)
  check("принят и доехал до файла", absolute.accepted && absolute.inFile === absoluteExisting,
    `в файле «${absolute.inFile}», отказ показан: ${absolute.refused ? "да" : "нет"}`)

  console.log("\n[3] НЕСУЩЕСТВУЮЩИЙ")
  const missing = await measure("nature-zzz.wav")
  check("отвергнут видимо, файл не тронут", missing.refused && missing.inFile === absoluteExisting,
    `в файле «${missing.inFile}», отказ показан: ${missing.refused ? "да" : "нет"}`)

  console.log(`\n[4] ВЫВОДЯЩИЙ ЗА baseDir (файл ${AUDIO_OUTSIDE} существует уровнем выше)`)
  const outside = await measure(`..\\${AUDIO_OUTSIDE}`)
  check("отвергнут видимо, файл не тронут", outside.refused && outside.inFile === absoluteExisting,
    `в файле «${outside.inFile}», отказ показан: ${outside.refused ? "да" : "нет"}`)

  console.log("\n[цена] длительность POST /api/audio/editor/validate (внутри — запуск Gnaural.exe)")
  const sorted = [...validateMs].sort((a, b) => a - b)
  const median = sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)]!
  console.log(`  вызовов: ${validateMs.length}; мс: ${validateMs.join(", ")}; медиана ${median} мс`)
  check("проверка укладывается в такт фиксации (< 1500 мс медиана)", median < 1500, `медиана ${median} мс`)
} finally {
  await browser.close().catch(() => {})
  await sandbox.stop()
}

console.log(failures === 0 ? "probe-pcm-audio-ref: OK" : `probe-pcm-audio-ref: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
