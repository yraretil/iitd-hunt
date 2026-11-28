import { gzipSync } from 'node:zlib'
import type { GameSettings, Output } from '@den/shared'
import type { Fix } from '@den/shared'

/** One downsampled track point. Coordinates here are replay-only truth. */
export type ReplayTrackPoint = {
  t: number
  lat: number
  lng: number
  accuracy: number
}

export type ReplayPlayer = {
  id: string
  name: string
  role: string
}

/**
 * The stored replay document. It is the unredacted ground truth (real paths,
 * locks, tags, zone shrinks) and is only ever served to players of that game
 * after it ended; the leak invariant applies to live traffic, not replays.
 */
export type ReplayFile = {
  version: 1
  gameId: string
  mode: GameSettings['mode']
  settings: GameSettings
  startedAt: number
  endedAt: number
  winner: string | null
  players: ReplayPlayer[]
  events: Output['log']
  tracks: Record<string, ReplayTrackPoint[]>
}

/** One raw track point per 5 s of game time (SPEC §5). */
const TRACK_INTERVAL_MS = 5_000
/** Safety cap so a pathological game cannot exhaust memory. */
const MAX_EVENTS = 250_000

export class ReplayRecorder {
  private readonly events: Output['log'] = []
  private readonly tracks = new Map<string, ReplayTrackPoint[]>()
  private readonly lastSampleAt = new Map<string, number>()

  constructor(
    readonly gameId: string,
    readonly mode: GameSettings['mode'],
    readonly settings: GameSettings,
    readonly startedAt: number,
  ) {}

  /** Records engine events (exact coordinates allowed: server-only). */
  addOutput(out: Pick<Output, 'log'> | null | undefined): void {
    if (!out?.log) return
    for (const event of out.log) {
      if (this.events.length >= MAX_EVENTS) break
      this.events.push(event)
    }
  }

  /**
   * Records a location input on the 5 s grid. `now` is game time; client `ts`
   * is not trusted for the grid because clocks and replay pacing are server-side.
   */
  addFix(playerId: string, fix: Fix, now: number): void {
    const last = this.lastSampleAt.get(playerId)
    if (last !== undefined && now - last < TRACK_INTERVAL_MS) return
    let track = this.tracks.get(playerId)
    if (!track) {
      track = []
      this.tracks.set(playerId, track)
    }
    track.push({ t: now, lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy })
    this.lastSampleAt.set(playerId, now)
  }

  build(input: {
    endedAt: number
    winner: string | null
    players: ReplayPlayer[]
  }): ReplayFile {
    const tracks: Record<string, ReplayTrackPoint[]> = {}
    for (const [playerId, points] of this.tracks) tracks[playerId] = points
    return {
      version: 1,
      gameId: this.gameId,
      mode: this.mode,
      settings: this.settings,
      startedAt: this.startedAt,
      endedAt: input.endedAt,
      winner: input.winner,
      players: input.players,
      events: this.events,
      tracks,
    }
  }
}

/** Serialises and compresses a replay for storage. */
export function encodeReplay(replay: ReplayFile): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(replay), 'utf8'), { level: 9 })
}
