import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { distanceM } from '@den/shared'
import type { LatLng, ServerMessage } from '@den/shared'
import {
  createLobby,
  IIT,
  joinLobby,
  offset,
  sleep,
  startTestServer,
  TestClient,
  waitForAll,
  type Frame,
  type TestServer,
} from './helpers'

/* ------------------------------------------------------------------ typing */

type OutboundT = ServerMessage<unknown, unknown>['t']

/**
 * Every message type the server can emit. The annotation is an exhaustiveness
 * check: adding a variant to `ServerMessage` without adding it here fails the
 * typecheck, which is how the socket test keeps its coverage honest.
 */
const OUTBOUND_TYPES = {
  welcome: true,
  lobby: true,
  lobbies: true,
  view: true,
  view_patch: true,
  notice: true,
  error: true,
  pong: true,
  replay: true,
  my_games: true,
} satisfies Record<OutboundT, true>

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false
const _exhaustive: Equal<keyof typeof OUTBOUND_TYPES, OutboundT> = true
void _exhaustive

/* -------------------------------------------------------------------- test */

const PLAY_AREA = { center: IIT, radius: 600 }

const SETTINGS = {
  mode: 'hide_seek',
  playArea: PLAY_AREA,
  headstartSec: 30,
  timeLimitSec: 300,
  dennerCount: 1,
  dennerSelection: 'host',
  hideRadius: 30,
  blobRadius: 60,
  relocations: 3,
  decoys: 2,
  tagRadius: 10,
  tagConfirmSec: 5,
  tagMissCooldownSec: 5,
  shrink: {
    enabled: true,
    phases: 2,
    intervalSec: 31,
    factor: 0.6,
    minRadius: 75,
    announceLeadSec: 5,
    outsidePenalty: 'eliminate',
    outsideGraceSec: 10,
    blackoutSec: 30,
    freezeSec: 10,
    freezeRadius: 15,
  },
  lateJoin: { enabled: false },
}

