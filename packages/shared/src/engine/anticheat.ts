import { distanceM } from '../geo'
import { eliminate } from './elimination'
import { emitAll, logEvent } from './notices'
import { playersInOrder } from './state'
import type { Fix } from '../geo'
import type { FlagKind, GameState, Output, PlayerState } from './types'

/** Adds a flag once and announces it to the whole game. */
export function setFlag(
  st: GameState,
  p: PlayerState,
  kind: FlagKind,
  now: number,
  out: Output,
): void {
  if (p.flags.has(kind)) return
  p.flags.set(kind, now)
  emitAll(out, { type: 'flag', name: p.name, kind })
  logEvent(out, now, 'flag', p.id, { kind })
}

/** Clears a flag when its condition no longer holds. */
export function clearFlag(
  st: GameState,
  p: PlayerState,
  kind: FlagKind,
  now: number,
  out: Output,
): void {
  if (!p.flags.has(kind)) return
  p.flags.delete(kind)
  logEvent(out, now, 'flag_clear', p.id, { kind })
}

/** True when a fix is accurate enough to drive an elimination-style rule. */
export function usableAccuracy(p: PlayerState, maxAccuracyM: number): boolean {
  return p.accuracy !== null && Number.isFinite(p.accuracy) && p.accuracy <= maxAccuracyM
}

/** Handles a client-reported loss of location. */
export function handleLocationLost(
  st: GameState,
  playerId: string,
  reason: 'permission' | 'services_off',
  now: number,
  out: Output,
): void {
  const p = st.players.get(playerId)
  if (p === undefined || st.phase === 'lobby' || st.phase === 'ended') return
  if (p.status === 'eliminated') return
  const anchor = Math.max(
    p.lastFixAt ?? now,
    st.startedAt ?? p.joinedAt,
    p.joinedAt,
  )
  p.locationLost =
    p.locationLost === null
      ? { at: anchor, reason }
      : { at: p.locationLost.at, reason }
  setFlag(st, p, 'location_off', now, out)
  logEvent(out, now, 'location_lost', p.id, { reason })
}

function updateSpeed(
  st: GameState,
  p: PlayerState,
  previous: Fix,
  current: Fix,
  now: number,
  out: Output,
): void {
  const maxAccuracy = st.settings.antiCheat.maxAccuracyM
  if (previous.accuracy > maxAccuracy || current.accuracy > maxAccuracy) return
  const dtSec = (current.ts - previous.ts) / 1000
  if (!(dtSec > 0)) return
  const speed = distanceM(previous, current) / dtSec
  if (speed > st.settings.antiCheat.maxSpeedMps) {
    if (p.speedSince === null) p.speedSince = now
    if (now - p.speedSince >= st.settings.antiCheat.speedSustainSec * 1000) {
      setFlag(st, p, 'speed', now, out)
    }
  } else {
    p.speedSince = null
    clearFlag(st, p, 'speed', now, out)
  }
}

/** Applies per-fix anti-cheat checks. The new fix is already stored. */
export function applyFixAntiCheat(
  st: GameState,
  p: PlayerState,
  previous: Fix | null,
  now: number,
  out: Output,
): void {
  if (st.phase === 'lobby' || st.phase === 'ended') return
  const fix = p.lastFix
  if (fix === null) return
  const maxAccuracy = st.settings.antiCheat.maxAccuracyM

  p.locationLost = null
  clearFlag(st, p, 'location_off', now, out)

  if (fix.mocked === true) {
    setFlag(st, p, 'mock_location', now, out)
    if (st.settings.antiCheat.mockAutoEliminate) {
      eliminate(st, p.id, 'mock_location', now, out)
      return
    }
  } else {
    clearFlag(st, p, 'mock_location', now, out)
  }

  if (!Number.isFinite(fix.accuracy) || fix.accuracy > maxAccuracy) {
    setFlag(st, p, 'low_accuracy', now, out)
  } else {
    clearFlag(st, p, 'low_accuracy', now, out)
  }

  if (previous !== null) updateSpeed(st, p, previous, fix, now, out)
}

function gameEnded(st: GameState): boolean {
  return st.phase === 'ended'
}

/** Advances location-off timers and flags. */
export function tickAntiCheat(st: GameState, now: number, out: Output): void {
  if (st.phase !== 'headstart' && st.phase !== 'hunt') return
  const startedAt = st.startedAt ?? now
  const flagMs = st.settings.antiCheat.locationOffFlagSec * 1000
  const eliminateMs = st.settings.antiCheat.locationOffEliminateSec * 1000

  for (const p of playersInOrder(st)) {
    if (p.status === 'eliminated') continue
    const anchor =
      p.locationLost !== null
        ? Math.max(p.locationLost.at, p.joinedAt, startedAt)
        : Math.max(p.lastFixAt ?? p.joinedAt, startedAt, p.joinedAt)
    const elapsed = now - anchor
    if (elapsed >= flagMs) setFlag(st, p, 'location_off', now, out)
    if (elapsed >= eliminateMs) {
      eliminate(st, p.id, 'location_off', now, out)
      if (gameEnded(st)) return
    }
  }
}
