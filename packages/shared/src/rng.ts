/**
 * Source of opaque, unlinkable identifiers (blob, decoy, tag). The server
 * injects a CSPRNG-backed generator; the engine default derives ids from its
 * seeded RNG so tests stay deterministic.
 */
export type IdGen = () => string

/** Deterministic pseudo-random number generator. */
export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number
  /** Uniform integer in [minIncl, maxExcl). Returns minIncl for an empty range. */
  int(minIncl: number, maxExcl: number): number
  /** Opaque 32-bit state; `createRng(rng.state())` resumes the same sequence. */
  state(): number
}

/**
 * Creates a mulberry32 generator. The internal state is the supplied seed, so a
 * persisted `state()` value can be passed straight back into `createRng`.
 */
export function createRng(seed: number): Rng {
  let a = seed >>> 0
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int(minIncl: number, maxExcl: number): number {
      const span = Math.floor(maxExcl) - Math.ceil(minIncl)
      if (!Number.isFinite(span) || span <= 0) return Math.ceil(minIncl)
      return Math.ceil(minIncl) + Math.floor(next() * span)
    },
    state(): number {
      return a >>> 0
    },
  }
}
