import { describe, expect, it } from 'vitest'
import { circleContainsCircle, distanceM } from '../src/geo'
import type { Circle } from '../src/geo'
import { createRng } from '../src/rng'
import { buildZoneSchedule } from '../src/zone'

const PLAY_AREA: Circle = { center: { lat: 28.545, lng: 77.1926 }, radius: 1000 }
const OPTS = {
  startAt: 1_700_000_000_000,
  phases: 10,
  intervalSec: 480,
  factor: 0.6,
  minRadius: 75,
  announceLeadSec: 90,
}

describe('buildZoneSchedule', () => {
  it('produces the expected radius sequence and stops at minRadius', () => {
    const steps = buildZoneSchedule(PLAY_AREA, OPTS, createRng(1))
    const expected = [600, 360, 216, 129.6, 77.76, 75]
    expect(steps).toHaveLength(expected.length)
    steps.forEach((step, i) => expect(step.zone.radius).toBeCloseTo(expected[i] ?? -1, 6))
    expect(steps.map((s) => s.index)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('sets shrink and announce times from startAt', () => {
    const steps = buildZoneSchedule(PLAY_AREA, OPTS, createRng(1))
    for (const step of steps) {
      expect(step.shrinkAt).toBe(OPTS.startAt + step.index * OPTS.intervalSec * 1000)
      expect(step.announceAt).toBe(step.shrinkAt - OPTS.announceLeadSec * 1000)
    }
  })

  it('keeps every zone fully inside the previous one', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const steps = buildZoneSchedule(PLAY_AREA, OPTS, createRng(seed))
      let previous = PLAY_AREA
      for (const step of steps) {
        expect(circleContainsCircle(previous, step.zone)).toBe(true)
        expect(distanceM(previous.center, step.zone.center)).toBeLessThanOrEqual(
          previous.radius - step.zone.radius + 1e-6,
        )
        previous = step.zone
      }
    }
  })

  it('is deterministic for a seed and varies between seeds', () => {
    const a = buildZoneSchedule(PLAY_AREA, OPTS, createRng(42))
    const b = buildZoneSchedule(PLAY_AREA, OPTS, createRng(42))
    const c = buildZoneSchedule(PLAY_AREA, OPTS, createRng(43))
    expect(a).toEqual(b)
    expect(a).not.toEqual(c)
    const firstA = a[0]
    const firstC = c[0]
    if (!firstA || !firstC) throw new Error('expected steps')
    expect(distanceM(firstA.zone.center, firstC.zone.center)).toBeGreaterThan(1)
  })

  it('does nothing when there is no room to shrink', () => {
    expect(
      buildZoneSchedule(PLAY_AREA, { ...OPTS, factor: 1 }, createRng(1)),
    ).toEqual([])
    expect(
      buildZoneSchedule({ ...PLAY_AREA, radius: 70 }, { ...OPTS, minRadius: 75 }, createRng(1)),
    ).toEqual([])
    expect(buildZoneSchedule(PLAY_AREA, { ...OPTS, phases: 0 }, createRng(1))).toEqual([])
  })

  it('stops after one phase when the factor already reaches minRadius', () => {
    const steps = buildZoneSchedule(
      { ...PLAY_AREA, radius: 100 },
      { ...OPTS, minRadius: 75, factor: 0.5 },
      createRng(1),
    )
    expect(steps.map((s) => s.zone.radius)).toEqual([75])
  })

  it('applies the minimum radius to the first step when needed', () => {
    const steps = buildZoneSchedule(
      PLAY_AREA,
      { ...OPTS, minRadius: 700, phases: 3 },
      createRng(1),
    )
    expect(steps.map((s) => s.zone.radius)).toEqual([700])
    const step = steps[0]
    if (!step) throw new Error('expected a step')
    expect(distanceM(PLAY_AREA.center, step.zone.center)).toBeLessThanOrEqual(300 + 1e-6)
  })
})
