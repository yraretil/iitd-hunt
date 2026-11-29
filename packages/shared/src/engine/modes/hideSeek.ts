import {
  bearingDeg,
  circleContainsCircle,
  destination,
  distanceM,
  isDefinitelyOutside,
  updateDwell,
} from '../../geo'
import type { LatLng } from '../../geo'
import { registerStaticBlob } from '../blobs'
import { eliminate } from '../elimination'
import { emit, logEvent, reject } from '../notices'
import { dennerViewers, isAliveHider, isProtected, playersInOrder } from '../state'
import type { GameModeRules, GameState, Output, PlayerState } from '../types'
import { PROXIMITY_REARM_M } from '../types'

function blobCircle(st: GameState, p: PlayerState) {
  return p.lock === null
    ? null
    : { center: p.lock.blobCenter, radius: st.settings.blobRadius }
}

function anyDennerWithin(st: GameState, center: { lat: number; lng: number }, radius: number): boolean {
  for (const d of st.players.values()) {
    if (d.role !== 'denner' || d.status === 'eliminated' || d.lastFix === null) continue
    if (distanceM(d.lastFix, center) <= radius) return true
  }
  return false
}

function proximityLevel(st: GameState, p: PlayerState): 0 | 1 | 2 {
  if (p.lock === null) return 0
  let level: 0 | 1 | 2 = 0
  for (const d of st.players.values()) {
    if (d.role !== 'denner' || d.status === 'eliminated' || d.lastFix === null) continue
    if (distanceM(d.lastFix, p.lock.center) <= st.settings.hideRadius) return 2
    if (distanceM(d.lastFix, p.lock.blobCenter) <= st.settings.blobRadius) level = 1
  }
  return level
}

function updateProximity(st: GameState, p: PlayerState, now: number, out: Output): void {
  if (
    st.phase !== 'hunt' ||
    p.role !== 'hider' ||
    p.status === 'eliminated' ||
    isProtected(p, now) ||
    p.lock === null
  ) {
    p.proximityLevel = 0
    return
  }
  const level = proximityLevel(st, p)
  if (level > p.proximityLevel) {
    p.proximityLevel = level
    emit(out, [p.id], {
      type: 'denner_near',
      level: level === 2 ? 'circle' : 'blob',
    })
  }
  if (p.proximityLevel === 2 && !anyDennerWithin(st, p.lock.center, st.settings.hideRadius + PROXIMITY_REARM_M)) {
    p.proximityLevel = 1
  }
  if (
    p.proximityLevel >= 1 &&
    !anyDennerWithin(st, p.lock.blobCenter, st.settings.blobRadius + PROXIMITY_REARM_M)
  ) {
    p.proximityLevel = 0
  }
}

function checkHideCircleExit(
  st: GameState,
  p: PlayerState,
  now: number,
  out: Output,
): void {
  if (
    st.phase !== 'hunt' ||
    p.role !== 'hider' ||
    p.status === 'eliminated' ||
    isProtected(p, now) ||
    st.blackout !== null ||
    p.lock === null ||
    p.lastFix === null
  ) {
    return
  }
  const outside = isDefinitelyOutside(p.lastFix, p.accuracy ?? 0, {
    center: p.lock.center,
    radius: p.lock.radius,
  })
  const result = updateDwell(
    p.dwell.hide,
    outside,
    p.accuracy ?? Number.POSITIVE_INFINITY,
    now,
    st.settings.antiCheat.exitDwellSec * 1000,
    st.settings.antiCheat.maxAccuracyM,
  )
  p.dwell.hide = result.state
  if (result.outside) eliminate(st, p.id, 'outside_hide_circle', now, out)
}

/**
 * Auto-lock uses the current position when the hide circle fits. Otherwise the
 * lock centre moves radially inward to the nearest point whose hide circle is
 * fully inside the zone. A zone smaller than the hide circle cannot fit one at
 * all; its centre is the least-bad fallback (and later blackout checks will
 * eliminate the hider as usual).
 */
