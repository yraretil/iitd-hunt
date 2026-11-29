import { isLobbyDistanceBucket } from '@den/shared'
import type { LobbySummary, LobbyView, MyGameSummary, ServerMessage } from '@den/shared'

import type { Notice, PlayerView } from './types'

type RecordValue = Record<string, unknown>

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean'
}

const PHASES = new Set(['lobby', 'headstart', 'hunt', 'ended'])
const ROLES = new Set(['hider', 'denner', 'spectator'])
const STATUSES = new Set(['active', 'pending_tag', 'eliminated'])
const MODES = new Set(['hide_seek', 'manhunt'])

function isLatLng(value: unknown): boolean {
  return isRecord(value) && isFiniteNumber(value.lat) && isFiniteNumber(value.lng)
}

function isCircle(value: unknown): boolean {
  return (
    isRecord(value) &&
    isLatLng(value.center) &&
    isFiniteNumber(value.radius) &&
    value.radius > 0
  )
}

function isSettings(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.mode) &&
    MODES.has(value.mode) &&
    isFiniteNumber(value.maxPlayers) &&
    isRecord(value.shrink) &&
    isRecord(value.compass)
  )
}

export function isPlayerView(value: unknown): value is PlayerView {
  if (!isRecord(value)) return false
  if (!isString(value.gameId) || !isString(value.phase) || !PHASES.has(value.phase)) return false
  if (!isRecord(value.me) || !isString(value.me.id) || !ROLES.has(String(value.me.role))) return false
  if (!STATUSES.has(String(value.me.status))) return false
  if (!Array.isArray(value.players) || !isFiniteNumber(value.hidersLeft)) return false
  if (!isSettings(value.settings)) return false
  if (value.zone !== null && !isCircle(value.zone)) return false
  if (value.nextZone !== null) {
    if (!isRecord(value.nextZone) || !isCircle(value.nextZone.circle)) return false
  }
  if (!Array.isArray(value.countCircles) || !Array.isArray(value.freezeCircles)) return false
  return true
}

function isLobbyView(value: unknown): value is LobbyView {
  return (
    isRecord(value) &&
    isString(value.id) &&
    (value.code === null || isString(value.code)) &&
    isString(value.name) &&
    isString(value.mode) &&
    MODES.has(value.mode) &&
    isBoolean(value.isPublic) &&
    isString(value.hostId) &&
    Array.isArray(value.players) &&
    isFiniteNumber(value.maxPlayers) &&
    isSettings(value.settings)
  )
}

function isLobbySummary(value: unknown): value is LobbySummary {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isString(value.mode) &&
    MODES.has(value.mode) &&
    isFiniteNumber(value.players) &&
    isFiniteNumber(value.max) &&
    isLobbyDistanceBucket(value.distanceBucket)
  )
}

function isGameSummary(value: unknown): value is MyGameSummary {
  return (
    isRecord(value) &&
    isString(value.gameId) &&
    (value.mode === 'hide_seek' || value.mode === 'manhunt') &&
    isFiniteNumber(value.endedAt) &&
    isString(value.myResult) &&
    Array.isArray(value.players)
  )
}

/**
 * Server messages are typed in `@den/shared` but not schematised. Validate the
 * shape here before it reaches the store: a malformed frame is dropped, never
 * partially applied. Unknown message types are ignored for forward compatibility.
 */
export function parseServerMessage(
  raw: string,
): ServerMessage<PlayerView, Notice> | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(value) || !isString(value.t)) return null

  switch (value.t) {
    case 'welcome':
      if (!isString(value.playerId) || !isString(value.token)) return null
      return { t: 'welcome', playerId: value.playerId, token: value.token }
    case 'lobby':
      if (!isLobbyView(value.lobby)) return null
      return { t: 'lobby', lobby: value.lobby }
    case 'lobbies':
      if (!Array.isArray(value.items)) return null
      return { t: 'lobbies', items: value.items.filter(isLobbySummary) }
    case 'my_games':
      if (!Array.isArray(value.items)) return null
      return { t: 'my_games', items: value.items.filter(isGameSummary) }
    case 'replay':
      if (!isString(value.gameId) || !isRecord(value.replay)) return null
      return { t: 'replay', gameId: value.gameId, replay: value.replay }
    case 'view':
      if (!isPlayerView(value.full)) return null
      return { t: 'view', full: value.full }
    case 'view_patch':
      if (!isRecord(value.patch)) return null
      return { t: 'view_patch', patch: value.patch as Partial<PlayerView> }
    case 'notice':
      if (!isRecord(value.notice) || !isString(value.notice.type)) return null
      return { t: 'notice', notice: value.notice as Notice }
    case 'error':
      if (!isString(value.code) || !isString(value.message)) return null
      return { t: 'error', code: value.code, message: value.message }
    case 'pong':
      return { t: 'pong' }
    default:
      return null
  }
}

/**
 * Applies a compact patch to the last full view. Top-level keys replace; the
 * two object sections that servers commonly patch partially are merged so a
 * one-field `me` update does not erase the rest of the player state.
 */
export function applyViewPatch(
  current: PlayerView | null,
  patch: Partial<PlayerView>,
): PlayerView | null {
  if (!current) return null
  const next: PlayerView = { ...current, ...patch }
  if (patch.me) next.me = { ...current.me, ...patch.me }
  if (patch.settings) next.settings = { ...current.settings, ...patch.settings }
  return next
}
