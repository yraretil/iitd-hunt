/**
 * Minimal structured logger.
 *
 * Every record is one JSON line so it can be shipped without parsing rules.
 * Callers must never put coordinates, device ids, tokens or raw payloads into
 * `fields`; player and room ids are the only identifiers allowed. This is the
 * server-side half of the privacy rules in SPEC §6.5.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

let threshold: LogLevel = 'info'

export function setLogLevel(level: LogLevel): void {
  threshold = level
}

export type LogFields = Record<string, string | number | boolean | null | undefined>

function write(level: LogLevel, msg: string, fields?: LogFields): void {
  if (ORDER[level] < ORDER[threshold]) return
  const record: Record<string, unknown> = {
    t: new Date().toISOString(),
    level,
    msg,
  }
  if (fields) {
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) record[key] = value
    }
  }
  const line = JSON.stringify(record)
  if (level === 'error' || level === 'warn') process.stderr.write(`${line}\n`)
  else process.stdout.write(`${line}\n`)
}

export const log = {
  debug: (msg: string, fields?: LogFields): void => write('debug', msg, fields),
  info: (msg: string, fields?: LogFields): void => write('info', msg, fields),
  warn: (msg: string, fields?: LogFields): void => write('warn', msg, fields),
  error: (msg: string, fields?: LogFields): void => write('error', msg, fields),
}
