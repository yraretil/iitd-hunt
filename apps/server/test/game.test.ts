import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createLobby,
  deviceId,
  FixPump,
  IIT,
  joinLobby,
  offset,
  sleep,
  startTestServer,
  TestClient,
  waitForAll,
  type TestServer,
} from './helpers'

const PLAY_AREA = { center: IIT, radius: 600 }

const BASE_SETTINGS = {
  mode: 'hide_seek',
  playArea: PLAY_AREA,
  headstartSec: 30,
  timeLimitSec: 600,
  dennerCount: 1,
  dennerSelection: 'host',
  hideRadius: 30,
  blobRadius: 60,
  shrink: { enabled: false },
  lateJoin: { enabled: false },
}

async function setupLobby(
  app: TestServer,
  names: [string, string, string],
  settings: Record<string, unknown> = BASE_SETTINGS,
): Promise<{ clients: [TestClient, TestClient, TestClient]; code: string; host: TestClient }> {
  const { client: host, lobby } = await createLobby(app, { name: names[0], settings })
  const second = await joinLobby(app, lobby.code, { name: names[1] })
  const third = await joinLobby(app, lobby.code, { name: names[2] })
  await host.waitFor(
    (frame) => frame.t === 'lobby' && frame.lobby.players.length === 3,
    'all three in the lobby',
  )
  // The engine anchors count circles to the denner's last fix, so clients send
  // one before the host starts (the real app does this from the lobby map).
  ;[host, second, third].forEach((client, index) => {
    client.location(offset(-150 + index * 120, 100))
  })
  await sleep(60)
  return { clients: [host, second, third], code: lobby.code, host }
}

