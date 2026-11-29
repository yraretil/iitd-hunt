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

/**
 * How long a hider may keep reporting unusable accuracy before the run is
 * treated as lost location. SPEC 6.4 says a single bad fix must not eliminate,
 * but a client that never reports a usable fix cannot be immortal either.
 */
export const LOW_ACCURACY_ESCALATE_MS = 60_000

/** Sliding window for the displacement budget, and its wall-clock floor. */
const MOVE_WINDOW_MS = 30_000
const MAX_GAP_FOR_PLAUSIBILITY_SEC = 10
const IMMEDIATE_JUMP_FACTOR = 3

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

/** Accuracy slack added to a displacement budget, so jitter cannot flag. */
function accuracyBudget(a: number, b: number): number {
  return Math.min(30, Math.max(0, a) + Math.max(0, b))
}

/**
 * Flags impossible movement. Sustained speed is caught by the original check;
 * a single teleport is caught immediately (M2), both against the previous fix
 * and against the oldest fix in a 30 s sliding window, so jump-then-sit is
 * still visible. Client timestamps never drive the plausibility clock: fixes
 * arrive with server time, which a client cannot future-date.
 */
function updateSpeed(
  st: GameState,
  p: PlayerState,
  previous: Fix,
  previousAt: number | null,
  current: Fix,
  now: number,
  out: Output,
): void {
  const maxAccuracy = st.settings.antiCheat.maxAccuracyM
  if (previous.accuracy > maxAccuracy || current.accuracy > maxAccuracy) return
  const maxSpeed = st.settings.antiCheat.maxSpeedMps
  const budget = accuracyBudget(previous.accuracy, current.accuracy)
  let impossible = false

  if (previousAt !== null) {
    const gapSec = Math.min(
      MAX_GAP_FOR_PLAUSIBILITY_SEC,
      Math.max(1, (now - previousAt) / 1000),
    )
    const distance = distanceM(previous, current)
    if (distance > maxSpeed * IMMEDIATE_JUMP_FACTOR * gapSec + budget) impossible = true
  }

  p.moveWindow.push({ at: now, pos: { lat: current.lat, lng: current.lng } })
  while (p.moveWindow.length > 0 && now - (p.moveWindow[0]?.at ?? now) > MOVE_WINDOW_MS) {
    p.moveWindow.shift()
  }
  const oldest = p.moveWindow[0]
  if (oldest !== undefined && now > oldest.at) {
    const windowSec = (now - oldest.at) / 1000
    if (distanceM(oldest.pos, current) > maxSpeed * windowSec + budget) impossible = true
  }

  if (impossible) setFlag(st, p, 'speed', now, out)

  const dtSec = (current.ts - previous.ts) / 1000
  if (!(dtSec > 0)) return
  const speed = distanceM(previous, current) / dtSec
  if (speed > maxSpeed) {
    if (p.speedSince === null) p.speedSince = now
    if (now - p.speedSince >= st.settings.antiCheat.speedSustainSec * 1000) {
      setFlag(st, p, 'speed', now, out)
    }
  } else {
    p.speedSince = null
    if (!impossible) clearFlag(st, p, 'speed', now, out)
  }
}

/** Applies per-fix anti-cheat checks. The new fix is already stored. */
export function applyFixAntiCheat(
  st: GameState,
  p: PlayerState,
  previous: Fix | null,
  previousAt: number | null,
  now: number,
  out: Output,
): void {
  if (st.phase === 'lobby' || st.phase === 'ended') return
  const fix = p.lastFix
  if (fix === null) return
  const maxAccuracy = st.settings.antiCheat.maxAccuracyM
  const usable = Number.isFinite(fix.accuracy) && fix.accuracy <= maxAccuracy

  if (fix.mocked === true) {
    setFlag(st, p, 'mock_location', now, out)
    if (st.settings.antiCheat.mockAutoEliminate) {
      eliminate(st, p.id, 'mock_location', now, out)
      return
    }
  } else {
    clearFlag(st, p, 'mock_location', now, out)
  }

  if (usable) {
    p.locationLost = null
    p.lowAccuracySince = null
    clearFlag(st, p, 'location_off', now, out)
    clearFlag(st, p, 'low_accuracy', now, out)
  } else {
    if (p.lowAccuracySince === null) p.lowAccuracySince = now
    setFlag(st, p, 'low_accuracy', now, out)
    // A fix with unusable accuracy is not a location update for rule timing;
    // tickAntiCheat escalates a long run to location_off.
  }

  if (previous !== null) updateSpeed(st, p, previous, previousAt, fix, now, out)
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
    // A run of unusable fixes becomes location loss, then follows the normal
    // location_off timer. The clock starts when the run is escalated, so a
    // single bad fix never eliminates (SPEC 6.4) but a persistent one does.
    if (
      p.lowAccuracySince !== null &&
      now - p.lowAccuracySince >= LOW_ACCURACY_ESCALATE_MS
    ) {
      setFlag(st, p, 'location_off', now, out)
      if (p.locationLost === null) {
        p.locationLost = { at: now, reason: 'low_accuracy' }
        logEvent(out, now, 'low_accuracy_escalated', p.id)
      }
    }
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
