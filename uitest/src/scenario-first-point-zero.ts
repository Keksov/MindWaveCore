// Замок плана docs/zero-anchor-chunks (шаг ZAC3.2, ZAC-D1/D2/D5; находка F-0132).
//
// Владелец 2026-11-24 (треб. 1): «первая точка голоса всегда на 0 — файл хранит длительности, и редактор не должен
// показывать голос, который файл выразит иначе»; треб. 4: «удаление первой — следующая переезжает на 0».
//
// Что было: первую точку можно было увести с 0 (поле «Время», ячейка таблицы, Ctrl-драг вправо, удаление первой — следующая
// оставалась на своём времени). Файл хранит длительности entry, поэтому писал голос сдвинутым к 0: редактор и файл
// расходились молча; после повторного открытия модель строилась по дампу с позиционными id, и откат журнала ложил записанные
// «до» на сдвинутых соседей — T-05 не возвращался к базе (ZAC1.3).
//
// Жесты настоящие: щелчок и Ctrl-драг по вершине на графике, Delete на выбранной вершине, Ctrl+Z окна. Свидетель модели —
// панель «Редактор трека» (ячейки времени и базовой частоты строк голоса), она показывает модель редактора; файл читается с
// диска (время точки = сумма длительностей entry до неё) плюс замыкающая точка модели на конце голоса со значениями первой.
//
// Раскладка: свой файл (имя с отметкой прогона), один голос, точки 200@0, 210@100, 220@300 (entry 100, 200, 0).
//   [0] «Редактор трека» = файл посева;
//   [1] ячейка времени первой строки — только чтение, 0, с подсказкой; у второй — правится (контроль); Alt+↑ на первой —
//       файл не тронут;
//   [2] поле «Время» формы точки у первой точки — только чтение, с подсказкой; у второй — правится (контроль);
//   [3] Ctrl-драг первой точки вправо (к 150 с) и вверх: время осталось 0, значение сменилось (жест дошёл), остальные на
//       месте; редактор = файл; журнал +1 шаг; повторное открытие — без шага unlogged-write, редактор = файл;
//   [4] Delete на первой точке: следующая на 0 со своими значениями, третья на месте; ОДИН шаг журнала; редактор = файл;
//       повторное открытие — без unlogged-write, редактор = файл;
//   [5] Ctrl+Z по числу шагов — файл = посев байт в байт, редактор = файл.
// До ZAC1.1/ZAC1.2 падают [1], [2] (время правится), [3] и [4] (редактор показывает первую точку не на 0, файл — на 0).
//
// Хост — gnauralcity (аудио-сценарий, AGENTS.md QA п. 4); нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-first-point-zero.ts [--headed]
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Browser, type Page } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { dragVertex, findVertex, laneCanvases } from "./canvas-drag.ts"
import { check, finish, info, newRunMark, sleep, waitUntil } from "./et-scenario-kit.ts"
import { startSandboxServer, type SandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3469)
const GEOMETRY = { durationSec: 300 }

const runMark = newRunMark()
const stem = `zac-${runMark}`

const seedXml =
  `<?xml version="1.0" encoding="UTF-8"?>\n<!-- See Gnaural documentation -->\n<schedule>\n<gnaural_version>1.0.20110606</gnaural_version>\n` +
  `<title>${stem}</title>\n<schedule_description>t</schedule_description>\n<author>t</author>\n<totaltime>300</totaltime>\n<voicecount>1</voicecount>\n<totalentrycount>3</totalentrycount>\n<loops>1</loops>\n<overallvolume_left>1</overallvolume_left>\n<overallvolume_right>1</overallvolume_right>\n<stereoswap>0</stereoswap>\n` +
  `<voice>\n<description>v0</description>\n<id>0</id>\n<type>0</type>\n<voice_state>0</voice_state>\n<voice_hide>0</voice_hide>\n<voice_mute>0</voice_mute>\n<voice_mono>0</voice_mono>\n<entrycount>3</entrycount>\n<entries>\n` +
  `<entry duration="100" basefreq="200" beatfreq="4" volume_left="0.5" volume_right="0.5"/>\n` +
  `<entry duration="200" basefreq="210" beatfreq="5" volume_left="0.6" volume_right="0.6"/>\n` +
  `<entry duration="0" basefreq="220" beatfreq="6" volume_left="0.7" volume_right="0.7"/>\n` +
  `</entries>\n</voice>\n</schedule>\n`

