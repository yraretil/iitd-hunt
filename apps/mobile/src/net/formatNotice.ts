import type { Notice } from './types'

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function titleCase(value: string): string {
  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
}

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
    case 'tagged': {
      const by = str(notice.byName)
      return by ? `Tagged by ${by}. Confirm or dispute.` : 'You were tagged. Confirm or dispute.'
    }
    case 'tag_result': {
      const result = str(notice.result)
      if (result === 'hit') return 'Tag landed. Nice.'
      if (result === 'miss') return 'Tag missed — cooldown started.'
      return 'Tag result received.'
    }
    case 'player_caught': {
      const name = str(notice.name)
      return name ? `${name} was caught.` : 'A hider was caught.'
    }
    case 'count_circle_left': {
      const name = str(notice.name)
      return name
        ? `${name} left the count circle — countdown paused.`
        : 'Denner left the count circle — countdown paused.'
    }
    case 'count_circle_back':
      return 'Back in the count circle — countdown resumed.'
    case 'flag': {
      const name = str(notice.name) ?? 'A player'
      const kind = str(notice.kind)
      return `${name}: ${FLAG_TEXT[kind ?? ''] ?? titleCase(kind ?? 'flag').toLowerCase()}`
    }
    case 'relocation_expired':
      return 'Relocation window ended.'
    case 'eliminated': {
      const reason = str(notice.reason)
      return reason ? `Eliminated: ${reason.replace(/_/g, ' ')}.` : 'You were eliminated.'
    }
    case 'tracked_start':
      return 'You are being tracked by a denner.'
    case 'tracked_end':
      return 'No longer tracked.'
    case 'hider_relocating': {
      const name = str(notice.name)
      return name ? `${name} is relocating.` : 'A hider is relocating.'
    }
    case 'zone_next':
      return 'Next zone announced — it is shown on the map.'
    case 'zone_shrink':
      return 'The zone just shrank.'
    case 'zone_warning':
      return 'You are outside the zone. Get back in.'
    case 'denner_near': {
      const level = str(notice.level)
      return level === 'circle' ? 'A denner is inside your hide circle.' : 'A denner is near your blob.'
    }
    case 'blackout_start':
      return 'Blackout — denners are blind for a few minutes.'
    case 'blackout_end':
      return 'Blackout over.'
    case 'game_over': {
      const winner = str(notice.winner)
      return winner ? `Game over — ${winner}s win.` : 'Game over.'
    }
    case 'phase_change': {
      const phase = str(notice.phase)
      return phase ? `${titleCase(phase)} started.` : 'Phase changed.'
    }
    case 'dispute':
      return 'A tag was disputed. The host will decide.'
    default:
      return titleCase(notice.type)
  }
}
