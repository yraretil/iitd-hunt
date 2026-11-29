import { COUNT_ANCHOR_WINDOW_MS } from './engine/lifecycle'
import { destination, distanceM } from './geo'
import type { Circle, LatLng } from './geo'
import type { FlagKind, GameWinner, ReplayEvent, Role } from './engine/types'
import type { GameSettings } from './settings'

/**
 * Replay document (SPEC §5).
 *
 * The stored/wire document is the unredacted truth of a finished game and is
 * only ever served to its players. Tracks are delta-encoded integer
 * microdegrees so a 12-player, 45-minute game stays a few hundred kilobytes
 * even before gzip. Everything the viewer needs to rebuild the past is derived
 * from this document: no live server state and no extra fetches.
 *
 * This module is pure: no clocks, randomness, I/O or timers.
 */

export const REPLAY_VERSION = 1

/** One decoded track sample. */
export type ReplaySample = {
  /** Game time, ms epoch. Strictly increasing within a track. */
  t: number
  lat: number
  lng: number
  /** Reported accuracy in metres. */
  accuracy: number
}

/**
 * Columnar, delta-encoded track. Lat/lng are integer microdegrees (~0.11 m),
 * time deltas are integer milliseconds, accuracy is rounded metres.
 */
export type ReplayTrack = {
  /** Absolute time and position of the first sample. */
  t: number
  lat: number
  lng: number
  acc: number
  /** Deltas for every sample after the first. */
  dt: number[]
  dlat: number[]
  dlng: number[]
  /** Absolute accuracy per sample after the first. */
  a: number[]
}

/** A player as stored in the replay. `role` is the role at the final whistle. */
export type ReplayPlayerInfo = {
  id: string
  name: string
  role: Role
}

/** Versioned replay document. */
export type ReplayDoc = {
  v: typeof REPLAY_VERSION
  gameId: string
  mode: GameSettings['mode']
  settings: GameSettings
  startedAt: number
  endedAt: number
  winner: GameWinner | null
  players: ReplayPlayerInfo[]
  events: ReplayEvent[]
  tracks: Record<string, ReplayTrack>
}

export type BuildReplayInput = {
  gameId: string
  mode: GameSettings['mode']
  settings: GameSettings
  startedAt: number
  endedAt: number
  winner: GameWinner | null
  players: ReplayPlayerInfo[]
  events: ReplayEvent[]
  tracks: Record<string, ReplaySample[]>
}

const MICRO = 1_000_000

/** Longest gap that is safe to interpolate across in a straight line. */
export const TRACK_MAX_INTERPOLATION_GAP_MS = 45_000

/** Converts a recorded track to its compact form. */
export function encodeReplayTrack(samples: ReplaySample[]): ReplayTrack | null {
  const clean: ReplaySample[] = []
  for (const sample of samples) {
    if (
      !Number.isFinite(sample.t) ||
      !Number.isFinite(sample.lat) ||
      !Number.isFinite(sample.lng) ||
      !Number.isFinite(sample.accuracy)
    ) {
      continue
    }
    const previous = clean[clean.length - 1]
    if (previous !== undefined && sample.t <= previous.t) continue
    clean.push(sample)
  }
  const first = clean[0]
  if (first === undefined) return null

  const encoded: ReplayTrack = {
    t: Math.round(first.t),
    lat: Math.round(first.lat * MICRO),
    lng: Math.round(first.lng * MICRO),
    acc: Math.max(0, Math.round(first.accuracy)),
    dt: [],
    dlat: [],
    dlng: [],
    a: [],
  }
  let previous = first
  for (let i = 1; i < clean.length; i += 1) {
    const sample = clean[i]
    if (sample === undefined) continue
    const lat = Math.round(sample.lat * MICRO)
    const lng = Math.round(sample.lng * MICRO)
    encoded.dt.push(Math.round(sample.t - previous.t))
    encoded.dlat.push(lat - Math.round(previous.lat * MICRO))
    encoded.dlng.push(lng - Math.round(previous.lng * MICRO))
    encoded.a.push(Math.max(0, Math.round(sample.accuracy)))
    // Deltas are against the quantised previous point so decode is exact.
    previous = { ...sample, lat: lat / MICRO, lng: lng / MICRO }
  }
  return encoded
}

/** Decoded track columns for fast repeated sampling. */
export type DecodedTrack = {
  t: number[]
  lat: number[]
  lng: number[]
  accuracy: number[]
}

