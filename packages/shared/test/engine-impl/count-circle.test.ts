import { describe, expect, it } from 'vitest'
import { buildGame, distanceM, IIT, must, offsetM } from '../engine/harness'

type Harness = ReturnType<typeof buildGame>

function countCircle(h: Harness) {
  return h.view(h.hostId).countCircles[0] ?? null
}

describe('count circle anchoring', () => {
  it('ignores a stale lobby fix and anchors on post-start fixes at the real spot', () => {
    const h = buildGame({
      hiders: 1,
      denners: 1,
      start: false,
      settings: { headstartSec: 300 },
    })
    const denner = h.denner()
    const real = offsetM(IIT, 60, 200)

    // A lobby fix roughly 260 m from where the denner actually starts counting.
    h.place(denner, offsetM(IIT, 300, 300), 5)
    h.start()
    h.place(denner, real, 5)

    const first = must(countCircle(h))
    expect(first.anchored).toBe(false)
    expect(distanceM(first.circle.center, real)).toBeLessThan(2)

    h.advance(30)

    expect(h.view(h.hostId).paused).toBe(false)
    expect(h.hasNotice(h.hider(), 'count_circle_left')).toBe(false)
    const settled = must(countCircle(h))
    expect(settled.anchored).toBe(true)
    expect(distanceM(settled.circle.center, real)).toBeLessThan(2)
  })

  it('recentres on the best-accuracy fix during the anchoring window', () => {
    const h = buildGame({
      hiders: 1,
      denners: 1,
      start: false,
      settings: { headstartSec: 300 },
    })
    const denner = h.denner()
    h.place(denner, offsetM(IIT, 60, 200), 5)
    h.start()

    const coarse = offsetM(IIT, 100, 200)
    const fine = offsetM(IIT, 60, 200)
    h.place(denner, coarse, 40)
    h.place(denner, fine, 8)
    expect(distanceM(must(countCircle(h)).circle.center, fine)).toBeLessThan(1)

    // A later fix with worse accuracy must not move the centre.
    h.place(denner, coarse, 45)
    expect(distanceM(must(countCircle(h)).circle.center, fine)).toBeLessThan(1)
    h.advance(5)
    expect(distanceM(must(countCircle(h)).circle.center, fine)).toBeLessThan(1)

    // The window closes on the best fix; a better fix afterwards is too late.
    h.advance(15)
    expect(must(countCircle(h)).anchored).toBe(true)
    h.place(denner, offsetM(IIT, 200, 200), 2)
    expect(distanceM(must(countCircle(h)).circle.center, fine)).toBeLessThan(1)
  })

  it('pauses after exitDwellSec when the anchored denner walks away', () => {
    const h = buildGame({
      hiders: 1,
      denners: 1,
      settings: { headstartSec: 300, antiCheat: { exitDwellSec: 10 } },
    })
    const denner = h.denner()
    h.advance(20)
    expect(must(countCircle(h)).anchored).toBe(true)

    h.moveTo(denner, 120, 200) // 60 m east of the 30 m circle
    h.advance(9)
    expect(h.view(h.hostId).paused).toBe(false)

    h.advance(1)
    expect(h.view(h.hostId).paused).toBe(true)
  })

  it('never pauses before an anchor exists', () => {
    const h = buildGame({
      hiders: 1,
      denners: 1,
      start: false,
      settings: { headstartSec: 300 },
    })
    const denner = h.denner()
    h.place(denner, offsetM(IIT, 300, 300), 5)
    h.start()

    // No fixes at all after the start: there is nothing trustworthy to anchor to.
    h.advance(30, { fixes: false })

    expect(countCircle(h)?.anchored).toBe(false)
    expect(h.view(h.hostId).paused).toBe(false)
    expect(h.hasNotice(h.hider(), 'count_circle_left')).toBe(false)
  })

  it('anchors on the first usable fix after the window when none arrived during it', () => {
    const h = buildGame({
      hiders: 1,
      denners: 1,
      start: false,
      settings: { headstartSec: 300, antiCheat: { exitDwellSec: 10 } },
    })
    const denner = h.denner()
    h.place(denner, offsetM(IIT, 300, 300), 5)
    h.start()
    h.advance(20, { fixes: false })
    expect(countCircle(h)?.anchored).toBe(false)

    const real = offsetM(IIT, 60, 200)
    h.place(denner, real, 8)
    const anchored = must(countCircle(h))
    expect(anchored.anchored).toBe(true)
    expect(distanceM(anchored.circle.center, real)).toBeLessThan(1)

    h.moveTo(denner, 120, 200)
    h.advance(10)
    expect(h.view(h.hostId).paused).toBe(true)
  })
})
