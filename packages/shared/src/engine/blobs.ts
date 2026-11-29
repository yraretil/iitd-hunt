import { initDrift, staticBlobCenter, stepDrift } from '../fuzz'
import { offsetM } from '../geo'
import type { LatLng, Circle } from '../geo'
import { logEvent } from './notices'
import { isProtected, opaqueId, playersInOrder } from './state'
import type { GameState, Output, PlayerState } from './types'
import { MANHUNT_OFFSET_FACTOR } from './types'

/** Creates the fuzzed blob for a new hide circle. Consumes RNG once per lock. */
export function registerStaticBlob(
  st: GameState,
  lockCenter: LatLng,
): { blobId: string; blobCenter: LatLng } {
  const blobCenter = staticBlobCenter(
    lockCenter,
    st.settings.blobRadius,
    st.settings.hideRadius,
    st.rng,
  )
  return { blobId: opaqueId(st), blobCenter }
}

/** Makes sure a manhunt hider has a stable blob id and drift state. */
export function ensureManhuntBlob(st: GameState, p: PlayerState, now: number): void {
  if (p.blobId === null) p.blobId = opaqueId(st)
  if (p.drift === null) {
    p.drift = initDrift(MANHUNT_OFFSET_FACTOR * st.settings.blobRadius, st.rng)
    p.driftAt = now
  } else if (p.driftAt === null) {
    p.driftAt = now
  }
}

function advanceDrift(st: GameState, p: PlayerState, now: number): void {
  ensureManhuntBlob(st, p, now)
  if (p.drift === null) return
  const last = p.driftAt ?? now
  const dtSec = Math.max(0, (now - last) / 1000)
  if (dtSec > 0) {
    p.drift = stepDrift(
      p.drift,
      dtSec,
      MANHUNT_OFFSET_FACTOR * st.settings.blobRadius,
      st.rng,
    )
  }
  p.driftAt = now
}

/** Drops all published blob centres, e.g. when a blackout starts. */
export function clearPublishedBlobs(st: GameState): void {
  st.publishedBlobs.clear()
}

function manhuntCircle(st: GameState, p: PlayerState, now: number): Circle | null {
  if (p.lastFix === null) return null
  advanceDrift(st, p, now)
  if (p.drift === null) return null
  const center = offsetM(p.lastFix, p.drift.x, p.drift.y)
  return { center, radius: st.settings.blobRadius }
}

/**
 * Rebuilds the published blob list at a cadence boundary. Published centres
 * are stored; `project` never recomputes them from a real position. Hider
 * identity is kept only as an internal field and stripped by projection.
 */
export function publishBlobs(st: GameState, now: number, out?: Output): void {
  const next = new Map<string, { id: string; circle: Circle; hiderId: string }>()
  const manhuntSnapshots: Array<{
    id: string
    hiderId: string
    lat: number
    lng: number
    radius: number
  }> = []

  for (const p of playersInOrder(st)) {
    if (p.role !== 'hider' || p.status === 'eliminated') continue
    const protectedNow = isProtected(p, now)

    if (st.mode === 'hide_seek') {
      if (!protectedNow && p.relocatingUntil === null && p.lock !== null && p.lastFix !== null) {
        next.set(p.lock.blobId, {
          id: p.lock.blobId,
          circle: { center: p.lock.blobCenter, radius: st.settings.blobRadius },
          hiderId: p.id,
        })
      }
    } else if (!protectedNow) {
      ensureManhuntBlob(st, p, now)
      const circle = manhuntCircle(st, p, now)
      const visible = st.settings.tracking === 'live_blob' || p.revealed
      const blobId = p.blobId
      if (circle !== null && visible && blobId !== null) {
        next.set(blobId, { id: blobId, circle, hiderId: p.id })
        manhuntSnapshots.push({
          id: blobId,
          hiderId: p.id,
          lat: circle.center.lat,
          lng: circle.center.lng,
          radius: circle.radius,
        })
      }
    }
  }

  for (const decoy of st.decoys) {
    if (decoy.kind !== 'blob' || now >= decoy.until) continue
    const owner = st.players.get(decoy.hiderId)
    if (owner === undefined || owner.role !== 'hider' || owner.status === 'eliminated') {
      continue
    }
    next.set(decoy.id, {
      id: decoy.id,
      circle: { center: decoy.center, radius: decoy.radius },
      hiderId: decoy.hiderId,
    })
  }

  st.publishedBlobs = next

  // H&S blobs are static and already live in the lock event's `blobCenter`.
  // Manhunt needs cadence snapshots: recomputing them at replay time would
  // diverge from the drift RNG and show denners a blob they never saw.
  if (out !== undefined && st.mode === 'manhunt') {
    logEvent(out, now, 'blob_update', undefined, { blobs: manhuntSnapshots })
  }
}

/** Publishes a revealed hider's blob immediately, even in hot/cold mode. */
export function revealHider(st: GameState, p: PlayerState, now: number): void {
  if (p.lastFix === null) return
  p.revealed = true
  ensureManhuntBlob(st, p, now)
  advanceDrift(st, p, now)
  if (p.drift === null || p.blobId === null) return
  st.publishedBlobs.set(p.blobId, {
    id: p.blobId,
    circle: {
      center: offsetM(p.lastFix, p.drift.x, p.drift.y),
      radius: st.settings.blobRadius,
    },
    hiderId: p.id,
  })
}

/** Clears a zone reveal; in hot/cold mode the blob leaves the map too. */
export function unrevealHider(st: GameState, p: PlayerState): void {
  p.revealed = false
  if (st.settings.tracking === 'hot_cold') {
    for (const [id, blob] of st.publishedBlobs) {
      if (blob.hiderId === p.id) st.publishedBlobs.delete(id)
    }
  }
}