describe('game lifecycle', () => {
  let app: TestServer

  beforeAll(async () => {
    app = await startTestServer()
  })

  afterAll(async () => {
    await app.close()
  })

  it('starts a game, locks hiders, reveals blobs to the denner and reconnects mid-game', async () => {
    const { clients, host } = await setupLobby(app, ['Flow Alice', 'Flow Bob', 'Flow Cara'])
    const [alice, bob, cara] = clients
    const alicePos = offset(-150, -80)
    const bobPos = offset(120, -40)
    const caraPos = offset(90, 100)

    const pump = new FixPump()
    pump.set(alice, alicePos)
    pump.set(bob, bobPos)
    pump.set(cara, caraPos)
    pump.start()

    host.send({ t: 'start_game', dennerIds: [cara.playerId!] })
    await waitForAll(clients, (view) => view.phase === 'headstart', 'headstart')

    expect(alice.view?.me.role).toBe('hider')
    expect(bob.view?.me.role).toBe('hider')
    expect(cara.view?.me.role).toBe('denner')
    expect(cara.view?.countCircles).toHaveLength(1)
    expect(alice.view?.blobs).toBeUndefined()

    alice.location(alicePos)
    bob.location(bobPos)
    cara.location(caraPos)
    await sleep(120)
    alice.send({ t: 'intent', intent: { kind: 'lock' } })
    bob.send({ t: 'intent', intent: { kind: 'lock' } })

    const aliceLocked = await alice.waitForView(
      (view) => Boolean(view.me?.lock),
      'Alice lock',
    )
    const bobLocked = await bob.waitForView((view) => Boolean(view.me?.lock), 'Bob lock')
    expect(aliceLocked.me.lock.radius).toBe(30)
    expect(typeof aliceLocked.me.lock.blobId).toBe('string')
    expect(bobLocked.me.lock.center.lat).toBeCloseTo(bobPos.lat, 4)

    await waitForAll(clients, (view) => view.phase === 'hunt', 'hunt')
    const dennerView = await cara.waitForView(
      (view) => view.phase === 'hunt' && Array.isArray(view.blobs) && view.blobs.length === 2,
      'denner sees two blobs',
    )
    for (const blob of dennerView.blobs) {
      expect(blob.circle.radius).toBe(60)
      expect(blob).not.toHaveProperty('playerId')
      expect(blob).not.toHaveProperty('name')
    }
    // Hiders never get a blob list.
    const hiderView = alice.view as Record<string, any>
    expect(hiderView.blobs).toBeUndefined()

    // Reconnect with the same token: same identity and a full, not patched, view.
    const bobToken = bob.token
    const bobDevice = bob.deviceId
    const lockCenter = bobLocked.me.lock.center
    bob.close()
    pump.remove(bob)
    await sleep(80)

    const reconnected = await TestClient.connect(app)
    const welcome = await reconnected.hello(bobDevice ?? deviceId(), 'Flow Bob', bobToken ?? undefined)
    expect(welcome.playerId).toBe(bob.playerId)
    const full = await reconnected.waitForType('view')
    expect(full.full.phase).toBe('hunt')
    expect(full.full.me.role).toBe('hider')
    expect(full.full.me.lock.center.lat).toBeCloseTo(lockCenter.lat, 6)
    expect(full.full.gameId).toBe(alice.view?.gameId)
    pump.set(reconnected, bobPos)

    host.send({ t: 'host', action: { kind: 'end_game' } })
    await reconnected.waitForNotice('game_over')
    await waitForAll([alice, cara], (view) => view.phase === 'ended', 'game ended')

    pump.stop()
    alice.close()
    reconnected.close()
    cara.close()
    host.close()
  })

  it('enforces host-only start, a play area, and valid denner picks', async () => {
    const { clients, host } = await setupLobby(app, ['Rules Alice', 'Rules Bob', 'Rules Cara'], {
      ...BASE_SETTINGS,
      playArea: null,
    })
    const [, bob, cara] = clients
    const pump = new FixPump()
    pump.set(clients[0], offset(-150, 100))
    pump.set(bob, offset(-30, 100))
    pump.set(cara, offset(90, 100))
    pump.start()

    host.send({ t: 'start_game', dennerIds: [cara.playerId!] })
    await host.waitForError('no_play_area')

    host.send({ t: 'set_play_area', circle: PLAY_AREA })
    await host.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.settings?.playArea?.radius === 600,
      'play area set',
    )

    bob.send({ t: 'start_game', dennerIds: [cara.playerId!] })
    await bob.waitForError('not_host')

    host.send({ t: 'start_game', dennerIds: ['not-a-member'] })
    await host.waitForError('bad_denners')

    host.send({ t: 'start_game', dennerIds: [cara.playerId!] })
    await waitForAll(clients, (view) => view.phase === 'headstart', 'start after fixes')
    expect(cara.view?.me.role).toBe('denner')

    pump.stop()
    host.close()
    bob.close()
    cara.close()
  })

  it('lets late joiners in during the headstart when enabled', async () => {
    const { clients, code, host } = await setupLobby(app, ['Late Alice', 'Late Bob', 'Late Cara'], {
      ...BASE_SETTINGS,
      headstartSec: 120,
      lateJoin: { enabled: true, as: 'hider', protectSec: 60 },
    })
    const [alice, bob, cara] = clients
    host.send({ t: 'start_game', dennerIds: [cara.playerId!] })
    await waitForAll(clients, (view) => view.phase === 'headstart', 'headstart')

    const late = await TestClient.connect(app)
    await late.hello(deviceId(), 'Late Dave')
    late.send({ t: 'join_lobby', code })
    const full = await late.waitForType('view')
    expect(full.full.phase).toBe('headstart')
    expect(full.full.me.role).toBe('hider')
    expect(full.full.me.protectedUntil).toBeGreaterThan(full.full.now)
    expect(full.full.players).toHaveLength(4)

    await host.waitForView((view) => view.players.length === 4, 'host sees late joiner')

    host.send({ t: 'host', action: { kind: 'end_game' } })
    await late.waitForNotice('game_over')
    for (const client of [alice, bob, cara, late]) client.close()
  })

  it('refuses mid-game joins when late join is off', async () => {
    const { clients, code, host } = await setupLobby(app, ['Closed Alice', 'Closed Bob', 'Closed Cara'], {
      ...BASE_SETTINGS,
      headstartSec: 120,
      lateJoin: { enabled: false },
    })
    const [, , cara] = clients
    host.send({ t: 'start_game', dennerIds: [cara.playerId!] })
    await waitForAll(clients, (view) => view.phase === 'headstart', 'headstart')

    const outsider = await TestClient.connect(app)
    await outsider.hello(deviceId(), 'Closed Dave')
    outsider.send({ t: 'join_lobby', code })
    // One generic answer for unknown, full, started and ended lobbies (M1).
    await outsider.waitForError('join_unavailable')

    host.send({ t: 'host', action: { kind: 'end_game' } })
    await host.waitForNotice('game_over')
    outsider.close()
    for (const client of clients) client.close()
  })

  it('resolves volunteer denner selection and reports a shortage', async () => {
    const { clients, host } = await setupLobby(app, ['Vol Alice', 'Vol Bob', 'Vol Cara'], {
      ...BASE_SETTINGS,
      dennerSelection: 'volunteer',
    })
    const [, bob, cara] = clients

    // Nobody volunteered yet: start must fail rather than silently pick.
    host.send({ t: 'start_game' })
    await host.waitForError('not_enough_volunteers')

    bob.send({ t: 'volunteer', value: true })
    await host.waitFor(
      (frame) =>
        frame.t === 'lobby' && frame.lobby.players.some((p: any) => p.id === bob.playerId && p.volunteered),
      'volunteer flag visible',
    )
    host.send({ t: 'start_game' })
    await waitForAll(clients, (view) => view.phase === 'headstart', 'volunteer start')
    expect(bob.view?.me.role).toBe('denner')
    expect(cara.view?.me.role).toBe('hider')

    host.send({ t: 'host', action: { kind: 'end_game' } })
    await host.waitForNotice('game_over')
    for (const client of clients) client.close()
  })
})
