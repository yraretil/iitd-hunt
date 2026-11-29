import { describe, expect, it } from 'vitest'
import {
  buildGame,
  must,
  noticeField,
  pendingTagOf,
  type DeepPartial,
  type GameSettings,
} from './harness'

function tagGame(
  settings: DeepPartial<GameSettings> = {},
  counts: { hiders?: number; denners?: number } = {},
) {
  return buildGame({
    mode: 'manhunt',
    hiders: counts.hiders ?? 2,
    denners: counts.denners ?? 1,
    settings: {
      headstartSec: 5,
      timeLimitSec: 900,
      zombie: false,
      tagRadius: 10,
      tagConfirmSec: 20,
      tagMissCooldownSec: 30,
      ...settings,
    },
  })
}

describe('tagging: hit test', () => {
  it('hits a hider inside tagRadius and puts them in pending_tag', () => {
    // SPEC 3.5: server checks any active hider within tag radius; nearest gets
    // "Tagged by <name>: Confirm / Dispute".
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(0)
    const other = h.hider(1)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 5, 0)
    h.moveTo(other, 300, 0)
    h.clearNotices()

    const out = h.intent(denner, { kind: 'tag' })
    expect(out.rejected).toBeUndefined()

    expect(h.view(hider).me.status).toBe('pending_tag')
    const pending = must(pendingTagOf(h, hider))
    expect(typeof pending.tagId).toBe('string')

    const tagged = h.noticesFor(hider, 'tagged')
    expect(tagged.length).toBe(1)
    expect(noticeField(tagged[0]!, 'byName')).toBe(h.nameOf(denner))
    expect(noticeField(tagged[0]!, 'autoConfirmAt')).toBe(h.now + 20_000)

    const result = h.noticesFor(denner, 'tag_result')
    expect(result.length).toBe(1)
    expect(JSON.stringify(result[0])).toContain('hit')
    expect(pendingTagOf(h, other)).toBeNull()
  })

  it('allows accuracy to extend the tag radius', () => {
    // DESIGN tag hit test: distance <= tagRadius + min(15, hypot(accD, accH)).
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(0)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0, 10)
    h.moveTo(hider, 18, 0, 10) // 10 + min(15, 14.14) = 24.14 >= 18
    h.moveTo(h.hider(1), 300, 0)
    const out = h.intent(denner, { kind: 'tag' })

    expect(out.rejected).toBeUndefined()
    expect(h.view(hider).me.status).toBe('pending_tag')
  })

  it('misses when accuracy does not bridge the gap', () => {
    // SPEC 3.5 / DESIGN: same allowance, but 30 m is beyond 10 + 14.14.
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(0)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0, 10)
    h.moveTo(hider, 30, 0, 10)
    h.moveTo(h.hider(1), 300, 0)
    h.clearNotices()
    h.intent(denner, { kind: 'tag' })

    expect(h.view(hider).me.status).toBe('active')
    expect(pendingTagOf(h, hider)).toBeNull()
    const result = h.noticesFor(denner, 'tag_result')
    expect(JSON.stringify(result[0])).toContain('miss')
  })

  it('tags the nearest eligible hider when several are in range', () => {
    // SPEC 3.5 / DESIGN: nearest wins.
    const h = tagGame()
    const denner = h.denner()
    const near = h.hider(0)
    const far = h.hider(1)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(near, 4, 0)
    h.moveTo(far, 8, 0)
    h.intent(denner, { kind: 'tag' })

    expect(h.view(near).me.status).toBe('pending_tag')
    expect(h.view(far).me.status).toBe('active')
  })

  it('does not tag during headstart', () => {
    // DESIGN: tags only in the hunt phase.
    const h = tagGame({ headstartSec: 300 })
    const denner = h.denner()
    const hider = h.hider(0)
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 3, 0)
    h.clearNotices()
    h.intent(denner, { kind: 'tag' })

    // Refused or ignored: the observable rule is that no tag exists during headstart.
    expect(pendingTagOf(h, hider)).toBeNull()
    expect(h.noticesFor(hider, 'tagged').length).toBe(0)
  })
})

