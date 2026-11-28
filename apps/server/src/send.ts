import { WebSocket } from 'ws'
import type { Notice, PlayerView } from '@den/shared'
import type { ServerMessage } from '@den/shared'

/**
 * The single outbound chokepoint.
 *
 * Every frame the server sends to a client goes through `send`. Room code,
 * the HTTP layer and error paths must never touch a socket directly. That makes
 * this function the one place to audit (and the socket-level leak test the one
 * place to observe) all client-visible state.
 */
export type Outbound = ServerMessage<PlayerView, Notice>

export type SendTarget = {
  readonly socket: WebSocket
}

export function send(target: SendTarget, msg: Outbound): void {
  const socket = target.socket
  if (socket.readyState !== WebSocket.OPEN) return
  let encoded: string
  try {
    encoded = JSON.stringify(msg)
  } catch {
    // A payload that cannot be serialised is a server bug; dropping the frame is
    // safer than emitting half a message. Callers log their own context.
    return
  }
  try {
    socket.send(encoded)
  } catch {
    // The socket can close between the readyState check and send. Nothing to do.
  }
}

/** Sends a protocol error through the same chokepoint. */
export function sendError(target: SendTarget, code: string, message: string): void {
  send(target, { t: 'error', code, message })
}
