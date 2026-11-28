import { bearingDeg, destination, distanceM, randomPointInDisc } from './geo'
import type { Circle, LatLng } from './geo'
import { nearestNode, randomReachableNode, shortestPath } from './graph'
import type { WalkGraph } from './graph'
import type { Rng } from './rng'

/** Movement gaits supported by a virtual walker. */
export type Gait = 'idle' | 'walk' | 'jog' | 'sprint'

/** Inclusive speed range for a moving gait, in metres per second. */
export interface GaitBounds {
  min: number
  max: number
}

/** Speed bounds used for realistic human movement. */
export const GAIT_BOUNDS: Readonly<Record<Exclude<Gait, 'idle'>, GaitBounds>> = {
  walk: { min: 1.2, max: 1.6 },
  jog: { min: 2.5, max: 3.5 },
  sprint: { min: 5.0, max: 6.5 },
}

const ACCEL_MPS2: Readonly<Record<Gait, number>> = {
  idle: 2.0,
  walk: 1.0,
  jog: 1.6,
  sprint: 2.6,
}

const TURN_RATE_DEG_PER_SEC: Readonly<Record<Gait, number>> = {
  idle: 120,
  walk: 160,
  jog: 120,
  sprint: 80,
}

const MAX_SUBSTEP_SEC = 0.2
const ARRIVE_RADIUS_M = 1.8
const SPEED_WOBBLE = 0.03

/** Options for constructing a {@link Walker}. */
export interface WalkerOptions {
  id: string
  start: LatLng
  graph: WalkGraph
  rng: Rng
  /** Heading at t=0 in degrees; random when omitted. */
  headingDeg?: number
}

function pickGaitSpeed(gait: Exclude<Gait, 'idle'>, rng: Rng): number {
  const { min, max } = GAIT_BOUNDS[gait]
  const span = max - min
  return min + span * 0.2 + rng.next() * span * 0.6
}

function moveToward(value: number, target: number, maxDelta: number): number {
  if (value < target) return Math.min(target, value + maxDelta)
  return Math.max(target, value - maxDelta)
}

function angleDiff(target: number, current: number): number {
  return ((target - current + 540) % 360) - 180
}

function rotateToward(current: number, target: number, maxDelta: number): number {
  const diff = angleDiff(target, current)
  if (Math.abs(diff) <= maxDelta) return (target + 360) % 360
  return (current + Math.sign(diff) * maxDelta + 360) % 360
}

/**
 * A virtual pedestrian that follows a polyline of waypoints with smooth turns,
 * bounded acceleration and a small lateral wander.
 *
 * All state advances only through {@link Walker.step}; the walker is
 * deterministic for a given seed and call sequence.
 */
export class Walker {
  readonly id: string

  private readonly graph: WalkGraph
  private readonly rng: Rng
  private readonly gaitSpeeds: Readonly<Record<Exclude<Gait, 'idle'>, number>>
  private readonly wanderAmpRad: number
  private readonly wanderHz: number
  private wanderPhase: number

  private pos: LatLng
  private waypoints: LatLng[] = []
  private waypointIndex = 0
  private currentGait: Gait = 'idle'
  private speed = 0
  private heading: number
  private elapsedSec = 0
  private travelledM = 0
  private sprintUntilSec: number | null = null

  constructor(opts: WalkerOptions) {
    this.id = opts.id
    this.graph = opts.graph
    this.rng = opts.rng
    this.pos = { ...opts.start }
    this.heading = opts.headingDeg ?? opts.rng.next() * 360
    this.gaitSpeeds = {
      walk: pickGaitSpeed('walk', opts.rng),
      jog: pickGaitSpeed('jog', opts.rng),
      sprint: pickGaitSpeed('sprint', opts.rng),
    }
    this.wanderAmpRad = 0.08 + opts.rng.next() * 0.05
    this.wanderHz = 0.05 + opts.rng.next() * 0.05
    this.wanderPhase = opts.rng.next() * Math.PI * 2
  }

