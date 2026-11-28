import { describe, expect, it } from 'vitest'
import { blobsOf, buildGame, circleContainsCircle, must } from '../engine/harness'
import type { Harness } from '../engine/harness'

function blackoutGame(seed = 1) {
  return buildGame({
    mode: 'hide_seek',
    hiders: 1,
    denners: 1,
    seed,
    settings: {
      headstartSec: 5,
      timeLimitSec: 600,
      hideRadius: 30,
      blobRadius: 60,
      shrink: {
        enabled: true,
        phases: 1,
        intervalSec: 60,
        factor: 0.5,
        minRadius: 150,
        announceLeadSec: 20,
        outsidePenalty: 'eliminate',
        outsideGraceSec: 10,
        blackoutSec: 30,
        freezeSec: 5,
        freezeRadius: 15,
      },
      antiCheat: { exitDwellSec: 5 },
    },
  })
}

describe('blackout timeline', () => {
  it('blinds denners, freezes them, exposes denner positions, then republishes', () => {
    const h = blackoutGame()
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    h.advanceUntil((x) => x.view(hider).blackout !== null, 120)
    const start = h.now
    const hiderView = h.view(hider)
    expect(hiderView.blackout?.until).toBe(start + 30_000)
    expect((hiderView.denners ?? []).map((d) => d.id)).toContain(denner)
    expect(hiderView.freezeCircles.length).toBe(1)
    expect(hiderView.freezeCircles[0]!.until).toBe(start + 5_000)
    expect(blobsOf(h, denner).length).toBe(0)
    expect(h.view(denner).compass ?? null).toBeNull()

    // Lock again inside the new zone; the blackout allows exactly one relock.
    const zone = must(h.view(hider).zone)
    h.place(hider, zone.center)
    expect(h.intent(hider, { kind: 'lock' }).rejected).toBeUndefined()
    expect(h.intent(hider, { kind: 'lock' }).rejected?.reason).toBe('already_locked')

    h.advance(5) // freeze ends, blackout continues
    expect(h.view(hider).freezeCircles.length).toBe(0)
    expect(h.view(hider).blackout).not.toBeNull()

    h.advanceUntil((x) => x.view(hider).blackout === null, 60)
    expect(h.view(hider).me.status).toBe('active')
    expect(blobsOf(h, denner).length).toBe(1)
    expect(h.view(denner).compass ?? null).not.toBeNull()
  })

  it('eliminates a hider whose hide circle is outside the new zone at blackout end', () => {
    let chosen: Harness | null = null
    for (let seed = 1; seed <= 16 && chosen === null; seed += 1) {
      const candidate = blackoutGame(seed)
      const hider = candidate.hider()
      candidate.moveTo(hider, 560, 0)
      candidate.intent(hider, { kind: 'lock' })
      candidate.advanceToHunt()
      candidate.advanceUntil((x) => x.view(hider).blackout !== null, 120)
      const zone = must(candidate.view(hider).zone)
      const lock = must(candidate.view(hider).me.lock)
      if (!circleContainsCircle(zone, { center: lock.center, radius: lock.radius })) {
        chosen = candidate
      }
    }
    expect(chosen).not.toBeNull()
    const h = chosen as Harness
    const hider = h.hider()

    h.advanceUntil((x) => x.view(hider).blackout === null, 60)
    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.noticesFor(hider, 'eliminated').length).toBeGreaterThan(0)
  })
})
