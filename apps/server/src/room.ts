import { randomInt, randomUUID } from 'node:crypto'
import {
  addPlayer,
  createGame,
  createRng,
  defaultSettings,
  distanceM,
  generateLobbyCode,
  lobbyDistanceBucket,
  lobbyDistanceBucketIndex,
  MAX_USERNAME_LENGTH,
  normalizeSettings,
  project,
  removePlayer,
  startGame,
  step,
  tick,
} from '@den/shared'
import type {
  Circle,
  Fix,
  GameSettings,
  GameSettingsPatch,
  HostAction,
  Intent,
  LobbySummary,
  LobbyView,
  Notice,
  Output,
  PlayerId,
  PlayerView,
  Role,
  GameWinner,
} from '@den/shared'
import type { Clock } from './clock'
import { createCryptoRng, createOpaqueIdGen } from './crypto-rng'
import { describeError } from './errors'
import type { Config } from './config'
import type { Connection } from './connection'
import { log } from './log'
import { ReplayRecorder, encodeReplay, type ReplayPlayer } from './replay'
import { send } from './send'
import type { Store } from './store/types'

type EnginePhase = 'lobby' | 'headstart' | 'hunt' | 'ended'

type Member = {
  id: PlayerId
  name: string
  volunteered: boolean
  joinedAt: number
  connected: boolean
  absentSince: number | null
  absentTimer: NodeJS.Timeout | null
}

export type RoomHooks = {
  /** Called whenever a member becomes permanently removed from the room. */
  onMemberRemoved: (room: Room, playerId: PlayerId) => void
  /** Called when the last member leaves; the room must no longer be listed. */
  onEmpty: (room: Room) => void
  /** Called when a finished room can be discarded. */
  onEndedRoomIdle: (room: Room) => void
}

export type RoomInit = {
  id: string
  code: string
  name: string
  isPublic: boolean
  settings: GameSettings
  hostId: PlayerId
  hostName: string
  seed: number
  now: number
  /** Fixed 300-600 m listing offset; tests may pin it. */
  lobbyOffsetM?: number
}

export type AddPlayerResult =
  | { ok: true }
  | { ok: false; code: string; message: string }

/** How long a finished room lingers with nobody connected before cleanup. */
const ENDED_ROOM_IDLE_MS = 10 * 60_000

/**
 * One lobby/game room: membership, host controls, engine driving, per-player
 * view diffing and replay capture.
 *
 * The room owns the only `GameState` for its game. Every client-visible value
 * leaves through `project()` and `send()`, never through engine internals.
 */
export class Room {
  readonly id: string
  readonly code: string
  readonly isPublic: boolean
  readonly seed: number
  /**
   * Fixed per-lobby distance bias for the public browser. Generated once at
   * creation so repeated queries cannot average bucket boundaries away (H4).
   */
  readonly lobbyOffsetM: number
  name: string
  settings: GameSettings
  hostId: PlayerId
  phase: EnginePhase = 'lobby'
  startedAt: number | null = null
  endedAt: number | null = null
  winner: GameWinner | null = null
  /** Everyone who was ever a participant, including late joiners and leavers. */
  readonly participants = new Map<PlayerId, { name: string; role: Role }>()

  private readonly st: ReturnType<typeof createGame>
  private readonly members = new Map<PlayerId, Member>()
  private readonly conns = new Map<PlayerId, Connection>()
  private readonly lastViews = new Map<PlayerId, PlayerView>()
  private recorder: ReplayRecorder | null = null
  private projectionTotal = 0
  private tickTimer: NodeJS.Timeout | null = null
  private ticking = false
  private finished = false
  private persistChain: Promise<void> = Promise.resolve()
  private endedIdleTimer: NodeJS.Timeout | null = null

  constructor(
    init: RoomInit,
    private readonly deps: { clock: Clock; store: Store; config: Config; hooks: RoomHooks },
  ) {
    this.id = init.id
    this.code = init.code
    this.isPublic = init.isPublic
    this.name = init.name
    this.settings = init.settings
    this.hostId = init.hostId
    this.seed = init.seed
    this.lobbyOffsetM = init.lobbyOffsetM ?? randomInt(300, 601)

    // Blob offsets and opaque ids must not be derivable from the 32-bit room
    // seed: a published id used to expose the mulberry32 stream (C1).
    this.st = createGame({
      id: init.id,
      seed: init.seed,
      settings: init.settings,
      hostId: init.hostId,
      rng: createCryptoRng(),
      idGen: createOpaqueIdGen(),
    })

    this.addInitialHost(init.hostId, init.hostName, init.now)
  }

