/**
 * Turns an internal error into a short, client-safe description.
 *
 * Zod errors are common at this boundary (settings patches, protocol parsing)
 * and their default `message` is a JSON blob; extract the issue paths instead.
 * Never includes values from the message, only the schema path and rule text.
 */
export function describeError(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const issues = (err as { issues?: unknown }).issues
    if (Array.isArray(issues)) {
      const parts: string[] = []
      for (const issue of issues.slice(0, 3)) {
        if (typeof issue !== 'object' || issue === null) continue
        const record = issue as { path?: unknown; message?: unknown }
        const path = Array.isArray(record.path) ? record.path.join('.') : ''
        const message = typeof record.message === 'string' ? record.message : 'invalid value'
        parts.push(path ? `${path}: ${message}` : message)
      }
      if (parts.length > 0) return truncate(parts.join('; '))
    }
  }
  if (err instanceof Error) {
    const line = err.message.split('\n')[0] ?? err.message
    return truncate(line || fallback)
  }
  return fallback
}

function truncate(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}...` : text
}
