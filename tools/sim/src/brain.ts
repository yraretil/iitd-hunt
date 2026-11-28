import {
  bearingDeg,
  circleContainsCircle,
  destination,
  distanceM,
  randomPointInDisc,
} from '@den/shared'
import type {
  Band,
  Circle,
  HostAction,
  Intent,
  LatLng,
  Notice,
  PlayerView,
  Rng,
} from '@den/shared'
import { nearestNode, reachableNodeIds } from './graph'
import type { GraphNode, WalkGraph } from './graph'
import type { Gait, Walker } from './walker'

/** What the brain wants the network runner to do on this decision. */
export interface BrainDecision {
  intents: Intent[]
  hostActions: HostAction[]
}

/** Construction options for {@link Brain}. */
export interface BrainOptions {
  walker: Walker
  graph: WalkGraph
  rng: Rng
  /** 0 = clumsy, 1 = sharp. Scales reaction speed and search quality. */
  skill: number
  /** 0 = passive, 1 = relentless. Scales sprinting, tagging and relocations. */
  aggression: number
}

const WALK_SPEED_MPS = 1.4
const RELOCATION_LEAD_MS = 12_000
const LOCK_RETRY_MS = 4_000
const NEAR_WINDOW_MS = 20_000
const DECOY_COOLDOWN_MS = 45_000
const RELOCATE_COOLDOWN_MS = 35_000

interface Goal {
  center: LatLng
  createdAt: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}


/**
 * Campus-aware bot policy. It reads only its own role-filtered `PlayerView`
 * plus notices addressed to it, and drives the local walker.
 */
export class Brain {
  readonly walker: Walker
  private readonly graph: WalkGraph
  private readonly rng: Rng
  private readonly skill: number
  private readonly aggression: number

  private phase: PlayerView['phase'] | null = null
  private hideGoal: Goal | null = null
  private blackoutGoal: Goal | null = null
  private relocateGoal: Goal | null = null
  private sweepGoal: Goal | null = null
  private huntGoal: Goal | null = null
  private lastPlanAt = 0
  private lastLockAt = -Infinity
  private lastRelocateAt = -Infinity
  private lastDecoyAt = -Infinity
  private lastTagAt = -Infinity
  private lastEscapeAt = -Infinity
  private hideRadius = 30
  private nearUntil = 0
  private answeredTagId: string | null = null
  private readonly pendingHostActions: HostAction[] = []

  constructor(options: BrainOptions) {
    this.walker = options.walker
    this.graph = options.graph
    this.rng = options.rng
    this.skill = clamp(options.skill, 0, 1)
    this.aggression = clamp(options.aggression, 0, 1)
  }

  /** Records a role-filtered notice for situational reactions. */
  handleNotice(notice: Notice): void {
    if (notice.type === 'denner_near') this.nearUntil = Date.now() + NEAR_WINDOW_MS
    if (notice.type === 'dispute') {
      this.pendingHostActions.push({
        kind: 'resolve_dispute',
        tagId: notice.tagId,
        upheld: this.rng.next() < 0.75,
      })
    }
  }

  /**
   * Decides the next actions for this second. Movement is applied to the
   * walker; intents and host actions are returned for the socket runner.
   */
  decide(view: PlayerView, now: number): BrainDecision {
    this.hideRadius = view.settings.hideRadius
    if (this.phase !== view.phase) {
      this.reset(view)
      this.phase = view.phase
    }
    if (view.phase === 'lobby' || view.phase === 'ended') {
      this.walker.stop()
      return this.finish(view, [])
    }
    if (view.me.status === 'eliminated' || view.me.role === 'spectator') {
      this.walker.stop()
      return this.finish(view, [])
    }

    const intents: Intent[] = []
    const pending = view.me.pendingTag
    if (pending) {
      if (this.answeredTagId !== pending.tagId) {
        this.answeredTagId = pending.tagId
        const accept = this.rng.next() > 0.03
        intents.push({ kind: 'tag_response', tagId: pending.tagId, accept })
      }
      this.walker.stop()
      return this.finish(view, intents)
    }
    this.answeredTagId = null

    if (view.me.role === 'hider') {
      intents.push(...this.decideHider(view, now))
    } else {
      intents.push(...this.decideDenner(view, now))
    }
    return this.finish(view, intents)
  }

  private finish(view: PlayerView, intents: Intent[]): BrainDecision {
    const isHost = view.players.some((player) => player.id === view.me.id && player.isHost)
    const hostActions = isHost ? this.pendingHostActions.splice(0) : []
    return { intents, hostActions }
  }

