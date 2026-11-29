import { randomInt } from 'node:crypto'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { lobbyDistanceBucketIndex } from '@den/shared'
import type {
  ClientMessage,
  GameSettingsPatch,
  LobbySummary,
} from '@den/shared'
import type { Circle, LatLng, PlayerId } from '@den/shared'
import type { Clock } from './clock'
import type { Config } from './config'
import type { Connection } from './connection'
import { describeError } from './errors'
import { log } from './log'
import { KeyedRateLimiter, TokenBucket } from './ratelimit'
import { Room, allocateRoomCode, defaultLobbySettings, newRoomId, roomNameFor } from './room'
import { send, sendError } from './send'
import type { Store } from './store/types'

const gunzipAsync = promisify(gunzip)

const CLEANUP_INTERVAL_MS = 60 * 60_000
const REPLAY_REQUEST_COOLDOWN_MS = 1_500
const PUBLIC_LIST_LIMIT = 50
const HISTORY_LIMIT = 40
/**
 * Every non-joinable outcome waits this long before the same generic error, so
 * response timing does not confirm that a code exists (M1). The delay applies
 * only to failures, never to a successful join.
 */
const JOIN_FAILURE_DELAY_MS = 120
/**
 * Hard ceiling for one decompressed replay frame. The compact v1 format keeps
 * a 12-player, 45-minute game around 0.2-0.4 MB; this exists so a pathological
 * document cannot pin a socket or a phone. Oversized legacy documents are
 * reported unavailable instead of killing the connection.
 */
const MAX_REPLAY_WIRE_BYTES = 2_500_000

/**
 * Owns every room and the global lookups: code -> room, player -> room.
 *
 * All client messages that need room context are dispatched here. The manager
 * is also where join-attempt rate limits live, because they are keyed by device
 * and IP rather than by socket.
 */
export class RoomManager {
  private readonly rooms = new Map<string, Room>()
  private readonly byCode = new Map<string, Room>()
  private readonly playerRooms = new Map<PlayerId, Room>()
  private readonly joinByDevice: KeyedRateLimiter
  private readonly joinByIp: KeyedRateLimiter
  private readonly listByDevice: KeyedRateLimiter
  private readonly listByIp: KeyedRateLimiter
  private readonly joinGlobal: TokenBucket
  private readonly cleanupTimer: NodeJS.Timeout
  private shuttingDown = false

  constructor(
    private readonly deps: {
      store: Store
      clock: Clock
      config: Config
    },
  ) {
    this.joinByDevice = new KeyedRateLimiter(deps.config.joinAttemptsPerMinute)
    this.joinByIp = new KeyedRateLimiter(deps.config.joinAttemptsPerMinute)
    this.listByDevice = new KeyedRateLimiter(deps.config.listLobbiesPerMinute)
    this.listByIp = new KeyedRateLimiter(deps.config.listLobbiesPerMinute)
    this.joinGlobal = new TokenBucket(
      deps.config.joinGlobalPerMinute / 60,
      deps.config.joinGlobalPerMinute,
    )
    this.cleanupTimer = setInterval(() => {
      void this.pruneReplays()
    }, CLEANUP_INTERVAL_MS)
    this.cleanupTimer.unref?.()
  }

  // -------------------------------------------------------------------- rooms

  createRoom(conn: Connection, patch: GameSettingsPatch | undefined, isPublic: boolean): void {
    const playerId = conn.playerId
    const name = conn.displayName
    if (!playerId || !name) {
      sendError(conn, 'unauthenticated', 'hello first')
      return
    }
    this.leaveCurrent(conn)

    let settings
    try {
      settings = defaultLobbySettings(patch)
    } catch (err) {
      sendError(conn, 'invalid_settings', describeError(err, 'invalid settings'))
      return
    }

    const code = allocateRoomCode((candidate) => this.byCode.has(candidate))
    const id = newRoomId()
    const now = this.deps.clock.now()
    const room = new Room(
      {
        id,
        code,
        name: roomNameFor(name),
        isPublic,
        settings,
        hostId: playerId,
        hostName: name,
        // Metadata only: Room injects the CSPRNG that drives every published
        // blob offset and opaque id, so this seed cannot leak a position (C1).
        seed: randomInt(0, 2 ** 32),
        now,
      },
      {
        clock: this.deps.clock,
        store: this.deps.store,
        config: this.deps.config,
        hooks: {
          onMemberRemoved: (removedRoom, removedId) => {
            if (this.playerRooms.get(removedId) === removedRoom) this.playerRooms.delete(removedId)
          },
          onEmpty: (emptyRoom) => this.destroyRoom(emptyRoom),
          onEndedRoomIdle: (idleRoom) => this.destroyRoom(idleRoom, true),
        },
      },
    )

    this.rooms.set(room.id, room)
    this.byCode.set(room.code, room)
    this.playerRooms.set(playerId, room)
    room.reconnect(conn)
    log.info('room created', { roomId: room.id, isPublic })
  }

