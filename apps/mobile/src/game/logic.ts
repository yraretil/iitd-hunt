import type { IconName } from '../ui/Icon'
import type { PlayerView } from '../net/types'
import { formatClock } from '../util/format'

export type PrimaryModel = {
  label: string
  detail: string
  icon: IconName
  tone: 'coral' | 'cyan' | 'ink'
  enabled: boolean
  kind: 'action' | 'status'
  progress?: number
  onIntent?: 'lock' | 'relocate' | 'tag' | 'decoy'
}

export function blackoutActive(view: PlayerView, now: number): boolean {
  return view.blackout !== null && view.blackout !== undefined && view.blackout.until > now
}

export function phaseTitle(view: PlayerView | null, now: number): string {
  if (!view) return 'SYNCING'
  if (view.phase === 'headstart') return 'HEADSTART'
  if (view.phase === 'hunt') return blackoutActive(view, now) ? 'BLACKOUT' : 'HUNT'
  if (view.phase === 'ended') return 'GAME OVER'
  return 'LOBBY'
}

export function phaseTimer(view: PlayerView | null, now: number): string {
  if (!view) return '--:--'
  if (view.phase === 'ended') return 'END'
  if (view.paused) return 'PAUSED'
  const target = view.phase === 'headstart' ? view.phaseEndsAt : view.endsAt
  if (!target) return '--:--'
  return formatClock(target - now)
}

/**
 * The single contextual action. Every branch is derived from the role-filtered
 * view only; nothing here assumes server state the client is not allowed to see.
 */
export function buildPrimary(
  view: PlayerView | null,
  now: number,
  blackoutLockSent: boolean,
): PrimaryModel {
  if (!view) {
    return {
      label: 'Connecting',
      detail: 'Waiting for the game',
      icon: 'radio',
      tone: 'ink',
      enabled: false,
      kind: 'status',
    }
  }
  const me = view.me
  if (view.phase === 'ended') {
    return {
      label: 'Game over',
      detail: 'Final result',
      icon: 'flag',
      tone: 'ink',
      enabled: false,
      kind: 'status',
    }
  }
  if (me.status === 'eliminated') {
    return {
      label: 'Eliminated',
      detail: 'You can still watch the hunt',
      icon: 'eye',
      tone: 'ink',
      enabled: false,
      kind: 'status',
    }
  }
  if (me.role === 'spectator') {
    return {
      label: 'Spectating',
      detail: 'Denner view · blobs only',
      icon: 'eye',
      tone: 'ink',
      enabled: false,
      kind: 'status',
    }
  }
  if (me.role === 'denner') {
    if (me.frozenUntil && me.frozenUntil > now) {
      return {
        label: 'Frozen',
        detail: `Freeze ends in ${formatClock(me.frozenUntil - now)}`,
        icon: 'clock',
        tone: 'coral',
        enabled: false,
        kind: 'status',
      }
    }
    if (view.phase === 'headstart') {
      return {
        label: 'Counting',
        detail: view.paused ? 'Countdown paused — return to the circle' : 'Stay inside the count circle',
        icon: 'clock',
        tone: 'coral',
        enabled: false,
        kind: 'status',
      }
    }
    const cooldown = me.tagCooldownUntil ? me.tagCooldownUntil - now : 0
    if (cooldown > 0) {
      const total = Math.max(5000, view.settings.tagMissCooldownSec * 1000)
      return {
        label: `Tag · ${Math.ceil(cooldown / 1000)}s`,
        detail: 'Cooldown after the last attempt',
        icon: 'target',
        tone: 'coral',
        enabled: false,
        kind: 'action',
        progress: Math.min(1, cooldown / total),
      }
    }
    return {
      label: 'Tag',
      detail: 'Catch a hider within reach',
      icon: 'target',
      tone: 'coral',
      enabled: true,
      kind: 'action',
      onIntent: 'tag',
    }
  }

  // Hider
  const blackout = blackoutActive(view, now)
  // Manhunt hiders never lock: no hide circles, relocations or blackout locks.
  if (view.settings.mode === 'manhunt') {
    return {
      label: 'Keep moving',
      detail:
        view.phase === 'headstart'
          ? 'Get away before the hunt starts'
          : blackout
            ? 'Denners are blind'
            : 'Stay ahead of the hunt',
      icon: 'navigation',
      tone: 'cyan',
      enabled: false,
      kind: 'status',
    }
  }
  if (blackout) {
    if (blackoutLockSent) {
      return {
        label: 'Spot locked',
        detail: 'You are hidden in the new zone',
        icon: 'lock',
        tone: 'cyan',
        enabled: false,
        kind: 'status',
      }
    }
    return {
      label: 'Lock new spot',
      detail: 'Move now — the blackout is closing',
      icon: 'lock',
      tone: 'cyan',
      enabled: true,
      kind: 'action',
      onIntent: 'lock',
    }
  }
  if (view.phase === 'headstart' || (me.protectedUntil && me.protectedUntil > now)) {
    if (me.lock) {
      return {
        label: 'Spot locked',
        detail: 'You can shift inside your circle',
        icon: 'lock',
        tone: 'cyan',
        enabled: false,
        kind: 'status',
      }
    }
    return {
      label: 'Lock spot',
      detail: 'Freeze your hiding circle here',
      icon: 'lock',
      tone: 'cyan',
      enabled: true,
      kind: 'action',
      onIntent: 'lock',
    }
  }
  if (me.relocatingUntil && me.relocatingUntil > now) {
    return {
      label: 'Lock new spot',
      detail: `Window ends in ${formatClock(me.relocatingUntil - now)}`,
      icon: 'lock',
      tone: 'cyan',
      enabled: true,
      kind: 'action',
      onIntent: 'lock',
    }
  }
  const relocations = me.relocationsLeft ?? 0
  if (view.phase === 'hunt' && view.settings.mode === 'hide_seek' && relocations > 0) {
    return {
      label: 'Relocate',
      detail: `${relocations} ${relocations === 1 ? 'move' : 'moves'} left · no denner nearby`,
      icon: 'swap',
      tone: 'cyan',
      enabled: true,
      kind: 'action',
      onIntent: 'relocate',
    }
  }
  return {
    label: 'Stay hidden',
    detail: relocations === 0 ? 'No moves left — hold your spot' : 'Hold your spot',
    icon: 'eye',
    tone: 'cyan',
    enabled: false,
    kind: 'status',
  }
}
