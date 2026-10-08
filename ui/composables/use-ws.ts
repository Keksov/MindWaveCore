import { wsService } from '@hostkit/ws/ws'

export function useWs() {
  return {
    connectionState: wsService.connectionState,
    send: wsService.send
  }
}
