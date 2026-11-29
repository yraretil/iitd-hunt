import { describe, expect, it } from 'vitest'
import {
  isLobbyDistanceBucket,
  LOBBY_DISTANCE_BUCKETS,
  lobbyDistanceBucket,
  lobbyDistanceBucketIndex,
} from '../src/lobbies'

describe('public-lobby distance buckets (H4)', () => {
  it('uses five coarse labels and no sub-kilometre resolution', () => {
    expect(LOBBY_DISTANCE_BUCKETS).toEqual([
      '<1 km',
      '1–2 km',
      '2–5 km',
      '5–10 km',
      '10–25 km',
    ])
    expect(lobbyDistanceBucket(0)).toBe('<1 km')
    expect(lobbyDistanceBucket(999)).toBe('<1 km')
    expect(lobbyDistanceBucket(1000)).toBe('1–2 km')
    expect(lobbyDistanceBucket(1999)).toBe('1–2 km')
    expect(lobbyDistanceBucket(2000)).toBe('2–5 km')
    expect(lobbyDistanceBucket(4999)).toBe('2–5 km')
    expect(lobbyDistanceBucket(5000)).toBe('5–10 km')
    expect(lobbyDistanceBucket(9999)).toBe('5–10 km')
    expect(lobbyDistanceBucket(10_000)).toBe('10–25 km')
    expect(lobbyDistanceBucket(24_999)).toBe('10–25 km')
    expect(lobbyDistanceBucket(Number.NaN)).toBe('<1 km')
  })

  it('cannot distinguish query points inside the same band', () => {
    // A trilateration oracle needs finer resolution than 1 km near the target.
    for (let metres = 0; metres < 900; metres += 10) {
      expect(lobbyDistanceBucket(metres)).toBe('<1 km')
    }
  })

  it('sorts nearest bucket first and validates wire values', () => {
    const shuffled = [...LOBBY_DISTANCE_BUCKETS].reverse()
    shuffled.sort((a, b) => lobbyDistanceBucketIndex(a) - lobbyDistanceBucketIndex(b))
    expect(shuffled).toEqual([...LOBBY_DISTANCE_BUCKETS])
    expect(isLobbyDistanceBucket('1–2 km')).toBe(true)
    expect(isLobbyDistanceBucket('1.2 km')).toBe(false)
    expect(isLobbyDistanceBucket(1.2)).toBe(false)
  })
})
