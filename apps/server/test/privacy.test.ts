import { describe, expect, it } from 'vitest'
import {
  addPlayer,
  createGame,
  createRng,
  distanceM,
  normalizeSettings,
  startGame,
  staticBlobCenter,
  step,
} from '@den/shared'
import type { GameSettings, LatLng } from '@den/shared'
import {
  createLobby,
  deviceId,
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
  headstartSec: 30,
  timeLimitSec: 600,
  dennerCount: 1,
  dennerSelection: 'host',
  hideRadius: 30,
  blobRadius: 60,
  lateJoin: { enabled: false },
}

/** Replays the historic exploit: first lock draws offset then opaque id. */
function drawFirstLock(seed: number, lockCenter: LatLng): { center: LatLng; id: string } {
  const rng = createRng(seed)
  const center = staticBlobCenter(lockCenter, 60, 30, rng)
  let id = ''
  for (let i = 0; i < 32; i += 1) id += '0123456789abcdef'.charAt(rng.int(0, 16))
  return { center, id }
}

type FirstLock = { id: string; center: LatLng; lockCenter: LatLng }

/** Control: the exact same draw sequence on the engine's seeded default. */
function engineFirstLock(seed: number): FirstLock {
  const settings: GameSettings = normalizeSettings({
    mode: 'hide_seek',
    playArea: PLAY_AREA,
    headstartSec: 30,
    timeLimitSec: 600,
    dennerCount: 1,
    dennerSelection: 'host',
    hideRadius: 30,
    blobRadius: 60,
    lateJoin: { enabled: false },
  })
  const st = createGame({ id: 'control', seed, settings, hostId: 'host' })
  addPlayer(st, { id: 'host', name: 'Host' }, 0)
  addPlayer(st, { id: 'hider', name: 'Hider' }, 0)
  step(st, { type: 'location', playerId: 'host', fix: { ...IIT, accuracy: 5, ts: 0 } }, 0)
  step(
    st,
    {
      type: 'location',
      playerId: 'hider',
      fix: { ...offset(-100, 0), accuracy: 5, ts: 0 },
    },
    0,
  )
  startGame(st, { dennerIds: ['host'] }, 0)
  const out = step(st, { type: 'intent', playerId: 'hider', intent: { kind: 'lock' } }, 0)
  const event = out.log.find((entry) => entry.type === 'lock')
  const data = event?.data as { blobId?: unknown; blobCenter?: unknown; center?: unknown } | undefined
  if (!data || typeof data.blobId !== 'string') throw new Error('no lock event')
  return {
    id: data.blobId,
    center: data.blobCenter as LatLng,
    lockCenter: data.center as LatLng,
  }
}

describe('C1: published blob ids and offsets are not seed-recoverable', () => {
  it('the exploit scanner reproduces a seeded engine lock (control)', () => {
    const seed = 1_014_688_158 // the review's recovered seed
    const engine = engineFirstLock(seed)
    const replay = drawFirstLock(seed, engine.lockCenter)
    expect(replay.id).toBe(engine.id)
    expect(distanceM(replay.center, engine.center)).toBeLessThan(1e-6)
  })

  it('a server lock cannot be reproduced by any scanned 32-bit seed', async () => {
    const app: TestServer = await startTestServer()
    try {
      const { client: host, lobby } = await createLobby(app, {
        name: 'C1 Host',
        settings: SETTINGS,
      })
      const hider = await joinLobby(app, lobby.code, { name: 'C1 Hider' })
      host.location(IIT)
      hider.location(offset(-100, 0))
      await sleep(100)
      host.send({ t: 'start_game', dennerIds: [host.playerId!] })
      await waitForAll([host, hider], (view) => view.phase === 'headstart', 'headstart')
      hider.send({ t: 'intent', intent: { kind: 'lock' } })
      const hiderView = await hider.waitForView(
        (view) => Boolean(view.me?.lock),
        'hider lock',
      )
      const dennerView = await host.waitForView(
        (view) => view.phase === 'hunt' && Array.isArray(view.blobs) && view.blobs.length === 1,
        'denner blob',
      )
      const blob = (dennerView.blobs as Array<{ id: string; circle: { center: LatLng } }>)[0]!
      const lockCenter = hiderView.me.lock.center as LatLng
      const room = app.manager.roomForPlayer(hider.playerId!)
      expect(room).not.toBeNull()
      if (!room) throw new Error('missing room')

      // Even knowing the room's own seed must not reproduce the published id
      // or offset: the room seed now feeds no published value.
      const actual = drawFirstLock(room.seed, lockCenter)
      expect(actual.id).not.toBe(blob.id)
      expect(distanceM(actual.center, blob.circle.center)).toBeGreaterThan(1)

      // The historic attack searched the 32-bit space; scan a wide window
      // (2^20 seeds plus the real one) and demand no match on the full
      // 128-bit id or the offset.
      let hits = 0
      for (let seed = 0; seed < 1 << 20; seed += 1) {
        const candidate = drawFirstLock(seed, lockCenter)
        if (
          candidate.id === blob.id ||
          distanceM(candidate.center, blob.circle.center) < 1e-6
        ) {
          hits += 1
        }
      }
      expect(hits).toBe(0)
      expect(blob.id).toMatch(/^[0-9a-f]{32}$/)

      for (const client of [host, hider]) client.close()
    } finally {
      await app.close()
    }
  }, 60_000)
})

