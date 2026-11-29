import type {
  FlagKind as SharedFlagKind,
  Notice as SharedNotice,
  Phase as SharedPhase,
  PlayerStatus as SharedPlayerStatus,
  PlayerView as SharedPlayerView,
  Role as SharedRole,
} from '@den/shared'

export type Role = SharedRole
export type Phase = SharedPhase
export type PlayerStatus = SharedPlayerStatus
export type FlagKind = SharedFlagKind
export type PlayerRow = SharedPlayerView['players'][number]

/** The engine's role-filtered snapshot, shared verbatim with the server. */
export type PlayerView = SharedPlayerView

/** The engine's client-safe notice union. */
export type Notice = SharedNotice

export type NoticeEntry = {
  id: number
  notice: Notice
  at: number
}

export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'
