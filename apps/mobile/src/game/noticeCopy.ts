import type { Notice } from '../net/types'
import type { IconName } from '../ui/Icon'
import { colors } from '../ui/tokens'

export type NoticeCopy = {
  title: string
  detail?: string
  tone: string
  icon: IconName
}

const FLAG_TITLE: Record<string, string> = {
  location_off: 'Location is off',
  mock_location: 'Mock location detected',
  speed: 'Impossible speed',
  left_count_circle: 'Left the count circle',
  left_freeze_circle: 'Left the freeze circle',
  low_accuracy: 'Weak GPS accuracy',
}

/**
 * In-game copy. Deliberately short and situational: a player reads these for
 * under two seconds while moving. `null` means a dedicated surface handles it
 * (tag card, game-over card).
 */
export function formatNoticeText(notice: Notice): NoticeCopy | null {
  switch (notice.type) {
    case 'phase_change':
      if (notice.phase === 'hunt') {
        return {
          title: 'Denners released',
          detail: 'The hunt is on',
          tone: colors.coral,
          icon: 'target',
        }
      }
      if (notice.phase === 'headstart') {
        return {
          title: 'Headstart started',
          detail: 'Find a spot and lock it',
          tone: colors.cyan,
          icon: 'lock',
        }
      }
      return null
    case 'count_circle_left':
      return {
        title: `${notice.name} left the count circle`,
        detail: 'Countdown paused until they return',
        tone: colors.coral,
        icon: 'clock',
      }
    case 'count_circle_back':
      return {
        title: 'Countdown resumed',
        detail: 'The denner is back inside',
        tone: colors.cyan,
        icon: 'clock',
      }
    case 'hider_relocating':
      return {
        title: `${notice.name} is relocating`,
        detail: 'Their blob is off the map for now',
        tone: colors.coral,
        icon: 'swap',
      }
    case 'relocation_expired':
      return {
        title: `${notice.name} missed the window`,
        detail: 'Eliminated — no new spot locked',
        tone: colors.danger,
        icon: 'alert',
      }
    case 'tag_result':
      return notice.result === 'hit'
        ? {
            title: 'Tag landed',
            detail: 'The hider confirms or disputes',
            tone: colors.coral,
            icon: 'target',
          }
        : {
            title: 'Tag missed',
            detail: 'Cooldown before the next attempt',
            tone: colors.amber,
            icon: 'target',
          }
    case 'player_caught':
      return {
        title: `${notice.name} was caught`,
        detail: 'One fewer hider on the map',
        tone: colors.coral,
        icon: 'target',
      }
    case 'dispute':
      return {
        title: `${notice.byName} disputed a tag`,
        detail: `Target: ${notice.targetName} · tap to review`,
        tone: colors.amber,
        icon: 'alert',
      }
    case 'dispute_resolved':
      return {
        title: notice.upheld ? 'Disputed tag stands' : 'Disputed tag voided',
        detail: notice.auto ? 'No ruling in time' : 'Host decision',
        tone: notice.upheld ? colors.coral : colors.cyan,
        icon: 'target',
      }
    case 'flag':
      return {
        title: `${notice.name}: ${FLAG_TITLE[notice.kind] ?? 'fair-play flag'}`,
        detail: 'Visible to every player',
        tone: colors.amber,
        icon: 'alert',
      }
    case 'eliminated':
      return {
        title: 'Eliminated',
        detail: notice.reason.replace(/_/g, ' '),
        tone: colors.danger,
        icon: 'close',
      }
    case 'zone_next':
      return {
        title: 'Next zone announced',
        detail: 'Shown as a dashed circle',
        tone: colors.cyan,
        icon: 'layers',
      }
    case 'zone_shrink':
      return {
        title: 'The zone shrank',
        detail: 'Get inside the new circle',
        tone: colors.amber,
        icon: 'layers',
      }
    case 'zone_warning':
      return {
        title: 'Outside the zone',
        detail: 'Get back before the grace ends',
        tone: colors.danger,
        icon: 'alert',
      }
    case 'denner_near':
      return notice.level === 'circle'
        ? {
            title: 'Denner inside your hide circle',
            detail: 'Move quietly — they are very close',
            tone: colors.danger,
            icon: 'alert',
          }
        : {
            title: 'Denner near your blob',
            detail: 'Stay still if you can',
            tone: colors.amber,
            icon: 'eye',
          }
    case 'tracked_start':
      return {
        title: 'You are being tracked',
        detail: 'A denner compass is locked on you',
        tone: colors.cyan,
        icon: 'compass',
      }
    case 'tracked_end':
      return {
        title: 'No longer tracked',
        detail: 'The compass moved to another hider',
        tone: colors.ink,
        icon: 'compass',
      }
    case 'tagged':
    case 'game_over':
      return null
  }
}
