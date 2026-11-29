import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import type { GameSettings, Role } from '@den/shared'
import { runMigrations } from './migrate'
import type {
  CreateGameInput,
  FinishGameInput,
  GameHistoryRecord,
  GameRecord,
  PlayerRecord,
  Store,
} from './types'

type PlayerRow = {
  id: string
  device_id_hash: string
  name: string
  created_at: Date
  last_seen: Date
}

type GameRow = {
  id: string
  mode: string
  settings: GameSettings
  started_at: Date
  ended_at: Date | null
  winner: string | null
  player_ids: string[]
}

function toPlayer(row: PlayerRow): PlayerRecord {
  return {
    id: row.id,
    deviceIdHash: row.device_id_hash,
    name: row.name,
    createdAt: row.created_at.getTime(),
    lastSeen: row.last_seen.getTime(),
  }
}

function toGame(row: GameRow): GameRecord {
  return {
    id: row.id,
    mode: row.mode === 'manhunt' ? 'manhunt' : 'hide_seek',
    settings: row.settings,
    startedAt: row.started_at.getTime(),
    endedAt: row.ended_at ? row.ended_at.getTime() : null,
    winner: row.winner,
    playerIds: row.player_ids,
  }
}

/** Postgres-backed persistence. Schema lives in `migrations/`. */
export class PostgresStore implements Store {
  private readonly sql: postgres.Sql

  constructor(
    url: string,
    options: { maxConnections?: number } = {},
  ) {
    this.sql = postgres(url, {
      max: options.maxConnections ?? 10,
      idle_timeout: 30,
      connect_timeout: 10,
      onnotice: () => {
        // Postgres NOTICEs (e.g. "relation already exists") are not useful at
        // info level and may echo schema details; drop them.
      },
    })
  }

