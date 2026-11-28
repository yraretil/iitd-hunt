import type { Band, Circle, GameSettings, LatLng, Sector } from '@den/shared'

export type Role = 'hider' | 'denner' | 'spectator'
export type Phase = 'lobby' | 'headstart' | 'hunt' | 'ended'
export type PlayerStatus = 'active' | 'pending_tag' | 'eliminated'

export type FlagKind =
  | 'location_off'
  | 'mock_location'
  | 'speed'
  | 'left_count_circle'
  | 'left_freeze_circle'
  | 'low_accuracy'

export type FlagView = { kind: FlagKind; since: number }

export type PlayerRow = {
  id: string
  name: string
  role: Role
  status: PlayerStatus
  isHost: boolean
  connected?: boolean
  flags: FlagView[]
}

/**
 * Mirror of the engine's role-filtered `PlayerView` contract. The server is
 * being built concurrently; keeping the shape here means the client compiles
 * before `@den/shared` exports the engine types and still validates at runtime.
 */
export type PlayerView = {
  gameId: string
  phase: Phase
  now: number
  endsAt: number | null
  phaseEndsAt: number | null
  paused: boolean
  me: {
    id: string
    role: Role
    status: PlayerStatus
    protectedUntil?: number
    lock?: { center: LatLng; radius: number; blobId: string } | null
    relocationsLeft?: number
    relocatingUntil?: number | null
    decoysLeft?: number
    tagCooldownUntil?: number | null
    pendingTag?: { tagId: string; byName: string; autoConfirmAt: number } | null
    frozenUntil?: number | null
    outsideWarningUntil?: number | null
  }
  players: PlayerRow[]
  zone: Circle | null
  nextZone: { circle: Circle; at: number } | null
  countCircles: Array<{ dennerId: string; circle: Circle }>
  freezeCircles: Array<{ dennerId: string; circle: Circle; until: number }>
  blobs?: Array<{ id: string; circle: Circle }>
  compass?: { band: Band; sector?: Sector } | null
  tracked?: { band: Band; sector?: Sector } | null
  denners?: Array<{ id: string; pos: LatLng }>
  blackout?: { until: number } | null
  hidersLeft: number
  settings: GameSettings
}

export type Notice = {
  type: string
  [key: string]: unknown
}

export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'

export type NoticeEntry = {
  id: number
  notice: Notice
  at: number
}
