import { createRng } from '../rng'
import type { IdGen, Rng } from '../rng'
import type { GameSettings } from '../settings'
import type { GameState, PlayerState, Role } from './types'
import type { PlayerId } from '../protocol'
import type { Output } from './types'

/** Creates one player in its neutral lobby form. */
export function newPlayer(
  id: PlayerId,
  name: string,
  now: number,
  role: Role = 'hider',
): PlayerState {
  return {
    id,
    name,
    role,
    status: 'active',
    joinedAt: now,
    lastFix: null,
    lastFixTs: null,
    lastFixAt: null,
    accuracy: null,
    locationLost: null,
    flags: new Map(),
    volunteered: false,
    connected: true,
    lock: null,
    autoLockPending: false,
    relocationsLeft: 0,
    relocatingUntil: null,
    decoysLeft: 0,
    pendingTag: null,
    tagCooldownUntil: null,
    protectedUntil: null,
    countCircle: null,
    countCircleAccuracy: null,
    countCircleAnchored: false,
    frozenUntil: null,
    freezeCircle: null,
    blackoutLocksUsed: 0,
    dwell: {
      hide: { since: null },
      zone: { since: null },
      count: { since: null },
      freeze: { since: null },
    },
    outsideWarningUntil: null,
    revealed: false,
    speedSince: null,
    lowAccuracySince: null,
    moveWindow: [],
    countOutsideReported: false,
    proximityLevel: 0,
    blobId: null,
    drift: null,
    driftAt: null,
  }
}

/** Options accepted by `createGame`. */
export type CreateGameOptions = {
  id: string
  seed: number
  settings: GameSettings
  hostId: PlayerId
  /**
   * Randomness source. The server injects a CSPRNG so nothing derived from the
   * 32-bit seed can be recovered from published blobs (C1). Tests omit it.
   */
  rng?: Rng
  /** Opaque-id source. The server injects 128-bit crypto ids; tests omit it. */
  idGen?: IdGen
}

/** Deterministic 128-bit hex id from an engine RNG (test default only). */
function rngIdGen(rng: Rng): IdGen {
  const alphabet = '0123456789abcdef'
  return () => {
    let id = ''
    for (let i = 0; i < 32; i += 1) {
      id += alphabet.charAt(rng.int(0, alphabet.length))
    }
    return id
  }
}

/** Creates a lobby state. Server-owned and mutated in place afterwards. */
export function createGame(opts: CreateGameOptions): GameState {
  const rng = opts.rng ?? createRng(opts.seed)
  return {
    id: opts.id,
    seed: opts.seed,
    mode: opts.settings.mode,
    settings: opts.settings,
    rng,
    idGen: opts.idGen ?? rngIdGen(rng),
    usedIds: new Set(),
    phase: 'lobby',
    now: 0,
    createdAt: 0,
    startedAt: null,
    endsAt: null,
    endedAt: null,
    winner: null,
    hostId: opts.hostId,
    players: new Map(),
    order: [],
    headstartBaseEnd: null,
    pausedMs: 0,
    paused: false,
    pauseStartedAt: null,
    huntStartedAt: null,
    zone: opts.settings.playArea,
    zoneSchedule: [],
    shrinkIndex: 0,
    announcedIndex: 0,
    announcedNextZone: null,
    blackout: null,
    publishedBlobs: new Map(),
    publishedCompass: new Map(),
    compassTargets: new Map(),
    publishedTracked: new Map(),
    nextBlobPublishAt: null,
    nextCompassPublishAt: null,
    decoys: [],
    tags: new Map(),
  }
}

/** Returns a player by id, or undefined. */
export function getPlayer(st: GameState, id: PlayerId): PlayerState | undefined {
  return st.players.get(id)
}

/** All players in join order. */
export function playersInOrder(st: GameState): PlayerState[] {
  const out: PlayerState[] = []
  for (const id of st.order) {
    const p = st.players.get(id)
    if (p !== undefined) out.push(p)
  }
  return out
}

/** True for a hider who is still in the game (including a pending tag). */
export function isAliveHider(p: PlayerState): boolean {
  return p.role === 'hider' && p.status !== 'eliminated'
}

/** Number of hiders who have not been caught or eliminated. */
export function aliveHiderCount(st: GameState): number {
  let count = 0
  for (const p of st.players.values()) if (isAliveHider(p)) count += 1
  return count
}

/** Ids of players who can see the denner map (denners and spectators). */
export function dennerViewers(st: GameState): PlayerId[] {
  const ids: PlayerId[] = []
  for (const p of playersInOrder(st)) {
    if (p.role === 'denner' || p.role === 'spectator') ids.push(p.id)
  }
  return ids
}

/** True when a protection window is still active. */
export function isProtected(p: PlayerState, now: number): boolean {
  return p.protectedUntil !== null && p.protectedUntil > now
}

/**
 * Builds an opaque id that is unique within the game. IDs come from the
 * injected `idGen`, never from a published RNG state.
 */
export function opaqueId(st: GameState): string {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const id = st.idGen()
    if (typeof id !== 'string' || id.length === 0 || id.length > 64) continue
    if (st.usedIds.has(id)) continue
    st.usedIds.add(id)
    return id
  }
  throw new Error('could not allocate a unique opaque id')
}