describe('socket-level leak invariant', () => {
  let app: TestServer

  beforeAll(async () => {
    app = await startTestServer()
  })

  afterAll(async () => {
    await app.close()
  })

  it('never sends a hider position or lock point to another client during a full game', async () => {
    const { client: alice, lobby } = await createLobby(app, {
      name: 'Leak Alice',
      isPublic: false,
      settings: SETTINGS,
    })
    const bob = await joinLobby(app, lobby.code, { name: 'Leak Bob' })
    const cara = await joinLobby(app, lobby.code, { name: 'Leak Cara' })
    const dan = await joinLobby(app, lobby.code, { name: 'Leak Dan' })
    const clients = [alice, bob, cara, dan]
    await alice.waitFor(
      (frame) => frame.t === 'lobby' && frame.lobby.players.length === 4,
      'four players',
    )

    const home = new Map<string, LatLng>([
      [alice.playerId ?? '', offset(-160, -90)],
      [bob.playerId ?? '', offset(120, -50)],
      [cara.playerId ?? '', offset(20, 170)],
      [dan.playerId ?? '', offset(0, 220)],
    ])
    // Fixes in the lobby seed the engine's count circle for the denner.
    for (const [playerId, position] of home) {
      const client = clients.find((c) => c.playerId === playerId)
      if (client) client.location(position)
    }
    await sleep(80)

    alice.send({ t: 'start_game', dennerIds: [dan.playerId!] })
    await waitForAll(clients, (view) => view.phase === 'headstart', 'headstart')
    expect(dan.view?.me.role).toBe('denner')

    // Lock every hider at its chosen spot.
    for (const hider of [alice, bob, cara]) {
      const position = home.get(hider.playerId ?? '')
      if (position) hider.location(position)
    }
    await sleep(100)
    for (const hider of [alice, bob, cara]) {
      hider.send({ t: 'intent', intent: { kind: 'lock' } })
      await hider.waitForView((view) => Boolean(view.me?.lock), `${hider.playerId} lock`, 5_000)
    }
    const lockCenters = [alice, bob, cara].map((client) => {
      const lock = client.view?.me?.lock as { center: LatLng } | undefined
      if (!lock) throw new Error('missing lock')
      return lock.center
    })

    await waitForAll(clients, (view) => view.phase === 'hunt', 'hunt')

    // Decoys on the first hunt tick (a rejection is allowed by the engine's
    // own rules, but the attempted message is still exercised).
    alice.send({ t: 'intent', intent: { kind: 'decoy' } })
    cara.send({ t: 'intent', intent: { kind: 'decoy' } })

    // Tag Bob so his socket becomes a spectator feed for the rest of the game.
    const bobHome = home.get(bob.playerId ?? '')
    let bobCaught = false
    for (let attempt = 0; attempt < 3 && !bobCaught; attempt++) {
      if (bobHome) dan.location(offset(120 + attempt * 2, -50 + 2))
      await sleep(320)
      dan.send({ t: 'intent', intent: { kind: 'tag' } })
      const tagged = await bob.waitForNotice('tagged', 2_000).catch(() => null)
      if (tagged) {
        const notice = tagged.notice as { tagId?: string }
        bob.send({
          t: 'intent',
          intent: { kind: 'tag_response', tagId: String(notice.tagId), accept: true },
        })
      }
      await sleep(320)
      if (bob.view?.me?.role === 'spectator') bobCaught = true
    }
    expect(bobCaught).toBe(true)

    // Drive movement, fixes, decoys and the shrinking zone until the game ends.
    const everPositions = new Map<string, LatLng[]>()
    for (const hider of [alice, bob, cara]) {
      everPositions.set(hider.playerId ?? '', [])
    }
    const homeOffsets = new Map<string, { east: number; north: number }>([
      [alice.playerId ?? '', { east: -160, north: -90 }],
      [bob.playerId ?? '', { east: 120, north: -50 }],
      [cara.playerId ?? '', { east: 20, north: 170 }],
    ])
    const allEnded = (): boolean => clients.every((client) => client.view?.phase === 'ended')
    const deadline = Date.now() + 9_000
    let sawZoneNotice = false
    let sawBlackout = false
    let phaseIndex = 0

    while (Date.now() < deadline && !allEnded()) {
      phaseIndex++
      for (const hider of [alice, bob, cara]) {
        const playerId = hider.playerId ?? ''
        const homeOffset = homeOffsets.get(playerId)
        if (!homeOffset) continue
        const radius = 4
        const truth = offset(
          homeOffset.east + Math.sin(phaseIndex / 3 + homeOffset.east) * radius,
          homeOffset.north + Math.cos(phaseIndex / 3 + homeOffset.north) * radius,
        )
        hider.location(truth)
        everPositions.get(playerId)?.push(truth)
      }
      if (phaseIndex % 2 === 0) {
        dan.location(
          offset(
            120 + Math.sin(phaseIndex / 4) * 60,
            -50 + Math.cos(phaseIndex / 4) * 60,
          ),
        )
      }
      for (const client of clients) {
        if (client.view?.blackout) sawBlackout = true
      }
      for (const client of clients) {
        for (const frame of client.frames) {
          if (
            frame.t === 'notice' &&
            (frame.notice?.type === 'zone_next' ||
              frame.notice?.type === 'zone_shrink' ||
              frame.notice?.type === 'zone_warning')
          ) {
            sawZoneNotice = true
          }
        }
      }
      await sleep(120)
    }

    if (!allEnded()) {
      alice.send({ t: 'host', action: { kind: 'end_game' } })
      await alice.waitForNotice('game_over', 5_000).catch(() => null)
      await sleep(100)
    }

    expect(sawZoneNotice).toBe(true)
    expect(sawBlackout).toBe(true)
    expect(bob.raw.length).toBeGreaterThan(5)
    expect(dan.raw.length).toBeGreaterThan(5)

    // ------------------------------------------------------------ leak audit

    const hiderIds = [alice.playerId, bob.playerId, cara.playerId].filter(
      (id): id is string => typeof id === 'string',
    )
    const hiderHome = new Map<string, LatLng>([
      [alice.playerId ?? '', home.get(alice.playerId ?? '') ?? IIT],
      [bob.playerId ?? '', home.get(bob.playerId ?? '') ?? IIT],
      [cara.playerId ?? '', home.get(cara.playerId ?? '') ?? IIT],
    ])
    const locks = new Map<string, LatLng>([
      [alice.playerId ?? '', lockCenters[0] ?? IIT],
      [bob.playerId ?? '', lockCenters[1] ?? IIT],
      [cara.playerId ?? '', lockCenters[2] ?? IIT],
    ])

    let checkedFrames = 0
    let checkedCoords = 0
    const problems: string[] = []

    for (const viewer of [dan, bob, alice, cara]) {
      const viewerId = viewer.playerId ?? ''
      const protectedIds = hiderIds.filter((id) => id !== viewerId)
      let stop = false
      for (const frame of viewer.frames) {
        if (stop) break
        if (frame.t === 'notice' && frame.notice?.type === 'game_over') stop = true
        if (frame.t === 'replay') continue
        checkedFrames++
        const allowed = allowedCoordinateKeys(frame)
        for (const point of collectLatLngs(frame)) {
          checkedCoords++
          if (allowed.has(coordKey(point))) continue
          for (const hiderId of protectedIds) {
            const nearby: LatLng[] = [
              ...(everPositions.get(hiderId) ?? []),
              hiderHome.get(hiderId) ?? IIT,
              locks.get(hiderId) ?? IIT,
            ]
            for (const truth of nearby) {
              const metres = distanceM(point, truth)
              if (metres < 1) {
                problems.push(
                  `frame ${frame.t} for viewer ${viewerId}: coordinate ${coordKey(point)} is ${metres.toFixed(2)} m from hider ${hiderId}`,
                )
              }
            }
          }
        }
        // Structural pairing: a protected hider id must never sit beside coords.
        for (const object of collectObjects(frame)) {
          if (typeof object.id !== 'string' || !protectedIds.includes(object.id)) continue
          if (typeof object.lat === 'number' && typeof object.lng === 'number') {
            problems.push(`object with hider id ${object.id} carries a coordinate`)
          }
        }
      }
    }

    expect(problems.slice(0, 10)).toEqual([])
    expect(checkedFrames).toBeGreaterThan(50)
    expect(checkedCoords).toBeGreaterThan(20)

    // Observed message types stay inside the exhaustive list above.
    const observed = new Set<string>()
    for (const client of clients) for (const frame of client.frames) observed.add(String(frame.t))
    for (const type of observed) {
      expect(OUTBOUND_TYPES).toHaveProperty(type)
    }
    expect(observed.has('welcome')).toBe(true)
    expect(observed.has('lobby')).toBe(true)
    expect(observed.has('view')).toBe(true)
    expect(observed.has('view_patch')).toBe(true)
    expect(observed.has('notice')).toBe(true)
    // error/replay/pong/lobbies are exercised by other suites; their presence in
    // the exhaustive map is what keeps this list honest.

    for (const client of clients) client.close()
  }, 90_000)
})

