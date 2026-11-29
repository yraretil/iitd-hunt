import { describe, expect, it } from 'vitest'
import {
  blobOf,
  blobsOf,
  buildGame,
  circleContainsCircle,
  distanceM,
  lockOf,
  must,
  noticeField,
  offsetM,
  toLocalM,
  type DeepPartial,
  type GameSettings,
  type LatLng,
} from './harness'

function hs(settings: DeepPartial<GameSettings> = {}, opts: { seed?: number; hiders?: number } = {}) {
  return buildGame({
    mode: 'hide_seek',
    hiders: opts.hiders ?? 1,
    denners: 1,
    seed: opts.seed,
    settings: { headstartSec: 10, ...settings },
  })
}

describe('hide & seek: locking and blobs', () => {
  it('lock creates a hide circle of radius hideRadius at the current position', () => {
    // SPEC 2.1.2: Lock spot -> hide circle radius r.
    const h = hs()
    const hider = h.hider()
    h.moveTo(hider, 100, 50)
    const out = h.intent(hider, { kind: 'lock' })

    expect(out.rejected).toBeUndefined()
    const lock = lockOf(h, hider)
    expect(lock.radius).toBe(h.settings.hideRadius)
    expect(distanceM(lock.center, h.truePos.get(hider) as LatLng)).toBeLessThan(1)
    expect(typeof lock.blobId).toBe('string')
    expect(lock.blobId.length).toBeGreaterThan(0)
  })

  it('refuses a lock whose hide circle would cross the zone boundary', () => {
    // DESIGN: lock point must be inside the zone with the whole hide circle inside.
    const h = hs()
    const hider = h.hider()
    h.moveTo(hider, 580, 0) // 580 + 30 > 600
    const out = h.intent(hider, { kind: 'lock' })

    expect(out.rejected?.playerId).toBe(hider)
    expect(h.view(hider).me.lock ?? null).toBeNull()
  })

  it('refuses a lock outside the play area', () => {
    // SPEC 1: play area is the outer boundary.
    const h = hs()
    const hider = h.hider()
    h.moveTo(hider, 900, 0)
    const out = h.intent(hider, { kind: 'lock' })

    expect(out.rejected?.playerId).toBe(hider)
    expect(h.view(hider).me.lock ?? null).toBeNull()
  })

  it('auto-locks an unlocked hider at their position when headstart ends', () => {
    // SPEC 2.1.3: not locked by end of headstart -> auto-locked at current position.
    const h = hs({ headstartSec: 5 })
    const hider = h.hider()
    const before = h.truePos.get(hider) as LatLng

    h.advance(7)

    expect(h.phase()).toBe('hunt')
    const lock = lockOf(h, hider)
    expect(distanceM(lock.center, before)).toBeLessThan(1)
    expect(lock.radius).toBe(h.settings.hideRadius)
  })

  it('clamps an auto-lock outside the zone to the nearest point whose hide circle fits', () => {
    // bugs.md: auto-lock used to accept a spot outside the play area. SPEC 1:
    // the whole hide circle must stay inside the zone.
    const h = hs({ headstartSec: 5 })
    const hider = h.hider()
    h.moveTo(hider, 900, 0) // 300 m beyond the 600 m play area

    h.advance(7)

    const lock = lockOf(h, hider)
    expect(h.phase()).toBe('hunt')
    expect(
      circleContainsCircle(
        { center: h.settings.playArea!.center, radius: h.settings.playArea!.radius },
        { center: lock.center, radius: lock.radius },
      ),
    ).toBe(true)
    // Nearest valid centre is exactly zone radius - hide radius from the centre.
    expect(distanceM(lock.center, h.settings.playArea!.center)).toBeCloseTo(
      h.settings.playArea!.radius - lock.radius,
      0,
    )
    expect(distanceM(lock.center, h.truePos.get(hider) as LatLng)).toBeGreaterThan(250)
    // The published blob still contains the (clamped) hide circle.
    const denner = h.denner()
    const blob = must(blobOf(h, denner, lock.blobId))
    expect(circleContainsCircle(blob.circle, { center: lock.center, radius: lock.radius })).toBe(
      true,
    )
  })

  it('clamps an auto-lock that is inside the zone but too close to its edge', () => {
    const h = hs({ headstartSec: 5 })
    const hider = h.hider()
    h.moveTo(hider, 580, 0) // 580 + 30 > 600
    const position = h.truePos.get(hider) as LatLng

    h.advance(7)

    const lock = lockOf(h, hider)
    expect(distanceM(lock.center, position)).toBeGreaterThan(0)
    expect(
      circleContainsCircle(
        { center: h.settings.playArea!.center, radius: h.settings.playArea!.radius },
        { center: lock.center, radius: lock.radius },
      ),
    ).toBe(true)
    expect(distanceM(lock.center, h.settings.playArea!.center)).toBeCloseTo(570, 0)
  })

  it('publishes a blob per locked hider, radius blobRadius, containing the hide circle (20 seeds)', () => {
    // SPEC 2.1.4: blob centre = lock + offset with |offset| <= B - r; DESIGN fuzz.staticBlobCenter.
    for (let seed = 1; seed <= 20; seed++) {
      const h = hs({ headstartSec: 5 }, { seed })
      const hider = h.hider()
      const denner = h.denner()
      h.moveTo(hider, 120, 60)
      h.intent(hider, { kind: 'lock' })
      h.advance(6) // release

      const lock = lockOf(h, hider)
      const blob = must(blobOf(h, denner, lock.blobId), `seed ${seed}: no blob for lock`)
      expect(blob.circle.radius).toBe(h.settings.blobRadius)
      expect(
        circleContainsCircle(blob.circle, { center: lock.center, radius: lock.radius }),
      ).toBe(true)

      const offset = distanceM(blob.circle.center, lock.center)
      expect(offset).toBeLessThanOrEqual(
        h.settings.blobRadius - h.settings.hideRadius + 0.01,
      )
      expect(offset).toBeGreaterThan(0.001)
    }
  })

  it('keeps the same blob centre for the whole game (offset generated once)', () => {
    // SPEC 6.2 / DESIGN: blob offset generated once per lock, never re-randomised.
    const h = hs()
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    const id = lockOf(h, hider).blobId
    const first = must(blobOf(h, denner, id)).circle.center
    h.advance(40)
    const later = must(blobOf(h, denner, id)).circle.center
    expect(distanceM(first, later)).toBe(0)
  })

  it('blob ids and payloads reveal no hider identity', () => {
    // DESIGN: blobs carry an opaque id and no name or player id.
    const h = hs()
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    const blob = must(blobOf(h, denner, lockOf(h, hider).blobId))
    const json = JSON.stringify(blob)
    expect(json).not.toContain(hider)
    expect(json).not.toContain(h.nameOf(hider))
  })
})

