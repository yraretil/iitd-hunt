import * as Notifications from 'expo-notifications'

import { BRAND_COLOR } from '../constants/identity'
import type { Notice } from '../net/types'
import { ALERT_CHANNEL, CRITICAL_CHANNEL, ensureNotificationChannels } from './channels'

export type AlertSpec = {
  /** Stable so a newer alert of the same kind replaces the older one. */
  id: string
  title: string
  body: string
  critical?: boolean
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function reasonText(reason: string | null): string {
  if (!reason) return 'The server ended your game.'
  return reason.replace(/_/g, ' ')
}

/**
 * Maps one engine notice to the notification a backgrounded player should see.
 * Unknown or purely informational notices return null: the in-app UI already
 * covers them and a notification would be noise. SPEC §2.1.7/§3.2/§6.4.
 */
export function alertForNotice(notice: Notice): AlertSpec | null {
  switch (notice.type) {
    case 'denner_near': {
      if (notice.level === 'circle') {
        return {
          id: 'den-denner-circle',
          title: 'Denner inside your hide circle',
          body: 'Someone is right on top of you. Stay still, or move out carefully.',
          critical: true,
        }
      }
      return {
        id: 'den-denner-blob',
        title: 'A denner is near',
        body: 'Someone just entered your blob. Keep quiet.',
      }
    }
    case 'tracked_start':
      return {
        id: 'den-tracked',
        title: 'You are being tracked',
        body: "A denner's compass is pointing at you.",
      }
    case 'tracked_end':
      return {
        id: 'den-tracked',
        title: 'No longer tracked',
        body: 'The compass moved away from you.',
      }
    case 'tagged': {
      const by = text(notice.byName)
      return {
        id: 'den-tagged',
        title: by ? `Tagged by ${by}` : 'You were tagged',
        body: 'Open DEN to confirm or dispute before the timer runs out.',
      }
    }
    case 'zone_warning':
      return {
        id: 'den-zone',
        title: 'Get back in the zone',
        body: 'You are outside the play area. Move inside now.',
      }
    case 'game_over': {
      const winner = text(notice.winner)
      return {
        id: 'den-game-over',
        title:
          winner === 'aborted'
            ? 'Game over — aborted'
            : winner
              ? `Game over — ${winner} win`
              : 'Game over',
        body: 'Tap to see the result and the replay.',
      }
    }
    case 'eliminated':
      return {
        id: 'den-eliminated',
        title: 'You were eliminated',
        body: `${reasonText(text(notice.reason))}. You can watch the rest of the game.`,
      }
    default:
      return null
  }
}

export const BLACKOUT_ALERT: AlertSpec = {
  id: 'den-blackout',
  title: 'Blackout',
  body: 'Denners are blind. Move into the new zone and lock a spot before it ends.',
}

/**
 * Posts a local notification. Only called while the app is backgrounded: the
 * foreground path is the in-app banner/toast. The WebSocket is kept alive by
 * the location foreground service, so notices still arrive with the screen
 * off; this is a local notification, not a remote push.
 */
export async function presentAlert(spec: AlertSpec): Promise<void> {
  try {
    await ensureNotificationChannels()
    const permission = await Notifications.getPermissionsAsync()
    if (!permission.granted) return
    await Notifications.scheduleNotificationAsync({
      identifier: spec.id,
      content: {
        title: spec.title,
        body: spec.body,
        color: BRAND_COLOR,
        sound: true,
        priority: spec.critical
          ? Notifications.AndroidNotificationPriority.MAX
          : Notifications.AndroidNotificationPriority.HIGH,
        vibrate: spec.critical ? [0, 400, 120, 400, 120, 700] : [0, 250, 150, 250],
        threadIdentifier: 'den-game',
        data: { den: true },
      },
      // Channel-aware immediate trigger; Android 8+ vibrates and prioritises
      // through the channel itself.
      trigger: { channelId: spec.critical ? CRITICAL_CHANNEL : ALERT_CHANNEL },
    })
  } catch {
    // A notification failure must never break the game loop.
  }
}
