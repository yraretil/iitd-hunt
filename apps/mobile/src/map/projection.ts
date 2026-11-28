import type { LatLng } from '@den/shared'

export const TILE_SIZE = 256
export const MAX_LATITUDE = 85.05112878

export type MapViewport = {
  center: LatLng
  zoom: number
  width: number
  height: number
}

export type ProjectedPoint = { x: number; y: number }

export function clampLatitude(lat: number): number {
  return Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat))
}

export function worldSize(zoom: number): number {
  return TILE_SIZE * 2 ** zoom
}

export function latLngToWorld(point: LatLng, zoom: number): ProjectedPoint {
  const size = worldSize(zoom)
  const lat = (clampLatitude(point.lat) * Math.PI) / 180
  const sin = Math.sin(lat)
  return {
    x: ((point.lng + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  }
}

export function worldToLatLng(point: ProjectedPoint, zoom: number): LatLng {
  const size = worldSize(zoom)
  const lng = (point.x / size) * 360 - 180
  const n = Math.PI - (2 * Math.PI * point.y) / size
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
  return { lat, lng }
}

export function project(point: LatLng, viewport: MapViewport): ProjectedPoint {
  const center = latLngToWorld(viewport.center, viewport.zoom)
  const target = latLngToWorld(point, viewport.zoom)
  return {
    x: viewport.width / 2 + (target.x - center.x),
    y: viewport.height / 2 + (target.y - center.y),
  }
}

export function unproject(point: ProjectedPoint, viewport: MapViewport): LatLng {
  const center = latLngToWorld(viewport.center, viewport.zoom)
  return worldToLatLng(
    {
      x: center.x + point.x - viewport.width / 2,
      y: center.y + point.y - viewport.height / 2,
    },
    viewport.zoom,
  )
}

/** Ground resolution in metres per logical pixel (256 px tiles). */
export function metresPerPixel(lat: number, zoom: number): number {
  return (156_543.03392 * Math.cos((clampLatitude(lat) * Math.PI) / 180)) / 2 ** zoom
}

export function regionFromViewport(viewport: MapViewport) {
  const mpp = metresPerPixel(viewport.center.lat, viewport.zoom)
  const latDelta = (mpp * viewport.height) / 111_320
  const lngDelta =
    (mpp * viewport.width) / (111_320 * Math.max(0.2, Math.cos((viewport.center.lat * Math.PI) / 180)))
  return {
    latitude: viewport.center.lat,
    longitude: viewport.center.lng,
    latitudeDelta: Math.max(0.0004, latDelta),
    longitudeDelta: Math.max(0.0004, lngDelta),
  }
}

export function zoomFromRegion(latitudeDelta: number, height: number, lat: number): number {
  const mpp = (latitudeDelta * 111_320) / Math.max(1, height)
  return Math.log2((156_543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.max(0.01, mpp))
}

/** Zoom that makes a circle of `radius` metres occupy roughly `fill` of the height. */
export function zoomForRadius(lat: number, height: number, radius: number, fill = 0.5): number {
  const mpp = radius / Math.max(80, height * fill * 0.5)
  return Math.log2((156_543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.max(0.05, mpp))
}

/** Screen-space distance helper for the radius handle drag. */
export function screenDistance(a: ProjectedPoint, b: ProjectedPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}