function fitAutoLockCenter(
  st: GameState,
  center: LatLng,
): { center: LatLng; clamped: boolean } {
  const zone = st.zone ?? st.settings.playArea
  const radius = st.settings.hideRadius
  if (zone === null) return { center, clamped: false }
  const hide = { center, radius }
  if (circleContainsCircle(zone, hide)) return { center, clamped: false }
  const maxDistance = Math.max(0, zone.radius - radius)
  const away = distanceM(zone.center, center)
  if (away <= maxDistance) return { center, clamped: false }
  if (away === 0) return { center: zone.center, clamped: true }
  return {
    center: destination(zone.center, bearingDeg(zone.center, center), maxDistance),
    clamped: true,
  }
}

function autoLock(st: GameState, p: PlayerState, now: number, out: Output): void {
  if (p.lastFix === null) return
  if (p.lock !== null) {
    p.autoLockPending = false
    return
  }
  p.autoLockPending = false
  const fitted = fitAutoLockCenter(st, p.lastFix)
  const { blobId, blobCenter } = registerStaticBlob(st, fitted.center)
  p.lock = {
    center: fitted.center,
    radius: st.settings.hideRadius,
    blobId,
    blobCenter,
  }
  logEvent(out, now, 'lock', p.id, {
    center: fitted.center,
    radius: st.settings.hideRadius,
    blobId,
    blobCenter,
    auto: true,
    ...(fitted.clamped ? { clamped: true } : {}),
  })
}

/** Auto-locks every unlocked, unprotected hider, e.g. when headstart ends. */
export function autoLockUnlockedHiders(st: GameState, now: number, out: Output): void {
  for (const p of playersInOrder(st)) {
    if (p.role !== 'hider' || p.status === 'eliminated') continue
    if (isProtected(p, now)) continue
    if (p.lock === null && p.lastFix === null) p.autoLockPending = true
    autoLock(st, p, now, out)
  }
}

function handleLock(st: GameState, p: PlayerState, now: number, out: Output): boolean {
  if (p.role !== 'hider' || p.status === 'eliminated') {
    reject(out, p.id, 'wrong_role')
    return true
  }
  if (st.phase === 'lobby' || st.phase === 'ended') {
    reject(out, p.id, 'wrong_phase')
    return true
  }
  if (p.status !== 'active') {
    reject(out, p.id, 'already_pending')
    return true
  }
  const relocating = p.relocatingUntil !== null && now < p.relocatingUntil
  const blackout = st.blackout !== null
  const protecting = isProtected(p, now)
  if (st.phase === 'hunt' && !relocating && !blackout && !protecting) {
    reject(out, p.id, 'lock_not_allowed')
    return true
  }
  if (blackout && p.blackoutLocksUsed >= 1) {
    reject(out, p.id, 'already_locked')
    return true
  }
  if (p.lastFix === null) {
    reject(out, p.id, 'no_location')
    return true
  }
  const zone = st.zone ?? st.settings.playArea
  if (zone === null) {
    reject(out, p.id, 'no_zone')
    return true
  }
  const hide = { center: p.lastFix, radius: st.settings.hideRadius }
  if (!circleContainsCircle(zone, hide)) {
    reject(out, p.id, 'not_in_zone')
    return true
  }

  const { blobId, blobCenter } = registerStaticBlob(st, p.lastFix)
  p.lock = {
    center: p.lastFix,
    radius: st.settings.hideRadius,
    blobId,
    blobCenter,
  }
  p.relocatingUntil = null
  p.autoLockPending = false
  if (blackout) p.blackoutLocksUsed += 1
  logEvent(out, now, 'lock', p.id, {
    center: p.lastFix,
    radius: st.settings.hideRadius,
    blobId,
    blobCenter,
  })
  return true
}

function dennerInsideBlob(st: GameState, p: PlayerState): boolean {
  const circle = blobCircle(st, p)
  if (circle === null) return false
  for (const d of st.players.values()) {
    if (d.role !== 'denner' || d.status === 'eliminated' || d.lastFix === null) continue
    if (distanceM(d.lastFix, circle.center) <= circle.radius) return true
  }
  return false
}

