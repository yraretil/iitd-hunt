import { emit, logEvent } from './notices'
import { checkWin } from './win'
import type { GameState, PlayerState, Output } from './types'
import type { PlayerId } from '../protocol'

/**
 * Drops every in-play resource a player holds: lock, relocation, protection,
 * decoys, published blobs and compass/zone targeting. Flags are deliberately
 * kept so a cheat record remains visible after elimination.
 */
export function stripInPlayResources(st: GameState, p: PlayerState, out?: Output): void {
  p.lock = null
  p.autoLockPending = false
  p.relocatingUntil = null
  p.protectedUntil = null
  p.pendingTag = null
  p.countCircle = null
  p.countCircleAccuracy = null
  p.countCircleAnchored = false
  p.frozenUntil = null
  p.freezeCircle = null
  p.blackoutLocksUsed = 0
  p.outsideWarningUntil = null
  p.revealed = false
  p.proximityLevel = 0
  p.countOutsideReported = false
  p.lowAccuracySince = null
  p.locationLost = null
  p.moveWindow = []
  p.flags.delete('left_count_circle')
  p.flags.delete('left_freeze_circle')
  p.dwell.hide = { since: null }
  p.dwell.zone = { since: null }
  p.dwell.count = { since: null }
  p.dwell.freeze = { since: null }

  for (const decoy of st.decoys) {
    if (decoy.hiderId === p.id) st.publishedBlobs.delete(decoy.id)
  }
  st.decoys = st.decoys.filter((decoy) => decoy.hiderId !== p.id)

  for (const [blobId, blob] of st.publishedBlobs) {
    if (blob.hiderId === p.id) st.publishedBlobs.delete(blobId)
  }
  st.publishedCompass.delete(p.id)
  const wasTracked = st.publishedTracked.delete(p.id)
  if (wasTracked && out !== undefined) emit(out, [p.id], { type: 'tracked_end' })
  st.compassTargets.delete(p.id)
  for (const [dennerId, targetId] of st.compassTargets) {
    if (targetId === p.id) st.compassTargets.delete(dennerId)
  }
  for (const [tagId, tag] of st.tags) {
    if (tag.hiderId === p.id && tag.status !== 'confirmed') {
      st.tags.set(tagId, { ...tag, status: 'void' })
    }
  }
}

/**
 * Eliminates a player (not a successful tag, which has its own caught/zombie
 * handling). The player becomes a spectator and a `eliminated` notice goes to
 * them; the rest of the game learns through `hidersLeft` and any public flag.
 */
export function eliminate(
  st: GameState,
  playerId: PlayerId,
  reason: string,
  now: number,
  out: Output,
): boolean {
  const p = st.players.get(playerId)
  if (p === undefined || p.status === 'eliminated') return false

  stripInPlayResources(st, p, out)
  p.role = 'spectator'
  p.status = 'eliminated'
  emit(out, [p.id], { type: 'eliminated', reason })
  logEvent(out, now, 'eliminate', p.id, { reason })
  checkWin(st, now, out)
  return true
}
