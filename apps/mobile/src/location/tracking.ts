import { BRAND_COLOR } from '../constants/identity'
import * as Location from 'expo-location'
import * as TaskManager from 'expo-task-manager'
import { AppState } from 'react-native'

import { useNetStore } from '../net/store'
import { toFix } from './fix'
import { noteFixForMotion, resetMotion } from './motion'
import {
  BALANCED_PROFILE,
  HIGH_PROFILE,
  profileFor,
  type TrackingProfileKey,
} from './profiles'
import { useLocationStore } from './store'

export const LOCATION_TASK = 'den-location-updates'

/**
 * Background delivery model.
 *
 * The TaskManager stream owns the GPS hardware while a game runs and posts an
 * ongoing foreground-service notification. Android keeps the app process (and
 * therefore the single WebSocket in `src/net`) alive for as long as that
 * service runs, so task fixes are sent through the live socket even with the
 * screen off. That is the supported path: no second socket and no credentials
 * duplicated inside the task.
 *
 * If the socket is down (reconnect, or a JS reload that lost the connection),
 * the newest fix is kept in `useLocationStore.bufferedFix` and flushed when the
 * connection opens again or on the next fix. If an OEM kills the process the
 * buffered fix is lost with it; the server's own 30 s "no update" anti-cheat
 * timer (SPEC §6.4) then raises the visible location-off flag rather than the
 * client pretending to have data it does not.
 */

type StartOptions = {
  gameId: string
  profile: TrackingProfileKey
}

let desired: StartOptions | null = null
let applied: StartOptions | null = null
let watch: Location.LocationSubscription | null = null
let watchProfile: TrackingProfileKey | null = null
let taskActive = false
let taskProfile: TrackingProfileKey | null = null
let retryNotBefore = 0
let queue: Promise<void> = Promise.resolve()

// Anti-cheat monitor (SPEC §6.4). Lives beside the stream rather than in the
// screen so a legacy start/stop call cannot leave permission loss unreported.
let monitorTimer: ReturnType<typeof setInterval> | null = null
let monitorAppState: { remove: () => void } | null = null
let monitorBaselineBackground: boolean | null = null
let monitorLastSent: 'permission' | 'services_off' | null = null

function stopMonitor(): void {
  if (monitorTimer) {
    clearInterval(monitorTimer)
    monitorTimer = null
  }
  monitorAppState?.remove()
  monitorAppState = null
}

function startMonitor(): void {
  if (monitorTimer) return
  monitorBaselineBackground = null
  monitorLastSent = null

  const report = (reason: 'permission' | 'services_off') => {
    if (monitorLastSent === reason) return
    monitorLastSent = reason
    if (__DEV__) console.log('[den] location_lost', reason)
    useNetStore.getState().sendLocationLost(reason)
  }

  const check = async () => {
    if (!desired) return
    const [foreground, background, services] = await Promise.all([
      Location.getForegroundPermissionsAsync(),
      Location.getBackgroundPermissionsAsync(),
      Location.hasServicesEnabledAsync(),
    ])
    if (!desired) return
    if (!foreground.granted) {
      report('permission')
      return
    }
    if (!services) {
      report('services_off')
      return
    }
    if (monitorBaselineBackground === null) {
      monitorBaselineBackground = background.granted
    } else if (background.granted) {
      // Upgraded to "allow all the time" mid-game; remember so a later
      // revocation is reported.
      monitorBaselineBackground = true
    } else if (monitorBaselineBackground) {
      report('permission')
    }
    const current = useLocationStore.getState().fix
    if (monitorLastSent !== null && current && Date.now() - current.ts < 20_000) {
      monitorLastSent = null
    }
  }

  void check()
  monitorTimer = setInterval(() => void check(), 10_000)
  monitorAppState = AppState.addEventListener('change', (state) => {
    if (state === 'active') void check()
  })
}

function enqueue(work: () => Promise<void>): Promise<void> {
  const run = queue.then(work).catch((error: unknown) => {
    if (__DEV__) console.warn('[den] location reconcile failed', error)
  })
  queue = run
  return run
}

function optionsFor(key: TrackingProfileKey) {
  const profile = key === 'high' ? HIGH_PROFILE : BALANCED_PROFILE
  return {
    accuracy: profile.accuracy,
    timeInterval: profile.timeInterval,
    distanceInterval: profile.distanceInterval,
  }
}

