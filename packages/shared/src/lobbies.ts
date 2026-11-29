/**
 * Public-lobby distance buckets.
 *
 * The browser must not turn into a home-location oracle (H4). Every lobby
 * reports a coarse band around its play-area centre, never a precise distance,
 * and the server adds a fixed per-lobby offset before bucketing.
 */
export const LOBBY_DISTANCE_BUCKETS = [
  '<1 km',
  '1–2 km',
  '2–5 km',
  '5–10 km',
  '10–25 km',
] as const

/** One coarse public-lobby distance label. */
export type LobbyDistanceBucket = (typeof LOBBY_DISTANCE_BUCKETS)[number]

/** Buckets a distance in metres; callers should hide anything beyond 25 km. */
export function lobbyDistanceBucket(metres: number): LobbyDistanceBucket {
  if (!Number.isFinite(metres) || metres < 1000) return '<1 km'
  if (metres < 2000) return '1–2 km'
  if (metres < 5000) return '2–5 km'
  if (metres < 10_000) return '5–10 km'
  return '10–25 km'
}

/** Sort order for the browser: nearest bucket first. */
export function lobbyDistanceBucketIndex(bucket: LobbyDistanceBucket): number {
  const index = LOBBY_DISTANCE_BUCKETS.indexOf(bucket)
  return index === -1 ? LOBBY_DISTANCE_BUCKETS.length - 1 : index
}

/** True when a value is one of the fixed labels (wire validation). */
export function isLobbyDistanceBucket(value: unknown): value is LobbyDistanceBucket {
  return (
    typeof value === 'string' &&
    (LOBBY_DISTANCE_BUCKETS as readonly string[]).includes(value)
  )
}
