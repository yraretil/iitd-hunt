import type { Circle } from '../geo'
import { headstartDeadline } from './lifecycle'
import { modeRulesFor } from './modes'
import { aliveHiderCount, newPlayer, playersInOrder } from './state'
import type {
  CompassReading,
  DisputeView,
  GameState,
  MeView,
  PlayerRowView,
  PlayerState,
  PlayerView,
} from './types'
import type { GameSettings } from '../settings'
import type { PlayerId } from '../protocol'

function cloneSettings(settings: GameSettings): GameSettings {
  return {
    ...settings,
    playArea:
      settings.playArea === null
        ? null
        : {
            center: {
              lat: settings.playArea.center.lat,
              lng: settings.playArea.center.lng,
            },
            radius: settings.playArea.radius,
          },
    compass: {
      ...settings.compass,
      thresholds: { ...settings.compass.thresholds },
    },
    shrink: { ...settings.shrink },
    lateJoin: { ...settings.lateJoin },
    antiCheat: { ...settings.antiCheat },
    ble: { ...settings.ble },
  }
}

function cloneReading(reading: CompassReading | undefined): CompassReading | null {
  return reading === undefined ? null : { ...reading }
}

function cloneCircle(circle: Circle): Circle {
  return {
    center: { lat: circle.center.lat, lng: circle.center.lng },
    radius: circle.radius,
  }
}

function meView(st: GameState, me: PlayerState, now: number): MeView {
  const view: MeView = {
    id: me.id,
    role: me.role,
    status: me.status,
    lock:
      me.role === 'hider' && me.lock !== null
        ? {
            center: { lat: me.lock.center.lat, lng: me.lock.center.lng },
            radius: me.lock.radius,
            blobId: me.lock.blobId,
          }
        : null,
  }
  if (me.role === 'hider') {
    view.relocationsLeft = me.relocationsLeft
    view.relocatingUntil =
      me.relocatingUntil !== null && me.relocatingUntil > now ? me.relocatingUntil : null
    view.decoysLeft = me.decoysLeft
    view.protectedUntil =
      me.protectedUntil !== null && me.protectedUntil > now ? me.protectedUntil : null
    view.outsideWarningUntil =
      me.outsideWarningUntil !== null && me.outsideWarningUntil > now
        ? me.outsideWarningUntil
        : null
    view.pendingTag =
      me.pendingTag === null
        ? null
        : {
            tagId: me.pendingTag.tagId,
            byName: st.players.get(me.pendingTag.by)?.name ?? '',
            autoConfirmAt: me.pendingTag.autoConfirmAt,
          }
  }
  if (me.role === 'denner') {
    view.tagCooldownUntil =
      me.tagCooldownUntil !== null && me.tagCooldownUntil > now
        ? me.tagCooldownUntil
        : null
    view.frozenUntil =
      me.frozenUntil !== null && me.frozenUntil > now ? me.frozenUntil : null
  }
  return view
}

function playerRows(st: GameState): PlayerRowView[] {
  return playersInOrder(st).map((p) => ({
    id: p.id,
    name: p.name,
    role: p.role,
    status: p.status,
    isHost: p.id === st.hostId,
    connected: p.connected,
    flags: Array.from(p.flags, ([kind, since]) => ({ kind, since })),
  }))
}

function dennerPositions(st: GameState): Array<{ id: PlayerId; pos: { lat: number; lng: number } }> {
  const rows: Array<{ id: PlayerId; pos: { lat: number; lng: number } }> = []
  for (const p of playersInOrder(st)) {
    if (p.role !== 'denner' || p.status === 'eliminated' || p.lastFix === null) continue
    rows.push({ id: p.id, pos: { lat: p.lastFix.lat, lng: p.lastFix.lng } })
  }
  return rows
}

