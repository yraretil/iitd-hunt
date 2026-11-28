import type { Fix } from '@den/shared'
import type * as Location from 'expo-location'

/** Maps an expo-location reading onto the shared wire type. */
export function toFix(location: Location.LocationObject): Fix {
  const mocked = (location as unknown as { mocked?: boolean }).mocked
  return {
    lat: location.coords.latitude,
    lng: location.coords.longitude,
    accuracy: Math.max(0, location.coords.accuracy ?? 25),
    ts: location.timestamp,
    speed:
      location.coords.speed !== null && location.coords.speed !== undefined
        ? Math.max(0, location.coords.speed)
        : null,
    ...(typeof mocked === 'boolean' ? { mocked } : {}),
  }
}
