import { randomBytes } from 'node:crypto'
import type { IdGen, Rng } from '@den/shared'

/** Bytes drawn per refill. One 4 KiB block amortises the syscall cost. */
const POOL_BYTES = 4096

/**
 * CSPRNG-backed `Rng` for game-time randomness (blob fuzz, decoys, zone
 * schedule). It deliberately has no usable `state()`: nothing about the stream
 * can be reconstructed from a 32-bit seed, which is what closed C1.
 */
export function createCryptoRng(): Rng {
  let pool = randomBytes(POOL_BYTES)
  let offset = 0

  const nextUint32 = (): number => {
    if (offset + 4 > pool.length) {
      pool = randomBytes(POOL_BYTES)
      offset = 0
    }
    const value = pool.readUInt32BE(offset)
    offset += 4
    return value
  }

  const next = (): number => nextUint32() / 0x1_0000_0000

  return {
    next,
    int(minIncl: number, maxExcl: number): number {
      const span = Math.floor(maxExcl) - Math.ceil(minIncl)
      if (!Number.isFinite(span) || span <= 0) return Math.ceil(minIncl)
      // Rejection sampling keeps the distribution uniform for every span.
      const limit = Math.floor(0x1_0000_0000 / span) * span
      for (;;) {
        const value = nextUint32()
        if (value < limit) return Math.ceil(minIncl) + (value % span)
      }
    },
    state(): number {
      // A crypto stream cannot be resumed from 32 bits. The engine persists a
      // state only for seeded test RNGs; callers must not treat this as one.
      throw new Error('a crypto RNG has no resumable 32-bit state')
    },
  }
}

/** 128 bits of crypto randomness, hex encoded. */
export function createOpaqueIdGen(): IdGen {
  return () => randomBytes(16).toString('hex')
}
