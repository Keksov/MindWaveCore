// GCY1.4 (план gnauralcity, GCY-D29): обработчики ws-событий, которые остаются у ХОСТА — реплей
// архива (стор `ui/stores/replay.ts`) живёт в MindWave (GCY-D5). Это второй и третий из четырёх
// обработчиков прежнего `register-ws-handlers.ts`; первый (`audio_*`) теперь регистрирует GnauralCore,
// четвёртый (`bodymonitor_*`) — BodyMonitorCore, каждый при установке своего плагина. Перенесены без
// изменения поведения; регистрирует их `src/boot/module-plugins.ts` — там же сказано, почему между
// плагинами и почему именно в этом порядке.
import type { BodyMonitorServerEvent } from '../../../BodyMonitorCore/ui/protocol'
import type { ServerEvent } from '../../server/protocol'
import { useReplayStore } from 'stores/replay'

function isBodyMonitorEvent(event: ServerEvent): event is BodyMonitorServerEvent {
  return !event.type.startsWith('audio_')
}

/** `replay_*` → стор реплея. Стор берётся внутри обработчика, в момент события. */
export function handleReplayWsEvent(event: ServerEvent): boolean {
  const replay = useReplayStore()

  switch (event.type) {
    case 'replay_started':
      replay.handleReplayStarted(event)
      return true
    case 'replay_paused':
      replay.handleReplayPaused(event)
      return true
    case 'replay_progress':
      replay.handleReplayProgress(event)
      return true
    case 'replay_stopped':
      replay.handleReplayStopped(event)
      return true
    case 'replay_finished':
      replay.handleReplayFinished(event)
      return true
  }

  return false
}

/**
 * Перехватчик: пока реплей идёт, все не-`audio_*` события отдаются ему (а при включённой маршрутизации
 * ошибок реплея — и `bodymonitor_error`). ОБЯЗАН стоять ПОСЛЕ `handleReplayWsEvent` (иначе проглотил
 * бы `replay_*` идущего реплея) и РАНЬШЕ обработчика BodyMonitorCore (иначе события проигрываемого
 * сеанса ушли бы живым сторам).
 */
export function routeEventToActiveReplay(event: ServerEvent): boolean {
  const replay = useReplayStore()
  if (!isBodyMonitorEvent(event)) {
    return false
  }

  if (!replay.isReplayTransportActive) {
    if (replay.isReplayErrorRoutingActive && event.type === 'bodymonitor_error') {
      replay.handleReplayEvent(event)
      return true
    }

    return false
  }

  replay.handleReplayEvent(event)
  return true
}
