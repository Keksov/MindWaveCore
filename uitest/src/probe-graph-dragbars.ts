// graph-dragbars GD5.1 — приёмочная проба драгбаров графиков. Владелец 2026-09-04:
//   «1. Драгбар должен быть у каждого графика. 2. Перетаскивать графики можно только в пределах
//    одного трека. 3. Три точки драгбара должны отображаться по вертикали в центре цветной полоски.
//    При наведении на них должен появляться курсор "рука" и сам драг бар увеличиваться до размеров,
//    как сейчас у драгбара в заголовке трека.»
// Плюс ответы на уточняющие вопросы: внутри дорожки порядок свободный, общие стеки ходят среди
// дорожек, порядок живёт в настройках файла, точки видны всегда, цвет — цвет трека.
//
// Проба меряет ЖИВОЙ DOM и делает ЖИВЫЕ жесты в собранном приложении:
//   1. полоска у каждого видимого графика, точки по центру, ширина 4px, курсор grab;
//   2. наведение растит полоску до 10px (грип трекбара), а ХОЛСТ при этом не меняет ширину — R2:
//      полоска обязана быть оверлеем, иначе каждое наведение пересчитывало бы раскладку и
//      перерисовывало канву;
//   3. график переставляется внутри своей дорожки, и порядок ПЕРЕЖИВАЕТ перезагрузку (персист);
//   4. график, уведённый на чужую дорожку, не двигается нигде — тихий отказ (GD-D8);
//   5. Esc посреди жеста возвращает порядок;
//   6. каналы L↔R общей волны меняются местами — то, что владелец назвал сломанным;
//   7. общие стеки двигаются среди блоков, и жест дотягивается за пределы экрана автопрокруткой;
//   8. клик по канве рядом с полоской по-прежнему перематывает — полоска не съела жесты графика.
//
// ВАЖНО про жесты: mouse.* адресует ВЬЮПОРТ. Цель, лежащая ниже окна, для elementFromPoint не
// существует, и проба тихо рапортует «изменений нет» (ловушка probe-drag-needs-scroll). Поэтому
// каждый жест здесь либо идёт к цели, предварительно приведённой в окно, либо намеренно опирается
// на автопрокрутку — и тогда это и есть проверяемое поведение.
//
// Проба ВОЗВРАЩАЕТ корпус в исходное состояние: все порядки, которые она меняет, восстанавливаются
// и сверяются в конце — иначе следующий прогон стартовал бы не с той раскладки.
//
// Запуск: node src/probe-graph-dragbars.ts   (нужен свежий `bun run build` в MindWaveCore/ui)
import { chromium, type Page } from "playwright"

import { parseTime } from "../../../GnauralCore/ui/composables/time-format.ts"
import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"
import { openLaneForm } from "./lane-form-kit.ts"

const checks: Array<{ name: string; ok: boolean; detail: string }> = []
function check(name: string, ok: boolean, detail = ""): void {
  checks.push({ name, ok, detail })
  console.log(`${ok ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${name}${detail ? `  — ${detail}` : ""}`)
}
function skip(name: string, why: string): void {
  console.log(`ПРОПУСК  ${name}  — ${why}`)
}

const LANE_BAR = ".tracks-panel__gtrack-header:not(.tracks-panel__overall-header)"
const BAR = ".graph-drag-bar"
/** Канонический порядок строк режимов в блоке «Gnaural расписание» (GTRACK_MODES). */
const MODE_NAMES = ["Базовая частота", "Частота биений", "Громкость", "Баланс"] as const
/** Идентификатор графика режима → подпись его строки в выпадашке. */
const MODE_LABEL: Record<string, string> = {
  "mode:base": MODE_NAMES[0],
  "mode:beat": MODE_NAMES[1],
  "mode:volume": MODE_NAMES[2],
  "mode:balance": MODE_NAMES[3],
}

