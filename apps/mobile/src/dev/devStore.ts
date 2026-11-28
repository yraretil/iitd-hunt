import { create } from 'zustand'

type DevState = {
  gpsOverride: boolean
  setGpsOverride: (enabled: boolean) => void
}

/** UI state for dev-only tools. Never read outside a `DEV_TOOLING` guard. */
export const useDevStore = create<DevState>((set) => ({
  gpsOverride: false,
  setGpsOverride: (gpsOverride) => set({ gpsOverride }),
}))
