import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createLobby,
  deviceId,
  IIT,
  joinLobby,
  offset,
  startTestServer,
  TestClient,
  waitForView,
  type TestServer,
} from './helpers'

const PLAY_AREA = { center: IIT, radius: 600 }

describe('lobbies', () => {
  let app: TestServer

  beforeAll(async () => {
    app = await startTestServer()
  })

  afterAll(async () => {
    await app.close()
  })

  it('creates a private lobby with a 6-character unambiguous code', async () => {
    const { client, lobby } = await createLobby(app, { name: 'Host One', isPublic: false })
    expect(lobby.code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/)
    expect(lobby.isPublic).toBe(false)
    expect(lobby.hostId).toBe(client.playerId)
    expect(lobby.players).toHaveLength(1)
    expect(lobby.players[0]?.isHost).toBe(true)

    const joiner = await joinLobby(app, lobby.code, { name: 'Guest One' })
    const hostUpdate = await client.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.players.length === 2,
      'host sees the join',
    )
    expect(hostUpdate.lobby.hostId).toBe(client.playerId)
    expect(joiner.view).toBeNull()
    client.close()
    joiner.close()
  })

  it('rate-limits join attempts per device and per IP', async () => {
    const limited = await startTestServer({ joinAttemptsPerMinute: 10 })
    try {
      const first = await TestClient.connect(limited)
      const second = await TestClient.connect(limited)
      await first.hello(deviceId(), 'Rate One')
      await second.hello(deviceId(), 'Rate Two')
      // Ten attempts across two devices exhaust the shared per-IP bucket even
      // though each device still has tokens of its own.
      for (let i = 0; i < 5; i++) {
        first.send({ t: 'join_lobby', code: 'AAAAAA' })
        await first.waitForError('join_unavailable')
        second.send({ t: 'join_lobby', code: 'AAAAAA' })
        await second.waitForError('join_unavailable')
      }
      first.send({ t: 'join_lobby', code: 'AAAAAA' })
      const limitedError = await first.waitForError('rate_limited')
      expect(limitedError.code).toBe('rate_limited')
      first.close()
      second.close()
    } finally {
      await limited.close()
    }
  })

  it('lists public lobbies by coarse distance bucket without leaking the play-area centre', async () => {
    const near = await createLobby(app, {
      name: 'Near Host',
      isPublic: true,
      settings: { playArea: { center: offset(0, 2400), radius: 600 } },
    })
    const mid = await createLobby(app, {
      name: 'Mid Host',
      isPublic: true,
      settings: { playArea: { center: offset(1200, 0), radius: 600 } },
    })
    const far = await createLobby(app, {
      name: 'Far Host',
      isPublic: true,
      settings: { playArea: { center: offset(0, 30_000), radius: 600 } },
    })
    const hidden = await createLobby(app, {
      name: 'Private Host',
      isPublic: false,
      settings: { playArea: { center: offset(0, 500), radius: 600 } },
    })
    const noArea = await createLobby(app, {
      name: 'No Area Host',
      isPublic: true,
    })

    const browser = await TestClient.connect(app)
    await browser.hello(deviceId(), 'Browser')
    browser.send({ t: 'list_lobbies', near: IIT })
    const list = await browser.waitForType('lobbies')
    const items = list.items as Array<Record<string, unknown>>

    const nearItem = items.find((item) => item.id === near.lobby.id)
    const midItem = items.find((item) => item.id === mid.lobby.id)
    expect(nearItem).toBeTruthy()
    expect(midItem).toBeTruthy()
    // 1.2 km centre + the fixed 300-600 m lobby offset stays in "1–2 km";
    // 2.4 km + offset always lands in "2–5 km".
    expect(midItem?.distanceBucket).toBe('1–2 km')
    expect(nearItem?.distanceBucket).toBe('2–5 km')
    expect(items.map((item) => item.distanceBucket)).toEqual([
      '1–2 km',
      '2–5 km',
    ])
    expect(nearItem?.code).toBe(near.lobby.code)
    expect(items.some((item) => item.id === far.lobby.id)).toBe(false)
    expect(items.some((item) => item.id === hidden.lobby.id)).toBe(false)
    expect(items.some((item) => item.id === noArea.lobby.id)).toBe(false)

    // The whole payload must not contain a coordinate pair or a play-area
    // centre: listings carry bucketed distances only.
    const serialised = JSON.stringify(items)
    expect(serialised).not.toMatch(/"lat"/)
    expect(serialised).not.toMatch(/"lng"/)
    expect(serialised).not.toMatch(/"center"/)

    browser.close()
    for (const item of [near, mid, far, hidden, noArea]) item.client.close()
  })

  it('transfers host when the host leaves', async () => {
    const { client: alice, lobby } = await createLobby(app, { name: 'Alice H' })
    const bob = await joinLobby(app, lobby.code, { name: 'Bob H' })

    alice.send({ t: 'leave_lobby' })
    const update = await bob.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.hostId === bob.playerId,
      'host transfer',
    )
    expect(update.lobby.hostId).toBe(bob.playerId)
    expect(update.lobby.players).toHaveLength(1)
    expect(update.lobby.players[0]?.isHost).toBe(true)

    // The new host really has host powers.
    bob.send({ t: 'set_play_area', circle: PLAY_AREA })
    await bob.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.settings?.playArea?.radius === 600,
      'new host sets the play area',
    )

    alice.close()
    bob.close()
  })

  it('lets the host kick a member', async () => {
    const { client: host, lobby } = await createLobby(app, { name: 'Kick Host' })
    const guest = await joinLobby(app, lobby.code, { name: 'Kick Guest' })
    const guestId = guest.playerId!

    host.send({ t: 'host', action: { kind: 'kick', target: guestId } })
    await guest.waitForError('kicked')
    const closed = await guest.waitForClose()
    expect(closed.code).toBe(4004)

    const update = await host.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.players.length === 1,
      'kicked player is gone',
    )
    expect(update.lobby.players.map((p: { id: string }) => p.id)).not.toContain(guestId)

    // A kicked player is not auto-reattached on reconnect.
    const back = await TestClient.connect(app)
    await back.hello(guest.deviceId ?? deviceId(), 'Kick Guest')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(back.frames.some((frame) => frame.t === 'lobby' || frame.t === 'view')).toBe(false)
    host.close()
    back.close()
  })

  it('applies host settings patches and rejects non-host changes', async () => {
    const { client: host, lobby } = await createLobby(app, { name: 'Settings Host' })
    const guest = await joinLobby(app, lobby.code, { name: 'Settings Guest' })

    host.send({ t: 'set_play_area', circle: PLAY_AREA })
    await host.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.settings?.playArea?.radius === 600,
      'play area applied',
    )

    host.send({
      t: 'update_settings',
      patch: { mode: 'manhunt', headstartSec: 600, dennerCount: 2 },
    })
    const updated = await host.waitFor(
      (frame) =>
        frame.t === 'lobby' &&
        frame.lobby.settings?.mode === 'manhunt' &&
        frame.lobby.settings?.dennerCount === 2,
      'settings patch applied',
    )
    expect(updated.lobby.settings.headstartSec).toBe(600)
    expect(updated.lobby.settings.playArea.radius).toBe(600)

    guest.send({ t: 'update_settings', patch: { timeLimitSec: 120 } })
    await guest.waitForError('not_host')

    host.send({
      t: 'update_settings',
      patch: {
        compass: {
          enabled: true,
          arrow: true,
          updateSec: 5,
          thresholds: { burning: 500, hot: 75, warm: 150, cold: 300 },
        },
      },
    })
    const invalid = await host.waitForError('invalid_settings')
    expect(invalid.message).toMatch(/thresholds/i)

    host.close()
    guest.close()
  })

  it('removes a lobby member who disconnects for longer than the grace period', async () => {
    const { client: host, lobby } = await createLobby(app, { name: 'Grace Host' })
    const guest = await joinLobby(app, lobby.code, { name: 'Grace Guest' })
    guest.close()

    const update = await host.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.players.length === 1,
      'disconnected member removed after grace',
      5_000,
    )
    expect(update.lobby.players[0]?.name).toBe('Grace Host')
    host.close()
  })

  it('excludes full lobbies from the public browser', async () => {
    const { client: host, lobby } = await createLobby(app, {
      name: 'Full Host',
      isPublic: true,
      settings: { playArea: PLAY_AREA, maxPlayers: 2 },
    })
    const guest = await joinLobby(app, lobby.code, { name: 'Full Guest' })

    const browser = await TestClient.connect(app)
    await browser.hello(deviceId(), 'Full Browser')
    browser.send({ t: 'list_lobbies', near: IIT })
    const list = await browser.waitForType('lobbies')
    expect((list.items as Array<{ id: string }>).some((item) => item.id === lobby.id)).toBe(false)

    browser.close()
    host.close()
    guest.close()
  })

  it('rejects a second lobby creation by leaving the old one cleanly', async () => {
    const { client, lobby } = await createLobby(app, { name: 'Serial Host' })
    client.send({ t: 'create_lobby', isPublic: false })
    const second = await client.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.code !== lobby.code,
      'second lobby created',
    )
    expect(second.lobby.hostId).toBe(client.playerId)
    expect(app.manager.roomByCode(lobby.code)).toBeNull()
    client.close()
  })
})
