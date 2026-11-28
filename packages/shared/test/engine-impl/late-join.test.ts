import { describe, expect, it } from 'vitest'
import { blobsOf, buildGame, must, noticeField, pendingTagOf } from '../engine/harness'
import { addPlayer } from '../../src/index'

describe('late join', () => {
  it('protects a hide-and-seek hider: invisible, untaggable, then auto-locked', () => {
    const h = buildGame({
      mode: 'hide_seek',
      hiders: 1,
      denners: 1,
      settings: {
        headstartSec: 5,
        timeLimitSec: 900,
        lateJoin: { enabled: true, as: 'hider', protectSec: 10 },
      },
    })
    const denner = h.denner()
    h.advanceToHunt()
    const late = 'late1'
    h.joinAt(late, 150, 150, 'LateOne')

    const v = h.view(late)
    expect(v.me.role).toBe('hider')
    expect(must(v.me.protectedUntil)).toBe(h.now + 10_000)
    expect(v.me.lock ?? null).toBeNull()
    expect(blobsOf(h, denner).length).toBe(1)

    h.place(denner, must(h.truePos.get(late)))
    h.intent(denner, { kind: 'tag' })
    expect(pendingTagOf(h, late)).toBeNull()
    expect(h.noticesFor(denner, 'tag_result').map((n) => noticeField(n, 'result'))).toContain('miss')

    h.advance(11)
    expect(h.view(late).me.protectedUntil ?? null).toBeNull()
    expect(h.view(late).me.lock).not.toBeNull()
    expect(blobsOf(h, denner).length).toBe(2)
  })

  it('lets a late denner start with no count circle and tag immediately', () => {
    const h = buildGame({
      mode: 'manhunt',
      hiders: 2,
      denners: 1,
      settings: {
        headstartSec: 5,
        timeLimitSec: 900,
        lateJoin: { enabled: true, as: 'denner', protectSec: 10 },
      },
    })
    h.advanceToHunt()
    const late = 'late1'
    h.joinAt(late, 0, 0, 'LateDenner')
    const view = h.view(late)
    expect(view.me.role).toBe('denner')
    expect(view.countCircles.length).toBe(0)
    expect(view.me.tagCooldownUntil ?? null).toBeNull()
    expect((view.denners ?? []).map((d) => d.id)).toContain(late)

    const target = h.hider(0)
    h.moveTo(late, -150, -80)
    h.intent(late, { kind: 'tag' })
    expect(pendingTagOf(h, target)).not.toBeNull()
  })

  it('rejects late joins when disabled and when the room is full', () => {
    const closed = buildGame({
      mode: 'manhunt',
      hiders: 1,
      denners: 1,
      settings: { headstartSec: 5, timeLimitSec: 900 },
    })
    closed.advanceToHunt()
    const refused = addPlayer(closed.st, { id: 'x', name: 'Extra' }, closed.now)
    expect(refused.rejected?.reason).toBe('late_join_closed')

    const full = buildGame({
      mode: 'manhunt',
      hiders: 1,
      denners: 1,
      settings: {
        headstartSec: 5,
        timeLimitSec: 900,
        maxPlayers: 2,
        lateJoin: { enabled: true, as: 'hider', protectSec: 10 },
      },
    })
    full.advanceToHunt()
    const noRoom = addPlayer(full.st, { id: 'y', name: 'Extra' }, full.now)
    expect(noRoom.rejected?.reason).toBe('full')
  })
})
