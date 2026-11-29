import * as Notifications from 'expo-notifications'

import { BRAND_COLOR } from '../constants/identity'

/**
 * Android channel setup.
 *
 * Alerts use `game` (high importance, short double buzz) and
 * `game-critical` (max importance, long repeating buzz) for a denner inside a
 * hider's hide circle. The ongoing location foreground-service notification is
 * created by expo-location itself; its native implementation uses a dedicated
 * LOW-importance, non-vibrating channel per task (on device:
 * `app.den.game:den-location-updates`) named after the app, with a launch
 * intent back into DEN. That is the "tracking" channel this feature needs.
 * Declaring a second unused channel would only add an empty row to Android's
 * notification settings.
 */
export const ALERT_CHANNEL = 'game'
export const CRITICAL_CHANNEL = 'game-critical'

let pending: Promise<void> | null = null

async function create(
  id: string,
  input: Notifications.NotificationChannelInput,
): Promise<void> {
  try {
    await Notifications.setNotificationChannelAsync(id, input)
  } catch {
    // Channel setup is best-effort; permission may still be grantable.
  }
}

export function ensureNotificationChannels(): Promise<void> {
  if (pending) return pending
  pending = Promise.all([
    create(ALERT_CHANNEL, {
      name: 'Game alerts',
      description: 'Proximity, zone, tag and game-over alerts while a game is running.',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
      lightColor: BRAND_COLOR,
      enableLights: true,
      enableVibrate: true,
      showBadge: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    }),
    create(CRITICAL_CHANNEL, {
      name: 'Proximity alarms',
      description: 'A denner is inside your hide circle.',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 400, 120, 400, 120, 700],
      lightColor: BRAND_COLOR,
      enableLights: true,
      enableVibrate: true,
      showBadge: false,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    }),
  ]).then(() => undefined)
  return pending
}
