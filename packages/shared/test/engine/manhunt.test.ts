import { describe, expect, it } from 'vitest'
import {
  blobsOf,
  buildGame,
  distanceM,
  type DeepPartial,
  type GameSettings,
  type LatLng,
} from './harness'

function manhunt(settings: DeepPartial<GameSettings> = {}, seed = 1) {
  return buildGame({
    mode: 'manhunt',
    hiders: 1,
    denners: 1,
    seed,
    settings: { headstartSec: 5, timeLimitSec: 600, ...settings },
  })
}

type Sample = { at: number; center: LatLng; id: string }

function sampleBlobs(h: ReturnType<typeof manhunt>, hider: string, denner: string, seconds: number): Sample[] {
  const samples: Sample[] = []
  for (let i = 0; i < seconds; i++) {
    h.advance(1)
    const blobs = blobsOf(h, denner)
    expect(blobs.length).toBe(1)
    const blob = blobs[0]!
    expect(blob.circle.radius).toBe(h.settings.blobRadius)
    samples.push({ at: h.now, center: { ...blob.circle.center }, id: blob.id })

    const real = h.truePos.get(hider) as LatLng
    expect(distanceM(blob.circle.center, real)).toBeLessThanOrEqual(
      h.settings.blobRadius + 0.5,
    )
  }
  return samples
}

function publishes(samples: Sample[]): Sample[] {
  const out: Sample[] = []
  for (const s of samples) {
    const prev = out[out.length - 1]
    if (!prev || distanceM(prev.center, s.center) > 0.01) out.push(s)
  }
  return out
}

describe('manhunt: live blob', () => {
  it('keeps the real position inside the published blob on every update', () => {
    // SPEC 2.2: live blob shown continuously; DESIGN fuzz: real position always inside blob.
    const h = manhunt()
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    const samples = sampleBlobs(h, hider, denner, 60)

    expect(publishes(samples).length).toBeGreaterThanOrEqual(5)
  })

  it('never publishes the real dot as the blob centre', () => {
    // SPEC 1 / 2.2: exact hider coordinates are never shown, blob is fuzzy.
    const h = manhunt()
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    const samples = sampleBlobs(h, hider, denner, 60)
    const real = h.truePos.get(hider) as LatLng

    for (const s of samples) {
      expect(distanceM(s.center, real)).toBeGreaterThan(0.01)
    }
  })

  it('refreshes published centres at no more than 1 / blobUpdateSec', () => {
    // SPEC 2.2: updates at most every 5 s. DESIGN: projections only change on cadence.
    const h = manhunt({ blobUpdateSec: 5 })
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    const changed = publishes(sampleBlobs(h, hider, denner, 60))

    expect(changed.length).toBeGreaterThanOrEqual(6)
    for (let i = 1; i < changed.length; i++) {
      const gap = (changed[i] as Sample).at - (changed[i - 1] as Sample).at
      expect(gap).toBeGreaterThanOrEqual(5_000)
    }
  })

  it('drifts smoothly: consecutive published centres move less than a few metres', () => {
    // DESIGN fuzz: bounded random-velocity walk, max drift speed ~0.4 m/s.
    const h = manhunt()
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    const changed = publishes(sampleBlobs(h, hider, denner, 60))

    for (let i = 1; i < changed.length; i++) {
      const step = distanceM((changed[i - 1] as Sample).center, (changed[i] as Sample).center)
      expect(step).toBeLessThanOrEqual(3)
    }
  })

  it('uses one stable opaque blob id for the whole game', () => {
    // DESIGN: manhunt blob id is per game; no hider id/name in the payload.
    const h = manhunt()
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    const samples = sampleBlobs(h, hider, denner, 40)
    const ids = new Set(samples.map((s) => s.id))
    expect(ids.size).toBe(1)

    const id = samples[0]!.id
    const blob = blobsOf(h, denner)[0]!
    expect(JSON.stringify(blob)).not.toContain(hider)
    expect(JSON.stringify(blob)).not.toContain(h.nameOf(hider))
    expect(id.length).toBeGreaterThan(0)
  })

  it('follows a moving hider without exposing the real position', () => {
    // SPEC 2.2: continuous tracking, still fuzzed.
    const h = manhunt()
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()

    h.moveTo(hider, 200, 100)
    h.advance(6)
    const blob = blobsOf(h, denner)[0]!
    const real = h.truePos.get(hider) as LatLng
    expect(distanceM(blob.circle.center, real)).toBeLessThanOrEqual(h.settings.blobRadius + 0.5)
    expect(distanceM(blob.circle.center, real)).toBeGreaterThan(0.01)
  })
})

describe('manhunt: hot/cold only', () => {
  it('publishes no blobs in hot_cold tracking mode', () => {
    // SPEC 2.2: Hot/Cold only = no blobs; denners use the compass.
    const h = manhunt({ tracking: 'hot_cold' })
    const denner = h.denner()
    h.advanceToHunt()
    h.advance(6)

    expect(blobsOf(h, denner).length).toBe(0)
    expect(h.view(denner).compass ?? null).not.toBeNull()
  })
})

describe('manhunt: no lock semantics', () => {
  it('never gives manhunt hiders a hide circle', () => {
    // SPEC 2.2: no hide circles, no relocations in manhunt.
    const h = manhunt()
    const hider = h.hider()
    h.advanceToHunt()
    h.advance(10)
    expect(h.view(hider).me.lock ?? null).toBeNull()
    expect(h.view(hider).me.relocationsLeft ?? 0).toBe(0)
  })
})