/** Один жест: нажать на полоске, перевалить порог, доехать до цели, отпустить. */
async function drag(page: Page, fx: number, fy: number, tx: number, ty: number): Promise<void> {
  await page.mouse.move(fx, fy)
  await page.mouse.down()
  await page.mouse.move(fx, fy + 8, { steps: 3 }) // порог GD4.1
  await page.mouse.move(tx, ty, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(700)
}

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const fixture = await corpusGnauralPath()

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 880 } })
  const pageErrors: string[] = []
  page.on("pageerror", (aError) => pageErrors.push(String(aError)))

  async function boot(): Promise<void> {
    await page.waitForTimeout(1000)
    await preloadFixture(page, fixture)
    await page.locator(LANE_BAR).first().waitFor({ timeout: 60_000 })
    await page.waitForTimeout(2500)
  }
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await boot()

  /** Видимые графики каждой дорожки, в порядке отрисовки. */
  const laneGraphs = (): Promise<Array<{ lane: string; graphs: string[] }>> => page.evaluate(() => {
    const out = new Map<string, string[]>()
    for (const el of document.querySelectorAll<HTMLElement>("[data-graph-id]")) {
      if (el.offsetParent === null) continue // свёрнутая дорожка: график смонтирован, но не на экране
      const lane = el.dataset.graphLane ?? "?"
      out.set(lane, [...(out.get(lane) ?? []), el.dataset.graphId ?? "?"])
    }
    return [...out.entries()].map(([lane, graphs]) => ({ lane, graphs }))
  })
  const graphsOf = async (lane: string): Promise<string[]> =>
    (await laneGraphs()).find((l) => l.lane === lane)?.graphs ?? []
  const blockOrder = (): Promise<string[]> => page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-block-id]")]
      .map((e) => ({ id: e.dataset.blockId ?? "?", y: Math.round(e.getBoundingClientRect().top) }))
      .filter((b, i, a) => a.findIndex((x) => x.id === b.id) === i)
      .sort((a, b) => a.y - b.y)
      .map((b) => b.id))
  const channels = (): Promise<string[]> => page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-track-kind="waveform"]')].map((e) => e.dataset.trackChannel ?? "?"))

  /** Включить/выключить режим дорожки её же выпадашкой — тем путём, которым это делает владелец.
   *  Строка режима адресуется ПОЗИЦИЕЙ в каноническом порядке, а не поиском по тексту: строка
   *  «Громкость» несёт тумблер «Полоса баланса (L/R громкость)», и поиск по слову находил бы её. */
  async function setLaneMode(lane: string, modeName: string, on: boolean): Promise<void> {
    const bar = page.locator(`[data-gtrack-lane-bar="${lane}"]`)
    await bar.scrollIntoViewIfNeeded()
    await openLaneForm(page, bar)
    await page.locator("[data-lane-panel]").waitFor({ timeout: 10_000 })
    await page.waitForTimeout(300)
    const row = page.locator(".lane-view__block--schedule .lane-view__mode-row")
      .nth(MODE_NAMES.indexOf(modeName as (typeof MODE_NAMES)[number]))
      .locator(".lane-view__mode-box").first()
    const checked = async (): Promise<boolean> => {
      const cls = (await row.getAttribute("class")) ?? ""
      return cls.includes("q-checkbox--truthy") || (await row.locator(".q-checkbox__inner--truthy").count()) > 0
    }
    if ((await checked()) !== on) {
      await row.click()
      await page.waitForTimeout(700)
    }
    await page.keyboard.press("Escape")
    await page.waitForTimeout(500)
  }

  // ─────────── 1. Полоска у КАЖДОГО графика, и она выглядит как заказано ───────────
  const rest = await page.evaluate((sel) => {
    const bars = [...document.querySelectorAll<HTMLElement>(sel)]
    const visible = bars.filter((b) => b.offsetParent !== null)
    const graphs = [...document.querySelectorAll<HTMLElement>("[data-graph-row]")]
    let spans = 0
    for (const b of visible) {
      const host = b.parentElement
      if (host === null) continue
      const hb = host.getBoundingClientRect()
      const bb = b.getBoundingClientRect()
      if (Math.abs(bb.left - hb.left) < 1 && Math.abs(bb.height - hb.height) < 1) spans += 1
    }
    const dots = visible[0] === undefined ? null : getComputedStyle(visible[0], "::after")
    return {
      bars: bars.length,
      visibleBars: visible.length,
      graphs: graphs.length,
      visibleGraphs: graphs.filter((g) => g.offsetParent !== null).length,
      widths: [...new Set(visible.map((b) => Math.round(b.getBoundingClientRect().width)))],
      spans,
      cursor: visible[0] === undefined ? "?" : getComputedStyle(visible[0]).cursor,
      dotsHeight: dots?.height ?? "?",
      dotsWidth: dots?.width ?? "?",
      oldGrips: document.querySelectorAll(".waveform-view__grip, .spectrogram-view__grip, .gtrack-view__accent").length,
      headerGrips: document.querySelectorAll(".tracks-panel__gtrack-header-stripe--grip").length,
      laneBars: document.querySelectorAll(".tracks-panel__gtrack-header:not(.tracks-panel__overall-header)").length,
      overallBars: document.querySelectorAll(".tracks-panel__overall-header").length,
    }
  }, BAR)
  check("полоска есть у КАЖДОГО графика (требование 1)", rest.bars === rest.graphs && rest.bars > 0,
    `полосок ${rest.bars}, графиков ${rest.graphs} (видимых ${rest.visibleBars}/${rest.visibleGraphs})`)
  check("каждая полоска идёт по левому краю своего графика во всю его высоту",
    rest.spans === rest.visibleBars, `совпало ${rest.spans} из ${rest.visibleBars}`)
  check("в покое полоска шириной 4px, одинаково у всех", rest.widths.length === 1 && rest.widths[0] === 4,
    `ширины: ${rest.widths.join(",")}`)
  check("курсор-рука над полоской (требование 3)", rest.cursor === "grab", rest.cursor)
  check("три точки видны в покое (колонка 6d при d=2px)", rest.dotsHeight === "12px" && rest.dotsWidth === "2px",
    `${rest.dotsWidth} x ${rest.dotsHeight}`)
  check("старые грипы (шесть точек у волны/спектра, accent-полоска кривой) снесены", rest.oldGrips === 0,
    `их ${rest.oldGrips}`)
  check("шапки обоих общих стеков тоже стали грипами (стеки ходят среди дорожек)",
    rest.headerGrips === rest.laneBars + rest.overallBars,
    `грипов ${rest.headerGrips} при ${rest.laneBars} барах дорожек + ${rest.overallBars} барах стеков`)

  // ─────────── 2. Наведение: полоска растёт до грипа трекбара, ХОЛСТ не шевелится (R2) ───────────
  const firstBar = page.locator(`${BAR}:visible`).first()
  await firstBar.scrollIntoViewIfNeeded()
  const canvasBefore = await page.evaluate((sel) => {
    const bar = [...document.querySelectorAll<HTMLElement>(sel)].find((b) => b.offsetParent !== null)
    const canvas = bar?.parentElement?.querySelector("canvas") ?? null
    return { barW: bar === null || bar === undefined ? -1 : Math.round(bar.getBoundingClientRect().width),
      canvasW: canvas === null ? -1 : Math.round(canvas.getBoundingClientRect().width) }
  }, BAR)
  await firstBar.hover()
  await page.waitForTimeout(300)
  const canvasAfter = await page.evaluate((sel) => {
    const bar = [...document.querySelectorAll<HTMLElement>(sel)].find((b) => b.offsetParent !== null)
    const canvas = bar?.parentElement?.querySelector("canvas") ?? null
    const dots = bar === null || bar === undefined ? null : getComputedStyle(bar, "::after")
    return { barW: bar === null || bar === undefined ? -1 : Math.round(bar.getBoundingClientRect().width),
      canvasW: canvas === null ? -1 : Math.round(canvas.getBoundingClientRect().width),
      dotsHeight: dots?.height ?? "?", dotsWidth: dots?.width ?? "?" }
  }, BAR)
  // Геометрия грипа трекбара (SI1.1): точка d=3px, плитка 2d, колонка 6d=18px, полоска 10px.
  check("при наведении полоска растёт до размеров грипа трекбара (требование 3)",
    canvasBefore.barW === 4 && canvasAfter.barW === 10 && canvasAfter.dotsHeight === "18px" && canvasAfter.dotsWidth === "3px",
    `${canvasBefore.barW}px → ${canvasAfter.barW}px, точки ${canvasAfter.dotsWidth} x ${canvasAfter.dotsHeight}`)
  check("R2: холст графика при этом НЕ меняет ширину — полоска оверлей, а не элемент потока",
    canvasBefore.canvasW > 0 && canvasBefore.canvasW === canvasAfter.canvasW,
    `холст ${canvasBefore.canvasW} → ${canvasAfter.canvasW}`)

  // ─────────── 3. Порядок графиков ВНУТРИ дорожки + персист ───────────
  const lanes0 = await laneGraphs()
  const multi = lanes0.find((l) => l.graphs.length > 1)
  const single = lanes0.find((l) => l.lane !== multi?.lane)
  if (multi === undefined || single === undefined) {
    skip("перестановка графика внутри дорожки", "в корпусе нет дорожки с двумя видимыми графиками")
  } else {
    const barOf = (lane: string, graph: string) =>
      page.locator(`[data-graph-lane="${lane}"][data-graph-id="${graph}"] ${BAR}`)
    const boxOf = (lane: string, graph: string) =>
      page.locator(`[data-graph-lane="${lane}"][data-graph-id="${graph}"]`).boundingBox()

    await page.locator(`[data-graph-lane="${multi.lane}"]`).first().scrollIntoViewIfNeeded()
    const src = await barOf(multi.lane, multi.graphs[0]!).boundingBox()
    const dst = await boxOf(multi.lane, multi.graphs[1]!)
    await drag(page, src!.x + src!.width / 2, src!.y + src!.height / 2, dst!.x + 300, dst!.y + dst!.height / 2)
    const swapped = await graphsOf(multi.lane)
    check("график переставлен ВНУТРИ своей дорожки",
      swapped[0] === multi.graphs[1] && swapped[1] === multi.graphs[0],
      `${multi.graphs.join(",")} → ${swapped.join(",")}`)

    // Персист: порядок живёт в настройках файла, значит переживает перезагрузку страницы.
    await page.reload({ waitUntil: "load" })
    await boot()
    const afterReload = await graphsOf(multi.lane)
    check("порядок графиков ПЕРЕЖИВАЕТ перезагрузку (настройки файла)",
      JSON.stringify(afterReload) === JSON.stringify(swapped), `после перезагрузки: ${afterReload.join(",")}`)

    // ─────────── 4. Тихий отказ: на чужую дорожку график не уходит (требование 2) ───────────
    //
    // ПРОВЕРКА ДОЛЖНА БЫТЬ НЕБЕСПЛАТНОЙ. Первая версия тащила график на чужую дорожку, чьи
    // идентификаторы графиков с нашими НЕ пересекались, и проходила даже со снятой защитой: цель
    // просто не находилась в списке своей дорожки, и перестановка отменялась сама. Красный тест
    // (защита убрана, сборка, прогон) это и показал — 22/22 зелёных на сломанном коде.
    // Поэтому чужой дорожке СПЕЦИАЛЬНО добавляется режим, идентификатор которого есть и у нас:
    // теперь без защиты жест переставил бы наши собственные графики, и разница видна.
    // Чужая дорожка выбирается ПО ЭКРАНУ, а не по списку: mouse.* адресует вьюпорт, и сосед,
    // оставшийся за его краем, для elementFromPoint не существует — жест до него просто не дойдёт,
    // и проверка снова прошла бы сама собой (та же ловушка probe-drag-needs-scroll, что уже
    // подделала зелёный один раз в этом же шаге).
    await page.locator(`[data-graph-lane="${multi.lane}"]`).first().scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    const foreignLane = await page.evaluate((mine) => {
      for (const el of document.querySelectorAll<HTMLElement>("[data-graph-lane]")) {
        const lane = el.dataset.graphLane ?? ""
        if (lane === mine || el.offsetParent === null) continue
        const r = el.getBoundingClientRect()
        if (r.top >= 0 && r.bottom <= window.innerHeight && r.height > 40) return lane
      }
      return null
    }, multi.lane)
    const foreignBefore = foreignLane === null ? [] : await graphsOf(foreignLane)
    const collide = multi.graphs.find((g) => g.startsWith("mode:")) ?? multi.graphs[0]!
    const collideName = MODE_LABEL[collide] ?? null
    if (foreignLane === null || collideName === null || foreignBefore.includes(collide)) {
      skip("тихий отказ при уходе на чужую дорожку", "не удалось подготовить пересечение идентификаторов")
    } else {
      await setLaneMode(foreignLane, collideName, true)
      const foreignArmed = await graphsOf(foreignLane)
      check("подготовка: у чужой дорожки теперь есть график с ТЕМ ЖЕ идентификатором",
        foreignArmed.includes(collide), `чужая дорожка: ${foreignBefore.join(",")} → ${foreignArmed.join(",")}`)

      const mineBefore = await graphsOf(multi.lane)
      const mover = mineBefore.find((g) => g !== collide) ?? mineBefore[0]!
      // Включение режима добавило чужой дорожке график и сдвинуло раскладку, поэтому позиции
      // берутся ЗАНОВО. И приводить в окно надо не один из двух графиков, а ОБА сразу: они на
      // разной высоте, и scrollIntoView для одного выталкивает другой за край.
      await page.evaluate(([a, b]) => {
        const sc = document.querySelector<HTMLElement>(".tracks-panel__scroll")
        const ea = document.querySelector<HTMLElement>(a!)
        const eb = document.querySelector<HTMLElement>(b!)
        if (sc === null || ea === null || eb === null) return
        const ra = ea.getBoundingClientRect()
        const rb = eb.getBoundingClientRect()
        const view = sc.getBoundingClientRect()
        const bottom = Math.max(ra.bottom, rb.bottom)
        const top = Math.min(ra.top, rb.top)
        if (bottom > view.bottom - 8) sc.scrollTop += bottom - (view.bottom - 8)
        else if (top < view.top + 8) sc.scrollTop -= (view.top + 8) - top
      }, [
        `[data-graph-lane="${multi.lane}"][data-graph-id="${mover}"]`,
        `[data-graph-lane="${foreignLane}"][data-graph-id="${collide}"]`,
      ])
      await page.waitForTimeout(400)
      const src2 = await barOf(multi.lane, mover).boundingBox()
      const foreignTarget = await page.locator(`[data-graph-lane="${foreignLane}"][data-graph-id="${collide}"]`).boundingBox()
      const onScreen = (b: { y: number; height: number } | null): boolean =>
        b !== null && b.y >= 0 && b.y + b.height <= 880
      // Отдельная проверка, и она не формальность: без неё жест, не доехавший до цели за краем
      // экрана, выглядел бы как «порядок не изменился», то есть как УСПЕХ. Именно так эта проверка
      // и зеленела на заведомо сломанном коде, пока красный тест не показал подделку.
      check("предусловие: перетаскиваемый график и чужая цель ОБА на экране — иначе жест не дойдёт",
        onScreen(src2) && onScreen(foreignTarget),
        `свой y=${src2?.y.toFixed(0)} h=${src2?.height.toFixed(0)} | чужой y=${foreignTarget?.y.toFixed(0)} h=${foreignTarget?.height.toFixed(0)}`)
      if (src2 !== null && foreignTarget !== null) {
        await drag(page, src2.x + src2.width / 2, src2.y + src2.height / 2,
          foreignTarget.x + 300, foreignTarget.y + foreignTarget.height / 2)
        const mineNow = await graphsOf(multi.lane)
        const foreignNow = await graphsOf(foreignLane)
        check("график НЕ переезжает в чужой трек, и НИ ОДИН из двух треков не перестраивается (требование 2)",
          JSON.stringify(mineNow) === JSON.stringify(mineBefore) && JSON.stringify(foreignNow) === JSON.stringify(foreignArmed),
          `свой ${mineBefore.join(",")} → ${mineNow.join(",")} | чужой ${foreignArmed.join(",")} → ${foreignNow.join(",")}`)
      }
      await setLaneMode(foreignLane, collideName, false)
      check("режимы чужой дорожки восстановлены",
        JSON.stringify(await graphsOf(foreignLane)) === JSON.stringify(foreignBefore),
        (await graphsOf(foreignLane)).join(","))
    }

    // ─────────── 5. Esc посреди жеста возвращает порядок ───────────
    await page.locator(`[data-graph-lane="${multi.lane}"]`).first().scrollIntoViewIfNeeded()
    const src3 = await barOf(multi.lane, swapped[0]!).boundingBox()
    const dst3 = await boxOf(multi.lane, swapped[1]!)
    await page.mouse.move(src3!.x + src3!.width / 2, src3!.y + src3!.height / 2)
    await page.mouse.down()
    await page.mouse.move(src3!.x + src3!.width / 2, src3!.y + src3!.height / 2 + 8, { steps: 3 })
    await page.mouse.move(dst3!.x + 300, dst3!.y + dst3!.height / 2, { steps: 10 })
    const midDrag = await graphsOf(multi.lane)
    await page.keyboard.press("Escape")
    await page.waitForTimeout(400)
    await page.mouse.up()
    await page.waitForTimeout(600)
    const afterEsc = await graphsOf(multi.lane)
    // Проверка небесплатна ровно потому, что рядом стоит вторая: жест ОБЯЗАН был что-то поменять
    // до Esc, иначе зелёный откат не значил бы ничего (память assertions-that-pass-by-themselves).
    check("жест до Esc действительно менял порядок", JSON.stringify(midDrag) !== JSON.stringify(swapped),
      `${swapped.join(",")} → ${midDrag.join(",")}`)
    check("Esc посреди жеста возвращает порядок графиков",
      JSON.stringify(afterEsc) === JSON.stringify(swapped), `после Esc: ${afterEsc.join(",")}`)

    // Возврат корпуса: переставить обратно.
    await page.locator(`[data-graph-lane="${multi.lane}"]`).first().scrollIntoViewIfNeeded()
    const src4 = await barOf(multi.lane, swapped[0]!).boundingBox()
    const dst4 = await boxOf(multi.lane, swapped[1]!)
    await drag(page, src4!.x + src4!.width / 2, src4!.y + src4!.height / 2, dst4!.x + 300, dst4!.y + dst4!.height / 2)
    check("порядок графиков корпуса восстановлен",
      JSON.stringify(await graphsOf(multi.lane)) === JSON.stringify(multi.graphs),
      (await graphsOf(multi.lane)).join(","))
  }

  // ─────────── 6. Каналы L↔R общей волны — то, что владелец назвал сломанным ───────────
  const ch0 = await channels()
  if (ch0.length < 2) {
    skip("свап каналов L↔R общей волны", `каналов ${ch0.length}, менять нечего`)
  } else {
    const chWrap = page.locator('[data-track-kind="waveform"]').first().locator("xpath=..")
    await chWrap.scrollIntoViewIfNeeded()
    const chBar = await chWrap.locator(BAR).boundingBox()
    const chDst = await page.locator('[data-track-kind="waveform"]').nth(1).boundingBox()
    await drag(page, chBar!.x + chBar!.width / 2, chBar!.y + chBar!.height / 2, chDst!.x + 400, chDst!.y + chDst!.height / 2)
    const ch1 = await channels()
    check("каналы L↔R общей волны меняются местами (прежний жест не работал вовсе)",
      ch1[0] === ch0[1] && ch1[1] === ch0[0], `${ch0.join(",")} → ${ch1.join(",")}`)
    const chWrap2 = page.locator('[data-track-kind="waveform"]').first().locator("xpath=..")
    await chWrap2.scrollIntoViewIfNeeded()
    const chBar2 = await chWrap2.locator(BAR).boundingBox()
    const chDst2 = await page.locator('[data-track-kind="waveform"]').nth(1).boundingBox()
    await drag(page, chBar2!.x + chBar2!.width / 2, chBar2!.y + chBar2!.height / 2, chDst2!.x + 400, chDst2!.y + chDst2!.height / 2)
    check("порядок каналов корпуса восстановлен", JSON.stringify(await channels()) === JSON.stringify(ch0),
      (await channels()).join(","))
  }

  // ─────────── 7. Блоки: общий стек едет среди дорожек, и жест дотягивается автопрокруткой ───────────
  const blocks0 = await blockOrder()
  const scrollBox = await page.locator(".tracks-panel__scroll").boundingBox()
  const spectrumHeader = page.locator('[data-block-id="overall-spectrum"].tracks-panel__overall-header')
  await spectrumHeader.scrollIntoViewIfNeeded()
  const specGrip = await spectrumHeader.locator(".tracks-panel__gtrack-header-stripe--grip").boundingBox()
  // Указатель ставится в верхнюю зону автопрокрутки и ПРОСТО УДЕРЖИВАЕТСЯ: стек обязан уехать вверх
  // сам. Это и проверка автопрокрутки, и единственный способ дотянуться до цели за пределами окна.
  const scrollTop = (): Promise<number> => page.evaluate(() =>
    Math.round(document.querySelector(".tracks-panel__scroll")?.scrollTop ?? -1))
  await page.mouse.move(specGrip!.x + specGrip!.width / 2, specGrip!.y + specGrip!.height / 2)
  await page.mouse.down()
  await page.mouse.move(specGrip!.x + specGrip!.width / 2, specGrip!.y + specGrip!.height / 2 + 8, { steps: 3 })
  const st0 = await scrollTop()
  await page.mouse.move(400, scrollBox!.y + 6, { steps: 6 })
  await page.waitForTimeout(2500)
  const st1 = await scrollTop()
  await page.mouse.up()
  await page.waitForTimeout(700)
  const blocks1 = await blockOrder()
  check("автопрокрутка тянет жест за пределы экрана (указатель просто удержан у кромки)",
    st1 < st0, `scrollTop ${st0} → ${st1}`)
  check("общий стек уехал вверх среди дорожек (блочный порядок изменился)",
    blocks1.indexOf("overall-spectrum") < blocks0.indexOf("overall-spectrum"),
    `место спектра ${blocks0.indexOf("overall-spectrum")} → ${blocks1.indexOf("overall-spectrum")} из ${blocks1.length}`)

  // Возврат: тем же приёмом вниз.
  const spectrumHeader2 = page.locator('[data-block-id="overall-spectrum"].tracks-panel__overall-header')
  await spectrumHeader2.scrollIntoViewIfNeeded()
  const specGrip2 = await spectrumHeader2.locator(".tracks-panel__gtrack-header-stripe--grip").boundingBox()
  await page.mouse.move(specGrip2!.x + specGrip2!.width / 2, specGrip2!.y + specGrip2!.height / 2)
  await page.mouse.down()
  await page.mouse.move(specGrip2!.x + specGrip2!.width / 2, specGrip2!.y + specGrip2!.height / 2 + 8, { steps: 3 })
  await page.mouse.move(400, scrollBox!.y + scrollBox!.height - 6, { steps: 6 })
  await page.waitForTimeout(4000)
  await page.mouse.up()
  await page.waitForTimeout(700)
  check("порядок блоков корпуса восстановлен", JSON.stringify(await blockOrder()) === JSON.stringify(blocks0),
    (await blockOrder()).slice(-3).join(","))

  // ─────────── 8. Полоска не съела жесты графика: клик по канве рядом с ней перематывает ───────────
  // Позиция читается из поля «Позиция» статус-бара — того же, что видит владелец, и того же, что
  // читает probe-seek-any-graph. Разбирает её НАСТОЯЩАЯ parseTime из приложения: своя копия разбора
  // — это вторая, расходящаяся правда, и первая же попытка написать её здесь дала NaN.
  // Текст всего бара для этого не годится вовсе: там иконки и подписи, число уходит за срез, и
  // сравнение «строка изменилась» тихо проходит по неизменной строке.
  const positionSec = async (): Promise<number> => {
    const raw = (await page.locator(".track-status-bar__input input").first().inputValue()).trim()
    return parseTime(raw, raw.includes(":") ? "hms" : "sec")
  }
  const seekable = page.locator(`${BAR}:visible`).first()
  await seekable.scrollIntoViewIfNeeded()
  const seekBox = await seekable.boundingBox()
  const posBefore = await positionSec()
  // 400px правее полоски: гарантированно на канве и далеко от её левого края.
  await page.mouse.click(seekBox!.x + 400, seekBox!.y + seekBox!.height / 2)
  await page.waitForTimeout(900)
  const posAfter = await positionSec()
  check("клик по канве в 400px правее полоски по-прежнему перематывает (жесты графика целы)",
    Number.isFinite(posBefore) && Number.isFinite(posAfter) && Math.abs(posAfter - posBefore) > 1,
    `позиция ${posBefore.toFixed(2)} с → ${posAfter.toFixed(2)} с`)

  check("ошибок страницы нет", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const failed = checks.filter((c) => !c.ok)
console.log(`\nИтог: ${checks.length - failed.length}/${checks.length} проверок пройдено`)
if (failed.length > 0) process.exitCode = 1
