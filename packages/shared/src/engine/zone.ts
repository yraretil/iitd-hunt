import { circleContainsCircle, isDefinitelyOutside } from '../geo'
import type { Circle } from '../geo'
import type { ZoneStep } from '../zone'
import { buildZoneSchedule } from '../zone'
import { clearFlag, setFlag, usableAccuracy } from './anticheat'
import { clearPublishedBlobs, revealHider, unrevealHider } from './blobs'
import { suspendCompass } from './compass'
import { eliminate } from './elimination'
import { emit, emitAll, logEvent } from './notices'
import { isProtected, playersInOrder } from './state'
import type { GameState, Output, PlayerState } from './types'

/**
 * Builds the shrink schedule at release and tightens the game end to the final
 * shrink plus one interval (capped by the existing time limit).
 */
export function prepareZoneSchedule(st: GameState, at: number): void {
  st.zone = st.settings.playArea
  st.zoneSchedule = []
  st.shrinkIndex = 0
  st.announcedIndex = 0
  st.announcedNextZone = null
  st.blackout = null
  const area = st.settings.playArea
  if (!st.settings.shrink.enabled || area === null) return

  const schedule = buildZoneSchedule(
    area,
    {
      startAt: at,
      phases: st.settings.shrink.phases,
      intervalSec: st.settings.shrink.intervalSec,
      factor: st.settings.shrink.factor,
      minRadius: st.settings.shrink.minRadius,
      announceLeadSec: st.settings.shrink.announceLeadSec,
    },
    st.rng,
  )
  st.zoneSchedule = schedule
  const last = schedule[schedule.length - 1]
  if (last !== undefined) {
    const finalEnd = last.shrinkAt + st.settings.shrink.intervalSec * 1000
    st.endsAt = st.endsAt === null ? finalEnd : Math.min(st.endsAt, finalEnd)
  }
}

function cloneCircle(circle: Circle): Circle {
  return {
    center: { lat: circle.center.lat, lng: circle.center.lng },
    radius: circle.radius,
  }
}

function gameEnded(st: GameState): boolean {
  return st.phase === 'ended'
}

function announceStep(st: GameState, step: ZoneStep, now: number, out: Output): void {
  st.announcedIndex += 1
  st.announcedNextZone = { circle: step.zone, at: step.shrinkAt }
  emitAll(out, {
    type: 'zone_next',
    circle: cloneCircle(step.zone),
    at: step.shrinkAt,
  })
  logEvent(out, now, 'zone_announce', undefined, {
    index: step.index,
    center: step.zone.center,
    radius: step.zone.radius,
    at: step.shrinkAt,
  })
}

function startBlackout(st: GameState, step: ZoneStep, out: Output): void {
  const startAt = step.shrinkAt
  const freezeUntil = startAt + st.settings.shrink.freezeSec * 1000
  const until = startAt + st.settings.shrink.blackoutSec * 1000
  st.blackout = {
    stepIndex: step.index,
    startAt,
    until,
    freezeUntil,
    freezeEnded: freezeUntil <= startAt,
  }
  for (const p of playersInOrder(st)) {
    p.blackoutLocksUsed = 0
    clearFlag(st, p, 'left_freeze_circle', startAt, out)
    if (p.role !== 'denner' || p.status === 'eliminated') continue
    p.frozenUntil = freezeUntil > startAt ? freezeUntil : null
    p.freezeCircle =
      p.lastFix === null
        ? null
        : { center: p.lastFix, radius: st.settings.shrink.freezeRadius }
    p.dwell.freeze = { since: null }
  }
  clearPublishedBlobs(st)
  suspendCompass(st, out)
  logEvent(out, startAt, 'blackout_start', undefined, {
    index: step.index,
    until,
    freezeUntil,
  })
}

function applyShrink(st: GameState, step: ZoneStep, now: number, out: Output): void {
  st.zone = step.zone
  st.announcedNextZone = null
  st.shrinkIndex += 1
  emitAll(out, { type: 'zone_shrink', circle: cloneCircle(step.zone) })
  logEvent(out, now, 'zone_shrink', undefined, {
    index: step.index,
    center: step.zone.center,
    radius: step.zone.radius,
  })
  if (st.mode === 'hide_seek') startBlackout(st, step, out)
}

function endFreeze(st: GameState, now: number, out: Output): void {
  const blackout = st.blackout
  if (blackout === null || blackout.freezeEnded) return
  blackout.freezeEnded = true
  for (const p of playersInOrder(st)) {
    p.frozenUntil = null
    p.freezeCircle = null
    p.dwell.freeze = { since: null }
    clearFlag(st, p, 'left_freeze_circle', now, out)
  }
  logEvent(out, now, 'blackout_freeze_end', undefined, {
    index: blackout.stepIndex,
  })
}

function endBlackout(st: GameState, now: number, out: Output): void {
  const blackout = st.blackout
  if (blackout === null) return
  st.blackout = null
  for (const p of playersInOrder(st)) {
    p.frozenUntil = null
    p.freezeCircle = null
    p.dwell.freeze = { since: null }
    clearFlag(st, p, 'left_freeze_circle', now, out)
  }
  logEvent(out, now, 'blackout_end', undefined, { index: blackout.stepIndex })

  if (st.mode === 'hide_seek' && st.zone !== null) {
    for (const p of playersInOrder(st)) {
      if (p.role !== 'hider' || p.status === 'eliminated') continue
      if (isProtected(p, now)) continue
      const lock = p.lock
      const inside =
        lock !== null &&
        circleContainsCircle(st.zone, { center: lock.center, radius: lock.radius })
      if (!inside) {
        eliminate(st, p.id, 'outside_zone', now, out)
        if (gameEnded(st)) return
      }
    }
  }

  if (st.nextBlobPublishAt === null || st.nextBlobPublishAt > blackout.until) {
    st.nextBlobPublishAt = blackout.until
  }
  if (st.nextCompassPublishAt === null || st.nextCompassPublishAt > blackout.until) {
    st.nextCompassPublishAt = blackout.until
  }
}

