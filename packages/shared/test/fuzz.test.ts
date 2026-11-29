import { describe, expect, it } from 'vitest'
import { distanceM } from '../src/geo'
import { createRng } from '../src/rng'
import { initDrift, MAX_DRIFT_SPEED_MPS, staticBlobCenter, stepDrift } from '../src/fuzz'
import type { DriftState } from '../src/fuzz'

const LOCK = { lat: 28.545, lng: 77.1926 }

describe('staticBlobCenter', () => {
  it('always keeps the hide circle fully inside the blob', () => {
    const blobRadius = 60
    const hideRadius = 30
    for (let seed = 1; seed <= 10_000; seed++) {
      const center = staticBlobCenter(LOCK, blobRadius, hideRadius, createRng(seed))
      const offset = distanceM(LOCK, center)
      expect(offset).toBeLessThanOrEqual(blobRadius - hideRadius + 1e-6)
      expect(offset + hideRadius).toBeLessThanOrEqual(blobRadius + 1e-6)
    }
  })

  it('never moves the blob when the hide circle fills it', () => {
    const center = staticBlobCenter(LOCK, 40, 40, createRng(5))
    expect(distanceM(LOCK, center)).toBeLessThan(1e-9)
  })

  it('spreads offsets over the whole disc', () => {
    const rng = createRng(9)
    let nearEdge = 0
    for (let i = 0; i < 10_000; i++) {
      const offset = distanceM(LOCK, staticBlobCenter(LOCK, 60, 30, rng))
      if (offset > 25) nearEdge++
    }
    // P(|offset| > 25) = 1 - (25/30)^2 = 0.306.
    expect(nearEdge / 10_000).toBeGreaterThan(0.27)
    expect(nearEdge / 10_000).toBeLessThan(0.34)
  })
})

describe('initDrift', () => {
  it('starts the offset inside the allowed disc', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const s = initDrift(45, createRng(seed))
      expect(Math.hypot(s.x, s.y)).toBeLessThanOrEqual(45 + 1e-9)
      expect(Math.hypot(s.vx, s.vy)).toBeLessThanOrEqual(MAX_DRIFT_SPEED_MPS + 1e-9)
    }
  })
})

describe('stepDrift', () => {
  it('stays inside maxOffsetM over a long run', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const rng = createRng(seed)
      let state = initDrift(45, rng)
      for (let i = 0; i < 2000; i++) {
        state = stepDrift(state, 1, 45, rng)
        expect(Math.hypot(state.x, state.y)).toBeLessThanOrEqual(45 + 1e-6)
        expect(Math.hypot(state.vx, state.vy)).toBeLessThanOrEqual(MAX_DRIFT_SPEED_MPS + 1e-9)
      }
    }
  })

  it('never moves faster than MAX_DRIFT_SPEED_MPS', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const rng = createRng(seed)
      let state = initDrift(45, rng)
      for (let i = 0; i < 2000; i++) {
        const prev = state
        state = stepDrift(state, 1, 45, rng)
        const step = Math.hypot(state.x - prev.x, state.y - prev.y)
        expect(step).toBeLessThanOrEqual(MAX_DRIFT_SPEED_MPS + 1e-9)
      }
    }
  })

  it('is smooth away from the boundary', () => {
    const rng = createRng(7)
    let state = initDrift(200, rng)
    const positions: Array<{ x: number; y: number }> = []
    for (let i = 0; i < 600; i++) {
      state = stepDrift(state, 1, 5000, rng)
      positions.push({ x: state.x, y: state.y })
    }
    const first = positions[0]
    if (!first) throw new Error('no samples')
    let secondDifferenceMax = 0
    for (let i = 2; i < positions.length; i++) {
      const a = positions[i - 2]
      const b = positions[i - 1]
      const c = positions[i]
      if (!a || !b || !c) throw new Error('missing sample')
      secondDifferenceMax = Math.max(
        secondDifferenceMax,
        Math.hypot(c.x - 2 * b.x + a.x, c.y - 2 * b.y + a.y),
      )
    }
    // OU velocity changes by ~0.034 m/s per second (1 sigma); 0.5 m is far out.
    expect(secondDifferenceMax).toBeLessThan(0.5)
  })

  it('resists time-averaging: the 10-minute mean offset is usually far from zero', () => {
    // A fuzz re-randomised on every update would average out: for a uniform disc
    // of radius 45 sampled 120 times, E|mean| is about 2.6 m. With the tuned drift
    // (tau 300 s, sigma 0.04 m/s, starts at >= 40 % of the cap) the measured
    // numbers over 300 seeds are: mean > 8 m for 97.7 %, median 33.6 m, average
    // 31.6 m, and only 3.0 % of 10-minute means within 10 m (2000 seeds: 1.7 %).
    const means: number[] = []
    for (let seed = 1; seed <= 300; seed++) {
      const rng = createRng(seed)
      let state: DriftState = initDrift(45, rng)
      let sumX = 0
      let sumY = 0
      const samples = 120
      for (let i = 0; i < samples; i++) {
        state = stepDrift(state, 5, 45, rng)
        sumX += state.x
        sumY += state.y
      }
      means.push(Math.hypot(sumX / samples, sumY / samples))
    }
    const aboveThreshold = means.filter((mean) => mean > 8).length / means.length
    const sorted = [...means].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0
    const average = means.reduce((a, b) => a + b, 0) / means.length
    const within10 = means.filter((mean) => mean < 10).length / means.length

    expect(aboveThreshold).toBeGreaterThanOrEqual(0.95)
    expect(median).toBeGreaterThan(25)
    expect(average).toBeGreaterThan(25)
    expect(within10).toBeLessThanOrEqual(0.05)
  })

  it('does not re-randomise: consecutive samples stay within one step', () => {
    const rng = createRng(123)
    let state = initDrift(45, rng)
    for (let i = 0; i < 500; i++) {
      const prev = state
      state = stepDrift(state, 5, 45, rng)
      expect(Math.hypot(state.x - prev.x, state.y - prev.y)).toBeLessThanOrEqual(
        MAX_DRIFT_SPEED_MPS * 5 + 1e-9,
      )
    }
  })

  it('returns the same state for a non-positive dt', () => {
    const state = initDrift(45, createRng(3))
    expect(stepDrift(state, 0, 45, createRng(4))).toEqual(state)
    const copy = stepDrift(state, 0, 45, createRng(4))
    expect(copy).not.toBe(state)
  })
})
