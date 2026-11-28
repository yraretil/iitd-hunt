import type { Phase, Role } from '../net/types'

export function formatClock(msRemaining: number): string {
  const total = Math.max(0, Math.ceil(msRemaining / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function formatDistance(metres: number): string {
  if (!Number.isFinite(metres)) return '—'
  if (metres < 1000) return `${Math.round(metres)} m`
  return `${(metres / 1000).toFixed(metres < 10_000 ? 1 : 0)} km`
}

export function formatKm(km: number): string {
  if (!Number.isFinite(km)) return 'Distance unknown'
  if (km < 0.05) return 'Here'
  if (km < 1) return `${Math.round(km * 1000)} m away`
  return `${km.toFixed(1)} km away`
}

export function formatKmShort(km: number): string {
  if (!Number.isFinite(km)) return '—'
  if (km < 1) return `${Math.round(km * 1000)} m`
  return `${km.toFixed(1)} km`
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`
  const mins = seconds / 60
  if (mins < 60) return `${Number.isInteger(mins) ? mins : mins.toFixed(1)} min`
  const hours = Math.floor(mins / 60)
  const rest = Math.round(mins % 60)
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`
}

export function formatMinutes(seconds: number): string {
  return `${Math.round(seconds / 60)} min`
}

export function phaseLabel(phase: Phase): string {
  switch (phase) {
    case 'lobby':
      return 'Lobby'
    case 'headstart':
      return 'Headstart'
    case 'hunt':
      return 'Hunt'
    case 'ended':
      return 'Game over'
  }
}

export function roleLabel(role: Role): string {
  switch (role) {
    case 'denner':
      return 'Denner'
    case 'hider':
      return 'Hider'
    case 'spectator':
      return 'Spectator'
  }
}

export function modeLabel(mode: 'hide_seek' | 'manhunt'): string {
  return mode === 'hide_seek' ? 'Hide & seek' : 'Manhunt'
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function pluralise(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural
}

export function formatCountdown(endsAt: number | null, nowMs: number): string {
  if (endsAt === null) return '--:--'
  return formatClock(endsAt - nowMs)
}