  // ------------------------------------------------------------------ getters

  get now(): number {
    return this.deps.clock.now()
  }

  get memberCount(): number {
    return this.members.size
  }

  get isJoinable(): boolean {
    if (this.phase === 'lobby') return this.members.size < this.settings.maxPlayers
    if (this.phase === 'ended') return false
    return this.settings.lateJoin.enabled && this.members.size < this.settings.maxPlayers
  }

  hasMember(playerId: PlayerId): boolean {
    return this.members.has(playerId)
  }

  connectionFor(playerId: PlayerId): Connection | null {
    return this.conns.get(playerId) ?? null
  }

  /** Total `project()` calls, exposed so the perf test can bound broadcasts. */
  get projectionCount(): number {
    return this.projectionTotal
  }

  // --------------------------------------------------------------- membership

  private addInitialHost(hostId: PlayerId, hostName: string, now: number): void {
    const out = addPlayer(this.st, { id: hostId, name: hostName }, now)
    this.recorder = null
    void out
    this.members.set(hostId, {
      id: hostId,
      name: hostName,
      volunteered: false,
      joinedAt: now,
      connected: false,
      absentSince: null,
      absentTimer: null,
    })
    this.participants.set(hostId, { name: hostName, role: 'hider' })
  }

  /**
   * Adds a player to the lobby or, when permitted, to a running game. The
   * caller has already checked that the code matched; capacity and timing are
   * enforced here.
   */
  addPlayer(conn: Connection): AddPlayerResult {
    const playerId = conn.playerId
    const requestedName = conn.displayName
    if (!playerId || !requestedName) {
      return { ok: false, code: 'unauthenticated', message: 'hello first' }
    }
    const name = this.uniqueName(requestedName, playerId)

    if (this.members.has(playerId)) {
      this.attach(conn)
      this.sendCurrentState(conn)
      return { ok: true }
    }

    if (this.phase === 'ended') {
      return { ok: false, code: 'game_over', message: 'that game has ended' }
    }
    if (this.members.size >= this.settings.maxPlayers) {
      return { ok: false, code: 'full', message: 'lobby is full' }
    }
    if (this.phase !== 'lobby' && !this.settings.lateJoin.enabled) {
      return { ok: false, code: 'game_in_progress', message: 'that game has started' }
    }

    const now = this.now
    let out: Output
    try {
      out = addPlayer(this.st, { id: playerId, name }, now)
    } catch {
      return { ok: false, code: 'join_rejected', message: 'could not join that lobby' }
    }
    if (out.rejected) {
      return { ok: false, code: 'join_rejected', message: out.rejected.reason }
    }

    this.members.set(playerId, {
      id: playerId,
      name,
      volunteered: false,
      joinedAt: now,
      connected: false,
      absentSince: null,
      absentTimer: null,
    })
    const role = this.roleOf(playerId) ?? 'hider'
    this.participants.set(playerId, { name, role })

    if (this.phase !== 'lobby') {
      // Late join: make sure the game row exists in persistence before adding
      // the join row, so a very short game cannot race its own insert.
      const gameId = this.id
      this.persistChain = this.persistChain
        .then(() => this.deps.store.addGamePlayer(gameId, playerId, role))
        .catch((err) => {
          log.error('late-join persistence failed', {
            gameId,
            playerId,
            error: err instanceof Error ? err.name : typeof err,
          })
        })
    }

    this.applyOutput(out)
    this.attach(conn)
    this.broadcast()
    if (this.phase === 'lobby') this.sendLobbyToAll()
    return { ok: true }
  }

  /** Re-attaches an existing member after a reconnect and resends full state. */
  reconnect(conn: Connection): boolean {
    const playerId = conn.playerId
    if (!playerId || !this.members.has(playerId)) return false
    this.attach(conn)
    this.sendCurrentState(conn)
    return true
  }

