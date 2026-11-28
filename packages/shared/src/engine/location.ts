import { applyFixAntiCheat } from './anticheat'
import { updateCountPause } from './lifecycle'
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

/**
 * Applies one location fix. Strictly older fixes are ignored (equal timestamps
 * are accepted, so several inputs at one server instant can land). Anti-cheat
 * runs on accepted fixes; mode-specific dwell rules see the new position.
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
  if (p.lastFixTs !== null && fix.ts < p.lastFixTs) return

  const wasDenner = p.role === 'denner'
  const previous = p.lastFix
  p.lastFix = { ...fix }
  p.lastFixTs = fix.ts
  p.lastFixAt = now
  p.accuracy = fix.accuracy
  p.connected = true

  if (st.phase !== 'lobby') {
    applyFixAntiCheat(st, p, previous, now, out)
    modeRulesFor(st.mode).onLocation(st, p, fix, now, out)
    if (st.phase === 'headstart' && wasDenner) updateCountPause(st, now, out)
  }
}
