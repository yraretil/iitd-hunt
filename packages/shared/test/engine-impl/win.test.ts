import { describe, expect, it } from 'vitest'
import { buildGame, must, noticeField } from '../engine/harness'
import { startGame } from '../../src/index'

describe('win conditions', () => {
  it('ends at the final zone boundary with hiders winning when one survives', () => {
    const h = buildGame({
      mode: 'manhunt',
      hiders: 1,
      denners: 1,
      settings: {
        headstartSec: 5,
        timeLimitSec: 600,
        shrink: {
          enabled: true,
          phases: 1,
          intervalSec: 60,
          factor: 0.5,
          minRadius: 100,
          announceLeadSec: 20,
          outsideGraceSec: 10,
          blackoutSec: 30,
          freezeSec: 5,
        },
      },
    })
    h.advanceToHunt()
    const release = must(h.st.huntStartedAt)
    h.advance(61)
    h.place(h.hider(), must(h.view(h.hider()).zone).center)
    h.advance(70)

    expect(h.st.phase).toBe('ended')
    expect(h.st.endsAt).toBe(release + 120_000)
    expect(h.st.endedAt).toBe(release + 120_000)
    expect(
      h.noticesFor(h.hider(), 'game_over').map((n) => noticeField(n, 'winner')),
    ).toContain('hiders')
  })

  it('ends immediately for denners when the last hider leaves', () => {
    const h = buildGame({ mode: 'manhunt', hiders: 1, denners: 1 })
    h.advanceToHunt()
    const denner = h.denner()
    h.remove(h.hider())

    expect(h.st.phase).toBe('ended')
    expect(h.st.winner).toBe('denners')
    expect(
      h.noticesFor(denner, 'game_over').map((n) => noticeField(n, 'winner')),
    ).toContain('denners')
  })

  it('ends for hiders when the only denner leaves', () => {
    const h = buildGame({ mode: 'manhunt', hiders: 2, denners: 1 })
    h.advanceToHunt()
    const hider = h.hider()
    h.remove(h.denner())

    expect(h.st.phase).toBe('ended')
    expect(h.st.winner).toBe('hiders')
    expect(
      h.noticesFor(hider, 'game_over').map((n) => noticeField(n, 'winner')),
    ).toContain('hiders')
  })

  it('keeps going while another denner is still hunting', () => {
    const h = buildGame({ mode: 'hide_seek', hiders: 2, denners: 2 })
    h.advanceToHunt()
    h.remove(h.denner())

    expect(h.st.phase).toBe('hunt')
  })

  it('refuses to start a game with no hiders', () => {
    const h = buildGame({ mode: 'manhunt', hiders: 2, denners: 1, start: false })
    const out = startGame(h.st, { dennerIds: [...h.players] }, h.now)
    expect(out.rejected?.reason).toBe('no_hiders')
    expect(h.st.phase).toBe('lobby')
  })
})
