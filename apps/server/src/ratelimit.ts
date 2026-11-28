/**
 * Small token-bucket rate limiters.
 *
 * Buckets refill continuously at `ratePerSecond` and hold at most `burst`.
 * Time is injected so tests can reason about windows without sleeping.
 */
export class TokenBucket {
  private tokens: number
  private last: number

  constructor(
    private readonly ratePerSecond: number,
    private readonly burst: number,
    now = Date.now(),
  ) {
    this.tokens = burst
    this.last = now
  }

  /** Consumes one token if available. */
  take(now = Date.now()): boolean {
    const elapsedSec = Math.max(0, (now - this.last) / 1000)
    this.tokens = Math.min(this.burst, this.tokens + elapsedSec * this.ratePerSecond)
    this.last = now
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }

  get available(): number {
    return this.tokens
  }
}

type Entry = { bucket: TokenBucket; lastUsed: number }

/** A token bucket per key (device hash, IP, ...). */
export class KeyedRateLimiter {
  private readonly entries = new Map<string, Entry>()
  private readonly ratePerSecond: number
  private readonly burst: number

  constructor(
    attemptsPerMinute: number,
    private readonly maxKeys = 50_000,
  ) {
    if (attemptsPerMinute <= 0) throw new Error('attemptsPerMinute must be positive')
    this.ratePerSecond = attemptsPerMinute / 60
    this.burst = attemptsPerMinute
  }

  take(key: string, now = Date.now()): boolean {
    let entry = this.entries.get(key)
    if (!entry) {
      entry = { bucket: new TokenBucket(this.ratePerSecond, this.burst, now), lastUsed: now }
      this.entries.set(key, entry)
    }
    entry.lastUsed = now
    const allowed = entry.bucket.take(now)
    if (this.entries.size > this.maxKeys) this.prune()
    return allowed
  }

  private prune(): void {
    // Drop keys that have refilled to full burst: they carry no state worth
    // keeping. Fall back to oldest-first if that is not enough.
    for (const [key, entry] of this.entries) {
      if (entry.bucket.available >= this.burst - 0.001) this.entries.delete(key)
    }
    if (this.entries.size <= this.maxKeys) return
    const sorted = [...this.entries.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)
    const excess = this.entries.size - this.maxKeys
    for (let i = 0; i < excess; i++) {
      const key = sorted[i]?.[0]
      if (key) this.entries.delete(key)
    }
  }
}
