import { describe, expect, it } from 'vitest'
import { createRng } from '../src/rng'
import {
  generateLobbyCode,
  isValidUsername,
  LOBBY_CODE_ALPHABET,
  LOBBY_CODE_LENGTH,
} from '../src/config'

const draw = (seed: number, n: number): number[] => {
  const rng = createRng(seed)
  return Array.from({ length: n }, () => rng.next())
}

describe('createRng', () => {
  it('is deterministic for the same seed', () => {
    expect(draw(1234, 32)).toEqual(draw(1234, 32))
  })

  it('produces a different sequence for a different seed', () => {
    expect(draw(1, 16)).not.toEqual(draw(2, 16))
  })

  it('returns floats in [0, 1)', () => {
    for (const value of draw(99, 20_000)) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }
  })

  it('is roughly uniform', () => {
    const values = draw(7, 20_000)
    const mean = values.reduce((a, b) => a + b, 0) / values.length
    expect(mean).toBeGreaterThan(0.49)
    expect(mean).toBeLessThan(0.51)
    const buckets = new Array<number>(10).fill(0)
    for (const value of values) {
      const index = Math.floor(value * 10)
      buckets[index] = (buckets[index] ?? 0) + 1
    }
    for (const count of buckets) {
      // 2000 expected per bucket; +/- 5 sigma is ~224.
      expect(Math.abs(count - 2000)).toBeLessThan(250)
    }
  })

  it('int() respects inclusive min and exclusive max', () => {
    const rng = createRng(5)
    const seen = new Set<number>()
    for (let i = 0; i < 10_000; i++) {
      const value = rng.int(3, 8)
      expect(Number.isInteger(value)).toBe(true)
      expect(value).toBeGreaterThanOrEqual(3)
      expect(value).toBeLessThan(8)
      seen.add(value)
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([3, 4, 5, 6, 7])
  })

  it('int() returns the minimum for an empty range', () => {
    const rng = createRng(5)
    expect(rng.int(4, 4)).toBe(4)
    expect(rng.int(4, 2)).toBe(4)
  })

  it('state() resumes the exact sequence', () => {
    const first = createRng(2024)
    const prefix = Array.from({ length: 8 }, () => first.next())
    const saved = first.state()
    const expected = Array.from({ length: 8 }, () => first.next())

    const resumed = createRng(saved)
    const actual = Array.from({ length: 8 }, () => resumed.next())
    expect(actual).toEqual(expected)
    expect(actual).not.toEqual(prefix)
  })
})

describe('generateLobbyCode', () => {
  it('uses only unambiguous characters', () => {
    expect(LOBBY_CODE_ALPHABET).not.toMatch(/[0O1IL]/)
    const codes = Array.from({ length: 500 }, (_, i) => generateLobbyCode(createRng(i)))
    for (const code of codes) {
      expect(code).toHaveLength(LOBBY_CODE_LENGTH)
      for (const ch of code) expect(LOBBY_CODE_ALPHABET).toContain(ch)
    }
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('is deterministic for a seed', () => {
    expect(generateLobbyCode(createRng(77))).toBe(generateLobbyCode(createRng(77)))
  })
})

describe('isValidUsername', () => {
  it('accepts the documented character set and lengths', () => {
    for (const name of ['abc', 'a'.repeat(16), 'Alice_99', 'two words', 'a.b-c', '  padded  ']) {
      expect(isValidUsername(name), name).toBe(true)
    }
  })

  it('rejects names that are too short, too long or use other characters', () => {
    for (const name of ['', 'ab', 'a'.repeat(17), 'emoji😀', 'semi;colon', 'tab\there']) {
      expect(isValidUsername(name), name).toBe(false)
    }
  })

  it('rejects blocked terms in plain and leetspeak forms', () => {
    for (const name of ['f4gg0t', 'N1GGER', 'sh1t', 'B1tch', 'f u c k']) {
      expect(isValidUsername(name), name).toBe(false)
    }
  })
})