/** Expands a compact track into columns. Malformed tracks decode to null. */
export function decodeReplayTrack(track: ReplayTrack | null | undefined): DecodedTrack | null {
  if (!track) return null
  const t: number[] = [track.t]
  const lat: number[] = [track.lat / MICRO]
  const lng: number[] = [track.lng / MICRO]
  const accuracy: number[] = [track.acc]
  const count = Math.min(track.dt.length, track.dlat.length, track.dlng.length, track.a.length)
  for (let i = 0; i < count; i += 1) {
    const dt = track.dt[i] ?? 0
    if (!Number.isFinite(dt) || dt <= 0) break
    t.push((t[t.length - 1] ?? 0) + dt)
    lat.push((lat[lat.length - 1] ?? 0) + (track.dlat[i] ?? 0) / MICRO)
    lng.push((lng[lng.length - 1] ?? 0) + (track.dlng[i] ?? 0) / MICRO)
    accuracy.push(track.a[i] ?? 0)
  }
  return { t, lat, lng, accuracy }
}

/** Builds a versioned, compact replay document from raw recorder data. */
export function buildReplayDoc(input: BuildReplayInput): ReplayDoc {
  const tracks: Record<string, ReplayTrack> = {}
  for (const [playerId, samples] of Object.entries(input.tracks)) {
    const encoded = encodeReplayTrack(samples)
    if (encoded) tracks[playerId] = encoded
  }
  const events = [...input.events].sort((a, b) => a.t - b.t)
  return {
    v: REPLAY_VERSION,
    gameId: input.gameId,
    mode: input.mode,
    settings: input.settings,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    winner: input.winner,
    players: input.players,
    events,
    tracks,
  }
}

/**
 * Minimal structural validation for a replay received over the wire. The
 * server is trusted, but a truncated or wrong-version document must fail
 * loudly instead of crashing the viewer halfway through a scrub.
 */
export function isReplayDoc(value: unknown): value is ReplayDoc {
  if (typeof value !== 'object' || value === null) return false
  const doc = value as Partial<ReplayDoc>
  if (doc.v !== REPLAY_VERSION) return false
  if (typeof doc.gameId !== 'string' || doc.gameId.length === 0) return false
  if (doc.mode !== 'hide_seek' && doc.mode !== 'manhunt') return false
  if (typeof doc.settings !== 'object' || doc.settings === null) return false
  if (typeof doc.startedAt !== 'number' || typeof doc.endedAt !== 'number') return false
  if (doc.endedAt < doc.startedAt) return false
  if (!Array.isArray(doc.players) || !Array.isArray(doc.events)) return false
  if (typeof doc.tracks !== 'object' || doc.tracks === null) return false
  for (const player of doc.players) {
    if (typeof player !== 'object' || player === null) return false
    const row = player as Partial<ReplayPlayerInfo>
    if (typeof row.id !== 'string' || typeof row.name !== 'string') return false
    if (row.role !== 'hider' && row.role !== 'denner' && row.role !== 'spectator') return false
  }
  for (const event of doc.events) {
    if (typeof event !== 'object' || event === null) return false
    const row = event as Partial<ReplayEvent>
    if (typeof row.t !== 'number' || typeof row.type !== 'string') return false
  }
  for (const track of Object.values(doc.tracks)) {
    if (typeof track !== 'object' || track === null) return false
    const row = track as Partial<ReplayTrack>
    if (
      typeof row.t !== 'number' ||
      typeof row.lat !== 'number' ||
      typeof row.lng !== 'number' ||
      typeof row.acc !== 'number' ||
      !Array.isArray(row.dt) ||
      !Array.isArray(row.dlat) ||
      !Array.isArray(row.dlng) ||
      !Array.isArray(row.a)
    ) {
      return false
    }
  }
  return true
}

