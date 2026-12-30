// pcm-viz PCV2.7 (PCV-D15) — проба режима «Клипы» (клиповая дорожка) на байтовой копии Forest.
//
//   [1] 21Nature в «Клипах»: в окне звучания закрашено ДО ВЕРХА графика (блок во всю высоту), над кривой тоже;
//       контроль — та же полоса над кривой у дорожки «Громкость» с капсулами пуста (капсула лежит под громкостью);
//   [2] после конца клипа — пусто и над кривой, и под ней (в «Клипах» нет обычной заливки громкости);
//   [3] 26Nature в «Клипах»: в точках обрыва по дампу движка правый край блока рваный, тело ровное;
//   [4] Ctrl-драг вершины запуска 21Nature в «Клипах» меняет её громкость L/R (правка — как у «Громкости»);
//   [5] меню: у клиповой дорожки строка «Клипы» отмечена; у бинауральной строки «Клипы» нет; переключатель на
//       строке «Громкость» PCM-дорожки подписан «Капсулы».
//
// Запуск: HK_UITEST_HOST=gnauralcity node src/probe-pcv27-clip-lane.ts [--headed]
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium, type Page } from "playwright"

import { check, finish, info, say } from "./et-scenario-kit.ts"
import {
  binauralVoice, clipSummary, closeMenu, edgeProfile, firstOpen, forestSandbox, geometryOf, inkCount, laneCanvas, meanVol, openForest,
  pcmVoice, putSection, readCanvas, volumeLane, waitFor,
} from "./pcm-clip-kit.ts"
import { uitestPort, withdrawSandboxDirEnv } from "./uitest-env.ts"
import { openLaneFormAt } from "./lane-form-kit.ts"

const headed = process.argv.includes("--headed")
const PORT = uitestPort(3432)
const WIN = { startSec: 60, endSec: 130 }

const clipLane = (aId: number, aVoiceId: number): Record<string, unknown> =>
  ({ id: aId, voiceIds: [aVoiceId], mode: "clips", modes: ["clips"], modeHeights: { clips: 200 }, hidden: false })

if (withdrawSandboxDirEnv()) say("[проба] снимаю HK_SANDBOX_DIR: проба пишет свои фикстуры")
const sandboxDir = join(tmpdir(), "mindwave-uitest", `pcv27-clip-lane-${Date.now()}-${process.pid}`)
const { sandbox, fixture } = await forestSandbox(PORT, sandboxDir)
const browser = await chromium.launch({ headless: !headed })

