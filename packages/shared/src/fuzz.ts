import { randomPointInDisc } from './geo'
import type { LatLng } from './geo'
import type { Rng } from './rng'

/** Hard cap on how fast a manhunt blob centre may drift. */
export const MAX_DRIFT_SPEED_MPS = 0.4

/** Velocity correlation time of the drift process, seconds. */
const DRIFT_TAU_SEC = 300

/** Stationary velocity standard deviation before the speed cap is applied, m/s. */
const DRIFT_SIGMA_MPS = 0.04

/**
 * Fraction of `maxOffsetM` inside which a drift never starts. A blob whose
 * centre hugs the real position is useless to denners and easy to average out;
 * starting in the outer part of the disc keeps the 10-minute time-mean far
 * from the truth (README / DECISIONS).
 */
const MIN_INIT_OFFSET_FRACTION = 0.4

/** Draws a standard normal sample from the supplied RNG (Box-Muller). */
function gaussian(rng: Rng): number {
  const u = 1 - rng.next()
  const v = rng.next()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/**
 * Places a blob once per lock. The offset is uniform over the disc of radius
 * `blobRadius - hideRadius`, so the hide circle is always fully inside the blob.
 */
export function staticBlobCenter(
  lock: LatLng,
  blobRadius: number,
  hideRadius: number,
  rng: Rng,
): LatLng {
  const maxOffset = Math.max(0, blobRadius - hideRadius)
  return randomPointInDisc(lock, maxOffset, rng)
}

/** Persistent blob offset and velocity, in local metres and metres/second. */
export type DriftState = { x: number; y: number; vx: number; vy: number }

/** Starts a drift offset in the outer part of the allowed disc. */
export function initDrift(maxOffsetM: number, rng: Rng): DriftState {
  const radius = Math.max(0, maxOffsetM)
  const minRadius = radius * MIN_INIT_OFFSET_FRACTION
  const r = Math.sqrt(
    minRadius * minRadius + rng.next() * (radius * radius - minRadius * minRadius),
  )
  const theta = rng.next() * Math.PI * 2
  // Start at the OU stationary speed, not the absolute cap: a seed that starts
  // near MAX_DRIFT_SPEED_MPS would otherwise keep that speed for ~tau seconds
  // and let the time-mean wander back across the real position.
  const speed = Math.min(
    MAX_DRIFT_SPEED_MPS,
    DRIFT_SIGMA_MPS * Math.sqrt(-2 * Math.log(1 - rng.next())),
  )
  const heading = rng.next() * Math.PI * 2
  return {
    x: r * Math.sin(theta),
    y: r * Math.cos(theta),
    vx: speed * Math.sin(heading),
    vy: speed * Math.cos(heading),
  }
}

/**
 * Advances the manhunt blob offset by `dtSec`. Velocity follows an Ornstein-
 * Uhlenbeck process (smooth, correlated, capped at `MAX_DRIFT_SPEED_MPS`) and the
 * position is reflected at the `maxOffsetM` boundary. Never re-randomised, so the
 * time-mean offset does not collapse to the real position.
 */
export function stepDrift(
  s: DriftState,
  dtSec: number,
  maxOffsetM: number,
  rng: Rng,
): DriftState {
  if (!(dtSec > 0)) return { ...s }
  const decay = Math.exp(-dtSec / DRIFT_TAU_SEC)
  const noise = DRIFT_SIGMA_MPS * Math.sqrt(1 - decay * decay)
  let vx = s.vx * decay + noise * gaussian(rng)
  let vy = s.vy * decay + noise * gaussian(rng)

  const speed = Math.hypot(vx, vy)
  if (speed > MAX_DRIFT_SPEED_MPS) {
    vx = (vx / speed) * MAX_DRIFT_SPEED_MPS
    vy = (vy / speed) * MAX_DRIFT_SPEED_MPS
  }

  let x = s.x + vx * dtSec
  let y = s.y + vy * dtSec
  const radius = Math.max(0, maxOffsetM)
  const r = Math.hypot(x, y)
  if (r > radius) {
    if (r > 0) {
      const nx = x / r
      const ny = y / r
      x = nx * radius
      y = ny * radius
      const radial = vx * nx + vy * ny
      if (radial > 0) {
        vx -= 2 * radial * nx
        vy -= 2 * radial * ny
      }
    } else {
      x = 0
      y = 0
    }
  }

  // Guarantee the step-size invariant even across a boundary reflection.
  const dx = x - s.x
  const dy = y - s.y
  const step = Math.hypot(dx, dy)
  const maxStep = MAX_DRIFT_SPEED_MPS * dtSec
  if (step > maxStep && step > 0) {
    x = s.x + (dx / step) * maxStep
    y = s.y + (dy / step) * maxStep
  }

  return { x, y, vx, vy }
}