  async joinRoom(conn: Connection, code: string): Promise<void> {
    const playerId = conn.playerId
    const hash = conn.deviceIdHash
    if (!playerId || !hash) {
      sendError(conn, 'unauthenticated', 'hello first')
      return
    }

    const deviceAllowed = this.joinByDevice.take(hash)
    const ipAllowed = this.joinByIp.take(conn.ip)
    const globalAllowed = this.joinGlobal.take()
    if (!deviceAllowed || !ipAllowed || !globalAllowed) {
      sendError(conn, 'rate_limited', 'too many join attempts, try again shortly')
      return
    }

    const room = this.byCode.get(code)
    if (!room) {
      await this.rejectJoin(conn, 'not_found')
      return
    }

    if (conn.roomId === room.id) {
      room.reconnect(conn)
      return
    }

    // Refuse before leaving the player's current room: a failed join must not
    // cost them their existing lobby. Every non-joinable outcome is
    // deliberately indistinguishable to the client (M1); the real reason is
    // only logged server-side.
    if (!room.hasMember(playerId) && !room.isJoinable) {
      const reason =
        room.phase === 'ended'
          ? 'game_over'
          : room.memberCount >= room.settings.maxPlayers
            ? 'full'
            : 'game_in_progress'
      await this.rejectJoin(conn, reason, room.id)
      return
    }

    if (conn.roomId) this.leaveCurrent(conn)

    const result = room.addPlayer(conn)
    if (!result.ok) {
      await this.rejectJoin(conn, result.code, room.id)
      return
    }
    this.playerRooms.set(playerId, room)
    log.info('player joined', { roomId: room.id, playerId, phase: room.phase })
  }

  /**
   * One generic answer and one constant delay for every failed join, so code
   * existence, fullness and game state are not distinguishable. Failures are
   * also metered per socket, in addition to the per-device/IP buckets.
   */
  private async rejectJoin(conn: Connection, reason: string, roomId?: string): Promise<void> {
    log.debug('join rejected', { reason, roomId })
    if (!conn.joinFailureBucket.take()) {
      sendError(conn, 'rate_limited', 'too many join attempts, try again shortly')
      return
    }
    await delay(JOIN_FAILURE_DELAY_MS)
    sendError(conn, 'join_unavailable', 'that lobby is not available')
  }

  leaveCurrent(conn: Connection): void {
    const playerId = conn.playerId
    if (!playerId) return
    const room = conn.roomId ? this.rooms.get(conn.roomId) : this.playerRooms.get(playerId)
    if (room && room.hasMember(playerId)) {
      room.leave(playerId)
    }
    this.playerRooms.delete(playerId)
    conn.roomId = null
  }

  /** Reattaches a returning identity to its live room, if any. */
  reattach(conn: Connection): void {
    const playerId = conn.playerId
    if (!playerId) return
    const room = this.playerRooms.get(playerId)
    if (!room) return
    if (!room.hasMember(playerId)) {
      this.playerRooms.delete(playerId)
      return
    }
    room.reconnect(conn)
  }

  handleDisconnect(conn: Connection): void {
    const playerId = conn.playerId
    if (!playerId) return
    const room = conn.roomId ? this.rooms.get(conn.roomId) : this.playerRooms.get(playerId)
    if (!room) return
    room.handleDisconnect(conn)
  }

  listLobbies(conn: Connection, near: LatLng): void {
    const device = conn.deviceIdHash ?? `socket:${conn.id}`
    if (!this.listByDevice.take(device) || !this.listByIp.take(conn.ip)) {
      sendError(conn, 'rate_limited', 'lobby browsing is rate limited')
      return
    }
    const items: LobbySummary[] = []
    for (const room of this.rooms.values()) {
      const summary = room.publicSummary(near)
      if (summary) items.push(summary)
    }
    items.sort(
      (a, b) =>
        lobbyDistanceBucketIndex(a.distanceBucket) -
          lobbyDistanceBucketIndex(b.distanceBucket) || a.name.localeCompare(b.name),
    )
    send(conn, { t: 'lobbies', items: items.slice(0, PUBLIC_LIST_LIMIT) })
  }

