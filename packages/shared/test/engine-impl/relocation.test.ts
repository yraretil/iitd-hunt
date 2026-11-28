import { describe, expect, it } from 'vitest'
import { buildGame, must } from '../engine/harness'

function relocationGame() {
  const h = buildGame({
    mode: 'hide_seek',
    hiders: 1,
    denners: 1,
    settings: {
      headstartSec: 5,
      timeLimitSec: 900,
      relocations: 3,
      relocationWindowSec: 120,
    },
  })
  const hider = h.hider()
  h.moveTo(hider, 100, 50)
  h.intent(hider, { kind: 'lock' })
  h.advanceToHunt()
  return { h, hider }
}

describe('relocation windows', () => {
  it('refuses a second relocate while the window is already open', () => {
    const { h, hider } = relocationGame()
    expect(h.intent(hider, { kind: 'relocate' }).rejected).toBeUndefined()
    expect(h.view(hider).me.relocationsLeft).toBe(2)

    const second = h.intent(hider, { kind: 'relocate' })
    expect(second.rejected?.reason).toBe('already_relocating')
    expect(h.view(hider).me.relocationsLeft).toBe(2)
  })

  it('eliminates exactly at the end of the window when no new lock arrived', () => {
    const { h, hider } = relocationGame()
    h.intent(hider, { kind: 'relocate' })
    const until = must(h.view(hider).me.relocatingUntil)

    h.advance(119)
    expect(h.view(hider).me.status).toBe('active')
    expect(h.view(hider).me.relocatingUntil).toBe(until)

    h.advance(2)
    expect(h.view(hider).me.status).toBe('eliminated')
    expect(h.noticesFor(hider, 'relocation_expired').length).toBeGreaterThan(0)
  })

  it('clears the window and keeps the counter after a successful re-lock', () => {
    const { h, hider } = relocationGame()
    h.intent(hider, { kind: 'relocate' })
    h.advance(2)
    h.moveTo(hider, 200, 120)
    expect(h.intent(hider, { kind: 'lock' }).rejected).toBeUndefined()

    const view = h.view(hider)
    expect(view.me.relocatingUntil ?? null).toBeNull()
    expect(view.me.relocationsLeft).toBe(2)
    expect(must(view.me.lock).radius).toBe(h.settings.hideRadius)
    h.advance(6)
    expect((h.view(h.denner()).blobs ?? []).some((b) => b.id === must(view.me.lock).blobId)).toBe(
      true,
    )
  })
})