  /** Current true position. */
  get position(): LatLng {
    return { ...this.pos }
  }

  /** Current speed in metres per second. */
  get speedMps(): number {
    return this.speed
  }

  /** Current gait. */
  get gait(): Gait {
    return this.currentGait
  }

  /** Current heading in degrees, 0 = north, clockwise. */
  get headingDeg(): number {
    return this.heading
  }

  /** True once a path has been set and not yet completed. */
  get isMoving(): boolean {
    return this.waypointIndex < this.waypoints.length
  }

  /** Total ground distance covered since construction. */
  get distanceWalkedM(): number {
    return this.travelledM
  }

  /** Simulated seconds elapsed since construction. */
  get elapsedSeconds(): number {
    return this.elapsedSec
  }

  /** Advance movement by `dtSec` seconds, sub-stepping for stability. */
  step(dtSec: number): void {
    if (!Number.isFinite(dtSec) || dtSec <= 0) return
    let remaining = dtSec
    while (remaining > 1e-9) {
      const dt = Math.min(MAX_SUBSTEP_SEC, remaining)
      this.stepOnce(dt)
      remaining -= dt
    }
  }

  /** Set the gait; sprint without a duration lasts until changed. */
  setGait(gait: Gait): void {
    if (gait === 'sprint') this.sprintUntilSec = null
    this.currentGait = gait
  }

  /** Decelerate to a stop at the current point. */
  stop(): void {
    this.setGait('idle')
  }

  /** Sprint for `durationSec`, then settle back to a jog. */
  sprintFor(durationSec: number): void {
    this.currentGait = 'sprint'
    this.sprintUntilSec = this.elapsedSec + Math.max(0.1, durationSec)
  }

  /** Replace the current path with `points` (a polyline in walking order). */
  setPath(points: readonly LatLng[]): void {
    const cleaned: LatLng[] = []
    for (const point of points) {
      const previous = cleaned[cleaned.length - 1]
      if (previous && distanceM(previous, point) < 0.05) continue
      cleaned.push({ lat: point.lat, lng: point.lng })
    }
    const first = cleaned[0]
    if (first && distanceM(first, this.pos) < 0.3) cleaned.shift()
    this.waypoints = cleaned
    this.waypointIndex = 0
  }

  /** Walk to a coordinate via the graph, or directly when it is very close. */
  goTo(target: LatLng): void {
    if (distanceM(this.pos, target) < 15) {
      this.setPath([target])
      return
    }
    const start = nearestNode(this.graph, this.pos)
    const goal = nearestNode(this.graph, target)
    if (start.id === goal.id) {
      this.setPath([target])
      return
    }
    const nodes = shortestPath(this.graph, start, goal)
    const points: LatLng[] = nodes.map((node) => ({ lat: node.lat, lng: node.lng }))
    points.push({ lat: target.lat, lng: target.lng })
    this.setPath(points)
  }

  /** Pick a random reachable node inside `circle` and walk there. */
  wanderWithin(circle: Circle): void {
    const start = nearestNode(this.graph, this.pos)
    const minM = Math.min(25, circle.radius * 0.25)
    const target = randomReachableNode(this.graph, start, circle, this.rng, minM)
    if (target) {
      this.goTo(target)
    } else {
      this.goTo(randomPointInDisc(circle.center, circle.radius * 0.75, this.rng))
    }
  }

  /**
   * Take a short random step that stays inside `circle`. Intended for hiders
   * locked in a hide circle; does nothing while a valid path is in progress.
   */
  stayWithin(circle: Circle): void {
    if (this.isMoving) {
      const target = this.waypoints[this.waypointIndex]
      if (target && distanceM(circle.center, target) <= circle.radius - 2) return
    }
    const fromCenter = distanceM(circle.center, this.pos)
    if (fromCenter > circle.radius - 2) {
      this.setPath([circle.center])
      return
    }
    const maxStep = Math.min(12, Math.max(2, circle.radius * 0.5))
    let target = randomPointInDisc(this.pos, maxStep, this.rng, 1)
    if (distanceM(circle.center, target) > circle.radius - 2) {
      target = randomPointInDisc(circle.center, Math.max(1, circle.radius - 3), this.rng)
    }
    this.setPath([target])
  }

