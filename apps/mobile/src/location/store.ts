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
  /** Last fix produced while the socket was down; flushed when it reconnects. */
  bufferedFix: Fix | null
  /** Movement estimate used by the adaptive GPS profile. */
  moving: boolean
  setFix: (fix: Fix | null) => void
  setDevFix: (fix: Fix | null) => void
  setPermissions: (next: Partial<Pick<LocationState, 'foreground' | 'background' | 'notifications'>>) => void
  setTracking: (tracking: boolean) => void
  setBufferedFix: (fix: Fix | null) => void
  setMoving: (moving: boolean) => void
  /** Drops every game-derived coordinate when a game ends or the player leaves. */
  clearGameLocation: () => void
}

export const useLocationStore = create<LocationState>((set) => ({
  fix: null,
  devFix: null,
  foreground: 'unknown',
  background: 'unknown',
  notifications: 'unknown',
  tracking: false,
  bufferedFix: null,
  moving: false,
  setFix: (fix) => set({ fix }),
  setDevFix: (devFix) => set({ devFix }),
  setPermissions: (next) => set(next),
  setTracking: (tracking) => set({ tracking }),
  setBufferedFix: (bufferedFix) => set({ bufferedFix }),
  setMoving: (moving) => set({ moving }),
  clearGameLocation: () =>
    set({ fix: null, devFix: null, bufferedFix: null, moving: false, tracking: false }),
}))

/** Dev override wins over the real GPS fix, everywhere. */
export function useEffectiveFix(): Fix | null {
  return useLocationStore((s) => s.devFix ?? s.fix)
}

export function useMapAnchor(): LatLng {
  const fix = useEffectiveFix()
  return fix ? { lat: fix.lat, lng: fix.lng } : FALLBACK_LOCATION
}
