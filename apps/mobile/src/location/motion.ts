import type { Fix } from '@den/shared'
import { distanceM } from '@den/shared'

import { useLocationStore } from './store'

/**
 * Coarse movement estimate for the adaptive GPS profile.
 *
 * GPS `speed` is unreliable indoors and sometimes null, so displacement over a
 * rolling window is the fallback. The estimate only decides between two
 * battery profiles; it never feeds rules or anti-cheat.
 */
const WINDOW_MS = 30_000
const MOVING_DISTANCE_M = 12
const MOVING_SPEED_MPS = 0.9
const MIN_OLDER_SAMPLE_MS = 8_000

type Sample = { lat: number; lng: number; at: number }

let samples: Sample[] = []

/** Records one fix and updates the shared `moving` flag. */
export function noteFixForMotion(fix: Fix): void {
  const at = Date.now()
  samples.push({ lat: fix.lat, lng: fix.lng, at })
  samples = samples.filter((sample) => at - sample.at <= WINDOW_MS)
  if (samples.length > 20) samples = samples.slice(-20)

  let moving = typeof fix.speed === 'number' && Number.isFinite(fix.speed) && fix.speed > MOVING_SPEED_MPS

  if (!moving) {
    const anchor = samples[0]
    if (anchor && at - anchor.at >= MIN_OLDER_SAMPLE_MS) {
      moving = distanceM(anchor, fix) >= MOVING_DISTANCE_M
    }
  }

  const store = useLocationStore.getState()
  if (store.moving !== moving) store.setMoving(moving)
}

/** Clears the rolling window when a game ends. */
export function resetMotion(): void {
  samples = []
  const store = useLocationStore.getState()
  if (store.moving) store.setMoving(false)
}