  // ----------------------------------------------------------------- dispatch

  async handleMessage(conn: Connection, msg: ClientMessage): Promise<void> {
    switch (msg.t) {
      case 'create_lobby':
        this.createRoom(conn, msg.settings, msg.isPublic)
        return
      case 'join_lobby':
        await this.joinRoom(conn, msg.code)
        return
      case 'list_lobbies':
        this.listLobbies(conn, msg.near)
        return
      case 'leave_lobby':
        this.leaveCurrent(conn)
        return
      case 'ping':
        send(conn, { t: 'pong' })
        return
      case 'get_replay':
        await this.getReplay(conn, msg.gameId)
        return
      case 'list_my_games':
        await this.listMyGames(conn)
        return
      case 'hello':
        // Auth is handled before dispatch; a second hello is a protocol error.
        sendError(conn, 'already_authenticated', 'hello has already been accepted')
        return
      default:
        break
    }

    const room = this.roomOf(conn)
    if (!room) {
      sendError(conn, 'not_in_room', 'join or create a lobby first')
      return
    }
    const playerId = conn.playerId
    if (!playerId) return

    switch (msg.t) {
      case 'update_settings': {
        const result = room.updateSettings(playerId, msg.patch)
        if (!result.ok) sendError(conn, result.code ?? 'bad_request', result.message ?? 'rejected')
        return
      }
      case 'set_play_area': {
        const result = room.setPlayArea(playerId, msg.circle as unknown as Circle)
        if (!result.ok) sendError(conn, result.code ?? 'bad_request', result.message ?? 'rejected')
        return
      }
      case 'volunteer':
        room.setVolunteer(playerId, msg.value)
        return
      case 'start_game': {
        const result = room.start(playerId, msg.dennerIds)
        if (!result.ok) sendError(conn, result.code ?? 'bad_request', result.message ?? 'rejected')
        return
      }
      case 'location': {
        if (!conn.locationBucket.take()) {
          this.rateLimitLocation(conn)
          return
        }
        room.handleLocation(playerId, msg.fix)
        return
      }
      case 'location_lost':
        room.handleLocationLost(playerId, msg.reason)
        return
      case 'intent':
        room.handleIntent(playerId, msg.intent)
        return
      case 'host':
        room.handleHostAction(playerId, msg.action)
        return
      default:
        return
    }
  }

  private rateLimitLocation(conn: Connection): void {
    const now = Date.now()
    if (now - conn.lastRateLimitErrorAt < 1000) return
    conn.lastRateLimitErrorAt = now
    sendError(conn, 'rate_limited', 'location updates are limited to 2/s')
  }

  // ------------------------------------------------------------------ replays

  /** Finished games for the authenticated player, newest first. */
  private async listMyGames(conn: Connection): Promise<void> {
    const playerId = conn.playerId
    if (!playerId) {
      sendError(conn, 'unauthenticated', 'hello first')
      return
    }
    const now = Date.now()
    if (now - conn.lastHistoryRequestAt < 1_000) {
      sendError(conn, 'rate_limited', 'history requests are rate limited')
      return
    }
    conn.lastHistoryRequestAt = now
    let rows
    try {
      rows = await this.deps.store.listGamesForPlayer(playerId, HISTORY_LIMIT)
    } catch (err) {
      log.error('history lookup failed', {
        error: err instanceof Error ? err.name : typeof err,
      })
      sendError(conn, 'server_error', 'could not load game history')
      return
    }
    const items = rows.map((row) => ({
      gameId: row.gameId,
      mode: row.mode,
      endedAt: row.endedAt,
      winner: row.winner,
      myResult: resultFor(row.myRole, row.winner),
      players: row.playerNames,
    }))
    send(conn, { t: 'my_games', items })
  }

