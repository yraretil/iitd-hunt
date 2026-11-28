/** Distance band shown by the hot/cold compass. */
export type Band = 'freezing' | 'cold' | 'warm' | 'hot' | 'burning'

/** Band upper bounds in metres. Values at a bound belong to the colder band. */
export type BandThresholds = {
  burning: number
  hot: number
  warm: number
  cold: number
}

/** Default band upper bounds: burning < 30, hot < 75, warm < 150, cold < 300. */
export const DEFAULT_BAND_THRESHOLDS: BandThresholds = {
  burning: 30,
  hot: 75,
  warm: 150,
  cold: 300,
}

/** Quantises a distance into a band. Thresholds are exclusive upper bounds. */
export function bandFor(distanceM: number, t: BandThresholds): Band {
  if (distanceM < t.burning) return 'burning'
  if (distanceM < t.hot) return 'hot'
  if (distanceM < t.warm) return 'warm'
  if (distanceM < t.cold) return 'cold'
  return 'freezing'
}

/** Compass sector, clockwise from north: 0 = N, 1 = NE, ... 7 = NW. */
export type Sector = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7

/** Maps a bearing to one of eight 45-degree sectors, rounding at the midpoints. */
export function sectorFor(bearingDeg: number): Sector {
  const normalized = ((bearingDeg % 360) + 360) % 360
  const sector = Math.round(normalized / 45) % 8
  return sector as Sector
}
