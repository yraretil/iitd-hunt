import { describe, expect, it } from 'vitest'
import {
  animatedZoneAt,
  buildReplayDoc,
  createReplayIndex,
  decodeReplayTrack,
  encodeReplayTrack,
  isReplayDoc,
  nextZoneAt,
  replayStateAt,
  roleAt,
  sampleTrack,
  trackSegments,
  zoneAt,
} from '../src/index'
import type {
  DecodedTrack,
  GameWinner,
  ReplayDoc,
  ReplaySample,
  Role,
} from '../src/index'
import { buildGame, distanceM, IIT, offsetM } from './engine/harness'

/** A track with a deliberate 60 s gap, to exercise segment splitting. */
function sparseTrack(): DecodedTrack {
  return {
    t: [0, 5_000, 10_000, 70_000, 75_000],
    lat: [28.545, 28.5451, 28.5452, 28.546, 28.5461],
    lng: [77.1926, 77.1927, 77.1928, 77.1936, 77.1937],
    accuracy: [5, 5, 6, 6, 7],
  }
}

describe('replay codec', () => {
  it('round-trips samples through the compact microdegree track', () => {
    const samples: ReplaySample[] = [
      { t: 1_700_000_000_000, lat: 28.5450123, lng: 77.1926456, accuracy: 4.6 },
      { t: 1_700_000_005_000, lat: 28.5451987, lng: 77.1927111, accuracy: 5.2 },
      { t: 1_700_000_010_000, lat: 28.5453333, lng: 77.1928999, accuracy: 5.9 },
    ]
    const encoded = encodeReplayTrack(samples)
    expect(encoded).not.toBeNull()
    const decoded = decodeReplayTrack(encoded)
    expect(decoded).not.toBeNull()
    expect(decoded!.t).toEqual(samples.map((s) => s.t))
    for (let i = 0; i < samples.length; i += 1) {
      expect(decoded!.lat[i]).toBeCloseTo(samples[i]!.lat, 5)
      expect(decoded!.lng[i]).toBeCloseTo(samples[i]!.lng, 5)
      expect(decoded!.accuracy[i]).toBe(Math.round(samples[i]!.accuracy))
    }
    // Deltas: first point absolute, everything after is a delta.
    expect(encoded!.dt).toEqual([5_000, 5_000])
    expect(Math.abs(encoded!.dlat[0] ?? 0)).toBeLessThan(1000)
  })

  it('drops non-monotonic samples and rejects empty tracks', () => {
    const samples: ReplaySample[] = [
      { t: 100, lat: 28.5, lng: 77.1, accuracy: 5 },
      { t: 90, lat: 28.6, lng: 77.2, accuracy: 5 },
      { t: 200, lat: 28.7, lng: 77.3, accuracy: 5 },
    ]
    const encoded = encodeReplayTrack(samples)
    expect(encoded).not.toBeNull()
    expect(decodeReplayTrack(encoded)!.t).toEqual([100, 200])
    expect(encodeReplayTrack([])).toBeNull()
  })

  it('interpolates linearly, clamps at the ends, and splits long gaps', () => {
    const track = sparseTrack()
    const middle = sampleTrack(track, 7_500)
    expect(middle).not.toBeNull()
    expect(middle!.point.lat).toBeCloseTo(28.54515, 6)
    expect(middle!.point.lng).toBeCloseTo(77.19275, 6)
    expect(sampleTrack(track, -10_000)!.point.lat).toBeCloseTo(28.545, 6)
    expect(sampleTrack(track, 500_000)!.point.lat).toBeCloseTo(28.5461, 6)
    // A 60 s gap is held at the last known fix, never interpolated across.
    expect(sampleTrack(track, 40_000)!.point.lat).toBeCloseTo(28.5452, 6)

    const segments = trackSegments(track)
    expect(segments).toHaveLength(2)
    expect(segments[0]).toHaveLength(3)
    expect(segments[1]).toHaveLength(2)
  })
})

