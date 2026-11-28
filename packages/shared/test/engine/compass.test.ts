import { describe, expect, it } from 'vitest'
import {
  buildGame,
  destination,
  IIT,
  offsetM,
  type DeepPartial,
  type GameSettings,
  type LatLng,
  type View,
} from './harness'

function compassGame(
  overrides: DeepPartial<GameSettings> = {},
  counts: { hiders?: number; denners?: number; seed?: number } = {},
) {
  return buildGame({
    mode: 'manhunt',
    hiders: counts.hiders ?? 1,
    denners: counts.denners ?? 1,
    seed: counts.seed,
    settings: {
      headstartSec: 5,
      timeLimitSec: 900,
      tracking: 'hot_cold',
      compass: {
        enabled: true,
        arrow: true,
        thresholds: { burning: 30, hot: 75, warm: 150, cold: 300 },
        updateSec: 5,
      },
      ...overrides,
    },
  })
}

function compassOf(v: View) {
  return v.compass ?? null
}

describe('compass: distance bands', () => {
  it('maps positions to the exact band thresholds', () => {
    // SPEC 3.2: Freezing > 300, Cold 150-300, Warm 75-150, Hot 30-75, Burning < 30.
    const h = compassGame()
    const denner = h.denner()
    const hider = h.hider()
    h.advanceToHunt()
    h.place(denner, IIT)

    const cases: Array<[number, string]> = [
      [20, 'burning'],
      [60, 'hot'],
      [100, 'warm'],
      [200, 'cold'],
      [400, 'freezing'],
    ]
    for (const [d, band] of cases) {
      h.moveTo(hider, d, 0)
      h.advance(6)
      expect(compassOf(h.view(denner))?.band).toBe(band)
    }
  })

  it('respects every band boundary from positions 1 m either side', () => {
    // SPEC 3.2 thresholds (30/75/150/300 m); bands.ts makes them exclusive upper
    // bounds. 1 m of margin keeps float/haversine noise from flipping the band.
    const h = compassGame()
    const denner = h.denner()
    const hider = h.hider()
    h.advanceToHunt()
    h.place(denner, IIT)

    const cases: Array<[number, string]> = [
      [29, 'burning'],
      [31, 'hot'],
      [74, 'hot'],
      [76, 'warm'],
      [149, 'warm'],
      [151, 'cold'],
      [299, 'cold'],
      [301, 'freezing'],
    ]
    for (const [d, band] of cases) {
      h.moveTo(hider, d, 0)
      h.advance(6)
      expect(compassOf(h.view(denner))?.band).toBe(band)
    }
  })

  it('rounds exact 45 degree bearings into eight sectors', () => {
    // SPEC 3.2 / DESIGN bands.sectorFor: 0=N, 1=NE, ... 7=NW.
    const h = compassGame()
    const denner = h.denner()
    const hider = h.hider()
    h.advanceToHunt()
    h.place(denner, IIT)

    for (let sector = 0; sector < 8; sector++) {
      h.place(hider, destination(IIT, sector * 45, 100))
      h.advance(6)
      const c = compassOf(h.view(denner))
      expect(c?.sector).toBe(sector)
      expect(c?.band).toBe('warm')
    }
  })

  it('omits the arrow sector when the host disables the arrow', () => {
    // SPEC 3.2: coarse direction arrow, host toggle.
    const h = compassGame({ compass: { arrow: false } })
    const denner = h.denner()
    const hider = h.hider()
    h.advanceToHunt()
    h.place(denner, IIT)
    h.moveTo(hider, 60, 0)
    h.advance(6)

    const c = compassOf(h.view(denner))
    expect(c?.band).toBe('hot')
    expect(c?.sector ?? null).toBeNull()
  })

  it('only changes readings at the compass update cadence', () => {
    // DESIGN: projections change only at compass.updateSec boundaries; project
    // reads the last published reading, not the live position.
    const h = compassGame({ compass: { updateSec: 5 } })
    const denner = h.denner()
    const hider = h.hider()
    h.advanceToHunt()
    h.place(denner, IIT)
    h.moveTo(hider, 20, 0)
    h.advance(6)
    expect(compassOf(h.view(denner))?.band).toBe('burning')

    // Move far away, then wait for the *next* publish so the clock is aligned.
    h.moveTo(hider, 200, 0)
    let changedAt: number | null = null
    for (let i = 0; i < 12; i++) {
      h.advance(1)
      if (compassOf(h.view(denner))?.band === 'cold') {
        changedAt = h.now
        break
      }
    }
    expect(changedAt).not.toBeNull()

    // Immediately after a publish, a new position must not leak through early.
    h.moveTo(hider, 20, 0)
    expect(compassOf(h.view(denner))?.band).toBe('cold')
    h.advance(4)
    expect(compassOf(h.view(denner))?.band).toBe('cold')
    h.advance(2)
    expect(compassOf(h.view(denner))?.band).toBe('burning')
  })
})

