import { describe, expect, it } from 'vitest'
import { buildGame, must, noticeField, pendingTagOf } from '../engine/harness'

describe('zombie conversion', () => {
  it('retargets compass and tracked notices when a hider becomes a denner', () => {
    const h = buildGame({
      mode: 'manhunt',
      hiders: 2,
      denners: 1,
      settings: { headstartSec: 5, timeLimitSec: 900, zombie: true, tagRadius: 10 },
    })
    h.advanceToHunt()
    const denner = h.denner()
    const first = h.hider(0)
    const second = h.hider(1)
    h.moveTo(denner, 0, 0)
    h.moveTo(first, 5, 0)
    h.moveTo(second, 320, 0)
    h.advance(6)
    expect(h.view(denner).compass?.band).toBe('burning')
    h.clearNotices()

    h.intent(denner, { kind: 'tag' })
    const tagId = must(pendingTagOf(h, first)).tagId
    h.intent(first, { kind: 'tag_response', tagId, accept: true })
    expect(h.view(first).me.role).toBe('denner')

    h.advance(6)
    expect(h.view(first).compass ?? null).not.toBeNull()
    expect(h.view(denner).compass?.band).toBe('freezing')
    expect(h.hasNotice(first, 'tracked_end')).toBe(true)
    expect(h.hasNotice(second, 'tracked_start')).toBe(true)
    expect((h.view(denner).denners ?? []).map((d) => d.id)).toContain(first)
  })

  it('ends the game for denners when the last hider is converted', () => {
    const h = buildGame({
      mode: 'manhunt',
      hiders: 1,
      denners: 1,
      settings: { headstartSec: 5, timeLimitSec: 900, zombie: true, tagRadius: 10 },
    })
    h.advanceToHunt()
    const denner = h.denner()
    const hider = h.hider()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 5, 0)
    h.intent(denner, { kind: 'tag' })
    const tagId = must(pendingTagOf(h, hider)).tagId
    h.intent(hider, { kind: 'tag_response', tagId, accept: true })

    expect(h.st.phase).toBe('ended')
    expect(h.view(hider).hidersLeft).toBe(0)
    expect(
      h.noticesFor(hider, 'game_over').map((n) => noticeField(n, 'winner')),
    ).toContain('denners')
  })
})
