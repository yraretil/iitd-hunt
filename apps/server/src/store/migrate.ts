import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Sql } from 'postgres'
import { log } from '../log'

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url))
const MIGRATION_FILE = /^(\d{3,})_[a-z0-9_]+\.sql$/

/**
 * Applies every `NNN_name.sql` file in `apps/server/migrations` exactly once,
 * in numeric order, each in its own transaction. The SQL files are plain
 * Postgres; there is no ORM or generated migration state.
 */
export async function runMigrations(sql: Sql): Promise<void> {
  await sql`
    create table if not exists schema_migrations (
      version text primary key,
      applied_at timestamptz not null default now()
    )
  `

  const entries = await readdir(MIGRATIONS_DIR)
  const files = entries.filter((name) => MIGRATION_FILE.test(name)).sort()

  for (const file of files) {
    const version = file.replace(/\.sql$/, '')
    const applied = await sql`select 1 from schema_migrations where version = ${version} limit 1`
    if (applied.length > 0) continue

    const body = await readFile(new URL(`../../migrations/${file}`, import.meta.url), 'utf8')
    await sql.begin(async (tx) => {
      await tx.unsafe(body)
      await tx`insert into schema_migrations (version) values (${version})`
    })
    log.info('migration applied', { version })
  }
}
