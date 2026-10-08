import { boot } from 'quasar/wrappers'
import { wsService } from '@hostkit/ws/ws'
import { createBodyMonitorPlugin, type BodyMonitorReplayAdapter } from '../../../../BodyMonitorCore/ui/plugin'
import { createGnauralPlugin } from '../../../../GnauralCore/ui/plugin'
import { PERF_LOG_ENABLED } from '../../../../GnauralCore/ui/composables/perf-log'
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
  app.use(createGnauralPlugin({ ws: wsService }))

  wsService.registerHandler(handleReplayWsEvent)
  wsService.registerHandler(routeEventToActiveReplay)

  app.use(createBodyMonitorPlugin({ ws: wsService, replay }))

  // undo-log perf investigation (2026-07-22): emits a performance.measure per component per
  // mount/patch/render phase, named "<ComponentName> phase" — perf-log.ts's PerformanceObserver
  // logs any that cross 10ms, naming exactly which component is slow to render.
  // 2026-07-23: gated on the SAME flag as the rest of the diagnostics, so one edit in perf-log.ts
  // turns the whole apparatus off. This is not free: Vue marks+measures EVERY component instance
  // on every lifecycle phase (~200 per edit here), and it is itself a suspect for the uniform,
  // cumulative slowdown — so being able to A/B it in one place is the point.
  app.config.performance = PERF_LOG_ENABLED
})