// panel-layout-tree PL2.4: приёмочная проба нового дока-дерева в собранном приложении.
//
// Что проверяется (реальными жестами, не вызовами модели):
//   1. Миграция legacy-ключей: undo-journal-mode=left + fs-browser-win-mode=right (старая плоская
//      схема) при первом старте превращаются в дерево — журнал слева от области дорожек, панель
//      файлов справа, обе на всю высоту дока; в localStorage появляется mindwave-panel-layout v1.
//   2. Док к нижнему краю через меню титлбара: журнал встаёт ПОД всем рядом на всю ширину дока.
//   3. Центральная область НЕ ремоунтится при смене раскладки (маркер на .audio-page__inner жив);
//      сам факт пересоздания владелец разрешил (PL0.2), маркер здесь — измерение, а не блокер.
//   4. Сплиттер PanelDock реально меняет высоту нижней панели.
//   5. «Плавающее окно»: ячейка исчезает из дерева, окно fixed поверх страницы.
//   6. Перезагрузка: floating-журнал и правый док панели файлов переживают reload.
//
// Запуск: node src/probe-panel-dock.ts   (раннер node, не bun — chromium.launch под bun виснет)
import { join } from "node:path"

import { chromium, type Locator, type Page, type Response as PwResponse } from "playwright"

import { preloadFixture } from "./app-driver.ts"
// Жесты дока — общие с сценариями (QS4.3): одна реализация на всех, чтобы правка хрома не оставила
// пробу зелёной на её собственной копии.
import { type Rect, clickMinimapZone, openDockMenu, readLayoutKey, rectOf } from "./panel-gestures.ts"
import { startSandboxServer } from "./sandbox.ts"
import { viewKey, viewKeyPrefix } from "./hosts.ts"

const checks: Array<{ name: string; ok: boolean; detail: string }> = []
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  checks.push({ name: aName, ok: aOk, detail: aDetail })
  console.log(`${aOk ? "ПРОШЛО " : "НЕ ПРОШЛО"}  ${aName}${aDetail !== "" ? ` — ${aDetail}` : ""}`)
}

