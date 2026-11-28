import { describe, expect, it } from 'vitest'
import {
  allowedCoordinateKeys,
  blobsOf,
  buildGame,
  clientJson,
  collectLatLngs,
  coordKey,
  distanceM,
  must,
  pendingTagOf,
  type GameSettings,
  type Harness,
  type PlayerId,
  type DeepPartial,
} from './harness'

function zombieGame(zombie: boolean, settings: DeepPartial<GameSettings> = {}) {
  return buildGame({
    mode: 'manhunt',
    hiders: 2,
    denners: 1,
    settings: {
      headstartSec: 5,
      timeLimitSec: 900,
      zombie,
      tagRadius: 10,
      tagConfirmSec: 20,
      ...settings,
    },
  })
}

function catchHider(h: Harness, denner: PlayerId, hider: PlayerId, other: PlayerId): void {
  h.advanceToHunt()
  h.moveTo(denner, 0, 0)
  h.moveTo(hider, 5, 0)
  h.moveTo(other, 300, 0)
  h.intent(denner, { kind: 'tag' })
  const tagId = must(pendingTagOf(h, hider)).tagId
  const out = h.intent(hider, { kind: 'tag_response', tagId, accept: true })
  expect(out.rejected).toBeUndefined()
  // A caught hider leaves the hider count either way (zombie -> denner, else spectator).
  expect(h.view(hider).hidersLeft).toBe(1)
}

describe('zombie mode', () => {
  it('converts a caught hider into a denner', () => {
    // SPEC 3.4 / DESIGN: zombie on -> role = 'denner'.
    const h = zombieGame(true)
    const denner = h.denner()
    const hider = h.hider(0)
    const other = h.hider(1)
    catchHider(h, denner, hider, other)

    expect(h.view(hider).me.role).toBe('denner')
    const row = h.view(hider).players.find((p: { id: string }) => p.id === hider)
    expect(row?.role).toBe('denner')
    expect(h.view(hider).hidersLeft).toBe(1)
  })

  it('gives the zombie the denner compass', () => {
    // SPEC 3.4: caught hiders become denners with full abilities/visibility.
    const h = zombieGame(true)
    const denner = h.denner()
    const hider = h.hider(0)
    const other = h.hider(1)
    catchHider(h, denner, hider, other)

    h.advance(6)
    expect(h.view(hider).compass ?? null).not.toBeNull()
  })

  it('lets the zombie tag the remaining hider', () => {
    // SPEC 3.4: full abilities includes tagging.
    const h = zombieGame(true)
    const denner = h.denner()
    const hider = h.hider(0)
    const other = h.hider(1)
    catchHider(h, denner, hider, other)

    h.moveTo(hider, 305, 0) // other is at 300,0
    const out = h.intent(hider, { kind: 'tag' })
    expect(out.rejected).toBeUndefined()

    expect(h.view(other).me.status).toBe('pending_tag')
    expect(pendingTagOf(h, other)).not.toBeNull()
  })

  it('lists the zombie among denner positions for teammates', () => {
    // DESIGN: denners always see other denners' exact positions.
    const h = zombieGame(true)
    const denner = h.denner()
    const hider = h.hider(0)
    const other = h.hider(1)
    catchHider(h, denner, hider, other)
    h.advance(2)

    const denners = h.view(denner).denners ?? []
    const ids = denners.map((d: { id: string }) => d.id)
    expect(ids).toContain(hider)
    expect(ids).toContain(denner)
  })
})

describe('zombie mode off', () => {
  it('makes the caught hider a spectator', () => {
    // SPEC 3.4: zombie off -> caught players become spectators.
    const h = zombieGame(false)
    const denner = h.denner()
    const hider = h.hider(0)
    const other = h.hider(1)
    catchHider(h, denner, hider, other)

    expect(h.view(hider).me.role).toBe('spectator')
    expect(h.view(hider).me.status).toBe('eliminated')
  })

  it('spectators see the denner view but never hider coordinates', () => {
    // SPEC 3.4 + DESIGN: spectators see blobs, denner positions, no hider coords.
    const h = zombieGame(false)
    const denner = h.denner()
    const hider = h.hider(0)
    const other = h.hider(1)
    catchHider(h, denner, hider, other)
    h.advance(6)

    const v = h.view(hider)
    expect(blobsOf(h, hider).length).toBeGreaterThan(0)
    expect((v.denners ?? []).map((d: { id: string }) => d.id)).toContain(denner)
    expect(v.compass ?? null).toBeNull()
    expect(v.me.lock ?? null).toBeNull()

    const raw = clientJson(v)
    const allowed = allowedCoordinateKeys(v)
    const real = h.truePos.get(other)!
    for (const p of collectLatLngs(raw)) {
      if (distanceM(p, real) < 1) {
        expect(allowed.has(coordKey(p))).toBe(true)
      }
    }
  })
})
