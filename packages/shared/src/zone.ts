import { circleContainsCircle, randomPointInDisc } from './geo'
import type { Circle } from './geo'
import type { Rng } from './rng'

/** One shrink of the zone schedule. Indices start at 1. */
export type ZoneStep = {
  index: number
  /** When players are told about the next circle. */
  announceAt: number
  /** When the next circle becomes the active zone. */
  shrinkAt: number
  zone: Circle
}

/** Options for `buildZoneSchedule`. Durations are seconds, times are ms epoch. */
export type ZoneScheduleOptions = {
  startAt: number
  phases: number
  intervalSec: number
  factor: number
  minRadius: number
  announceLeadSec: number
}

/**
 * Builds the deterministic shrinking-zone schedule. Shrink `k` happens at
 * `startAt + k * intervalSec`; the radius decays by `factor` from the play area
 * but never below `minRadius`, and each new circle is fully inside the previous
 * one. Generation stops as soon as the radius stops changing.
 */
export function buildZoneSchedule(
  playArea: Circle,
  opts: ZoneScheduleOptions,
  rng: Rng,
): ZoneStep[] {
  const steps: ZoneStep[] = []
  const maxPhases = Math.max(0, Math.floor(opts.phases))
  let prev = playArea

  for (let k = 1; k <= maxPhases; k++) {
    const radius = Math.max(opts.minRadius, prev.radius * opts.factor)
    if (!(radius < prev.radius)) break

    const center = randomPointInDisc(prev.center, prev.radius - radius, rng)
    const zone: Circle = { center, radius }
    const shrinkAt = opts.startAt + k * opts.intervalSec * 1000

    if (!circleContainsCircle(prev, zone)) break

    steps.push({
      index: k,
      announceAt: shrinkAt - opts.announceLeadSec * 1000,
      shrinkAt,
      zone,
    })
    prev = zone
  }

  return steps
}
