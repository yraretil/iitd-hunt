import { describe, expect, it } from 'vitest'
import {
  buildGame,
  defaultSettings,
  flagsOf,
  must,
  noticeField,
  phaseDeadline,
  PRESETS,
} from './harness'

describe('lifecycle', () => {
  it('stays in lobby until startGame, then enters headstart and sets the phase deadline', () => {
    // SPEC 4: lobby, then start. DESIGN: phase = lobby|headstart|hunt|ended.
    const h = buildGame({ hiders: 2, denners: 1, start: false, settings: { headstartSec: 300 } })
    expect(h.view(h.hostId).phase).toBe('lobby')

    const start = h.now
    h.start()

    const v = h.view(h.hostId)
    expect(v.phase).toBe('headstart')
    expect(phaseDeadline(v)).toBe(start + 300_000)
    expect(v.hidersLeft).toBe(2)
  })

  it('headstart lasts exactly headstartSec (+/- 1 s)', () => {
    // SPEC 2.1.1: headstart default 5 min; DESIGN: endsAt = start + headstartSec + pauses.
    const h = buildGame({ hiders: 1, denners: 1, settings: { headstartSec: 10 } })
    h.advance(9)
    expect(h.phase()).toBe('headstart')
    h.advance(2)
    expect(h.phase()).toBe('hunt')
  })

  it('uses a 10 minute manhunt headstart and a 5 minute H&S headstart by default', () => {
    // SPEC 2.1.1 / 2.2: default headstarts are 5 min and 10 min.
    expect(defaultSettings('hide_seek').headstartSec).toBe(300)
    expect(defaultSettings('manhunt').headstartSec).toBe(600)
    expect(PRESETS.classic_manhunt.headstartSec).toBe(600)
  })

  it('pauses the countdown while a denner is definitely outside the count circle', () => {
    // SPEC 2.1.1 / DESIGN: countdown pauses while ANY denner is outside (dwell exitDwellSec).
    const h = buildGame({ hiders: 2, denners: 1, settings: { headstartSec: 300 } })
    const denner = h.denner()
    const initialEnd = must(phaseDeadline(h.view(h.hostId)))

    // The count circle anchors on post-start fixes during the first 15 s, so
    // move only after that window; 40 m east is definitely outside a 30 m
    // circle at 5 m accuracy.
    h.advance(15)
    h.moveTo(denner, 60 + 40, 200)
    h.advance(20)

    expect(h.view(h.hostId).paused).toBe(true)
    const pausedEnd = must(phaseDeadline(h.view(h.hostId)))
    expect(pausedEnd).toBeGreaterThan(initialEnd)

    // Return inside; the countdown resumes and the end shifts by the paused time.
    h.moveTo(denner, 60, 200)
    h.advance(2)
    expect(h.view(h.hostId).paused).toBe(false)
    const resumedEnd = must(phaseDeadline(h.view(h.hostId)))
    const shift = resumedEnd - initialEnd
    expect(shift).toBeGreaterThanOrEqual(5_000)
    expect(shift).toBeLessThanOrEqual(20_000)
  })

  it('emits the count circle banner on leave and return, visible to everyone', () => {
    // SPEC 2.1.1: everyone gets a "denner left the count circle" banner until they return.
    const h = buildGame({ hiders: 1, denners: 1, settings: { headstartSec: 300 } })
    const denner = h.denner()
    const hider = h.hider()
    h.advance(15) // close the anchoring window on the denner's spawn
    h.clearNotices()

    h.moveTo(denner, 60 + 40, 200)
    h.advance(12)

    expect(h.hasNotice(hider, 'count_circle_left')).toBe(true)
    expect(h.hasNotice(h.hostId, 'count_circle_left')).toBe(true)
    expect(flagsOf(h, hider, denner)).toContain('left_count_circle')

    h.moveTo(denner, 60, 200)
    h.advance(2)

    expect(h.hasNotice(hider, 'count_circle_back')).toBe(true)
    expect(flagsOf(h, hider, denner)).not.toContain('left_count_circle')
  })

  it('does not pause when the denner fix accuracy overlaps the count circle', () => {
    // SPEC 6.3 / DESIGN: definitely-outside is distance - accuracy > radius;
    // accuracy > 50 is ignored for rules.
    const h = buildGame({ hiders: 1, denners: 1, settings: { headstartSec: 300 } })
    const denner = h.denner()
    h.advance(15) // anchor the circle while the fix is still accurate
    h.moveTo(denner, 60 + 20, 200, 60)
    h.advance(45)

    expect(h.view(h.hostId).paused).toBe(false)
    expect(h.hasNotice(h.hider(), 'count_circle_left')).toBe(false)
    expect(h.phase()).toBe('headstart')
  })

  it('ends on the time limit with hiders winning when at least one hider is active', () => {
    // SPEC 3.6: time up with >= 1 active hider -> hiders win.
    const h = buildGame({ hiders: 2, denners: 1, settings: { headstartSec: 5, timeLimitSec: 60 } })
    h.advance(90)

    const v = h.view(h.hostId)
    expect(v.phase).toBe('ended')
    const over = h.noticesFor(h.hider(), 'game_over')
    expect(over.length).toBeGreaterThan(0)
  })

  it('host end_game ends the game as aborted', () => {
    // DESIGN: host `end_game` -> winner 'aborted', phase 'ended', notice game_over.
    const h = buildGame({ hiders: 1, denners: 1, settings: { headstartSec: 300 } })
    h.clearNotices()
    const out = h.host({ kind: 'end_game' })
    expect(out.rejected).toBeUndefined()

    expect(h.phase()).toBe('ended')
    const over = h.noticesFor(h.hostId, 'game_over')
    expect(over.length).toBeGreaterThan(0)
    expect(over.map((n) => noticeField(n, 'winner'))).toContain('aborted')
  })

  it('transfers host when the host leaves the lobby', () => {
    // SPEC 4 / DESIGN removePlayer: host is transferred if the host leaves.
    const h = buildGame({ hiders: 2, denners: 1, start: false })
    const oldHost = h.hostId
    const next = h.players[1] as string
    h.remove(oldHost)

    const row = h.view(next).players.find((p: { id: string }) => p.id === next)
    expect(row?.isHost).toBe(true)
  })
})
