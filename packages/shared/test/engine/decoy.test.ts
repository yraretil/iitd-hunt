import { describe, expect, it } from 'vitest'
import {
  blobsOf,
  buildGame,
  distanceM,
  must,
  type DeepPartial,
  type GameSettings,
  type LatLng,
} from './harness'

function decoyGame(mode: 'hide_seek' | 'manhunt', settings: DeepPartial<GameSettings> = {}) {
  return buildGame({
    mode,
    hiders: 1,
    denners: 1,
    settings: {
      headstartSec: 5,
      timeLimitSec: 900,
      tracking: 'live_blob',
      decoys: 1,
      decoyDurationSec: 180,
      decoyMinM: 80,
      decoyMaxM: 200,
      decoyCompassSec: 60,
      ...settings,
    },
  })
}

describe('decoy ping', () => {
  it('adds a fake blob 80-200 m from the hider, inside the zone, for 180 s', () => {
    // SPEC 3.3: fake blob at random point 80-200 m from the hider, inside the
    // zone, for 3 min.
    const h = decoyGame('hide_seek')
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    h.advance(6)
    const real = h.truePos.get(hider) as LatLng
    expect(blobsOf(h, denner).length).toBe(1)

    const out = h.intent(hider, { kind: 'decoy' })
    expect(out.rejected).toBeUndefined()
    h.advance(6)

    const blobs = blobsOf(h, denner)
    expect(blobs.length).toBe(2)
    const distances = blobs.map((b) => distanceM(b.circle.center, real))
    const decoyDistance = distances.find((d) => d >= 79.5 && d <= 200.5)
    expect(decoyDistance).toBeDefined()
    expect(distances.filter((d) => d <= 60.5).length).toBe(1)

    const decoy = must(
      blobs.find((b) => {
        const d = distanceM(b.circle.center, real)
        return d >= 79.5 && d <= 200.5
      }),
    )
    const zone = must(h.view(hider).zone)
    expect(distanceM(zone.center, decoy.circle.center)).toBeLessThanOrEqual(zone.radius)

    h.advance(181)
    expect(blobsOf(h, denner).length).toBe(1)
  })

  it('is indistinguishable from a real blob in its JSON shape', () => {
    // SPEC 3.3 / DESIGN: identical to a real blob; opaque id, no name/player id.
    const h = decoyGame('hide_seek')
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    h.advance(6)
    h.intent(hider, { kind: 'decoy' })
    h.advance(6)

    const real = h.truePos.get(hider) as LatLng
    const blobs = blobsOf(h, denner)
    const fake = must(
      blobs.find((b) => distanceM(b.circle.center, real) >= 79.5),
    )
    const genuine = must(
      blobs.find((b) => distanceM(b.circle.center, real) < 60.5),
    )

    expect(Object.keys(fake).sort()).toEqual(Object.keys(genuine).sort())
    expect(Object.keys(fake.circle).sort()).toEqual(Object.keys(genuine.circle).sort())
    expect(Object.keys(fake.circle.center).sort()).toEqual(['lat', 'lng'])
    expect(fake.circle.radius).toBe(genuine.circle.radius)
    expect(fake.id).not.toBe(genuine.id)
    expect(JSON.stringify(fake)).not.toContain(hider)
    expect(JSON.stringify(fake)).not.toContain(h.nameOf(hider))
  })

  it('decrements the decoy counter and refuses a second use', () => {
    // SPEC 3.3: each hider has D decoys (default 1).
    const h = decoyGame('hide_seek')
    const hider = h.hider()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    h.intent(hider, { kind: 'decoy' })
    h.advance(6)

    expect(h.view(hider).me.decoysLeft).toBe(0)
    const second = h.intent(hider, { kind: 'decoy' })
    expect(second.rejected?.playerId).toBe(hider)
  })
})

describe('decoy order (H3)', () => {
  it('publishes blobs sorted by opaque id, so a decoy is not always last', () => {
    // Old behaviour appended real blobs first and decoys last, so every entry
    // at index >= hidersLeft was a decoy. Sort by random id and test the
    // distribution of the decoy's index over many seeds.
    const positions = [0, 0, 0]
    const samples = 300
    for (let seed = 1; seed <= samples; seed++) {
      const game = buildGame({
        mode: 'hide_seek',
        hiders: 2,
        denners: 1,
        seed,
        settings: { headstartSec: 5, timeLimitSec: 900, decoys: 1 },
      })
      const denner = game.denner()
      for (const [index, hider] of game.hiders.entries()) {
        game.moveTo(hider, index * 80, 0)
        game.intent(hider, { kind: 'lock' })
      }
      game.advanceToHunt()
      game.advance(6)
      const owner = game.hider(0)
      game.intent(owner, { kind: 'decoy' })
      game.advance(6)

      const blobs = blobsOf(game, denner)
      expect(blobs.length).toBe(3)
      const ids = blobs.map((b) => b.id)
      expect(ids).toEqual([...ids].sort())

      const decoyId = must(game.st.decoys[0]).id
      const index = blobs.findIndex((b) => b.id === decoyId)
      expect(index).toBeGreaterThanOrEqual(0)
      positions[index] = (positions[index] ?? 0) + 1
    }
    // Uniform enough that no position is a rare exception; deterministic seeds.
    for (const count of positions) expect(count).toBeGreaterThan(samples * 0.2)
  })
})

describe('decoy ping: hot/cold redirect', () => {
  it('redirects the tracking denner compass for 60 s in hot_cold manhunt', () => {
    // SPEC 3.3: in Hot/Cold-only Manhunt a decoy redirects the compass of the
    // denner tracking them to the decoy point for 60 s.
    const h = decoyGame('manhunt', { tracking: 'hot_cold', decoyCompassSec: 60 })
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 20, 0)
    h.advance(6)
    expect(h.view(denner).compass?.band).toBe('burning')

    const out = h.intent(hider, { kind: 'decoy' })
    expect(out.rejected).toBeUndefined()
    h.advance(7)
    expect(h.view(denner).compass?.band).not.toBe('burning')

    h.advance(60)
    expect(h.view(denner).compass?.band).toBe('burning')
  })
})