/** Open disputed tags, for the host's persistent control panel. */
function disputeRows(st: GameState): DisputeView[] {
  const rows: DisputeView[] = []
  for (const record of st.tags.values()) {
    if (record.status !== 'disputed') continue
    rows.push({
      tagId: record.id,
      byName: st.players.get(record.dennerId)?.name ?? '',
      targetName: st.players.get(record.hiderId)?.name ?? '',
      resolveAt: record.disputeResolveAt ?? record.at,
    })
  }
  rows.sort((a, b) => a.resolveAt - b.resolveAt)
  return rows
}

/**
 * Builds the only client-visible snapshot. Every field is either an explicitly
 * whitelisted public value or built for this viewer only; internal player
 * objects, locks of other hiders and real hider positions never reach it.
 */
export function project(st: GameState, viewer: PlayerId, now: number): PlayerView {
  const stored = st.players.get(viewer)
  const me = stored ?? (() => {
    const p = newPlayer(viewer, '', now, 'spectator')
    p.status = 'eliminated'
    return p
  })()

  const isDennerView = me.role === 'denner' || me.role === 'spectator'
  const phase = st.phase
  const phaseEndsAt =
    phase === 'headstart'
      ? headstartDeadline(st, now)
      : phase === 'hunt'
        ? st.endsAt
        : null

  const countCircles: Array<{ dennerId: PlayerId; circle: Circle; anchored: boolean }> = []
  const freezeCircles: Array<{ dennerId: PlayerId; circle: Circle; until: number }> = []
  if (phase === 'headstart') {
    for (const p of playersInOrder(st)) {
      if (p.role === 'denner' && p.status !== 'eliminated' && p.countCircle !== null) {
        countCircles.push({
          dennerId: p.id,
          circle: cloneCircle(p.countCircle),
          anchored: p.countCircleAnchored,
        })
      }
    }
  }
  if (st.blackout !== null && !st.blackout.freezeEnded && st.blackout.freezeUntil > now) {
    for (const p of playersInOrder(st)) {
      if (p.role === 'denner' && p.freezeCircle !== null) {
        freezeCircles.push({
          dennerId: p.id,
          circle: cloneCircle(p.freezeCircle),
          until: st.blackout.freezeUntil,
        })
      }
    }
  }

  const view: PlayerView = {
    gameId: st.id,
    phase,
    now,
    endsAt: phase === 'lobby' ? null : st.endsAt,
    phaseEndsAt,
    paused: phase === 'headstart' && st.paused,
    me: meView(st, me, now),
    players: playerRows(st),
    zone: st.zone === null ? null : cloneCircle(st.zone),
    nextZone:
      st.announcedNextZone === null
        ? null
        : {
            circle: cloneCircle(st.announcedNextZone.circle),
            at: st.announcedNextZone.at,
          },
    countCircles,
    freezeCircles,
    blackout: st.blackout === null ? null : { until: st.blackout.until },
    hidersLeft: aliveHiderCount(st),
    settings: cloneSettings(st.settings),
  }

  if (viewer === st.hostId) view.disputes = disputeRows(st)

  if (isDennerView) {
    const blobs: Array<{ id: string; circle: Circle }> = []
    if (phase === 'hunt' && st.blackout === null) {
      // Publish in opaque-id order, never insertion order: real blobs were
      // historically appended before decoys, which made the trailing entries
      // identifiable with `hidersLeft` (H3).
      const published = [...st.publishedBlobs.values()].sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      )
      for (const blob of published) {
        blobs.push({ id: blob.id, circle: cloneCircle(blob.circle) })
      }
    }
    view.blobs = blobs
    view.compass =
      me.role === 'denner' ? cloneReading(st.publishedCompass.get(me.id)) : null
    if (phase !== 'lobby') view.denners = dennerPositions(st)
  } else if (me.role === 'hider') {
    view.tracked = cloneReading(st.publishedTracked.get(me.id))
    if (phase === 'hunt' && st.blackout !== null) {
      view.denners = dennerPositions(st)
    }
  }

  const extras = modeRulesFor(st.mode).projectExtras(st, me, now)
  return { ...view, ...extras }
}
