import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createLobby,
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

const SETTINGS = {
  mode: 'hide_seek',
  playArea: PLAY_AREA,
  headstartSec: 60,
  timeLimitSec: 600,
  dennerCount: 1,
  dennerSelection: 'host',
  maxPlayers: 12,
  shrink: { enabled: false },
  lateJoin: { enabled: false },
}

/**
 * Location fixes used to trigger a full `project()` + diff for every player,
 * i.e. O(n^2) work per fix. Now a fix only wakes the sender's own view when
 * something visible changed; everyone else is rebuilt on the 1 Hz tick.
 */
describe('projection budget', () => {
  let app: TestServer
  const clients: TestClient[] = []

  beforeAll(async () => {
    app = await startTestServer({ tickMs: 1_000, timeScale: 1 })
  })

  afterAll(async () => {
    for (const client of clients) client.close()
    await app.close()
  })

  it('12 players sending 1 fix/s cause ~12 full projections/s, not 144', async () => {
    const { client: host, lobby } = await createLobby(app, {
      name: 'Perf Host',
      isPublic: false,
      settings: SETTINGS,
    })
    clients.push(host)
    for (let i = 1; i < 12; i += 1) {
      clients.push(await joinLobby(app, lobby.code, { name: `Perf Bot ${i}` }))
    }
    await host.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.players.length === 12,
      'twelve players',
    )
    for (let i = 0; i < clients.length; i += 1) {
      clients[i]?.location(offset(-200 + i * 30, 80 + (i % 4) * 40))
    }
    await sleep(120)

    host.send({ t: 'start_game', dennerIds: [clients[11]!.playerId!] })
    await waitForAll(clients, (view) => view.phase === 'headstart', 'headstart')

    const room = app.manager.roomForPlayer(host.playerId!)
    expect(room).not.toBeNull()
    if (!room) throw new Error('missing room')

    // Let the start broadcast and one tick settle before measuring.
    await sleep(1_200)
    const before = room.projectionCount
    const startedAt = Date.now()
    const seconds = 4
    for (let second = 0; second < seconds; second += 1) {
      for (let i = 0; i < clients.length; i += 1) {
        clients[i]?.location(offset(-200 + i * 30 + second, 80 + (i % 4) * 40))
      }
      await sleep(1_000)
    }
    const elapsed = (Date.now() - startedAt) / 1_000
    const projections = room.projectionCount - before
    const perSecond = projections / elapsed

    // 12 players x 1 Hz tick = ~12 projections/s. One extra tick of slack keeps
    // the bound honest without making the test depend on timer phase.
    expect(perSecond).toBeLessThanOrEqual(12 + 3)
    expect(projections).toBeLessThan(seconds * 12 * 3)

    // The denner still sees movement, just at the tick cadence (<= ~1 s).
    const denner = clients[11]!
    const target = offset(300, 120)
    denner.location(target)
    const view = await denner.waitForView(
      (next) => {
        const row = (
          next.denners as Array<{ id: string; pos: { lat: number } }> | undefined
        )?.find((entry) => entry.id === denner.playerId)
        return Boolean(row && Math.abs(row.pos.lat - target.lat) < 1e-7)
      },
      'denner sees the next tick position',
      3_000,
    )
    expect(view.phase).toBe('headstart')
  }, 40_000)
})