function handleRelocate(st: GameState, p: PlayerState, now: number, out: Output): boolean {
  if (p.role !== 'hider' || p.status === 'eliminated') {
    reject(out, p.id, 'wrong_role')
    return true
  }
  if (st.phase !== 'hunt' || st.blackout !== null) {
    reject(out, p.id, 'wrong_phase')
    return true
  }
  if (p.status !== 'active') {
    reject(out, p.id, 'already_pending')
    return true
  }
  if (isProtected(p, now)) {
    reject(out, p.id, 'protected')
    return true
  }
  if (p.relocatingUntil !== null) {
    reject(out, p.id, 'already_relocating')
    return true
  }
  if (p.relocationsLeft <= 0) {
    reject(out, p.id, 'no_relocations')
    return true
  }
  if (p.lock === null) {
    reject(out, p.id, 'not_locked')
    return true
  }
  if (dennerInsideBlob(st, p)) {
    reject(out, p.id, 'denner_in_blob')
    return true
  }

  const oldCenter = p.lock.center
  const oldBlobId = p.lock.blobId
  p.relocationsLeft -= 1
  p.relocatingUntil = now + st.settings.relocationWindowSec * 1000
  p.lock = null
  st.publishedBlobs.delete(oldBlobId)
  const viewers = dennerViewers(st)
  if (viewers.length > 0) emit(out, viewers, { type: 'hider_relocating', name: p.name })
  logEvent(out, now, 'relocate', p.id, { from: oldCenter })
  return true
}

function tickRelocations(st: GameState, now: number, out: Output): void {
  for (const p of playersInOrder(st)) {
    if (p.role !== 'hider' || p.status === 'eliminated') continue
    if (p.relocatingUntil !== null && now >= p.relocatingUntil) {
      if (p.lock !== null) {
        p.relocatingUntil = null
        continue
      }
      p.relocatingUntil = null
      emit(out, [p.id], { type: 'relocation_expired', name: p.name })
      logEvent(out, now, 'relocation_expired', p.id)
      eliminate(st, p.id, 'relocation_expired', now, out)
      if (st.phase === 'ended') return
    }
    if (p.protectedUntil !== null && now >= p.protectedUntil) {
      p.protectedUntil = null
      if (p.lock === null && p.lastFix === null) p.autoLockPending = true
      autoLock(st, p, now, out)
    }
  }
}

function tickAll(st: GameState, now: number, out: Output): void {
  for (const p of playersInOrder(st)) {
    if (!isAliveHider(p)) continue
    checkHideCircleExit(st, p, now, out)
    updateProximity(st, p, now, out)
  }
}

/** Hide-and-seek: stationary locks, hide-circle exits, relocations, proximity. */
export const hideSeekMode: GameModeRules = {
  id: 'hide_seek',
  onStart(st) {
    for (const p of playersInOrder(st)) {
      if (p.role !== 'hider') continue
      p.relocationsLeft = st.settings.shrink.enabled ? 0 : st.settings.relocations
      p.decoysLeft = st.settings.decoys
      p.lock = null
      p.autoLockPending = false
    }
  },
  onLocation(st, player, _fix, now, out) {
    if (
      st.phase === 'hunt' &&
      player.role === 'hider' &&
      player.autoLockPending &&
      player.lock === null &&
      st.blackout === null &&
      !isProtected(player, now)
    ) {
      autoLock(st, player, now, out)
    }
    checkHideCircleExit(st, player, now, out)
  },
  onIntent(st, player, intent, now, out): boolean {
    if (intent.kind === 'lock') return handleLock(st, player, now, out)
    if (intent.kind === 'relocate') return handleRelocate(st, player, now, out)
    return false
  },
  onTick(st, now, out) {
    tickRelocations(st, now, out)
    tickAll(st, now, out)
  },
  projectExtras() {
    return {}
  },
}
