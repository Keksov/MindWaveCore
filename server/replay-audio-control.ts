// RTC2.1 (план replay-temp-cleanup, решение RTC-D1) — АУДИО РЕПЛЕЯ: временный файл и его поколение.
//
// ЗАЧЕМ ОТДЕЛЬНЫЙ МОДУЛЬ. Логика жила в module scope `server.ts`, внутри литерала
// `createLogReplayManager({ audioControl: { ... } })`. Оттуда её нельзя позвать из теста, не подняв
// весь сервер, — и поэтому маршрут реплея не был накрыт ни одним автоматическим замком (это прямо
// записано в находке F-0044). Вынос — цена замка, названная владельцу при триаже и принятая его
// вердиктом.
//
// ПЕРЕНОС ДОСЛОВНЫЙ. Внутри `start()`/`stop()` не изменено ни одного условия и не переставлено ни
// одной строки: это принятая владельцем ЖИВЬЁМ логика F-0042 (путь 5, SSW0) — десять прогонов
// агента D, временных файлов после ноль. Изменены только имена окружения: `gnauralSession` →
// `getSession()`, `getAudioAccessRoots` → `aOptions.getAccessRoots`, `tmpdir()` →
// `aOptions.tempDir`. Доказательство чистоты переноса — сценарий
// `uitest/src/scenario-f0044-replay-temp-leak.ts` ПОСЛЕ выноса всё ещё красен ровно тем же местом.
//
// ПОЧЕМУ СЕССИЯ ПРИХОДИТ ГЕТТЕРОМ, А НЕ ЗНАЧЕНИЕМ. В `server.ts` `gnauralSession` объявлена рано
// (`let`), а СОЗДАЁТСЯ на тысячу строк ниже места, где заводится replayManager. Значение,
// переданное в фабрику здесь и сейчас, было бы `undefined` навсегда; замыкание же читает
// переменную в момент вызова — как читало и до выноса. Поэтому опция названа `getSession`, а не
// `session`, хотя RTC-D1 писался с расчётом на второе: имя обязано говорить правду о том, когда
// значение берётся.
import { readdir, rm, stat, unlink } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { dirname, join } from "node:path"

import type { GnauralServerApi } from "../../GnauralCore/server"

/**
 * GCY3.7 (GCY-D25): то, чем реплей управляет звуком, — часть публичного API серверного модуля GnauralCore
 * (`gnaural.api`). До GCY3.7 это была сама сессия движка (`GnauralSession`, через временный мост модуля);
 * методы и их смысл те же — API зовёт сессию напрямую. Сессия движка этому типу тоже удовлетворяет (тесты).
 */
export type ReplayAudioSession = Pick<GnauralServerApi, "beginStart" | "start" | "stop" | "pause" | "resume" | "seek">

export interface ReplayAudioControlOptions {
  /**
   * Звук — публичный API модуля GnauralCore. Геттер, а не значение: так было, пока сессия в server.ts
   * создавалась ПОЗЖЕ этой фабрики (до GCY3.6); замыкание читает значение в момент вызова.
   */
  readonly getSession: () => ReplayAudioSession
  /** Корни, разрешённые движку к чтению (fs-browser roots или заборчик MW_WRITE_FENCE). */
  readonly getAccessRoots: () => Promise<readonly string[]>
  /** Куда класть временный файл реплея; в проде — tmpdir(). */
  readonly tempDir: string
}

/** То, что ждёт от нас `createLogReplayManager({ audioControl })`, плюс RTC3.1 — `releaseTempFile`. */
export interface ReplayAudioControl {
  start(audioContent: string, positionSec: number): void
  stop(): void
  pause(): void
  resume(): void
  /**
   * RTC3.1 (RTC-D2), починка F-0044. ОТПУСТИТЬ ВРЕМЕННЫЙ ФАЙЛ: поднять поколение и снести
   * записанный за нами файл. Сессию НЕ трогает — её останавливает или перезапускает сам
   * вызывающий; здесь только уборка за реплеем.
   *
   * Зовут его шесть пользовательских веток смены транспорта: четыре ветки ЭЭГ-режимов в ui-ws-handler.ts
   * напрямую и — с GCY3.7 — `audio_start`/`audio_stop` модуля GnauralCore через подписку на его команды
   * транспорта (`subscribeReplayToTransportCommands` ниже). Инвариант
   * владельца — «файл убирается, когда воспроизведение прекращено ЛЮБЫМ способом», а запуск
   * другого файла прекращает воспроизведение реплейного так же верно, как Стоп.
   *
   * Поднятое поколение НЕ убивает следующий законный запуск реплея: он снимает свой
   * `startToken` в момент вызова `start()`, то есть уже после этого подъёма.
   *
   * RTC3.2: возвращает промис, ДОЖИДАЮЩИЙСЯ сноса. Ждать его нужно ровно одному вызывающему —
   * пути останова сервера (RTC-D3): там сразу после уборки идёт `process.exit()`, и брошенный
   * без ожидания `unlink` мог бы не успеть выполниться. Шести веткам транспорта ждать нечего:
   * для них это по-прежнему одна строка, брошенная без присмотра.
   */
  releaseTempFile(): Promise<void>
}

