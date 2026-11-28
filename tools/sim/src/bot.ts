import { distanceM } from './geo'
import type { Circle, LatLng } from './geo'
import type { Rng } from './rng'
import type { Walker } from './walker'

/** Role a simulated player is currently taking. */
export type BotRole = 'hider' | 'denner'

/** High-level movement personality for the local simulator. */
export type BotBehaviour = 'explorer' | 'camper' | 'runner'

/**
 * What a bot is allowed to know at a decision point.
 *
 * The local CLI leaves `threats` empty (hiders do not see denners); the
 * server-connected mode in phase 2 will build this from the player's
 * role-filtered `PlayerView`.
 */
export interface BotView {
  /** Milliseconds since the Unix epoch, simulator clock. */
  now: number
  role: BotRole
  /** Area the bot may roam. */
  roamCircle: Circle
  /** Threatening positions visible to this bot, if any. */
  threats: readonly LatLng[]
}

/** A simulated player: a walker plus a decision policy. */
export interface Bot {
  readonly id: string
  readonly role: BotRole
  readonly behaviour: BotBehaviour
  readonly walker: Walker
  /**
   * React to the current view. Called at 1 Hz by the local simulator and by the
   * server loop in phase 2.
   */
  decide(view: BotView, now: number): void
}

/** Construction options for {@link LocalBot}. */
export interface LocalBotOptions {
  id: string
  role: BotRole
  behaviour: BotBehaviour
  walker: Walker
  rng: Rng
}

/**
 * Autonomous brain used by the headless simulator. It wanders the graph, takes
 * rest stops, camps in small hide circles and flees visible threats. There is
 * no hidden game state: everything it knows arrives through {@link BotView}.
 */
export class LocalBot implements Bot {
  readonly id: string
  readonly role: BotRole
  readonly behaviour: BotBehaviour
  readonly walker: Walker

  private readonly rng: Rng
  private idleUntilMs = 0
  private hideUntilMs = 0
  private hideCircle: Circle | null = null

  constructor(opts: LocalBotOptions) {
    this.id = opts.id
    this.role = opts.role
    this.behaviour = opts.behaviour
    this.walker = opts.walker
    this.rng = opts.rng
  }

  decide(view: BotView, now: number): void {
    const threat = nearestThreat(view.threats, this.walker.position)
    if (threat && this.role === 'hider' && distanceM(threat, this.walker.position) < 55) {
      this.hideCircle = null
      this.hideUntilMs = 0
      this.idleUntilMs = 0
      this.walker.fleeFrom(threat)
      return
    }

    if (now < this.idleUntilMs) return

    if (this.hideCircle && now < this.hideUntilMs) {
      this.walker.stayWithin(this.hideCircle)
      return
    }

    if (this.walker.isMoving) return

    this.hideCircle = null

    if (this.rng.next() < this.restChance()) {
      this.idleUntilMs = now + (3 + this.rng.next() * 12) * 1000
      return
    }

    if (this.behaviour === 'camper' && this.rng.next() < 0.5) {
      const radius = 20 + this.rng.next() * 15
      this.hideCircle = { center: this.walker.position, radius }
      this.hideUntilMs = now + (60 + this.rng.next() * 180) * 1000
      this.walker.setGait('walk')
      this.walker.stayWithin(this.hideCircle)
      return
    }

    this.walker.wanderWithin(view.roamCircle)
    if (this.behaviour === 'runner') {
      this.walker.setGait('jog')
      if (this.rng.next() < 0.2) this.walker.sprintFor(8 + this.rng.next() * 8)
    } else if (this.behaviour === 'explorer' && this.rng.next() < 0.25) {
      this.walker.setGait('jog')
    } else {
      this.walker.setGait('walk')
    }
  }

  private restChance(): number {
    if (this.behaviour === 'runner') return 0.05
    if (this.behaviour === 'camper') return 0.1
    return 0.25
  }
}

function nearestThreat(threats: readonly LatLng[], pos: LatLng): LatLng | null {
  let best: LatLng | null = null
  let bestDistance = Infinity
  for (const threat of threats) {
    const d = distanceM(pos, threat)
    if (d < bestDistance) {
      bestDistance = d
      best = threat
    }
  }
  return best
}
