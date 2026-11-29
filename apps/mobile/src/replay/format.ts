import type { ReplayMarkerKind } from '@den/shared'

import { colors } from '../ui/tokens'

/** mm:ss for games under an hour, h:mm:ss above. */
export function formatTimecode(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/** Duration compactly, e.g. "12 min" or "45 min". */
export function formatReplayLength(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  return `${Math.max(1, minutes)} min`
}

/** Short local date/time without locale surprises on Android. */
export function formatGameDate(epoch: number): string {
  const date = new Date(epoch)
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ]
  const day = String(date.getDate()).padStart(2, '0')
  const month = months[date.getMonth()] ?? '---'
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${day} ${month} · ${hours}:${minutes}`
}

/** Date only, e.g. "29 Nov". */
export function formatGameDateShort(epoch: number): string {
  return formatGameDate(epoch).split(' · ')[0] ?? '—'
}

export function winnerLabel(winner: string | null): string {
  switch (winner) {
    case 'hiders':
      return 'Hiders won'
    case 'denners':
      return 'Denners won'
    case 'aborted':
      return 'Game ended early'
    default:
      return 'Replay'
  }
}

export function resultLabel(result: 'won' | 'lost' | 'aborted' | 'unknown'): string {
  switch (result) {
    case 'won':
      return 'Won'
    case 'lost':
      return 'Lost'
    case 'aborted':
      return 'Ended early'
    case 'unknown':
      return 'Played'
  }
}

export function modeName(mode: 'hide_seek' | 'manhunt'): string {
  return mode === 'hide_seek' ? 'Hide & seek' : 'Manhunt'
}

export function markerColor(kind: ReplayMarkerKind): string {
  switch (kind) {
    case 'tag':
      return colors.coral
    case 'elimination':
      return colors.danger
    case 'shrink':
      return colors.cyan
    case 'blackout':
      return colors.ink
    case 'flag':
      return colors.amber
  }
}

export const SPEEDS = [1, 2, 4, 8, 16, 32] as const
export type ReplaySpeed = (typeof SPEEDS)[number]

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