describe('hide & seek: relocation', () => {
  it('opens a window, hides the blob, decrements the counter and toasts denners', () => {
    // SPEC 2.1.6: using a relocation hides the blob and sends "<name> is relocating".
    const h = hs({ relocations: 3, relocationWindowSec: 120 })
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    const oldLock = lockOf(h, hider)
    h.clearNotices()

    const out = h.intent(hider, { kind: 'relocate' })
    expect(out.rejected).toBeUndefined()

    const v = h.view(hider)
    expect(v.me.relocationsLeft).toBe(2)
    expect(must(v.me.relocatingUntil)).toBeGreaterThan(h.now + 110_000)
    expect(must(v.me.relocatingUntil)).toBeLessThanOrEqual(h.now + 120_000)

    h.advance(6)
    expect(blobOf(h, denner, oldLock.blobId)).toBeUndefined()
    const toast = h.noticesFor(denner, 'hider_relocating')
    expect(toast.length).toBeGreaterThan(0)
    expect(noticeField(toast[0]!, 'name')).toBe(h.nameOf(hider))
  })

  it('accepts a new lock during the window, with a new opaque blob id', () => {
    // SPEC 2.1.6: must lock a new spot before the window ends.
    const h = hs({ relocations: 3 })
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    const oldLock = lockOf(h, hider)
    h.intent(hider, { kind: 'relocate' })
    h.advance(2)

    h.moveTo(hider, 200, 120)
    const out = h.intent(hider, { kind: 'lock' })
    expect(out.rejected).toBeUndefined()

    const lock = lockOf(h, hider)
    expect(distanceM(lock.center, h.truePos.get(hider) as LatLng)).toBeLessThan(1)
    expect(lock.blobId).not.toBe(oldLock.blobId)
    expect(h.view(hider).me.relocatingUntil ?? null).toBeNull()
    expect(h.view(hider).me.relocationsLeft).toBe(2)

    h.advance(6)
    expect(blobOf(h, denner, lock.blobId)).toBeTruthy()
  })

  it('refuses to relocate while a denner is inside the hider blob', () => {
    // SPEC 2.1.6: can't relocate while a denner is inside their blob.
    const h = hs({ relocations: 3 })
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    const blob = must(blobOf(h, denner, lockOf(h, hider).blobId))

    h.place(denner, blob.circle.center)
    h.advance(1)
    const out = h.intent(hider, { kind: 'relocate' })

    expect(out.rejected?.playerId).toBe(hider)
    expect(h.view(hider).me.relocatingUntil ?? null).toBeNull()
  })

  it('eliminates a hider who does not re-lock before the window ends', () => {
    // SPEC 2.1.6 / DESIGN: must lock before window end else eliminated.
    const h = hs({ relocations: 3, relocationWindowSec: 120 })
    const hider = h.hider()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    h.intent(hider, { kind: 'relocate' })

    h.advance(122)

    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.allNotices.map((n) => n.notice.type)).toContain('relocation_expired')
    expect(h.noticesFor(hider, 'eliminated').length).toBeGreaterThan(0)
  })

  it('forces relocations to 0 when shrinking is enabled in hide & seek', () => {
    // SPEC 2.1.6 / SPEC 3.1: relocations disabled when shrinking.
    const h = hs({ relocations: 3, shrink: { enabled: true } })
    const hider = h.hider()
    expect(h.settings.relocations).toBe(0)

    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    expect(h.view(hider).me.relocationsLeft).toBe(0)
    const out = h.intent(hider, { kind: 'relocate' })
    expect(out.rejected?.playerId).toBe(hider)
  })
})