/** Drives one compressed H&S game and records events + 5 s samples. */
function recordGame(): {
  doc: ReplayDoc
  samples: Record<string, ReplaySample[]>
  h: ReturnType<typeof buildGame>
} {
  const h = buildGame({
    mode: 'hide_seek',
    hiders: 2,
    denners: 1,
    seed: 7,
    settings: {
      headstartSec: 20,
      timeLimitSec: 240,
      hideRadius: 30,
      blobRadius: 60,
      relocations: 1,
      relocationWindowSec: 30,
      decoys: 1,
      decoyDurationSec: 180,
      zombie: true,
      tagRadius: 10,
      tagConfirmSec: 5,
      tagMissCooldownSec: 5,
      shrink: {
        enabled: true,
        phases: 2,
        intervalSec: 60,
        factor: 0.6,
        minRadius: 75,
        announceLeadSec: 15,
        outsidePenalty: 'eliminate',
        outsideGraceSec: 10,
        blackoutSec: 30,
        freezeSec: 8,
        freezeRadius: 15,
      },
      antiCheat: {
        locationOffFlagSec: 30,
        locationOffEliminateSec: 120,
        mockAutoEliminate: true,
        maxSpeedMps: 12,
        speedSustainSec: 2,
        exitDwellSec: 10,
        maxAccuracyM: 200,
      },
    },
  })
  const [hiderA, hiderB] = h.hiders
  const denner = h.denner()

  // Both hiders pick hiding spots during the headstart.
  h.moveTo(hiderA!, -140, -60)
  h.intent(hiderA!, { kind: 'lock' })
  h.moveTo(hiderB!, 120, 40)
  h.intent(hiderB!, { kind: 'lock' })

  const samples: Record<string, ReplaySample[]> = {}
  for (const id of h.players) samples[id] = []
  const capture = (): void => {
    const t = h.now
    for (const id of h.players) {
      const pos = h.truePos.get(id)
      if (!pos) continue
      samples[id]?.push({ t, lat: pos.lat, lng: pos.lng, accuracy: 5 })
    }
  }

  h.advance(20, {
    onTick: (harness) => {
      if (harness.now % 5_000 === 0) capture()
    },
  })

  // Decoy from hider A, then a teleporting denner (records a speed flag).
  h.intent(hiderA!, { kind: 'decoy' })
  h.place(denner, h.truePos.get(hiderB!)!)
  h.advance(3, { onTick: () => undefined })
  h.intent(denner, { kind: 'tag' })
  const pending = h.view(hiderB!).me.pendingTag
  expect(pending).not.toBeNull()
  h.intent(hiderB!, { kind: 'tag_response', tagId: pending!.tagId, accept: true })

  // Run through the first announce, shrink, blackout and its end.
  h.advance(90, {
    onTick: (harness) => {
      if (harness.now % 5_000 === 0) capture()
    },
  })

  // The last hider reports a mocked fix; with auto-eliminate on this ends the
  // game and leaves a permanent cheat flag plus an elimination marker.
  h.sendFixRaw(hiderA!, {
    ...h.truePos.get(hiderA!)!,
    accuracy: 5,
    ts: h.now,
    mocked: true,
  })
  h.advance(1, {
    onTick: (harness) => {
      if (harness.now % 5_000 === 0) capture()
    },
  })
  capture()

  const startedAt = h.startedAt ?? h.now
  const endedAt = h.endedAt ?? h.now
  const players = h.players.map((id) => {
    const view = h.view(id)
    return { id, name: h.nameOf(id), role: view.me.role as Role }
  })
  const winner: GameWinner | null = h.endedAt !== null ? 'denners' : null
  const doc = buildReplayDoc({
    gameId: 'replay-fixture',
    mode: 'hide_seek',
    settings: h.settings,
    startedAt,
    endedAt,
    winner,
    players,
    events: h.allLogs,
    tracks: samples,
  })
  return { doc, samples, h }
}

