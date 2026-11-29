import { useCallback, useEffect, useMemo, useState } from 'react'
import * as Location from 'expo-location'
import * as Notifications from 'expo-notifications'
import { Linking } from 'react-native'

import { ensureNotificationChannels } from '../notify/channels'
import { useLocationStore } from './store'

export type GamePermissionState = {
  foreground: boolean
  background: boolean
  notifications: boolean
  checked: boolean
}

const initial: GamePermissionState = {
  foreground: false,
  background: false,
  notifications: false,
  checked: false,
}

function samePermissions(a: GamePermissionState, b: GamePermissionState): boolean {
  return (
    a.foreground === b.foreground &&
    a.background === b.background &&
    a.notifications === b.notifications &&
    a.checked === b.checked
  )
}

/**
 * Kept under the old name because the root layout calls it on launch. Sets up
 * both alert channels (`game` and `game-critical`); the location foreground
 * service owns its own LOW-importance channel inside expo-location.
 */
export async function ensureNotificationChannel(): Promise<void> {
  await ensureNotificationChannels()
}

export async function readGamePermissions(): Promise<GamePermissionState> {
  const [fg, bg, notes] = await Promise.all([
    Location.getForegroundPermissionsAsync(),
    Location.getBackgroundPermissionsAsync(),
    Notifications.getPermissionsAsync(),
  ])
  return {
    foreground: fg.granted,
    background: bg.granted,
    notifications: notes.granted,
    checked: true,
  }
}

async function requestNotifications(): Promise<boolean> {
  await ensureNotificationChannel()
  const current = await Notifications.getPermissionsAsync()
  if (current.granted) return true
  const asked = await Notifications.requestPermissionsAsync()
  return asked.granted
}

/**
 * The only place OS permission dialogs are triggered. Foreground is asked
 * first, then background ("Allow all the time"), then notifications, so the
 * Android sequencing rules are respected.
 */
export async function requestGamePermissions(): Promise<GamePermissionState> {
  let foreground = false
  let background = false
  let notifications = false

  const fg = await Location.getForegroundPermissionsAsync()
  const fgResult = fg.granted ? fg : await Location.requestForegroundPermissionsAsync()
  foreground = fgResult.granted
  if (foreground) {
    try {
      const bg = await Location.getBackgroundPermissionsAsync()
      const bgResult = bg.granted ? bg : await Location.requestBackgroundPermissionsAsync()
      background = bgResult.granted
    } catch {
      background = false
    }
    notifications = await requestNotifications()
  }

  return { foreground, background, notifications, checked: true }
}

export function useGamePermissions() {
  const [state, setState] = useState<GamePermissionState>(initial)
  const storePermissions = useLocationStore((s) => s.setPermissions)
  const foreground = useLocationStore((s) => s.foreground)
  const background = useLocationStore((s) => s.background)
  const notifications = useLocationStore((s) => s.notifications)

  const refresh = useCallback(async () => {
    const next = await readGamePermissions()
    setState((previous) => (samePermissions(previous, next) ? previous : next))
    storePermissions({
      foreground: next.foreground ? 'granted' : 'denied',
      background: next.background ? 'granted' : 'denied',
      notifications: next.notifications ? 'granted' : 'denied',
    })
    return next
  }, [storePermissions])

  useEffect(() => {
    let cancelled = false
    void readGamePermissions().then((next) => {
      if (cancelled) return
      setState((previous) => (samePermissions(previous, next) ? previous : next))
      storePermissions({
        foreground: next.foreground ? 'granted' : 'denied',
        background: next.background ? 'granted' : 'denied',
        notifications: next.notifications ? 'granted' : 'denied',
      })
    })
    return () => {
      cancelled = true
    }
  }, [storePermissions])

  const requestForGame = useCallback(async () => {
    const next = await requestGamePermissions()
    setState((previous) => (samePermissions(previous, next) ? previous : next))
    storePermissions({
      foreground: next.foreground ? 'granted' : 'denied',
      background: next.background ? 'granted' : 'denied',
      notifications: next.notifications ? 'granted' : 'denied',
    })
    return next
  }, [storePermissions])

  const openSettings = useCallback(async () => {
    try {
      await Linking.openSettings()
    } catch {
      // Nothing else we can do.
    }
  }, [])

  return useMemo(
    () => ({
      state,
      foreground,
      background,
      notifications,
      refresh,
      requestForGame,
      openSettings,
    }),
    [state, foreground, background, notifications, refresh, requestForGame, openSettings],
  )
}