  private reset(view: PlayerView): void {
    this.hideGoal = null
    this.blackoutGoal = null
    this.relocateGoal = null
    this.sweepGoal = null
    this.huntGoal = null
    this.nearUntil = 0
    this.lastPlanAt = 0
    this.lastEscapeAt = 0
    this.lastRelocateAt = view.now - RELOCATE_COOLDOWN_MS - 1
    this.answeredTagId = null
    if (view.phase === 'headstart') this.lastLockAt = -Infinity
  }

  // ------------------------------------------------------------------ hider

  private decideHider(view: PlayerView, now: number): Intent[] {
    const settings = view.settings
    const zone = view.zone ?? settings.playArea
    if (zone === null) return []
    if (view.phase === 'headstart') return this.decideHeadstart(view, zone, now)
    if (view.blackout != null) return this.decideBlackout(view, zone, now)
    if (this.isRelocating(view, now)) return this.decideRelocating(view, zone, now)
    if (view.me.lock != null) return this.decideLocked(view, now)
    if (settings.mode === 'hide_seek') {
      if (view.me.protectedUntil != null) {
        return this.decideProtected(view, zone, now, view.me.protectedUntil)
      }
      this.walker.stop()
      return this.maybeLock(view, zone, now)
    }
    return this.decideManhunt(view, zone, now)
  }

  private decideProtected(
    view: PlayerView,
    zone: Circle,
    now: number,
    deadline: number,
  ): Intent[] {
    const settings = view.settings
    if (this.hideGoal === null) {
      const remainingSec = Math.max(5, (deadline - now) / 1000)
      const center = this.pickHideSpot(
        zone,
        this.walker.position,
        Math.min(60, remainingSec * 1.2),
        Math.min(300, remainingSec * 2.4),
      )
      if (center !== null) this.hideGoal = { center, createdAt: now }
    }
    const goal = this.hideGoal
    if (goal === null) return this.maybeLock(view, zone, now)
    const distance = distanceM(this.walker.position, goal.center)
    if (distance < 3 || deadline - now < RELOCATION_LEAD_MS) {
      this.walker.stop()
      return this.maybeLock(view, zone, now)
    }
    if (!this.walker.isMoving) this.moveTo(goal.center, 'walk')
    return []
  }

  private decideHeadstart(view: PlayerView, zone: Circle, now: number): Intent[] {
    const settings = view.settings
    if (view.me.lock != null) {
      this.hideGoal = null
      this.stayInside(view.me.lock)
      return []
    }
    if (this.hideGoal === null || now - this.hideGoal.createdAt > 150_000) {
      const endsAt = view.phaseEndsAt ?? now + settings.headstartSec * 1000
      const remainingSec = Math.max(5, (endsAt - now) / 1000)
      const maxDist = clamp(remainingSec * 1.05, 30, 400)
      const minDist = Math.min(100, maxDist * 0.6)
      const center = this.pickHideSpot(zone, this.walker.position, minDist, maxDist)
      if (center !== null) this.hideGoal = { center, createdAt: now }
    }
    const goal = this.hideGoal
    if (goal === null) {
      this.walker.stop()
      return this.maybeLock(view, zone, now)
    }
    const distance = distanceM(this.walker.position, goal.center)
    const endsAt = view.phaseEndsAt ?? now + settings.headstartSec * 1000
    const remaining = endsAt - now
    const walkEta = (distance / WALK_SPEED_MPS) * 1000
    if (remaining <= RELOCATION_LEAD_MS || distance < 3 || walkEta > remaining - 8_000) {
      this.walker.stop()
      return this.maybeLock(view, zone, now)
    }
    if (!this.walker.isMoving) {
      this.moveTo(goal.center, 'walk')
    }
    return []
  }

