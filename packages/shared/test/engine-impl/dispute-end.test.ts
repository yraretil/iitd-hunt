import { describe, expect, it } from 'vitest'
import { buildGame, must, noticeField, pendingTagOf } from '../engine/harness'

function disputeGame() {
  const h = buildGame({
    mode: 'manhunt',
    hiders: 2,
    denners: 1,
    settings: {
      headstartSec: 5,
      timeLimitSec: 900,
      tagRadius: 10,
      tagConfirmSec: 20,
    },
  })
  h.advanceToHunt()
  const denner = h.denner()
  const tagged = h.hider(1)
  h.moveTo(denner, 0, 0)
  h.moveTo(tagged, 5, 0)
  h.moveTo(h.hider(0), 300, 0)
  h.intent(denner, { kind: 'tag' })
  const tagId = must(pendingTagOf(h, tagged)).tagId
  return { h, denner, tagged, tagId }
}

describe('tag disputes', () => {
  it('keeps the disputing hider active and lets the host overturn', () => {
    const { h, tagged, tagId } = disputeGame()
    const out = h.intent(tagged, { kind: 'tag_response', tagId, accept: false })
    expect(out.rejected).toBeUndefined()

    h.advance(25) // far past tagConfirmSec, still inside tagDisputeSec
    expect(h.view(tagged).me.status).toBe('active')
    expect(pendingTagOf(h, tagged)).toBeNull()
    expect(h.noticesFor(h.hostId, 'dispute').length).toBeGreaterThan(0)
    expect(h.view(h.hostId).disputes?.map((d) => d.tagId)).toContain(tagId)

    const resolve = h.host({ kind: 'resolve_dispute', tagId, upheld: false })
    expect(resolve.rejected).toBeUndefined()
    expect(h.view(tagged).me.status).toBe('active')
    expect(pendingTagOf(h, tagged)).toBeNull()
    expect(h.view(h.hostId).disputes ?? []).toEqual([])
    expect(h.noticesFor(tagged, 'eliminated').length).toBe(0)
  })

  it('eliminates on an upheld dispute and refuses a second resolution', () => {
    const { h, tagged, tagId } = disputeGame()
    h.intent(tagged, { kind: 'tag_response', tagId, accept: false })
    h.host({ kind: 'resolve_dispute', tagId, upheld: true })

    expect(h.view(tagged).me.role).toBe('spectator')
    expect(h.view(tagged).me.status).toBe('eliminated')
    expect(h.noticesFor(h.hostId, 'player_caught').map((n) => noticeField(n, 'name'))).toContain(
      h.nameOf(tagged),
    )

    const again = h.host({ kind: 'resolve_dispute', tagId, upheld: true })
    expect(again.rejected?.reason).toBe('not_disputed')
  })

  it('ends on time with a pending tag: the hider survives and hiders win', () => {
    const h = buildGame({
      mode: 'manhunt',
      hiders: 1,
      denners: 1,
      settings: {
        headstartSec: 5,
        timeLimitSec: 60,
        tagRadius: 10,
        tagConfirmSec: 60,
      },
    })
    h.advanceToHunt()
    h.advance(50)
    const denner = h.denner()
    const hider = h.hider()
    h.moveTo(denner, -150, -80)
    h.intent(denner, { kind: 'tag' })
    expect(pendingTagOf(h, hider)).not.toBeNull()

    h.advance(6)
    expect(h.phase()).toBe('ended')
    expect(h.view(hider).me.role).toBe('hider')
    expect(h.view(hider).me.status).toBe('active')
    expect(pendingTagOf(h, hider)).toBeNull()
    expect(h.noticesFor(hider, 'game_over').map((n) => noticeField(n, 'winner'))).toContain(
      'hiders',
    )
  })
})