/**
 * Processes scheduled zone announcements, shrinks, freeze ends and blackout
 * ends due by `now`, in chronological order. Works across irregular ticks.
 */
export function processZoneEvents(st: GameState, now: number, out: Output): void {
  if (st.phase !== 'hunt') return
  for (let guard = 0; guard < 500; guard += 1) {
    const next = st.zoneSchedule[st.shrinkIndex]
    const canAnnounce =
      next !== undefined &&
      st.announcedIndex === st.shrinkIndex &&
      next.announceAt <= now

    let bestTime = Number.POSITIVE_INFINITY
    let action: 'freeze' | 'announce' | 'shrink' | 'blackout' | null = null
    const consider = (
      time: number | undefined,
      candidate: 'freeze' | 'announce' | 'shrink' | 'blackout',
      rank: number,
    ): void => {
      if (time === undefined || time > now) return
      const currentRank = action === null ? Number.POSITIVE_INFINITY : rankOf(action)
      if (time < bestTime || (time === bestTime && rank < currentRank)) {
        bestTime = time
        action = candidate
      }
    }
    if (st.blackout !== null && !st.blackout.freezeEnded) {
      consider(st.blackout.freezeUntil, 'freeze', 0)
    }
    if (canAnnounce && next !== undefined) consider(next.announceAt, 'announce', 1)
    if (next !== undefined) consider(next.shrinkAt, 'shrink', 2)
    if (st.blackout !== null) consider(st.blackout.until, 'blackout', 3)

    if (action === null) return
    if (action === 'freeze') {
      endFreeze(st, bestTime, out)
    } else if (action === 'announce' && next !== undefined) {
      announceStep(st, next, bestTime, out)
    } else if (action === 'shrink' && next !== undefined) {
      applyShrink(st, next, bestTime, out)
    } else {
      endBlackout(st, bestTime, out)
      if (gameEnded(st)) return
    }
  }
}

function rankOf(action: 'freeze' | 'announce' | 'shrink' | 'blackout'): number {
  if (action === 'freeze') return 0
  if (action === 'announce') return 1
  if (action === 'shrink') return 2
  return 3
}

function tickFreezeFlags(st: GameState, now: number, out: Output): void {
  const blackout = st.blackout
  if (blackout === null || blackout.freezeEnded) return
  for (const p of playersInOrder(st)) {
    if (p.role !== 'denner' || p.status === 'eliminated') continue
    if (p.freezeCircle === null || p.lastFix === null) continue
    if (!usableAccuracy(p, st.settings.antiCheat.maxAccuracyM)) continue
    const outside = isDefinitelyOutside(
      p.lastFix,
      p.accuracy ?? 0,
      p.freezeCircle,
    )
    const result = dwellFor(p, 'freeze', outside, now, st.settings.antiCheat.exitDwellSec * 1000)
    if (result) setFlag(st, p, 'left_freeze_circle', now, out)
    else clearFlag(st, p, 'left_freeze_circle', now, out)
  }
}

function tickManhuntZone(st: GameState, now: number, out: Output): void {
  const zone = st.zone
  if (zone === null || st.mode !== 'manhunt') return
  const graceSec = st.settings.shrink.outsideGraceSec
  for (const p of playersInOrder(st)) {
    if (p.role !== 'hider' || p.status === 'eliminated') continue
    if (isProtected(p, now) || p.lastFix === null) continue
    if (!usableAccuracy(p, st.settings.antiCheat.maxAccuracyM)) continue
    const outside = isDefinitelyOutside(p.lastFix, p.accuracy ?? 0, zone)
    const dwellOutside = dwellFor(
      p,
      'zone',
      outside,
      now,
      st.settings.antiCheat.exitDwellSec * 1000,
    )
    if (!dwellOutside) {
      if (p.outsideWarningUntil !== null) p.outsideWarningUntil = null
      if (p.revealed) {
        unrevealHider(st, p)
        logEvent(out, now, 'zone_reveal_end', p.id)
      }
      continue
    }
    let graceUntil = p.outsideWarningUntil
    if (graceUntil === null) {
      graceUntil = now + graceSec * 1000
      p.outsideWarningUntil = graceUntil
      emit(out, [p.id], { type: 'zone_warning', graceUntil })
      logEvent(out, now, 'zone_warning', p.id, { graceUntil })
    }
    if (now >= graceUntil) {
      if (st.settings.shrink.outsidePenalty === 'eliminate') {
        eliminate(st, p.id, 'outside_zone', now, out)
        if (gameEnded(st)) return
      } else if (!p.revealed) {
        revealHider(st, p, now)
        logEvent(out, now, 'zone_reveal', p.id)
      }
    }
  }
}

/** Dwell updates shared by the freeze and zone rules. */
function dwellFor(
  p: PlayerState,
  key: 'freeze' | 'zone',
  outside: boolean,
  now: number,
  dwellMs: number,
): boolean {
  const state = p.dwell[key]
  if (outside) {
    const since = state.since ?? now
    p.dwell[key] = { since }
    return now - since >= dwellMs
  }
  p.dwell[key] = { since: null }
  return false
}

/** Per-tick zone and freeze checks. */
export function tickZone(st: GameState, now: number, out: Output): void {
  if (st.phase !== 'hunt') return
  tickFreezeFlags(st, now, out)
  tickManhuntZone(st, now, out)
}
