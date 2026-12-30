// Замок плана docs/voice-block-restore (шаг VBR2.1, VBR-D1…D4; находка F-0137, инвариант QA-I113).
//
// Владелец 2026-11-27 (треб. 2), «Баг: возвращать прежний блок»: «Отмена удаления голоса возвращает в файл его прежний
// блок байт в байт: все теги, их порядок и значения, включая voice_mute. Откат до базы — снова байт в байт (ZAC-D5).»
//
// Что было: удалённый и возвращённый отменой голос писался в файл НОВЫМ блоком из модели (serializeVoiceBlock): теги
// <id> <type> <description> <voice_mute>0 <voice_mono> <entries> — другой порядок, без <voice_state>, <voice_hide>,
// <entrycount>, и <voice_mute> всегда 0: голос, заглушённый в самом файле, после удаления с отменой снова звучал.
//
// Раскладка: свой файл в песочнице (имя с отметкой прогона), три голоса по дорожке на голос (умолчание для тональных);
// у среднего — порядок тегов description/id/type (как у корпуса), <voice_state>, <voice_hide>, <entrycount> и
// <voice_mute>1.
// Жесты настоящие:
//   [1] удалить средний голос (форма его дорожки → «Удалить голос» → подтверждение), автозапись — блока нет в файле,
//       остальной файл байт в байт;
//   [2] Ctrl+Z, автозапись — файл = исходник байт в байт (sha256);
//   [3] повторное открытие страницы — без шага unlogged-write, файл не переписан, голос на экране заглушён (кнопка mute
//       его дорожки) и в дампе сервера;
//   [4] правка точки возвращённого голоса (вершина → «Параметры точки» → база, Enter) — шапка блока прежняя (всё, кроме
//       записей и их счёта), записи новые;
//   [5] Ctrl+Z до базы — исходник байт в байт.
// До VBR1.1 (замерено 2026-12-05, прогон на сборке с кодом до правки) падают [2] (блок serializeVoiceBlock:
// <id> <type> <description> <voice_mute>0 …, без voice_state/voice_hide/entrycount), [4] (шапка) и [5] (откат не до
// исходника). [3] «заглушён на экране и в дампе» проходит и ДО правки: приглушение на экране держит секция проекта
// voiceState (NP5.5 возвращает её отменой), а файл при этом уже говорил «звучит» — Gnaural.exe сам по себе играл бы
// голос. Поэтому различает здесь только файл ([2], [4], [5]); [3] — предписанная планом проверка вида, не оракул.
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-voice-remove-undo-block.ts [--headed]
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Locator, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { findVertex, laneCanvases } from "./canvas-drag.ts"
import { check, finish, info, newRunMark, sleep, waitUntil } from "./et-scenario-kit.ts"
import { LANE_BARS, closeLaneForm, openLaneFormAt } from "./lane-form-kit.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3472)
const GEOMETRY = { durationSec: 400 }

const runMark = newRunMark()
const stem = `vbr-${runMark}`

const entry = (aDur: number, aBase: number, aBeat: number): string =>
  `<entry duration="${aDur}" basefreq="${aBase}" beatfreq="${aBeat}" volume_left="0.5" volume_right="0.5"/>\n`
const plainVoice = (aId: number, aName: string, aBase: number): string =>
  `<voice>\n<id>${aId}</id>\n<type>0</type>\n<description>${aName}</description>\n<voice_mute>0</voice_mute>\n<voice_mono>0</voice_mono>\n<entries>\n` +
  entry(100, aBase, 4) + entry(300, aBase + 10, 4) + entry(0, aBase + 20, 4) + `</entries>\n</voice>\n`
