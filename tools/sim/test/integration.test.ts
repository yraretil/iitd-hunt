import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { GameWinner } from '@den/shared'
import { createServer, type ServerApp } from '../../../apps/server/src/server'
import { MemoryStore } from '../../../apps/server/src/store/memory'
import { runHostedGame } from '../src/fleet'
import type { GameSummary } from '../src/fleet'

const TOKEN_SECRET = 'sim-integration-token-secret-0123456789abcdef0123456789'

describe('all-bot game against the real server', () => {
  let app: ServerApp

  beforeAll(async () => {
    app = await createServer({
      store: new MemoryStore(),
      config: {
        port: 0,
        host: '127.0.0.1',
        databaseUrl: null,
        tokenSecret: TOKEN_SECRET,
        isProduction: false,
        logLevel: 'error',
        tickMs: 50,
        timeScale: 20,
        maxPayloadBytes: 16 * 1024,
        lobbyDisconnectGraceMs: 300,
        joinAttemptsPerMinute: 10_000,
        replayRetentionDays: 30,
      },
    })
  })

  afterAll(async () => {
    await app.close()
  })

  it(
    'plays a complete short game with no protocol errors',
    async () => {
      const summary: GameSummary = await runHostedGame({
        server: app.url,
        bots: 5,
        seed: 7,
        mode: 'hide_seek',
        allBots: true,
        headstartSec: 10,
        timeLimitSec: 60,
        radiusM: 300,
        startAfterSec: 0,
        statusIntervalMs: 1_000,
        maxWallMs: 30_000,
        log: () => {},
      })

      expect(summary.phase).toBe('ended')
      expect(['hiders', 'denners'] satisfies GameWinner[]).toContain(summary.winner)
      expect(summary.errors).toEqual([])
      expect(summary.bots).toBe(5)
      expect(summary.durationMs).toBeLessThan(25_000)
    },
    90_000,
  )
})
