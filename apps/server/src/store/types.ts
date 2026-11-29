import type { GameSettings, Role } from '@den/shared'

/** Persisted player identity. The raw device id is never stored, only its hash. */
export type PlayerRecord = {
  id: string
  deviceIdHash: string
  name: string
  createdAt: number
  lastSeen: number
}

/** A game row, created when a lobby starts and completed when it ends. */
export type GameRecord = {
  id: string
  mode: GameSettings['mode']
  settings: GameSettings
  startedAt: number
  endedAt: number | null
  winner: string | null
  playerIds: string[]
}

export type CreateGameInput = {
  id: string
  mode: GameSettings['mode']
  settings: GameSettings
  startedAt: number
  playerIds: string[]
  /** Role at kickoff, keyed by player id. Used to label a player's result. */
  roles?: Record<string, Role>
}

/** One finished game in a player's history. */
export type GameHistoryRecord = {
  gameId: string
  mode: GameSettings['mode']
  endedAt: number
  winner: string | null
  /** The requesting player's starting role; null for rows predating role capture. */
  myRole: Role | null
  /** Display names of every participant, in join order where known. */
  playerNames: string[]
}

export type FinishGameInput = {
  endedAt: number
  winner: string | null
  /** Final participant list; includes late joiners. */
  playerIds: string[]
}

/**
 * Persistence boundary.
 *
 * Live game state never touches this interface. Only identity, finished-game
 * metadata and compressed replays are persisted, which is why the in-memory
 * implementation is a complete substitute for local development and tests.
 */
export interface Store {
  init(): Promise<void>
  close(): Promise<void>

  /** Finds or creates the player bound to a device hash; refreshes the name. */
  upsertPlayer(deviceIdHash: string, name: string, now: number): Promise<PlayerRecord>
  getPlayerByDevice(deviceIdHash: string): Promise<PlayerRecord | null>
  getPlayer(id: string): Promise<PlayerRecord | null>
  touchPlayer(id: string, now: number, name?: string): Promise<void>

  createGame(input: CreateGameInput): Promise<void>
  addGamePlayer(gameId: string, playerId: string, role?: Role): Promise<void>
  /**
   * Drops a player from a game (kick). Replay access checks membership rows,
   * so a removed player can no longer read that game's replay (M6).
   */
  removeGamePlayer(gameId: string, playerId: string): Promise<void>
  finishGame(gameId: string, input: FinishGameInput): Promise<void>
  getGame(gameId: string): Promise<GameRecord | null>
  isGamePlayer(gameId: string, playerId: string): Promise<boolean>
  /** Finished games this player took part in, newest first. */
  listGamesForPlayer(playerId: string, limit: number): Promise<GameHistoryRecord[]>

  /** Stores the gzipped JSON replay for a finished game (idempotent). */
  saveReplay(gameId: string, data: Buffer, now: number): Promise<void>
  getReplay(gameId: string): Promise<Buffer | null>
  /** Deletes replays created before the cutoff. Returns the number removed. */
  deleteExpiredReplays(cutoffMs: number): Promise<number>
  /**
   * Deletes everything older than the retention cutoff: replay blobs, finished
   * games (settings, play-area centre, participant rows) and players with no
   * remaining game history (M5).
   */
  deleteExpiredData(
    cutoffMs: number,
  ): Promise<{ replays: number; games: number; players: number }>
}
