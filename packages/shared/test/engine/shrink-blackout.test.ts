import { describe, expect, it } from 'vitest'
import {
  blobsOf,
  buildGame,
  circleContainsCircle,
  deepMerge,
  destination,
  distanceM,
  lockOf,
  must,
  type DeepPartial,
  type GameSettings,
  type Harness,
} from './harness'

const HUNT = 5

function hsShrink(settings: DeepPartial<GameSettings> = {}, seed = 1) {
  return buildGame({
    mode: 'hide_seek',
    hiders: 1,
    denners: 1,
    seed,
    settings: {
      headstartSec: HUNT,
      timeLimitSec: 900,
      shrink: {
        enabled: true,
        phases: 2,
        intervalSec: 120,
        factor: 0.6,
        minRadius: 100,
        announceLeadSec: 90,
        outsidePenalty: 'eliminate',
        outsideGraceSec: 10,
        blackoutSec: 60,
        freezeSec: 20,
        freezeRadius: 15,
      },
      ...settings,
    },
  })
}

function lockCentre(h: Harness) {
  const lock = lockOf(h, h.hider())
  return { center: lock.center, radius: lock.radius }
}

describe('shrinking zone', () => {
  it('announces the next zone exactly announceLeadSec before the shrink', () => {
    // SPEC 3.1: next zone shown 90 s before.
    const h = hsShrink()
    h.moveTo(h.hider(), 0, 0)
    h.intent(h.hider(), { kind: 'lock' })
    h.advanceToHunt()
    const shrinkAt = h.now + 120_000

    h.advance(25)
    expect(h.view(h.hider()).nextZone ?? null).toBeNull()

    h.advance(5)
    const next = must(h.view(h.hider()).nextZone)
    expect(next.at).toBe(shrinkAt)
    expect(h.hasNotice(h.hider(), 'zone_next')).toBe(true)
  })

  it('swaps to the announced zone at shrinkAt and nests every zone', () => {
    // SPEC 3.1: new centre random but the new circle is fully inside the current zone.
    const h = hsShrink()
    h.moveTo(h.hider(), 0, 0)
    h.intent(h.hider(), { kind: 'lock' })
    h.advanceToHunt()
    const playArea = must(h.view(h.hider()).zone)

    h.advance(31)
    const announced = must(h.view(h.hider()).nextZone).circle
    h.advance(90) // shrinkAt
    expect(h.hasNotice(h.hider(), 'zone_shrink')).toBe(true)

    const z1 = must(h.view(h.hider()).zone)
    expect(distanceM(z1.center, announced.center)).toBeLessThan(0.001)
    expect(z1.radius).toBe(announced.radius)
    expect(circleContainsCircle(playArea, z1)).toBe(true)

    h.advance(120) // second shrink at hunt + 240 s
    const z2 = must(h.view(h.hider()).zone)
    expect(circleContainsCircle(z1, z2)).toBe(true)
  })
})

