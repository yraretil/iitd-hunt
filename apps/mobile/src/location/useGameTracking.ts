import { useEffect, useMemo, useRef } from 'react'
import { AppState } from 'react-native'

import { useNetStore } from '../net/store'
import { EDGE_HOLD_MS, profileFor } from './profiles'
import { useLocationStore } from './store'
import {
  flushBufferedLocation,
  refreshGameTracking,
  startGameTracking,
  stopGameTracking,
  updateTrackingProfile,
} from './tracking'

/**
 * Owns location sharing for one game screen.
 *
 * Mount it once from the game route. It follows `useNetStore.view` itself:
 * sharing starts in headstart/hunt for hiders and denners, switches the
 * adaptive profile as the situation changes, reports lost permission or
 * disabled location services promptly (SPEC §6.4), and stops and wipes
 * game coordinates when the game ends or the screen unmounts.
 */
export function useGameTracking(): void {
  const view = useNetStore((s) => s.view)
  const status = useNetStore((s) => s.status)
  const fix = useLocationStore((s) => s.fix)
  const moving = useLocationStore((s) => s.moving)

  const phase = view?.phase ?? null
  const gameId = view?.gameId ?? null
  const role = view?.me.role ?? null
  const eliminated = view?.me.status === 'eliminated'
  const lastError = useNetStore((s) => s.lastError)
  const viewGone = view === null
  const sharing =
    (phase === 'headstart' || phase === 'hunt') &&
    (role === 'hider' || role === 'denner') &&
    !eliminated

  const edgeHoldUntil = useRef(0)
  const hadGame = useRef(false)

  const profile = useMemo(
    () =>
      profileFor({
        view,
        fix,
        moving,
        now: Date.now(),
        edgeHoldUntil: edgeHoldUntil.current,
      }),
    [view, fix, moving],
  )

  // Keep `high` for a short while after the last near-boundary fix, so a
  // boundary-hugging hider does not thrash the foreground service.
  useEffect(() => {
    if (profile.reason === 'near_edge') edgeHoldUntil.current = Date.now() + EDGE_HOLD_MS
  }, [profile.reason, profile.key])

  // Start/stop follows the game, not individual re-renders.
  useEffect(() => {
    if (!sharing || !gameId) {
      void stopGameTracking()
      return
    }
    void startGameTracking({ gameId, profile: profile.key })
    return () => {
      void stopGameTracking()
    }
    // `profile.key` is applied by the effect below; changing it must not tear
    // the stream down through this effect's cleanup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharing, gameId])

  // Adaptive profile changes are applied in place; the module restarts the
  // service only when the profile key really differs from the running one.
  useEffect(() => {
    if (sharing) void updateTrackingProfile(profile.key)
  }, [sharing, profile.key])

  // Socket came back: send the newest fix that was buffered while it was down.
  useEffect(() => {
    if (status === 'open') flushBufferedLocation()
  }, [status])

  // A kick closes the socket (4004) and removes the player server-side; a
  // superseded connection closes it too. Either way the stale game view must
  // not keep the GPS running.
  useEffect(() => {
    if (lastError?.code !== 'kicked') return
    void stopGameTracking().then(() => {
      useLocationStore.getState().clearGameLocation()
    })
  }, [lastError])

  useEffect(() => {
    if (status !== 'closed') return
    void stopGameTracking().then(() => {
      useLocationStore.getState().clearGameLocation()
    })
  }, [status])

  // Periodic recovery: retries a foreground-service start that Android refused
  // in the background, and flushes the buffer after a reconnect.
  useEffect(() => {
    if (!sharing) return
    const check = () => {
      void refreshGameTracking()
      flushBufferedLocation()
    }
    const timer = setInterval(check, 20_000)
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check()
    })
    return () => {
      clearInterval(timer)
      subscription.remove()
    }
  }, [sharing])

  // Anti-cheat signals (`location_lost`) are reported by the monitor inside
  // `tracking.ts`, which starts and stops with the stream itself. Keeping it
  // there means a legacy screen-level start cannot bypass it.

  // SPEC §9/§6.5: drop game coordinates when the game is over or the player
  // left the game screen. The replay reference (`view.gameId`) stays in the
  // net store; nothing here is needed for replay.
  useEffect(() => {
    if (!viewGone) hadGame.current = true
    const ended = phase === 'ended'
    if (!ended && !(viewGone && hadGame.current)) return
    hadGame.current = false
    void stopGameTracking().then(() => {
      useLocationStore.getState().clearGameLocation()
    })
  }, [viewGone, phase])
}