describe('hide & seek: leaving the hide circle', () => {
  it('eliminates after exitDwellSec definitely outside, not before', () => {
    // SPEC 2.1.5 + 6.3: leaving the hide circle after release is eliminated,
    // but only after distance - accuracy > radius for 10 continuous seconds.
    const h = hs({ headstartSec: 5 })
    const hider = h.hider()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    h.clearNotices()

    h.moveTo(hider, 170, 50) // 70 m east of the lock, 70 - 5 > 30
    h.advance(6)
    expect(h.view(hider).me.status).toBe('active')

    h.advance(8) // 14 s total
    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.noticesFor(hider, 'eliminated').length).toBeGreaterThan(0)
  })

  it('never eliminates a hider for GPS jitter inside the hide circle', () => {
    // SPEC 6.3: accuracy-aware; jitter inside r cannot be definitely outside.
    const h = hs({ headstartSec: 5 })
    const hider = h.hider()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    const rng = h.rng
    for (let i = 0; i < 60; i++) {
      h.jitterFix(hider, 8, rng)
      h.advance(1, { skip: [hider] })
    }
    expect(h.view(hider).me.status).toBe('active')
  })

  it('never eliminates on fixes worse than maxAccuracyM', () => {
    // SPEC 6.3: accuracy > 50 m is flagged but never used to eliminate.
    const h = hs({ headstartSec: 5 })
    const hider = h.hider()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    h.moveTo(hider, 240, 50, 60) // 140 m from lock, but 60 m accuracy
    h.advance(60)

    expect(h.view(hider).me.status).toBe('active')
    expect(h.noticesFor(hider, 'eliminated').length).toBe(0)
  })

  it('allows free movement inside the hide circle', () => {
    // SPEC 2.1.2: hiders can move freely inside their hide circle for the rest of the game.
    const h = hs({ headstartSec: 5 })
    const hider = h.hider()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    h.moveBy(hider, 15, 0)
    h.advance(30)
    h.moveBy(hider, -10, 10)
    h.advance(30)
    expect(h.view(hider).me.status).toBe('active')
  })
})

describe('hide & seek: proximity alerts', () => {
  it('alerts on blob entry, then stronger on hide-circle entry, with hysteresis', () => {
    // SPEC 2.1.7: alert when a denner enters the blob, stronger when inside the
    // hide circle. DESIGN: enter-only notices, re-armed > 10 m outside.
    const h = hs({ headstartSec: 5 })
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 100, 50)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()
    const lock = lockOf(h, hider)
    const blob = must(blobOf(h, denner, lock.blobId))
    const blobCenter = blob.circle.center
    const local = toLocalM(lock.center, blobCenter)
    const mag = Math.hypot(local.x, local.y)
    const dir = mag > 0.5 ? { x: local.x / mag, y: local.y / mag } : { x: 0, y: 1 }

    const awayFromLock = (d: number): LatLng =>
      offsetM(blobCenter, dir.x * d, dir.y * d)

    // Far away, no alert.
    h.place(denner, awayFromLock(200))
    h.advance(2)
    h.clearNotices()
    expect(h.noticesFor(hider, 'denner_near').length).toBe(0)

    // Inside the blob but outside the hide circle.
    h.place(denner, awayFromLock(h.settings.blobRadius - 5))
    h.advance(2)
    const blobLevels = h
      .noticesFor(hider, 'denner_near')
      .map((n) => noticeField(n, 'level'))
    expect(blobLevels).toContain('blob')

    // At the lock point: stronger circle alert.
    h.place(denner, lock.center)
    h.advance(2)
    const circleLevels = h
      .noticesFor(hider, 'denner_near')
      .map((n) => noticeField(n, 'level'))
    expect(circleLevels).toContain('circle')

    // No spam while the denner stays inside.
    h.clearNotices()
    h.advance(6)
    expect(h.noticesFor(hider, 'denner_near').length).toBe(0)

    // Re-arm after moving well outside, then alert again.
    h.place(denner, awayFromLock(h.settings.blobRadius + 100))
    h.advance(2)
    h.clearNotices()
    h.place(denner, lock.center)
    h.advance(2)
    expect(h.noticesFor(hider, 'denner_near').length).toBeGreaterThan(0)
  })
})
