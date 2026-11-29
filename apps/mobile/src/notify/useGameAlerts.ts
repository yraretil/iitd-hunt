import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'

import { useNetStore } from '../net/store'
import { BLACKOUT_ALERT, alertForNotice, presentAlert } from './alerts'
import { ensureNotificationChannels } from './channels'

/**
 * Local notifications for server notices while the app is not in the
 * foreground. The live WebSocket (kept alive by the location foreground
 * service) delivers notices with the screen off, so a local notification is
 * enough; no remote push is involved (see `.dev/notes/notifications.md`).
 *
 * Foreground notices stay in-app: `src/net/store` already raises the toast and
 * the game UI owns the banner. Mount once from the game route.
 */
export function useGameAlerts(): void {
  const lastNotice = useNetStore((s) => s.lastNotice)
  const blackoutUntil = useNetStore((s) => s.view?.blackout?.until ?? null)

  const seenNotice = useRef<unknown>(null)
  const previousBlackout = useRef<number | null>(null)

  useEffect(() => {
    void ensureNotificationChannels()
  }, [])

  useEffect(() => {
    if (!lastNotice || seenNotice.current === lastNotice) return
    seenNotice.current = lastNotice
    if (AppState.currentState === 'active') return
    const spec = alertForNotice(lastNotice)
    if (spec) void presentAlert(spec)
  }, [lastNotice])

  // The engine logs blackout starts as replay events rather than notices
  // (`zone.ts`), so the client derives the alert from the projected view.
  useEffect(() => {
    const previous = previousBlackout.current
    previousBlackout.current = blackoutUntil
    if (blackoutUntil === null || blackoutUntil === previous) return
    if (AppState.currentState === 'active') return
    void presentAlert(BLACKOUT_ALERT)
  }, [blackoutUntil])
}
