import { tickAntiCheat } from './anticheat'
import { publishBlobs } from './blobs'
import { publishCompass } from './compass'
import { sweepDecoys } from './decoys'
import { headstartDeadline, release, updateCountPause } from './lifecycle'
import { modeRulesFor } from './modes'
import { autoConfirmTags } from './tagging'
import { checkWin } from './win'
import { processZoneEvents, tickZone } from './zone'
import type { GameState, Output } from './types'

/**
 * Advances every timer-driven rule up to `now`. Calling it more than once for
 * the same instant is a no-op, so `step` can advance before handling an input
 * without racing a 1 Hz `tick`.
 */
function gameEnded(st: GameState): boolean {
  return st.phase === 'ended'
}

function publishDue(st: GameState, time: number, out: Output): void {
  if (st.phase !== 'hunt' || st.blackout !== null) return
  if (st.nextBlobPublishAt === null || time >= st.nextBlobPublishAt) {
    publishBlobs(st, time, out)
    st.nextBlobPublishAt = time + st.settings.blobUpdateSec * 1000
  }
  if (st.nextCompassPublishAt === null || time >= st.nextCompassPublishAt) {
    publishCompass(st, time, out)
    st.nextCompassPublishAt = time + st.settings.compass.updateSec * 1000
  }
}

export function advance(
  st: GameState,
  now: number,
  out: Output,
  publishCadence: boolean,
): void {
  if (st.phase === 'lobby' || st.phase === 'ended') {
    st.now = Math.max(st.now, now)
    return
  }
  if (now < st.now) return
  if (now === st.now) {
    if (publishCadence) publishDue(st, now, out)
    return
  }

  const time = st.endsAt !== null ? Math.min(now, st.endsAt) : now
  if (time < st.now) {
    checkWin(st, st.now, out)
    st.now = now
    return
  }

  if (st.phase === 'headstart') {
    updateCountPause(st, time, out)
    const deadline = headstartDeadline(st, time)
    if (deadline !== null && time >= deadline) release(st, deadline, out)
  }

  if (st.phase === 'hunt') {
    processZoneEvents(st, time, out)
    if (!gameEnded(st)) autoConfirmTags(st, time, out)
    if (!gameEnded(st)) modeRulesFor(st.mode).onTick(st, time, out)
    if (!gameEnded(st)) tickZone(st, time, out)
    if (!gameEnded(st)) sweepDecoys(st, time, out)
  } else if (st.phase === 'headstart') {
    modeRulesFor(st.mode).onTick(st, time, out)
  }

  if (!gameEnded(st)) tickAntiCheat(st, time, out)
  if (!gameEnded(st) && st.phase === 'headstart') {
    updateCountPause(st, time, out)
  }

  if (publishCadence) publishDue(st, time, out)

  if (!gameEnded(st)) checkWin(st, time, out)
  st.now = Math.max(st.now, now)
}
