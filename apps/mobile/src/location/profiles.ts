import type { Circle, Fix } from '@den/shared'
import { distanceM } from '@den/shared'
import * as Location from 'expo-location'

import type { PlayerView } from '../net/types'

/**
 * Adaptive GPS profiles (SPEC §9).
 *
 * `high` is a 2.5 s stream at high accuracy; `balanced` is a 9 s stream at
 * balanced accuracy. The background service is only restarted when the
 * profile actually changes, never on every render or view patch.
 */
export type TrackingProfileKey = 'high' | 'balanced'

export type TrackingProfile = {
  key: TrackingProfileKey
  accuracy: Location.LocationAccuracy
  timeInterval: number
  distanceInterval: number
  /**
   * Why this profile was chosen. Exposed for the dev build and for the
   * battery notes; never sent to the server.
   */
  reason:
    | 'manhunt'
    | 'relocating'
    | 'pre_lock'
    | 'near_edge'
    | 'edge_hold'
    | 'locked_stationary'
    | 'moving'
    | 'idle'
}

export const HIGH_PROFILE: TrackingProfile = {
  key: 'high',
  accuracy: Location.Accuracy.High,
  timeInterval: 2_500,
  // No distance filter: Android's fused provider stops delivering when the
  // device has not moved `distanceInterval` metres, which would look like
  // "location off" (30 s without a fix, SPEC §6.4) to a stationary hider.
  // `timeInterval` is the only throttle.
  distanceInterval: 0,
  reason: 'moving',
}

export const BALANCED_PROFILE: TrackingProfile = {
  key: 'balanced',
  accuracy: Location.Accuracy.Balanced,
  timeInterval: 9_000,
  distanceInterval: 0,
  reason: 'locked_stationary',
}

/** How close to a boundary counts as "near" (capped for small circles). */
const MAX_EDGE_MARGIN_M = 30
const MIN_EDGE_MARGIN_M = 10

/**
 * A 20–50 m hide circle is entirely "within 30 m of its edge", so a literal
 * margin would always select high accuracy and defeat the locked profile. The
 * margin therefore scales down with small circles, never above 30 m and never
 * below 10 m. Large boundaries (zone, freeze circle) always use the full 30 m.
 */
function edgeMargin(circle: Circle): number {
  return Math.min(MAX_EDGE_MARGIN_M, Math.max(MIN_EDGE_MARGIN_M, circle.radius / 2))
}

function nearEdge(fix: Fix, circle: Circle): boolean {
  const fromCentre = distanceM(fix, circle.center)
  return Math.abs(fromCentre - circle.radius) <= edgeMargin(circle)
}

function nearAnyBoundary(view: PlayerView, fix: Fix): boolean {
  const me = view.me
  if (view.zone && nearEdge(fix, view.zone)) return true
  if (me.role === 'hider' && me.lock && nearEdge(fix, me.lock)) return true

  if (me.role === 'denner') {
    for (const entry of view.countCircles) {
      if (entry.dennerId === me.id && nearEdge(fix, entry.circle)) return true
    }
    for (const entry of view.freezeCircles) {
      if (entry.dennerId === me.id && nearEdge(fix, entry.circle)) return true
    }
  }
  return false
}

export type ProfileInput = {
  view: PlayerView | null
  fix: Fix | null
  moving: boolean
  now: number
  /** Hysteresis: keep `high` briefly after leaving a boundary. */
  edgeHoldUntil: number
}

/** Chooses the GPS profile for the current game state. Pure and cheap. */
export function profileFor({ view, fix, moving, now, edgeHoldUntil }: ProfileInput): TrackingProfile {
  if (!view || (view.phase !== 'headstart' && view.phase !== 'hunt')) {
    return BALANCED_PROFILE
  }

  const me = view.me
  if (view.settings.mode === 'manhunt') return { ...HIGH_PROFILE, reason: 'manhunt' }
  if (
    me.relocatingUntil !== null &&
    me.relocatingUntil !== undefined &&
    me.relocatingUntil > view.now
  ) {
    return { ...HIGH_PROFILE, reason: 'relocating' }
  }
  if (me.role === 'hider' && !me.lock && view.phase === 'headstart') {
    return { ...HIGH_PROFILE, reason: 'pre_lock' }
  }
  if (fix && nearAnyBoundary(view, fix)) {
    return { ...HIGH_PROFILE, reason: 'near_edge' }
  }
  if (now < edgeHoldUntil) return { ...HIGH_PROFILE, reason: 'edge_hold' }
  if (me.role === 'hider' && me.lock && !moving) {
    return { ...BALANCED_PROFILE, reason: 'locked_stationary' }
  }
  return { ...HIGH_PROFILE, reason: moving ? 'moving' : 'idle' }
}

/** Hysteresis window after a near-boundary profile. */
export const EDGE_HOLD_MS = 20_000