  private async getReplay(conn: Connection, gameId: string): Promise<void> {
    const playerId = conn.playerId
    if (!playerId) {
      sendError(conn, 'unauthenticated', 'hello first')
      return
    }
    const now = Date.now()
    if (now - conn.lastReplayRequestAt < REPLAY_REQUEST_COOLDOWN_MS) {
      sendError(conn, 'rate_limited', 'replay requests are rate limited')
      return
    }
    conn.lastReplayRequestAt = now

    let game
    try {
      game = await this.deps.store.getGame(gameId)
    } catch (err) {
      log.error('replay lookup failed', { gameId, error: err instanceof Error ? err.name : typeof err })
      sendError(conn, 'server_error', 'could not load replay')
      return
    }
    // Do not distinguish "unknown game" from "still running": both look the
    // same to a player who is not allowed to know.
    if (!game || game.endedAt === null) {
      sendError(conn, 'not_available', 'replay is not available')
      return
    }
    let allowed = game.playerIds.includes(playerId)
    if (!allowed) {
      try {
        allowed = await this.deps.store.isGamePlayer(gameId, playerId)
      } catch {
        allowed = false
      }
    }
    if (!allowed) {
      // Same answer as an unknown or still-running game: whether a UUID names
      // a finished game is not information an outsider needs (L3).
      log.debug('replay forbidden', { gameId })
      sendError(conn, 'not_available', 'replay is not available')
      return
    }

    try {
      const compressed = await this.deps.store.getReplay(gameId)
      if (!compressed) {
        sendError(conn, 'not_available', 'replay is not available')
        return
      }
      const json = await gunzipAsync(compressed)
      if (json.byteLength > MAX_REPLAY_WIRE_BYTES) {
        // A single frame this large would be a memory spike on a low-end phone.
        log.warn('replay exceeds wire limit', { gameId, bytes: json.byteLength })
        sendError(conn, 'not_available', 'replay is too large to open')
        return
      }
      const replay: unknown = JSON.parse(json.toString('utf8'))
      send(conn, { t: 'replay', gameId, replay })
    } catch (err) {
      log.error('replay decode failed', { gameId, error: err instanceof Error ? err.name : typeof err })
      sendError(conn, 'server_error', 'could not load replay')
    }
  }

  /**
   * Retention covers more than replay blobs: finished games carry the host's
   * play-area centre and participant list, and players carry names/hashes. All
   * of it ages out together (M5).
   */
  private async pruneReplays(): Promise<void> {
    const cutoff =
      this.deps.clock.now() - this.deps.config.replayRetentionDays * 24 * 60 * 60_000
    try {
      const removed = await this.deps.store.deleteExpiredData(cutoff)
      if (removed.replays + removed.games + removed.players > 0) {
        log.info('retention cleanup', removed)
      }
    } catch (err) {
      log.error('retention cleanup failed', { error: err instanceof Error ? err.name : typeof err })
    }
  }

  // ------------------------------------------------------------------ helpers

  roomOf(conn: Connection): Room | null {
    const playerId = conn.playerId
    if (!playerId) return null
    const room = conn.roomId ? this.rooms.get(conn.roomId) : this.playerRooms.get(playerId)
    if (!room || !room.hasMember(playerId)) return null
    return room
  }

  roomByCode(code: string): Room | null {
    return this.byCode.get(code) ?? null
  }

  roomForPlayer(playerId: PlayerId): Room | null {
    return this.playerRooms.get(playerId) ?? null
  }

  /** Primarily for tests and operational introspection. */
  stats(): { rooms: number; liveGames: number; players: number } {
    let liveGames = 0
    for (const room of this.rooms.values()) {
      if (room.phase === 'headstart' || room.phase === 'hunt') liveGames++
    }
    return { rooms: this.rooms.size, liveGames, players: this.playerRooms.size }
  }

  private destroyRoom(room: Room, force = false): void {
    if (this.rooms.get(room.id) !== room) return
    if (!force && room.memberCount > 0) return
    this.rooms.delete(room.id)
    if (this.byCode.get(room.code) === room) this.byCode.delete(room.code)
    for (const [playerId, mapped] of this.playerRooms) {
      if (mapped === room) this.playerRooms.delete(playerId)
    }
    room.dispose()
    log.info('room closed', { roomId: room.id })
  }

  shutdown(): void {
    if (this.shuttingDown) return
    this.shuttingDown = true
    clearInterval(this.cleanupTimer)
    for (const room of this.rooms.values()) room.dispose()
    this.rooms.clear()
    this.byCode.clear()
    this.playerRooms.clear()
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}

/**
 * A player's outcome from their starting role and the winning side. Zombies
 * are judged as the hider they started as, which is how the result screen
 * reads after a conversion.
 */
function resultFor(
  role: 'hider' | 'denner' | 'spectator' | null,
  winner: string | null,
): 'won' | 'lost' | 'aborted' | 'unknown' {
  if (winner === 'aborted') return 'aborted'
  if (role === null || role === 'spectator') return 'unknown'
  if (winner === 'hiders') return role === 'hider' ? 'won' : 'lost'
  if (winner === 'denners') return role === 'denner' ? 'won' : 'lost'
  return 'unknown'
}
