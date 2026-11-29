import { isDefinitelyOutside, updateDwell } from '../geo'
import { clearFlag, setFlag, usableAccuracy } from './anticheat'
import { ensureManhuntBlob } from './blobs'
import { modeRulesFor } from './modes'
import { autoLockUnlockedHiders } from './modes/hideSeek'
import { emit, emitAll, logEvent, reject } from './notices'
import { getPlayer, newPlayer, playersInOrder } from './state'
import { checkWin } from './win'
import { prepareZoneSchedule } from './zone'
import type { GameState, Output } from './types'
import type { PlayerId } from '../protocol'

/** Defer the first live cadence to the next engine call after release. */
const FIRST_CADENCE_DELAY_MS = 1

/** Current headstart deadline including accumulated and in-progress pauses. */
export function headstartDeadline(st: GameState, now: number): number | null {
  if (st.headstartBaseEnd === null) return null
  let end = st.headstartBaseEnd + st.pausedMs
  if (st.paused && st.pauseStartedAt !== null) {
    end += Math.max(0, now - st.pauseStartedAt)
  }
  return end
}

/**
 * Recomputes the count-circle pause. A denner counts as outside only after
 * `exitDwellSec` definitely outside; any such denner pauses the headstart.
 */
export function updateCountPause(st: GameState, now: number, out: Output): void {
  if (st.phase !== 'headstart') return
  let anyOutside = false
  let pauseFrom: number | null = null
  for (const p of playersInOrder(st)) {
    if (p.role !== 'denner' || p.status === 'eliminated') continue
    if (p.countCircle === null) continue
    if (p.lastFix === null || !usableAccuracy(p, st.settings.antiCheat.maxAccuracyM)) {
      if (p.countOutsideReported) anyOutside = true
      continue
    }
    const outside = isDefinitelyOutside(p.lastFix, p.accuracy ?? 0, p.countCircle)
    const result = updateDwell(
      p.dwell.count,
      outside,
      p.accuracy ?? 0,
      now,
      st.settings.antiCheat.exitDwellSec * 1000,
      st.settings.antiCheat.maxAccuracyM,
    )
    p.dwell.count = result.state
    if (result.outside) {
      anyOutside = true
      const threshold =
        (result.state.since ?? now) + st.settings.antiCheat.exitDwellSec * 1000
      if (pauseFrom === null || threshold < pauseFrom) pauseFrom = threshold
      if (!p.countOutsideReported) {
        p.countOutsideReported = true
        setFlag(st, p, 'left_count_circle', now, out)
        emitAll(out, { type: 'count_circle_left', name: p.name })
        logEvent(out, now, 'count_circle_left', p.id)
      }
    } else if (p.countOutsideReported) {
      p.countOutsideReported = false
      clearFlag(st, p, 'left_count_circle', now, out)
      emitAll(out, { type: 'count_circle_back', name: p.name })
      logEvent(out, now, 'count_circle_back', p.id)
    }
  }

  if (anyOutside && !st.paused) {
    st.paused = true
    st.pauseStartedAt = Math.min(now, pauseFrom ?? now)
  } else if (!anyOutside && st.paused) {
    st.paused = false
    if (st.pauseStartedAt !== null) st.pausedMs += Math.max(0, now - st.pauseStartedAt)
    st.pauseStartedAt = null
  }
}

/** Moves a started game from headstart to hunt at the exact deadline. */
export function release(st: GameState, at: number, out: Output): void {
  if (st.phase !== 'headstart') return
  st.phase = 'hunt'
  st.huntStartedAt = at
  st.paused = false
  if (st.pauseStartedAt !== null) {
    st.pausedMs += Math.max(0, at - st.pauseStartedAt)
    st.pauseStartedAt = null
  }
  for (const p of playersInOrder(st)) {
    p.countCircle = null
    p.dwell.count = { since: null }
    p.countOutsideReported = false
    clearFlag(st, p, 'left_count_circle', at, out)
  }

  prepareZoneSchedule(st, at)
  emitAll(out, { type: 'phase_change', phase: 'hunt', endsAt: st.endsAt })
  logEvent(out, at, 'phase_change', undefined, { phase: 'hunt' })
  if (st.mode === 'hide_seek') autoLockUnlockedHiders(st, at, out)
  st.nextBlobPublishAt =
    st.mode === 'hide_seek' ? at : at + FIRST_CADENCE_DELAY_MS
  st.nextCompassPublishAt = at + FIRST_CADENCE_DELAY_MS
  checkWin(st, at, out)
}

