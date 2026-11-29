import type { Notice } from './types'

const FLAG_TEXT: Record<string, string> = {
  location_off: 'location is off',
  mock_location: 'mock location detected',
  speed: 'moving impossibly fast',
  left_count_circle: 'left the count circle',
  left_freeze_circle: 'left the freeze circle',
  low_accuracy: 'GPS accuracy is poor',
}

/** Turns an engine notice into one short, plain sentence for a toast/banner. */
export function noticeText(notice: Notice): string {
  switch (notice.type) {
    case 'tagged':
      return `Tagged by ${notice.byName}. Confirm or dispute.`
    case 'tag_result':
      return notice.result === 'hit' ? 'Tag landed. Nice.' : 'Tag missed — cooldown started.'
    case 'player_caught':
      return `${notice.name} was caught.`
    case 'count_circle_left':
      return `${notice.name} left the count circle — countdown paused.`
    case 'count_circle_back':
      return 'Back in the count circle — countdown resumed.'
    case 'flag':
      return `${notice.name}: ${FLAG_TEXT[notice.kind] ?? notice.kind.replace(/_/g, ' ')}`
    case 'relocation_expired':
      return `${notice.name}'s relocation window ended.`
    case 'eliminated':
      return notice.reason ? `Eliminated: ${notice.reason.replace(/_/g, ' ')}.` : 'You were eliminated.'
    case 'tracked_start':
      return 'You are being tracked by a denner.'
    case 'tracked_end':
      return 'No longer tracked.'
    case 'hider_relocating':
      return `${notice.name} is relocating.`
    case 'zone_next':
      return 'Next zone announced — it is shown on the map.'
    case 'zone_shrink':
      return 'The zone just shrank.'
    case 'zone_warning':
      return 'You are outside the zone. Get back in.'
    case 'denner_near':
      return notice.level === 'circle'
        ? 'A denner is inside your hide circle.'
        : 'A denner is near your blob.'
    case 'game_over':
      return notice.winner === 'aborted' ? 'Game ended.' : `Game over — ${notice.winner} win.`
    case 'phase_change':
      if (notice.phase === 'hunt') return 'Denners released. The hunt is on.'
      if (notice.phase === 'headstart') return 'Headstart started.'
      if (notice.phase === 'ended') return 'Game over.'
      return 'Back in the lobby.'
    case 'dispute':
      return `${notice.byName} disputed ${notice.targetName}'s tag.`
    case 'dispute_resolved':
      return notice.upheld
        ? notice.auto
          ? 'No host ruling — the disputed tag stands.'
          : 'You ruled: the tag stands.'
        : 'You ruled: the tag is void.'
  }
}