function publish(location: Location.LocationObject): void {
  // The task can still be registered (stale registration, OEM restart) after
  // the game ended. `desired` is the in-memory authority for the live game.
  if (!desired) return
  const fix = toFix(location)
  const store = useLocationStore.getState()
  store.setFix(fix)
  noteFixForMotion(fix)
  const sent = useNetStore.getState().sendLocation(fix)
  if (sent) {
    if (useLocationStore.getState().bufferedFix !== null) store.setBufferedFix(null)
  } else {
    store.setBufferedFix(fix)
  }
  if (__DEV__) {
    logFix(sent)
  }
}

// Dev-only, at most one line per 30 s: proves the background stream and socket
// are alive with the screen off. Stripped from release bundles.
let lastFixLogAt = 0
function logFix(sent: boolean): void {
  const now = Date.now()
  if (now - lastFixLogAt < 30_000) return
  lastFixLogAt = now
  console.log('[den] fix', sent ? 'sent' : 'buffered')
}

TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    if (__DEV__) console.warn('[den] location task error', error.message)
    return
  }
  const payload = data as { locations?: Location.LocationObject[] } | undefined
  const last = payload?.locations?.[payload.locations.length - 1]
  if (last) publish(last)
})

async function stopWatch(): Promise<void> {
  watch?.remove()
  watch = null
  watchProfile = null
}

async function stopTask(): Promise<void> {
  taskActive = false
  taskProfile = null
  // Always ask the native task consumer to stop: after a JS reload or a React
  // error the TaskManager registration check can be out of sync with the
  // foreground service, and a skipped stop would leave the notification (and
  // GPS) running after the game. The call is harmless when nothing runs.
  try {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK)
  } catch {
    // Already stopped or the task manager was not ready; nothing to undo.
  }
}

async function startTask(profile: TrackingProfileKey): Promise<void> {
  const options: Location.LocationTaskOptions = {
    ...optionsFor(profile),
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    activityType: Location.ActivityType.Fitness,
    foregroundService: {
      notificationTitle: 'DEN · location shared while this game runs',
      notificationBody: 'Tap to return to the game. Sharing stops when the game ends.',
      notificationColor: BRAND_COLOR,
      // Swiping the app away must stop GPS with it. The 20 s refresh retry
      // restarts the service when the player returns to the foreground (M4).
      killServiceOnDestroy: true,
    },
  }
  await Location.startLocationUpdatesAsync(LOCATION_TASK, options)
}

async function ensureTask(profile: TrackingProfileKey): Promise<boolean> {
  let already = false
  try {
    already = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)
  } catch {
    already = false
  }
  if (already && taskActive && taskProfile === profile) return true

  const previous = taskProfile
  if (already) await stopTask()

  try {
    await startTask(profile)
    taskActive = true
    taskProfile = profile
    retryNotBefore = 0
    return true
  } catch (error) {
    taskActive = false
    taskProfile = null
    retryNotBefore = Date.now() + 30_000
    if (__DEV__) console.warn('[den] could not start background location', error)
    // A profile change restarts the service. Android can refuse a
    // foreground-service start issued while the app is in the background; put
    // the previous profile back so we keep tracking rather than going dark.
    if (previous !== null) {
      try {
        await startTask(previous)
        taskActive = true
        taskProfile = previous
        return true
      } catch {
        // Next foreground refresh will retry.
      }
    }
    return false
  }
}

async function ensureWatch(profile: TrackingProfileKey): Promise<boolean> {
  if (watch && watchProfile === profile) return true
  await stopWatch()
  try {
    watch = await Location.watchPositionAsync(optionsFor(profile), publish)
    watchProfile = profile
    return true
  } catch (error) {
    if (__DEV__) console.warn('[den] could not start foreground location watch', error)
    return false
  }
}

async function publishInitialFix(): Promise<void> {
  try {
    // A cold GPS start can take longer than the server's 30 s no-update
    // window, so seed the game with a recent real fix if the OS has one.
    // Never synthesise a position: if there is nothing, the stream's first
    // real update is used.
    const last = await Location.getLastKnownPositionAsync({ maxAge: 60_000 })
    if (last) publish(last)
  } catch {
    // No cached fix available.
  }
}