  private attach(conn: Connection): void {
    const playerId = conn.playerId
    if (!playerId) return
    const member = this.members.get(playerId)
    if (!member) return
    if (member.absentTimer) {
      clearTimeout(member.absentTimer)
      member.absentTimer = null
    }
    member.connected = true
    member.absentSince = null
    this.conns.set(playerId, conn)
    conn.roomId = this.id
    // Force the next projection to be a full snapshot: the client may have
    // missed arbitrary patches while disconnected.
    this.lastViews.delete(playerId)
    if (this.endedIdleTimer) {
      clearTimeout(this.endedIdleTimer)
      this.endedIdleTimer = null
    }
  }

  private sendCurrentState(conn: Connection): void {
    if (this.phase === 'lobby') {
      this.sendLobby(conn)
      return
    }
    if (conn.playerId) this.sendFullView(conn.playerId)
  }

  /** A socket closed. Lobby members get a grace period; live players stay. */
  handleDisconnect(conn: Connection): void {
    const playerId = conn.playerId
    if (!playerId) return
    if (this.conns.get(playerId) !== conn) {
      // A newer socket already replaced this one; nothing to mark.
      conn.roomId = null
      return
    }
    this.conns.delete(playerId)
    this.lastViews.delete(playerId)
    conn.roomId = null
    const member = this.members.get(playerId)
    if (!member) return
    member.connected = false
    member.absentSince = this.now

    if (this.phase === 'lobby' && !member.absentTimer) {
      member.absentTimer = setTimeout(() => {
        member.absentTimer = null
        if (this.phase !== 'lobby' || member.connected) return
        this.removeMember(playerId, 'disconnected')
      }, this.deps.config.lobbyDisconnectGraceMs)
      member.absentTimer.unref?.()
      this.sendLobbyToAll()
    } else if (this.phase === 'ended') {
      this.scheduleEndedIdleCheck()
    } else {
      // In a live game a disconnect does not remove the player: the engine's
      // anti-cheat flags silence, and the player can reconnect into the game.
      this.afterMutation()
    }
  }

  /**
   * Freezes a display name for the duration of the room: a second player with
   * the same name gets a numeric suffix, so the player list cannot be used for
   * impersonation (L5). A returning member keeps their original name.
   */
  private uniqueName(base: string, exceptId: PlayerId): string {
    const taken = new Set<string>()
    for (const member of this.members.values()) {
      if (member.id !== exceptId) taken.add(member.name.toLowerCase())
    }
    if (!taken.has(base.toLowerCase())) return base
    for (let suffix = 2; suffix < 1000; suffix += 1) {
      const tail = `_${suffix}`
      const candidate = `${base.slice(0, Math.max(1, MAX_USERNAME_LENGTH - tail.length))}${tail}`
      if (!taken.has(candidate.toLowerCase())) return candidate
    }
    return `${base.slice(0, MAX_USERNAME_LENGTH - 4)}_${randomInt(1000, 10000)}`
  }

  /** Explicit leave, from any phase. */
  leave(playerId: PlayerId): void {
    this.removeMember(playerId, 'left')
  }

  private removeMember(playerId: PlayerId, _reason: string, engineRemove = true): void {
    const member = this.members.get(playerId)
    if (!member) return
    if (member.absentTimer) {
      clearTimeout(member.absentTimer)
      member.absentTimer = null
    }
    const conn = this.conns.get(playerId)
    this.conns.delete(playerId)
    this.lastViews.delete(playerId)
    if (conn) conn.roomId = null

    if (engineRemove) {
      try {
        const out = removePlayer(this.st, playerId, this.now)
        this.applyOutput(out)
      } catch (err) {
        log.warn('engine removePlayer failed', {
          roomId: this.id,
          playerId,
          error: err instanceof Error ? err.name : typeof err,
        })
      }
    }
    this.members.delete(playerId)
    // Someone who leaves before the game starts never played it: drop them from
    // the participant list so game rows and replays do not name absent players.
    if (this.startedAt === null) this.participants.delete(playerId)
    this.deps.hooks.onMemberRemoved(this, playerId)
    this.syncHost()

    if (this.members.size === 0) {
      this.stopTicker()
      this.deps.hooks.onEmpty(this)
      return
    }
    this.afterMutation()
    if (this.phase === 'lobby') this.sendLobbyToAll()
    if (this.phase === 'ended') this.scheduleEndedIdleCheck()
  }

