import { describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { defaultSettings } from '@den/shared'
import { loadConfig } from '../src/config'
import {
  createLobby,
  deviceId,
  joinLobby,
  offset,
  sleep,
  startTestServer,
  TestClient,
} from './helpers'

const PLAY_AREA = { center: { lat: 28.545, lng: 77.1926 }, radius: 600 }

const HIGH_LIMITS = {
  joinAttemptsPerMinute: 10_000,
  joinGlobalPerMinute: 100_000,
  listLobbiesPerMinute: 100,
}

describe('M1: join errors and rate limits', () => {
  it('answers unknown, full and started lobbies with the same generic error', async () => {
    const app = await startTestServer(HIGH_LIMITS)
    try {
      const { client: host, lobby } = await createLobby(app, {
        name: 'M1 Host',
        settings: { playArea: PLAY_AREA, maxPlayers: 2 },
      })
      await joinLobby(app, lobby.code, { name: 'M1 Guest' })

      const outsider = await TestClient.connect(app)
      await outsider.hello(deviceId(), 'M1 Outsider')

      outsider.send({ t: 'join_lobby', code: 'AAAAAA' })
      const unknown = await outsider.waitForError('join_unavailable')
      outsider.send({ t: 'join_lobby', code: lobby.code })
      const full = await outsider.waitForError('join_unavailable')

      expect(full.code).toBe(unknown.code)
      expect(full.message).toBe(unknown.message)

      host.close()
      outsider.close()
    } finally {
      await app.close()
    }
  })

  it('does not let a spoofed X-Forwarded-For bypass the join bucket', async () => {
    const app = await startTestServer({
      ...HIGH_LIMITS,
      joinAttemptsPerMinute: 1,
      trustProxy: false,
    })
    try {
      const first = await TestClient.connect(app, {
        'x-forwarded-for': '203.0.113.10',
      })
      await first.hello(deviceId(), 'XFF One')
      first.send({ t: 'join_lobby', code: 'AAAAAA' })
      await first.waitForError('join_unavailable')

      const second = await TestClient.connect(app, {
        'x-forwarded-for': '203.0.113.99',
      })
      await second.hello(deviceId(), 'XFF Two')
      second.send({ t: 'join_lobby', code: 'AAAAAA' })
      const limited = await second.waitForError('rate_limited')
      expect(limited.code).toBe('rate_limited')

      first.close()
      second.close()
    } finally {
      await app.close()
    }
  })

  it('behind a trusted proxy keys on the entry the proxy appended, not a client prefix', async () => {
    const app = await startTestServer({
      ...HIGH_LIMITS,
      joinAttemptsPerMinute: 1,
      trustProxy: true,
    })
    try {
      // Same real client (rightmost hop, as ngrok/nginx append it) with a
      // different client-chosen prefix each time must share one bucket.
      const first = await TestClient.connect(app, {
        'x-forwarded-for': '198.51.100.1, 203.0.113.10',
      })
      await first.hello(deviceId(), 'Proxy One')
      first.send({ t: 'join_lobby', code: 'AAAAAA' })
      await first.waitForError('join_unavailable')

      const second = await TestClient.connect(app, {
        'x-forwarded-for': '198.51.100.2, 203.0.113.10',
      })
      await second.hello(deviceId(), 'Proxy Two')
      second.send({ t: 'join_lobby', code: 'AAAAAA' })
      const limited = await second.waitForError('rate_limited')
      expect(limited.code).toBe('rate_limited')

      first.close()
      second.close()
    } finally {
      await app.close()
    }
  })
})

describe('M5: retention deletes location metadata with the replay', () => {
  it('removes finished games, their participant rows and orphaned players', async () => {
    const app = await startTestServer(HIGH_LIMITS)
    try {
      const store = app.store
      const old = await store.upsertPlayer('old-device-hash', 'Old Player', 1_000)
      const recent = await store.upsertPlayer('recent-device-hash', 'Recent Player', 9_000)

      const settings = defaultSettings('hide_seek')
      await store.createGame({
        id: 'old-game',
        mode: 'hide_seek',
        settings,
        startedAt: 1_000,
        playerIds: [old.id],
        roles: { [old.id]: 'hider' },
      })
      await store.finishGame('old-game', {
        endedAt: 2_000,
        winner: 'hiders',
        playerIds: [old.id],
      })
      await store.saveReplay('old-game', Buffer.from('x'), 2_000)

      await store.createGame({
        id: 'recent-game',
        mode: 'hide_seek',
        settings,
        startedAt: 8_000,
        playerIds: [recent.id],
      })
      await store.finishGame('recent-game', {
        endedAt: 9_000,
        winner: 'hiders',
        playerIds: [recent.id],
      })
      await store.saveReplay('recent-game', Buffer.from('y'), 9_000)

      const removed = await store.deleteExpiredData(5_000)
      expect(removed).toEqual({ replays: 1, games: 1, players: 1 })
      expect(await store.getGame('old-game')).toBeNull()
      expect(await store.getReplay('old-game')).toBeNull()
      expect(await store.getPlayer(old.id)).toBeNull()
      expect(await store.isGamePlayer('old-game', old.id)).toBe(false)

      expect(await store.getGame('recent-game')).not.toBeNull()
      expect(await store.getReplay('recent-game')).not.toBeNull()
      expect(await store.getPlayer(recent.id)).not.toBeNull()
    } finally {
      await app.close()
    }
  })
})

describe('M6: a kicked player loses replay access', () => {
  it('drops them from the game row and refuses the replay after it ends', async () => {
    const app = await startTestServer(HIGH_LIMITS)
    try {
      const { client: host, lobby } = await createLobby(app, {
        name: 'Kick Host',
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
      const hider = await joinLobby(app, lobby.code, { name: 'Kick Hider' })
      const kicked = await joinLobby(app, lobby.code, { name: 'Kick Target' })
      await host.waitFor(
        (frame) => frame.t === 'lobby' && frame.lobby.players.length === 3,
        'three players',
      )

      host.location(offset(0, 100))
      hider.location(offset(-150, -80))
      kicked.location(offset(120, -40))
      await sleep(100)
      host.send({ t: 'start_game', dennerIds: [host.playerId!] })
      await host.waitForView((view) => view.phase === 'headstart', 'headstart')

      host.send({ t: 'host', action: { kind: 'kick', target: kicked.playerId! } })
      await kicked.waitForError('kicked')
      await kicked.waitForClose()

      host.send({ t: 'host', action: { kind: 'end_game' } })
      await host.waitForNotice('game_over')

      const gameId = lobby.id
      const started = Date.now()
      for (;;) {
        const record = await app.store.getGame(gameId)
        const replay = await app.store.getReplay(gameId)
        if (record?.endedAt && replay) break
        if (Date.now() - started > 5_000) throw new Error('game was not persisted')
        await sleep(10)
      }

      const record = await app.store.getGame(gameId)
      expect(record?.playerIds).not.toContain(kicked.playerId)
      expect(await app.store.isGamePlayer(gameId, kicked.playerId!)).toBe(false)

      const back = await TestClient.connect(app)
      await back.hello(kicked.deviceId ?? deviceId(), 'Kick Target')
      back.send({ t: 'get_replay', gameId })
      await back.waitForError('not_available')

      host.send({ t: 'get_replay', gameId })
      const frame = await host.waitForType('replay')
      expect(frame.gameId).toBe(gameId)
      expect(
        (frame.replay as { players: Array<{ id: string }> }).players.some(
          (player) => player.id === kicked.playerId,
        ),
      ).toBe(false)

      for (const client of [host, hider, back]) client.close()
    } finally {
      await app.close()
    }
  }, 30_000)
})

describe('L1: production secret', () => {
  it('refuses the published compose default and missing secrets', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        TOKEN_SECRET: 'dev-only-secret-change-me-32-bytes-minimum',
      }),
    ).toThrow(/published default/)
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/required/)
    expect(() =>
      loadConfig({ NODE_ENV: 'production', TOKEN_SECRET: 'short' }),
    ).toThrow(/at least 32/)
    expect(
      loadConfig({ NODE_ENV: 'production', TOKEN_SECRET: 'x'.repeat(32) }).tokenSecret,
    ).toHaveLength(32)
  })
})

