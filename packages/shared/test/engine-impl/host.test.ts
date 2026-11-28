import { describe, expect, it } from 'vitest'
import { buildGame, must } from '../engine/harness'
import { step } from '../../src/index'

describe('host transfer', () => {
  it('moves host to the next player mid-game and the new host can act', () => {
    const h = buildGame({ mode: 'manhunt', hiders: 2, denners: 1 })
    h.advanceToHunt()
    const oldHost = h.hostId
    const next = h.players[1]!
    const before = must(h.view(next).phaseEndsAt)

    h.remove(oldHost)
    expect(h.st.hostId).toBe(next)
    expect(h.view(next).players.find((p) => p.id === next)?.isHost).toBe(true)
    expect(h.st.phase).toBe('hunt')
    expect(h.view(next).phaseEndsAt).toBe(before)

    const oldAct = step(
      h.st,
      { type: 'host', playerId: oldHost, action: { kind: 'end_game' } },
      h.now,
    )
    expect(oldAct.rejected?.reason).toBe('not_host')

    const end = step(
      h.st,
      { type: 'host', playerId: next, action: { kind: 'end_game' } },
      h.now,
    )
    expect(end.rejected).toBeUndefined()
    expect(h.st.phase).toBe('ended')
    expect(h.st.winner).toBe('aborted')
  })

  it('kicks a player and transfers host if the host kicks themself', () => {
    const h = buildGame({ mode: 'manhunt', hiders: 2, denners: 1, start: false })
    const host = h.hostId
    const kick = h.host({ kind: 'kick', target: host })
    expect(kick.rejected).toBeUndefined()
    expect(h.st.players.has(host)).toBe(false)
    expect(h.st.hostId).not.toBe(host)
    expect(h.st.hostId.length).toBeGreaterThan(0)
  })
})
