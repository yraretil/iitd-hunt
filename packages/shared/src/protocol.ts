import { z } from 'zod'
import {
  isValidUsername,
  LOBBY_CODE_ALPHABET,
  LOBBY_CODE_LENGTH,
  MAX_USERNAME_LENGTH,
  MIN_USERNAME_LENGTH,
  USERNAME_PATTERN,
} from './config'
import { FixSchema, LatLngSchema } from './geo'
import type { LobbyDistanceBucket } from './lobbies'
import type { GameSettings } from './settings'
import { GameSettingsPatchSchema, PlayAreaSchema } from './settings'

/** Stable player identifier within a lobby or game. */
export type PlayerId = string

const PlayerIdSchema = z.string().min(1).max(64)

const TokenSchema = z.string().min(1).max(2048)

const DeviceIdSchema = z.string().min(1).max(128)

/** Display name validated with the shared username rules. */
export const UsernameSchema = z
  .string()
  .trim()
  .min(MIN_USERNAME_LENGTH)
  .max(MAX_USERNAME_LENGTH)
  .regex(USERNAME_PATTERN, 'invalid username characters')
  .refine(isValidUsername, 'username is not allowed')

/** Six-character private lobby code, uppercase and unambiguous. */
export const LobbyCodeSchema = z
  .string()
  .length(LOBBY_CODE_LENGTH)
  .regex(
    new RegExp(`^[${LOBBY_CODE_ALPHABET}]+$`),
    'lobby codes are uppercase and exclude 0/O/1/I/L',
  )

/** Hider action requested in the current phase. */
export const IntentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('lock') }),
  z.object({ kind: z.literal('relocate') }),
  z.object({ kind: z.literal('tag') }),
  z.object({ kind: z.literal('decoy') }),
  z.object({
    kind: z.literal('tag_response'),
    tagId: z.string().min(1).max(64),
    accept: z.boolean(),
  }),
  z.object({ kind: z.literal('volunteer'), value: z.boolean() }),
])

export type Intent = z.infer<typeof IntentSchema>

/** Host-only lobby and game actions. */
export const HostActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('resolve_dispute'),
    tagId: z.string().min(1).max(64),
    upheld: z.boolean(),
  }),
  z.object({ kind: z.literal('end_game') }),
  z.object({ kind: z.literal('kick'), target: PlayerIdSchema }),
])

export type HostAction = z.infer<typeof HostActionSchema>

/** Identifies the device and optionally resumes with a server token. */
export const HelloMessageSchema = z.object({
  t: z.literal('hello'),
  deviceId: DeviceIdSchema,
  token: TokenSchema.optional(),
  name: UsernameSchema,
})

/** Creates a lobby; settings are applied over the mode defaults. */
export const CreateLobbyMessageSchema = z.object({
  t: z.literal('create_lobby'),
  settings: GameSettingsPatchSchema.optional(),
  isPublic: z.boolean(),
})

/** Joins a private lobby by code. */
export const JoinLobbyMessageSchema = z.object({
  t: z.literal('join_lobby'),
  code: LobbyCodeSchema,
})

/** Lists public lobbies near a coordinate. */
export const ListLobbiesMessageSchema = z.object({
  t: z.literal('list_lobbies'),
  near: LatLngSchema,
})

/** Leaves the current lobby. */
export const LeaveLobbyMessageSchema = z.object({ t: z.literal('leave_lobby') })

/** Host-only settings patch. */
export const UpdateSettingsMessageSchema = z.object({
  t: z.literal('update_settings'),
  patch: GameSettingsPatchSchema,
})

/** Host-only play-area selection. */
export const SetPlayAreaMessageSchema = z.object({
  t: z.literal('set_play_area'),
  circle: PlayAreaSchema,
})

/** Offers to be a denner. */
export const VolunteerMessageSchema = z.object({
  t: z.literal('volunteer'),
  value: z.boolean(),
})

/** Host starts the game, optionally naming the denners. */
export const StartGameMessageSchema = z.object({
  t: z.literal('start_game'),
  dennerIds: z.array(PlayerIdSchema).max(24).optional(),
})

/** Periodic location fix from the client. */
export const LocationMessageSchema = z.object({
  t: z.literal('location'),
  fix: FixSchema,
})

