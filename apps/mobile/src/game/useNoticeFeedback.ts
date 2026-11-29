import { useEffect, useRef } from 'react'
import * as Haptics from 'expo-haptics'

import type { NoticeEntry } from '../net/types'

async function safe(run: () => Promise<void>) {
  try {
    await run()
  } catch {
    // A missing vibrator must never break a game action.
  }
}

/**
 * One haptic language for in-game events. Deliberately sparse: the compass
 * widget owns distance feedback, everything else fires once per notice.
 */
export function useNoticeFeedback(notices: NoticeEntry[], enabled: boolean) {
  const lastId = useRef<number | null>(null)

  useEffect(() => {
    const latest = notices[notices.length - 1]
    if (!latest) return
    if (lastId.current === null) {
      lastId.current = latest.id
      return
    }
    if (latest.id === lastId.current) return
    lastId.current = latest.id
    if (!enabled) return

    const notice = latest.notice
    switch (notice.type) {
      case 'denner_near':
        if (notice.level === 'circle') {
          void safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning))
        } else {
          void safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium))
        }
        break
      case 'tagged':
        void safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning))
        break
      case 'tag_result':
        void safe(() =>
          Haptics.notificationAsync(
            notice.result === 'hit'
              ? Haptics.NotificationFeedbackType.Success
              : Haptics.NotificationFeedbackType.Warning,
          ),
        )
        break
      case 'player_caught':
        void safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium))
        break
      case 'tracked_start':
        void safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium))
        break
      case 'zone_shrink':
        void safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning))
        break
      case 'zone_warning':
        void safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy))
        break
      case 'eliminated':
        void safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error))
        break
      case 'game_over':
        void safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
        break
      case 'flag':
        void safe(() => Haptics.selectionAsync())
        break
      default:
        break
    }
  }, [enabled, notices])
}
