import type { LatLng } from '@den/shared'

/** react-native-maps spells coordinates out; the app keeps `{ lat, lng }`. */
export type NativeLatLng = { latitude: number; longitude: number }

export function toNative(point: LatLng): NativeLatLng {
  return { latitude: point.lat, longitude: point.lng }
}

export function fromNative(point: NativeLatLng): LatLng {
  return { lat: point.latitude, lng: point.longitude }
}

/**
 * Map shapes have no alpha prop, so per-layer opacity is folded into the
 * colour. Used for replay paths, which carry an opacity per role.
 */
export function withOpacity(color: string, opacity: number): string {
  if (opacity >= 1) return color
  const hex = color.startsWith('#') ? color.slice(1) : ''
  if (hex.length !== 6) return color
  const r = Number.parseInt(hex.slice(0, 2), 16)
  const g = Number.parseInt(hex.slice(2, 4), 16)
  const b = Number.parseInt(hex.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${opacity})`
}