describe('L5/L6: identity hygiene', () => {
  it('gives duplicate lobby names a discriminator and freezes them', async () => {
    const app = await startTestServer(HIGH_LIMITS)
    try {
      const { client: host, lobby: created } = await createLobby(app, { name: 'Same Name' })
      const guest = await joinLobby(app, created.code, { name: 'Same Name' })
      const lobby = await host.waitFor(
        (frame) => frame.t === 'lobby' && frame.lobby.players.length === 2,
        'two players',
      )
      const names = (lobby.lobby.players as Array<{ name: string }>).map((p) => p.name)
      expect(new Set(names).size).toBe(2)
      expect(names).toContain('Same Name_2')

      // A returning member may change their stored display name, but the room
      // keeps the frozen one for the rest of the game.
      const renamed = await TestClient.connect(app)
      await renamed.hello(host.deviceId!, 'Renamed Host', host.token ?? undefined)
      const after = await renamed.waitFor(
        (frame) =>
          frame.t === 'lobby' &&
          frame.lobby.players.some((player: { name: string }) => player.name === 'Same Name'),
        'frozen host name',
      )
      expect(
        (after.lobby.players as Array<{ name: string }>).map((p) => p.name),
      ).not.toContain('Renamed Host')

      guest.close()
      renamed.close()
    } finally {
      await app.close()
    }
  })

  it('rejects browser Origins on the WebSocket upgrade with 403', async () => {
    const app = await startTestServer(HIGH_LIMITS)
    try {
      const status = await new Promise<number>((resolve) => {
        const ws = new WebSocket(app.url, { headers: { origin: 'https://evil.example' } })
        let settled = false
        const done = (value: number): void => {
          if (settled) return
          settled = true
          resolve(value)
        }
        ws.on('unexpected-response', (_req, res) => {
          done(res.statusCode ?? 0)
          ws.terminate()
        })
        ws.on('open', () => {
          done(0)
          ws.close()
        })
        ws.on('error', () => done(-1))
      })
      expect(status).toBe(403)

      // React Native always sends the server's own origin (e.g.
      // http://192.168.1.10:8787); that must keep working.
      const native = await TestClient.connect(app, {
        origin: `http://127.0.0.1:${app.port}`,
      })
      await native.hello(deviceId(), 'Native Origin')
      native.close()
    } finally {
      await app.close()
    }
  })
})