describe('replay index from a recorded engine game', () => {
  const { doc, samples, h } = recordGame()
  const index = createReplayIndex(doc)
  const [hiderA, hiderB] = h.hiders
  const denner = h.denner()
  const start = doc.startedAt
  const shrinkAt = start + 20_000 + 60_000
  const blackoutStart = shrinkAt

  it('builds a valid, serialisable v1 document', () => {
    expect(isReplayDoc(doc)).toBe(true)
    expect(doc.v).toBe(1)
    const json = JSON.stringify(doc)
    expect(json.length).toBeGreaterThan(1_000)
    expect(isReplayDoc(JSON.parse(json))).toBe(true)
    expect(doc.events.length).toBeGreaterThan(10)
    expect(Object.keys(doc.tracks).length).toBe(3)
  })

  it('rebuilds count circles from the logged anchor', () => {
    const event = doc.events.find(
      (entry) => entry.type === 'count_circle_anchor' && entry.playerId === denner,
    )
    expect(event).toBeDefined()
    const circle = index.countCircles.find((entry) => entry.dennerId === denner)?.circle
    expect(circle).toBeDefined()
    // The anchor is the post-start fix, not the stale start-of-track sample.
    expect(distanceM(circle!.center, offsetM(IIT, 60, 200))).toBeLessThan(5)
    expect(circle!.radius).toBe(doc.settings.countCircleRadius)
  })

  it('reconstructs positions exactly at sample times and interpolates between', () => {
    const player = index.byId.get(hiderA!)!
    expect(player.track).not.toBeNull()
    for (const sample of samples[hiderA!]!) {
      const state = replayStateAt(index, sample.t).players.find((p) => p.id === hiderA)
      expect(state?.position?.lat).toBeCloseTo(sample.lat, 6)
      expect(state?.position?.lng).toBeCloseTo(sample.lng, 6)
    }
    const first = samples[hiderA!]![0]!
    const second = samples[hiderA!]![1]!
    const mid = replayStateAt(index, (first.t + second.t) / 2).players.find((p) => p.id === hiderA)
    expect(mid?.position?.lat).toBeCloseTo((first.lat + second.lat) / 2, 6)
  })

  it('knows locks, roles and the zombie conversion', () => {
    const early = replayStateAt(index, start + 10_000)
    const locked = early.players.find((p) => p.id === hiderA)
    expect(locked?.role).toBe('hider')
    expect(locked?.lock?.circle).not.toBeNull()
    expect(locked?.lock?.blob?.radius).toBe(doc.settings.blobRadius)
    expect(locked?.lock?.blob?.center).not.toEqual(locked?.lock?.circle?.center)

    const late = replayStateAt(index, start + 40_000)
    expect(roleAt(index, hiderB!, start + 10_000)).toBe('hider')
    expect(roleAt(index, hiderB!, start + 40_000)).toBe('denner')
    const zombie = late.players.find((p) => p.id === hiderB)
    expect(zombie?.lock).toBeNull()
    expect(index.tags.some((tag) => tag.result === 'zombie')).toBe(true)
    expect(late.activeTags.length).toBeGreaterThanOrEqual(0)
  })

  it('reconstructs the zone, next zone, blackout and freeze circles', () => {
    const before = replayStateAt(index, shrinkAt - 5_000)
    expect(before.nextZone).not.toBeNull()
    expect(nextZoneAt(index, shrinkAt - 5_000)?.at).toBe(shrinkAt)
    const announced = before.nextZone!.circle
    const after = replayStateAt(index, shrinkAt + 1_000)
    expect(after.zone?.radius).toBeCloseTo(announced.radius, 0)
    expect(after.zone?.center.lat).toBeCloseTo(announced.center.lat, 6)
    expect(after.nextZone).toBeNull()

    const blackout = replayStateAt(index, blackoutStart + 2_000).blackout
    expect(blackout?.startAt).toBe(blackoutStart)
    expect(blackout?.freezeCircles.length).toBeGreaterThan(0)
    expect(blackout?.freezeCircles[0]?.circle.radius).toBe(doc.settings.shrink.freezeRadius)
    expect(replayStateAt(index, blackoutStart + 31_000).blackout).toBeNull()

    // The shrink animation starts at the old radius and ends at the new one.
    const animatedEdge = animatedZoneAt(index, shrinkAt, 2_400)
    expect(animatedEdge?.radius).toBeCloseTo(doc.settings.playArea!.radius, 0)
    const animatedEnd = animatedZoneAt(index, shrinkAt + 2_400, 2_400)
    expect(animatedEnd?.radius).toBeCloseTo(after.zone!.radius, 0)
    expect(zoneAt(index, shrinkAt - 1)?.radius).toBeCloseTo(doc.settings.playArea!.radius, 0)
  })

  it('shows decoys only while they are live and the hider is a hider', () => {
    const state = replayStateAt(index, start + 25_000)
    expect(state.decoys.length).toBe(1)
    expect(state.decoys[0]?.hiderId).toBe(hiderA)
    expect(state.decoys[0]?.radius).toBe(doc.settings.blobRadius)
    // Hider A is eliminated when the blackout ends outside the new zone.
    const end = replayStateAt(index, index.end - 1)
    expect(end.players.find((p) => p.id === hiderA)?.eliminated).toBe(true)
  })

  it('keeps cheat flags and builds timeline markers', () => {
    const endFlags = replayStateAt(index, index.end - 1).players.flatMap((p) => p.flags)
    expect(endFlags).toContain('mock_location')
    const kinds = new Set(index.markers.map((marker) => marker.kind))
    expect(kinds.has('tag')).toBe(true)
    expect(kinds.has('shrink')).toBe(true)
    expect(kinds.has('blackout')).toBe(true)
    expect(kinds.has('flag')).toBe(true)
    expect(kinds.has('elimination')).toBe(true)
    for (let i = 1; i < index.markers.length; i += 1) {
      expect(index.markers[i]!.t).toBeGreaterThanOrEqual(index.markers[i - 1]!.t)
    }
    expect(index.markers.every((marker) => marker.t >= start && marker.t <= index.end)).toBe(true)
  })

  it('keeps a worst-case 12-player, 45-minute document under the wire budget', () => {
    const settings = h.settings
    const players = Array.from({ length: 12 }, (_, i) => ({
      id: `p${i}`,
      name: `Player ${i}`,
      role: (i === 0 ? 'denner' : 'hider') as Role,
    }))
    const tracks: Record<string, ReplaySample[]> = {}
    for (let p = 0; p < 12; p += 1) {
      const points: ReplaySample[] = []
      for (let i = 0; i < 540; i += 1) {
        const angle = (i / 540) * Math.PI * 2 + p
        const pos = offsetM(IIT, Math.cos(angle) * 400, Math.sin(angle) * 400)
        points.push({ t: 1_700_000_000_000 + i * 5_000, lat: pos.lat, lng: pos.lng, accuracy: 6 })
      }
      tracks[`p${p}`] = points
    }
    const events = Array.from({ length: 300 }, (_, i) => ({
      t: 1_700_000_000_000 + i * 9_000,
      type: 'flag',
      playerId: 'p1',
      data: { kind: 'speed' },
    }))
    const big = buildReplayDoc({
      gameId: 'size-fixture',
      mode: 'hide_seek',
      settings,
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_000_000_000 + 45 * 60_000,
      winner: 'hiders',
      players,
      events,
      tracks,
    })
    const bytes = new TextEncoder().encode(JSON.stringify(big)).length
    expect(bytes).toBeLessThan(600_000)
    // A sanity check that the document is still complete after compacting.
    expect(Object.keys(big.tracks)).toHaveLength(12)
    expect(createReplayIndex(big).players).toHaveLength(12)
  })
})

