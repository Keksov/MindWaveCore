// T-61 — замок: СТАРТ окна не трогает сохранённые высоты каналов общих графиков.
//
// Почему это отдельный тест, а не часть T-35. T-35 сверяет значение ключа ДО и ПОСЛЕ перезагрузки
// (CH-D7) — этого хватает, чтобы поймать потерю, но не хватает, чтобы поймать её причину: он прошёл
// бы одинаково и в случае, когда старт молча переписывает в ключ то же самое значение. А починка
// F-0028 (план channel-height-persist) утверждает более сильное — CH-D8: `syncChannelHeights`
// возвращает ТУ ЖЕ ссылку, когда добирать нечего, поэтому deep-watch не просыпается и **за старт в
// хранилище не уходит НИ ОДНОЙ записи**. Это утверждение о живой программе, и юнит T-58 его не
// стережёт: он запирает чистую арифметику, а не то, что watch-и подписаны на неё правильно.
//
// Второе, что закрывает этот сценарий, — спектрограммный БЛИЗНЕЦ. Обрезка жила в двух watch-ах, и
// починены оба (CH-D3), но T-35 меряет только волну: до этого теста спектрограммную половину
// починки не наблюдал никто (риск был записан в плане открытым текстом).
//
// Метод — тот же перехват, которым механизм F-0028 был снят инструментально (CH1.1): посеять
// «правильные» значения и подменить Storage.prototype.setItem ДО загрузки приложения. Метод
// доказанно чувствителен: на сломанном коде он же дал след ["[170]","[170,170]"] — сначала обрезка
// на транзиенте счётчика каналов (анализа с сервера ещё нет, счётчик временно 1), потом добор из
// cur[0]. Пустой след здесь — результат починки, а не слепая проверка.
//
// Жестов нет вообще: дефект жил на старте, а не в драге разделителя. Драг был лишь способом
// ПОЛОЖИТЬ значение — здесь оно кладётся напрямую, поэтому сценарий дёшев и полностью детерминирован.
//
// Запуск: node src/scenario-channel-height-startup.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"

import { preloadFixture } from "./app-driver.ts"
import { startSandboxServer } from "./sandbox.ts"
import { uitestPort } from "./uitest-env.ts"
import { viewKey } from "./hosts.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3377)

// Ключи вида хоста процесса (GCY5.2): у MindWave — mindwave-tracks-…, у Gnauralcity — gnauralcity-tracks-….
const WAVE_KEY = viewKey("tracks-waveform-track-heights")
const SPEC_KEY = viewKey("tracks-spectrogram-track-heights")
// Разные значения внутри пары — иначе «обе высоты одинаковые» неотличимо от затирания.
// Оба в пределах клампов своих графиков (волна 48…800, спектрограмма 120…1200).
const WAVE_SEEDED = "[170,110]"
const SPEC_SEEDED = "[300,200]"

let failures = 0
const check = (aName: string, aOk: boolean, aDetail = ""): void => {
  console.log(`${aOk ? "PASS" : "FAIL"}: ${aName}${aDetail === "" ? "" : ` — ${aDetail}`}`)
  if (!aOk) failures += 1
}
const info = (aLine: string): void => console.log(`  · ${aLine}`)

const sandboxDir = join(tmpdir(), "mindwave-uitest", `channel-height-${Date.now()}-${process.pid}`)
const sandbox = await startSandboxServer({ port: PORT, sandboxDir })
const browser = await chromium.launch({ headless: !headed })
const fixture = sandbox.fixturePaths[0]!
const errors: string[] = []

