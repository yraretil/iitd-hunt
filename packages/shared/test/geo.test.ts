import { describe, expect, it } from 'vitest'
import {
  bearingDeg,
  circleContainsCircle,
  destination,
  distanceM,
  isDefinitelyOutside,
  offsetM,
  randomPointInDisc,
  toLocalM,
  updateDwell,
} from '../src/geo'
import type { Circle, LatLng } from '../src/geo'
import { createRng } from '../src/rng'

const IIT_GATE: LatLng = { lat: 28.545, lng: 77.1926 }
const HAUZ_KHAS: LatLng = { lat: 28.5433, lng: 77.2066 }

describe('distanceM', () => {
  it('matches a known campus distance', () => {
    // Haversine on the mean Earth radius: 1380.5 m.
    expect(distanceM(IIT_GATE, HAUZ_KHAS)).toBeCloseTo(1380.5, 0)
    expect(Math.abs(distanceM(IIT_GATE, HAUZ_KHAS) - 1380.5)).toBeLessThan(3)
  })

  it('is zero for identical points and symmetric', () => {
    expect(distanceM(IIT_GATE, IIT_GATE)).toBe(0)
    expect(distanceM(IIT_GATE, HAUZ_KHAS)).toBeCloseTo(distanceM(HAUZ_KHAS, IIT_GATE), 9)
  })

  it('handles antipodal and equatorial distances', () => {
    expect(distanceM({ lat: 0, lng: 0 }, { lat: 0, lng: 180 })).toBeCloseTo(
      Math.PI * 6_371_008.8,
      3,
    )
    expect(distanceM({ lat: 0, lng: 0 }, { lat: 0, lng: 90 })).toBeCloseTo(
      (Math.PI / 2) * 6_371_008.8,
      3,
    )
  })
})

describe('bearingDeg', () => {
  const origin: LatLng = { lat: 0, lng: 0 }

  it('returns cardinal bearings', () => {
    expect(bearingDeg(origin, { lat: 1, lng: 0 })).toBeCloseTo(0, 9)
    expect(bearingDeg(origin, { lat: 0, lng: 1 })).toBeCloseTo(90, 9)
    expect(bearingDeg(origin, { lat: -1, lng: 0 })).toBeCloseTo(180, 9)
    expect(bearingDeg(origin, { lat: 0, lng: -1 })).toBeCloseTo(270, 9)
  })

  it('returns diagonals and always stays in [0, 360)', () => {
    expect(bearingDeg(origin, { lat: 1, lng: 1 })).toBeCloseTo(45, 1)
    expect(bearingDeg(origin, { lat: -1, lng: -1 })).toBeCloseTo(225, 1)
    for (let i = 0; i < 100; i++) {
      const to = { lat: -80 + i * 1.6, lng: -179 + i * 3.57 }
      const bearing = bearingDeg(IIT_GATE, to)
      expect(bearing).toBeGreaterThanOrEqual(0)
      expect(bearing).toBeLessThan(360)
    }
  })
})

describe('destination', () => {
  it('round-trips distance and bearing', () => {
    const rng = createRng(11)
    for (let i = 0; i < 500; i++) {
      const bearing = rng.next() * 360
      const dist = rng.next() * 5000
      const target = destination(IIT_GATE, bearing, dist)
      expect(distanceM(IIT_GATE, target)).toBeCloseTo(dist, 2)
      expect(bearingDeg(IIT_GATE, target)).toBeCloseTo(bearing, 1)
    }
  })

  it('returns the origin for zero distance', () => {
    const p = destination(IIT_GATE, 123, 0)
    expect(distanceM(IIT_GATE, p)).toBeLessThan(1e-6)
  })
})

describe('offsetM / toLocalM', () => {
  it('round-trips east/north offsets', () => {
    const local = toLocalM(IIT_GATE, offsetM(IIT_GATE, 123.4, -567.8))
    expect(local.x).toBeCloseTo(123.4, 6)
    expect(local.y).toBeCloseTo(-567.8, 6)
  })

  it('agrees with distance and bearing for east/north vectors', () => {
    const east = offsetM(IIT_GATE, 300, 0)
    expect(bearingDeg(IIT_GATE, east)).toBeCloseTo(90, 1)
    expect(distanceM(IIT_GATE, east)).toBeCloseTo(300, 1)

    const north = offsetM(IIT_GATE, 0, 400)
    expect(bearingDeg(IIT_GATE, north)).toBeCloseTo(0, 1)
    expect(distanceM(IIT_GATE, north)).toBeCloseTo(400, 1)
  })
})

