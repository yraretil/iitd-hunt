import { describe, expect, it } from 'vitest'
import { buildGame, must, phaseDeadline } from '../engine/harness'

describe('headstart pause accounting', () => {
  it('starts only after exitDwellSec and shifts the deadline by the paused span', () => {
    const h = buildGame({
      hiders: 1,
      denners: 1,
      settings: { headstartSec: 300, antiCheat: { exitDwellSec: 10 } },
    })
    const denner = h.denner()
    const initial = must(phaseDeadline(h.view(h.hostId)))
    h.advance(15) // close the anchoring window at the spawn point

    h.moveTo(denner, 100, 200) // 40 m from the 30 m count circle
    h.advance(9)
    expect(h.view(h.hostId).paused).toBe(false)

    h.advance(1) // dwell reached exactly at t = 10 s
    expect(h.view(h.hostId).paused).toBe(true)
    expect(must(phaseDeadline(h.view(h.hostId)))).toBe(initial)

    h.advance(4)
    expect(must(phaseDeadline(h.view(h.hostId)))).toBe(initial + 4_000)

    h.moveTo(denner, 60, 200)
    expect(h.view(h.hostId).paused).toBe(false)
    expect(must(phaseDeadline(h.view(h.hostId)))).toBe(initial + 4_000)
  })

  it('keeps counting paused while any denner is outside and resumes on the last return', () => {
    const h = buildGame({
      hiders: 1,
      denners: 2,
      settings: { headstartSec: 300, antiCheat: { exitDwellSec: 10 } },
    })
    const initial = must(phaseDeadline(h.view(h.hostId)))
    const d0 = h.denner(0)
    const d1 = h.denner(1)
    h.advance(15) // close the anchoring window at both spawn points

    h.moveTo(d0, 100, 200)
    h.moveTo(d1, 60, 240)
    h.advance(11)
    expect(h.view(h.hostId).paused).toBe(true)
    const pausedAt = h.now

    h.advance(4)
    h.moveTo(d0, 60, 200)
    h.advance(5)
    expect(h.view(h.hostId).paused).toBe(true)

    h.moveTo(d1, 130, 200)
    h.advance(1)
    expect(h.view(h.hostId).paused).toBe(false)
    expect(must(phaseDeadline(h.view(h.hostId)))).toBe(initial + 10_000)
  })
})
