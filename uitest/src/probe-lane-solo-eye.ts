// lane-solo-eye LS3.1 — приёмочная проба в СОБРАННОМ приложении (владелец 2026-08-14: глаз в бар
// дорожки левее шестерёнки, у него каретка с подформой «Соло-звук», из настроек дорожки подформа
// убрана, форма компактнее).
//
// Проверяет живой DOM, а не свою копию вёрстки:
//   1. в баре дорожки есть глаз и каретка, и они левее шестерёнки настроек;
//   2. в диалоге настроек дорожки больше НЕТ раздела «Соло-звук» (остались «График» и «Голоса»);
//   3. каретка открывает меню: три чипа (Волна / Спектр / Волна+Спектр), подсказка, фиксированная
//      ширина; «Размещение» появляется только когда соло включено;
//   4. чипы взаимоисключаются по правилу VS4.6: «Волна+Спектр» гасит отдельные графики.
//
// Запуск: node src/probe-lane-solo-eye.ts   (нужен свежий `bun run build` в MindWaveCore/ui)
import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { corpusDir, corpusGnauralPath } from "./corpus-seed.ts"
import { startSandboxServer } from "./sandbox.ts"

const checks: Array<{ name: string; ok: boolean; detail: string }> = []
function check(name: string, ok: boolean, detail = ""): void {
  checks.push({ name, ok, detail })
  console.log(`${ok ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${name}${detail ? `  — ${detail}` : ""}`)
}

