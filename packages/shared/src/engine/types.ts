import type { Band, Sector } from '../bands'
import type { DriftState } from '../fuzz'
import type { Circle, DwellState, Fix, LatLng } from '../geo'
import type { HostAction, Intent, PlayerId } from '../protocol'
import type { IdGen, Rng } from '../rng'
import type { GameSettings } from '../settings'
import type { ZoneStep } from '../zone'

/** Role a player currently holds. Spectators watch the denner view. */
export type Role = 'hider' | 'denner' | 'spectator'

/** Game phase. */
export type Phase = 'lobby' | 'headstart' | 'hunt' | 'ended'

/** Player status shown to clients. A pending tag has not caught its target yet. */
export type PlayerStatus = 'active' | 'pending_tag' | 'eliminated'

/** Who won a finished game. */
export type GameWinner = 'hiders' | 'denners' | 'aborted'

/** Machine-readable cheat/fairness flags. */
export type FlagKind =
  | 'location_off'
  | 'mock_location'
  | 'speed'
  | 'left_count_circle'
  | 'left_freeze_circle'
  | 'low_accuracy'

/** A public flag row. */
export type FlagView = { kind: FlagKind; since: number }

/** Quantised compass reading. `sector` is omitted when arrows are disabled. */
export type CompassReading = { band: Band; sector?: Sector }

/** A hider's hide circle plus the fuzzed blob generated once for it. */
export type LockState = {
  center: LatLng
  radius: number
  blobId: string
  /** Stored fuzzed centre; never recomputed from the real position. */
  blobCenter: LatLng
}

/** The hider-visible part of a lock. */
export type LockView = { center: LatLng; radius: number; blobId: string }

/** A tag awaiting the target's response or the auto-confirm timer. */
export type PendingTagState = {
  tagId: string
  by: PlayerId
  at: number
  autoConfirmAt: number
  disputed: boolean
}

/** Lifecycle of one tag attempt. */
export type TagStatus = 'pending' | 'confirmed' | 'disputed' | 'rejected' | 'void'

/** Full-fidelity tag record kept for disputes and replay. */
export type TagRecord = {
  id: string
  dennerId: PlayerId
  hiderId: PlayerId
  at: number
  autoConfirmAt: number
  /** When a disputed tag auto-upstands; null unless disputed. */
  disputeResolveAt: number | null
  status: TagStatus
  distanceM: number
}

/** A decoy is either a fake blob or a compass redirect in hot/cold manhunt. */
export type DecoyKind = 'blob' | 'compass'

/** One deployed decoy. */
export type DecoyState = {
  id: string
  hiderId: PlayerId
  kind: DecoyKind
  center: LatLng
  radius: number
  createdAt: number
  until: number
  /** Denners whose compass was pointing at the hider when a compass decoy was placed. */
  redirectDennerIds: PlayerId[]
}

/** A blob centre that has been published to denners. */
export type PublishedBlob = {
  id: string
  circle: Circle
  /** Internal only; stripped by `project`. */
  hiderId: PlayerId
}

/** Hide-and-seek blackout timeline, anchored to one zone shrink. */
export type BlackoutState = {
  stepIndex: number
  startAt: number
  until: number
  freezeUntil: number
  freezeEnded: boolean
}

/** All dwell trackers owned by one player. */
export type PlayerDwells = {
  hide: DwellState
  zone: DwellState
  count: DwellState
  freeze: DwellState
}