  /** Host kicks a member. Lobby kicks are immediate; in-game kicks go via the engine. */
  kick(actorId: PlayerId, targetId: PlayerId): { ok: boolean; code?: string; message?: string } {
    if (actorId !== this.hostId) return { ok: false, code: 'not_host', message: 'host only' }
    if (actorId === targetId) return { ok: false, code: 'bad_target', message: 'cannot kick yourself' }
    const target = this.members.get(targetId)
    if (!target) return { ok: false, code: 'not_found', message: 'player is not in this room' }
    const targetConn = this.conns.get(targetId) ?? null

    if (this.phase === 'lobby') {
      this.removeMember(targetId, 'kicked')
    } else if (this.phase === 'headstart' || this.phase === 'hunt') {
      this.applyOutput(
        step(this.st, { type: 'host', playerId: actorId, action: { kind: 'kick', target: targetId } }, this.now),
      )
      // The host action removes the player from engine state; drop only our
      // bookkeeping so we do not remove them twice.
      this.removeMember(targetId, 'kicked', false)
      // A kicked player stops being a participant: they are not named in the
      // replay and lose replay access with the membership row (M6).
      this.participants.delete(targetId)
      const gameId = this.id
      this.persistChain = this.persistChain
        .then(() => this.deps.store.removeGamePlayer(gameId, targetId))
        .catch((err) => {
          log.error('kicked-player persistence failed', {
            gameId,
            playerId: targetId,
            error: err instanceof Error ? err.name : typeof err,
          })
        })
    } else {
      return { ok: false, code: 'game_over', message: 'the game has ended' }
    }

    if (targetConn) {
      send(targetConn, { t: 'error', code: 'kicked', message: 'you were removed from the lobby' })
      try {
        targetConn.socket.close(4004, 'kicked')
      } catch {
        // already closing
      }
    }
    return { ok: true }
  }

  // ------------------------------------------------------------------ settings

  updateSettings(actorId: PlayerId, patch: GameSettingsPatch): { ok: boolean; code?: string; message?: string } {
    if (actorId !== this.hostId) return { ok: false, code: 'not_host', message: 'host only' }
    if (this.phase !== 'lobby') {
      return { ok: false, code: 'game_in_progress', message: 'settings can only change in the lobby' }
    }

    const previous = this.settings
    let next: GameSettings
    try {
      const merged: Record<string, unknown> = { ...previous, ...patch }
      if (patch.mode && patch.mode !== previous.mode && patch.headstartSec === undefined) {
        // Keep the mode's signature headstart when the host switches modes
        // without explicitly choosing a new one.
        merged.headstartSec = patch.mode === 'manhunt' ? 600 : 300
      }
      next = normalizeSettings(merged as GameSettings)
    } catch (err) {
      return {
        ok: false,
        code: 'invalid_settings',
        message: describeError(err, 'invalid settings'),
      }
    }
    if (next.maxPlayers < this.members.size) {
      return {
        ok: false,
        code: 'invalid_settings',
        message: `maxPlayers cannot be below the current player count (${this.members.size})`,
      }
    }
    this.settings = next
    // The engine holds the authoritative settings object; keep the state and
    // the lobby view on the same value (startGame reads st.settings.playArea).
    this.st.settings = next
    this.st.mode = next.mode
    this.sendLobbyToAll()
    return { ok: true }
  }

  setPlayArea(actorId: PlayerId, circle: Circle): { ok: boolean; code?: string; message?: string } {
    if (actorId !== this.hostId) return { ok: false, code: 'not_host', message: 'host only' }
    if (this.phase !== 'lobby') {
      return { ok: false, code: 'game_in_progress', message: 'the play area is fixed once the game starts' }
    }
    this.settings = { ...this.settings, playArea: circle }
    this.st.settings = this.settings
    this.sendLobbyToAll()
    return { ok: true }
  }

  setVolunteer(playerId: PlayerId, value: boolean): void {
    if (this.phase !== 'lobby') return
    const member = this.members.get(playerId)
    if (!member) return
    member.volunteered = value
    // Mirror into the engine so the replay log records the intent; the server
    // still makes the final selection from its own member flags.
    this.applyOutput(
      step(this.st, { type: 'intent', playerId, intent: { kind: 'volunteer', value } }, this.now),
    )
    this.sendLobbyToAll()
  }

  // -------------------------------------------------------------------- start

