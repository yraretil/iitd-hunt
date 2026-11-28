import { advance } from './advance'
import { handleLocationLost } from './anticheat'
import { handleDecoy } from './decoys'
import { handleLocation } from './location'
import { addPlayer, removePlayer, removePlayerInternal, startGame } from './lifecycle'
import { emptyOutput, logEvent, reject } from './notices'
import { modeRulesFor } from './modes'
import { project } from './project'
import { handleTag, handleTagResponse, resolveDispute } from './tagging'
import { checkWin, endGame } from './win'
import type { HostAction, Intent } from '../protocol'
import type { EngineInput, GameState, Output } from './types'
import type { PlayerId } from '../protocol'

function handleIntent(
  st: GameState,
  playerId: PlayerId,
  intent: Intent,
  now: number,
  out: Output,
): void {
  const p = st.players.get(playerId)
  if (p === undefined) {
    reject(out, playerId, 'no_such_player')
    return
  }

  if (intent.kind === 'volunteer') {
    if (st.phase !== 'lobby') {
      reject(out, playerId, 'wrong_phase')
      return
    }
    p.volunteered = intent.value
    logEvent(out, now, 'volunteer', playerId, { value: intent.value })
    return
  }

  if (st.phase !== 'headstart' && st.phase !== 'hunt') {
    reject(out, playerId, 'wrong_phase')
    return
  }
  if (p.status === 'eliminated') {
    reject(out, playerId, 'wrong_role')
    return
  }

  switch (intent.kind) {
    case 'lock':
    case 'relocate': {
      const handled = modeRulesFor(st.mode).onIntent(st, p, intent, now, out)
      if (!handled) reject(out, playerId, 'not_allowed')
      break
    }
    case 'tag':
      handleTag(st, p, now, out)
      break
    case 'decoy':
      handleDecoy(st, p, now, out)
      break
    case 'tag_response':
      handleTagResponse(st, p, intent.tagId, intent.accept, now, out)
      break
  }
  checkWin(st, now, out)
}

function handleHost(
  st: GameState,
  playerId: PlayerId,
  action: HostAction,
  now: number,
  out: Output,
): void {
  if (playerId !== st.hostId) {
    reject(out, playerId, 'not_host')
    return
  }
  if (st.phase === 'lobby' && action.kind !== 'kick') {
    reject(out, playerId, 'wrong_phase')
    return
  }
  if (st.phase === 'ended') {
    reject(out, playerId, 'wrong_phase')
    return
  }

  switch (action.kind) {
    case 'end_game':
      endGame(st, now, 'aborted', out)
      break
    case 'kick':
      removePlayerInternal(st, action.target, now, out, true)
      break
    case 'resolve_dispute':
      resolveDispute(st, action.tagId, action.upheld, now, out)
      break
  }
}

/** Applies one server input at `now`. */
export function step(st: GameState, input: EngineInput, now: number): Output {
  const out = emptyOutput()
  const gameOverDue =
    (st.phase === 'headstart' || st.phase === 'hunt') &&
    st.endsAt !== null &&
    now >= st.endsAt

  if (input.type === 'location' && !gameOverDue) {
    handleLocation(st, input.playerId, input.fix, now, out)
    return out
  }

  advance(st, now, out, false)
  switch (input.type) {
    case 'location':
      handleLocation(st, input.playerId, input.fix, now, out)
      break
    case 'location_lost':
      handleLocationLost(st, input.playerId, input.reason, now, out)
      break
    case 'intent':
      handleIntent(st, input.playerId, input.intent, now, out)
      break
    case 'host':
      handleHost(st, input.playerId, input.action, now, out)
      break
  }
  return out
}

/** Runs the 1 Hz engine clock, including blob/compass publication. */
export function tick(st: GameState, now: number): Output {
  const out = emptyOutput()
  advance(st, now, out, true)
  return out
}

export { createGame } from './state'
export { addPlayer, removePlayer, startGame } from './lifecycle'
export { project } from './project'
export { hideSeekMode, manhuntMode, modeRulesFor } from './modes'

export * from './types'
