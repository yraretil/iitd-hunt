import { describe, expect, it } from 'vitest'
import {
  buildGame,
  clientJson,
  distanceM,
  IIT,
  must,
  offsetM,
} from '../engine/harness'
import { step } from '../../src/index'

function scriptedRun(seed: number): string {
  const h = buildGame({
    mode: 'hide_seek',
    hiders: 2,
    denners: 1,
    seed,
    settings: {
      headstartSec: 5,
      timeLimitSec: 300,
      decoys: 2,
      shrink: {
        enabled: true,
        phases: 2,
        intervalSec: 60,
        blackoutSec: 30,
        freezeSec: 5,
        announceLeadSec: 10,
      },
    },
  })
  const hider = h.hider()
  const denner = h.denner()
  h.moveTo(hider, 100, 50)
  h.intent(hider, { kind: 'lock' })
  h.advanceToHunt()
  for (let i = 0; i < 12; i += 1) {
    if (i % 4 === 0) h.moveBy(denner, 12, 6)
    if (i === 3) h.intent(hider, { kind: 'decoy' })
    h.advance(1)
  }
  return JSON.stringify(
    clientJson({
      views: h.players.map((p) => h.view(p)),
      rng: h.st.rng.state(),
      blobs: Array.from(h.st.publishedBlobs.values()),
    }),
  )
}

describe('determinism', () => {
  it('replays identically from the same seed and inputs', () => {
    expect(scriptedRun(9)).toEqual(scriptedRun(9))
    expect(scriptedRun(9)).not.toEqual(scriptedRun(10))
  })

  it('ignores out-of-order location fixes', () => {
    const h = buildGame({ mode: 'manhunt', hiders: 1, denners: 2 })
    h.advanceToHunt()
    const subject = h.denner(1)
    const viewer = h.denner(0)
    const good = offsetM(IIT, 10, 20)
    const bad = offsetM(IIT, -120, -120)
    h.place(subject, good)

    step(
      h.st,
      {
        type: 'location',
        playerId: subject,
        fix: { lat: bad.lat, lng: bad.lng, accuracy: 5, ts: 1 },
      },
      h.now,
    )
    const pos = must(h.view(viewer).denners?.find((d) => d.id === subject)?.pos)
    expect(distanceM(pos, good)).toBeLessThan(0.5)
    expect(distanceM(pos, bad)).toBeGreaterThan(100)
  })

  it('anchors phase timers to exact deadlines across irregular ticks', () => {
    const start = 1_700_000_000_000
    const h = buildGame({
      hiders: 1,
      denners: 1,
      now: start,
      settings: { headstartSec: 5 },
    })
    for (const ms of [1300, 2600, 3900]) {
      h.now = start + ms
      for (const p of h.players) h.sendFix(p)
      h.tickOnly()
    }
    expect(h.phase()).toBe('headstart')
    expect(h.view(h.hostId).phaseEndsAt).toBe(start + 5_000)

    h.now = start + 5200
    for (const p of h.players) h.sendFix(p)
    h.tickOnly()
    expect(h.phase()).toBe('hunt')
    expect(h.st.huntStartedAt).toBe(start + 5_000)
  })
})