/** Starts the game and assigns the denners chosen by the server. */
export function startGame(
  st: GameState,
  params: { dennerIds: PlayerId[] },
  now: number,
): Output {
  const out: Output = { notices: [], log: [] }
  if (st.phase !== 'lobby') {
    reject(out, st.hostId, 'wrong_phase')
    return out
  }
  const area = st.settings.playArea
  if (area === null) {
    reject(out, st.hostId, 'no_play_area')
    return out
  }
  const dennerIds = new Set<PlayerId>()
  for (const id of params.dennerIds) {
    if (!st.players.has(id)) {
      reject(out, st.hostId, 'no_such_player')
      return out
    }
    dennerIds.add(id)
  }
  if (dennerIds.size === 0) {
    reject(out, st.hostId, 'no_denners')
    return out
  }
  if (dennerIds.size >= st.players.size) {
    reject(out, st.hostId, 'no_hiders')
    return out
  }

  st.tags.clear()
  st.decoys = []
  st.publishedBlobs.clear()
  st.publishedCompass.clear()
  st.publishedTracked.clear()
  st.compassTargets.clear()
  st.startedAt = now
  st.endsAt = now + st.settings.timeLimitSec * 1000
  st.pausedMs = 0
  st.paused = false
  st.pauseStartedAt = null
  st.headstartBaseEnd = now + st.settings.headstartSec * 1000
  st.zone = area

  for (const p of playersInOrder(st)) {
    p.status = 'active'
    p.role = dennerIds.has(p.id) ? 'denner' : 'hider'
    p.flags.clear()
    p.lock = null
    p.autoLockPending = false
    p.relocationsLeft = 0
    p.relocatingUntil = null
    p.decoysLeft = 0
    p.pendingTag = null
    p.tagCooldownUntil = null
    p.protectedUntil = null
    p.frozenUntil = null
    p.freezeCircle = null
    p.blackoutLocksUsed = 0
    p.outsideWarningUntil = null
    p.revealed = false
    p.speedSince = null
    p.lowAccuracySince = null
    p.moveWindow = []
    p.locationLost = null
    p.countOutsideReported = false
    p.proximityLevel = 0
    p.dwell = {
      hide: { since: null },
      zone: { since: null },
      count: { since: null },
      freeze: { since: null },
    }
    p.countCircle =
      p.role === 'denner'
        ? {
            center: p.lastFix ?? area.center,
            radius: st.settings.countCircleRadius,
          }
        : null
  }

  const mode = modeRulesFor(st.mode)
  mode.onStart(st, now, out)
  logEvent(out, now, 'game_start', undefined, {
    dennerIds: [...dennerIds],
    mode: st.mode,
  })

  if (st.settings.headstartSec <= 0) {
    st.phase = 'headstart'
    release(st, now, out)
  } else {
    st.phase = 'headstart'
    emitAll(out, {
      type: 'phase_change',
      phase: 'headstart',
      endsAt: headstartDeadline(st, now),
    })
    logEvent(out, now, 'phase_change', undefined, { phase: 'headstart' })
  }
  st.now = Math.max(st.now, now)
  return out
}

/** Adds a lobby player or an allowed late joiner. */
export function addPlayer(
  st: GameState,
  info: { id: PlayerId; name: string },
  now: number,
): Output {
  const out: Output = { notices: [], log: [] }
  if (st.players.has(info.id)) {
    reject(out, info.id, 'already_joined')
    return out
  }
  if (st.players.size >= st.settings.maxPlayers) {
    reject(out, info.id, 'full')
    return out
  }
  if (st.phase === 'ended') {
    reject(out, info.id, 'wrong_phase')
    return out
  }
  st.usedIds.add(info.id)
  if (st.phase === 'lobby') {
    st.players.set(info.id, newPlayer(info.id, info.name, now))
    st.order.push(info.id)
    logEvent(out, now, 'player_join', info.id)
    return out
  }
  if (!st.settings.lateJoin.enabled) {
    reject(out, info.id, 'late_join_closed')
    return out
  }

  const role = st.settings.lateJoin.as
  const p = newPlayer(info.id, info.name, now, role)
  if (role === 'hider') {
    p.protectedUntil = now + st.settings.lateJoin.protectSec * 1000
    p.decoysLeft = st.settings.decoys
    p.relocationsLeft =
      st.mode === 'hide_seek' && !st.settings.shrink.enabled
        ? st.settings.relocations
        : 0
    if (st.mode === 'manhunt') ensureManhuntBlob(st, p, now)
  } else {
    p.relocationsLeft = 0
    p.decoysLeft = 0
  }
  st.players.set(info.id, p)
  st.order.push(info.id)
  logEvent(out, now, 'player_join', info.id, { late: true, role })
  return out
}

function transferHost(st: GameState): void {
  if (st.players.has(st.hostId)) return
  const next = st.order.find((id) => st.players.has(id))
  st.hostId = next ?? ''
}

/** Shared leave/kick implementation. */
export function removePlayerInternal(
  st: GameState,
  playerId: PlayerId,
  now: number,
  out: Output,
  kicked: boolean,
): void {
  const p = getPlayer(st, playerId)
  if (p === undefined) {
    reject(out, playerId, 'no_such_player')
    return
  }

  st.players.delete(playerId)
  st.order = st.order.filter((id) => id !== playerId)
  st.decoys = st.decoys.filter((d) => d.hiderId !== playerId)
  for (const [blobId, blob] of st.publishedBlobs) {
    if (blob.hiderId === playerId) st.publishedBlobs.delete(blobId)
  }
  st.publishedCompass.delete(playerId)
  st.publishedTracked.delete(playerId)
  st.compassTargets.delete(playerId)
  for (const [dennerId, targetId] of st.compassTargets) {
    if (targetId === playerId) st.compassTargets.delete(dennerId)
  }
  for (const [tagId, tag] of st.tags) {
    if (tag.hiderId !== playerId && tag.dennerId !== playerId) continue
    if (tag.status === 'confirmed') continue
    st.tags.set(tagId, { ...tag, status: 'void' })
    const target = st.players.get(tag.hiderId)
    if (target?.pendingTag?.tagId === tagId) {
      target.pendingTag = null
      if (target.status === 'pending_tag') target.status = 'active'
    }
  }
  transferHost(st)
  if (st.phase === 'headstart') updateCountPause(st, now, out)
  logEvent(out, now, 'player_remove', playerId, { kicked })
  checkWin(st, now, out)
}

/** Removes a player who left the game. */
export function removePlayer(st: GameState, playerId: PlayerId, now: number): Output {
  const out: Output = { notices: [], log: [] }
  removePlayerInternal(st, playerId, now, out, false)
  return out
}
