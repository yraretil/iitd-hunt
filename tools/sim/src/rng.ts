/** Deterministic pseudo-random source used by the simulator. */
export interface Rng {
  /** Uniform sample in `[0, 1)`. */
  next(): number
  /** Uniform integer in `[minIncl, maxExcl)`. */
  int(minIncl: number, maxExcl: number): number
  /** Current 32-bit state, for snapshotting. */
  state(): number
}

/**
 * Create a seeded mulberry32 generator.
 *
 * The same seed always yields the same sequence. This mirrors `@den/shared/rng`
 * so the simulator can switch to the shared implementation without changing
 * call sites.
 */
export function createRng(seed: number): Rng {
  let a = seed >>> 0
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int(minIncl, maxExcl) {
      if (!(maxExcl > minIncl)) return minIncl
      return minIncl + Math.floor(next() * (maxExcl - minIncl))
    },
    state: () => a,
  }
}
