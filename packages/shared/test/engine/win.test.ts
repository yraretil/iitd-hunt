import { describe, expect, it } from 'vitest'
import {
  buildGame,
  noticeField,
  pendingTagOf,
  must,
  type DeepPartial,
  type GameSettings,
} from './harness'

function winGame(mode: 'hide_seek' | 'manhunt', settings: DeepPartial<GameSettings> = {}) {
  return buildGame({ mode, hiders: 1, denners: 1, settings: { headstartSec: 5, ...settings } })
}

function catchHider(h: ReturnType<typeof winGame>, denner: string, hider: string, other: string) {
  h.moveTo(denner, 0, 0)
  h.moveTo(hider, 5, 0)
  h.moveTo(other, 300, 0)
  h.intent(denner, { kind: 'tag' })
  const tagId = must(pendingTagOf(h, hider)).tagId
  h.intent(hider, { kind: 'tag_response', tagId, accept: true })
  expect(h.view(hider).me.status).toBe('eliminated')
}

function winnerOf(h: ReturnType<typeof winGame>, viewer: string): string {
  const over = h.noticesFor(viewer, 'game_over')
  expect(over.length).toBeGreaterThan(0)
  return String(noticeField(over[0]!, 'winner')).toLowerCase()
}

describe('win conditions', () => {
  it('denners win when every hider is caught', () => {
    // SPEC 3.6: denners win if every hider is caught.
    const h = buildGame({
      mode: 'manhunt',
      hiders: 2,
      denners: 1,
      settings: { headstartSec: 5, timeLimitSec: 900, zombie: false },
    })
    const denner = h.denner()
    const first = h.hider(1)
    const second = h.hider(0)
    h.advanceToHunt()
    catchHider(h, denner, first, second)

    h.advance(6) // clear the 5 s hit cooldown
    h.moveTo(denner, 305, 0)
    h.moveTo(second, 300, 0)
    h.intent(denner, { kind: 'tag' })
    const tagId = must(pendingTagOf(h, second)).tagId
    h.intent(second, { kind: 'tag_response', tagId, accept: true })
    h.advance(2)

    expect(h.view(h.hostId).phase).toBe('ended')
    expect(h.view(h.hostId).hidersLeft).toBe(0)
    expect(winnerOf(h, denner)).toContain('denner')
  })

  it('hiders win when the time limit expires with an active hider', () => {
    // SPEC 3.6: hiders win if >= 1 survives to the end.
    const h = winGame('manhunt', { timeLimitSec: 60 })
    h.advance(75)
    expect(h.view(h.hostId).phase).toBe('ended')
    expect(winnerOf(h, h.denner())).toContain('hider')
  })

  it('host end_game ends as aborted', () => {
    // DESIGN: host end_game -> 'aborted'.
    const h = winGame('manhunt')
    h.clearNotices()
    h.host({ kind: 'end_game' })
    expect(h.view(h.hostId).phase).toBe('ended')
    expect(winnerOf(h, h.denner())).toBe('aborted')
  })

  it('ends at the last shrink plus one interval, with hiders winning', () => {
    // DESIGN: shrink on -> end = last shrinkAt + intervalSec, capped by timeLimit.
    const h = buildGame({
      mode: 'hide_seek',
      hiders: 1,
      denners: 1,
      settings: {
        headstartSec: 5,
        timeLimitSec: 900,
        shrink: {
          enabled: true,
          phases: 1,
          intervalSec: 60,
          factor: 0.6,
          minRadius: 100,
          announceLeadSec: 20,
          blackoutSec: 30,
          freezeSec: 0,
        },
      },
    })
    const hider = h.hider()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    h.advance(100)
    expect(h.view(h.hostId).phase).toBe('hunt')

    h.advance(30) // last shrink at +60, game ends at +120
    expect(h.view(h.hostId).phase).toBe('ended')
    expect(winnerOf(h, h.denner())).toContain('hider')
  })

  it('denners win when the last hider leaves their hide circle', () => {
    // SPEC 2.1.5 + 3.6: exit -> eliminated; with none left, denners win.
    const h = winGame('hide_seek')
    const hider = h.hider()
    const denner = h.denner()
    h.moveTo(hider, 0, 0)
    h.intent(hider, { kind: 'lock' })
    h.advanceToHunt()

    h.moveTo(hider, 100, 0) // 100 m from the lock, accuracy 5
    h.advance(15)

    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.view(h.hostId).phase).toBe('ended')
    expect(winnerOf(h, denner)).toContain('denner')
  })
})
