import { applyFixAntiCheat } from './anticheat'
import { noteCountAnchorFix, updateCountPause } from './lifecycle'
import { modeRulesFor } from './modes'
import type { Fix } from '../geo'
import type { GameState, Output } from './types'
import type { PlayerId } from '../protocol'

function validFix(fix: Fix): boolean {
  return (
    Number.isFinite(fix.lat) &&
    Number.isFinite(fix.lng) &&
    Number.isFinite(fix.accuracy) &&
    Number.isFinite(fix.ts) &&
    fix.lat >= -90 &&
    fix.lat <= 90 &&
    fix.lng >= -180 &&
    fix.lng <= 180 &&
    fix.accuracy >= 0 &&
    fix.ts >= 0
  )
}

/** A client timestamp is only a hint; it may be at most one minute old. */
const MAX_FIX_AGE_MS = 60_000
/** Clock skew allowance for a fix sent slightly "in the future". */
const MAX_FIX_SKEW_MS = 5_000

/**
 * Applies one location fix. The client timestamp is clamped to
 * `[now - 60 s, now + 5 s]` so a future-dated fix cannot freeze a player in
 * place, and all rule timing uses server arrival time. Strictly older clamped
 * fixes are ignored (equal timestamps are accepted, so several inputs at one
 * server instant can land). Anti-cheat runs on accepted fixes; mode-specific
 * dwell rules see the new position.
 */
export function handleLocation(
  st: GameState,
  playerId: PlayerId,
  fix: Fix,
  now: number,
  out: Output,
): void {
  if (st.phase === 'ended') return
  const p = st.players.get(playerId)
  if (p === undefined || p.status === 'eliminated') return
  if (!validFix(fix)) return
  const ts = Math.min(Math.max(fix.ts, now - MAX_FIX_AGE_MS), now + MAX_FIX_SKEW_MS)
  if (p.lastFixTs !== null && ts < p.lastFixTs) return

  const wasDenner = p.role === 'denner'
  const previous = p.lastFix
  const previousAt = p.lastFixAt
  const accepted: Fix = { ...fix, ts }
  p.lastFix = accepted
  p.lastFixTs = ts
  p.lastFixAt = now
  p.accuracy = fix.accuracy
  p.connected = true

  if (st.phase !== 'lobby') {
    applyFixAntiCheat(st, p, previous, previousAt, now, out)
    modeRulesFor(st.mode).onLocation(st, p, accepted, now, out)
    if (st.phase === 'headstart' && wasDenner) {
      noteCountAnchorFix(st, p, now, out)
      updateCountPause(st, now, out)
    }
  }
}