  start(
    actorId: PlayerId,
    requestedDennerIds?: PlayerId[],
  ): { ok: boolean; code?: string; message?: string } {
    if (actorId !== this.hostId) return { ok: false, code: 'not_host', message: 'host only' }
    if (this.phase !== 'lobby') {
      return { ok: false, code: 'game_in_progress', message: 'game already started' }
    }
    if (!this.settings.playArea) {
      return { ok: false, code: 'no_play_area', message: 'set a play area before starting' }
    }
    const dennerCount = this.settings.dennerCount
    if (this.members.size < dennerCount + 1) {
      return {
        ok: false,
        code: 'not_enough_players',
        message: `need at least ${dennerCount + 1} players`,
      }
    }

    const selected = this.selectDenners(requestedDennerIds, dennerCount)
    if ('error' in selected) return { ok: false, code: selected.code, message: selected.error }

    const now = this.now
    let out: Output
    try {
      out = startGame(this.st, { dennerIds: selected.ids }, now)
    } catch (err) {
      return {
        ok: false,
        code: 'start_failed',
        message: describeError(err, 'could not start the game'),
      }
    }
    if (out.rejected) return { ok: false, code: 'start_failed', message: out.rejected.reason }

    const startedPhase = this.phaseFromEngine()
    this.phase = startedPhase
    if (startedPhase === 'lobby') {
      return { ok: false, code: 'start_failed', message: 'the game did not start' }
    }

    this.startedAt = now
    this.endedAt = null
    this.winner = null
    this.recorder = new ReplayRecorder(this.id, this.settings.mode, this.settings, now)
    for (const [playerId, info] of this.participants) {
      info.role = this.roleOf(playerId) ?? info.role
    }

    const playerIds = [...this.participants.keys()]
    this.persistChain = this.deps.store
      .createGame({
        id: this.id,
        mode: this.settings.mode,
        settings: this.settings,
        startedAt: now,
        playerIds,
        roles: Object.fromEntries(
          [...this.participants].map(([id, info]) => [id, info.role as 'hider' | 'denner']),
        ),
      })
      .catch((err) => {
        log.error('game persistence failed', {
          gameId: this.id,
          error: err instanceof Error ? err.name : typeof err,
        })
      })

    this.applyOutput(out)
    this.broadcast()
    this.startTicker()
    log.info('game started', { roomId: this.id, gameId: this.id, players: this.members.size })
    return { ok: true }
  }

  private selectDenners(
    requested: PlayerId[] | undefined,
    count: number,
  ): { ids: PlayerId[] } | { error: string; code: string } {
    const memberIds = [...this.members.keys()]
    const mode = this.settings.dennerSelection

    const validate = (ids: PlayerId[]): { ids: PlayerId[] } | { error: string; code: string } => {
      const unique = [...new Set(ids)]
      if (unique.length !== count) {
        return { error: `pick exactly ${count} denner${count === 1 ? '' : 's'}`, code: 'bad_denners' }
      }
      if (unique.some((id) => !this.members.has(id))) {
        return { error: 'all denners must be in the lobby', code: 'bad_denners' }
      }
      if (unique.length >= this.members.size) {
        return { error: 'leave at least one hider', code: 'bad_denners' }
      }
      return { ids: unique }
    }

    if (mode === 'host') {
      if (requested) return validate(requested)
      // Convenience default: the current host plus the earliest other members.
      return { ids: [this.hostId, ...memberIds.filter((id) => id !== this.hostId)].slice(0, count) }
    }

    if (mode === 'random') {
      return { ids: shuffle(memberIds).slice(0, count) }
    }

    const volunteers = memberIds.filter((id) => this.members.get(id)?.volunteered)
    if (requested) {
      const invalid = requested.filter((id) => !volunteers.includes(id))
      if (invalid.length > 0) {
        return { error: 'picked denners must have volunteered', code: 'bad_denners' }
      }
      return validate(requested)
    }
    if (volunteers.length < count) {
      return { error: `need ${count} volunteer${count === 1 ? '' : 's'}`, code: 'not_enough_volunteers' }
    }
    if (volunteers.length === count) return validate(volunteers)
    return { ids: shuffle(volunteers).slice(0, count) }
  }

  // ------------------------------------------------------------------ game IO