interface Pt { readonly base: number; readonly t: number }
const show = (aPts: readonly Pt[]): string => aPts.map((aP) => `${aP.base}@${aP.t}`).join(", ")
const samePts = (aA: readonly Pt[], aB: readonly Pt[]): boolean =>
  aA.length === aB.length && aA.every((aP, i) => Math.abs(aP.base - aB[i]!.base) < 0.01 && Math.abs(aP.t - aB[i]!.t) < 0.001)
const sha = (aBytes: string | Buffer): string => createHash("sha256").update(aBytes).digest("hex").slice(0, 12)
/** «m:ss» / «h:mm:ss» или секунды. */
const parseSec = (aText: string): number => aText.split(":").reduce((aAcc, aPart) => aAcc * 60 + Number(aPart.replace(",", ".")), 0)

if (withdrawSandboxDirEnv()) info("снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `first-point-zero-${Date.now()}-${process.pid}`)
// Посев — до старта: песочница без копии фикстур требует .gnaural на месте.
const file = join(sandboxDir, "files", stem, `${stem}.gnaural`)
await mkdir(join(sandboxDir, "files", stem), { recursive: true })
await writeFile(file, seedXml, "utf8")
const sandbox: SandboxServer = await startSandboxServer({ port: PORT, sandboxDir, copyFixtures: false })
const browser: Browser = await chromium.launch({ headless: !headed })

/** Точки голоса по файлу на диске: время = сумма длительностей entry до точки. */
async function filePts(): Promise<Pt[]> {
  let t = 0
  return [...(await readFile(file, "utf8")).matchAll(/<entry duration="([^"]+)" basefreq="([^"]+)"/gu)].map((aM) => {
    const p = { base: Number(aM[2]), t }
    t += Number(aM[1])
    return p
  })
}
/**
 * Точки модели, которые файл выражает: entry плюс замыкающая точка на конце голоса со значениями первой — интерполяция
 * голоса циклична, последний entry переходит в первый (GnauralSchedule.pas, server/gnaural-changed-range.ts), и модель
 * редактора держит это замыкающей точкой (как «точки 0, 30, 60 и замыкающая 90 с» в scenario-point-time-bound.ts).
 */
function withClosing(aPts: readonly Pt[], aTotal: number): Pt[] {
  return aPts.length === 0 ? [] : [...aPts, { base: aPts[0]!.base, t: aTotal }]
}
async function fileModelPts(): Promise<Pt[]> {
  const entries = [...(await readFile(file, "utf8")).matchAll(/<entry duration="([^"]+)"/gu)]
  return withClosing(await filePts(), entries.reduce((aSum, aM) => aSum + Number(aM[1]), 0))
}
/** Файл перестал меняться (автозапись с дебаунсом): sha после тишины aQuietMs. */
async function settledSha(aQuietMs = 2500, aTimeoutMs = 30_000): Promise<string> {
  const deadline = Date.now() + aTimeoutMs
  let last = sha(await readFile(file))
  let since = Date.now()
  while (Date.now() < deadline) {
    await sleep(250)
    const cur = sha(await readFile(file))
    if (cur !== last) { last = cur; since = Date.now() } else if (Date.now() - since >= aQuietMs) return cur
  }
  return last
}
/** Шаги журнала песочницы (основная цепочка, от старого к новому). */
async function journal(): Promise<string[]> {
  const open = await fetch(`${sandbox.baseUrl}/api/projects/open`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: file }) })
  const id = ((await open.json()) as { id: string }).id
  const log = (await (await fetch(`${sandbox.baseUrl}/api/projects/undo-log?id=${encodeURIComponent(id)}&from=main`)).json()) as {
    commits: { type: string; payload: { kind?: string } }[]
  }
  return [...log.commits].reverse().map((aC) => aC.type === "snapshot" ? "snapshot" : String(aC.payload.kind))
}

const pageErrors: string[] = []
async function openPage(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))
  await page.goto(sandbox.appUrl, { waitUntil: "load" })
  await sleep(800)
  await preloadFixture(page, file)
  await laneCanvases(page).first().waitFor({ timeout: 30_000 })
  await sleep(1500)
  return page
}
const editorCell = (aPage: Page, aField: string, aRow: number) =>
  aPage.locator(`.track-editor-view td[data-step-field="${aField}"][data-step-row="0:${aRow}"] input`).first()