/** Server-owned state for one player. */
export type PlayerState = {
  id: PlayerId
  name: string
  role: Role
  status: PlayerStatus
  joinedAt: number
  lastFix: Fix | null
  /** Client timestamp of the newest accepted fix, for ordering. */
  lastFixTs: number | null
  /** Engine time at which the newest accepted fix arrived. */
  lastFixAt: number | null
  accuracy: number | null
  locationLost: { at: number; reason: 'permission' | 'services_off' | 'low_accuracy' } | null
  flags: Map<FlagKind, number>
  volunteered: boolean
  connected: boolean

  lock: LockState | null
  /** True when the hider still owes an automatic lock as soon as a fix exists. */
  autoLockPending: boolean
  relocationsLeft: number
  relocatingUntil: number | null
  decoysLeft: number
  pendingTag: PendingTagState | null
  tagCooldownUntil: number | null
  protectedUntil: number | null

  countCircle: Circle | null
  /** Accuracy of the fix that set the provisional centre; null until one arrives. */
  countCircleAccuracy: number | null
  /** True once the anchoring window has closed and the centre is frozen. */
  countCircleAnchored: boolean
  frozenUntil: number | null
  freezeCircle: Circle | null
  blackoutLocksUsed: number

  dwell: PlayerDwells
  outsideWarningUntil: number | null
  revealed: boolean
  speedSince: number | null
  /** Start of the current run of unusable-accuracy fixes; null when usable. */
  lowAccuracySince: number | null
  /** Recent server-arrival positions, used for a sliding displacement budget. */
  moveWindow: Array<{ at: number; pos: LatLng }>
  countOutsideReported: boolean
  proximityLevel: 0 | 1 | 2

  blobId: string | null
  drift: DriftState | null
  driftAt: number | null
}

/** The whole authoritative game. Mutated in place by the engine. */
export type GameState = {
  id: string
  seed: number
  mode: GameSettings['mode']
  settings: GameSettings
  rng: Rng
  /** Opaque-id source; injected as a CSPRNG on the server. */
  idGen: IdGen
  usedIds: Set<string>
  phase: Phase
  now: number
  createdAt: number
  startedAt: number | null
  /** Absolute game end from the time limit, tightened by the final zone step. */
  endsAt: number | null
  endedAt: number | null
  winner: GameWinner | null
  hostId: PlayerId
  players: Map<PlayerId, PlayerState>
  order: PlayerId[]

  headstartBaseEnd: number | null
  pausedMs: number
  paused: boolean
  pauseStartedAt: number | null
  huntStartedAt: number | null

  zone: Circle | null
  zoneSchedule: ZoneStep[]
  shrinkIndex: number
  announcedIndex: number
  announcedNextZone: { circle: Circle; at: number } | null
  blackout: BlackoutState | null

  publishedBlobs: Map<string, PublishedBlob>
  publishedCompass: Map<PlayerId, CompassReading>
  compassTargets: Map<PlayerId, PlayerId>
  publishedTracked: Map<PlayerId, CompassReading>
  nextBlobPublishAt: number | null
  nextCompassPublishAt: number | null

  decoys: DecoyState[]
  tags: Map<string, TagRecord>
}

/** One client action that is not a location or host command. */
export type EngineInput =
  | { type: 'location'; playerId: PlayerId; fix: Fix }
  | {
      type: 'location_lost'
      playerId: PlayerId
      reason: 'permission' | 'services_off'
    }
  | { type: 'intent'; playerId: PlayerId; intent: Intent }
  | { type: 'host'; playerId: PlayerId; action: HostAction }

/** Full-fidelity replay entry. Exact coordinates are allowed here. */
export type ReplayEvent = {
  t: number
  type: string
  playerId?: PlayerId
  data?: Record<string, unknown>
}

