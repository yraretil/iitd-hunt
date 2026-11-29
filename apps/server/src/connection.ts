import type { WebSocket } from 'ws'
import { TokenBucket } from './ratelimit'

/**
 * Per-socket state. Identity and room membership are server-assigned; nothing
 * here is trusted from the client except the values validated by zod.
 */
export type Connection = {
  readonly id: number
  readonly socket: WebSocket
  readonly ip: string
  playerId: string | null
  /** Validated display name from the last successful hello. */
  displayName: string | null
  deviceIdHash: string | null
  roomId: string | null
  /** Token bucket for all inbound messages: 20/s sustained, burst 40. */
  readonly messageBucket: TokenBucket
  /** Separate bucket for location fixes: 2/s sustained, burst 4. */
  readonly locationBucket: TokenBucket
  /** Failed join attempts from this socket, same budget as the device bucket. */
  readonly joinFailureBucket: TokenBucket
  /** Count of zod/JSON failures; repeated abuse closes the socket. */
  malformedCount: number
  /** Count of hard rate-limit violations; repeated abuse closes the socket. */
  abuseCount: number
  /** Last time a rate-limit error was sent, so abuse cannot amplify traffic. */
  lastRateLimitErrorAt: number
  /** Last time a replay was requested, for a per-connection cooldown. */
  lastReplayRequestAt: number
  /** Last time game history was requested, for a per-connection cooldown. */
  lastHistoryRequestAt: number
  /** Set once the socket is closing/closed; `send` also checks readyState. */
  closed: boolean
  /** Guards against concurrent hello handling on one socket. */
  authInFlight: boolean
  /** Timer that closes sockets that never authenticate. */
  authTimer: NodeJS.Timeout | null
  /** WebSocket-level liveness for the ping/pong heartbeat. */
  alive: boolean
}

let nextId = 1

export function createConnection(
  socket: WebSocket,
  ip: string,
  joinAttemptsPerMinute = 10,
): Connection {
  const now = Date.now()
  const joinRate = Math.max(1, joinAttemptsPerMinute)
  return {
    id: nextId++,
    socket,
    ip,
    playerId: null,
    displayName: null,
    deviceIdHash: null,
    roomId: null,
    messageBucket: new TokenBucket(20, 40, now),
    locationBucket: new TokenBucket(2, 4, now),
    joinFailureBucket: new TokenBucket(joinRate / 60, joinRate, now),
    malformedCount: 0,
    abuseCount: 0,
    lastRateLimitErrorAt: 0,
    lastReplayRequestAt: 0,
    lastHistoryRequestAt: 0,
    closed: false,
    authInFlight: false,
    authTimer: null,
    alive: true,
  }
}
