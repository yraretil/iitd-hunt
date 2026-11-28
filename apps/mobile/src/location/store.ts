import type { Fix, LatLng } from '@den/shared'
import { create } from 'zustand'

/** IIT Delhi campus — used until the user grants location. */
export const FALLBACK_LOCATION: LatLng = { lat: 28.545, lng: 77.1926 }

type PermissionValue = 'unknown' | 'granted' | 'denied'

type LocationState = {
  fix: Fix | null
  devFix: Fix | null
  foreground: PermissionValue
  background: PermissionValue
  notifications: PermissionValue
  tracking: boolean
  setFix: (fix: Fix | null) => void
  setDevFix: (fix: Fix | null) => void
  setPermissions: (next: Partial<Pick<LocationState, 'foreground' | 'background' | 'notifications'>>) => void
  setTracking: (tracking: boolean) => void
}

export const useLocationStore = create<LocationState>((set) => ({
  fix: null,
  devFix: null,
  foreground: 'unknown',
  background: 'unknown',
  notifications: 'unknown',
  tracking: false,
  setFix: (fix) => set({ fix }),
  setDevFix: (devFix) => set({ devFix }),
  setPermissions: (next) => set(next),
  setTracking: (tracking) => set({ tracking }),
}))

/** Dev override wins over the real GPS fix, everywhere. */
export function useEffectiveFix(): Fix | null {
  return useLocationStore((s) => s.devFix ?? s.fix)
}

export function useMapAnchor(): LatLng {
  const fix = useEffectiveFix()
  return fix ? { lat: fix.lat, lng: fix.lng } : FALLBACK_LOCATION
}
