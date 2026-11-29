import { distanceM } from '../geo'
import { eliminate, stripInPlayResources } from './elimination'
import { emit, emitAll, logEvent, reject } from './notices'
import { isProtected, opaqueId, playersInOrder } from './state'
import { checkWin } from './win'
import type { GameState, Output, PlayerState, TagRecord } from './types'
import { MAX_TAG_ACCURACY_BONUS_M, TAG_HIT_COOLDOWN_MS } from './types'

/** Handles a denner's tag attempt (hit or miss, never a rejection for a miss). */
export function handleTag(
  st: GameState,
  player: PlayerState,
  now: number,
  out: Output,
): boolean {
  if (player.role !== 'denner' || player.status === 'eliminated') {
    reject(out, player.id, 'wrong_role')
    return true
  }
  if (st.phase !== 'hunt') {
    reject(out, player.id, 'wrong_phase')
    return true
  }
  if (player.frozenUntil !== null && player.frozenUntil > now) {
    reject(out, player.id, 'tag_frozen')
    return true
  }
  if (player.tagCooldownUntil !== null && player.tagCooldownUntil > now) {
    reject(out, player.id, 'tag_cooldown')
    return true
  }
  if (player.lastFix === null) {
    reject(out, player.id, 'no_location')
    return true
  }

  const dennerAcc = player.accuracy ?? player.lastFix.accuracy
  let best: PlayerState | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const hider of playersInOrder(st)) {
    if (hider.role !== 'hider' || hider.status !== 'active') continue
    if (hider.lastFix === null || isProtected(hider, now)) continue
    const hiderAcc = hider.accuracy ?? hider.lastFix.accuracy
    const reach =
      st.settings.tagRadius +
      Math.min(MAX_TAG_ACCURACY_BONUS_M, Math.hypot(dennerAcc, hiderAcc))
    const d = distanceM(player.lastFix, hider.lastFix)
    if (d <= reach && d < bestDistance) {
      best = hider
      bestDistance = d
    }
  }

  if (best === null) {
    player.tagCooldownUntil = now + st.settings.tagMissCooldownSec * 1000
    emit(out, [player.id], { type: 'tag_result', result: 'miss' })
    logEvent(out, now, 'tag_miss', player.id)
    return true
  }

  // A hider who is disputing an earlier tag is back in play. A second
  // physical tag is evidence, not a rules violation: the disputed tag stands
  // immediately instead of opening yet another pending record.
  const disputed = disputedTagFor(st, best.id)
  if (disputed !== null) {
    player.tagCooldownUntil = now + TAG_HIT_COOLDOWN_MS
    emit(out, [player.id], { type: 'tag_result', result: 'hit', tagId: disputed.id })
    announceDisputeResolved(st, disputed, true, false, out)
    logEvent(out, now, 'tag_reconfirm', player.id, {
      tagId: disputed.id,
      hiderId: best.id,
    })
    confirmTag(st, disputed, now, out)
    return true
  }

  const record: TagRecord = {
    id: opaqueId(st),
    dennerId: player.id,
    hiderId: best.id,
    at: now,
    autoConfirmAt: now + st.settings.tagConfirmSec * 1000,
    disputeResolveAt: null,
    status: 'pending',
    distanceM: bestDistance,
  }
  st.tags.set(record.id, record)
  best.pendingTag = {
    tagId: record.id,
    by: player.id,
    at: now,
    autoConfirmAt: record.autoConfirmAt,
    disputed: false,
  }
  best.status = 'pending_tag'
  player.tagCooldownUntil = now + TAG_HIT_COOLDOWN_MS

  emit(out, [best.id], {
    type: 'tagged',
    tagId: record.id,
    byName: player.name,
    autoConfirmAt: record.autoConfirmAt,
  })
  emit(out, [player.id], { type: 'tag_result', result: 'hit', tagId: record.id })
  logEvent(out, now, 'tag', player.id, {
    tagId: record.id,
    hiderId: best.id,
    distanceM: bestDistance,
    autoConfirmAt: record.autoConfirmAt,
  })
  return true
}

/** The open disputed tag for a hider, if any. */
function disputedTagFor(st: GameState, hiderId: string): TagRecord | null {
  for (const record of st.tags.values()) {
    if (record.hiderId === hiderId && record.status === 'disputed') return record
  }
  return null
}

function announceDisputeResolved(
  st: GameState,
  record: TagRecord,
  upheld: boolean,
  auto: boolean,
  out: Output,
): void {
  if (st.hostId === '') return
  emit(out, [st.hostId], {
    type: 'dispute_resolved',
    tagId: record.id,
    upheld,
    auto,
  })
}

