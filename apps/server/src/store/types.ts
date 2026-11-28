import type { GameSettings } from '@den/shared'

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
  addGamePlayer(gameId: string, playerId: string): Promise<void>
  finishGame(gameId: string, input: FinishGameInput): Promise<void>
  getGame(gameId: string): Promise<GameRecord | null>
  isGamePlayer(gameId: string, playerId: string): Promise<boolean>

  /** Stores the gzipped JSON replay for a finished game (idempotent). */
  saveReplay(gameId: string, data: Buffer, now: number): Promise<void>
  getReplay(gameId: string): Promise<Buffer | null>
  /** Deletes replays created before the cutoff. Returns the number removed. */
  deleteExpiredReplays(cutoffMs: number): Promise<number>
}