describe('tagging: cooldowns', () => {
  it('sets a 30 s cooldown after a miss and rejects tags while cooling', () => {
    // SPEC 3.5: miss -> Tag button 30 s cooldown.
    const h = tagGame()
    const denner = h.denner()
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(h.hider(0), 300, 0)
    h.moveTo(h.hider(1), 350, 0)

    h.intent(denner, { kind: 'tag' })
    const cooldown = must(h.view(denner).me.tagCooldownUntil)
    expect(cooldown).toBeGreaterThan(h.now + 29_000)
    expect(cooldown).toBeLessThanOrEqual(h.now + 30_000)

    const second = h.intent(denner, { kind: 'tag' })
    expect(second.rejected?.playerId).toBe(denner)

    h.advance(31)
    const third = h.intent(denner, { kind: 'tag' })
    expect(third.rejected).toBeUndefined()
  })

  it('sets a 5 s cooldown after a hit', () => {
    // DESIGN: hit -> 5 s cooldown (the hider still has to confirm).
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(0)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 5, 0)
    h.moveTo(h.hider(1), 300, 0)
    h.intent(denner, { kind: 'tag' })

    const cooldown = must(h.view(denner).me.tagCooldownUntil)
    expect(cooldown).toBeGreaterThan(h.now)
    expect(cooldown).toBeLessThanOrEqual(h.now + 5_000)

    const again = h.intent(denner, { kind: 'tag' })
    expect(again.rejected?.playerId).toBe(denner)
  })
})

