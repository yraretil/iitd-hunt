import { emit, emitAll, logEvent } from './notices'
import { aliveHiderCount } from './state'
import type { GameState, GameWinner, Output } from './types'

/**
 * Ends a game once and emits the public `game_over` notice. Any unresolved
 * pending tag is void: a hider who survived to the final whistle is alive.
 */
export function endGame(
  st: GameState,
  now: number,
  winner: GameWinner,
  out: Output,
): void {
  if (st.phase === 'ended') return
  st.phase = 'ended'
  st.endedAt = now
  st.winner = winner
  st.paused = false
  st.pauseStartedAt = null
  st.blackout = null
  st.announcedNextZone = null

  for (const playerId of st.publishedTracked.keys()) {
    emit(out, [playerId], { type: 'tracked_end' })
  }
  st.publishedBlobs.clear()
  st.publishedCompass.clear()
  st.compassTargets.clear()
  st.publishedTracked.clear()

  // A hider who survived to the final whistle is alive: no unresolved tag
  // (pending or disputed) carries over into the result.
  for (const record of st.tags.values()) {
    if (record.status === 'pending' || record.status === 'disputed') record.status = 'void'
  }
  for (const p of st.players.values()) {
    if (p.pendingTag !== null) {
      p.pendingTag = null
      if (p.status === 'pending_tag') p.status = 'active'
    }
    p.relocatingUntil = null
    p.frozenUntil = null
    p.freezeCircle = null
    p.countCircle = null
    p.countCircleAccuracy = null
    p.countCircleAnchored = false
    p.outsideWarningUntil = null
  }

  emitAll(out, { type: 'game_over', winner })
  logEvent(out, now, 'game_over', undefined, { winner })
}

/** Ends the game if every hider is out, or the clock has run out. */
export function checkWin(st: GameState, now: number, out: Output): void {
  if (st.phase !== 'headstart' && st.phase !== 'hunt') return
  if (aliveHiderCount(st) === 0) {
    endGame(st, now, 'denners', out)
    return
  }
  // Every denner left the game: nobody is hunting, so the hiders win.
  const dennerLeft = [...st.players.values()].some(
    (p) => p.role === 'denner' && p.status !== 'eliminated',
  )
  if (!dennerLeft) {
    endGame(st, now, 'hiders', out)
    return
  }
  if (st.endsAt !== null && now >= st.endsAt) {
    endGame(st, now, 'hiders', out)
  }
}