  private decideBlackout(view: PlayerView, zone: Circle, now: number): Intent[] {
    const settings = view.settings
    const lock = view.me.lock
    const lockInside =
      lock != null &&
      circleContainsCircle(zone, { center: lock.center, radius: settings.hideRadius })
    const denners = view.denners ?? []
    if (lockInside && lock != null) {
      this.blackoutGoal = null
      this.stayInside(lock)
      return []
    }
    if (this.blackoutGoal === null) {
      const target = this.pickHideSpot(zone, this.walker.position, 30, 250, denners)
      const fallback = this.pickInsideNode(zone)
      const center = target ?? fallback
      if (center !== null) this.blackoutGoal = { center, createdAt: now }
    }
    const goal = this.blackoutGoal
    const until = view.blackout?.until ?? now + 60_000
    if (goal === null) {
      this.walker.stop()
      return this.maybeLock(view, zone, now, true)
    }
    const distance = distanceM(this.walker.position, goal.center)
    if (distance < 3 || until - now < RELOCATION_LEAD_MS) {
      this.walker.stop()
      return this.maybeLock(view, zone, now, true)
    }
    if (!this.walker.isMoving) this.moveTo(goal.center, 'walk')
    return []
  }

  private decideLocked(view: PlayerView, now: number): Intent[] {
    if (view.me.lock != null) this.stayInside(view.me.lock)
    const intents: Intent[] = []
    const canRelocate =
      (view.me.relocationsLeft ?? 0) > 0 &&
      view.me.relocatingUntil == null &&
      now - this.lastRelocateAt > RELOCATE_COOLDOWN_MS
    const tracked = view.tracked != null
    const near = this.nearUntil > now
    const pressured = tracked || near
    const chance = 0.35 + this.aggression * 0.55
    if (canRelocate && tracked && !near && this.rng.next() < chance) {
      this.lastRelocateAt = now
      this.hideGoal = null
      this.relocateGoal = null
      intents.push({ kind: 'relocate' })
    } else if (
      canRelocate &&
      now - this.lastRelocateAt > 150_000 &&
      this.rng.next() < 0.06 + this.aggression * 0.08
    ) {
      this.lastRelocateAt = now
      this.hideGoal = null
      this.relocateGoal = null
      intents.push({ kind: 'relocate' })
    }
    if ((pressured || this.rng.next() < 0.02) && this.maybeDecoy(view, now)) {
      intents.push({ kind: 'decoy' })
    }
    return intents
  }

  private decideRelocating(view: PlayerView, zone: Circle, now: number): Intent[] {
    const settings = view.settings
    const until = view.me.relocatingUntil ?? now + settings.relocationWindowSec * 1000
    if (this.relocateGoal === null) {
      const center = this.pickHideSpot(zone, this.walker.position, 60, 350)
      if (center !== null) this.relocateGoal = { center, createdAt: now }
    }
    const goal = this.relocateGoal
    const remaining = until - now
    if (goal === null) {
      this.walker.stop()
      return this.maybeLock(view, zone, now)
    }
    const distance = distanceM(this.walker.position, goal.center)
    if (distance < 3 || remaining < RELOCATION_LEAD_MS) {
      this.walker.stop()
      return this.maybeLock(view, zone, now)
    }
    if (!this.walker.isMoving) this.moveTo(goal.center, 'walk')
    return []
  }

  private decideManhunt(view: PlayerView, zone: Circle, now: number): Intent[] {
    const intents: Intent[] = []
    const tracked = view.tracked
    const hot: readonly Band[] = ['burning', 'hot']
    const outside =
      distanceM(zone.center, this.walker.position) > Math.max(10, zone.radius - 15)

    if (
      tracked != null &&
      (hot.includes(tracked.band) || tracked.band === 'warm') &&
      now - this.lastEscapeAt > 6_000
    ) {
      this.lastEscapeAt = now
      const away = ((tracked.sector === undefined ? this.rng.next() * 360 : tracked.sector * 45) + 180) % 360
      const target = this.insideZone(destination(this.walker.position, away, 180), zone)
      this.moveTo(target, this.aggression > 0.35 ? 'sprint' : 'jog')
      this.lastPlanAt = now
    } else if (outside || (view.nextZone != null && view.nextZone.at - now < 45_000)) {
      const target = view.nextZone?.circle.center ?? zone.center
      this.moveTo(this.insideZone(target, zone), 'jog')
      this.lastPlanAt = now
    } else if (!this.walker.isMoving || now - this.lastPlanAt > 25_000) {
      this.lastPlanAt = now
      const target = this.pickRoamNode(zone, 80, 350)
      if (target !== null) {
        this.moveTo(target, this.aggression > 0.55 ? 'jog' : 'walk')
      } else {
        this.moveTo(zone.center, 'walk')
      }
    }
    if (tracked != null && this.maybeDecoy(view, now)) intents.push({ kind: 'decoy' })
    return intents
  }

  // ----------------------------------------------------------------- denner

