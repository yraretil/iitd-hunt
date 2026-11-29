import type { Fix } from '@den/shared'
import type * as Location from 'expo-location'

/**
 * Maps an expo-location reading onto the shared wire type.
 *
 * The Android mock-provider flag is reported by expo-location at the top level
 * (`mocked`) and, depending on the provider path, on the coordinates object as
 * well. Either is forwarded unchanged: the client never invents or hides this
 * signal (SPEC §6.4).
 */
export function toFix(location: Location.LocationObject): Fix {
  const coords = location.coords as Location.LocationObjectCoords & { mocked?: boolean }
  const mocked = location.mocked ?? coords.mocked
  return {
    lat: coords.latitude,
    lng: coords.longitude,
    accuracy: Math.max(0, coords.accuracy ?? 25),
    ts: location.timestamp,
    speed:
      coords.speed !== null && coords.speed !== undefined ? Math.max(0, coords.speed) : null,
    ...(typeof mocked === 'boolean' ? { mocked } : {}),
  }
}
