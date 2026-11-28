import { z } from 'zod'
import { MAX_ACCURACY_M } from './config'
import type { Rng } from './rng'

/** Mean Earth radius in metres. */
export const EARTH_RADIUS_M = 6_371_008.8

/** WGS84 coordinate in degrees. */
export type LatLng = { lat: number; lng: number }

/** Circle on the Earth's surface; radius in metres. */
export type Circle = { center: LatLng; radius: number }

/** Device location fix. `ts` is ms epoch; `accuracy` is metres. */
export type Fix = {
  lat: number
  lng: number
  accuracy: number
  ts: number
  speed?: number | null
  mocked?: boolean
}

const RAD_TO_DEG = 180 / Math.PI
const DEG_TO_RAD = Math.PI / 180

/** Tolerance used when testing circle containment, absorbing float error. */
const CONTAINMENT_EPS_M = 1e-6

/** Schema for a WGS84 coordinate, degrees. */
export const LatLngSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
})

/** Schema for a circle with a positive radius in metres. */
export const CircleSchema = z.object({
  center: LatLngSchema,
  radius: z.number().finite().positive(),
})

/** Schema for an inbound location fix. */
export const FixSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  accuracy: z.number().finite().min(0).max(10_000),
  ts: z.number().int().nonnegative(),
  speed: z.number().finite().min(0).max(100).nullable().optional(),
  mocked: z.boolean().optional(),
})

/** Great-circle distance in metres (haversine). */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD
  const dLng = (b.lng - a.lng) * DEG_TO_RAD
  const lat1 = a.lat * DEG_TO_RAD
  const lat2 = b.lat * DEG_TO_RAD
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Initial bearing from `from` to `to` in degrees, [0, 360), 0 = north, clockwise. */
export function bearingDeg(from: LatLng, to: LatLng): number {
  const lat1 = from.lat * DEG_TO_RAD
  const lat2 = to.lat * DEG_TO_RAD
  const dLng = (to.lng - from.lng) * DEG_TO_RAD
  const y = Math.sin(dLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng)
  return (Math.atan2(y, x) * RAD_TO_DEG + 360) % 360
}

/** Point reached by travelling `distM` metres from `from` on the given bearing. */
export function destination(from: LatLng, bearingDeg: number, distM: number): LatLng {
  const angular = distM / EARTH_RADIUS_M
  const bearing = bearingDeg * DEG_TO_RAD
  const lat1 = from.lat * DEG_TO_RAD
  const lng1 = from.lng * DEG_TO_RAD
  const sinLat2 = Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing)
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)))
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * sinLat2,
    )
  const lng = ((((lng2 * RAD_TO_DEG + 540) % 360) + 360) % 360) - 180
  return { lat: lat2 * RAD_TO_DEG, lng }
}

/**
 * Offsets a point by a local tangent-plane vector; x is east, y is north, metres.
 * Accurate for the short distances used by the game.
 */
export function offsetM(from: LatLng, dEastM: number, dNorthM: number): LatLng {
  const cosLat = Math.max(Math.abs(Math.cos(from.lat * DEG_TO_RAD)), 1e-9)
  return {
    lat: from.lat + (dNorthM / EARTH_RADIUS_M) * RAD_TO_DEG,
    lng: from.lng + (dEastM / (EARTH_RADIUS_M * cosLat)) * RAD_TO_DEG,
  }
}

/** Converts `p` to local metres relative to `origin`; x east, y north. */
export function toLocalM(origin: LatLng, p: LatLng): { x: number; y: number } {
  const cosLat = Math.max(Math.abs(Math.cos(origin.lat * DEG_TO_RAD)), 1e-9)
  return {
    x: (p.lng - origin.lng) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat,
    y: (p.lat - origin.lat) * DEG_TO_RAD * EARTH_RADIUS_M,
  }
}

/**
 * Uniform-by-area random point in an annulus around `center`. `minM` of 0 gives
 * a disc; with `minM > 0` the result is at least `minM` from the centre.
 */
export function randomPointInDisc(
  center: LatLng,
  radiusM: number,
  rng: Rng,
  minM = 0,
): LatLng {
  const outer = Math.max(0, radiusM)
  const inner = Math.min(Math.max(0, minM), outer)
  const r = Math.sqrt(inner * inner + rng.next() * (outer * outer - inner * inner))
  const theta = rng.next() * Math.PI * 2
  return offsetM(center, r * Math.sin(theta), r * Math.cos(theta))
}

/** True when `inner` lies entirely inside (or exactly on) `outer`. */
export function circleContainsCircle(outer: Circle, inner: Circle): boolean {
  return distanceM(outer.center, inner.center) + inner.radius <= outer.radius + CONTAINMENT_EPS_M
}

/** Accuracy-aware "definitely outside": distance - accuracy > radius. */
export function isDefinitelyOutside(p: LatLng, accuracyM: number, circle: Circle): boolean {
  return distanceM(p, circle.center) - accuracyM > circle.radius
}

/** Dwell tracker state: when the definitely-outside run started, if it is running. */
export type DwellState = { since: number | null }

/**
 * Advances the dwell tracker. A sample is "definitely outside" only when the
 * caller already accounted for accuracy. Samples with accuracy above
 * `maxAccuracyM` are ignored entirely (neither advance nor reset), and are never
 * reported as outside.
 */
export function updateDwell(
  st: DwellState,
  definitelyOutside: boolean,
  accuracyM: number,
  now: number,
  dwellMs: number,
  maxAccuracyM = MAX_ACCURACY_M,
): { state: DwellState; outside: boolean } {
  if (!Number.isFinite(accuracyM) || accuracyM > maxAccuracyM) {
    return { state: { since: st.since }, outside: false }
  }
  if (!definitelyOutside) return { state: { since: null }, outside: false }
  const since = st.since ?? now
  return { state: { since }, outside: now - since >= dwellMs }
}