describe('compass: targeting', () => {
  it('points at the nearest active hider and switches when another gets closer', () => {
    // SPEC 3.2: each denner's compass points to their nearest active hider.
    const h = compassGame({}, { hiders: 2 })
    const denner = h.denner()
    const near = h.hider(0)
    const far = h.hider(1)
    h.advanceToHunt()
    h.place(denner, IIT)
    h.moveTo(near, 50, 0)
    h.moveTo(far, 0, 300)
    h.advance(6)
    expect(compassOf(h.view(denner))?.band).toBe('hot')

    h.moveTo(near, 400, 0)
    h.moveTo(far, 0, 40)
    h.advance(6)
    expect(compassOf(h.view(denner))?.band).toBe('hot')
  })

  it('sends tracked_start and tracked_end to the affected hider only', () => {
    // SPEC 3.2: only the targeted hider gets "You're being tracked"; the old
    // target gets "No longer tracked".
    const h = compassGame({}, { hiders: 2 })
    const denner = h.denner()
    const first = h.hider(0)
    const second = h.hider(1)
    // Position the hiders relative to the denner's *start* so the first compass
    // publish already targets `first`; moving the denner during headstart would
    // pause the countdown.
    const dennerPos = h.truePos.get(denner) as LatLng
    h.place(first, offsetM(dennerPos, 50, 0))
    h.place(second, offsetM(dennerPos, 0, 300))
    h.advanceToHunt()
    h.advance(6)

    expect(h.hasNotice(first, 'tracked_start')).toBe(true)
    expect(h.hasNotice(second, 'tracked_start')).toBe(false)

    h.clearNotices()
    h.place(first, offsetM(dennerPos, 400, 0))
    h.place(second, offsetM(dennerPos, 0, 40))
    h.advance(6)

    expect(h.hasNotice(first, 'tracked_end')).toBe(true)
    expect(h.hasNotice(first, 'tracked_start')).toBe(false)
    expect(h.hasNotice(second, 'tracked_start')).toBe(true)
    expect(h.hasNotice(denner, 'tracked_start')).toBe(false)
    expect(h.hasNotice(denner, 'tracked_end')).toBe(false)
  })

  it('gives the tracked hider the meter of the nearest denner tracking them', () => {
    // SPEC 3.2: a hider sees the meter for the nearest denner tracking them.
    const h = compassGame({}, { hiders: 1, denners: 2 })
    const near = h.denner(0)
    const far = h.denner(1)
    const hider = h.hider()
    h.advanceToHunt()
    h.place(hider, IIT)
    h.moveTo(near, 20, 0)
    h.moveTo(far, 0, 200)
    h.advance(6)

    expect(h.view(hider).tracked?.band).toBe('burning')

    h.moveTo(near, 400, 0)
    h.advance(6)
    expect(h.view(hider).tracked?.band).toBe('cold')
  })

  it('lets multiple denners track different hiders independently', () => {
    // SPEC 3.2: multiple denners each track their own nearest hider.
    const h = compassGame({}, { hiders: 2, denners: 2 })
    const d0 = h.denner(0)
    const d1 = h.denner(1)
    const h0 = h.hider(0)
    const h1 = h.hider(1)
    h.advanceToHunt()
    h.place(d0, IIT)
    h.moveTo(h0, 20, 0)
    h.moveTo(h1, 0, 320)
    h.moveTo(d1, 0, 300)
    h.advance(6)

    expect(compassOf(h.view(d0))?.band).toBe('burning')
    expect(compassOf(h.view(d1))?.band).toBe('burning')

    h.moveTo(h1, 0, 550)
    h.advance(6)
    expect(compassOf(h.view(d0))?.band).toBe('burning')
    expect(compassOf(h.view(d1))?.band).toBe('cold')
  })

  it('works in hide & seek too, pointing at the nearest active hider', () => {
    // SPEC 3.2: H&S compass toggle; each denner points at their nearest active hider.
    const h = buildGame({
      mode: 'hide_seek',
      hiders: 1,
      denners: 1,
      settings: { headstartSec: 5 },
    })
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    h.moveTo(denner, 100, 0)
    h.advance(6)

    expect(compassOf(h.view(denner))?.band).toBe('warm')
    expect(h.hasNotice(hider, 'tracked_start')).toBe(true)
  })
})