/** One role-filtered client notice. */
export type Notice =
  | { type: 'phase_change'; phase: Phase; endsAt: number | null }
  | { type: 'game_over'; winner: GameWinner }
  | { type: 'count_circle_left'; name: string }
  | { type: 'count_circle_back'; name: string }
  | { type: 'denner_near'; level: 'blob' | 'circle' }
  | { type: 'hider_relocating'; name: string }
  | { type: 'relocation_expired'; name: string }
  | { type: 'tagged'; tagId: string; byName: string; autoConfirmAt: number }
  | { type: 'tag_result'; result: 'hit' | 'miss'; tagId?: string }
  | { type: 'player_caught'; name: string }
  | { type: 'dispute'; tagId: string; byName: string; targetName: string }
  | { type: 'dispute_resolved'; tagId: string; upheld: boolean; auto: boolean }
  | { type: 'flag'; name: string; kind: FlagKind }
  | { type: 'eliminated'; reason: string }
  | { type: 'zone_next'; circle: Circle; at: number }
  | { type: 'zone_shrink'; circle: Circle }
  | { type: 'zone_warning'; graceUntil: number }
  | { type: 'tracked_start' }
  | { type: 'tracked_end' }

/** Result of one engine call. */
export type Output = {
  notices: Array<{ to: PlayerId[] | 'all'; notice: Notice }>
  log: ReplayEvent[]
  rejected?: { playerId: PlayerId; reason: string }
}

/** Own-player fields in a projected view. */
export type MeView = {
  id: PlayerId
  role: Role
  status: PlayerStatus
  protectedUntil?: number | null
  lock?: LockView | null
  relocationsLeft?: number
  relocatingUntil?: number | null
  decoysLeft?: number
  tagCooldownUntil?: number | null
  pendingTag?: { tagId: string; byName: string; autoConfirmAt: number } | null
  frozenUntil?: number | null
  outsideWarningUntil?: number | null
}

/** Public player row. Never contains coordinates. */
export type PlayerRowView = {
  id: PlayerId
  name: string
  role: Role
  status: PlayerStatus
  isHost: boolean
  connected?: boolean
  flags: FlagView[]
}

/** One open tag dispute shown to the host until it is ruled on. */
export type DisputeView = {
  tagId: string
  byName: string
  targetName: string
  resolveAt: number
}

/** Role-filtered snapshot; the only client-visible form of game state. */
export type PlayerView = {
  gameId: string
  phase: Phase
  now: number
  endsAt: number | null
  phaseEndsAt: number | null
  paused: boolean
  me: MeView
  players: PlayerRowView[]
  zone: Circle | null
  nextZone: { circle: Circle; at: number } | null
  /** `anchored` is false while the headstart anchoring window is still open. */
  countCircles: Array<{ dennerId: PlayerId; circle: Circle; anchored?: boolean }>
  freezeCircles: Array<{ dennerId: PlayerId; circle: Circle; until: number }>
  blobs?: Array<{ id: string; circle: Circle }>
  compass?: CompassReading | null
  tracked?: CompassReading | null
  denners?: Array<{ id: PlayerId; pos: LatLng }>
  blackout?: { until: number } | null
  /** Host only: disputed tags that still need a ruling. */
  disputes?: DisputeView[]
  hidersLeft: number
  settings: GameSettings
}

/**
 * Mode plug-in hooks. The shared core owns phases, tagging, zone, blobs and
 * projection; a mode supplies only its own location/intent rules.
 */
export interface GameModeRules {
  id: GameSettings['mode']
  onStart(st: GameState, now: number, out: Output): void
  onLocation(st: GameState, player: PlayerState, fix: Fix, now: number, out: Output): void
  onIntent(st: GameState, player: PlayerState, intent: Intent, now: number, out: Output): boolean
  onTick(st: GameState, now: number, out: Output): void
  projectExtras(st: GameState, viewer: PlayerState, now: number): Partial<PlayerView>
}

/** Fixed cooldown after a successful tag, in milliseconds. */
export const TAG_HIT_COOLDOWN_MS = 5_000

/** Largest accuracy bonus added to `tagRadius` by the hit test. */
export const MAX_TAG_ACCURACY_BONUS_M = 15

/** Distance beyond a blob that re-arms proximity alerts. */
export const PROXIMITY_REARM_M = 10

/** Manhunt blob offset cap as a fraction of the blob radius. */
export const MANHUNT_OFFSET_FACTOR = 0.75