try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 } })
  await context.addInitScript(`(() => {
    const WAVE = ${JSON.stringify(WAVE_KEY)}
    const SPEC = ${JSON.stringify(SPEC_KEY)}
    localStorage.setItem(WAVE, ${JSON.stringify(WAVE_SEEDED)})
    localStorage.setItem(SPEC, ${JSON.stringify(SPEC_SEEDED)})
    window.__waveWrites = []
    window.__specWrites = []
    const orig = Storage.prototype.setItem
    Storage.prototype.setItem = function (aKey, aValue) {
      if (aKey === WAVE) window.__waveWrites.push(String(aValue))
      if (aKey === SPEC) window.__specWrites.push(String(aValue))
      return orig.call(this, aKey, aValue)
    }
  })()`)

  const page = await context.newPage()
  page.on("pageerror", (aError) => errors.push(`pageerror: ${String(aError)}`))
  await page.goto(`${sandbox.baseUrl}/#/audio`, { waitUntil: "load" })
  await page.waitForTimeout(1000)
  await preloadFixture(page, fixture)
  await page.locator(".tracks-panel__gtrack-header").first().waitFor({ timeout: 60_000 })
  // Затишье: транзиент счётчика каналов кончается приходом анализа, а deep-watch пишет следом.
  // Меньше ждать нельзя — иначе пустой след будет значить «ещё не успело», а не «не пишет».
  await page.waitForTimeout(3000)

  const waveWrites = await page.evaluate(() => (window as unknown as { __waveWrites: string[] }).__waveWrites)
  const specWrites = await page.evaluate(() => (window as unknown as { __specWrites: string[] }).__specWrites)
  const waveStored = await page.evaluate((aKey) => localStorage.getItem(aKey), WAVE_KEY)
  const specStored = await page.evaluate((aKey) => localStorage.getItem(aKey), SPEC_KEY)
  const waveHeights = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".audio-page__waveform-stack .waveform-view")].map((aEl) =>
      Math.round(aEl.getBoundingClientRect().height),
    ),
  )

  info(`посеяно: волна ${WAVE_SEEDED}, спектрограмма ${SPEC_SEEDED}`)
  info(`след записей за старт: волна ${JSON.stringify(waveWrites)}, спектрограмма ${JSON.stringify(specWrites)}`)
  info(`в localStorage после старта: волна ${String(waveStored)}, спектрограмма ${String(specStored)}`)
  info(`каналов общей волны на экране: ${waveHeights.length}; высоты: ${waveHeights.join(" / ")}`)

  // Предусловие: без двух каналов проверять нечего — проверка прошла бы сама собой.
  check(
    "предусловие: фикстура стерео, на экране два канала общей волны",
    waveHeights.length === 2,
    `каналов: ${waveHeights.length}`,
  )
  check(
    "ВОЛНА: за старт в хранилище не ушло НИ ОДНОЙ записи (CH-D8)",
    waveWrites.length === 0,
    `след: ${JSON.stringify(waveWrites)}`,
  )
  check("ВОЛНА: посеянные высоты уцелели в ключе", waveStored === WAVE_SEEDED, String(waveStored))
  check(
    "ВОЛНА: сохранённые высоты доехали до экрана, а не выродились в одинаковые",
    waveHeights.join(",") === "170,110",
    `высоты: ${waveHeights.join(" / ")}`,
  )
  // Спектрограмма проверяется по ХРАНИЛИЩУ: её стопка может быть не показана (чип «Спектр»), а
  // транзиент счётчика от видимости не зависит — watch и загрузка ключа живут в setup панели.
  check(
    "СПЕКТРОГРАММА (близнец CH-D3): за старт не ушло ни одной записи",
    specWrites.length === 0,
    `след: ${JSON.stringify(specWrites)}`,
  )
  check("СПЕКТРОГРАММА: посеянные высоты уцелели в ключе", specStored === SPEC_SEEDED, String(specStored))
  check("ошибок страницы нет", errors.length === 0, errors.slice(0, 3).join(" | "))

  // Прибирать за собой не нужно: посев живёт в контексте браузера, который сейчас будет закрыт,
  // ни файла, ни секции проекта сценарий не трогает — жестов в нём нет вовсе.
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop()
}

console.log(failures === 0 ? "scenario-channel-height-startup: OK" : `scenario-channel-height-startup: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