const sandbox = await startSandboxServer({})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })

  // Первый заход: чистый localStorage → сидируем ТОЛЬКО legacy-ключи плоской схемы, чтобы пройти
  // путь миграции PL-D4. Гард — чтобы reload в шаге 6 не пересидировал и не стёр новое дерево.
  await page.addInitScript((aKeyPrefix: string) => {
    if (localStorage.getItem("mw-probe-seeded") === null) {
      localStorage.setItem("mw-probe-seeded", "1")
      localStorage.removeItem(`${aKeyPrefix}panel-layout`)
      localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "left")
      localStorage.setItem(`${aKeyPrefix}panel-undo-journal-dock-size`, "300")
      localStorage.setItem(`${aKeyPrefix}panel-undo-journal-open`, "1")
      localStorage.setItem(`${aKeyPrefix}fs-browser-win-mode`, "right")
      localStorage.setItem(`${aKeyPrefix}fs-browser-dock-size`, "380")
      localStorage.setItem(`${aKeyPrefix}fs-browser-open`, "1")
    }
  }, viewKeyPrefix())

  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  const tracksCell = page.locator(".panel-dock__cell--tracks")
  await tracksCell.waitFor({ timeout: 30_000 })
  await page.waitForTimeout(1500)

  // --- 1. Миграция legacy → дерево -------------------------------------------------------------
  const journalCell = page.locator('[data-panel-cell="undo-journal"]')
  const fileCell = page.locator('[data-panel-cell="file-open"]')
  // Регрессия PL7.1: биндинг tracksPanel в setup перехватывал резолв тега <tracks-panel> —
  // контент дорожек молча исчезал (comment node), чанк TracksPanel выпадал из сборки.
  // F-0173 (триаж 2026-12-26): стартовый noname лежит вне забора песочницы, сервер в нём отказывает, и с F-0169 на этом
  // месте не «Выберите аудиофайл…», а причина отказа. Предмет проверки — само место: его рисует только живой TracksPanel.
  const emptyPlace = tracksCell.locator(".audio-page__empty")
  const emptyText = (await emptyPlace.count()) === 1 ? (await emptyPlace.innerText()).trim() : ""
  check("контент дорожек смонтирован (TracksPanel жив: на месте графиков — его текст)", emptyText !== "", emptyText.slice(0, 120))
  check("ячейка журнала в доке", (await journalCell.count()) === 1)
  check("ячейка панели файлов в доке", (await fileCell.count()) === 1)
  check("PanelWindow журнала телепортирован в ячейку", (await journalCell.locator(".panel-window").count()) === 1)
  check("PanelWindow файлов телепортирован в ячейку", (await fileCell.locator(".panel-window").count()) === 1)

  const dockRect = await rectOf(page.locator(".audio-page__dock-wrap"))
  let journalRect = await rectOf(journalCell)
  const fileRect = await rectOf(fileCell)
  const tracksRect = await rectOf(tracksCell)
  check(
    "порядок: журнал | дорожки | файлы",
    journalRect.x + journalRect.w <= tracksRect.x + 1 && tracksRect.x + tracksRect.w <= fileRect.x + 1,
    `x: ${Math.round(journalRect.x)} < ${Math.round(tracksRect.x)} < ${Math.round(fileRect.x)}`,
  )
  check(
    "боковые панели на всю высоту дока",
    journalRect.h > dockRect.h * 0.95 && fileRect.h > dockRect.h * 0.95,
    `журнал ${Math.round(journalRect.h)} / файлы ${Math.round(fileRect.h)} из ${Math.round(dockRect.h)}`,
  )
  check(
    "ширины из legacy dock-size",
    Math.abs(journalRect.w - 300) <= 2 && Math.abs(fileRect.w - 380) <= 2,
    `журнал ${Math.round(journalRect.w)}≈300, файлы ${Math.round(fileRect.w)}≈380`,
  )

  const migrated = await readLayoutKey(page)
  check(
    `${viewKey("panel-layout")} записан и содержит все ячейки`,
    migrated.raw !== null && ["undo-journal", "tracks", "file-open"].every((id) => migrated.ids.includes(id)),
    `ids=[${migrated.ids.join(", ")}]`,
  )

  // Маркер живости центральной области (см. шапку: измерение, не блокер).
  await page.evaluate(() => {
    const inner = document.querySelector<HTMLElement>(".audio-page__inner")
    if (inner !== null) inner.dataset["probeAlive"] = "1"
  })

  // --- 2а. Сценарий владельца: док к НИЖНЕЙ ЗОНЕ ЯЧЕЙКИ ДОРОЖЕК через минимап ------------------
  // Панель встаёт под областью дорожек и совпадает с ней по ширине (НЕ на всю ширину дока —
  // правая панель файлов не задевается): требование 3 = структура дерева.
  await clickMinimapZone(
    page,
    journalCell.locator(".panel-window"),
    ".panel-minimap__cell--tracks .panel-minimap__cell-zone--bottom",
  )
  journalRect = await rectOf(journalCell)
  let tracksNow = await rectOf(tracksCell)
  check(
    "минимап: журнал под дорожками, ширина совпадает с дорожками",
    journalRect.y > tracksNow.y && Math.abs(journalRect.w - tracksNow.w) <= 3,
    `y=${Math.round(journalRect.y)}>${Math.round(tracksNow.y)}, ширина ${Math.round(journalRect.w)}≈${Math.round(tracksNow.w)}`,
  )
  check(
    "минимап: правая панель файлов не задета (журнал НЕ на всю ширину)",
    journalRect.w < dockRect.w - 100,
    `${Math.round(journalRect.w)} < ${Math.round(dockRect.w)} - 100`,
  )

  // --- 2б. Док к нижнему КРАЮ ОКНА через минимап: теперь на всю ширину дока --------------------
  await clickMinimapZone(page, journalCell.locator(".panel-window"), ".panel-minimap__edge--bottom")
  journalRect = await rectOf(journalCell)
  tracksNow = await rectOf(tracksCell)
  check(
    "минимап: журнал внизу на всю ширину дока",
    journalRect.y > tracksNow.y && journalRect.w > dockRect.w * 0.95,
    `y=${Math.round(journalRect.y)} (дорожки ${Math.round(tracksNow.y)}), ширина ${Math.round(journalRect.w)} из ${Math.round(dockRect.w)}`,
  )

  // --- 3. Центральная область не пересоздана ---------------------------------------------------
  const innerAlive = await page.evaluate(
    () => document.querySelector<HTMLElement>(".audio-page__inner")?.dataset["probeAlive"] === "1",
  )
  check("центральная область не ремоунтится при смене раскладки", innerAlive)

  // --- 4. Сплиттер меняет высоту нижней панели -------------------------------------------------
  const splitter = page.locator(".panel-dock__splitter--column").first()
  await splitter.waitFor({ timeout: 5_000 })
  const beforeH = (await rectOf(journalCell)).h
  const splitterRect = await rectOf(splitter)
  await page.mouse.move(splitterRect.x + splitterRect.w / 2, splitterRect.y + splitterRect.h / 2)
  await page.mouse.down()
  await page.mouse.move(splitterRect.x + splitterRect.w / 2, splitterRect.y + splitterRect.h / 2 - 80, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  const afterH = (await rectOf(journalCell)).h
  check(
    "сплиттер тянет высоту журнала (+80px)",
    afterH - beforeH > 60 && afterH - beforeH < 100,
    `${Math.round(beforeH)} -> ${Math.round(afterH)}`,
  )

  // --- 5. Плавающее окно (зона под минимапой) --------------------------------------------------
  await clickMinimapZone(page, journalCell.locator(".panel-window"), ".panel-minimap__floating")
  const floating = page.locator(".panel-window--floating")
  check("floating-окно появилось", (await floating.count()) === 1)
  check("ячейка журнала исчезла из дока", (await journalCell.count()) === 0)
  const afterFloat = await readLayoutKey(page)
  check(
    "в дереве больше нет undo-journal, файлы остались",
    !afterFloat.ids.includes("undo-journal") && afterFloat.ids.includes("file-open"),
    `ids=[${afterFloat.ids.join(", ")}]`,
  )

  // --- 5б. Detach: ячейка прячется, но остаётся в дереве; закрытие ребёнка возвращает на место --
  // PL3.2: «Отдельное окно» — первый q-item под минимапой (у file-open detach разрешён).
  await openDockMenu(page, fileCell.locator(".panel-window"))
  const detachItem = page.locator(".q-menu .q-item").nth(0)
  await detachItem.waitFor({ timeout: 5_000 })
  const [childPage] = await Promise.all([page.context().waitForEvent("page"), detachItem.click()])
  await childPage.waitForLoadState()
  await page.waitForTimeout(600)
  check("detach: дочернее окно открылось на /panel/file-open", childPage.url().includes("/panel/file-open"))
  check("detach: ячейка файлов скрыта из дока", (await fileCell.count()) === 0)
  const whileDetached = await readLayoutKey(page)
  check("detach: ячейка ОСТАЛАСЬ в дереве (вернётся на место)", whileDetached.ids.includes("file-open"))
  await childPage.close()
  await page.waitForTimeout(2500) // дебаунс возврата 1000мс (PW-D6) + рендер
  check(
    "detach: после закрытия ребёнка панель вернулась в свой док",
    (await fileCell.locator(".panel-window").count()) === 1,
  )

  // --- 6. Перезагрузка: раскладка переживает reload --------------------------------------------
  await page.reload({ waitUntil: "load" })
  await page.locator(".panel-dock__cell--tracks").waitFor({ timeout: 30_000 })
  await page.waitForTimeout(1500)
  check("после reload: floating-журнал вернулся", (await page.locator(".panel-window--floating").count()) === 1)
  check("после reload: панель файлов снова в правом доке", (await fileCell.locator(".panel-window").count()) === 1)
  const reloaded = await readLayoutKey(page)
  check(
    "после reload: дерево цело",
    reloaded.ids.includes("file-open") && reloaded.ids.includes("tracks") && !reloaded.ids.includes("undo-journal"),
    `ids=[${reloaded.ids.join(", ")}]`,
  )

  // --- 7. Отпускаем панель файлов во floating (пока окно широкое и её меню не перекрыто
  //        плавающим журналом), затем ресайз окна: флекс-ветвь ужимается, переполнения нет ------
  await clickMinimapZone(page, fileCell.locator(".panel-window"), ".panel-minimap__floating")
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.waitForTimeout(500)
  const noOverflow = await page.evaluate(() => document.body.scrollWidth <= window.innerWidth + 1)
  const tracksSmall = await rectOf(tracksCell)
  check("после сужения окна: без горизонтального переполнения", noOverflow)
  check("после сужения окна: область дорожек ужалась, но жива", tracksSmall.w > 200, `${Math.round(tracksSmall.w)}px`)

  // --- 8. Bring-to-front плавающих (PL4.1) -----------------------------------------------------
  // Меряем computed z-index после подъёмов. pointerdown шлём dispatchEvent'ом: дефолтные
  // floatRect обеих панелей совпадают, и «честный» клик по нижней перехватила бы верхняя
  // (actionability), а нам нужен именно адресный подъём.
  const journalFloat = page.locator(".panel-window--floating", { hasText: "Журнал" })
  const fileFloat = page.locator(".panel-window--floating", { hasText: "Открыть файл" })
  await journalFloat.waitFor({ timeout: 5_000 })
  await fileFloat.waitFor({ timeout: 5_000 })
  const zOf = (aLoc: Locator): Promise<number> =>
    aLoc.evaluate((el) => Number(getComputedStyle(el).zIndex))
  await fileFloat.dispatchEvent("pointerdown")
  await page.waitForTimeout(150)
  const zFile1 = await zOf(fileFloat)
  const zJournal1 = await zOf(journalFloat)
  check("pointerdown поднимает панель файлов над журналом", zFile1 > zJournal1, `${zFile1} > ${zJournal1}`)
  await journalFloat.dispatchEvent("pointerdown")
  await page.waitForTimeout(150)
  const zJournal2 = await zOf(journalFloat)
  const zFile2 = await zOf(fileFloat)
  check("pointerdown поднимает журнал над панелью файлов", zJournal2 > zFile2, `${zJournal2} > ${zFile2}`)

  // --- 9. Drag-to-dock (PL5.1) -----------------------------------------------------------------
  // 9а: плавающий журнал тащим за титлбар в ЛЕВУЮ краевую полосу дока → док слева на всю высоту.
  // После доводки до цели — пауза (зоны появляются через nextTick) и микродвижение, чтобы
  // hit-test отработал по уже готовым зонам.
  const journalDrag = journalFloat.locator(".panel-window__drag")
  const dragRect = await rectOf(journalDrag)
  let tracksR = await rectOf(tracksCell)
  await page.mouse.move(dragRect.x + dragRect.w / 2, dragRect.y + dragRect.h / 2)
  await page.mouse.down()
  await page.mouse.move(tracksR.x + 10, tracksR.y + tracksR.h / 2, { steps: 12 })
  await page.waitForTimeout(250)
  await page.mouse.move(tracksR.x + 10, tracksR.y + tracksR.h / 2 + 1)
  await page.mouse.up()
  await page.waitForTimeout(400)
  check("drag: журнал задочился из полёта в левый край", (await journalCell.count()) === 1)
  let jr = await rectOf(journalCell)
  tracksR = await rectOf(tracksCell)
  check(
    "drag: журнал слева на всю высоту",
    jr.x < tracksR.x && jr.h > tracksR.h * 0.95,
    `x=${Math.round(jr.x)} < ${Math.round(tracksR.x)}, h=${Math.round(jr.h)}≈${Math.round(tracksR.h)}`,
  )

  // 9б: tear-off — задоченный журнал отрываем за титлбар и в том же жесте кладём в нижнюю зону
  // ячейки дорожек.
  const journalTitle = journalCell.locator(".panel-window .panel-window__drag")
  const jt = await rectOf(journalTitle)
  await page.mouse.move(jt.x + jt.w / 2, jt.y + jt.h / 2)
  await page.mouse.down()
  await page.mouse.move(jt.x + jt.w / 2 + 40, jt.y + jt.h / 2 + 40, { steps: 5 })
  await page.waitForTimeout(300) // отрыв: ячейка ушла из дерева, док перерендерился, зоны померялись
  check("tear-off: журнал оторвался во floating", (await journalCell.count()) === 0)
  tracksR = await rectOf(tracksCell)
  const targetX = tracksR.x + tracksR.w / 2
  const targetY = tracksR.y + tracksR.h - 40
  await page.mouse.move(targetX, targetY, { steps: 12 })
  await page.waitForTimeout(150)
  await page.mouse.move(targetX, targetY + 1)
  await page.mouse.up()
  await page.waitForTimeout(400)
  jr = await rectOf(journalCell)
  tracksR = await rectOf(tracksCell)
  check(
    "tear-off → дроп в нижнюю зону дорожек: журнал под ними, ширины совпадают",
    jr.y > tracksR.y && Math.abs(jr.w - tracksR.w) <= 3,
    `y=${Math.round(jr.y)}>${Math.round(tracksR.y)}, w=${Math.round(jr.w)}≈${Math.round(tracksR.w)}`,
  )

  // --- 10. Раскладка в проекте (PL6.1, PL-D6 «Автоматически») ----------------------------------
  // Правка при открытом файле пишется в его секцию 'panelLayout'; файл без секции наследует
  // текущую; возврат в файл применяет его сохранённую раскладку.
  // Плавающая панель файлов закрывается: она перекрывает титлбар журнала (перехват кликов).
  // dispatchEvent: её правый край (140+900) торчит за вьюпорт 1000px, «честный» клик не проходит.
  await fileFloat.locator('button[aria-label="Закрыть"]').dispatchEvent("click")
  await page.waitForTimeout(300)
  const fixtureA = sandbox.fixturePaths[0]
  const fixtureB = sandbox.fixturePaths[1]
  if (fixtureA === undefined || fixtureB === undefined) {
    check("фикстуры для per-file раскладки", false, "в песочнице меньше двух .gnaural")
  } else {
    await preloadFixture(page, fixtureA)
    await page.waitForTimeout(1200)
    await clickMinimapZone(page, journalCell.locator(".panel-window"), ".panel-minimap__edge--left")
    await page.waitForTimeout(900)
    check(
      "проект A: журнал перевешен в левый край",
      (await rectOf(journalCell)).x < (await rectOf(tracksCell)).x,
    )

    await preloadFixture(page, fixtureB)
    await page.waitForTimeout(1500)
    check(
      "проект B без своей раскладки: унаследована текущая (журнал слева)",
      (await rectOf(journalCell)).x < (await rectOf(tracksCell)).x,
    )
    await clickMinimapZone(page, journalCell.locator(".panel-window"), ".panel-minimap__edge--bottom")
    await page.waitForTimeout(900)

    await preloadFixture(page, fixtureA)
    await page.waitForTimeout(1800)
    const jrBackA = await rectOf(journalCell)
    const trBackA = await rectOf(tracksCell)
    check(
      "возврат в A: его раскладка применена (журнал слева)",
      jrBackA.x < trBackA.x && jrBackA.h > trBackA.h * 0.95,
      `x=${Math.round(jrBackA.x)} < ${Math.round(trBackA.x)}`,
    )

    await preloadFixture(page, fixtureB)
    await page.waitForTimeout(1800)
    const jrBackB = await rectOf(journalCell)
    const trBackB = await rectOf(tracksCell)
    check(
      "возврат в B: его раскладка применена (журнал снизу)",
      jrBackB.y > trBackB.y && jrBackB.w > trBackB.w * 0.95,
      `y=${Math.round(jrBackB.y)} > ${Math.round(trBackB.y)}`,
    )
  }

  // --- 11. Титлбар области дорожек (PL7.1, PL-D10): регулярная панель, но только перемещение ---
  const tracksPanelWin = page.locator(".panel-dock__cell--tracks .panel-window")
  check("у области дорожек есть титлбар", (await tracksPanelWin.locator(".panel-window__titlebar").count()) === 1)
  check(
    "у области дорожек нет кнопки закрытия",
    (await tracksPanelWin.locator('button[aria-label="Закрыть"]').count()) === 0,
  )
  await openDockMenu(page, tracksPanelWin)
  check(
    "в минимапе дорожек нет зоны «плавающее окно»",
    (await page.locator(".q-menu .panel-minimap__floating").count()) === 0,
  )
  // Перемещение: клик в нижнюю зону ячейки журнала — дорожки встают ПОД журналом.
  await page
    .locator(".q-menu .panel-minimap__cell:not(.panel-minimap__cell--self) .panel-minimap__cell-zone--bottom")
    .click()
  await page.waitForTimeout(400)
  const trMoved = await rectOf(tracksCell)
  const jrMoved = await rectOf(journalCell)
  check(
    "минимап дорожек перемещает их под журнал",
    trMoved.y > jrMoved.y,
    `y=${Math.round(trMoved.y)} > ${Math.round(jrMoved.y)}`,
  )

  // --- F-0090: per-file раскладка стартового noname (NP3.2) для страниц с ЗАСЕЯННОЙ раскладкой --
  // Стартовый проект песочницы: `<userDataRoot>/documents/noname.gnaural` (NP-D1), `userDataRoot`
  // песочницы по умолчанию — `<sandbox>/localappdata/<корень данных хоста>` (LOCALAPPDATA подменён в sandbox.ts).
  const startupNonamePath = join(sandbox.dataRootDir, "documents", "noname.gnaural")
  const samePath = (aLeft: string | null, aRight: string): boolean =>
    aLeft !== null && aLeft.replace(/\\/g, "/").toLowerCase() === aRight.replace(/\\/g, "/").toLowerCase()
  /** Кладёт раскладку в секцию `panelLayout` проекта стартового noname той же ручкой, что клиент,
   *  и читает её обратно. Возвращает id проекта (null — проекта нет: это красная проверка). */
  async function seedStartupProjectLayout(aStep: string, aLayout: unknown): Promise<string | null> {
    const listed = (await (await fetch(`${sandbox.baseUrl}/api/projects`)).json()) as {
      projects?: Array<{ id: string; source?: { path?: string } }>
    }
    const projects = listed.projects ?? []
    const project = projects.find((aProject) => samePath(aProject.source?.path ?? null, startupNonamePath))
    if (project === undefined) {
      check(
        `${aStep}: стартовый noname есть среди проектов сервера (F-0090)`,
        false,
        `${startupNonamePath}; проекты: [${projects.map((aProject) => String(aProject.source?.path)).join(", ")}]`,
      )
      return null
    }
    const put = await fetch(`${sandbox.baseUrl}/api/projects/section`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: project.id, name: "panelLayout", value: aLayout }),
    })
    const back = (await (
      await fetch(`${sandbox.baseUrl}/api/projects/section?${new URLSearchParams({ id: project.id, name: "panelLayout" }).toString()}`)
    ).json()) as { value?: unknown }
    check(
      `${aStep}: засеянная раскладка записана и в секцию panelLayout стартового noname (F-0090)`,
      put.ok && JSON.stringify(back.value) === JSON.stringify(aLayout),
      `POST ${put.status}, проект ${project.id}`,
    )
    return project.id
  }
  /** Ожидание чтения per-file раскладки стартового noname страницей (ставить ДО goto). */
  const waitStartupLayoutRead = (aPage: Page, aProjectId: string | null): Promise<PwResponse | null> =>
    aProjectId === null
      ? Promise.resolve(null)
      : aPage
          .waitForResponse(
            (aResponse) => {
              if (aResponse.request().method() !== "GET") return false
              const url = new URL(aResponse.url())
              return (
                url.pathname === "/api/projects/section" &&
                url.searchParams.get("id") === aProjectId &&
                url.searchParams.get("name") === "panelLayout"
              )
            },
            { timeout: 60_000 },
          )
          .catch(() => null)
  /** Условие вместо паузы: страница прочла секцию `panelLayout` стартового noname, и в ней —
   *  засеянная раскладка; применение такой секции ничего не меняет в засеянном доке. */
  async function confirmStartupLayout(aStep: string, aRead: Promise<PwResponse | null>, aLayout: unknown): Promise<void> {
    const response = await aRead
    const body = response === null ? null : ((await response.json()) as { value?: unknown })
    check(
      `${aStep}: страница прочла per-file раскладку стартового noname — и это засеянная (F-0090)`,
      body !== null && JSON.stringify(body.value) === JSON.stringify(aLayout),
      response === null ? "чтения секции panelLayout стартового noname за 60 с не было" : `HTTP ${response.status()}`,
    )
  }

  // --- 12. Ресайз сплиттером (PL7.9, PL-D12) ---------------------------------------------------
  // Свежая страница (новый контекст) с ЗАСЕЯННОЙ раскладкой row [дорожки flex | журнал 300 |
  // файлы 300] — багу владельца нужен сплиттер между ДВУМЯ px-панелями, а состояние в конце
  // предыдущих шагов недетерминированно для такой геометрии.
  //
  // F-0090 (NP3.2, GnauralCore 3528f04): засева localStorage больше НЕ достаточно. Новая страница при
  // старте сама открывает стартовый noname песочницы, а открытие файла применяет ЕГО раскладку из
  // секции проекта `panelLayout` (PL-D6, GnauralCore/ui/composables/use-project-panel-layout.ts) —
  // асинхронно, поверх засеянной. Секция у noname есть: шаги 1–9 этой пробы шли при открытом noname,
  // и каждая правка дока писалась в неё (последняя — закрытие плавающей панели файлов в шаге 10, так
  // что file-open в ней нет). Замер координатора: ячейка file-open сразу после загрузки была, через
  // 3 с её не стало — шаг ловил её исчезновение (Timeout в boundingBox). Поэтому та же раскладка
  // кладётся и в секцию стартового проекта — НАСТОЯЩЕЙ ручкой `POST /api/projects/section`, той, в
  // которую пишет сам клиент, — до загрузки страницы; засев localStorage сохранён (он — раскладка
  // до открытия файла и глобальное умолчание). Дальше ждём УСЛОВИЯ: страница прочла секцию
  // `panelLayout` стартового noname, и в ней засеянная раскладка.
  const step12Layout = {
    v: 1,
    root: {
      kind: "split",
      axis: "row",
      sizePx: null,
      children: [
        { kind: "cell", panelId: "tracks", sizePx: null },
        { kind: "cell", panelId: "undo-journal", sizePx: 300 },
        { kind: "cell", panelId: "file-open", sizePx: 300 },
      ],
    },
  }
  const nonameId12 = await seedStartupProjectLayout("шаг 12", step12Layout)
  const page2 = await browser.newPage({ viewport: { width: 1500, height: 900 } })
  await page2.addInitScript(({ aLayoutJson, aKeyPrefix }: { aLayoutJson: string; aKeyPrefix: string }) => {
    localStorage.setItem(`${aKeyPrefix}panel-layout`, aLayoutJson)
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "docked")
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-open`, "1")
    localStorage.setItem(`${aKeyPrefix}fs-browser-win-mode`, "docked")
    localStorage.setItem(`${aKeyPrefix}fs-browser-open`, "1")
  }, { aLayoutJson: JSON.stringify(step12Layout), aKeyPrefix: viewKeyPrefix() })
  const layoutRead2 = waitStartupLayoutRead(page2, nonameId12)
  await page2.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await confirmStartupLayout("шаг 12", layoutRead2, step12Layout)
  const tracksCell2 = page2.locator(".panel-dock__cell--tracks")
  const journalCell2 = page2.locator('[data-panel-cell="undo-journal"]')
  const fileCell2 = page2.locator('[data-panel-cell="file-open"]')
  await tracksCell2.waitFor({ timeout: 30_000 })
  await journalCell2.locator(".panel-window").waitFor({ timeout: 10_000 })
  await fileCell2.locator(".panel-window").waitFor({ timeout: 10_000 })
  await page2.waitForTimeout(800)

  const dragSplitter = async (aIndex: number, aDx: number, aCtrl: boolean): Promise<void> => {
    const sp = page2.locator(".panel-dock__splitter--row").nth(aIndex)
    const r = await rectOf(sp)
    if (aCtrl) await page2.keyboard.down("ControlOrMeta")
    await page2.mouse.move(r.x + r.w / 2, r.y + r.h / 2)
    await page2.mouse.down()
    await page2.mouse.move(r.x + r.w / 2 + aDx, r.y + r.h / 2, { steps: 8 })
    await page2.mouse.up()
    if (aCtrl) await page2.keyboard.up("ControlOrMeta")
    await page2.waitForTimeout(300)
  }
  const widths = async (): Promise<{ tracks: Rect; journal: Rect; file: Rect }> => ({
    tracks: await rectOf(tracksCell2),
    journal: await rectOf(journalCell2),
    file: await rectOf(fileCell2),
  })

  // 12а. Обычный drag сплиттера №2 (между журналом и файлами — оба px) вправо на 60: двигается
  // ТОЛЬКО сплиттер — журнал растёт при неподвижной левой границе, файлы ужимаются при
  // неподвижном правом крае, дорожки (flex) не тронуты. До правки дельту поглощал flex: у
  // журнала уезжала ЛЕВАЯ граница, сам сплиттер стоял на месте.
  const w0 = await widths()
  await dragSplitter(1, 60, false)
  const w1 = await widths()
  check(
    "сплиттер между двумя px-панелями: журнал растёт, левая граница на месте",
    Math.abs(w1.journal.x - w0.journal.x) <= 3 && Math.abs(w1.journal.w - (w0.journal.w + 60)) <= 4,
    `x ${Math.round(w0.journal.x)}→${Math.round(w1.journal.x)}, w ${Math.round(w0.journal.w)}→${Math.round(w1.journal.w)}`,
  )
  check(
    "сплиттер между двумя px-панелями: файлы ужимаются, правый край на месте",
    Math.abs(w1.file.x + w1.file.w - (w0.file.x + w0.file.w)) <= 3 && Math.abs(w1.file.w - (w0.file.w - 60)) <= 4,
    `правый край ${Math.round(w0.file.x + w0.file.w)}→${Math.round(w1.file.x + w1.file.w)}, w ${Math.round(w0.file.w)}→${Math.round(w1.file.w)}`,
  )
  check(
    "сплиттер между двумя px-панелями: flex-дорожки не тронуты",
    Math.abs(w1.tracks.w - w0.tracks.w) <= 3,
    `w ${Math.round(w0.tracks.w)}→${Math.round(w1.tracks.w)}`,
  )

  // 12б. Ctrl-drag сплиттера №1 (дорожки|журнал) вправо на 80: обе px-панели справа ужимаются
  // ПОРОВНУ (по 40), дорожки забирают все 80.
  await dragSplitter(0, 80, true)
  const w2 = await widths()
  check(
    "Ctrl-drag вправо: журнал и файлы ужались поровну (по 40)",
    Math.abs(w2.journal.w - (w1.journal.w - 40)) <= 4 && Math.abs(w2.file.w - (w1.file.w - 40)) <= 4,
    `журнал ${Math.round(w1.journal.w)}→${Math.round(w2.journal.w)}, файлы ${Math.round(w1.file.w)}→${Math.round(w2.file.w)}`,
  )
  check(
    "Ctrl-drag вправо: дорожки выросли на всю дельту (80)",
    Math.abs(w2.tracks.w - (w1.tracks.w + 80)) <= 4,
    `w ${Math.round(w1.tracks.w)}→${Math.round(w2.tracks.w)}`,
  )

  // 12в. Ctrl-drag сплиттера №1 обратно влево на 80: группа справа одинаково растёт назад.
  await dragSplitter(0, -80, true)
  const w3 = await widths()
  check(
    "Ctrl-drag влево: группа справа одинаково выросла обратно",
    Math.abs(w3.journal.w - w1.journal.w) <= 4 && Math.abs(w3.file.w - w1.file.w) <= 4,
    `журнал ${Math.round(w3.journal.w)}≈${Math.round(w1.journal.w)}, файлы ${Math.round(w3.file.w)}≈${Math.round(w1.file.w)}`,
  )

  // --- 12г–12е. Минимум контента 155px при ресайзе (PL7.10, PL-D13) ---------------------------
  // По горизонтали хром нулевой: минимальная ширина ячейки = ровно 155. Стартовое состояние —
  // как после 12в: журнал 360, файлы 240, дорожки flex.
  // 12г: drag сплиттера №2 влево на 400 — журнал упирается в 155, файлы забирают остаток.
  await dragSplitter(1, -400, false)
  const w4 = await widths()
  check(
    "мин. ширина: журнал остановился на 155",
    Math.abs(w4.journal.w - 155) <= 4,
    `w ${Math.round(w3.journal.w)}→${Math.round(w4.journal.w)}`,
  )
  check(
    "мин. ширина: файлы забрали ровно отданное журналом, дорожки не тронуты",
    Math.abs(w4.file.w - (w3.file.w + (w3.journal.w - w4.journal.w))) <= 4 &&
      Math.abs(w4.tracks.w - w3.tracks.w) <= 3,
    `файлы ${Math.round(w3.file.w)}→${Math.round(w4.file.w)}, дорожки ${Math.round(w4.tracks.w)}`,
  )
  // 12д: drag сплиттера №1 влево на 900 — теперь ужимается flex-ветка дорожек, и она тоже
  // останавливается на 155 (раньше flex можно было смять до нуля).
  await dragSplitter(0, -900, false)
  const w5 = await widths()
  check(
    "мин. ширина: flex-дорожки остановились на 155",
    Math.abs(w5.tracks.w - 155) <= 4,
    `w ${Math.round(w4.tracks.w)}→${Math.round(w5.tracks.w)}`,
  )
  // 12е: Ctrl-drag сплиттера №1 вправо на 900 — дельты в группе равные, поэтому вся группа
  // останавливается, когда её член с наименьшим запасом (файлы) упирается в 155; журнал к этому
  // моменту ужался ровно на столько же.
  await dragSplitter(0, 900, true)
  const w6 = await widths()
  const groupDelta = w5.file.w - 155
  check(
    "мин. ширина, Ctrl: группа стоит на минимуме члена с наименьшим запасом (равные дельты)",
    Math.abs(w6.file.w - 155) <= 4 && Math.abs(w6.journal.w - (w5.journal.w - groupDelta)) <= 5,
    `файлы ${Math.round(w5.file.w)}→${Math.round(w6.file.w)}, журнал ${Math.round(w5.journal.w)}→${Math.round(w6.journal.w)}`,
  )
  await page2.close()

  // --- 13. Минимум по ВЫСОТЕ: 155 контента + измеренный хром титлбара (PL7.10, PL-D13) --------
  // Свежий контекст: справа колонка [файлы 300px | журнал flex] шириной 400 — единственный
  // вертикальный сплиттер между двумя панелями с титлбарами.
  // F-0090: та же причина, что у шага 12 (см. там), — страница при старте открывает стартовый noname
  // и применяет ЕГО раскладку поверх засеянной; в секции к этому моменту лежит раскладка шага 12
  // (ряд без колонки), и `.panel-dock__splitter--column` не появлялся (замер 2026-10-09: Timeout в
  // boundingBox у dragColumnSplitter, как только шаг 12 перестал падать). Лекарство то же.
  const step13Layout = {
    v: 1,
    root: {
      kind: "split",
      axis: "row",
      sizePx: null,
      children: [
        { kind: "cell", panelId: "tracks", sizePx: null },
        {
          kind: "split",
          axis: "column",
          sizePx: 400,
          children: [
            { kind: "cell", panelId: "file-open", sizePx: 300 },
            { kind: "cell", panelId: "undo-journal", sizePx: null },
          ],
        },
      ],
    },
  }
  const nonameId13 = await seedStartupProjectLayout("шаг 13", step13Layout)
  const page3 = await browser.newPage({ viewport: { width: 1500, height: 900 } })
  await page3.addInitScript(({ aLayoutJson, aKeyPrefix }: { aLayoutJson: string; aKeyPrefix: string }) => {
    localStorage.setItem(`${aKeyPrefix}panel-layout`, aLayoutJson)
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-mode`, "docked")
    localStorage.setItem(`${aKeyPrefix}panel-undo-journal-open`, "1")
    localStorage.setItem(`${aKeyPrefix}fs-browser-win-mode`, "docked")
    localStorage.setItem(`${aKeyPrefix}fs-browser-open`, "1")
  }, { aLayoutJson: JSON.stringify(step13Layout), aKeyPrefix: viewKeyPrefix() })
  const layoutRead3 = waitStartupLayoutRead(page3, nonameId13)
  await page3.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await confirmStartupLayout("шаг 13", layoutRead3, step13Layout)
  const journalCell3 = page3.locator('[data-panel-cell="undo-journal"]')
  const fileCell3 = page3.locator('[data-panel-cell="file-open"]')
  await page3.locator(".panel-dock__cell--tracks").waitFor({ timeout: 30_000 })
  await journalCell3.locator(".panel-window").waitFor({ timeout: 10_000 })
  await fileCell3.locator(".panel-window").waitFor({ timeout: 10_000 })
  await page3.waitForTimeout(800)
  // Хром по вертикали, как его меряет продакшен-код: титлбар + сепаратор.
  const chromeH = await journalCell3.evaluate((aCell) => {
    const bar = aCell.querySelector<HTMLElement>(".panel-window__titlebar")
    const sep = aCell.querySelector<HTMLElement>(".panel-window > .q-separator")
    return (bar?.offsetHeight ?? 0) + (sep?.offsetHeight ?? 0)
  })
  const dragColumnSplitter = async (aDy: number): Promise<void> => {
    const sp = page3.locator(".panel-dock__splitter--column").first()
    const r = await rectOf(sp)
    await page3.mouse.move(r.x + r.w / 2, r.y + r.h / 2)
    await page3.mouse.down()
    await page3.mouse.move(r.x + r.w / 2, r.y + r.h / 2 + aDy, { steps: 8 })
    await page3.mouse.up()
    await page3.waitForTimeout(300)
  }
  // 13а: сплиттер вниз на 600 — журнал (flex снизу) останавливается на 155 контента + хром.
  await dragColumnSplitter(600)
  const jr3 = await rectOf(journalCell3)
  check(
    "мин. высота: контент журнала остановился на 155 (+ хром титлбара)",
    Math.abs(jr3.h - (155 + chromeH)) <= 4,
    `h=${Math.round(jr3.h)} при хроме ${chromeH} (контент ${Math.round(jr3.h - chromeH)})`,
  )
  // 13б: сплиттер вверх на 600 — теперь в минимум упираются px-файлы сверху.
  await dragColumnSplitter(-600)
  const fr3 = await rectOf(fileCell3)
  check(
    "мин. высота: контент панели файлов остановился на 155 (+ хром)",
    Math.abs(fr3.h - (155 + chromeH)) <= 4,
    `h=${Math.round(fr3.h)} при хроме ${chromeH} (контент ${Math.round(fr3.h - chromeH)})`,
  )
  // 13в: плавающее окно — уголок ресайза не ужимает контент ниже 155×155.
  await clickMinimapZone(page3, journalCell3.locator(".panel-window"), ".panel-minimap__floating")
  const floating3 = page3.locator(".panel-window--floating")
  await floating3.waitFor({ timeout: 5_000 })
  const grip = floating3.locator(".panel-window__float-resizer")
  const gripRect = await rectOf(grip)
  await page3.mouse.move(gripRect.x + gripRect.w / 2, gripRect.y + gripRect.h / 2)
  await page3.mouse.down()
  await page3.mouse.move(gripRect.x - 900, gripRect.y - 900, { steps: 8 })
  await page3.mouse.up()
  await page3.waitForTimeout(300)
  const floatRect3 = await rectOf(floating3)
  const floatBorders = await floating3.evaluate((aEl) => ({
    w: aEl.offsetWidth - aEl.clientWidth,
    h: aEl.offsetHeight - aEl.clientHeight,
  }))
  // Кламп = max(панельный minFloat 460x320, 155 + хром): проверяем ИНВАРИАНТ владельца
  // (контент ≥ 155 в обе стороны), а не конкретный источник минимума.
  check(
    "мин. размер плавающего окна: контент не меньше 155×155",
    floatRect3.w - floatBorders.w >= 155 - 1 && floatRect3.h - floatBorders.h - chromeH >= 155 - 1,
    `окно ${Math.round(floatRect3.w)}x${Math.round(floatRect3.h)}, рамки ${floatBorders.w}/${floatBorders.h}, хром ${chromeH}`,
  )
  await page3.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

const failed = checks.filter((c) => !c.ok)
console.log(`\nИтог: ${checks.length - failed.length}/${checks.length} проверок прошло`)
if (failed.length > 0) {
  process.exitCode = 1
}
