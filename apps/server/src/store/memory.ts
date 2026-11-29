import { randomUUID } from 'node:crypto'
import type { Role } from '@den/shared'
import type {
  CreateGameInput,
  FinishGameInput,
  GameHistoryRecord,
  GameRecord,
  PlayerRecord,
  Store,
} from './types'

type MemoryGame = GameRecord & {
  playerSet: Set<string>
  roles: Map<string, Role>
  order: string[]
}

/**
 * In-memory persistence, used when `DATABASE_URL` is unset.
 *
 * This is a feature, not a test stub: `pnpm --filter @den/server dev` and the
 * whole integration suite must work on a laptop without Postgres. It implements
 * the same semantics as the Postgres store, including replay cleanup.
 */
export class MemoryStore implements Store {
  private readonly players = new Map<string, PlayerRecord>()
  private readonly playersByDevice = new Map<string, string>()
  private readonly games = new Map<string, MemoryGame>()
  private readonly replays = new Map<string, { data: Buffer; createdAt: number }>()

  async init(): Promise<void> {
    // nothing to do
  }

  async close(): Promise<void> {
    this.players.clear()
    this.playersByDevice.clear()
    this.games.clear()
    this.replays.clear()
  }

  async upsertPlayer(deviceIdHash: string, name: string, now: number): Promise<PlayerRecord> {
    const existingId = this.playersByDevice.get(deviceIdHash)
    if (existingId) {
      const existing = this.players.get(existingId)
      if (existing) {
        existing.name = name
        existing.lastSeen = now
        return { ...existing }
      }
    }
    const record: PlayerRecord = {
      id: randomUUID(),
      deviceIdHash,
      name,
      createdAt: now,
      lastSeen: now,
    }
    this.players.set(record.id, record)
    this.playersByDevice.set(deviceIdHash, record.id)
    return { ...record }
  }

  async getPlayerByDevice(deviceIdHash: string): Promise<PlayerRecord | null> {
    const id = this.playersByDevice.get(deviceIdHash)
    if (!id) return null
    const record = this.players.get(id)
    return record ? { ...record } : null
  }

  async getPlayer(id: string): Promise<PlayerRecord | null> {
    const record = this.players.get(id)
    return record ? { ...record } : null
  }

  async touchPlayer(id: string, now: number, name?: string): Promise<void> {
    const record = this.players.get(id)
    if (!record) return
    record.lastSeen = now
    if (name !== undefined) record.name = name
  }

  async createGame(input: CreateGameInput): Promise<void> {
    if (this.games.has(input.id)) return
    this.games.set(input.id, {
      id: input.id,
      mode: input.mode,
      settings: input.settings,
      startedAt: input.startedAt,
      endedAt: null,
      winner: null,
      playerIds: [...input.playerIds],
      playerSet: new Set(input.playerIds),
      order: [...input.playerIds],
      roles: new Map(
        Object.entries(input.roles ?? {}).map(([id, role]) => [id, role]),
      ),
    })
  }

  async addGamePlayer(gameId: string, playerId: string, role?: Role): Promise<void> {
    const game = this.games.get(gameId)
    if (!game) return
    if (!game.playerSet.has(playerId)) {
      game.playerSet.add(playerId)
      game.playerIds.push(playerId)
      game.order.push(playerId)
    }
    if (role) game.roles.set(playerId, role)
  }

  async removeGamePlayer(gameId: string, playerId: string): Promise<void> {
    const game = this.games.get(gameId)
    if (!game) return
    game.playerSet.delete(playerId)
    game.playerIds = game.playerIds.filter((id) => id !== playerId)
    game.order = game.order.filter((id) => id !== playerId)
    game.roles.delete(playerId)
  }

  async finishGame(gameId: string, input: FinishGameInput): Promise<void> {
    const game = this.games.get(gameId)
    if (!game) return
    game.endedAt = input.endedAt
    game.winner = input.winner
    game.playerIds = [...input.playerIds]
    game.playerSet = new Set(input.playerIds)
  }

  async getGame(gameId: string): Promise<GameRecord | null> {
    const game = this.games.get(gameId)
    if (!game) return null
    const { playerSet: _ignored, roles: _roles, order: _order, ...record } = game
    return { ...record, playerIds: [...record.playerIds] }
  }

  async isGamePlayer(gameId: string, playerId: string): Promise<boolean> {
    return this.games.get(gameId)?.playerSet.has(playerId) ?? false
  }

  async listGamesForPlayer(playerId: string, limit: number): Promise<GameHistoryRecord[]> {
    const rows: GameHistoryRecord[] = []
    for (const game of this.games.values()) {
      if (game.endedAt === null || !game.playerSet.has(playerId)) continue
      const playerNames: string[] = []
      for (const id of game.order) {
        const player = this.players.get(id)
        if (player) playerNames.push(player.name)
      }
      rows.push({
        gameId: game.id,
        mode: game.mode,
        endedAt: game.endedAt,
        winner: game.winner,
        myRole: game.roles.get(playerId) ?? null,
        playerNames,
      })
    }
    rows.sort((a, b) => b.endedAt - a.endedAt)
    return rows.slice(0, Math.max(0, limit))
  }

  async saveReplay(gameId: string, data: Buffer, now: number): Promise<void> {
    if (!this.games.has(gameId) || this.replays.has(gameId)) return
    this.replays.set(gameId, { data, createdAt: now })
  }

  async getReplay(gameId: string): Promise<Buffer | null> {
    return this.replays.get(gameId)?.data ?? null
  }

  async deleteExpiredReplays(cutoffMs: number): Promise<number> {
    let removed = 0
    for (const [gameId, replay] of this.replays) {
      if (replay.createdAt < cutoffMs) {
        this.replays.delete(gameId)
        removed++
      }
    }
    return removed
  }

  async deleteExpiredData(
    cutoffMs: number,
  ): Promise<{ replays: number; games: number; players: number }> {
    const replays = await this.deleteExpiredReplays(cutoffMs)
    let games = 0
    for (const [gameId, game] of this.games) {
      if (game.endedAt === null || game.endedAt >= cutoffMs) continue
      this.games.delete(gameId)
      this.replays.delete(gameId)
      games++
    }
    let players = 0
    for (const [playerId, player] of this.players) {
      if (player.lastSeen >= cutoffMs) continue
      let inGame = false
      for (const game of this.games.values()) {
        if (game.playerSet.has(playerId)) {
          inGame = true
          break
        }
      }
      if (inGame) continue
      this.players.delete(playerId)
      this.playersByDevice.delete(player.deviceIdHash)
      players++
    }
    return { replays, games, players }
  }
}