async function reconcile(): Promise<boolean> {
  const target = desired
  if (!target) {
    stopMonitor()
    await stopWatch()
    await stopTask()
    applied = null
    resetMotion()
    useLocationStore.getState().setTracking(false)
    useLocationStore.getState().setBufferedFix(null)
    return true
  }

  const foreground = await Location.getForegroundPermissionsAsync()
  if (!foreground.granted) {
    stopMonitor()
    await stopWatch()
    await stopTask()
    applied = null
    useLocationStore.getState().setTracking(false)
    return false
  }

  const background = await Location.getBackgroundPermissionsAsync()
  let running: boolean
  if (background.granted) {
    await stopWatch()
    running = await ensureTask(target.profile)
  } else {
    // No "allow all the time": keep a foreground watch so the map and the
    // server still get fixes while the app is open.
    await stopTask()
    running = await ensureWatch(target.profile)
  }
  useLocationStore.getState().setTracking(running)
  startMonitor()
  if (running && applied === null) void publishInitialFix()

  applied = desired
  return true
}

/**
 * Starts sharing for an active game. Foreground permission is required; the
 * background permission upgrades the stream to a foreground service that also
 * runs with the screen off. Safe to call repeatedly — only a transport or
 * profile change restarts the service.
 */
export function startGameTracking(options?: Partial<StartOptions>): Promise<boolean> {
  // The legacy screen-level call passes no profile; derive the current best
  // one so an unmounted hook cannot silently pin the stream to high accuracy.
  const fallbackProfile = profileFor({
    view: useNetStore.getState().view,
    fix: useLocationStore.getState().fix,
    moving: useLocationStore.getState().moving,
    now: Date.now(),
    edgeHoldUntil: 0,
  }).key
  desired = {
    gameId: options?.gameId ?? '',
    profile: options?.profile ?? fallbackProfile,
  }
  let permitted = false
  void enqueue(async () => {
    permitted = await reconcile()
  })
  return queue.then(() => permitted)
}

/** Applies a new adaptive profile only when it actually changed. */
export function updateTrackingProfile(profile: TrackingProfileKey): Promise<void> {
  if (!desired || desired.profile === profile) return Promise.resolve()
  desired = { ...desired, profile }
  if (Date.now() < retryNotBefore) return Promise.resolve()
  return enqueue(async () => {
    if (!desired) return
    if (Date.now() < retryNotBefore) return
    await reconcile()
  })
}

/** Retries a failed start (background-service restrictions) or a lost task. */
export function refreshGameTracking(): Promise<void> {
  if (!desired) return Promise.resolve()
  if (Date.now() < retryNotBefore) return Promise.resolve()
  return enqueue(async () => {
    if (!desired) return
    if (Date.now() < retryNotBefore) return
    await reconcile()
  })
}

/** Stops sharing immediately and drops any fix that was waiting for a socket. */
export function stopGameTracking(): Promise<void> {
  desired = null
  applied = null
  return enqueue(async () => {
    await reconcile()
  })
}

/**
 * Removes a task left registered by a previous process. Called when the app
 * lands on a screen with no active game; never touches a task owned by the
 * current session.
 */
export function cleanupStaleGameTracking(): Promise<void> {
  return enqueue(async () => {
    if (desired) return
    stopMonitor()
    // Unconditional stop: `hasStartedLocationUpdatesAsync` can report false
    // while the native foreground service from a previous JS context is still
    // running. Only the stop call can actually remove it.
    await stopTask()
    applied = null
    if (!desired) {
      useLocationStore.getState().setTracking(false)
      useLocationStore.getState().setBufferedFix(null)
    }
  })
}

/** Sends the newest buffered fix if the socket is back and it is still useful. */
export function flushBufferedLocation(): boolean {
  const store = useLocationStore.getState()
  const fix = store.bufferedFix
  if (!fix) return false
  if (Date.now() - fix.ts > 2 * 60_000) {
    store.setBufferedFix(null)
    return false
  }
  const sent = useNetStore.getState().sendLocation(fix)
  if (sent) store.setBufferedFix(null)
  return sent
}

/** True when this session owns an active stream (dev/status display only). */
export function isGameTrackingApplied(): boolean {
  return applied !== null
}
