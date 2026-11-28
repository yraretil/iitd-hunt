import type { GameModeRules } from '../types'
import type { GameSettings } from '../../settings'
import { hideSeekMode } from './hideSeek'
import { manhuntMode } from './manhunt'

/** Returns the plug-in rules for a mode. */
export function modeRulesFor(mode: GameSettings['mode']): GameModeRules {
  return mode === 'hide_seek' ? hideSeekMode : manhuntMode
}

export { hideSeekMode, manhuntMode }