/** Index of `value` in an ascending array, or the insertion point - 1. */
function lastAtOrBefore(values: readonly number[], value: number): number {
  let low = 0
  let high = values.length - 1
  let found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if ((values[mid] ?? 0) <= value) {
      found = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return found
}

export type SampledPosition = { point: LatLng; accuracy: number }

/**
 * Position on a track at `t`, linearly interpolated. Before/after the track
 * the nearest endpoint is returned; null only for an empty track.
 */
export function sampleTrack(track: DecodedTrack, t: number): SampledPosition | null {
  const count = track.t.length
  if (count === 0) return null
  const firstT = track.t[0] ?? 0
  if (t <= firstT) {
    return {
      point: { lat: track.lat[0] ?? 0, lng: track.lng[0] ?? 0 },
      accuracy: track.accuracy[0] ?? 0,
    }
  }
  const lastIndex = count - 1
  const lastT = track.t[lastIndex] ?? firstT
  if (t >= lastT) {
    return {
      point: { lat: track.lat[lastIndex] ?? 0, lng: track.lng[lastIndex] ?? 0 },
      accuracy: track.accuracy[lastIndex] ?? 0,
    }
  }
  const left = lastAtOrBefore(track.t, t)
  const right = Math.min(lastIndex, left + 1)
  const t0 = track.t[left] ?? 0
  const t1 = track.t[right] ?? t0
  const span = t1 - t0
  if (span > TRACK_MAX_INTERPOLATION_GAP_MS) {
    // The player was offline for a long stretch. Do not invent a straight
    // line across it; hold the last known fix until the next real sample.
    return {
      point: { lat: track.lat[left] ?? 0, lng: track.lng[left] ?? 0 },
      accuracy: track.accuracy[left] ?? 0,
    }
  }
  const ratio = span <= 0 ? 0 : (t - t0) / span
  const lat0 = track.lat[left] ?? 0
  const lng0 = track.lng[left] ?? 0
  const accuracy0 = track.accuracy[left] ?? 0
  return {
    point: {
      lat: lat0 + ((track.lat[right] ?? lat0) - lat0) * ratio,
      lng: lng0 + ((track.lng[right] ?? lng0) - lng0) * ratio,
    },
    accuracy: accuracy0 + ((track.accuracy[right] ?? accuracy0) - accuracy0) * ratio,
  }
}

/** Splits a decoded track into drawable segments, breaking long gaps. */
export function trackSegments(track: DecodedTrack): ReplaySample[][] {
  const segments: ReplaySample[][] = []
  let current: ReplaySample[] = []
  for (let i = 0; i < track.t.length; i += 1) {
    const t = track.t[i] ?? 0
    const previous = track.t[i - 1]
    if (previous !== undefined && t - previous > TRACK_MAX_INTERPOLATION_GAP_MS) {
      if (current.length > 0) segments.push(current)
      current = []
    }
    current.push({
      t,
      lat: track.lat[i] ?? 0,
      lng: track.lng[i] ?? 0,
      accuracy: track.accuracy[i] ?? 0,
    })
  }
  if (current.length > 0) segments.push(current)
  return segments
}

// --------------------------------------------------------------------- index

export type ReplayLock = {
  /** Null marks a relocation window, a catch, or an elimination. */
  circle: Circle | null
  blob: Circle | null
}

export type ReplayRoleChange = { t: number; role: Role }

export type ReplayElimination = { t: number; reason: string }

export type ReplayFlag = { t: number; kind: FlagKind }

export type ReplayTagRecord = {
  tagId: string
  dennerId: string
  hiderId: string
  at: number
  /** Confirm/reject/void time, or null while unresolved at game end. */
  resolvedAt: number | null
  result: 'pending' | 'caught' | 'zombie' | 'rejected' | 'void'
  distanceM: number
}

export type ReplayZoneStep = { t: number; circle: Circle }

export type ReplayBlackout = {
  startAt: number
  until: number
  freezeUntil: number
  index: number
  /** Freeze circles are reconstructed from the denners' positions at start. */
  freezeCircles: Array<{ dennerId: string; circle: Circle }>
}

export type ReplayMarkerKind = 'tag' | 'elimination' | 'shrink' | 'blackout' | 'flag'

/** One timeline tick / event-sheet row. */
export type ReplayMarker = {
  t: number
  kind: ReplayMarkerKind
  title: string
  detail?: string
  playerId?: string
}

/** A drawable path stretch in one role colour. */
export type ReplayPath = { role: Role; points: ReplaySample[] }

export type IndexedReplayPlayer = {
  info: ReplayPlayerInfo
  initialRole: Role
  track: DecodedTrack | null
  /** Raw track segments, split only on long gaps. */
  segments: ReplaySample[][]
  /** Segments split again whenever the role changes (zombie turns red). */
  paths: ReplayPath[]
  roleChanges: ReplayRoleChange[]
  eliminations: ReplayElimination[]
  locks: Array<{ t: number; lock: ReplayLock }>
  flags: Array<{ t: number; kind: FlagKind; active: boolean }>
}

export type ReplayIndex = {
  doc: ReplayDoc
  start: number
  end: number
  duration: number
  players: IndexedReplayPlayer[]
  byId: Map<string, IndexedReplayPlayer>
  events: ReplayEvent[]
  markers: ReplayMarker[]
  tags: ReplayTagRecord[]
  zoneSteps: ReplayZoneStep[]
  announcements: Array<{ t: number; at: number; circle: Circle }>
  blackouts: ReplayBlackout[]
  countCircles: Array<{ dennerId: string; circle: Circle }>
  huntAt: number | null
  decoys: ReplayDecoy[]
  blobFrames: ReplayBlobFrame[]
}

export type ReplayDecoy = {
  id: string
  hiderId: string
  kind: 'blob' | 'compass'
  center: LatLng
  radius: number
  startAt: number
  until: number
}

/** One cadence snapshot of the Manhunt blobs published to denners. */
export type ReplayBlob = {
  id: string
  hiderId: string
  circle: Circle
}

export type ReplayBlobFrame = {
  t: number
  blobs: ReplayBlob[]
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function circleFromData(data: Record<string, unknown> | undefined): Circle | null {
  if (!data) return null
  const center = data.center
  const radius = num(data.radius)
  if (typeof center !== 'object' || center === null || radius === null) return null
  const lat = num((center as Record<string, unknown>).lat)
  const lng = num((center as Record<string, unknown>).lng)
  if (lat === null || lng === null) return null
  return { center: { lat, lng }, radius }
}

/**
 * Best usable fix inside the anchoring window, else the first usable one after
 * it. Only used for replays recorded before the engine logged the final anchor.
 */
function deriveCountAnchor(
  track: DecodedTrack | null,
  start: number,
  maxAccuracyM: number,
): LatLng | null {
  if (track === null) return null
  const windowEnd = start + COUNT_ANCHOR_WINDOW_MS
  let bestIndex = -1
  let bestAccuracy = Number.POSITIVE_INFINITY
  for (let i = 0; i < track.t.length; i += 1) {
    const at = track.t[i]
    const accuracy = track.accuracy[i]
    if (at === undefined || accuracy === undefined || at < start) continue
    if (accuracy > maxAccuracyM) continue
    if (at < windowEnd) {
      // Lower accuracy is better; equal accuracy means the later fix wins.
      if (accuracy <= bestAccuracy) {
        bestIndex = i
        bestAccuracy = accuracy
      }
      continue
    }
    if (bestIndex === -1) bestIndex = i
    break
  }
  const lat = bestIndex < 0 ? undefined : track.lat[bestIndex]
  const lng = bestIndex < 0 ? undefined : track.lng[bestIndex]
  if (lat === undefined || lng === undefined) return null
  return { lat, lng }
}

/**
 * Precomputes every timeline the viewer needs. Build once per replay; all
 * frame-time lookups are binary searches over small arrays.
 */
export function createReplayIndex(doc: ReplayDoc): ReplayIndex {
  const start = doc.startedAt
  const end = Math.max(doc.endedAt, start + 1)
  const events = [...doc.events].sort((a, b) => a.t - b.t)
  const byId = new Map<string, IndexedReplayPlayer>()

  const startedDenners = new Set<string>()
  const startedRoles = new Map<string, Role>()
  let huntAt: number | null = null
  let countCircles: Array<{ dennerId: string; circle: Circle }> = []
  const anchoredCentres = new Map<string, Circle>()
  const zoneSteps: ReplayZoneStep[] = []
  const announcements: Array<{ t: number; at: number; circle: Circle }> = []
  const blackouts: ReplayBlackout[] = []
  const decoys: ReplayDecoy[] = []
  const blobFrames: ReplayBlobFrame[] = []
  const markers: ReplayMarker[] = []
  const names = new Map(doc.players.map((player) => [player.id, player.name]))
  const nameOf = (id: string | undefined): string =>
    id === undefined ? 'Player' : names.get(id) ?? 'Player'

  for (const event of events) {
    const data = event.data
    if (event.type === 'game_start') {
      const ids = data?.dennerIds
      if (Array.isArray(ids)) {
        for (const id of ids) {
          if (typeof id === 'string') startedDenners.add(id)
        }
      }
    }
    if (event.type === 'player_join') {
      const role = str(data?.role)
      if (role === 'hider' || role === 'denner' || role === 'spectator') {
        startedRoles.set(event.playerId ?? '', role)
      }
    }
    if (event.type === 'count_circle_anchor' && event.playerId !== undefined) {
      const circle = circleFromData(data)
      if (circle) anchoredCentres.set(event.playerId, circle)
    }
    if (event.type === 'phase_change' && data?.phase === 'hunt') huntAt = event.t
    if (event.type === 'zone_shrink') {
      const circle = circleFromData(data)
      if (circle) zoneSteps.push({ t: event.t, circle })
    }
    if (event.type === 'zone_announce') {
      const circle = circleFromData(data)
      const at = num(data?.at)
      if (circle && at !== null) announcements.push({ t: event.t, at, circle })
    }
    if (event.type === 'blackout_start') {
      const until = num(data?.until)
      const freezeUntil = num(data?.freezeUntil)
      const index = num(data?.index)
      if (until !== null) {
        blackouts.push({
          startAt: event.t,
          until,
          freezeUntil: freezeUntil ?? event.t,
          index: index ?? 0,
          freezeCircles: [],
        })
        markers.push({
          t: event.t,
          kind: 'blackout',
          title: 'Blackout',
          detail: 'Denners blind, hiders relock',
        })
      }
    }
    if (event.type === 'flag') {
      const kind = str(data?.kind) as FlagKind | null
      if (kind) {
        markers.push({
          t: event.t,
          kind: 'flag',
          title: flagLabel(kind),
          detail: nameOf(event.playerId),
          playerId: event.playerId,
        })
      }
    }
    if (event.type === 'decoy') {
      const center = data?.center
      const lat = center && typeof center === 'object' ? num((center as Record<string, unknown>).lat) : null
      const lng = center && typeof center === 'object' ? num((center as Record<string, unknown>).lng) : null
      const until = num(data?.until)
      const id = str(data?.decoyId)
      if (lat !== null && lng !== null && until !== null && id && event.playerId) {
        const kind = data?.kind === 'compass' ? 'compass' : 'blob'
        decoys.push({
          id,
          hiderId: event.playerId,
          kind,
          center: { lat, lng },
          radius: doc.settings.blobRadius,
          startAt: event.t,
          until,
        })
      }
    }
    if (event.type === 'decoy_expired') {
      const id = str(data?.decoyId)
      const decoy = decoys.find((entry) => entry.id === id)
      if (decoy) decoy.until = Math.min(decoy.until, event.t)
    }
    if (event.type === 'blob_update') {
      const rawBlobs = data?.blobs
      if (Array.isArray(rawBlobs)) {
        const frame: ReplayBlob[] = []
        for (const raw of rawBlobs) {
          if (typeof raw !== 'object' || raw === null) continue
          const blob = raw as Record<string, unknown>
          const id = str(blob.id)
          const hiderId = str(blob.hiderId)
          const lat = num(blob.lat)
          const lng = num(blob.lng)
          const radius = num(blob.radius)
          if (id === null || hiderId === null || lat === null || lng === null || radius === null) {
            continue
          }
          frame.push({ id, hiderId, circle: { center: { lat, lng }, radius } })
        }
        blobFrames.push({ t: event.t, blobs: frame })
      }
    }
  }

  // Initial zones: the play area until the first shrink.
  if (doc.settings.playArea) {
    zoneSteps.unshift({ t: start, circle: doc.settings.playArea })
  }

  // Player indexes, then a second pass that needs their tracks (blackouts).
  for (const info of doc.players) {
    const decoded = decodeReplayTrack(doc.tracks[info.id])
    // Start roles come from game_start (denners) and late-join events. A
    // player's stored `role` is their *final* role and must never be used:
    // zombies and eliminated hiders would be misclassified.
    const initialRole: Role = startedDenners.has(info.id)
      ? 'denner'
      : startedRoles.get(info.id) ?? 'hider'
    const player: IndexedReplayPlayer = {
      info,
      initialRole,
      track: decoded,
      segments: decoded ? trackSegments(decoded) : [],
      paths: [],
      roleChanges: [],
      eliminations: [],
      locks: [],
      flags: [],
    }
    byId.set(info.id, player)
  }

  for (const event of events) {
    const player = event.playerId ? byId.get(event.playerId) : undefined
    if (event.type === 'lock' && player) {
      const circle = circleFromData(event.data)
      if (circle) {
        const blobCenter = event.data?.blobCenter
        const lat =
          blobCenter && typeof blobCenter === 'object'
            ? num((blobCenter as Record<string, unknown>).lat)
            : null
        const lng =
          blobCenter && typeof blobCenter === 'object'
            ? num((blobCenter as Record<string, unknown>).lng)
            : null
        const blob: Circle | null =
          lat !== null && lng !== null
            ? { center: { lat, lng }, radius: doc.settings.blobRadius }
            : null
        player.locks.push({ t: event.t, lock: { circle, blob } })
      }
    }
    if ((event.type === 'relocate' || event.type === 'zombie' || event.type === 'eliminate') && player) {
      player.locks.push({ t: event.t, lock: { circle: null, blob: null } })
    }
    if (event.type === 'flag' && player) {
      const kind = str(event.data?.kind) as FlagKind | null
      if (kind) player.flags.push({ t: event.t, kind, active: true })
    }
    if (event.type === 'flag_clear' && player) {
      const kind = str(event.data?.kind) as FlagKind | null
      if (kind) player.flags.push({ t: event.t, kind, active: false })
    }
    if (event.type === 'zombie' && player) {
      player.roleChanges.push({ t: event.t, role: 'denner' })
    }
    if (event.type === 'eliminate' && player) {
      const reason = str(event.data?.reason) ?? 'eliminated'
      player.eliminations.push({ t: event.t, reason })
      player.roleChanges.push({ t: event.t, role: 'spectator' })
      markers.push({
        t: event.t,
        kind: 'elimination',
        title: `${nameOf(event.playerId)} eliminated`,
        detail: reason,
        playerId: event.playerId,
      })
    }
    if (event.type === 'zone_shrink') {
      const circle = circleFromData(event.data)
      if (circle) {
        markers.push({
          t: event.t,
          kind: 'shrink',
          title: 'Zone shrinks',
          detail: `${Math.round(circle.radius)} m radius`,
        })
      }
    }
  }

  // Colour paths by the role at each sample, and stop them at elimination.
  for (const player of byId.values()) {
    const eliminatedAt = player.eliminations[0]?.t ?? Number.POSITIVE_INFINITY
    for (const segment of player.segments) {
      let current: ReplaySample[] = []
      let currentRole: Role | null = null
      for (const sample of segment) {
        if (sample.t > eliminatedAt) break
        const role = roleAtEvent(player, sample.t)
        if (currentRole !== null && role !== currentRole) {
          player.paths.push({ role: currentRole, points: current })
          current = []
        }
        currentRole = role
        current.push(sample)
      }
      if (current.length > 0 && currentRole !== null) {
        player.paths.push({ role: currentRole, points: current })
      }
    }
  }

  // Tags: a tag event opens a record; confirm/reject/dispute close it.
  const tags: ReplayTagRecord[] = []
  for (const event of events) {
    if (event.type === 'tag') {
      const hiderId = str(event.data?.hiderId)
      const tagId = str(event.data?.tagId)
      if (hiderId && tagId && event.playerId) {
        tags.push({
          tagId,
          dennerId: event.playerId,
          hiderId,
          at: event.t,
          resolvedAt: null,
          result: 'pending',
          distanceM: num(event.data?.distanceM) ?? 0,
        })
        markers.push({
          t: event.t,
          kind: 'tag',
          title: `Tag on ${nameOf(hiderId)}`,
          detail: `${nameOf(event.playerId)} · ${(num(event.data?.distanceM) ?? 0).toFixed(1)} m`,
          playerId: hiderId,
        })
      }
    }
    if (event.type === 'tag_confirm') {
      const tagId = str(event.data?.tagId)
      const tag = tags.find((entry) => entry.tagId === tagId)
      if (tag) {
        tag.resolvedAt = event.t
        tag.result = event.data?.zombie === true ? 'zombie' : 'caught'
      }
    }
    if (event.type === 'tag_reject') {
      const tagId = str(event.data?.tagId)
      const tag = tags.find((entry) => entry.tagId === tagId)
      if (tag) {
        tag.resolvedAt = event.t
        tag.result = 'rejected'
      }
    }
    if (event.type === 'tag_dispute') {
      const tagId = str(event.data?.tagId)
      const tag = tags.find((entry) => entry.tagId === tagId)
      if (tag && tag.resolvedAt === null) tag.result = 'pending'
    }
    if (event.type === 'game_over') {
      for (const tag of tags) {
        if (tag.resolvedAt === null) tag.result = 'void'
      }
    }
  }

  // Header flags are also useful as timeline entries, so scan them once more
  // with their clear times folded into the player timelines above.

  // Freeze circles and count circles depend on positions at the event time.
  for (const blackout of blackouts) {
    for (const player of byId.values()) {
      if (roleAtEvent(player, blackout.startAt) !== 'denner') continue
      const sample = player.track ? sampleTrack(player.track, blackout.startAt) : null
      if (!sample) continue
      blackout.freezeCircles.push({
        dennerId: player.info.id,
        circle: { center: sample.point, radius: doc.settings.shrink.freezeRadius },
      })
    }
  }
  if (huntAt !== null && doc.settings.playArea) {
    const dennerIds = new Set<string>()
    for (const player of byId.values()) {
      if (roleAtEvent(player, start) === 'denner') dennerIds.add(player.info.id)
    }
    countCircles = [...dennerIds].map((dennerId) => {
      const anchored = anchoredCentres.get(dennerId)
      if (anchored) return { dennerId, circle: anchored }
      const player = byId.get(dennerId)
      const anchor = deriveCountAnchor(
        player?.track ?? null,
        start,
        doc.settings.antiCheat.maxAccuracyM,
      )
      const sample = player?.track ? sampleTrack(player.track, start) : null
      return {
        dennerId,
        circle: {
          center: anchor ?? sample?.point ?? doc.settings.playArea!.center,
          radius: doc.settings.countCircleRadius,
        },
      }
    })
  }

  markers.sort((a, b) => a.t - b.t)
  return {
    doc,
    start,
    end,
    duration: Math.max(1, end - start),
    players: [...byId.values()],
    byId,
    events,
    markers,
    tags,
    zoneSteps,
    announcements,
    blackouts,
    countCircles,
    huntAt,
    decoys,
    blobFrames,
  }
}

function flagLabel(kind: FlagKind): string {
  switch (kind) {
    case 'location_off':
      return 'Location off'
    case 'mock_location':
      return 'Mock location'
    case 'speed':
      return 'Impossible speed'
    case 'left_count_circle':
      return 'Left count circle'
    case 'left_freeze_circle':
      return 'Left freeze circle'
    case 'low_accuracy':
      return 'Weak GPS'
  }
}

/** Role at `t`, derived from the game-start roles and later role changes. */
export function roleAtEvent(player: IndexedReplayPlayer, t: number): Role {
  let role = player.initialRole
  for (const change of player.roleChanges) {
    if (change.t > t) break
    role = change.role
  }
  return role
}

export function roleAt(index: ReplayIndex, playerId: string, t: number): Role | null {
  const player = index.byId.get(playerId)
  return player ? roleAtEvent(player, t) : null
}

function lastEntry<T extends { t: number }>(entries: readonly T[], t: number): T | null {
  let found: T | null = null
  for (const entry of entries) {
    if (entry.t > t) break
    found = entry
  }
  return found
}

/** The lock/blob in force at `t`; null before the first lock or while relocating. */
export function lockAt(player: IndexedReplayPlayer, t: number): ReplayLock | null {
  return lastEntry(player.locks, t)?.lock ?? null
}

/** Published Manhunt blobs in force at `t` (the last cadence snapshot). */
export function blobsAt(index: ReplayIndex, t: number): ReplayBlob[] {
  return lastEntry(index.blobFrames, t)?.blobs ?? []
}

/** Flags active at `t`, folding set and clear events in order. */
export function flagsAt(player: IndexedReplayPlayer, t: number): FlagKind[] {
  const active = new Set<FlagKind>()
  for (const flag of player.flags) {
    if (flag.t > t) break
    if (flag.active) active.add(flag.kind)
    else active.delete(flag.kind)
  }
  return [...active]
}

/** First elimination time, or null when the player survived. */
export function eliminatedAt(player: IndexedReplayPlayer): number | null {
  return player.eliminations[0]?.t ?? null
}

export function isEliminatedAt(player: IndexedReplayPlayer, t: number): boolean {
  const at = eliminatedAt(player)
  return at !== null && t >= at
}

/** Current zone, or null before the game starts / when there is no play area. */
export function zoneAt(index: ReplayIndex, t: number): Circle | null {
  const step = lastEntry(index.zoneSteps, t)
  return step ? step.circle : index.zoneSteps[0]?.circle ?? null
}

/** The next zone shown to players, if an announcement is pending at `t`. */
export function nextZoneAt(index: ReplayIndex, t: number): { circle: Circle; at: number } | null {
  for (let i = index.announcements.length - 1; i >= 0; i -= 1) {
    const entry = index.announcements[i]
    if (!entry || entry.t > t) continue
    if (entry.at <= t) return null
    // A later announcement or shrink after this one supersedes it.
    const laterShrink = index.zoneSteps.some((step) => step.t > entry.t && step.t <= t)
    return laterShrink ? null : { circle: entry.circle, at: entry.at }
  }
  return null
}

export function activeBlackoutAt(index: ReplayIndex, t: number): ReplayBlackout | null {
  if (t >= index.end) return null
  for (const blackout of index.blackouts) {
    if (t >= blackout.startAt && t < blackout.until) return blackout
  }
  return null
}

export type ReplayPlayerState = {
  id: string
  name: string
  role: Role
  eliminated: boolean
  position: LatLng | null
  accuracy: number
  lock: ReplayLock | null
  flags: FlagKind[]
}

export type ReplayState = {
  t: number
  players: ReplayPlayerState[]
  zone: Circle | null
  nextZone: { circle: Circle; at: number } | null
  blackout: ReplayBlackout | null
  decoys: ReplayDecoy[]
  blobs: ReplayBlob[]
  activeTags: ReplayTagRecord[]
}

/**
 * Full reconstructed state at `t`. This is the reference implementation used
 * by tests; the viewer samples tracks directly to avoid per-frame allocation.
 */
export function replayStateAt(index: ReplayIndex, t: number): ReplayState {
  const players: ReplayPlayerState[] = index.players.map((player) => {
    const role = roleAtEvent(player, t)
    const eliminated = player.eliminations.some((entry) => entry.t <= t)
    const sample = player.track ? sampleTrack(player.track, t) : null
    const lockEntry = lastEntry(player.locks, t)
    const activeFlags = new Set<FlagKind>()
    for (const flag of player.flags) {
      if (flag.t > t) break
      if (flag.active) activeFlags.add(flag.kind)
      else activeFlags.delete(flag.kind)
    }
    const lock = lockEntry?.lock ?? null
    return {
      id: player.info.id,
      name: player.info.name,
      role,
      eliminated,
      position: sample?.point ?? null,
      accuracy: sample?.accuracy ?? 0,
      lock: role === 'hider' ? lock : null,
      flags: [...activeFlags],
    }
  })
  return {
    t,
    players,
    zone: zoneAt(index, t),
    nextZone: nextZoneAt(index, t),
    blackout: activeBlackoutAt(index, t),
    decoys: index.decoys.filter(
      (decoy) => t >= decoy.startAt && t < decoy.until && !isGone(index, decoy.hiderId, t),
    ),
    blobs: activeBlackoutAt(index, t)
      ? []
      : blobsAt(index, t).filter((blob) => !isGone(index, blob.hiderId, t)),
    activeTags: index.tags.filter(
      (tag) =>
        t >= tag.at &&
        (tag.resolvedAt === null ? t <= index.end : t < tag.resolvedAt),
    ),
  }
}

function isGone(index: ReplayIndex, playerId: string, t: number): boolean {
  const player = index.byId.get(playerId)
  if (!player) return false
  return player.eliminations.some((entry) => entry.t <= t) || roleAtEvent(player, t) === 'denner'
}

/**
 * Zone interpolation for the animated shrink: for `durationMs` after a shrink
 * the circle grows from the previous zone into the new one. Returns the
 * display circle only; `zoneAt` remains the authoritative state.
 */
export function animatedZoneAt(index: ReplayIndex, t: number, durationMs = 2400): Circle | null {
  const current = zoneAt(index, t)
  if (!current) return null
  let stepIndex = -1
  for (let i = 0; i < index.zoneSteps.length; i += 1) {
    const step = index.zoneSteps[i]
    if (step && step.t <= t) stepIndex = i
    else break
  }
  const step = index.zoneSteps[stepIndex]
  const previous = index.zoneSteps[stepIndex - 1]
  if (!step || !previous || stepIndex === 0 || t - step.t >= durationMs) return current
  const ratio = Math.max(0, Math.min(1, (t - step.t) / durationMs))
  const eased = 1 - (1 - ratio) ** 3
  return {
    center: {
      lat: previous.circle.center.lat + (current.center.lat - previous.circle.center.lat) * eased,
      lng: previous.circle.center.lng + (current.center.lng - previous.circle.center.lng) * eased,
    },
    radius: previous.circle.radius + (current.radius - previous.circle.radius) * eased,
  }
}

/** Great-circle helper re-exported for viewer hit-testing. */
export function replayDistance(a: LatLng, b: LatLng): number {
  return distanceM(a, b)
}

/**
 * Point on the bearing from `center` at `distance`, used by tests to build
 * realistic tracks without depending on the engine.
 */
export function replayDestination(center: LatLng, bearing: number, distance: number): LatLng {
  return destination(center, bearing, distance)
}
