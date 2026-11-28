import { MemoryStore } from './memory'
import { PostgresStore } from './postgres'
import type { Store } from './types'

export type { Store } from './types'
export { MemoryStore } from './memory'
export { PostgresStore } from './postgres'

/**
 * Chooses persistence from configuration.
 *
 * No `DATABASE_URL` means the in-memory store, which is a deliberate feature:
 * local development and the integration suite must run without Postgres. A
 * configured but unreachable database is a boot failure rather than a silent
 * downgrade, so production never loses identity or replays behind a typo.
 */
export function createStore(databaseUrl: string | null): Store {
  if (!databaseUrl) return new MemoryStore()
  return new PostgresStore(databaseUrl)
}