describe('hide & seek blackout', () => {
  it('blinds denners, freezes them and reveals denner positions to hiders', () => {
    // SPEC 3.1: blackout = denners get nothing, frozen in a freeze circle,
    // hiders see exact locations of every denner.
    const h = hsShrink()
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    h.advance(110)
    expect(h.view(hider).blackout ?? null).toBeNull()
    expect((h.view(hider).denners ?? []).length).toBe(0)

    h.advance(11) // blackout starts at hunt + 120 s
    const shrinkAt = h.now - 1_000

    const dennerView = h.view(denner)
    const blackout = must(dennerView.blackout)
    expect(blackout.until).toBe(shrinkAt + 60_000)
    expect(blobsOf(h, denner).length).toBe(0)
    expect(dennerView.compass ?? null).toBeNull()

    const freeze = must(dennerView.freezeCircles[0])
    expect(freeze.dennerId).toBe(denner)
    expect(freeze.until).toBe(shrinkAt + 20_000)
    expect(freeze.circle.radius).toBe(15)

    const hiderView = h.view(hider)
    expect((hiderView.denners ?? []).length).toBeGreaterThan(0)
    expect((hiderView.denners ?? []).map((d: { id: string }) => d.id)).toContain(denner)

    // Blackout ends: denner vision returns, hiders lose denner positions again.
    h.advance(60)
    expect(h.view(hider).blackout ?? null).toBeNull()
    expect((h.view(hider).denners ?? []).length).toBe(0)
    expect(blobsOf(h, denner).length).toBeGreaterThan(0)
    expect(h.view(denner).compass ?? null).not.toBeNull()
  })

  it('flags a denner who leaves the freeze circle', () => {
    // SPEC 6.4 / DESIGN: leaving the freeze circle is a visible flag.
    const h = hsShrink()
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    h.advance(121) // blackout active, freeze still on (20 s)

    h.moveBy(denner, 60, 0)
    h.advance(12)

    const flags = h
      .view(hider)
      .players.find((p: { id: string }) => p.id === denner)
      ?.flags.map((f: { kind: string }) => f.kind)
    expect(flags).toContain('left_freeze_circle')
  })

  it('lets hiders re-lock once inside the new zone during blackout', () => {
    // SPEC 3.1: every hider can (must, if outside) lock a new spot before blackout ends.
    const h = hsShrink()
    const hider = h.hider()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    h.advance(121)

    const zone = must(h.view(hider).zone)
    h.place(hider, zone.center)
    const out = h.intent(hider, { kind: 'lock' })
    expect(out.rejected).toBeUndefined()

    const lock = lockOf(h, hider)
    expect(distanceM(lock.center, zone.center)).toBeLessThan(1)
    expect(circleContainsCircle(zone, { center: lock.center, radius: lock.radius })).toBe(true)
  })

  it('suspends hide-circle exit checks while the blackout runs', () => {
    // DESIGN: hide-circle exit checks suspended during blackout.
    const h = hsShrink()
    const hider = h.hider()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    h.advance(121)

    h.moveTo(hider, 200, 0)
    h.advance(20)
    expect(h.view(hider).me.status).toBe('active')
    expect(h.noticesFor(hider, 'eliminated').length).toBe(0)
  })

  it('eliminates a hider whose old hide circle is outside the new zone at blackout end', () => {
    // SPEC 3.1: anyone outside the new zone must move and lock, or be eliminated.
    let found: Harness | null = null
    for (let seed = 1; seed <= 40 && found === null; seed++) {
      const h = hsShrink({}, seed)
      const hider = h.hider()
      h.moveTo(hider, 550, 0) // valid: 550 + 30 <= 600
      const out = h.intent(hider, { kind: 'lock' })
      if (out.rejected) continue
      h.advanceToHunt()
      h.advance(31)
      const next = must(h.view(hider).nextZone).circle
      if (!circleContainsCircle(next, lockCentre(h))) found = h
    }
    expect(found).not.toBeNull()
    const h = found as Harness

    // Run to the end of blackout without re-locking.
    h.advance(150)
    expect(h.view(h.hider()).me.status).toBe('eliminated')
    expect(h.noticesFor(h.hider(), 'eliminated').length).toBeGreaterThan(0)
  })
})

describe('manhunt zone penalty', () => {
  function manhuntShrink(overrides: DeepPartial<GameSettings> = {}) {
    const settings: DeepPartial<GameSettings> = {
      headstartSec: HUNT,
      timeLimitSec: 600,
      tracking: 'hot_cold',
      shrink: {
        enabled: true,
        phases: 1,
        intervalSec: 60,
        factor: 0.5,
        minRadius: 100,
        announceLeadSec: 20,
        outsidePenalty: 'eliminate',
        outsideGraceSec: 10,
        blackoutSec: 30,
        freezeSec: 0,
        freezeRadius: 15,
      },
    }
    return buildGame({
      mode: 'manhunt',
      hiders: 1,
      denners: 1,
      settings: deepMerge(settings, overrides),
    })
  }

  it('warns, then eliminates, a hider definitely outside the zone after the grace', () => {
    // SPEC 3.1: outside zone -> warning, grace, eliminated.
    const h = manhuntShrink()
    const hider = h.hider()
    h.advanceToHunt()
    h.advance(61) // shrink at hunt + 60 s
    const zone = must(h.view(hider).zone)

    h.place(hider, destination(zone.center, 90, zone.radius + 80))
    h.advance(12)

    expect(h.noticesFor(hider, 'zone_warning').length).toBeGreaterThan(0)
    expect(must(h.view(hider).me.outsideWarningUntil)).toBeGreaterThan(h.now)

    h.advance(12)
    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.noticesFor(hider, 'eliminated').length).toBeGreaterThan(0)
  })

  it('reveal variant shows a blob in hot_cold instead of eliminating, and clears it on re-entry', () => {
    // SPEC 3.1: host can choose "blob revealed to denners" instead of elimination.
    const h = manhuntShrink({ shrink: { outsidePenalty: 'reveal' } })
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    h.advance(61)
    const zone = must(h.view(hider).zone)
    expect(blobsOf(h, denner).length).toBe(0)

    h.place(hider, destination(zone.center, 90, zone.radius + 80))
    h.advance(25)

    expect(h.view(hider).me.status).toBe('active')
    expect(blobsOf(h, denner).length).toBeGreaterThan(0)

    h.place(hider, zone.center)
    h.advance(12)
    expect(blobsOf(h, denner).length).toBe(0)
  })
})