try {
  const { voices, projectId } = await firstOpen(browser, sandbox, fixture)
  check("расписание Forest загружено", voices.length === 31, `голосов ${voices.length}`)
  const binaural = binauralVoice(voices)
  const short = pcmVoice(voices, "21Nature.wav")
  const long = pcmVoice(voices, "26Nature.wav")
  const shortClip = (await clipSummary(sandbox, short.audioFilePath)).durationSec ?? 0
  const longClip = (await clipSummary(sandbox, long.audioFilePath)).durationSec ?? 0
  check("сводки клипов есть", shortClip > 4 && longClip > 100, `21Nature ${shortClip.toFixed(3)} с, 26Nature ${longClip.toFixed(3)} с`)

  const launch = short.entries.find((aE) => aE.startSec > WIN.startSec + 2 && aE.startSec + shortClip + 10 < Math.min(WIN.endSec, aE.startSec + aE.durationSec))
  if (launch === undefined) throw new Error("у 21Nature нет запуска с тишиной после в окне")
  const next = short.entries[short.entries.indexOf(launch) + 1]!
  const volAt = (aSec: number): number => meanVol(launch) + (meanVol(next) - meanVol(launch)) * ((aSec - launch.startSec) / launch.durationSec)
  const soundEnd = launch.startSec + shortClip
  const silenceEnd = Math.min(WIN.endSec, launch.startSec + launch.durationSec)
  const tears = long.entries
    .map((aE, aI) => ({ aE, aI, endSec: aE.startSec + aE.durationSec }))
    .filter((aT) => aT.aE.durationSec > 0 && aT.aE.durationSec < longClip - 0.05 && aT.endSec > WIN.startSec + 2 && aT.endSec < WIN.endSec - 2)
  info(`21Nature: запуск ${launch.startSec.toFixed(3)} с, клип ${shortClip.toFixed(3)} с, громкость ${volAt(launch.startSec).toFixed(3)}→${volAt(silenceEnd).toFixed(3)}; обрывы 26Nature: ${tears.map((aT) => aT.endSec.toFixed(3)).join(", ")}`)
  const curveTop = Math.max(volAt(launch.startSec), volAt(silenceEnd))
  check("полоса над кривой есть (громкость 21Nature ниже 0,8)", curveTop < 0.8, curveTop.toFixed(3))

  const lanes = [volumeLane(1, binaural.id), clipLane(2, short.id), clipLane(3, long.id), volumeLane(4, short.id)]
  const status = [await putSection(sandbox, projectId, "gtrackLanes", { lanes }), await putSection(sandbox, projectId, "viewTracks", { time: WIN, freq: null })]
  check("раскладка и окно записаны в проект песочницы", status.every((aS) => aS === 200), status.join("/"))

  const page: Page = await openForest(browser, sandbox, fixture)
  for (const id of [2, 3, 4]) await laneCanvas(page, id).waitFor({ timeout: 60_000 })
  await page.mouse.move(2, 2)

  /** Полоса НАД кривой (от 0,97 до кривой + 0,08) и полоса ПОД кривой — в окне звучания и в тишине после. */
  const measure = async (aLaneId: number) => {
    const px = await readCanvas(laneCanvas(page, aLaneId))
    const g = geometryOf(px, WIN)
    const above = [g.yOf(0.97), g.yOf(curveTop + 0.08)] as const
    const below = [g.yOf(Math.min(volAt(launch.startSec), volAt(silenceEnd)) * 0.6), g.y0 - 2] as const
    const sound = [g.timeToX(launch.startSec + 0.3), g.timeToX(soundEnd - 0.3)] as const
    const silence = [g.timeToX(soundEnd + 0.4), g.timeToX(silenceEnd - 0.4)] as const
    return {
      soundAbove: inkCount(px, sound[0], sound[1], above[0], above[1]),
      silenceAbove: inkCount(px, silence[0], silence[1], above[0], above[1]),
      silenceBelow: inkCount(px, silence[0], silence[1], below[0], below[1]),
    }
  }
  const blocks = await waitFor(() => measure(2), (aM) => aM.soundAbove.ink > aM.soundAbove.total * 0.9, 60_000)
  check("[1] «Клипы» 21Nature: окно звучания закрашено и над кривой — блок во всю высоту", blocks.soundAbove.total > 200 && blocks.soundAbove.ink > blocks.soundAbove.total * 0.9, `${blocks.soundAbove.ink}/${blocks.soundAbove.total}`)
  const capsules = await waitFor(() => measure(4), (aM) => aM.silenceBelow.ink === 0, 30_000)
  check("[1] контроль: у «Громкости» с капсулами та же полоса над кривой пуста", capsules.soundAbove.ink === 0, `${capsules.soundAbove.ink}/${capsules.soundAbove.total}`)
  check("[2] после конца клипа — пусто над кривой", blocks.silenceAbove.total > 200 && blocks.silenceAbove.ink === 0, `${blocks.silenceAbove.ink}/${blocks.silenceAbove.total}`)
  check("[2] после конца клипа — пусто под кривой (обычной заливки громкости нет)", blocks.silenceBelow.total > 200 && blocks.silenceBelow.ink === 0, `${blocks.silenceBelow.ink}/${blocks.silenceBelow.total}`)

  check("[3] в окне есть обрывы 26Nature по дампу движка", tears.length >= 1, String(tears.length))
  const measureTears = async () => {
    const px = await readCanvas(laneCanvas(page, 3))
    const g = geometryOf(px, WIN)
    return tears.map((aT) => {
      const after = long.entries[aT.aI + 1]!
      const xEnd = Math.floor(g.timeToX(aT.endSec))
      const yTop = g.yOf(meanVol(after) * 0.55)
      const edge = edgeProfile(px, xEnd - 10, xEnd - 1, yTop, g.y0 - 2)
      const body = edgeProfile(px, xEnd - 50, xEnd - 41, yTop, g.y0 - 2)
      return { at: aT.endSec, edge: edge.range, body: body.range, rows: Math.min(edge.rows, body.rows), max: edge.max, xEnd }
    })
  }
  const tornOk = (aT: { edge: number; body: number; rows: number; max: number; xEnd: number }): boolean =>
    aT.rows >= 12 && aT.edge >= 2 && aT.body <= 1 && aT.max >= aT.xEnd - 3 && aT.max <= aT.xEnd - 1
  for (const t of await waitFor(measureTears, (aM) => aM.every(tornOk), 30_000)) {
    check(`[3] обрыв 26Nature ${t.at.toFixed(3)} с: край блока рваный, тело ровное`, tornOk(t), `размах края ${t.edge}, тела ${t.body}, строк ${t.rows}, край ${t.max} при x ${t.xEnd}`)
  }

  // --- 4. Ctrl-драг вершины запуска 21Nature вверх в «Клипах» ---
  const canvas = laneCanvas(page, 2)
  await canvas.scrollIntoViewIfNeeded()
  const g2 = geometryOf(await readCanvas(canvas), WIN)
  const box = (await canvas.boundingBox())!
  const vx = g2.timeToX(launch.startSec)
  const vy = g2.yOf(meanVol(launch))
  const tip = async (): Promise<string> => await page.evaluate(() => [...document.querySelectorAll(".gtrack-view__tooltip-grid")].map((aG) => aG.textContent ?? "").join(" | "))
  const overVertex = async (): Promise<boolean> => await canvas.evaluate((aEl) => aEl.classList.contains("gtrack-view__canvas--point"))
  await page.mouse.move(box.x + vx, box.y + vy)
  const hit = await waitFor(overVertex, (aOn) => aOn, 3000)
  const before = await tip()
  check("[4] курсор над вершиной запуска (хит-тест приложения)", hit, before.slice(0, 100))
  await page.keyboard.down("ControlOrMeta")
  await page.mouse.down()
  for (let i = 1; i <= 8; i += 1) await page.mouse.move(box.x + vx, box.y + vy - (i * 20) / 8)
  await page.mouse.up()
  await page.keyboard.up("ControlOrMeta")
  await page.mouse.move(box.x + 2, box.y + 2)
  await page.waitForTimeout(600)
  let after = ""
  for (let y = 4; y < box.height - 4; y += 3) {
    await page.mouse.move(box.x + vx, box.y + y)
    if (await overVertex()) {
      after = await tip()
      break
    }
  }
  const lr = (aText: string): string | undefined => /L\/R\s*([\d.]+ \/ [\d.]+)/u.exec(aText)?.[1]
  check("[4] Ctrl-драг вершины в «Клипах» поменял её громкость", lr(before) !== undefined && lr(after) !== undefined && lr(before) !== lr(after), `L/R ${lr(before)} → ${lr(after)}`)

  // --- 5. Меню вида ---
  const menuOf = async (aLaneIndex: number): Promise<{ modes: string[]; checked: string[]; bands: string[] }> => {
    await page.mouse.move(2, 2)
    await openLaneFormAt(page, aLaneIndex)
    await page.locator("[data-lane-panel] .lane-view__mode-box").first().waitFor({ timeout: 5000 })
    const boxes = page.locator("[data-lane-panel] .lane-view__mode-box")
    const modes = (await boxes.allTextContents()).map((aT) => aT.trim())
    const checked: string[] = []
    for (let i = 0; i < modes.length; i += 1) if ((await boxes.nth(i).getAttribute("aria-checked")) === "true") checked.push(modes[i]!)
    const bands = (await page.locator("[data-lane-panel] .lane-view__band").allTextContents()).map((aT) => aT.trim())
    await closeMenu(page)
    return { modes, checked, bands }
  }
  const binauralMenu = await menuOf(0)
  check("[5] у бинауральной дорожки строки «Клипы» нет", !binauralMenu.modes.includes("Клипы"), binauralMenu.modes.join(" | "))
  const clipMenu = await menuOf(1)
  check("[5] у клиповой дорожки строка «Клипы» есть и отмечена", clipMenu.checked.includes("Клипы"), `строки ${clipMenu.modes.join(" | ")}; отмечены ${clipMenu.checked.join(", ")}`)
  const volMenu = await menuOf(3)
  check("[5] переключатель капсул на «Громкости» PCM-дорожки подписан «Капсулы»", volMenu.bands.includes("Капсулы") && !volMenu.bands.includes("Клипы"), volMenu.bands.join(" | "))
  await page.close()
} finally {
  await browser.close().catch(() => undefined)
  await sandbox.stop().catch(() => undefined)
}
finish("probe-pcv27-clip-lane", "режим «Клипы»: блоки во всю высоту, пусто после клипа, рваный край, правка вершин, меню")
