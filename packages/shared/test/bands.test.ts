import { describe, expect, it } from 'vitest'
import { bandFor, DEFAULT_BAND_THRESHOLDS, sectorFor } from '../src/bands'
import type { BandThresholds } from '../src/bands'

const THRESHOLDS: BandThresholds = { burning: 30, hot: 75, warm: 150, cold: 300 }

describe('bandFor', () => {
  it('uses thresholds as exclusive upper bounds', () => {
    expect(bandFor(0, THRESHOLDS)).toBe('burning')
    expect(bandFor(29.999, THRESHOLDS)).toBe('burning')
    expect(bandFor(30, THRESHOLDS)).toBe('hot')
    expect(bandFor(74.999, THRESHOLDS)).toBe('hot')
    expect(bandFor(75, THRESHOLDS)).toBe('warm')
    expect(bandFor(149.999, THRESHOLDS)).toBe('warm')
    expect(bandFor(150, THRESHOLDS)).toBe('cold')
    expect(bandFor(299.999, THRESHOLDS)).toBe('cold')
    expect(bandFor(300, THRESHOLDS)).toBe('freezing')
    expect(bandFor(10_000, THRESHOLDS)).toBe('freezing')
  })

  it('honours custom thresholds', () => {
    const custom: BandThresholds = { burning: 5, hot: 10, warm: 20, cold: 40 }
    expect(bandFor(4.9, custom)).toBe('burning')
    expect(bandFor(5, custom)).toBe('hot')
    expect(bandFor(20, custom)).toBe('cold')
    expect(bandFor(40, custom)).toBe('freezing')
  })

  it('exports the spec defaults', () => {
    expect(DEFAULT_BAND_THRESHOLDS).toEqual(THRESHOLDS)
  })
})

describe('sectorFor', () => {
  it('handles the eight sector centres', () => {
    expect(sectorFor(0)).toBe(0)
    expect(sectorFor(45)).toBe(1)
    expect(sectorFor(90)).toBe(2)
    expect(sectorFor(135)).toBe(3)
    expect(sectorFor(180)).toBe(4)
    expect(sectorFor(225)).toBe(5)
    expect(sectorFor(270)).toBe(6)
    expect(sectorFor(315)).toBe(7)
    expect(sectorFor(359.9)).toBe(0)
  })

  it('rounds at the 22.5-degree midpoints', () => {
    expect(sectorFor(22.4)).toBe(0)
    expect(sectorFor(22.5)).toBe(1)
    expect(sectorFor(337.5)).toBe(0)
    expect(sectorFor(67.5)).toBe(2)
    expect(sectorFor(292.5)).toBe(7)
  })

  it('normalises out-of-range bearings', () => {
    expect(sectorFor(360)).toBe(0)
    expect(sectorFor(720 + 90)).toBe(2)
    expect(sectorFor(-90)).toBe(6)
    expect(sectorFor(-22.5)).toBe(0)
  })
})
