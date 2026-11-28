import { distanceM, randomPointInDisc } from '../geo'
import type { LatLng } from '../geo'
import { selectCompassTargets } from './compass'
import { logEvent, reject } from './notices'
import { isProtected, opaqueId } from './state'
import type { DecoyKind, GameState, Output, PlayerState } from './types'

/**
 * Picks a decoy point `decoyMinM`..`decoyMaxM` from the hider, inside the zone.
 * Falls back to the zone centre in a zone too small for the annulus.
 */
function pickDecoyCenter(st: GameState, origin: LatLng): LatLng | null {
  const zone = st.zone ?? st.settings.playArea
  if (zone === null) return null
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const point = randomPointInDisc(
      origin,
      st.settings.decoyMaxM,
      st.rng,
      st.settings.decoyMinM,
    )
    if (distanceM(point, zone.center) <= zone.radius) return point
  }
  return zone.center
}

/** Deploys one decoy. Returns false (with a rejection) when not allowed. */
export function handleDecoy(
  st: GameState,
  player: PlayerState,
  now: number,
  out: Output,
): boolean {
  if (player.role !== 'hider' || player.status === 'eliminated') {
    reject(out, player.id, 'wrong_role')
    return true
  }
  if (st.phase !== 'hunt') {
    reject(out, player.id, 'wrong_phase')
    return true
  }
  if (player.status !== 'active') {
    reject(out, player.id, 'already_pending')
    return true
  }
  if (isProtected(player, now)) {
    reject(out, player.id, 'protected')
    return true
  }
  if (player.decoysLeft <= 0) {
    reject(out, player.id, 'no_decoys')
    return true
  }
  if (player.lastFix === null) {
    reject(out, player.id, 'no_location')
    return true
  }

  const center = pickDecoyCenter(st, player.lastFix)
  if (center === null) {
    reject(out, player.id, 'no_space')
    return true
  }

  const kind: DecoyKind =
    st.mode === 'manhunt' && st.settings.tracking === 'hot_cold' ? 'compass' : 'blob'
  const until =
    now +
    (kind === 'compass' ? st.settings.decoyCompassSec : st.settings.decoyDurationSec) * 1000
  const redirectDennerIds: string[] = []
  if (kind === 'compass') {
    for (const [dennerId, targetId] of selectCompassTargets(st, now)) {
      if (targetId === player.id) redirectDennerIds.push(dennerId)
    }
  }

  const decoy = {
    id: opaqueId(st),
    hiderId: player.id,
    kind,
    center,
    radius: st.settings.blobRadius,
    createdAt: now,
    until,
    redirectDennerIds,
  }
  player.decoysLeft -= 1
  st.decoys.push(decoy)
  logEvent(out, now, 'decoy', player.id, {
    decoyId: decoy.id,
    kind,
    center,
    until,
  })
  return true
}

/** Removes expired decoys and their published blobs. */
export function sweepDecoys(st: GameState, now: number, out: Output): void {
  const kept: typeof st.decoys = []
  for (const decoy of st.decoys) {
    if (now >= decoy.until) {
      st.publishedBlobs.delete(decoy.id)
      logEvent(out, now, 'decoy_expired', decoy.hiderId, { decoyId: decoy.id })
    } else {
      kept.push(decoy)
    }
  }
  st.decoys = kept
}