  handleLocation(playerId: PlayerId, fix: Fix): void {
    if (this.phase === 'ended') return
    const now = this.now
    if (this.recorder) this.recorder.addFix(playerId, fix, now)
    const out = step(this.st, { type: 'location', playerId, fix }, now)
    this.applyOutput(out)
    // A plain fix only moves the sender's dot. Denner views are rebuilt once on
    // the next tick; anything with a visible consequence (lock, flag,
    // elimination, notice) still goes out at once.
    const immediate =
      out.notices.length > 0 ||
      out.log.some(
        (event) =>
          event.type === 'lock' ||
          event.type === 'flag' ||
          event.type === 'flag_clear' ||
          event.type === 'eliminate',
      )
    this.afterMutation(immediate)
    if (!immediate && out.log.length > 0) this.sendProjectedView(playerId)
  }

  handleLocationLost(playerId: PlayerId, reason: 'permission' | 'services_off'): void {
    if (this.phase !== 'headstart' && this.phase !== 'hunt') return
    this.applyOutput(step(this.st, { type: 'location_lost', playerId, reason }, this.now))
    this.afterMutation()
  }

  handleIntent(playerId: PlayerId, intent: Intent): void {
    if (this.phase !== 'headstart' && this.phase !== 'hunt') return
    this.applyOutput(step(this.st, { type: 'intent', playerId, intent }, this.now))
    this.afterMutation()
  }

  handleHostAction(playerId: PlayerId, action: HostAction): void {
    if (playerId !== this.hostId) {
      const conn = this.conns.get(playerId)
      if (conn) send(conn, { t: 'error', code: 'not_host', message: 'host only' })
      return
    }
    if (action.kind === 'kick') {
      const result = this.kick(playerId, action.target)
      if (!result.ok) {
        const conn = this.conns.get(playerId)
        if (conn) send(conn, { t: 'error', code: result.code ?? 'bad_request', message: result.message ?? 'kick failed' })
      }
      return
    }
    if (action.kind === 'end_game' && this.phase !== 'lobby') {
      this.applyOutput(step(this.st, { type: 'host', playerId, action }, this.now))
      this.afterMutation()
      return
    }
    if (this.phase === 'headstart' || this.phase === 'hunt') {
      this.applyOutput(step(this.st, { type: 'host', playerId, action }, this.now))
      this.afterMutation()
    }
  }

  // ------------------------------------------------------------------- ticking

  private startTicker(): void {
    if (this.tickTimer) return
    this.tickTimer = setInterval(() => this.tickOnce(), this.deps.config.tickMs)
    this.tickTimer.unref?.()
  }

  private stopTicker(): void {
    if (!this.tickTimer) return
    clearInterval(this.tickTimer)
    this.tickTimer = null
  }

  private tickOnce(): void {
    if (this.ticking || this.phase === 'lobby' || this.phase === 'ended') return
    this.ticking = true
    try {
      this.applyOutput(tick(this.st, this.now))
      this.afterMutation()
    } catch (err) {
      log.error('game tick failed', {
        roomId: this.id,
        error: err instanceof Error ? err.name : typeof err,
      })
    } finally {
      this.ticking = false
    }
  }

  /** Recomputes phase, emits changes and finishes the game when it ends. */
  private afterMutation(broadcast = true): void {
    const previous = this.phase
    const next = this.phaseFromEngine()
    this.phase = next
    if (next !== previous) {
      log.debug('phase changed', { roomId: this.id, phase: next })
    }
    if (broadcast) this.broadcast()
    if (next === 'ended' && previous !== 'ended') {
      this.finish()
    }
  }

  private phaseFromEngine(): EnginePhase {
    // The engine owns the phase; projecting it would cost one full view per
    // location message for a value that is available directly.
    return this.st.phase
  }

  private roleOf(playerId: PlayerId): Role | null {
    if (!this.members.has(playerId)) return null
    try {
      return project(this.st, playerId, this.now).me.role
    } catch {
      return null
    }
  }

  // ------------------------------------------------------------------ output

  private applyOutput(out: Output | null | undefined): void {
    if (!out) return
    this.recorder?.addOutput(out)

    if (out.rejected) {
      const conn = this.conns.get(out.rejected.playerId)
      if (conn) send(conn, { t: 'error', code: 'rejected', message: out.rejected.reason })
    }

    for (const entry of out.notices) {
      this.observeNotice(entry.notice)
      const targets =
        entry.to === 'all' ? [...this.conns.keys()] : (entry.to as PlayerId[])
      for (const target of targets) {
        const conn = this.conns.get(target)
        if (!conn) continue
        send(conn, { t: 'notice', notice: entry.notice })
      }
    }
  }