describe('H4: public lobby listing is bucketed, offset and rate limited', () => {
  it('does not expose a usable distance oracle', async () => {
    const app: TestServer = await startTestServer({ listLobbiesPerMinute: 3 })
    try {
      const { client: host, lobby } = await createLobby(app, {
        name: 'H4 Host',
        isPublic: true,
        settings: { playArea: PLAY_AREA, maxPlayers: 12 },
      })
      const room = app.manager.roomForPlayer(host.playerId!)
      expect(room).not.toBeNull()
      expect(room?.lobbyOffsetM).toBeGreaterThanOrEqual(300)
      expect(room?.lobbyOffsetM).toBeLessThanOrEqual(600)

      const browser = await TestClient.connect(app)
      await browser.hello(deviceId(), 'H4 Browser')

      browser.send({ t: 'list_lobbies', near: IIT })
      const atCentre = await browser.waitForType('lobbies')
      const centreItem = (atCentre.items as Array<Record<string, unknown>>).find(
        (item) => item.id === lobby.id,
      )
      // Centre distance 0 + a 300-600 m fixed offset is still under 1 km.
      expect(centreItem?.distanceBucket).toBe('<1 km')
      expect(centreItem).not.toHaveProperty('distanceKm')

      browser.send({ t: 'list_lobbies', near: offset(800, 0) })
      const nearEdge = await browser.waitForType('lobbies')
      const edgeItem = (nearEdge.items as Array<Record<string, unknown>>).find(
        (item) => item.id === lobby.id,
      )
      // 800 m + 300-600 m offset crosses 1 km: the fixed bias is applied and
      // the bucket cannot be inverted back to the exact centre.
      expect(edgeItem?.distanceBucket).toBe('1–2 km')

      browser.send({ t: 'list_lobbies', near: IIT })
      await browser.waitForType('lobbies')
      browser.send({ t: 'list_lobbies', near: IIT })
      await browser.waitForError('rate_limited')

      host.close()
      browser.close()
    } finally {
      await app.close()
    }
  })

  it('shows coarse labels in every bucket and never coordinates', async () => {
    const app: TestServer = await startTestServer({ listLobbiesPerMinute: 100 })
    try {
      const entries = [
        { name: 'H4 Near', at: offset(0, 400) },
        { name: 'H4 Two', at: offset(1400, 0) },
        { name: 'H4 Five', at: offset(0, 3500) },
        { name: 'H4 Ten', at: offset(7000, 0) },
        { name: 'H4 Twenty', at: offset(0, 15_000) },
      ]
      const clients: TestClient[] = []
      for (const entry of entries) {
        const created = await createLobby(app, {
          name: entry.name,
          isPublic: true,
          settings: { playArea: { center: entry.at, radius: 600 } },
        })
        clients.push(created.client)
      }
      const browser = await TestClient.connect(app)
      await browser.hello(deviceId(), 'H4 Browser')
      browser.send({ t: 'list_lobbies', near: IIT })
      const list = await browser.waitForType('lobbies')
      const buckets = (list.items as Array<{ distanceBucket: string }>).map(
        (item) => item.distanceBucket,
      )
      const allowed = new Set(['<1 km', '1–2 km', '2–5 km', '5–10 km', '10–25 km'])
      for (const bucket of buckets) expect(allowed.has(bucket)).toBe(true)
      expect(JSON.stringify(list.items)).not.toMatch(/"lat"|"lng"|"center"/)

      browser.close()
      for (const client of clients) client.close()
    } finally {
      await app.close()
    }
  })
})