/** Открывает «Редактор трека» первой дорожки (свидетель модели). */
async function openTrackEditor(aPage: Page): Promise<void> {
  await aPage.locator('button:has(i:text-is("edit_note"))').first().click({ timeout: 15_000 })
  await editorCell(aPage, "timeSec", 0).waitFor({ timeout: 15_000 })
}
/** Точки голоса по «Редактору трека» (модель редактора). */
async function editorPts(aPage: Page): Promise<Pt[]> {
  const rows = aPage.locator('.track-editor-view td[data-step-field="timeSec"][data-step-row^="0:"]')
  const n = await rows.count()
  const out: Pt[] = []
  for (let i = 0; i < n; i += 1) {
    out.push({ base: Number(await editorCell(aPage, "baseFreq", i).inputValue()), t: parseSec(await editorCell(aPage, "timeSec", i).inputValue()) })
  }
  return out
}
/** Редактор = файл (ожидание до 10 с: автозапись и перерисовка таблицы); возвращает точки entry файла. */
async function editorMatchesFile(aPage: Page, aWhere: string): Promise<Pt[]> {
  const got = await waitUntil(async () => ({ ed: await editorPts(aPage), fl: await fileModelPts() }), (aV) => samePts(aV.ed, aV.fl), 10_000)
  check(`${aWhere}: редактор = файл`, got.ok, `редактор ${show(got.value.ed)}; файл (с замыкающей) ${show(got.value.fl)}`)
  return await filePts()
}
async function tooltipText(aPage: Page): Promise<string> {
  const tip = aPage.locator("div.app-tooltip").first()
  await tip.waitFor({ state: "visible", timeout: 4000 }).catch(() => undefined)
  return (await tip.isVisible().catch(() => false)) ? (await tip.innerText()).trim() : ""
}
/** Повторное открытие: новая страница, файл с диска через дамп сервера. */
async function reopen(aPage: Page, aWhere: string): Promise<Page> {
  const before = await filePts()
  await aPage.close()
  const page = await openPage()
  await openTrackEditor(page)
  const steps = await journal()
  check(`${aWhere}, повторное открытие: шага unlogged-write нет`, !steps.includes("unlogged-write"), JSON.stringify(steps))
  check(`${aWhere}, повторное открытие: файл не переписан`, samePts(await filePts(), before), show(await filePts()))
  await editorMatchesFile(page, `${aWhere}, повторное открытие`)
  return page
}
async function blurAll(aPage: Page): Promise<void> {
  await aPage.mouse.move(5, 5)
  await aPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}