/** Converts a pending tag into a catch or a zombie conversion. */
export function confirmTag(
  st: GameState,
  record: TagRecord,
  now: number,
  out: Output,
): void {
  if (record.status !== 'pending' && record.status !== 'disputed') return
  const hider = st.players.get(record.hiderId)
  if (hider === undefined || hider.role !== 'hider' || hider.status === 'eliminated') {
    record.status = 'void'
    return
  }
  record.status = 'confirmed'
  record.disputeResolveAt = null
  hider.pendingTag = null
  if (hider.status === 'pending_tag') hider.status = 'active'
  emitAll(out, { type: 'player_caught', name: hider.name })

  if (st.settings.zombie) {
    stripInPlayResources(st, hider, out)
    hider.role = 'denner'
    hider.status = 'active'
    hider.relocationsLeft = 0
    hider.decoysLeft = 0
    hider.tagCooldownUntil = null
    logEvent(out, now, 'tag_confirm', record.dennerId, {
      tagId: record.id,
      hiderId: hider.id,
      zombie: true,
    })
    logEvent(out, now, 'zombie', hider.id)
    checkWin(st, now, out)
    return
  }

  logEvent(out, now, 'tag_confirm', record.dennerId, {
    tagId: record.id,
    hiderId: hider.id,
    zombie: false,
  })
  eliminate(st, hider.id, 'tagged', now, out)
}

/** Processes a tagged hider's confirm/dispute choice. */
export function handleTagResponse(
  st: GameState,
  player: PlayerState,
  tagId: string,
  accept: boolean,
  now: number,
  out: Output,
): boolean {
  if (player.role !== 'hider' || player.pendingTag === null) {
    reject(out, player.id, 'no_such_tag')
    return true
  }
  const pending = player.pendingTag
  if (pending.tagId !== tagId) {
    reject(out, player.id, 'no_such_tag')
    return true
  }
  const record = st.tags.get(tagId)
  if (record === undefined || record.status !== 'pending') {
    reject(out, player.id, 'no_such_tag')
    return true
  }
  if (!accept) {
    record.status = 'disputed'
    record.disputeResolveAt = now + st.settings.tagDisputeSec * 1000
    pending.disputed = true
    // A dispute is a request for review, not immunity: the hider is playable
    // (and taggable) again immediately, while the host still rules on the tag.
    player.pendingTag = null
    if (player.status === 'pending_tag') player.status = 'active'
    if (st.hostId !== '') {
      emit(out, [st.hostId], {
        type: 'dispute',
        tagId,
        byName: st.players.get(record.dennerId)?.name ?? '',
        targetName: player.name,
      })
    }
    logEvent(out, now, 'tag_dispute', player.id, {
      tagId,
      resolveAt: record.disputeResolveAt,
    })
    return true
  }
  confirmTag(st, record, now, out)
  return true
}

/** Host decision on a disputed tag. */
export function resolveDispute(
  st: GameState,
  tagId: string,
  upheld: boolean,
  now: number,
  out: Output,
): boolean {
  const record = st.tags.get(tagId)
  if (record === undefined) {
    reject(out, st.hostId, 'no_such_tag')
    return true
  }
  if (record.status !== 'disputed') {
    reject(out, st.hostId, 'not_disputed')
    return true
  }
  // The host cannot clear a tag against themselves; they are an interested
  // party. That dispute always resolves by the timeout rule below.
  if (record.hiderId === st.hostId) {
    reject(out, st.hostId, 'host_cannot_resolve')
    return true
  }
  const hider = st.players.get(record.hiderId)
  if (upheld) {
    announceDisputeResolved(st, record, true, false, out)
    confirmTag(st, record, now, out)
    return true
  }

  record.status = 'rejected'
  record.disputeResolveAt = null
  if (hider !== undefined) {
    hider.pendingTag = null
    if (hider.status === 'pending_tag') hider.status = 'active'
  }
  announceDisputeResolved(st, record, false, false, out)
  emit(out, [record.dennerId], { type: 'tag_result', result: 'miss', tagId })
  logEvent(out, now, 'tag_reject', record.hiderId, { tagId })
  return true
}

/**
 * Auto-confirms unanswered tags and auto-upstands disputed tags whose host
 * window elapsed. A disputed tag never becomes permanent immunity: silence
 * from the host means the tag stands.
 */
export function autoConfirmTags(st: GameState, now: number, out: Output): void {
  const due: Array<{ record: TagRecord; at: number; auto: boolean }> = []
  for (const record of st.tags.values()) {
    if (record.status === 'pending' && record.autoConfirmAt <= now) {
      due.push({ record, at: record.autoConfirmAt, auto: false })
    } else if (
      record.status === 'disputed' &&
      record.disputeResolveAt !== null &&
      record.disputeResolveAt <= now
    ) {
      due.push({ record, at: record.disputeResolveAt, auto: true })
    }
  }
  due.sort((a, b) => a.at - b.at)
  for (const entry of due) {
    if (entry.auto) announceDisputeResolved(st, entry.record, true, true, out)
    confirmTag(st, entry.record, now, out)
    if (st.phase === 'ended') return
  }
}
