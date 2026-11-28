import * as Location from 'expo-location'
import * as TaskManager from 'expo-task-manager'

import { useNetStore } from '../net/store'
import { toFix } from './fix'
import { useLocationStore } from './store'

export const LOCATION_TASK = 'den-location-updates'

let watch: Location.LocationSubscription | null = null
let taskActive = false

function publish(location: Location.LocationObject): void {
  const fix = toFix(location)
  useLocationStore.getState().setFix(fix)
  useNetStore.getState().sendLocation(fix)
}

TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  if (error) return
  const payload = data as { locations?: Location.LocationObject[] } | undefined
  const last = payload?.locations?.[payload.locations.length - 1]
  if (last) publish(last)
})

/**
 * Starts sharing only for an active game. Foreground watch covers the open app;
 * the TaskManager stream keeps the same socket fed while the screen is off.
 * Both stop together when the game ends.
 */
export async function startGameTracking(): Promise<boolean> {
  const permission = await Location.getForegroundPermissionsAsync()
  if (!permission.granted) return false

  useLocationStore.getState().setTracking(true)

  if (!watch) {
    watch = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        timeInterval: 3000,
        distanceInterval: 4,
      },
      publish,
    )
  }

  try {
    const background = await Location.getBackgroundPermissionsAsync()
    if (background.granted && !taskActive) {
      const already = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)
      if (!already) {
        await Location.startLocationUpdatesAsync(LOCATION_TASK, {
          accuracy: Location.Accuracy.High,
          timeInterval: 5000,
          distanceInterval: 5,
          pausesUpdatesAutomatically: false,
          showsBackgroundLocationIndicator: true,
          activityType: Location.ActivityType.Fitness,
          foregroundService: {
            notificationTitle: 'DEN game active',
            notificationBody: 'Your location is shared with players until the game ends.',
            notificationColor: '#F2654F',
          },
        })
      }
      taskActive = true
    }
  } catch {
    // Background updates are best-effort; foreground tracking still works.
  }

  return true
}

export async function stopGameTracking(): Promise<void> {
  useLocationStore.getState().setTracking(false)
  if (watch) {
    watch.remove()
    watch = null
  }
  if (taskActive) {
    taskActive = false
    try {
      const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)
      if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK)
    } catch {
      // Already stopped.
    }
  }
}