/** Средний голос: порядок тегов корпуса, незнакомые модели теги и заглушён в самом файле. */
const MIDDLE = `<voice>\n<description>B заглушён в файле</description>\n<id>1</id>\n<type>0</type>\n<voice_state>1</voice_state>\n` +
  `<voice_hide>0</voice_hide>\n<voice_mute>1</voice_mute>\n<voice_mono>0</voice_mono>\n<entrycount>3</entrycount>\n<entries>\n` +
  entry(100, 300, 4) + entry(300, 310, 4) + entry(0, 320, 4) + `</entries>\n</voice>\n`
const SEED = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- See Gnaural documentation -->\n<schedule>\n<gnaural_version>1.0.20110606</gnaural_version>\n` +
  `<title>${stem}</title>\n<schedule_description>t</schedule_description>\n<author>t</author>\n<totaltime>400</totaltime>\n<voicecount>3</voicecount>\n<totalentrycount>9</totalentrycount>\n<loops>1</loops>\n<overallvolume_left>1</overallvolume_left>\n<overallvolume_right>1</overallvolume_right>\n<stereoswap>0</stereoswap>\n` +
  plainVoice(0, "A", 100) + MIDDLE + plainVoice(2, "C", 500) + `</schedule>\n`
const WITHOUT_MIDDLE = SEED.replace(MIDDLE, "")

const sha = (aBytes: string | Buffer): string => createHash("sha256").update(aBytes).digest("hex").slice(0, 12)
/** Блок голоса в тексте файла; нет — null. */
const blockOf = (aXml: string, aId: number): string | null =>
  new RegExp(`<voice>\\n(?:(?!</voice>)[\\s\\S])*?<id>${aId}</id>[\\s\\S]*?</voice>\\n`).exec(aXml)?.[0] ?? null
/** Шапка блока — всё, кроме того, что пишется из модели: записи и их счёт. */
const headerOf = (aBlock: string): string =>
  aBlock.replace(/<entries>[\s\S]*?<\/entries>/, "<entries/>").replace(/<entrycount>[^<]*<\/entrycount>/, "<entrycount/>")

if (withdrawSandboxDirEnv()) info("снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `voice-remove-undo-block-${Date.now()}-${process.pid}`)
const file = join(sandboxDir, "files", stem, `${stem}.gnaural`)
await mkdir(join(sandboxDir, "files", stem), { recursive: true })
await writeFile(file, SEED, "utf8")

const sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser: Browser = await chromium.launch({ headless: !headed })

/** Файл перестал меняться (автозапись с дебаунсом): текст после тишины aQuietMs. */
async function settled(aQuietMs = 2500, aTimeoutMs = 30_000): Promise<string> {
  const deadline = Date.now() + aTimeoutMs
  let last = await readFile(file, "utf8")
  let since = Date.now()
  while (Date.now() < deadline) {
    await sleep(250)
    const cur = await readFile(file, "utf8")
    if (cur !== last) { last = cur; since = Date.now() } else if (Date.now() - since >= aQuietMs) return cur
  }
  return last
}
/** Дождаться, пока файл станет таким, каким его делает `aOk`, и затихнет. */
async function settledWhen(aOk: (aXml: string) => boolean, aWhat: string, aTimeoutMs = 30_000): Promise<string> {
  const reached = await waitUntil(async () => await readFile(file, "utf8"), aOk, aTimeoutMs)
  if (!reached.ok) info(`не дождались за ${aTimeoutMs} мс: ${aWhat}`)
  return await settled()
}

/** Голос в дампе сервера (настоящий разбор файла движком + секция проекта). */
async function dumpVoice(aId: number): Promise<{ muted: boolean; bases: number[] } | null> {
  const res = await fetch(`${sandbox.baseUrl}/api/audio/schedule?path=${encodeURIComponent(file)}`)
  const data = (await res.json()) as { voices: { id: number; muted: boolean; entries: { baseFreqStart: number }[] }[] }
  const voice = data.voices.find((aV) => aV.id === aId)
  return voice === undefined ? null : { muted: voice.muted, bases: voice.entries.map((aE) => aE.baseFreqStart) }
}

interface JCommit { readonly cid: string; readonly type: string; readonly payload: { readonly kind?: string } }
/** Основная цепочка журнала песочницы, от снимка к голове. */
async function journalKinds(): Promise<string[]> {
  const open = await fetch(`${sandbox.baseUrl}/api/projects/open`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: file }) })
  const id = ((await open.json()) as { id: string }).id
  const log = (await (await fetch(`${sandbox.baseUrl}/api/projects/undo-log?id=${encodeURIComponent(id)}&from=main`)).json()) as { commits: JCommit[] }
  return [...log.commits].reverse().map((aC) => aC.type === "snapshot" ? "snapshot" : String(aC.payload.kind))
}

const pageErrors: string[] = []
async function openPage(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  // «Показывать выбранную точку» выключена: выбор точки иначе сдвигает окно графиков, и найденные координаты вершин уплывают.
  await page.addInitScript(() => { localStorage.setItem("gnauralcity-follow-viewport", "false") })
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await sleep(800)
  await preloadFixture(page, file)
  await laneCanvases(page).nth(2).waitFor({ timeout: 30_000 })
  await sleep(1500)
  return page
}

async function blurAll(aPage: Page): Promise<void> {
  await aPage.mouse.move(5, 5)
  await aPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}

/** Кнопка mute дорожки с порядковым номером aIndex показывает «заглушено». */
async function laneShownMuted(aPage: Page, aIndex: number): Promise<boolean> {
  const bar = aPage.locator(LANE_BARS).nth(aIndex)
  return (await bar.locator('.tracks-panel__gtrack-header-act i:text-is("volume_off")').count()) > 0
}

const panelOf = (aPage: Page): Locator => aPage.locator(".point-inspector-panel").first()
const formField = (aPage: Page, aField: string): Locator => panelOf(aPage).locator(`[data-step-field="${aField}"] input`).first()

try {
  let page = await openPage()

  // [0] Предпосылки: три дорожки, средняя — голос «B», заглушённый файлом.
  const titles = await page.locator(`${LANE_BARS} .tracks-panel__gtrack-header-title--lane`).allInnerTexts()
  info(`дорожки: ${JSON.stringify(titles)}`)
  check("[0] три дорожки, средняя — голос B", titles.length === 3 && (titles[1] ?? "").includes("B"), JSON.stringify(titles))
  check("[0] голос B заглушён файлом: на экране и в дампе", (await laneShownMuted(page, 1)) && (await dumpVoice(1))?.muted === true)

  // [1] Удалить средний голос — форма его дорожки, «Удалить голос», подтверждение.
  await openLaneFormAt(page, 1, 20_000)
  const removeItem = page.locator(".lane-view__remove-voice").first()
  await removeItem.waitFor({ timeout: 20_000 })
  await removeItem.click({ timeout: 20_000 })
  await page.locator('.q-dialog button:has-text("Удалить голос")').first().click({ timeout: 20_000 })
  await closeLaneForm(page)
  const removed = await settledWhen((aXml) => blockOf(aXml, 1) === null, "блок голоса 1 ушёл из файла")
  check("[1] после удаления и автозаписи блока голоса нет в файле", blockOf(removed, 1) === null)
  check("[1] остальной файл байт в байт", removed === WITHOUT_MIDDLE, `${sha(removed)} против ${sha(WITHOUT_MIDDLE)}`)

  // [2] Ctrl+Z — голос вернулся, автозапись: файл = исходник байт в байт.
  await blurAll(page)
  await page.keyboard.press("ControlOrMeta+z")
  const back = await settledWhen((aXml) => blockOf(aXml, 1) !== null, "блок голоса 1 вернулся в файл")
  const backBlock = blockOf(back, 1) ?? "(нет)"
  check("[2] Ctrl+Z, автозапись: файл = исходник байт в байт (sha256)", sha(back) === sha(SEED),
    `${sha(back)} против ${sha(SEED)}; блок: ${backBlock.replace(/\n/g, " ").slice(0, 240)}`)
  check("[2] у вернувшегося голоса <voice_mute>1", backBlock.includes("<voice_mute>1</voice_mute>"))

  // [3] Повторное открытие страницы.
  const beforeReopen = sha(await readFile(file))
  await page.close()
  page = await openPage()
  await sleep(1500)
  const kinds = await journalKinds()
  info(`журнал после повторного открытия: ${JSON.stringify(kinds)}`)
  check("[3] повторное открытие: шага unlogged-write нет", !kinds.includes("unlogged-write"), JSON.stringify(kinds))
  check("[3] повторное открытие: файл не переписан", sha(await settled(1500)) === beforeReopen)
  const titlesAfter = await page.locator(`${LANE_BARS} .tracks-panel__gtrack-header-title--lane`).allInnerTexts()
  check("[3] голос B снова средняя дорожка", titlesAfter.length === 3 && (titlesAfter[1] ?? "").includes("B"), JSON.stringify(titlesAfter))
  const dumped = await dumpVoice(1)
  check("[3] голос B заглушён: на экране (кнопка mute дорожки) и в дампе сервера",
    (await laneShownMuted(page, 1)) && dumped?.muted === true, `экран ${await laneShownMuted(page, 1)}, дамп ${String(dumped?.muted)}`)

  // [4] Правка точки возвращённого голоса: вершина 100 с (база 310) → «Параметры точки» → база 333, Enter.
  const canvas = laneCanvases(page).nth(1)
  await canvas.scrollIntoViewIfNeeded()
  const hit = await findVertex(page, canvas, 100, GEOMETRY)
  if (hit === null) throw new Error("вершина 100 с на дорожке голоса B не найдена")
  if (!hit.baseLabel.includes("310")) throw new Error(`вершина 100 с: база «${hit.baseLabel}», ожидалась 310`)
  const box = (await canvas.boundingBox())!
  await page.mouse.click(box.x + hit.x, box.y + hit.y)
  await panelOf(page).waitFor({ timeout: 10_000 }).catch(async () => {
    await page.locator('button:has(i:text-is("adjust"))').first().click({ timeout: 10_000 })
  })
  const base = formField(page, "baseFreq")
  const onB = await waitUntil(async () => Number(await base.inputValue()), (aV) => aV === 310, 10_000)
  if (!onB.ok) throw new Error(`форма не на точке голоса B (база ${onB.value})`)
  await base.fill("333")
  await base.press("Enter")
  await blurAll(page)
  const edited = await settledWhen((aXml) => (blockOf(aXml, 1) ?? "").includes('basefreq="333"'), "правка точки голоса B в файле")
  const editedBlock = blockOf(edited, 1) ?? ""
  check("[4] правка точки возвращённого голоса легла в файл", editedBlock.includes('basefreq="333"'), editedBlock.replace(/\n/g, " ").slice(0, 240))
  check("[4] шапка блока прежняя (все теги, порядок, voice_mute=1)", headerOf(editedBlock) === headerOf(MIDDLE),
    headerOf(editedBlock).replace(/\n/g, " "))
  check("[4] остальной файл не тронут", edited.replace(editedBlock, "") === WITHOUT_MIDDLE)

  // [5] Ctrl+Z до базы.
  await blurAll(page)
  await page.keyboard.press("ControlOrMeta+z")
  const base0 = await settledWhen((aXml) => aXml === SEED, "файл вернулся к исходнику")
  check("[5] Ctrl+Z до базы: файл = исходник байт в байт", sha(base0) === sha(SEED), `${sha(base0)} против ${sha(SEED)}`)
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "))
  await page.close()
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-voice-remove-undo-block", "отмена удаления голоса вернула прежний блок байт в байт (voice_mute=1 и незнакомые теги), повторное открытие без unlogged-write, правка точки — прежняя шапка, откат до исходника байт в байт")
