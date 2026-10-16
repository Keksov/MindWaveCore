import { boot } from 'quasar/wrappers'
import { hostKey } from '@hostkit/app/host-keys'
import { wsService } from '@hostkit/ws/ws'
import { createBodyMonitorPlugin, type BodyMonitorReplayAdapter } from '../../../../BodyMonitorCore/ui/plugin'
import { createGnauralPlugin } from '@gnauralcore/ui/plugin'
import { handleReplayWsEvent, routeEventToActiveReplay } from '../../services/replay-ws-handlers'
import { useReplayStore } from 'stores/replay'

export default boot(({ app }) => {
  const replay: BodyMonitorReplayAdapter = useReplayStore()

  // GCY1.4 (GCY-D29): обработчики ws-событий регистрируют их владельцы — модули при установке своих
  // плагинов, хост свои два реплейных здесь. Транспорт (HostKitCore) отдаёт событие обработчикам в
  // порядке регистрации до первого `true`, поэтому ПОРЯДОК УСТАНОВКИ — это порядок разбора, тот же,
  // что был в прежнем register-ws-handlers.ts:
  //   1. GnauralCore — `audio_*` (и отвечаемые типы часов живости, и канал `spectrogram:`);
  //   2. хост — `replay_*`;
  //   3. хост — перехватчик активного реплея: ПОСЛЕ (2), иначе съел бы `replay_*`, и РАНЬШЕ (4),
  //      иначе события проигрываемого сеанса ушли бы живым сторам BodyMonitor;
  //   4. BodyMonitorCore — `bodymonitor_*`.
  // До GCY1.4 плагины ставились в обратном порядке (BodyMonitor, затем Gnaural) — их `provide` и
  // установщики уведомлений от порядка не зависят. Повторная регистрация ничего не меняет: каждый
  // обработчик — одна функция на модуль, транспорт хранит их множеством (это заменило флаг прежнего
  // `ensureDefaultWsHandlersRegistered`).
  // GCY4.3 (GCY-D22): `hostKey` — функция имён оболочки; ключи вида компонента идут под тем же
  // префиксом, что задан в boot/panel-kit.ts ('mindwave-'), — сохранённый вид владельца на месте.
  app.use(createGnauralPlugin({ ws: wsService, hostKey }))

  wsService.registerHandler(handleReplayWsEvent)
  wsService.registerHandler(routeEventToActiveReplay)

  app.use(createBodyMonitorPlugin({ ws: wsService, replay }))

  // GCY4.1: `app.config.performance = PERF_LOG_ENABLED` (the undo-log perf investigation, 2026-07-22/23)
  // is set by GnauralCore's plugin itself now — the flag is the component's (GnauralCore/ui/plugin.ts).
})