/** Сирота старше суток — это заведомо не файл идущего сейчас реплея (см. RTC-D4). */
export const ORPHAN_REPLAY_TEMP_MS = 24 * 60 * 60 * 1000

/** Только НАША форма имени: префикс + uuid + .gnaural. */
const REPLAY_TEMP_NAME = /^mindwave-gnaural-replay-[0-9a-f-]{36}\.gnaural$/iu

export interface SweptReplayTemps {
  readonly removed: number
  readonly freedBytes: number
}

/**
 * RTC3.2 (RTC-D4) — СТАРТОВАЯ УБОРКА СИРОТ. Убирает из `aTempDir` файлы нашего префикса, которым
 * больше суток. Зовётся один раз при старте сервера.
 *
 * ЗАЧЕМ ВООБЩЕ: только это убирает мусор, УЖЕ накопленный на машине, и закрывает нештатное
 * завершение (kill), до которого снос на закрытии приложения не дотягивается.
 *
 * ПОЧЕМУ ПОРОГ СУТКИ, А НЕ «ВСЕ». `tmpdir()` у песочницы uitest — НАСТОЯЩИЙ %TEMP%, общий с живым
 * приложением владельца и с параллельным прогоном. Безусловная уборка при старте песочничного
 * сервера снесла бы файл реплея, играющего в эту минуту у кого-то другого. Сутки — заведомо дольше
 * любой живой сессии реплея.
 *
 * Отказы игнорируются: файл, который не удалось снести, не повод ронять старт сервера.
 */
export async function sweepOrphanReplayTempFiles(
  aTempDir: string,
  aNowMs: number,
  aGraceMs: number = ORPHAN_REPLAY_TEMP_MS,
): Promise<SweptReplayTemps> {
  let removed = 0
  let freedBytes = 0
  for (const name of await readdir(aTempDir).catch(() => [] as string[])) {
    if (!REPLAY_TEMP_NAME.test(name)) continue
    const path = join(aTempDir, name)
    const info = await stat(path).catch(() => null)
    if (info === null || !info.isFile()) continue
    if (aNowMs - info.mtimeMs < aGraceMs) continue // моложе суток — может играть прямо сейчас
    if (!(await rm(path, { force: true }).then(() => true, () => false))) continue
    removed += 1
    freedBytes += info.size
  }
  return { removed, freedBytes }
}

/** Префикс временных файлов реплея — он же признак «наше» для уборки. */
export const REPLAY_TEMP_FILE_PREFIX = "mindwave-gnaural-replay-"

