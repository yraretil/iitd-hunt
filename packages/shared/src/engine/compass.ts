import { bandFor, sectorFor } from '../bands'
import type { BandThresholds } from '../bands'
import { bearingDeg, distanceM } from '../geo'
import type { LatLng } from '../geo'
import { emit } from './notices'
import { isProtected, playersInOrder } from './state'
import type { CompassReading, GameState, PlayerState, Output } from './types'
import type { PlayerId } from '../protocol'

function reading(
  from: LatLng,
  to: LatLng,
  thresholds: BandThresholds,
  arrow: boolean,
): CompassReading {
  const band = bandFor(distanceM(from, to), thresholds)
  if (!arrow) return { band }
  return { band, sector: sectorFor(bearingDeg(from, to)) }
}

/**
 * Live compass targets: each active denner aims at their nearest active,
 * non-protected hider. Computed from real positions but never published as
 * coordinates, only as a band/sector.
 */
export function selectCompassTargets(
  st: GameState,
  now: number,
): Map<PlayerId, PlayerId> {
  const targets = new Map<PlayerId, PlayerId>()
  if (st.phase !== 'hunt' || st.blackout !== null) return targets
  if (!st.settings.compass.enabled) return targets

  const hiders = playersInOrder(st).filter(
    (p) => p.role === 'hider' && p.status !== 'eliminated' && !isProtected(p, now) && p.lastFix !== null,
  )
  for (const denner of playersInOrder(st)) {
    if (denner.role !== 'denner' || denner.status === 'eliminated' || denner.lastFix === null) {
      continue
    }
    let best: PlayerState | null = null
    let bestDistance = Number.POSITIVE_INFINITY
    for (const hider of hiders) {
      if (hider.lastFix === null) continue
      const d = distanceM(denner.lastFix, hider.lastFix)
      if (d < bestDistance) {
        best = hider
        bestDistance = d
      }
    }
    if (best !== null) targets.set(denner.id, best.id)
  }
  return targets
}

/** Drops all published compass readings and ends tracked alerts. */
export function suspendCompass(st: GameState, out: Output): void {
  for (const hiderId of st.publishedTracked.keys()) {
    emit(out, [hiderId], { type: 'tracked_end' })
  }
  st.publishedCompass.clear()
  st.compassTargets.clear()
  st.publishedTracked.clear()
}

/**
 * Refreshes the published compass/tracked readings. Runs only on the compass
 * cadence (or at a blackout/phase boundary), so projections cannot use a
 * higher-resolution position oracle.
 */
export function publishCompass(st: GameState, now: number, out: Output): void {
  if (st.phase !== 'hunt' || st.blackout !== null || !st.settings.compass.enabled) {
    if (st.publishedTracked.size > 0 || st.publishedCompass.size > 0) {
      suspendCompass(st, out)
    }
    return
  }

  const targets = selectCompassTargets(st, now)
  const thresholds = st.settings.compass.thresholds
  const arrow = st.settings.compass.arrow
  const readings = new Map<PlayerId, CompassReading>()

  for (const [dennerId, hiderId] of targets) {
    const denner = st.players.get(dennerId)
    const hider = st.players.get(hiderId)
    if (denner?.lastFix == null || hider?.lastFix == null) continue
    let target: LatLng = hider.lastFix
    for (const decoy of st.decoys) {
      if (
        decoy.kind === 'compass' &&
        decoy.hiderId === hiderId &&
        now < decoy.until &&
        decoy.redirectDennerIds.includes(dennerId)
      ) {
        target = decoy.center
        break
      }
    }
    readings.set(dennerId, reading(denner.lastFix, target, thresholds, arrow))
  }

  const tracked = new Map<PlayerId, CompassReading>()
  const bestDenner = new Map<PlayerId, { denner: PlayerState; distance: number }>()
  for (const [dennerId, hiderId] of targets) {
    const denner = st.players.get(dennerId)
    const hider = st.players.get(hiderId)
    if (denner?.lastFix == null || hider?.lastFix == null) continue
    const d = distanceM(denner.lastFix, hider.lastFix)
    const current = bestDenner.get(hiderId)
    if (current === undefined || d < current.distance) {
      bestDenner.set(hiderId, { denner, distance: d })
    }
  }
  for (const [hiderId, best] of bestDenner) {
    const hider = st.players.get(hiderId)
    if (hider?.lastFix == null || best.denner.lastFix == null) continue
    tracked.set(hiderId, reading(hider.lastFix, best.denner.lastFix, thresholds, arrow))
  }

  for (const p of playersInOrder(st)) {
    if (st.publishedTracked.has(p.id) && !tracked.has(p.id)) {
      emit(out, [p.id], { type: 'tracked_end' })
    }
  }
  for (const p of playersInOrder(st)) {
    if (tracked.has(p.id) && !st.publishedTracked.has(p.id)) {
      emit(out, [p.id], { type: 'tracked_start' })
    }
  }

  st.compassTargets = targets
  st.publishedCompass = readings
  st.publishedTracked = tracked
}
