import { describe, expect, it } from 'vitest'
import {
  buildGame,
  flagsOf,
  IIT,
  offsetM,
  type DeepPartial,
  type GameSettings,
} from './harness'

function acGame(settings: DeepPartial<GameSettings> = {}) {
  return buildGame({
    mode: 'manhunt',
    hiders: 1,
    denners: 1,
    settings: { headstartSec: 5, timeLimitSec: 900, ...settings },
  })
}

describe('anti-cheat: location', () => {
  it('flags location_off after 30 s without a fix, then eliminates after 120 s', () => {
    // SPEC 6.4: no update for 30 s -> flag; after 2 min -> eliminated.
    const h = acGame()
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    h.clearNotices()

    h.advance(29, { skip: [hider] })
    expect(flagsOf(h, denner, hider)).not.toContain('location_off')

    h.advance(2, { skip: [hider] })
    expect(flagsOf(h, denner, hider)).toContain('location_off')
    expect(h.hasNotice(denner, 'flag')).toBe(true)
    expect(h.view(hider).me.status).toBe('active')

    h.advance(95, { skip: [hider] }) // 126 s since the last fix
    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.noticesFor(hider, 'eliminated').length).toBeGreaterThan(0)
  })

  it('flags a location_lost report without waiting for the timeout', () => {
    // DESIGN: `location_lost` counts as location off (client-reported permission/services).
    const h = acGame()
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    h.clearNotices()

    h.locationLost(hider, 'services_off')
    h.advance(31, { skip: [hider] })

    expect(flagsOf(h, denner, hider)).toContain('location_off')
  })
})

describe('anti-cheat: mocked fixes', () => {
  it('flags mock_location and does not eliminate by default', () => {
    // SPEC 6.4: mocked flag, optional auto-eliminate toggle (default off).
    const h = acGame()
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    const pos = h.truePos.get(hider)!
    h.sendFixRaw(hider, { lat: pos.lat, lng: pos.lng, accuracy: 5, ts: h.now, mocked: true })
    h.advance(1, { fixes: false })

    expect(flagsOf(h, denner, hider)).toContain('mock_location')
    expect(h.view(hider).me.status).toBe('active')
  })

  it('eliminates a mocked fix when mockAutoEliminate is on', () => {
    // SPEC 6.4: optional auto-eliminate toggle.
    const h = acGame({ antiCheat: { mockAutoEliminate: true } })
    const hider = h.hider()
    h.advanceToHunt()
    const pos = h.truePos.get(hider)!
    h.sendFixRaw(hider, { lat: pos.lat, lng: pos.lng, accuracy: 5, ts: h.now, mocked: true })
    h.advance(2, { fixes: false })

    expect(h.view(hider).me.status).toBe('eliminated')
  })
})

describe('anti-cheat: impossible speed', () => {
  it('flags sustained impossible speed, does not eliminate, and clears when it stops', () => {
    // SPEC 6.4: > maxSpeedMps sustained -> flag. DESIGN: flags clear when condition clears.
    const h = acGame({ antiCheat: { maxSpeedMps: 12, speedSustainSec: 10 } })
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    h.clearNotices()

    for (let i = 0; i < 14; i++) {
      h.place(hider, offsetM(IIT, -300 + i * 100, 0)) // 100 m per fix, 1 s apart
      h.advance(1, { skip: [hider] })
    }

    expect(flagsOf(h, denner, hider)).toContain('speed')
    expect(h.view(hider).me.status).toBe('active')

    // Stop moving: 0 m/s for 31 s, past the 30 s displacement window.
    for (let i = 0; i < 31; i++) h.advance(1)
    expect(flagsOf(h, denner, hider)).not.toContain('speed')
  })

  it('flags a single 400 m teleport immediately, without waiting for sustain', () => {
    // M2: one impossible hop is a flag, not a 10 s average.
    const h = acGame()
    const hider = h.hider()
    const denner = h.denner()
    h.advanceToHunt()
    h.clearNotices()

    h.place(hider, offsetM(IIT, -300, 0))
    h.advance(1, { skip: [hider] })
    h.place(hider, offsetM(IIT, 100, 0)) // 400 m in one server second
    h.advance(1, { fixes: false })

    expect(flagsOf(h, denner, hider)).toContain('speed')
    expect(h.view(hider).me.status).toBe('active')
  })

  it('does not let a future-dated client timestamp freeze later fixes', () => {
    // M2: fix.ts is clamped to the server clock, so a far-future timestamp
    // cannot make every later real fix look old and be ignored forever.
    const h = acGame()
    const hider = h.hider()
    h.advanceToHunt()
    const start = h.truePos.get(hider)!

    h.sendFixRaw(hider, {
      lat: start.lat,
      lng: start.lng,
      accuracy: 5,
      ts: h.now + 3_600_000,
    })
    const moved = offsetM(IIT, 200, 0)
    h.truePos.set(hider, moved)
    h.advance(6) // real fixes resume; the clamped +5 s window has elapsed

    expect(h.view(hider).me.status).not.toBe('eliminated')
    const engineFix = h.st.players.get(hider)?.lastFix
    expect(engineFix?.lat).toBeCloseTo(moved.lat, 5)
  })
})

describe('anti-cheat: low accuracy', () => {
  it('does not eliminate on a single bad fix', () => {
    // SPEC 6.3: a single accuracy > maxAccuracyM sample is flagged, never a
    // direct elimination.
    const h = buildGame({
      mode: 'hide_seek',
      hiders: 1,
      denners: 1,
      settings: { headstartSec: 5, antiCheat: { maxAccuracyM: 50 } },
    })
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    h.moveTo(hider, 200, 0, 80)
    h.advance(1)

    expect(flagsOf(h, denner, hider)).toContain('low_accuracy')
    expect(h.view(hider).me.status).toBe('active')
  })

  it('escalates a persistent low-accuracy run to location_off and elimination', () => {
    // H2: 60 s of unusable fixes is indistinguishable from lost location, and
    // must not be permanent immunity from the hide-circle/zone rules.
    const h = buildGame({
      mode: 'hide_seek',
      hiders: 1,
      denners: 1,
      settings: {
        headstartSec: 5,
        antiCheat: { maxAccuracyM: 50, locationOffEliminateSec: 120 },
      },
    })
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    h.moveTo(hider, 200, 0, 80) // 200 m outside the hide circle, 80 m accuracy
    h.advance(61)

    expect(flagsOf(h, denner, hider)).toContain('low_accuracy')
    expect(flagsOf(h, denner, hider)).toContain('location_off')
    expect(h.view(hider).me.status).toBe('active')

    h.advance(121)
    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.noticesFor(hider, 'eliminated').length).toBeGreaterThan(0)
  })

  it('returns to normal play once a usable fix arrives', () => {
    const h = buildGame({
      mode: 'hide_seek',
      hiders: 1,
      denners: 1,
      settings: { headstartSec: 5, antiCheat: { maxAccuracyM: 50 } },
    })
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    h.moveTo(hider, 0, 0, 80)
    h.advance(61)
    expect(flagsOf(h, denner, hider)).toContain('location_off')

    h.moveTo(hider, 0, 0, 5)
    h.advance(1)
    expect(flagsOf(h, denner, hider)).not.toContain('location_off')

    h.advance(120)
    expect(h.view(hider).me.status).toBe('active')
  })
})