/** Client lost location permission or services. */
export const LocationLostMessageSchema = z.object({
  t: z.literal('location_lost'),
  reason: z.enum(['permission', 'services_off']),
})

/** Hider action for the current phase. */
export const IntentMessageSchema = z.object({
  t: z.literal('intent'),
  intent: IntentSchema,
})

/** Host moderation action. */
export const HostMessageSchema = z.object({
  t: z.literal('host'),
  action: HostActionSchema,
})

/** Keepalive. */
export const PingMessageSchema = z.object({ t: z.literal('ping') })

/**
 * Requests the replay of a finished game. Only players who took part in that
 * game receive the payload, and only after it ended (SPEC §5).
 */
export const GetReplayMessageSchema = z.object({
  t: z.literal('get_replay'),
  gameId: z.string().min(1).max(64),
})

/** Lists the finished games the requesting player took part in. */
export const ListMyGamesMessageSchema = z.object({ t: z.literal('list_my_games') })

/** Every message a client may send to the server. */
export const ClientMessageSchema = z.discriminatedUnion('t', [
  HelloMessageSchema,
  CreateLobbyMessageSchema,
  JoinLobbyMessageSchema,
  ListLobbiesMessageSchema,
  LeaveLobbyMessageSchema,
  UpdateSettingsMessageSchema,
  SetPlayAreaMessageSchema,
  VolunteerMessageSchema,
  StartGameMessageSchema,
  LocationMessageSchema,
  LocationLostMessageSchema,
  IntentMessageSchema,
  HostMessageSchema,
  PingMessageSchema,
  GetReplayMessageSchema,
  ListMyGamesMessageSchema,
])

export type ClientMessage = z.infer<typeof ClientMessageSchema>

export type ParseClientMessageResult =
  | { ok: true; msg: ClientMessage }
  | { ok: false; error: string }

/** Parses an untrusted client payload, returning a readable error on failure. */
export function parseClientMessage(raw: unknown): ParseClientMessageResult {
  const result = ClientMessageSchema.safeParse(raw)
  if (result.success) return { ok: true, msg: result.data }
  const error = result.error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('; ')
  return { ok: false, error }
}

/** A player row in a lobby. */
export type LobbyPlayer = {
  id: PlayerId
  name: string
  isHost: boolean
  connected?: boolean
  volunteered?: boolean
}

/** Full lobby snapshot sent to every member of that lobby. */
export type LobbyView = {
  id: string
  code: string | null
  name: string
  mode: GameSettings['mode']
  isPublic: boolean
  hostId: PlayerId
  players: LobbyPlayer[]
  maxPlayers: number
  settings: GameSettings
}

/** One row of the public-lobby browser. */
export type LobbySummary = {
  code?: string
  id: string
  name: string
  mode: GameSettings['mode']
  players: number
  max: number
  /**
   * Coarse distance band from the querying player. Deliberately not a number:
   * a precise distance is a trilateration oracle for the play-area centre.
   */
  distanceBucket: LobbyDistanceBucket
}

/** One row of the requesting player's finished-game history. */
export type MyGameSummary = {
  gameId: string
  mode: GameSettings['mode']
  endedAt: number
  /** 'hiders', 'denners', 'aborted', or null for a game with no verdict. */
  winner: string | null
  /** Outcome for the requesting player. 'unknown' for legacy rows without a role. */
  myResult: 'won' | 'lost' | 'aborted' | 'unknown'
  /** Display names of everyone who took part. */
  players: string[]
}

/**
 * Messages the server may send. `V` is the engine's PlayerView and `N` its
 * Notice type; both are supplied by `src/engine` so this module stays free of
 * engine imports.
 */
export type ServerMessage<V = unknown, N = unknown> =
  | { t: 'welcome'; playerId: PlayerId; token: string }
  | { t: 'lobby'; lobby: LobbyView }
  | { t: 'lobbies'; items: LobbySummary[] }
  | { t: 'view'; full: V }
  | { t: 'view_patch'; patch: Partial<V> }
  | { t: 'notice'; notice: N }
  | { t: 'error'; code: string; message: string }
  | { t: 'pong' }
  | { t: 'replay'; gameId: string; replay: unknown }
  | { t: 'my_games'; items: MyGameSummary[] }