const sandbox = await startSandboxServer({ sandboxDir: corpusDir, copyFixtures: false })
const fixture = await corpusGnauralPath()

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 880 } })
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)

  // 1. Положение в баре: глаз + каретка левее шестерёнки настроек.
  const layout = await page.evaluate(() => {
    const header = document.querySelector<HTMLElement>(".tracks-panel__gtrack-header")
    if (!header) return null
    const eye = header.querySelector<HTMLElement>(".lane-view__eye")
    const caret = header.querySelector<HTMLElement>(".lane-view__caret")
    const gears = header.querySelectorAll<HTMLElement>(".tracks-panel__gtrack-header-gear")
    const gear = gears[gears.length - 1]
    if (!eye || !caret || !gear) return { eye: !!eye, caret: !!caret, gear: !!gear }
    const r = (el: HTMLElement) => el.getBoundingClientRect()
    return {
      eye: true,
      caret: true,
      gear: true,
      eyeRight: Math.round(r(eye).right),
      caretRight: Math.round(r(caret).right),
      gearLeft: Math.round(r(gear).left),
      // «склеены»: между глазом и кареткой не должно быть заметного зазора
      gap: Math.round(r(caret).left - r(eye).right),
    }
  })
  check(
    "глаз и каретка есть в баре дорожки",
    layout !== null && layout.eye && layout.caret && layout.gear,
    JSON.stringify(layout),
  )
  if (layout !== null && "eyeRight" in layout) {
    check(
      "глаз и каретка левее шестерёнки настроек",
      layout.caretRight <= layout.gearLeft + 0.5 && layout.eyeRight <= layout.caretRight,
      `глаз.право=${layout.eyeRight} каретка.право=${layout.caretRight} шестерёнка.лево=${layout.gearLeft}`,
    )
    check("пара склеена (зазор ≤ 4px)", layout.gap <= 4, `зазор=${layout.gap}px`)
  }

  // 2. В диалоге настроек дорожки нет раздела «Соло-звук».
  // Именно шестерёнка ПЕРВОГО бара дорожки: .last() по всей странице попадает в общий хедер
  // волны/спектра, у которого свой диалог.
  await page
    .locator(".tracks-panel__gtrack-header")
    .first()
    .locator(".tracks-panel__gtrack-header-gear")
    .last()
    .click()
  await page.locator(".tracks-panel__wf-settings-nav").first().waitFor({ timeout: 10_000 })
  const tabs = await page.evaluate(() =>
    [...document.querySelectorAll(".tracks-panel__wf-settings-nav .q-item")].map((el) =>
      (el.textContent ?? "").trim(),
    ),
  )
  // LS6.1 (владелец): «График» тоже уехал в подформу — в диалоге остались только «Голоса».
  check(
    "в настройках дорожки остались только «Голоса»",
    tabs.length === 1 && tabs[0] === "Голоса",
    `разделы: ${tabs.join(" | ")}`,
  )
  const dialogEye = await page.locator(".tracks-panel__wf-settings .q-card__section .q-icon", { hasText: "visibility" }).count()
  check("глаз ушёл из шапки диалога", dialogEye === 0, `иконок visibility в шапке: ${dialogEye}`)
  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)

  // 3. Каретка открывает подформу.
  await page.locator(".tracks-panel__gtrack-header .lane-view__caret").first().click()
  await page.locator(".lane-view__menu").waitFor({ timeout: 10_000 })
  const form = await page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>(".lane-view__menu")
    if (!menu) return null
    const chips = [...menu.querySelectorAll<HTMLElement>(".lane-view__chip")]
    return {
      width: Math.round(menu.getBoundingClientRect().width),
      height: Math.round(menu.getBoundingClientRect().height),
      chips: chips.map((c) => (c.textContent ?? "").trim()),
      chipRows: new Set(chips.map((c) => Math.round(c.getBoundingClientRect().top))).size,
      hint: (menu.querySelector(".lane-view__hint")?.textContent ?? "").trim(),
      placement: menu.querySelector(".lane-view__placement") !== null,
    }
  })
  check("меню подформы открылось", form !== null, JSON.stringify(form))
  if (form !== null) {
    check(
      "три чипа в ОДНУ строку",
      form.chips.length === 3 && form.chipRows === 1,
      `чипы: ${form.chips.join(" | ")} строк=${form.chipRows}`,
    )
    check("подсказка на месте", form.hint.startsWith("Волна/спектр только голосов"), form.hint)
    // LS-D15 rev 2: полоса вернулась ПОД чекбокс, поэтому ширины 360px хватает под полные подписи.
    check("ширина меню = 360px", form.width === 360, `${form.width}x${form.height}px`)
  }

  // LS6 (владелец): блок «Gnaural расписание» — по чекбоксу на режим, полоса подрежима ПОД ним на
  // своей строке; текста «Отображать на графике» больше нет.
  const schedule = await page.evaluate(() => {
    const block = document.querySelector<HTMLElement>(".lane-view__block--schedule")
    if (block === null) return null
    const rows = [...block.querySelectorAll<HTMLElement>(".lane-view__mode-row")]
    return {
      head: (block.querySelector(".lane-view__block-head")?.textContent ?? "").trim(),
      labels: rows.map((r) => (r.querySelector(".lane-view__mode-box")?.textContent ?? "").trim()),
      bands: rows.map((r) => {
        const band = r.querySelector<HTMLElement>(".lane-view__band")
        const box = r.querySelector<HTMLElement>(".lane-view__mode-box")
        if (band === null || box === null) return null
        const br = band.getBoundingClientRect()
        const cr = box.getBoundingClientRect()
        return {
          text: (band.textContent ?? "").trim(),
          // LS6.5 (владелец): полоса — ПОД своим чекбоксом с отступом, как было в диалоге настроек.
          below: br.top >= cr.bottom - 0.5,
          indented: br.left > cr.left,
          oneLine: br.height <= 26,
        }
      }),
      showTextGone: !block.textContent?.includes("Отображать на графике"),
    }
  })
  check("блок расписания: 4 режима своими именами", schedule !== null &&
    schedule.labels.join(" | ") === "Базовая частота | Частота биений | Громкость | Баланс" &&
    schedule.showTextGone, JSON.stringify(schedule?.labels))
  check(
    "полосы подрежимов — под своими чекбоксами, с отступом, в одну строку",
    schedule !== null &&
      [0, 2].every((i) => schedule.bands[i]?.below === true && schedule.bands[i]?.indented === true && schedule.bands[i]?.oneLine === true) &&
      schedule.bands[1] === null && schedule.bands[3] === null,
    JSON.stringify(schedule?.bands),
  )

  // 4. Поведение чипов: включение соло открывает «Размещение», «Волна+Спектр» гасит отдельные.
  const chipByLabel = (label: string) => page.locator(".lane-view__menu .lane-view__chip", { hasText: label }).first()
  const chipOn = async (label: string): Promise<boolean> => {
    const cls = (await chipByLabel(label).getAttribute("class")) ?? ""
    return cls.includes("bg-primary")
  }
  // Состояние дорожки в песочнице переживает прогоны, поэтому исходное «выключено» нужно СОЗДАТЬ,
  // а не предполагать: иначе проверка «включилось» прошла бы сама по себе (память
  // assertions-that-pass-by-themselves).
  for (const label of ["Волна+Спектр", "Волна", "Спектр"]) {
    if (await chipOn(label)) {
      await chipByLabel(label).click()
      await page.waitForTimeout(400)
    }
  }
  check(
    "соло явно сброшено в выключенное состояние",
    !(await chipOn("Волна")) && !(await chipOn("Спектр")) && !(await chipOn("Волна+Спектр")) &&
      (await page.locator(".lane-view__placement").count()) === 0,
  )

  await chipByLabel("Волна").click()
  await page.waitForTimeout(500)
  check("чип «Волна» включился", await chipOn("Волна"))
  check(
    "появилось «Размещение»",
    (await page.locator(".lane-view__placement").count()) === 1,
  )

  await chipByLabel("Волна+Спектр").click()
  await page.waitForTimeout(500)
  check(
    "«Волна+Спектр» гасит отдельные графики (VS4.6)",
    (await chipOn("Волна+Спектр")) && !(await chipOn("Волна")) && !(await chipOn("Спектр")),
  )

  await chipByLabel("Волна+Спектр").click()
  await page.waitForTimeout(500)
  check(
    "выключение соло убирает «Размещение»",
    !(await chipOn("Волна+Спектр")) && (await page.locator(".lane-view__placement").count()) === 0,
  )

  // LS-D14 (владелец): снятый чекбокс «Gnaural расписание» прячет КРИВЫЕ, а сам трек (его бар)
  // остаётся на экране — и галочки режимов при этом не теряются.
  const scheduleBox = page.locator(".lane-view__head--schedule").first()
  const curveCount = (): Promise<number> => page.locator(".tracks-panel__gtrack-inline").count()
  const barCount = (): Promise<number> => page.locator(".tracks-panel__gtrack-header").count()
  const curvesBefore = await curveCount()
  const barsBefore = await barCount()
  await scheduleBox.click()
  await page.waitForTimeout(900)
  const modesAfterHide = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".lane-view__block--schedule .lane-view__mode-box")].filter((el) =>
      el.classList.contains("q-checkbox--truthy") || el.querySelector(".q-checkbox__inner--truthy") !== null,
    ).length,
  )
  check(
    "снятое «Gnaural расписание» прячет кривые, бар дорожки остаётся",
    (await curveCount()) < curvesBefore && (await barCount()) === barsBefore,
    `кривых было ${curvesBefore}, стало ${await curveCount()}; баров ${barsBefore}`,
  )
  check("галочки режимов при этом сохранились", modesAfterHide > 0, `отмечено режимов: ${modesAfterHide}`)
  await scheduleBox.click()
  await page.waitForTimeout(900)
  check("возврат чекбокса возвращает кривые", (await curveCount()) === curvesBefore)

  // LS5.6 (владелец): глаза больше нет и в левой колонке графика КРИВОЙ — он переехал в тайтлбар.
  check(
    "в левой колонке графика кривой нет глаза",
    (await page.evaluate(() =>
      [...document.querySelectorAll(".gtrack-view__side-actions .q-icon, .gtrack-view__side-actions .q-btn .q-icon")].filter(
        (el) => (el.textContent ?? "").trim() === "visibility_off",
      ).length,
    )) === 0,
  )

  // --- Требование 1: жёлтого глаза «скрытые подграфики» больше нет ни в одном баре.
  check(
    "левый глаз (скрытые подграфики) убран полностью",
    (await page.locator(".tracks-panel__gtrack-header-eye").count()) === 0,
  )

  // --- Требование 2: каретка видима — рамка вокруг пары и контрастный цвет глифов.
  const visibility = await page.evaluate(() => {
    const pair = document.querySelector<HTMLElement>(".tracks-panel__gtrack-header .lane-view")
    const caret = document.querySelector<HTMLElement>(".tracks-panel__gtrack-header .lane-view__caret")
    const editor = document.querySelector<HTMLElement>(".tracks-panel__gtrack-header .tracks-panel__gtrack-header-gear")
    if (!pair || !caret || !editor) return null
    const cs = (el: HTMLElement) => getComputedStyle(el)
    return {
      border: cs(pair).borderTopWidth,
      borderColor: cs(pair).borderTopColor,
      caretColor: cs(caret).color,
      editorColor: cs(editor).color,
      caretW: Math.round(caret.getBoundingClientRect().width),
    }
  })
  check("пара «глаз+каретка» обведена рамкой", visibility !== null && parseFloat(visibility.border) >= 1, JSON.stringify(visibility))
  if (visibility !== null) {
    // #e2e8f0 — контрастный к полосе бара (rgba(148,163,184,0.08) на тёмном фоне).
    check("каретка и иконка редактора контрастны", visibility.caretColor === "rgb(226, 232, 240)" && visibility.editorColor === "rgb(226, 232, 240)", `каретка=${visibility.caretColor} редактор=${visibility.editorColor}`)
    check("каретка имеет ненулевую ширину", visibility.caretW > 0, `${visibility.caretW}px`)
  }

  // --- Требование 3: чекбокс «Отображать графики» управляет видимостью соло-графиков.
  await chipByLabel("Волна").click()
  await page.waitForTimeout(600)
  const placementSeparate = page.locator(".lane-view__placement .q-btn", { hasText: "Отдельным графиком" }).first()
  await placementSeparate.click()
  await page.waitForTimeout(800)
  const graphsBox = page.locator(".lane-view__head--audio").first()
  check("чекбокс «Аудио-графики» на месте", (await graphsBox.count()) === 1)
  // LS6 (владелец): подформа = два визуально выделенных блока, «Gnaural расписание» первым, и в
  // каждом блоке его чекбокс — самый верхний контрол.
  // NP5.2 (владелец п.11, «удаление — в заголовке дорожки и в меню»): у непустой дорожки за ними
  // идёт ТРЕТИЙ блок, «Удалить голос» — без заголовка, одна красная кнопка (F-0100: замок LS6 считал
  // его нарушением). Блоки отображения проверяются как прежде, блок голоса — отдельно: последний.
  const blocks = await page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>(".lane-view__menu")
    if (!menu) return null
    const all = [...menu.querySelectorAll<HTMLElement>(".lane-view__block")]
    const list = all.filter((b) => !b.classList.contains("lane-view__block--voice"))
    const voice = all.filter((b) => b.classList.contains("lane-view__block--voice"))
    const cs = (el: HTMLElement) => getComputedStyle(el)
    return {
      count: list.length,
      order: list.map((b) => (b.querySelector(".lane-view__block-head")?.textContent ?? "").trim()),
      bordered: list.every((b) => parseFloat(cs(b).borderTopWidth) >= 1),
      headFirst: list.every((b) => {
        const head = b.querySelector<HTMLElement>(".lane-view__block-head")
        const rest = [...b.querySelectorAll<HTMLElement>(".lane-view__mode-row, .lane-view__chip")]
        return head !== null && rest.every((r) => head.getBoundingClientRect().top <= r.getBoundingClientRect().top)
      }),
      voiceBlocks: voice.length,
      voiceLast: voice.length === 0 || all[all.length - 1] === voice[0],
      voiceOnlyRemove: voice.every((b) =>
        b.querySelector(".lane-view__block-head") === null &&
        b.querySelectorAll(".q-btn").length === 1 && b.querySelector(".lane-view__remove-voice") !== null),
    }
  })
  check(
    "подформа = два обведённых блока, «Gnaural расписание» первым",
    blocks !== null && blocks.count === 2 && blocks.bordered && blocks.headFirst &&
      blocks.order[0] === "Gnaural расписание" && blocks.order[1] === "Аудио-графики",
    JSON.stringify(blocks),
  )
  check(
    "блок «Удалить голос» (NP5.2) — не больше одного, последним, только кнопка удаления",
    blocks !== null && blocks.voiceBlocks <= 1 && blocks.voiceLast && blocks.voiceOnlyRemove,
    JSON.stringify(blocks),
  )
  const sublanesShown = await page.locator(".tracks-panel__sublane").count()
  check("соло-график дорожки отрисован", sublanesShown > 0, `под-дорожек: ${sublanesShown}`)

  // LS5.1 (владелец): глаз соло-графика — СПРАВА у шестерёнки, как в баре дорожки, а не в левой
  // колонке side-actions. Проверяем на ОБОИХ представлениях: волна (WaveformView) и
  // спектр/волна+спектр (SpectrogramView — оверлей рисуется через него же).
  const soloEyeState = () => page.evaluate(() => {
    const sub = document.querySelector<HTMLElement>(".tracks-panel__sublane")
    if (!sub) return null
    const isEye = (el: Element) => (el.querySelector(".q-icon")?.textContent ?? "").trim() === "visibility_off"
    const right = [...sub.querySelectorAll<HTMLElement>(".waveform-view__actions .q-btn, .spectrogram-view__actions .q-btn")]
    const left = [...sub.querySelectorAll<HTMLElement>(".waveform-view__side-actions .q-btn, .spectrogram-view__side-actions .q-btn")]
    const eye = right.find(isEye) ?? null
    const gear = right.find((el) => (el.querySelector(".q-icon")?.textContent ?? "").trim() === "settings") ?? null
    return {
      inRight: eye !== null,
      inLeft: left.some(isEye),
      leftOfGear: eye !== null && gear !== null && eye.getBoundingClientRect().right <= gear.getBoundingClientRect().left + 0.5,
    }
  })
  const okEye = (s: Awaited<ReturnType<typeof soloEyeState>>): boolean =>
    s !== null && s.inRight && !s.inLeft && s.leftOfGear
  const waveEye = await soloEyeState()
  check("глаз графика «Волна» — справа у шестерёнки", okEye(waveEye), JSON.stringify(waveEye))

  await chipByLabel("Волна+Спектр").click()
  await page.waitForTimeout(1500)
  const overlayEye = await soloEyeState()
  check("глаз графика «Волна+Спектр» — справа у шестерёнки", okEye(overlayEye), JSON.stringify(overlayEye))
  await chipByLabel("Волна").click()
  await page.waitForTimeout(1200)

  // LS5.3 (владелец): спрятали график ЕГО глазом -> чип ГАСНЕТ полностью (обычное «выключено», не
  // приглушённый disable) и остаётся кликабельным — клик возвращает график.
  const chipDisabled = async (label: string): Promise<boolean> =>
    ((await chipByLabel(label).getAttribute("class")) ?? "").includes("disabled")
  check("до скрытия чип «Волна» горит", (await chipOn("Волна")) && !(await chipDisabled("Волна")))
  await page.keyboard.press("Escape")
  await page.waitForTimeout(300)
  await page.locator(".tracks-panel__sublane .waveform-view__actions .q-btn").first().click()
  await page.waitForTimeout(800)
  check("глаз графика спрятал под-дорожку", (await page.locator(".tracks-panel__sublane").count()) === 0)
  await page.locator(".tracks-panel__gtrack-header .lane-view__caret").first().click()
  await page.locator(".lane-view__menu").waitFor({ timeout: 10_000 })
  check(
    "после скрытия глазом чип «Волна» погас, но НЕ задизейблен",
    !(await chipOn("Волна")) && !(await chipDisabled("Волна")),
  )
  await chipByLabel("Волна").click()
  await page.waitForTimeout(1000)
  check(
    "клик по погасшему чипу возвращает график и зажигает чип",
    (await chipOn("Волна")) && (await page.locator(".tracks-panel__sublane").count()) === 1,
  )
  await graphsBox.click()
  await page.waitForTimeout(800)
  const sublanesHidden = await page.locator(".tracks-panel__sublane").count()
  check("снятие чекбокса прячет соло-график", sublanesHidden === sublanesShown - 1, `было ${sublanesShown}, стало ${sublanesHidden}`)
  await graphsBox.click()
  await page.waitForTimeout(800)
  check(
    "возврат чекбокса показывает его снова (замена убранному левому глазу)",
    (await page.locator(".tracks-panel__sublane").count()) === sublanesShown,
  )
  // Возвращаем дорожку в исходное состояние — соло выключено.
  await chipByLabel("Волна").click()
  await page.waitForTimeout(500)
  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)

  // --- Требование 4: глаз волны/спектра переехал в тайтлбар графика.
  const overall = await page.evaluate(() => {
    const headers = [...document.querySelectorAll<HTMLElement>(".tracks-panel__overall-header")]
    // Глаз в общих графиках не должен остаться НИ СЛЕВА, ни справа у шестерёнки (LS5.1 перенёс его
    // вправо, но у общих стеков он выключен пропом целиком).
    const inGraphEyes = [
      ...document.querySelectorAll(".audio-page__waveform-stack .waveform-view .q-icon, .audio-page__spectrogram-stack .spectrogram-view .q-icon"),
    ].filter((el) => (el.textContent ?? "").trim() === "visibility_off").length
    return {
      headers: headers.map((h) => {
        const title = h.querySelector<HTMLElement>(".tracks-panel__gtrack-header-title")
        const eyes = [...h.querySelectorAll<HTMLElement>(".tracks-panel__gtrack-header-act")]
        const viewmode = h.querySelector<HTMLElement>(".tracks-panel__gtrack-header-viewmode")
        return {
          title: (title?.textContent ?? "").trim(),
          eyes: eyes.length,
          badges: eyes.map((e) => (e.querySelector(".tracks-panel__gtrack-header-ch")?.textContent ?? "").trim()),
          afterTitle: title !== null && eyes.every((e) => e.getBoundingClientRect().left >= title.getBoundingClientRect().left),
          beforeIcons:
            viewmode !== null && eyes.every((e) => e.getBoundingClientRect().right <= viewmode.getBoundingClientRect().left + 0.5),
        }
      }),
      inGraphEyes,
    }
  })
  check("глаз убран из самих графиков волны/спектра", overall.inGraphEyes === 0, `глаз внутри графиков: ${overall.inGraphEyes}`)
  for (const h of overall.headers) {
    check(
      `тайтлбар «${h.title}»: глаз(а) в баре, левее иконок`,
      h.eyes > 0 && h.afterTitle && h.beforeIcons,
      `глаз: ${h.eyes} (${h.badges.join("/")})`,
    )
  }

  // Функционал сохранён: клик прячет канал, повторный — возвращает (крестик вместо меню-списка).
  // LS5.4 (владелец): и высота канала переживает hide/show. Разную высоту каналам СОЗДАЁМ здесь же
  // настоящим драгом разделителя — иначе проверка «высоты сохранились» прошла бы сама по себе на
  // двух одинаковых числах.
  const waveHeights = (): Promise<number[]> =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".audio-page__waveform-stack .waveform-view")].map((e) =>
        Math.round(e.getBoundingClientRect().height),
      ),
    )
  const divider = page.locator(".audio-page__waveform-stack .audio-page__spectrogram-divider").first()
  await divider.scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  const dbox = await divider.boundingBox()
  if (dbox !== null) {
    await page.mouse.move(dbox.x + 200, dbox.y + dbox.height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 12; i += 1) await page.mouse.move(dbox.x + 200, dbox.y + dbox.height / 2 + i * 5)
    await page.mouse.up()
    await page.waitForTimeout(700)
  }
  const heightsBefore = await waveHeights()
  check(
    "каналы общей волны имеют РАЗНУЮ высоту (драг разделителя)",
    heightsBefore.length === 2 && heightsBefore[0] !== heightsBefore[1],
    `высоты: ${heightsBefore.join(" / ")}`,
  )

  const waveHeader = page.locator(".tracks-panel__overall-header").first()
  const firstEye = waveHeader.locator(".tracks-panel__gtrack-header-act").first()
  const graphsBefore = await page.locator(".audio-page__waveform-stack .waveform-view").count()
  await firstEye.click()
  await page.waitForTimeout(800)
  const graphsAfter = await page.locator(".audio-page__waveform-stack .waveform-view").count()
  check(
    "клик по глазу в тайтлбаре прячет канал",
    graphsAfter === graphsBefore - 1 && (await firstEye.locator(".q-icon", { hasText: "visibility_off" }).count()) === 1,
    `графиков было ${graphsBefore}, стало ${graphsAfter}`,
  )
  const heightsDuring = await waveHeights()
  check(
    "оставшийся канал сохранил СВОЮ высоту, а не высоту скрытого",
    heightsDuring.length === 1 && heightsDuring[0] === heightsBefore[1],
    `остался ${heightsDuring.join("")}, ожидали ${heightsBefore[1]}`,
  )
  await firstEye.click()
  await page.waitForTimeout(800)
  check(
    "повторный клик возвращает канал",
    (await page.locator(".audio-page__waveform-stack .waveform-view").count()) === graphsBefore,
  )
  const heightsAfter = await waveHeights()
  check(
    "после возврата обе высоты прежние (не дефолтные)",
    heightsAfter.join("/") === heightsBefore.join("/"),
    `было ${heightsBefore.join(" / ")}, стало ${heightsAfter.join(" / ")}`,
  )
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const failed = checks.filter((c) => !c.ok)
console.log(`\nИтог: ${checks.length - failed.length}/${checks.length} проверок пройдено`)
if (failed.length > 0) process.exitCode = 1
