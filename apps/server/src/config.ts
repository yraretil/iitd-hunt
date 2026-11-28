import { randomBytes } from 'node:crypto'

/** Runtime configuration, derived once from the environment. */
export type Config = {
  /** TCP port; 0 asks the OS for an ephemeral port (tests). */
  port: number
  host: string
  /** Postgres connection string. `null` selects the in-memory store. */
  databaseUrl: string | null
  /** HMAC key for player tokens. Always non-empty; see `loadConfig`. */
  tokenSecret: string
  isProduction: boolean
  logLevel: 'debug' | 'info' | 'warn' | 'error'
  /** Milliseconds between game ticks in wall-clock time. */
  tickMs: number
  /**
   * How fast game time runs relative to wall-clock time. Production is 1.
   * Integration tests compress whole games with 20-60x and keep the tick at
   * 1 Hz of *game* time by scaling `tickMs` down accordingly.
   */
  timeScale: number
  /** Maximum accepted WebSocket payload, bytes. */
  maxPayloadBytes: number
  /** Lobby disconnect grace before removal before the game starts. */
  lobbyDisconnectGraceMs: number
  /** Failed-join attempts allowed per device and per IP, per minute. */
  joinAttemptsPerMinute: number
  /** Replay retention; the cleanup job deletes anything older. */
  replayRetentionDays: number
  /** True when no TOKEN_SECRET was supplied and a throwaway one was generated. */
  generatedTokenSecret: boolean
}

const MIN_SECRET_BYTES = 32

function intFromEnv(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[key]
  if (raw === undefined || raw.trim() === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be an integer in [${min}, ${max}], got ${JSON.stringify(raw)}`)
  }
  return value
}

function logLevelFromEnv(env: NodeJS.ProcessEnv): Config['logLevel'] {
  const raw = (env.LOG_LEVEL ?? 'info').toLowerCase()
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') return raw
  throw new Error(`LOG_LEVEL must be debug|info|warn|error, got ${JSON.stringify(raw)}`)
}

/**
 * Reads server configuration from the environment.
 *
 * `TOKEN_SECRET` is mandatory in production and must be at least 32 bytes.
 * Outside production an ephemeral random secret is generated per boot (tokens
 * then stop working across restarts, which is fine for local development) and
 * a warning is logged by the caller.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const isProduction = env.NODE_ENV === 'production'
  const configuredSecret = env.TOKEN_SECRET?.trim()
  let tokenSecret: string
  let generatedSecret = false

  if (configuredSecret) {
    if (isProduction && Buffer.byteLength(configuredSecret, 'utf8') < MIN_SECRET_BYTES) {
      throw new Error(`TOKEN_SECRET must be at least ${MIN_SECRET_BYTES} bytes in production`)
    }
    tokenSecret = configuredSecret
  } else {
    if (isProduction) throw new Error('TOKEN_SECRET is required in production')
    tokenSecret = randomBytes(32).toString('base64url')
    generatedSecret = true
  }

  const databaseUrl = env.DATABASE_URL?.trim() || null

  return {
    port: intFromEnv(env, 'PORT', 8787, 0, 65535),
    host: env.HOST?.trim() || '0.0.0.0',
    databaseUrl,
    tokenSecret,
    isProduction,
    logLevel: logLevelFromEnv(env),
    tickMs: intFromEnv(env, 'TICK_MS', 1000, 10, 60_000),
    timeScale: 1,
    maxPayloadBytes: 16 * 1024,
    lobbyDisconnectGraceMs: intFromEnv(env, 'LOBBY_DISCONNECT_GRACE_MS', 60_000, 1_000, 600_000),
    joinAttemptsPerMinute: intFromEnv(env, 'JOIN_ATTEMPTS_PER_MINUTE', 10, 1, 10_000),
    replayRetentionDays: intFromEnv(env, 'REPLAY_RETENTION_DAYS', 30, 1, 3650),
    generatedTokenSecret: generatedSecret,
  }
}

/** True when the running config invented a throwaway token secret. */
export function hasGeneratedSecret(config: Config): boolean {
  return config.generatedTokenSecret
}