  /** Picks the winner out of `game_over` notices, if the engine emitted one. */
  private observeNotice(notice: Notice): void {
    const record = notice as unknown as Record<string, unknown>
    if (record.type !== 'game_over') return
    const winner = record.winner
    if (winner === 'hiders' || winner === 'denners' || winner === 'aborted') {
      this.winner = winner
    }
  }

  // ------------------------------------------------------------------- views

  private broadcast(): void {
    if (this.phase === 'lobby') return
    for (const [playerId, conn] of this.conns) {
      if (conn.closed || conn.playerId !== playerId) continue
      this.sendProjectedView(playerId)
    }
  }

  private sendProjectedView(playerId: PlayerId): void {
    const conn = this.conns.get(playerId)
    if (!conn) return
    let view: PlayerView
    try {
      this.projectionTotal += 1
      view = project(this.st, playerId, this.now)
    } catch (err) {
      log.warn('projection failed', {
        roomId: this.id,
        playerId,
        error: err instanceof Error ? err.name : typeof err,
      })
      return
    }
    const previous = this.lastViews.get(playerId)
    this.lastViews.set(playerId, view)
    if (!previous) {
      send(conn, { t: 'view', full: view })
      return
    }
    const diff = diffViews(previous, view)
    if (diff === 'full') send(conn, { t: 'view', full: view })
    else if (diff) send(conn, { t: 'view_patch', patch: diff })
  }

  private sendFullView(playerId: PlayerId): void {
    const conn = this.conns.get(playerId)
    if (!conn) return
    try {
      this.projectionTotal += 1
      const view = project(this.st, playerId, this.now)
      this.lastViews.set(playerId, view)
      send(conn, { t: 'view', full: view })
    } catch {
      // player is no longer in the engine
    }
  }

  // ------------------------------------------------------------------- lobby

  private buildLobbyView(): LobbyView {
    const players = [...this.members.values()]
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((member) => ({
        id: member.id,
        name: member.name,
        isHost: member.id === this.hostId,
        connected: member.connected,
        volunteered: member.volunteered,
      }))
    return {
      id: this.id,
      code: this.code,
      name: this.name,
      mode: this.settings.mode,
      isPublic: this.isPublic,
      hostId: this.hostId,
      players,
      maxPlayers: this.settings.maxPlayers,
      settings: this.settings,
    }
  }

  private sendLobby(conn: Connection): void {
    send(conn, { t: 'lobby', lobby: this.buildLobbyView() })
  }

  sendLobbyToAll(): void {
    if (this.phase !== 'lobby') return
    const lobby = this.buildLobbyView()
    for (const conn of this.conns.values()) {
      if (!conn.closed) send(conn, { t: 'lobby', lobby })
    }
  }

  /** Public listing row, or null when the room should not be discoverable. */
  publicSummary(near: { lat: number; lng: number }): LobbySummary | null {
    if (!this.isPublic || this.phase !== 'lobby') return null
    const playArea = this.settings.playArea
    if (!playArea) return null
    if (this.members.size >= this.settings.maxPlayers) return null
    const metres = distanceM(near, playArea.center)
    if (metres > 25_000) return null
    return {
      code: this.code,
      id: this.id,
      name: this.name,
      mode: this.settings.mode,
      players: this.members.size,
      max: this.settings.maxPlayers,
      // Never expose the area centre or a fine distance: the fixed per-lobby
      // bias plus 1-15 km buckets removes the trilateration oracle (H4).
      distanceBucket: lobbyDistanceBucket(metres + this.lobbyOffsetM),
    }
  }

  // ------------------------------------------------------------------- finish