  async init(): Promise<void> {
    await runMigrations(this.sql)
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 5 })
  }

  async upsertPlayer(deviceIdHash: string, name: string, now: number): Promise<PlayerRecord> {
    const rows = await this.sql<PlayerRow[]>`
      insert into players (id, device_id_hash, name, created_at, last_seen)
      values (${randomUUID()}, ${deviceIdHash}, ${name}, ${new Date(now)}, ${new Date(now)})
      on conflict (device_id_hash) do update
        set name = excluded.name, last_seen = excluded.last_seen
      returning id, device_id_hash, name, created_at, last_seen
    `
    const row = rows[0]
    if (!row) throw new Error('upsertPlayer returned no row')
    return toPlayer(row)
  }

  async getPlayerByDevice(deviceIdHash: string): Promise<PlayerRecord | null> {
    const rows = await this.sql<PlayerRow[]>`
      select id, device_id_hash, name, created_at, last_seen
      from players where device_id_hash = ${deviceIdHash} limit 1
    `
    const row = rows[0]
    return row ? toPlayer(row) : null
  }

  async getPlayer(id: string): Promise<PlayerRecord | null> {
    const rows = await this.sql<PlayerRow[]>`
      select id, device_id_hash, name, created_at, last_seen
      from players where id = ${id} limit 1
    `
    const row = rows[0]
    return row ? toPlayer(row) : null
  }

  async touchPlayer(id: string, now: number, name?: string): Promise<void> {
    if (name === undefined) {
      await this.sql`update players set last_seen = ${new Date(now)} where id = ${id}`
    } else {
      await this.sql`update players set last_seen = ${new Date(now)}, name = ${name} where id = ${id}`
    }
  }

  async createGame(input: CreateGameInput): Promise<void> {
    await this.sql.begin(async (tx) => {
      await tx`
        insert into games (id, mode, settings, started_at, player_ids)
        values (
          ${input.id},
          ${input.mode},
          ${tx.json(input.settings)},
          ${new Date(input.startedAt)},
          ${input.playerIds}
        )
        on conflict (id) do nothing
      `
      for (const playerId of input.playerIds) {
        await tx`
          insert into game_players (game_id, player_id, role)
          values (${input.id}, ${playerId}, ${input.roles?.[playerId] ?? null})
          on conflict do nothing
        `
      }
    })
  }

  async addGamePlayer(gameId: string, playerId: string, role?: Role): Promise<void> {
    await this.sql`
      insert into game_players (game_id, player_id, role)
      values (${gameId}, ${playerId}, ${role ?? null})
      on conflict (game_id, player_id) do update
        set role = coalesce(excluded.role, game_players.role)
    `
  }

  async removeGamePlayer(gameId: string, playerId: string): Promise<void> {
    await this.sql`
      delete from game_players where game_id = ${gameId} and player_id = ${playerId}
    `
  }

  async finishGame(gameId: string, input: FinishGameInput): Promise<void> {
    await this.sql`
      update games
      set ended_at = ${new Date(input.endedAt)},
          winner = ${input.winner},
          player_ids = ${input.playerIds}
      where id = ${gameId}
    `
  }

  async getGame(gameId: string): Promise<GameRecord | null> {
    const rows = await this.sql<GameRow[]>`
      select id, mode, settings, started_at, ended_at, winner, player_ids
      from games where id = ${gameId} limit 1
    `
    const row = rows[0]
    return row ? toGame(row) : null
  }

  async isGamePlayer(gameId: string, playerId: string): Promise<boolean> {
    const rows = await this.sql`
      select 1 from game_players
      where game_id = ${gameId} and player_id = ${playerId} limit 1
    `
    return rows.length > 0
  }

  async listGamesForPlayer(playerId: string, limit: number): Promise<GameHistoryRecord[]> {
    type Row = {
      id: string
      mode: string
      ended_at: Date
      winner: string | null
      my_role: string | null
      player_names: string[]
    }
    const rows = await this.sql<Row[]>`
      select g.id,
             g.mode,
             g.ended_at,
             g.winner,
             mine.role as my_role,
             array_agg(p.name order by p.name) as player_names
      from games g
      join game_players mine on mine.game_id = g.id and mine.player_id = ${playerId}
      join game_players gp on gp.game_id = g.id
      join players p on p.id = gp.player_id
      where g.ended_at is not null
      group by g.id, g.mode, g.ended_at, g.winner, mine.role
      order by g.ended_at desc
      limit ${Math.max(0, limit)}
    `
    return rows.map((row) => ({
      gameId: row.id,
      mode: row.mode === 'manhunt' ? 'manhunt' : 'hide_seek',
      endedAt: row.ended_at.getTime(),
      winner: row.winner,
      myRole:
        row.my_role === 'hider' || row.my_role === 'denner' || row.my_role === 'spectator'
          ? (row.my_role as Role)
          : null,
      playerNames: row.player_names,
    }))
  }

  async saveReplay(gameId: string, data: Buffer, now: number): Promise<void> {
    await this.sql`
      insert into replays (game_id, data, created_at)
      values (${gameId}, ${data}, ${new Date(now)})
      on conflict (game_id) do nothing
    `
  }

  async getReplay(gameId: string): Promise<Buffer | null> {
    const rows = await this.sql<{ data: Buffer }[]>`
      select data from replays where game_id = ${gameId} limit 1
    `
    return rows[0]?.data ?? null
  }

  async deleteExpiredReplays(cutoffMs: number): Promise<number> {
    const rows = await this.sql`
      delete from replays where created_at < ${new Date(cutoffMs)} returning game_id
    `
    return rows.length
  }

  async deleteExpiredData(
    cutoffMs: number,
  ): Promise<{ replays: number; games: number; players: number }> {
    const cutoff = new Date(cutoffMs)
    return this.sql.begin(async (tx) => {
      const replays = await tx`
        delete from replays where created_at < ${cutoff} returning game_id
      `
      // Cascade removes game_players and any replay row for the game. This is
      // what deletes settings.playArea.center (a likely home location).
      const games = await tx`
        delete from games where ended_at is not null and ended_at < ${cutoff} returning id
      `
      const players = await tx`
        delete from players p
        where p.last_seen < ${cutoff}
          and not exists (select 1 from game_players gp where gp.player_id = p.id)
        returning p.id
      `
      return { replays: replays.length, games: games.length, players: players.length }
    })
  }
}
