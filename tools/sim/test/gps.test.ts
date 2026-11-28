import { describe, expect, it } from 'vitest'
import { distanceM } from '@den/shared'
import type { LatLng } from '@den/shared'
import { GpsModel } from '../src/gps'
import type { Fix } from '../src/gps'
import { createRng } from '@den/shared'

const center: LatLng = { lat: 28.545, lng: 77.1926 }

function correlation(xs: readonly number[], ys: readonly number[]): number {
  const n = Math.min(xs.length, ys.length)
  if (n === 0) return 0
  const meanX = xs.reduce((sum, x) => sum + x, 0) / n
  const meanY = ys.reduce((sum, y) => sum + y, 0) / n
  let cov = 0
  let varX = 0
  let varY = 0
  for (let i = 0; i < n; i += 1) {
    const dx = (xs[i] ?? 0) - meanX
    const dy = (ys[i] ?? 0) - meanY
    cov += dx * dy
    varX += dx * dx
    varY += dy * dy
  }
  if (varX === 0 || varY === 0) return 0
  return cov / Math.sqrt(varX * varY)
}

function samples(model: GpsModel, count: number): Fix[] {
  const fixes: Fix[] = []
  for (let i = 0; i < count; i += 1) {
    const fix = model.sample(center, 1.4, i * 1000)
    if (fix) fixes.push(fix)
  }
  return fixes
}

describe('GPS model', () => {
  it('produces realistic error magnitudes', () => {
    const fixes = samples(new GpsModel(createRng(42)), 3000)
    expect(fixes.length).toBeGreaterThan(2800)
    const errors = fixes.map((fix) => distanceM(center, fix))
    const meanError = errors.reduce((sum, error) => sum + error, 0) / errors.length
    expect(meanError).toBeGreaterThanOrEqual(2)
    expect(meanError).toBeLessThanOrEqual(10)

    const accuracies = fixes.map((fix) => fix.accuracy)
    expect(correlation(accuracies, errors)).toBeGreaterThan(0.4)
  })

  it('scales error with the configured noise level', () => {
    const quiet = samples(new GpsModel(createRng(7), { sigmaM: 2.5 }), 1500)
    const noisy = samples(new GpsModel(createRng(7), { sigmaM: 8 }), 1500)
    const mean = (fixes: Fix[]): number =>
      fixes.reduce((sum, fix) => sum + distanceM(center, fix), 0) / Math.max(1, fixes.length)
    expect(mean(noisy)).toBeGreaterThan(mean(quiet) * 1.8)
  })

  it('emits occasional bad fixes with poor reported accuracy', () => {
    const fixes = samples(new GpsModel(createRng(3)), 3000)
    const bad = fixes.filter((fix) => fix.accuracy >= 30)
    expect(bad.length).toBeGreaterThan(5)
    for (const fix of bad) expect(fix.accuracy).toBeLessThanOrEqual(80)
  })

  it('can drop fixes', () => {
    const allDropped = new GpsModel(createRng(1), { dropoutRate: 1 })
    for (let i = 0; i < 100; i += 1) {
      expect(allDropped.sample(center, null, i * 1000)).toBeNull()
    }
  })

  it('is deterministic for a given seed', () => {
    const run = (): Array<Fix | null> => {
      const model = new GpsModel(createRng(99))
      const out: Array<Fix | null> = []
      for (let i = 0; i < 200; i += 1) out.push(model.sample(center, 0.8, i * 1000))
      return out
    }
    expect(run()).toEqual(run())
  })

  it('marks fixes as not mocked and reports speed', () => {
    const fix = samples(new GpsModel(createRng(5)), 1)[0]
    expect(fix).toBeDefined()
    if (!fix) return
    expect(fix.mocked).toBe(false)
    expect(fix.speed).not.toBeNull()
    expect(fix.accuracy).toBeGreaterThan(0)
  })
})
