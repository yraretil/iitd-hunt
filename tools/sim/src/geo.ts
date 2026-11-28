import type { Rng } from './rng'

/** Mean Earth radius in metres, matching `@den/shared/geo`. */
export const EARTH_RADIUS_M = 6_371_008.8

/** A WGS84 coordinate in degrees. */
export interface LatLng {
  lat: number
  lng: number
}

/** A circle on the ground; `radius` is in metres. */
export interface Circle {
  center: LatLng
  radius: number
}

const DEG = Math.PI / 180

/** Great-circle (haversine) distance between two coordinates, in metres. */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * DEG
  const dLng = (b.lng - a.lng) * DEG
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)))
}

/** Initial bearing from `from` to `to` in degrees, `[0, 360)`, 0 = north, clockwise. */
export function bearingDeg(from: LatLng, to: LatLng): number {
  const phi1 = from.lat * DEG
  const phi2 = to.lat * DEG
  const dLng = (to.lng - from.lng) * DEG
  const y = Math.sin(dLng) * Math.cos(phi2)
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLng)
  return (Math.atan2(y, x) / DEG + 360) % 360
}

/** Move `distM` metres from `from` along `bearingDeg`. */
export function destination(from: LatLng, bearingDeg: number, distM: number): LatLng {
  const delta = distM / EARTH_RADIUS_M
  const theta = bearingDeg * DEG
  const phi1 = from.lat * DEG
  const lambda1 = from.lng * DEG
  const sinPhi2 = Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta)
  const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)))
  const lambda2 =
    lambda1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
      Math.cos(delta) - Math.sin(phi1) * sinPhi2,
    )
  const lng = (((lambda2 / DEG + 540) % 360) + 360) % 360 - 180
  return { lat: phi2 / DEG, lng }
}

/** Offset a coordinate by east/north metres in a local tangent plane. */
export function offsetM(from: LatLng, dEastM: number, dNorthM: number): LatLng {
  const lat = from.lat + dNorthM / EARTH_RADIUS_M / DEG
  const midLat = ((from.lat + lat) / 2) * DEG
  const lng = from.lng + dEastM / (EARTH_RADIUS_M * Math.cos(midLat)) / DEG
  return { lat, lng }
}

/** Project `p` into a local east/north tangent plane centred on `origin`, in metres. */
export function toLocalM(origin: LatLng, p: LatLng): { x: number; y: number } {
  const dNorth = (p.lat - origin.lat) * DEG * EARTH_RADIUS_M
  const midLat = ((p.lat + origin.lat) / 2) * DEG
  const dEast = (p.lng - origin.lng) * DEG * EARTH_RADIUS_M * Math.cos(midLat)
  return { x: dEast, y: dNorth }
}

/**
 * Uniform point by area in the disc `center`/`radiusM`, or in the annulus when
 * `minM > 0`.
 */
export function randomPointInDisc(
  center: LatLng,
  radiusM: number,
  rng: Rng,
  minM = 0,
): LatLng {
  const maxR = Math.max(0, radiusM)
  const minR = Math.max(0, Math.min(minM, maxR))
  const r = Math.sqrt(rng.next() * (maxR * maxR - minR * minR) + minR * minR)
  const theta = rng.next() * Math.PI * 2
  return offsetM(center, Math.sin(theta) * r, Math.cos(theta) * r)
}