describe('replay: manhunt published blobs and decoys', () => {
  it('captures the cadence snapshots denners saw and the decoys they saw beside them', () => {
    const h = buildGame({
      mode: 'manhunt',
      hiders: 1,
      denners: 1,
      seed: 11,
      settings: { headstartSec: 10, timeLimitSec: 600, blobUpdateSec: 5, decoys: 1 },
    })
    const hider = h.hider()
    h.advanceToHunt()
    h.advance(2)
    h.intent(hider, { kind: 'decoy' })
    h.advance(30)

    const startedAt = h.startedAt as number
    const players = h.players.map((id) => ({
      id,
      name: h.nameOf(id),
      role: h.view(id).me.role as Role,
    }))
    const doc = buildReplayDoc({
      gameId: 'manhunt-blob-fixture',
      mode: 'manhunt',
      settings: h.settings,
      startedAt,
      endedAt: h.now,
      winner: 'hiders',
      players,
      events: h.allLogs,
      tracks: {},
    })
    const index = createReplayIndex(doc)

    expect(index.blobFrames.length).toBeGreaterThan(4)
    const frame = index.blobFrames[2]!
    expect(frame.blobs).toHaveLength(1)
    expect(frame.blobs[0]?.hiderId).toBe(hider)
    expect(frame.blobs[0]?.circle.radius).toBe(doc.settings.blobRadius)

    const mid = replayStateAt(index, frame.t + 1_000)
    expect(mid.blobs).toHaveLength(1)
    expect(mid.decoys).toHaveLength(1)
    expect(mid.decoys[0]?.radius).toBe(doc.settings.blobRadius)
    expect(distanceM(mid.blobs[0]!.circle.center, h.truePos.get(hider)!)).toBeGreaterThan(1)
  })
})
