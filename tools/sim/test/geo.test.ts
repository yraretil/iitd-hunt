import { describe, expect, it } from 'vitest'
import {
  bearingDeg,
  destination,
  distanceM,
  offsetM,
  randomPointInDisc,
  toLocalM,
} from '../src/geo'
import { createRng } from '../src/rng'

const center = { lat: 28.545, lng: 77.1926 }

describe('geo', () => {
  it('measures and rounds-trips distances', () => {
    const north = destination(center, 0, 100)
    expect(distanceM(center, north)).toBeCloseTo(100, 6)
    const northBearing = bearingDeg(center, north)
    expect(Math.min(northBearing, 360 - northBearing)).toBeLessThan(1e-3)

    const east = destination(center, 90, 250)
    expect(distanceM(center, east)).toBeCloseTo(250, 6)
    expect(bearingDeg(center, east)).toBeCloseTo(90, 3)
  })

  it('converts between tangent-plane offsets and coordinates', () => {
    const p = offsetM(center, 120, -80)
    const local = toLocalM(center, p)
    expect(local.x).toBeCloseTo(120, 1)
    expect(local.y).toBeCloseTo(-80, 1)
  })

  it('samples uniformly inside the disc', () => {
    const rng = createRng(3)
    for (let i = 0; i < 500; i += 1) {
      const p = randomPointInDisc(center, 50, rng)
      expect(distanceM(center, p)).toBeLessThanOrEqual(50 + 1e-9)
    }
  })
})
