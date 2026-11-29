import { gzipSync } from 'node:zlib'
import { buildReplayDoc } from '@den/shared'
import type { GameSettings, Output, ReplayDoc, ReplayPlayerInfo, ReplaySample } from '@den/shared'
import type { Fix } from '@den/shared'

/** One participant as stored in the replay. */
export type ReplayPlayer = ReplayPlayerInfo

/** The stored (already compact and versioned) replay document. */
export type ReplayFile = ReplayDoc

/** One raw track point per 5 s of game time (SPEC §5). */
const TRACK_INTERVAL_MS = 5_000
/**
 * Safety cap so a pathological game cannot exhaust memory. Real games log a
 * few hundred events; 20k still leaves a 45-minute, 12-player game far below
 * the replay payload budget while bounding a malicious 24-player flood.
 */
const MAX_EVENTS = 20_000

export class ReplayRecorder {
  private readonly events: Output['log'] = []
  private readonly tracks = new Map<string, ReplaySample[]>()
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
      if (this.events.length >= MAX_EVENTS) return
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

  /** Builds the compact v1 document; tracks are delta-encoded microdegrees. */
  build(input: {
    endedAt: number
    winner: ReplayDoc['winner']
    players: ReplayPlayerInfo[]
  }): ReplayDoc {
    const tracks: Record<string, ReplaySample[]> = {}
    for (const [playerId, samples] of this.tracks) tracks[playerId] = samples
    return buildReplayDoc({
      gameId: this.gameId,
      mode: this.mode,
      settings: this.settings,
      startedAt: this.startedAt,
      endedAt: input.endedAt,
      winner: input.winner,
      players: input.players,
      events: this.events,
      tracks,
    })
  }
}

/** Serialises and compresses a replay for storage. */
export function encodeReplay(replay: ReplayDoc): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(replay), 'utf8'), { level: 9 })
}