describe('tagging: confirmation and disputes', () => {
  it('eliminates the hider when they accept', () => {
    // SPEC 3.5: hit -> Confirm / Dispute. Zombie off -> spectator (eliminated).
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(1)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 5, 0)
    h.moveTo(h.hider(0), 300, 0)
    h.intent(denner, { kind: 'tag' })
    const tagId = must(pendingTagOf(h, hider)).tagId
    h.clearNotices()

    const out = h.intent(hider, { kind: 'tag_response', tagId, accept: true })
    expect(out.rejected).toBeUndefined()

    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.allNotices.some((n) => n.notice.type === 'player_caught')).toBe(true)
    expect(h.view(h.hostId).hidersLeft).toBe(1)
  })

  it('auto-confirms after tagConfirmSec without a response', () => {
    // SPEC 3.5: auto-confirms after 20 s.
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(1)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 5, 0)
    h.moveTo(h.hider(0), 300, 0)
    h.intent(denner, { kind: 'tag' })

    h.advance(19)
    expect(h.view(hider).me.status).toBe('pending_tag')
    h.advance(2)
    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.view(h.hostId).hidersLeft).toBe(1)
  })

  it('dispute returns the hider to active and goes to the host', () => {
    // H1: disputing is a review request, not immunity. The hider is playable
    // immediately while the host still rules on the tag.
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(1)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 5, 0)
    h.moveTo(h.hider(0), 300, 0)
    h.intent(denner, { kind: 'tag' })
    const tagId = must(pendingTagOf(h, hider)).tagId
    h.clearNotices()

    h.intent(hider, { kind: 'tag_response', tagId, accept: false })
    expect(h.view(hider).me.status).toBe('active')
    expect(pendingTagOf(h, hider)).toBeNull()
    expect(h.noticesFor(h.hostId, 'dispute').length).toBeGreaterThan(0)
    expect(h.view(h.hostId).disputes?.map((d) => d.tagId)).toContain(tagId)

    h.advance(59)
    expect(h.view(hider).me.status).toBe('active')
    expect(h.view(hider).me.status).not.toBe('eliminated')
  })

  it('auto-upstands a disputed tag after tagDisputeSec', () => {
    // H1: host silence must not make a hider permanently immune.
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(1)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 5, 0)
    h.moveTo(h.hider(0), 300, 0)
    h.intent(denner, { kind: 'tag' })
    const tagId = must(pendingTagOf(h, hider)).tagId
    h.intent(hider, { kind: 'tag_response', tagId, accept: false })
    h.clearNotices()

    h.advance(61)
    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.view(h.hostId).disputes ?? []).toEqual([])
    expect(h.noticesFor(h.hostId, 'dispute_resolved').length).toBeGreaterThan(0)
  })

  it('lets a second tag stand immediately on a disputing hider', () => {
    // H1: re-tagging a disputed hider is evidence, not a rules violation.
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(1)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 5, 0)
    h.moveTo(h.hider(0), 300, 0)
    h.intent(denner, { kind: 'tag' })
    const tagId = must(pendingTagOf(h, hider)).tagId
    h.intent(hider, { kind: 'tag_response', tagId, accept: false })

    h.advance(6) // clear the 5 s hit cooldown
    h.moveTo(denner, 5, 0)
    h.moveTo(hider, 5, 0)
    h.intent(denner, { kind: 'tag' })

    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.view(h.hostId).disputes ?? []).toEqual([])
  })

  it('does not let a host hider clear a tag against themselves', () => {
    // H1: a host who is the disputing hider cannot self-clear; the timeout
    // upholds the tag instead.
    const h = tagGame()
    const denner = h.denner()
    const host = h.hostId
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(host, 5, 0)
    h.moveTo(h.hider(1), 300, 0)
    h.intent(denner, { kind: 'tag' })
    const tagId = must(pendingTagOf(h, host)).tagId
    h.intent(host, { kind: 'tag_response', tagId, accept: false })

    const out = h.host({ kind: 'resolve_dispute', tagId, upheld: false })
    expect(out.rejected?.reason).toBe('host_cannot_resolve')
    expect(h.view(host).me.status).toBe('active')

    h.advance(61)
    expect(h.view(host).me.status).toBe('eliminated')
  })

  it('host can uphold a dispute, eliminating the hider', () => {
    // SPEC 3.5 / SPEC 4: host resolves disputes.
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(1)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 5, 0)
    h.moveTo(h.hider(0), 300, 0)
    h.intent(denner, { kind: 'tag' })
    const tagId = must(pendingTagOf(h, hider)).tagId
    h.intent(hider, { kind: 'tag_response', tagId, accept: false })

    const out = h.host({ kind: 'resolve_dispute', tagId, upheld: true })
    expect(out.rejected).toBeUndefined()
    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.view(h.hostId).hidersLeft).toBe(1)
  })

  it('host can overturn a dispute, returning the hider to active', () => {
    // SPEC 3.5: host decides the dispute; an overturned tag is not a catch.
    const h = tagGame()
    const denner = h.denner()
    const hider = h.hider(1)
    h.advanceToHunt()
    h.moveTo(denner, 0, 0)
    h.moveTo(hider, 5, 0)
    h.moveTo(h.hider(0), 300, 0)
    h.intent(denner, { kind: 'tag' })
    const tagId = must(pendingTagOf(h, hider)).tagId
    h.intent(hider, { kind: 'tag_response', tagId, accept: false })

    h.host({ kind: 'resolve_dispute', tagId, upheld: false })

    expect(h.view(hider).me.status).toBe('active')
    expect(pendingTagOf(h, hider)).toBeNull()
    expect(h.view(h.hostId).hidersLeft).toBe(2)
  })
})

describe('tagging: protected late joiners', () => {
  it('cannot tag a protected late-joining hider', () => {
    // SPEC 4 / DESIGN late join: hider is invisible and untaggable until protectSec ends.
    const h = tagGame(
      { lateJoin: { enabled: true, as: 'hider', protectSec: 90 } },
      { hiders: 1 },
    )
    const denner = h.denner()
    h.advanceToHunt()
    h.joinAt('late1', 0, 0)
    const late = 'late1'
    expect(must(h.view(late).me.protectedUntil)).toBeGreaterThan(h.now)

    h.moveTo(denner, 5, 0)
    h.moveTo(late, 0, 0)
    h.clearNotices()
    h.intent(denner, { kind: 'tag' })

    expect(h.view(late).me.status).toBe('active')
    expect(pendingTagOf(h, late)).toBeNull()
    expect(h.noticesFor(late, 'tagged').length).toBe(0)
  })
})