try {
  const seedSha = sha(seedXml)
  info(`посев: ${show(await filePts())}, sha ${seedSha}`)

  // [0]–[1] «Редактор трека»: первая строка.
  let page = await openPage()
  await openTrackEditor(page)
  await editorMatchesFile(page, "[0] посев")
  const cell0 = editorCell(page, "timeSec", 0)
  const cell1 = editorCell(page, "timeSec", 1)
  check("[1] ячейка времени первой строки: 0 и только чтение",
    parseSec(await cell0.inputValue()) === 0 && !(await cell0.isEditable()) && (await cell0.getAttribute("readonly")) !== null,
    `значение «${await cell0.inputValue()}», правится ${await cell0.isEditable()}`)
  check("[1] контроль: ячейка времени второй строки правится", await cell1.isEditable())
  await cell0.hover()
  const tableTip = await tooltipText(page)
  check("[1] подсказка у ячейки первой строки говорит про 0 с", /0 с|0 s/u.test(tableTip) && tableTip.length > 20, JSON.stringify(tableTip))
  await cell0.focus()
  await page.keyboard.press("Alt+ArrowUp")
  await sleep(800)
  check("[1] Alt+↑ на ячейке первой строки: время 0, файл не тронут",
    parseSec(await cell0.inputValue()) === 0 && (await settledSha(1500)) === seedSha, `«${await cell0.inputValue()}»`)
  await blurAll(page)

  // [2] Форма точки: щелчок по вершине на 0 с.
  const lane = laneCanvases(page).first()
  const hit0 = await findVertex(page, lane, 0, GEOMETRY)
  if (hit0 === null) throw new Error("вершина на 0 с не найдена — дальше мерить нечего")
  const box = (await lane.boundingBox())!
  await page.mouse.click(box.x + hit0.x, box.y + hit0.y)
  await sleep(800)
  const formTime = page.locator('span[data-step-field="timeSec"] input').first()
  if (!(await formTime.isVisible().catch(() => false))) {
    await page.locator('button:has(i:text-is("adjust"))').first().click({ timeout: 15_000 })
    await sleep(800)
  }
  await formTime.waitFor({ timeout: 15_000 })
  const head = await page.locator("[data-point-number]").first().getAttribute("data-point-number")
  check("[2] форма открыта на точке 1", head === "1", `точка ${head}`)
  check("[2] поле «Время» первой точки: только чтение", !(await formTime.isEditable()) && (await formTime.getAttribute("readonly")) !== null,
    `значение «${await formTime.inputValue()}»`)
  await formTime.hover()
  const formTip = await tooltipText(page)
  check("[2] подсказка у поля «Время» первой точки говорит про 0 с", /0 с|0 s/u.test(formTip) && formTip.length > 20, JSON.stringify(formTip))
  await page.mouse.move(5, 5)
  const numberEditor = page.locator("input[data-point-number-editor], [data-point-number-editor] input").first()
  await numberEditor.fill("2")
  await numberEditor.press("Enter")
  await waitUntil(async () => await page.locator("[data-point-number]").first().getAttribute("data-point-number"), (aH) => aH === "2", 5000)
  check("[2] контроль: поле «Время» второй точки правится", await formTime.isEditable(), `значение «${await formTime.inputValue()}»`)
  check("[2] файл не тронут", (await settledSha(1500)) === seedSha)
  // Форма закрывает часть холста — дальше с чистой страницы.
  page = await reopen(page, "[2]")

  // [3] Ctrl-драг первой точки вправо и вверх.
  await dragVertex(page, laneCanvases(page).first(), 0, 150, GEOMETRY, { dy: -30 })
  await settledSha()
  const after3 = await editorMatchesFile(page, "[3] драг первой точки")
  check("[3] драг первой точки: время 0, остальные на месте", after3.length === 3 && after3[0]!.t === 0
    && samePts(after3.slice(1), [{ base: 210, t: 100 }, { base: 220, t: 300 }]), show(after3))
  check("[3] драг первой точки: значение сменилось (жест дошёл до модели)", after3[0]!.base !== 200, show(after3))
  const steps3 = await journal()
  check("[3] журнал: один шаг правки после снимка", steps3.length === 2 && steps3[0] === "snapshot" && steps3[1] !== "unlogged-write", JSON.stringify(steps3))
  page = await reopen(page, "[3]")

  // [4] Delete на первой точке (щелчок выбирает вершину; фокус — на окне, не в поле).
  const lane4 = laneCanvases(page).first()
  const hit4 = await findVertex(page, lane4, 0, GEOMETRY)
  if (hit4 === null) throw new Error("вершина на 0 с после драга не найдена")
  const box4 = (await lane4.boundingBox())!
  await page.mouse.click(box4.x + hit4.x, box4.y + hit4.y)
  await sleep(600)
  await blurAll(page)
  await page.keyboard.press("Delete")
  await settledSha()
  const after4 = await editorMatchesFile(page, "[4] удаление первой точки")
  check("[4] удаление первой: следующая на 0 со своими значениями, третья на месте",
    samePts(after4, [{ base: 210, t: 0 }, { base: 220, t: 300 }]), show(after4))
  const steps4 = await journal()
  check("[4] журнал: удаление и переезд — один шаг", steps4.length === 3 && steps4[2] !== "unlogged-write", JSON.stringify(steps4))
  page = await reopen(page, "[4]")

  // [5] Ctrl+Z по числу шагов — до базы.
  const undoSteps = steps4.length - 1
  for (let i = 0; i < undoSteps; i += 1) {
    await blurAll(page)
    await page.keyboard.press("ControlOrMeta+z")
    await sleep(1200)
  }
  const back = await settledSha(3000)
  check("[5] Ctrl+Z до базы: файл = посев байт в байт", back === seedSha, `${back} против ${seedSha}; ${show(await filePts())}`)
  await editorMatchesFile(page, "[5] после отката")
  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "))
  await page.close()
} finally {
  await browser.close()
  await sandbox.stop()
}
finish("scenario-first-point-zero", "первая точка на 0 при каждом жесте, редактор = файл, повторное открытие без unlogged-write, откат до посева байт в байт")