  /** Run away from a threat: pick a far, reachable node and sprint briefly. */
  fleeFrom(threat: LatLng): void {
    let best: (LatLng & { score: number }) | null = null
    for (const node of this.graph.nodes) {
      const fromWalker = distanceM(this.pos, node)
      if (fromWalker < 40 || fromWalker > 600) continue
      const score = distanceM(threat, node) + this.rng.next() * 30
      if (!best || score > best.score) {
        best = { lat: node.lat, lng: node.lng, score }
      }
    }
    if (best) {
      this.goTo({ lat: best.lat, lng: best.lng })
    } else {
      const fallback = randomReachableNode(
        this.graph,
        nearestNode(this.graph, this.pos),
        { center: this.pos, radius: 400 },
        this.rng,
      )
      if (fallback) this.goTo(fallback)
    }
    this.sprintFor(10 + this.rng.next() * 10)
  }

  private stepOnce(dt: number): void {
    this.elapsedSec += dt

    if (this.currentGait === 'sprint' && this.sprintUntilSec !== null) {
      if (this.elapsedSec >= this.sprintUntilSec) {
        this.sprintUntilSec = null
        this.currentGait = 'jog'
      }
    }

    const target = this.waypoints[this.waypointIndex]
    if (!target || this.currentGait === 'idle') {
      const decel = ACCEL_MPS2.idle * dt
      const before = this.speed
      this.speed = moveToward(this.speed, 0, decel)
      if (this.speed > 0.01) {
        const moved = (before + this.speed) * 0.5 * dt
        this.pos = destination(this.pos, this.heading, moved)
        this.travelledM += moved
      }
      if (this.speed === 0 && !target) {
        this.waypoints = []
        this.waypointIndex = 0
      }
      return
    }

    const distanceToTarget = distanceM(this.pos, target)
    if (distanceToTarget <= ARRIVE_RADIUS_M) {
      this.waypointIndex += 1
      if (this.waypointIndex >= this.waypoints.length) {
        this.waypoints = []
        this.waypointIndex = 0
        this.currentGait = 'idle'
        this.sprintUntilSec = null
      }
      return
    }

    const desiredHeading = bearingDeg(this.pos, target)
    this.heading = rotateToward(
      this.heading,
      desiredHeading,
      TURN_RATE_DEG_PER_SEC[this.currentGait] * dt,
    )
    const turnError = Math.abs(angleDiff(desiredHeading, this.heading))
    const turnScale = 1 - 0.5 * Math.min(1, turnError / 90)

    this.advanceWanderPhase(dt)
    const baseSpeed = this.gaitSpeeds[this.currentGait]
    const targetSpeed = baseSpeed * (1 + SPEED_WOBBLE * Math.sin(this.wanderPhase)) * turnScale
    this.speed = moveToward(this.speed, targetSpeed, ACCEL_MPS2[this.currentGait] * dt)

    const stepLength = this.speed * dt
    if (stepLength <= 0) return
    const wanderScale = Math.min(1, 1.6 / Math.max(0.5, this.speed))
    const wanderAngle = Math.sin(this.wanderPhase) * this.wanderAmpRad * wanderScale * (180 / Math.PI)
    const next = destination(this.pos, this.heading + wanderAngle, stepLength)
    this.travelledM += distanceM(this.pos, next)
    this.pos = next
  }

  private advanceWanderPhase(dt: number): void {
    this.wanderPhase = (this.wanderPhase + 2 * Math.PI * this.wanderHz * dt) % (Math.PI * 2)
  }
}
