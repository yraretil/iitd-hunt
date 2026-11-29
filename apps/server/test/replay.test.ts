import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { decodeReplayTrack, defaultSettings, isReplayDoc } from '@den/shared'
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
    expect(replay.v).toBe(1)
    expect(replay.gameId).toBe(gameId)
    expect(replay.winner).toBe('aborted')
    expect(isReplayDoc(replay)).toBe(true)
    expect(Array.isArray(replay.events)).toBe(true)
    expect(replay.events.length).toBeGreaterThan(0)
    expect(Object.keys(replay.tracks).length).toBeGreaterThan(0)
    expect(replay.players).toHaveLength(3)
    // Tracks are delta-encoded columns, not arrays of {lat,lng} objects.
    const firstTrack = Object.values(replay.tracks)[0] as Record<string, unknown>
    expect(Array.isArray(firstTrack.dt)).toBe(true)
    const decoded = decodeReplayTrack(firstTrack as never)
    expect(decoded).not.toBeNull()
    expect(decoded!.t.length).toBeGreaterThan(0)
    expect(typeof decoded!.lat[0]).toBe('number')
    // A whole compressed replay document comfortably fits one frame.
    expect(JSON.stringify(replay).length).toBeLessThan(2_500_000)

    // Every participant can list the finished game.
    host.send({ t: 'list_my_games' })
    const history = await host.waitForType('my_games')
    const row = (history.items as Array<Record<string, unknown>>).find(
      (item) => item.gameId === gameId,
    )
    expect(row).toBeDefined()
    expect(row?.mode).toBe('hide_seek')
    expect(row?.winner).toBe('aborted')
    expect(row?.myResult).toBe('aborted')
    expect((row?.players as string[]).sort()).toEqual(
      ['Replay Denner', 'Replay Hider', 'Replay Host'].sort(),
    )
    hider.send({ t: 'list_my_games' })
    const hiderHistory = await hider.waitForType('my_games')
    expect(
      (hiderHistory.items as Array<Record<string, unknown>>).some((item) => item.gameId === gameId),
    ).toBe(true)

    // An authenticated outsider cannot read another game's replay.
    const outsider = await TestClient.connect(app)
    await outsider.hello(deviceId(), 'Replay Outsider')
    outsider.send({ t: 'get_replay', gameId })
    await outsider.waitForError('not_available')
    outsider.send({ t: 'list_my_games' })
    const outsiderHistory = await outsider.waitForType('my_games')
    expect(outsiderHistory.items).toEqual([])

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

  it('lists a player history newest-first with the result from their starting role', async () => {
    const client = await TestClient.connect(app)
    await client.hello(deviceId(), 'History Player')
    const playerId = client.playerId!
    expect(playerId).toBeTruthy()
    const settings = defaultSettings('hide_seek')
    const base = Date.now()

    await app.store.createGame({
      id: 'history-older',
      mode: 'hide_seek',
      settings,
      startedAt: base - 60_000,
      playerIds: [playerId],
      roles: { [playerId]: 'hider' },
    })
    await app.store.finishGame('history-older', {
      endedAt: base - 30_000,
      winner: 'hiders',
      playerIds: [playerId],
    })
    await app.store.createGame({
      id: 'history-newer',
      mode: 'manhunt',
      settings: defaultSettings('manhunt'),
      startedAt: base - 20_000,
      playerIds: [playerId],
      roles: { [playerId]: 'denner' },
    })
    await app.store.finishGame('history-newer', {
      endedAt: base - 10_000,
      winner: 'hiders',
      playerIds: [playerId],
    })

    client.send({ t: 'list_my_games' })
    const frame = await client.waitForType('my_games')
    const rows = frame.items as Array<Record<string, unknown>>
    const mine = rows.filter(
      (row) => row.gameId === 'history-older' || row.gameId === 'history-newer',
    )
    expect(mine.map((row) => row.gameId)).toEqual(['history-newer', 'history-older'])
    expect(mine[0]?.myResult).toBe('lost')
    expect(mine[1]?.myResult).toBe('won')
    expect(mine[0]?.players).toEqual(['History Player'])
    client.close()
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
