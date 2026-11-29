import { useCallback, useEffect, useRef, useState } from 'react'
import * as Location from 'expo-location'

import { toFix } from './fix'
import { useLocationStore } from './store'
import { cleanupStaleGameTracking } from './tracking'

/**
 * One low-power fix for the home map. Never starts continuous tracking; if the
 * foreground permission is absent the map simply stays on the fallback area.
 */
export function useDeviceLocation() {
  const setFix = useLocationStore((s) => s.setFix)
  const setPermissions = useLocationStore((s) => s.setPermissions)
  const fix = useLocationStore((s) => s.fix)
  const [busy, setBusy] = useState(false)
  const loaded = useRef(false)

  const load = useCallback(
    async (prompt: boolean) => {
      setBusy(true)
      try {
        let permission = await Location.getForegroundPermissionsAsync()
        if (!permission.granted && prompt) {
          permission = await Location.requestForegroundPermissionsAsync()
        }
        setPermissions({ foreground: permission.granted ? 'granted' : 'denied' })
        if (!permission.granted) return
        const last = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60 * 1000 })
        if (last) setFix(toFix(last))
        const current = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        })
        setFix(toFix(current))
      } catch {
        // Keep the last fix (or the fallback area).
      } finally {
        setBusy(false)
      }
    },
    [setFix, setPermissions],
  )

  useEffect(() => {
    if (loaded.current) return
    loaded.current = true
    // Landing on the home map with no game is the app-start cleanup point for
    // a location task left registered by a previous process (SPEC §6.5).
    void cleanupStaleGameTracking()
    void load(false)
  }, [load])

  return { fix, busy, locateMe: () => load(true) }
}
