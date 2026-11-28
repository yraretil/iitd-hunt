import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { defaultSettings } from '@den/shared'
import {
  createLobby,
  deviceId,
  IIT,
  joinLobby,
  offset,
  sleep,
  startTestServer,
  TestClient,
  type TestServer,
} from './helpers'

const PLAY_AREA = { center: IIT, radius: 600 }

describe('replay capture and access control', () => {
  let app: TestServer

  beforeAll(async () => {
    app = await startTestServer()
  })

  afterAll(async () => {
    await app.close()
  })

  it('stores a gzipped replay for players only, after the game ends', async () => {
    const { client: host, lobby } = await createLobby(app, {
      name: 'Replay Host',
      settings: {
        mode: 'hide_seek',
        playArea: PLAY_AREA,
        headstartSec: 60,
        timeLimitSec: 600,
        dennerCount: 1,
        dennerSelection: 'host',
        lateJoin: { enabled: false },
      },
    })
    const hider = await joinLobby(app, lobby.code, { name: 'Replay Hider' })
    const denner = await joinLobby(app, lobby.code, { name: 'Replay Denner' })
    await host.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.players.length === 3,
      'three players',
    )

    const positions = [offset(-140, -60), offset(120, 40), offset(0, 200)]
    ;[host, hider, denner].forEach((client, index) => {
      const p = positions[index]
      if (p) client.location(p)
    })
    await sleep(80)

    host.send({ t: 'start_game', dennerIds: [denner.playerId!] })
    await host.waitForView((view) => view.phase === 'headstart', 'headstart')
    await sleep(150)

    // Fixes during the game feed the 5 s track sampler.
    for (const [index, client] of [host, hider, denner].entries()) {
      const p = positions[index]
      if (p) client.location(p)
    }
    await sleep(80)

    // A player cannot fetch a replay while the game is running.
    hider.send({ t: 'get_replay', gameId: lobby.id })
    await hider.waitForError('not_available')

    host.send({ t: 'host', action: { kind: 'end_game' } })
    await host.waitForNotice('game_over')

    const gameId = lobby.id
    const started = Date.now()
    while (true) {
      const record = await app.store.getGame(gameId)
      if (record?.endedAt) break
      if (Date.now() - started > 3000) throw new Error('game was not persisted')
      await sleep(10)
    }

    host.send({ t: 'get_replay', gameId })
    const frame = await host.waitForType('replay')
    expect(frame.gameId).toBe(gameId)
    const replay = frame.replay as Record<string, any>
    expect(replay.version).toBe(1)
    expect(replay.gameId).toBe(gameId)
    expect(replay.winner).toBe('aborted')
    expect(Array.isArray(replay.events)).toBe(true)
    expect(replay.events.length).toBeGreaterThan(0)
    expect(Object.keys(replay.tracks).length).toBeGreaterThan(0)
    expect(replay.players).toHaveLength(3)
    const firstTrack = Object.values(replay.tracks)[0] as Array<Record<string, number>>
    expect(firstTrack.length).toBeGreaterThan(0)
    expect(typeof firstTrack[0]?.lat).toBe('number')

    // An authenticated outsider cannot read another game's replay.
    const outsider = await TestClient.connect(app)
    await outsider.hello(deviceId(), 'Replay Outsider')
    outsider.send({ t: 'get_replay', gameId })
    await outsider.waitForError('forbidden')

    const unknown = await TestClient.connect(app)
    await unknown.hello(deviceId(), 'Replay Unknown')
    unknown.send({ t: 'get_replay', gameId: 'no-such-game' })
    await unknown.waitForError('not_available')

    host.close()
    hider.close()
    denner.close()
    outsider.close()
    unknown.close()
  })

  it('cleans up replays older than the retention window', async () => {
    const store = app.store
    // Seed a finished game directly in the store: cleanup is store-level.
    await store.createGame({
      id: 'old-game',
      mode: 'hide_seek',
      settings: defaultSettings('hide_seek'),
      startedAt: 1,
      playerIds: [],
    })
    await store.saveReplay('old-game', Buffer.from('x'), 1_000)
    const removed = await store.deleteExpiredReplays(2_000)
    expect(removed).toBe(1)
    expect(await store.getReplay('old-game')).toBeNull()
  })
})