export const createReplayAudioControl = (aOptions: ReplayAudioControlOptions): ReplayAudioControl => {
  let replayAudioStartToken = 0
  let replayAudioTempFilePath: string | null = null

  const cleanupReplayAudioTempFile = (aFilePath: string | null): void => {
    if (aFilePath === null) {
      return
    }

    void unlink(aFilePath).catch(() => undefined)
  }

  return {
    start(audioContent: string, positionSec: number): void {
      const gnauralSession = aOptions.getSession()
      const startToken = replayAudioStartToken + 1
      replayAudioStartToken = startToken

      // F-0042, ПУТЬ 5 (SSW0). Токен ПОКОЛЕНИЯ СЕССИИ снимается здесь, синхронно, до Bun.write и до
      // getAudioAccessRoots — двух await ниже. Свой replayAudioStartToken сторожит только
      // replay-против-replay: пользовательский audio_stop, попавший в это окно, он не видит вовсе.
      const sessionStartToken = gnauralSession.beginStart()

      const tempPath = join(aOptions.tempDir, `${REPLAY_TEMP_FILE_PREFIX}${randomUUID()}.gnaural`)
      const previousTempPath = replayAudioTempFilePath
      replayAudioTempFilePath = tempPath
      cleanupReplayAudioTempFile(previousTempPath)

      void Bun.write(tempPath, audioContent).then(async () => {
        if (startToken !== replayAudioStartToken) {
          cleanupReplayAudioTempFile(tempPath)
          return
        }

        await gnauralSession.start(tempPath, [...(await aOptions.getAccessRoots()), dirname(tempPath)], sessionStartToken)

        // Предохранитель replay-против-replay: ветка идёт ПЕРВОЙ, как и была (агент D прогнал её
        // живьём — 10 случаев, временных файлов после 0). Единственное добавление — сверка токена
        // сессии перед stop(): останавливать имеет смысл только тот запуск, который ДО сессии
        // дошёл. Если токен разошёлся, сессию уже остановил кто-то другой (тем и отменил наш
        // запуск), и лишний stop() поднял бы поколение и убил СЛЕДУЮЩИЙ, законный запуск.
        // Снос временного файла — вне условия, как и раньше.
        if (startToken !== replayAudioStartToken) {
          if (
            (replayAudioTempFilePath === null || replayAudioTempFilePath === tempPath)
            && gnauralSession.beginStart() === sessionStartToken
          ) {
            gnauralSession.stop()
          }
          cleanupReplayAudioTempFile(tempPath)
          return
        }

        // F-0042, ПУТЬ 5: сюда попадаем, когда воспроизведение никто не перебивал, но пользователь
        // нажал Стоп в окне двух await выше. Запуск отменён целиком — движку не ушло ничего, — так
        // что ни stop(), ни seek() тут не нужны: stop() поднял бы поколение и убил СЛЕДУЮЩИЙ,
        // законный запуск, а seek припарковал бы курсор в остановленной сессии. Убрать за собой
        // временный файл — наша обязанность: обычная ветка сноса до него уже не дойдёт.
        // beginStart() здесь — чистое чтение текущего поколения (так объявлено в GnauralSession).
        if (gnauralSession.beginStart() !== sessionStartToken) {
          if (replayAudioTempFilePath === tempPath) {
            replayAudioTempFilePath = null
          }
          cleanupReplayAudioTempFile(tempPath)
          return
        }

        if (positionSec > 0) {
          gnauralSession.seek(positionSec)
        }
      }).catch(() => {
        if (replayAudioTempFilePath === tempPath) {
          replayAudioTempFilePath = null
        }
        cleanupReplayAudioTempFile(tempPath)
      })
    },
    stop(): void {
      replayAudioStartToken += 1
      aOptions.getSession().stop()
      const tempPath = replayAudioTempFilePath
      replayAudioTempFilePath = null
      cleanupReplayAudioTempFile(tempPath)
    },
    pause(): void {
      aOptions.getSession().pause()
    },
    resume(): void {
      aOptions.getSession().resume()
    },
    // RTC3.1: те же четыре действия, что и в stop(), но БЕЗ остановки сессии. Специально НЕ
    // вынесено в общую функцию, которую звал бы и stop(): в stop() подъём поколения стоит ПЕРЕД
    // gnauralSession.stop(), и этот порядок — часть принятой владельцем живьём логики F-0042.
    // Слить их значило бы переставить строки в коде, который принят прогоном, ради экономии
    // четырёх строк.
    releaseTempFile(): Promise<void> {
      replayAudioStartToken += 1
      const tempPath = replayAudioTempFilePath
      replayAudioTempFilePath = null
      // RTC3.2: снос тот же, но промис возвращается наружу — единственному, кто обязан его
      // дождаться, пути останова сервера (сразу за уборкой там process.exit).
      return tempPath === null
        ? Promise.resolve()
        : unlink(tempPath).then(() => undefined, () => undefined)
    },
  }
}

/**
 * GCY3.7 (план gnauralcity, GCY-D25) — ПЕРЕВОРОТ `releaseTempFile`. До GCY3.7 ветки `audio_start` и
 * `audio_stop` диспетчера хоста звали `releaseTempFile()` первой строкой сами; эти ветки уехали в
 * серверный модуль GnauralCore, а модуль не знает реплея MindWave (компонент не импортирует хост, GCY-D14).
 * Поэтому связь перевёрнута: модуль сообщает о КОМАНДЕ транспорта (`api.onTransportCommand`) — синхронно,
 * в том же месте ветки, где стоял вызов, до `beginStart`/`stop`, — а реплей отпускает свой файл здесь.
 * Как и прежде, промис сноса брошен без ожидания: ветке транспорта ждать нечего (см. `releaseTempFile`).
 * Команд у модуля две — `start` и `stop`, и обе прекращают воспроизведение реплейного файла.
 * Подписывается хост один раз при старте (server.ts); возвращает отписку.
 */
export const subscribeReplayToTransportCommands = (
  aApi: Pick<GnauralServerApi, "onTransportCommand">,
  aControl: Pick<ReplayAudioControl, "releaseTempFile">,
): (() => void) => aApi.onTransportCommand(() => {
  void aControl.releaseTempFile()
})
