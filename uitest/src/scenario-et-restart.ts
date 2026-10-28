// editor-tabs ET5.1 (ET-D11, пункт «перезапуск»; ET-D6, ET-D26) — ЗАМОК: вкладки переживают перезапуск окна.
//
// ЧТО СТЕРЕЖЁТСЯ:
//   1. после перезапуска окна те же вкладки в том же порядке и та же активная (не «последний файл» и не
//      noname); показывает дорожки активной;
//   2. РЕНДЕР ФОНОВОЙ ВКЛАДКИ НЕ НАЧИНАЕТСЯ ДО АКТИВАЦИИ (ET-D6: «фоновые в полосе сразу, загружаются при
//      первой активации»): в следе сервера нет ни одной строки открытия/рендера файлов фоновых вкладок, пока
//      на них не щёлкнули;
//   3. файл, которого больше нет, не открывается: одна плашка со списком, вкладки в полосе нет, остальные
//      вкладки и активная целы.
//
// КАК СДЕЛАН «ПЕРЕЗАПУСК»: окно закрывается (страница), а КОНТЕКСТ браузера остаётся — localStorage тот же, как
// у владельца, который закрыл и открыл окно приложения. Между сеансами файлы ПЕРЕПИСЫВАЮТСЯ с новыми
// частотами: содержимое другое — кэша рендера у них нет, поэтому рендер после перезапуска настоящий и в
// следе виден (рендер из тёплого кэша дал бы «тишину» и там, где фоновую вкладку на самом деле грузят).
//
// КОНТРОЛИ:
//   * тот же след ВИДИТ рендер активной после перезапуска (строки `source acquire`/`wav` её файла) — иначе
//     «у фоновых нет строк» было бы пустотой;
//   * после щелчка по фоновой вкладке строки её файла ПОЯВЛЯЮТСЯ (рендер начался по активации) — тишина
//     до щелчка была именно тишиной, а не слепотой матчера;
//   * при полном наборе файлов плашки «файлов больше нет» НЕТ (первый перезапуск) — плашка второго
//     перезапуска вызвана именно исчезнувшим файлом.
//
// Звук не запускается. Хост — gnauralcity; нужна свежая сборка Gnauralcity/ui.
// Запуск: HK_UITEST_HOST=gnauralcity node src/scenario-et-restart.ts [--headed]
import { rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { chromium } from "playwright"

import { clickEditorTab, normalizeTabPath, preloadFixture } from "./app-driver.ts"
import {
  check, finish, gnauralXml, info, newRunMark, openAppWindow, ownTabs, say, showsMark, sleep, startTrail, storeView, waitUntil,
} from "./et-scenario-kit.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3422)

if (withdrawSandboxDirEnv()) say("[сценарий] снимаю HK_SANDBOX_DIR: сценарий пишет свои фикстуры")
const runMark = newRunMark()
const sandbox = await startSandboxServer({ port: PORT, sandboxDir: join(tmpdir(), "mindwave-uitest", `et-restart-${Date.now()}-${process.pid}`) })
interface Fixture { readonly mark: string; readonly stem: string; readonly path: string; readonly base: number }
const fixtureOf = (aKey: string, aBase: number): Fixture => {
  const stem = `etr-${aKey}-${runMark}`
  return { mark: stem, stem, path: join(sandbox.filesDir, `${stem}.gnaural`), base: aBase }
}
const A = fixtureOf("alfa", 130)
const B = fixtureOf("beta", 230)
const C = fixtureOf("gamma", 330)
/** Содержимое файла «поколения» n: другие частоты — другой отпечаток, свой рендер. Метка голоса та же (по ней видно файл). */
const write = async (aFixture: Fixture, aGeneration: number): Promise<void> => {
  const base = aFixture.base + aGeneration * 7
  await writeFile(aFixture.path, gnauralXml(aFixture.mark, [{ name: aFixture.mark, entries: [[60, base, 4], [60, base + 40, 6]] }]), "utf8")
}
for (const f of [A, B, C]) await write(f, 0)

const trail = await startTrail()
/** Строки следа, называющие файл: открытие анализа, источник, рендер WAV. */
const linesOf = (aFixture: Fixture, aFromMark = 0): string[] =>
  trail.since(aFromMark, new RegExp(`(source acquire ${aFixture.stem}\\.gnaural|wav .*файл=${aFixture.stem}-)`, "u"))

/** Затишье следа: три подряд пустых опроса с шагом 700 мс (потолок 60 с). Возвращает, сколько ждали. */
const settleTrail = async (): Promise<number> => {
  let quiet = 0
  const startedAt = Date.now()
  while (quiet < 3 && Date.now() - startedAt < 60_000) {
    quiet = (await trail.pump()).length === 0 ? quiet + 1 : 0
    await sleep(700)
  }
  return Date.now() - startedAt
}

const browser = await chromium.launch({ headless: !headed })
try {
  // ── сеанс 1: три вкладки, активна средняя ──────────────────────────────────────────────────────
  say("── сеанс 1: открыты A, B, C; активна B")
  const first = await openAppWindow(browser, sandbox, { floatingPanels: false })
  for (const f of [A, B, C]) {
    await preloadFixture(first.page, f.path)
    await waitUntil(() => showsMark(first.page, f.mark), (aOk) => aOk, 60_000)
  }
  await clickEditorTab(first.page, B.path)
  await waitUntil(() => showsMark(first.page, B.mark), (aOk) => aOk, 30_000)
  const before = await ownTabs(first.page, [A.path, B.path, C.path])
  check("сеанс 1: вкладки A, B, C по порядку, активна B",
    before.map((aTab) => basename(aTab.path)).join() === [A, B, C].map((aF) => `${aF.stem}.gnaural`).join() && before[1]?.active === true,
    JSON.stringify(before.map((aTab) => aTab.name + (aTab.active ? "*" : ""))))
  const persisted = await first.page.evaluate(() => Object.entries(localStorage).filter(([aKey]) => aKey.endsWith("editor-tabs")).map(([aKey, aValue]) => `${aKey}=${aValue.slice(0, 80)}`))
  check("предусловие: список вкладок записан в хранилище окна (иначе перезапуску нечего восстанавливать)", persisted.length === 1, persisted.join(" | "))
  await first.page.close()

  // ── перезапуск 1: файлы переписаны (кэша рендера нет) ───────────────────────────────────────────
  say("── перезапуск 1: те же вкладки, активная B, фоновые не загружаются")
  const markRewrite = (await trail.pump(), trail.mark())
  for (const f of [A, B, C]) await write(f, 1)
  // Переписанные файлы могут дёрнуть серверный наблюдатель (подписка закрытого окна снимается не мгновенно):
  // дожидаемся затишья следа (три пустых опроса подряд), и только потом берём отметку перезапуска.
  const rewriteQuiet = await settleTrail()
  info(`переписывание файлов: след затих за ${rewriteQuiet} мс; строк за это время: ${trail.since(markRewrite).length}`)
  for (const line of trail.since(markRewrite)) info(`после переписывания: ${line.slice(0, 160)}`)
  const markRestart1 = trail.mark()
  const second = await openAppWindow(browser, sandbox, { context: first.context })
  const restored = await waitUntil(
    async () => await ownTabs(second.page, [A.path, B.path, C.path]),
    (aTabs) => aTabs.length === 3 && aTabs[1]?.active === true,
    60_000,
  )
  check("перезапуск 1: те же три вкладки в том же порядке и активна та же B (ET-D6)",
    restored.ok && restored.value.map((aTab) => basename(aTab.path)).join() === [A, B, C].map((aF) => `${aF.stem}.gnaural`).join(),
    `${JSON.stringify(restored.value.map((aTab) => aTab.name + (aTab.active ? "*" : "")))} за ${restored.ms} мс`)
  const shownB = await waitUntil(() => showsMark(second.page, B.mark), (aOk) => aOk, 60_000)
  check("перезапуск 1: редактор показывает дорожки B, а не noname и не последний открытый файл", shownB.ok, `за ${shownB.ms} мс`)
  // Рендер активной B — условие «след готов»: дальше ждём затишья следа, а не фиксированной паузы.
  const rendered = await waitUntil(async () => { await trail.pump(); return linesOf(B).length > 0 }, (aOk) => aOk, 90_000, 200)
  check("КОНТРОЛЬ: след ВИДИТ работу над файлом активной B после перезапуска (строки открытия/рендера)", rendered.ok,
    `строк B: ${linesOf(B).length}, за ${rendered.ms} мс; ${linesOf(B)[0]?.slice(0, 140) ?? "(нет)"}`)
  // Затишье следа: рендеры и открытия активной закончились.
  info(`след затих за ${await settleTrail()} мс`)
  const backgroundLines = [...linesOf(A, markRestart1), ...linesOf(C, markRestart1)]
  check("перезапуск 1: рендер и открытие фоновых вкладок A и C не начаты до активации (в следе ни одной их строки)",
    backgroundLines.length === 0, backgroundLines.length === 0 ? "строк A/C: 0" : backgroundLines.slice(0, 3).map((aLine) => aLine.slice(0, 160)).join(" | "))
  check("перезапуск 1: плашки «файлов больше нет» нет — все файлы на месте",
    (await second.page.locator(".q-notification").filter({ hasText: "файлов больше нет" }).count()) === 0)

  const markActivate = trail.mark()
  await clickEditorTab(second.page, A.path)
  const shownA = await waitUntil(() => showsMark(second.page, A.mark), (aOk) => aOk, 60_000)
  const startedA = await waitUntil(async () => { await trail.pump(); return linesOf(A, markActivate).length > 0 }, (aOk) => aOk, 60_000, 200)
  check("КОНТРОЛЬ: после щелчка по фоновой A её файл открывается и рендерится (строки следа появились ТОЛЬКО теперь)",
    shownA.ok && startedA.ok, `дорожки A за ${shownA.ms} мс; строк A после щелчка: ${linesOf(A, markActivate).length}`)
  check("перезапуск 1: ошибок страницы нет", second.errors.length === 0, second.errors.slice(0, 3).join(" | "))
  await second.page.close()

  // ── перезапуск 2: файл C исчез ──────────────────────────────────────────────────────────────────
  say("── перезапуск 2: файла C больше нет — плашка со списком, вкладки нет")
  await rm(C.path)
  const third = await openAppWindow(browser, sandbox, { context: first.context })
  const survived = await waitUntil(
    async () => await ownTabs(third.page, [A.path, B.path, C.path]),
    (aTabs) => aTabs.length >= 2 && aTabs.some((aTab) => aTab.active),
    60_000,
  )
  const notice = third.page.locator(".q-notification").filter({ hasText: "файлов больше нет" })
  const noticeShown = await waitUntil(async () => await notice.count(), (aCount) => aCount > 0, 30_000)
  const noticeText = noticeShown.ok ? ((await notice.first().innerText()).replace(/\s+/gu, " ")) : ""
  check("перезапуск 2: показана ОДНА плашка со списком, в котором назван исчезнувший файл C",
    noticeShown.value === 1 && noticeText.includes(`${C.stem}.gnaural`), `плашек: ${noticeShown.value}; текст: ${noticeText}`)
  check("перезапуск 2: вкладки C в полосе нет, A и B на месте, активна по-прежнему A (последний выбор сеанса 1б)",
    survived.ok && survived.value.map((aTab) => basename(aTab.path)).join() === [A, B].map((aF) => `${aF.stem}.gnaural`).join() &&
      survived.value[0]?.active === true,
    JSON.stringify(survived.value.map((aTab) => aTab.name + (aTab.active ? "*" : ""))))
  const view = await storeView(third.page)
  check("перезапуск 2: исчезнувший файл не открыт и не выбран", !view.tabs.some((aPath) => normalizeTabPath(aPath) === normalizeTabPath(C.path)) &&
    normalizeTabPath(view.selectedPath ?? "") !== normalizeTabPath(C.path), JSON.stringify(view.tabs.map((aPath) => basename(aPath))))
  check("перезапуск 2: ошибок страницы нет", third.errors.length === 0, third.errors.slice(0, 3).join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}
finish("scenario-et-restart", "после перезапуска те же вкладки и активная; рендер фоновых не начат до активации; исчезнувший файл — плашка, вкладки нет")