  private decideDenner(view: PlayerView, now: number): Intent[] {
    const settings = view.settings
    if (view.phase === 'headstart') {
      const circle = view.countCircles.find((entry) => entry.dennerId === view.me.id)
      if (!circle) {
        this.walker.stop()
        return []
      }
      const distance = distanceM(this.walker.position, circle.circle.center)
      if (distance > circle.circle.radius - 2) {
        this.moveTo(circle.circle.center, 'walk')
      } else {
        this.walker.stop()
      }
      return []
    }

    const freeze = view.freezeCircles.find((entry) => entry.dennerId === view.me.id)
    if (freeze && freeze.until > now) {
      const distance = distanceM(this.walker.position, freeze.circle.center)
      if (distance > freeze.circle.radius - 2) this.moveTo(freeze.circle.center, 'walk')
      else this.walker.stop()
      return []
    }

    const zone = view.zone ?? settings.playArea
    if (view.blackout != null) {
      if (zone !== null && distanceM(this.walker.position, zone.center) > zone.radius - 20) {
        this.moveTo(zone.center, 'jog')
      } else {
        this.walker.stop()
      }
      return []
    }

    const intents: Intent[] = []
    const blobs = view.blobs ?? []
    if (blobs.length > 0) {
      const nearest = [...blobs].sort(
        (a, b) =>
          distanceM(this.walker.position, a.circle.center) -
          distanceM(this.walker.position, b.circle.center),
      )[0]
      if (nearest) {
        const distance = distanceM(this.walker.position, nearest.circle.center)
        if (distance > 20) {
          this.moveTo(nearest.circle.center, distance > 70 ? 'jog' : 'walk')
          this.sweepGoal = null
        } else {
          if (!this.walker.isMoving || this.sweepGoal === null) {
            const target = this.insideZone(
              randomPointInDisc(nearest.circle.center, nearest.circle.radius * 0.55, this.rng),
              zone,
            )
            this.sweepGoal = { center: target, createdAt: now }
            this.moveTo(target, 'walk')
          }
          if (this.sweepGoal !== null && distanceM(this.walker.position, this.sweepGoal.center) < 4) {
            this.sweepGoal = null
            this.walker.stop()
          }
          const plausible = distance < 10 + this.skill * 22
          intents.push(...this.tryTag(view, now, plausible, nearest.circle.center, 25 + this.skill * 15))
        }
      }
      return intents
    }

    const compass = view.compass
    if (compass != null) {
      const planAge = now - this.lastPlanAt
      if (planAge > 4_500 || !this.walker.isMoving) {
        this.lastPlanAt = now
        const reach = this.reachFor(compass.band)
        const bearing =
          compass.sector === undefined ? this.rng.next() * 360 : compass.sector * 45
        const target = this.insideZone(destination(this.walker.position, bearing, reach), zone)
        this.moveTo(target, compass.band === 'burning' ? 'sprint' : compass.band === 'hot' ? 'jog' : 'walk')
      }
      intents.push(
        ...this.tryTag(
          view,
          now,
          compass.band === 'burning' || (compass.band === 'hot' && this.skill > 0.7),
          this.walker.position,
          10,
        ),
      )
      return intents
    }

    if (zone !== null) {
      if (distanceM(this.walker.position, zone.center) > zone.radius - 20) {
        this.moveTo(zone.center, 'jog')
      } else if (!this.walker.isMoving || now - this.lastPlanAt > 20_000) {
        this.lastPlanAt = now
        const target = this.pickRoamNode(zone, 50, 250)
        if (target !== null) this.moveTo(target, 'walk')
      }
    }
    return intents
  }

  private reachFor(band: Band): number {
    if (band === 'burning') return 20
    if (band === 'hot') return 60
    if (band === 'warm') return 130
    if (band === 'cold') return 230
    return 320
  }

  private tryTag(
    view: PlayerView,
    now: number,
    plausible: boolean,
    origin: LatLng,
    radius: number,
  ): Intent[] {
    if (!plausible) return []
    if (view.me.tagCooldownUntil != null && view.me.tagCooldownUntil > now) return []
    if (view.me.frozenUntil != null && view.me.frozenUntil > now) return []
    if (now - this.lastTagAt < 5_500) return []
    if (distanceM(this.walker.position, origin) > radius) return []
    this.lastTagAt = now
    return [{ kind: 'tag' }]
  }

  // ---------------------------------------------------------------- helpers

