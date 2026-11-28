import type { Output, ReplayEvent, Notice } from './types'
import type { PlayerId } from '../protocol'

/** Adds one role-addressed notice to an output. */
export function emit(
  out: Output,
  to: PlayerId[] | 'all',
  notice: Notice,
): void {
  out.notices.push({ to: to === 'all' ? 'all' : [...to], notice })
}

/** Adds a notice addressed to every player in the game. */
export function emitAll(out: Output, notice: Notice): void {
  out.notices.push({ to: 'all', notice })
}

/** Adds a replay event. */
export function logEvent(
  out: Output,
  t: number,
  type: string,
  playerId?: PlayerId,
  data?: Record<string, unknown>,
): void {
  const event: ReplayEvent = { t, type }
  if (playerId !== undefined) event.playerId = playerId
  if (data !== undefined) {
    event.data = JSON.parse(JSON.stringify(data)) as Record<string, unknown>
  }
  out.log.push(event)
}

/** Records a refused action; only one rejection is kept per call. */
export function reject(out: Output, playerId: PlayerId, reason: string): void {
  out.rejected = { playerId, reason }
}

/** Creates an empty engine output. */
export function emptyOutput(): Output {
  return { notices: [], log: [] }
}
