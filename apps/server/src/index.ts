import { createServer } from './server'
import { hasGeneratedSecret } from './config'
import { log } from './log'

/**
 * Process entry point. Boots the server, reports the two dangerous development
 * fallbacks (throwaway token secret, in-memory store), and drains on SIGTERM.
 */
const app = await createServer()

if (hasGeneratedSecret(app.config)) {
  log.warn('TOKEN_SECRET is unset; using an ephemeral secret for this boot', {
    consequence: 'tokens will not survive a restart',
  })
}
if (!app.config.databaseUrl) {
  log.warn('DATABASE_URL is unset; using the in-memory store', {
    consequence: 'players and replays are lost on restart',
  })
}

let stopping = false
async function shutdown(signal: string): Promise<void> {
  if (stopping) return
  stopping = true
  log.info('shutting down', { signal })
  try {
    await app.close()
    process.exitCode = 0
  } catch (err) {
    log.error('shutdown failed', { error: err instanceof Error ? err.name : typeof err })
    process.exitCode = 1
  }
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM')
})
process.on('SIGINT', () => {
  void shutdown('SIGINT')
})
process.on('unhandledRejection', (reason) => {
  log.error('unhandled rejection', { error: reason instanceof Error ? reason.name : typeof reason })
})