  private maybeLock(
    view: PlayerView,
    zone: Circle,
    now: number,
    replaceExisting = false,
  ): Intent[] {
    if (view.me.lock != null && !replaceExisting) return []
    if (now - this.lastLockAt < LOCK_RETRY_MS) return []
    const settings = view.settings
    if (
      !circleContainsCircle(zone, {
        center: this.walker.position,
        radius: view.settings.hideRadius,
      })
    ) {
      this.moveTo(zone.center, 'walk')
      return []
    }
    this.lastLockAt = now
    this.hideGoal = null
    this.blackoutGoal = null
    this.relocateGoal = null
    return [{ kind: 'lock' }]
  }

  private maybeDecoy(view: PlayerView, now: number): boolean {
    if ((view.me.decoysLeft ?? 0) <= 0) return false
    if (now - this.lastDecoyAt < DECOY_COOLDOWN_MS) return false
    this.lastDecoyAt = now
    return true
  }

  private isRelocating(view: PlayerView, now: number): boolean {
    if (view.me.relocatingUntil != null && view.me.relocatingUntil > now) return true
    return now - this.lastRelocateAt < 4_000 && view.me.lock === null
  }

  private stayInside(circle: { center: LatLng; radius: number }): void {
    this.walker.setGait('walk')
    this.walker.stayWithin(circle)
  }

  private moveTo(target: LatLng, gait: Gait): void {
    if (distanceM(this.walker.position, target) < 2) {
      this.walker.stop()
      return
    }
    try {
      this.walker.goTo(target)
      this.walker.setGait(gait)
    } catch {
      this.walker.stop()
    }
  }

  private insideZone(point: LatLng, zone: Circle | null): LatLng {
    if (zone === null) return point
    if (distanceM(point, zone.center) <= zone.radius - 2) return point
    const bearing = bearingDeg(zone.center, point)
    return destination(zone.center, bearing, Math.max(0, zone.radius - 10))
  }

  private pickHideSpot(
    zone: Circle,
    from: LatLng,
    minDist: number,
    maxDist: number,
    avoid: readonly { pos: LatLng }[] = [],
  ): LatLng | null {
    const start = nearestNode(this.graph, from)
    const reachable = reachableNodeIds(this.graph, start.id)
    type Candidate = { node: GraphNode; score: number }
    const candidates: Candidate[] = []
    for (const node of this.graph.nodes) {
      if (!reachable.has(node.id)) continue
      if (
        !circleContainsCircle(zone, {
          center: node,
          radius: this.hideRadius,
        })
      ) {
        continue
      }
      const d = distanceM(from, node)
      if (d < minDist || d > maxDist) continue
      let score = this.rng.next() * 8
      if (node.name !== '') score += 14
      score += (this.graph.adjacency.get(node.id)?.length ?? 0) * 0.4
      const clearance = Math.max(0, zone.radius - distanceM(node, zone.center))
      score += Math.min(10, clearance / 40)
      for (const threat of avoid) score += Math.min(20, distanceM(threat.pos, node) / 15)
      candidates.push({ node, score })
    }
    if (candidates.length === 0) {
      if (maxDist < zone.radius) {
        return this.pickHideSpot(zone, from, 0, Math.max(maxDist, zone.radius), avoid)
      }
      return this.pickInsideNode(zone)
    }
    candidates.sort((a, b) => b.score - a.score)
    const top = Math.min(4, candidates.length)
    return candidates[this.rng.int(0, top)]?.node ?? null
  }

  private pickInsideNode(zone: Circle): LatLng | null {
    const reachable = reachableNodeIds(this.graph, nearestNode(this.graph, this.walker.position).id)
    const candidates = this.graph.nodes.filter(
      (node) => reachable.has(node.id) && distanceM(node, zone.center) <= zone.radius - 10,
    )
    if (candidates.length === 0) return zone.center
    return candidates[this.rng.int(0, candidates.length)] ?? null
  }

  private pickRoamNode(zone: Circle, minDist: number, maxDist: number): LatLng | null {
    const reachable = reachableNodeIds(this.graph, nearestNode(this.graph, this.walker.position).id)
    const candidates = this.graph.nodes.filter((node) => {
      if (!reachable.has(node.id)) return false
      const fromMe = distanceM(this.walker.position, node)
      return (
        fromMe >= minDist &&
        fromMe <= maxDist &&
        distanceM(node, zone.center) <= zone.radius - 10
      )
    })
    if (candidates.length === 0) return null
    return candidates[this.rng.int(0, candidates.length)] ?? null
  }
}