  private finish(): void {
    if (this.finished) return
    this.finished = true
    this.stopTicker()
    const now = this.now
    this.endedAt = now
    for (const [playerId, info] of this.participants) {
      const view = this.lastViews.get(playerId)
      if (view) info.role = view.me.role
    }
    const winner = this.winner ?? this.deriveWinner()
    this.winner = winner

    const recorder = this.recorder
    const playerIds = [...this.participants.keys()]
    const players: ReplayPlayer[] = [...this.participants].map(([id, info]) => ({
      id,
      name: info.name,
      role: info.role,
    }))
    const gameId = this.id
    const replay = recorder?.build({ endedAt: now, winner, players }) ?? null

    const write = async (): Promise<void> => {
      await this.persistChain
      await this.deps.store.finishGame(gameId, { endedAt: now, winner, playerIds })
      if (replay) {
        await this.deps.store.saveReplay(gameId, encodeReplay(replay), now)
      }
      log.info('game finished', { roomId: this.id, gameId, winner })
    }
    void write().catch((err) => {
      log.error('game finish persistence failed', {
        roomId: this.id,
        gameId,
        error: err instanceof Error ? err.name : typeof err,
      })
    })

    // Final full snapshot every connected player (phase is now ended).
    for (const playerId of this.conns.keys()) this.lastViews.delete(playerId)
    this.broadcast()
    this.scheduleEndedIdleCheck()
  }

  private deriveWinner(): GameWinner {
    const hostView = this.lastViews.get(this.hostId)
    if (this.phase === 'ended' && hostView && hostView.hidersLeft === 0) return 'denners'
    return 'hiders'
  }

  private scheduleEndedIdleCheck(): void {
    if (this.endedIdleTimer) return
    this.endedIdleTimer = setTimeout(() => {
      this.endedIdleTimer = null
      if (this.conns.size === 0) this.deps.hooks.onEndedRoomIdle(this)
    }, ENDED_ROOM_IDLE_MS)
    this.endedIdleTimer.unref?.()
  }

  /** Stops timers and detaches every connection; used on shutdown. */
  dispose(): void {
    this.stopTicker()
    if (this.endedIdleTimer) {
      clearTimeout(this.endedIdleTimer)
      this.endedIdleTimer = null
    }
    for (const member of this.members.values()) {
      if (member.absentTimer) clearTimeout(member.absentTimer)
      member.absentTimer = null
    }
    this.conns.clear()
  }

  // --------------------------------------------------------------- utilities

  /** The engine host can differ after a host transfer; keep our copy in sync. */
  private syncHost(): void {
    const viewer = this.members.has(this.hostId)
      ? this.hostId
      : this.members.keys().next().value
    if (!viewer) return
    try {
      const view = project(this.st, viewer, this.now)
      const host = view.players.find((player) => player.isHost)
      if (host) this.hostId = host.id
    } catch {
      // keep the old host; the next mutation will retry
    }
  }
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    const tmp = copy[i] as T
    copy[i] = copy[j] as T
    copy[j] = tmp
  }
  return copy
}

/**
 * Shallow per-top-level-key diff used for `view_patch`. *
 * Returns `'full'` when the key set changed (a full snapshot is the only safe
 * repair) and `null` when nothing changed. Values are compared by JSON because
 * every projected value is plain JSON.
 */
export function diffViews(
  previous: PlayerView,
  next: PlayerView,
): Partial<PlayerView> | 'full' | null {
  const prev = previous as unknown as Record<string, unknown>
  const nxt = next as unknown as Record<string, unknown>
  const prevKeys = Object.keys(prev)
  const nextKeys = Object.keys(nxt)
  if (prevKeys.length !== nextKeys.length || nextKeys.some((key) => !(key in prev))) {
    return 'full'
  }
  const patch: Record<string, unknown> = {}
  for (const key of nextKeys) {
    if (JSON.stringify(prev[key]) === JSON.stringify(nxt[key])) continue
    patch[key] = nxt[key] === undefined ? null : nxt[key]
  }
  return Object.keys(patch).length > 0 ? (patch as Partial<PlayerView>) : null
}

/** Used by the manager to build room names without knowing the mode label. */
export function roomNameFor(hostName: string): string {
  return `${hostName}'s game`
}

/** Builds a fresh room code, retrying on collision. */
export function allocateRoomCode(existing: (code: string) => boolean): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    const code = generateLobbyCode(createRng(randomInt(0, 2 ** 32)))
    if (!existing(code)) return code
  }
  throw new Error('could not allocate a unique lobby code')
}

/** Convenience for tests and the manager. */
export function defaultLobbySettings(patch?: GameSettingsPatch): GameSettings {
  const mode = patch?.mode ?? 'hide_seek'
  return normalizeSettings({ ...defaultSettings(mode), ...patch })
}

/** Room id generator (also the game id). */
export function newRoomId(): string {
  return randomUUID()
}