describe('randomPointInDisc', () => {
  it('stays inside the disc and respects a minimum radius', () => {
    const rng = createRng(3)
    for (let i = 0; i < 5000; i++) {
      const p = randomPointInDisc(IIT_GATE, 250, rng, 100)
      const d = distanceM(IIT_GATE, p)
      expect(d).toBeLessThanOrEqual(250.001)
      expect(d).toBeGreaterThanOrEqual(99.999)
    }
  })

  it('is uniform by area', () => {
    const rng = createRng(42)
    const radius = 1000
    let insideHalfArea = 0
    const samples = 20_000
    for (let i = 0; i < samples; i++) {
      const p = randomPointInDisc(IIT_GATE, radius, rng)
      if (distanceM(IIT_GATE, p) < radius / Math.SQRT2) insideHalfArea++
    }
    // The inner half-area disc holds exactly 50% of a uniform disc sample.
    expect(insideHalfArea / samples).toBeGreaterThan(0.48)
    expect(insideHalfArea / samples).toBeLessThan(0.52)
  })

  it('returns the centre for a zero radius', () => {
    const p = randomPointInDisc(IIT_GATE, 0, createRng(1))
    expect(p).toEqual(IIT_GATE)
  })
})

describe('circleContainsCircle', () => {
  const outer: Circle = { center: { lat: 28.545, lng: 77.1926 }, radius: 100 }

  it('accepts contained, touching and identical circles', () => {
    expect(circleContainsCircle(outer, outer)).toBe(true)
    expect(
      circleContainsCircle(outer, { center: offsetM(outer.center, 50, 0), radius: 50 }),
    ).toBe(true)
    expect(circleContainsCircle(outer, { center: outer.center, radius: 99.999 })).toBe(true)
  })

  it('rejects overlapping and distant circles', () => {
    expect(
      circleContainsCircle(outer, { center: offsetM(outer.center, 50, 0), radius: 50.5 }),
    ).toBe(false)
    expect(
      circleContainsCircle(outer, { center: offsetM(outer.center, 200, 0), radius: 10 }),
    ).toBe(false)
  })
})

describe('isDefinitelyOutside', () => {
  const circle: Circle = { center: IIT_GATE, radius: 20 }

  it('subtracts reported accuracy before comparing', () => {
    const at30 = destination(IIT_GATE, 90, 30)
    expect(isDefinitelyOutside(at30, 5, circle)).toBe(true)
    expect(isDefinitelyOutside(destination(IIT_GATE, 90, 24), 5, circle)).toBe(false)
    expect(isDefinitelyOutside(destination(IIT_GATE, 90, 26), 5, circle)).toBe(true)
    expect(isDefinitelyOutside(destination(IIT_GATE, 90, 26), 6, circle)).toBe(false)
  })

  it('is false exactly on the boundary', () => {
    expect(isDefinitelyOutside(destination(IIT_GATE, 0, 20), 0, circle)).toBe(false)
  })
})

describe('updateDwell', () => {
  const dwellMs = 10_000

  it('requires continuous definitely-outside time', () => {
    let state = { since: null as number | null }
    let result = updateDwell(state, true, 10, 1_000, dwellMs)
    expect(result.outside).toBe(false)
    expect(result.state.since).toBe(1_000)

    state = result.state
    result = updateDwell(state, true, 10, 10_999, dwellMs)
    expect(result.outside).toBe(false)

    result = updateDwell(result.state, true, 10, 11_000, dwellMs)
    expect(result.outside).toBe(true)
    expect(result.state.since).toBe(1_000)
  })

  it('resets when a sample is inside', () => {
    let result = updateDwell({ since: null }, true, 10, 1_000, dwellMs)
    result = updateDwell(result.state, false, 10, 5_000, dwellMs)
    expect(result.state.since).toBeNull()
    expect(result.outside).toBe(false)

    result = updateDwell(result.state, true, 10, 6_000, dwellMs)
    expect(result.outside).toBe(false)
    result = updateDwell(result.state, true, 10, 15_999, dwellMs)
    expect(result.outside).toBe(false)
    result = updateDwell(result.state, true, 10, 16_000, dwellMs)
    expect(result.outside).toBe(true)
  })

  it('ignores inaccurate samples without advancing or resetting', () => {
    const started = updateDwell({ since: null }, true, 10, 1_000, dwellMs)
    const ignored = updateDwell(started.state, false, 51, 20_000, dwellMs)
    expect(ignored.state.since).toBe(1_000)
    expect(ignored.outside).toBe(false)

    const resumed = updateDwell(ignored.state, true, 50, 30_000, dwellMs)
    expect(resumed.state.since).toBe(1_000)
    expect(resumed.outside).toBe(true)
  })

  it('never triggers on jitter', () => {
    let state = { since: null as number | null }
    for (let i = 0; i < 120; i++) {
      const result = updateDwell(state, i % 2 === 0, 10, i * 5_000, dwellMs)
      state = result.state
      expect(result.outside).toBe(false)
    }
  })

  it('is immediately outside for a non-positive dwell', () => {
    const result = updateDwell({ since: null }, true, 10, 1_000, 0)
    expect(result.outside).toBe(true)
  })
})