/* ----------------------------------------------------------------- helpers */

type Coord = { lat: number; lng: number }

function coordKey(p: Coord): string {
  return `${p.lat.toFixed(9)},${p.lng.toFixed(9)}`
}

function collectLatLngs(node: unknown, out: Coord[] = []): Coord[] {
  if (Array.isArray(node)) {
    for (const item of node) collectLatLngs(item, out)
    return out
  }
  if (typeof node === 'object' && node !== null) {
    const record = node as Record<string, unknown>
    if (typeof record.lat === 'number' && typeof record.lng === 'number') {
      out.push({ lat: record.lat, lng: record.lng })
    }
    for (const value of Object.values(record)) collectLatLngs(value, out)
  }
  return out
}

function collectObjects(node: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(node)) {
    for (const item of node) collectObjects(item, out)
    return out
  }
  if (typeof node === 'object' && node !== null) {
    const record = node as Record<string, unknown>
    out.push(record)
    for (const value of Object.values(record)) collectObjects(value, out)
  }
  return out
}

/**
 * Coordinates a viewer may legitimately receive: published blobs, zone and
 * next zone, count/freeze circles, denner positions, the viewer's own lock and
 * the lobby play area. This mirrors the shared engine leak test's allow-list.
 */
function allowedCoordinateKeys(frame: Frame): Set<string> {
  const keys = new Set<string>()
  const addPoint = (point: unknown): void => {
    if (typeof point !== 'object' || point === null) return
    const record = point as Record<string, unknown>
    if (typeof record.lat === 'number' && typeof record.lng === 'number') {
      keys.add(coordKey({ lat: record.lat, lng: record.lng }))
    }
  }
  const addCircle = (circle: unknown): void => {
    if (typeof circle !== 'object' || circle === null) return
    addPoint((circle as Record<string, unknown>).center)
  }

  const payload =
    frame.t === 'view' ? frame.full : frame.t === 'view_patch' ? frame.patch : null
  if (payload && typeof payload === 'object') {
    const view = payload as Record<string, any>
    for (const blob of view.blobs ?? []) addCircle(blob?.circle)
    addCircle(view.zone)
    addCircle(view.nextZone?.circle)
    for (const circle of view.countCircles ?? []) addCircle(circle?.circle)
    for (const circle of view.freezeCircles ?? []) addCircle(circle?.circle)
    for (const denner of view.denners ?? []) addPoint(denner?.pos)
    addPoint(view.me?.lock?.center)
    addPoint(view.settings?.playArea?.center)
  }
  if (frame.t === 'lobby') {
    addPoint(frame.lobby?.settings?.playArea?.center)
  }
  if (frame.t === 'notice') {
    addCircle(frame.notice?.circle)
  }
  return keys
}
