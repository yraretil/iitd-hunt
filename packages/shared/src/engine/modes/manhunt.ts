import { ensureManhuntBlob } from '../blobs'
import { reject } from '../notices'
import { playersInOrder } from '../state'
import type { GameModeRules } from '../types'

/** Manhunt: moving hiders, no locks or relocations, zone pressure from core. */
export const manhuntMode: GameModeRules = {
  id: 'manhunt',
  onStart(st, now) {
    for (const p of playersInOrder(st)) {
      if (p.role !== 'hider') continue
      p.relocationsLeft = 0
      p.decoysLeft = st.settings.decoys
      p.lock = null
      ensureManhuntBlob(st, p, now)
    }
  },
  onLocation() {
    return
  },
  onIntent(_st, player, intent, _now, out): boolean {
    if (intent.kind === 'lock') {
      reject(out, player.id, 'no_locks')
      return true
    }
    if (intent.kind === 'relocate') {
      reject(out, player.id, 'no_relocations')
      return true
    }
    return false
  },
  onTick() {
    return
  },
  projectExtras() {
    return {}
  },
}
