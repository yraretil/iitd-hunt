import { createRng, distanceM } from '@den/shared'
import type { Circle, LatLng, PlayerView } from '@den/shared'
import { Brain } from './brain'
import { GpsModel } from './gps'
import type { Fix } from './gps'
import type { WalkGraph } from './graph'
import type { BotClient } from './net'
import { Walker } from './walker'

/** One sampled true position for GeoJSON output. */
export interface TrackPoint {
  lat: number
  lng: number
  ts: number
}

/** Options for a server-connected bot runner. */
export interface BotRunnerOptions {
  client: BotClient
  graph: WalkGraph
  seed: number
  skill: number
  aggression: number
  /** Movement pace multiplier used by `--speed` in all-bot games. */
  pace?: number
}

const STEP_MS = 200
const DECIDE_MS = 1_000
const FIX_MS = 1_000

/**
 * Ties a bot client to a walker, a GPS model and a {@link Brain}.
 *
 * Decisions run once per wall-clock second using the server's projected
 * `view.now`; movement and fixes run on a finer timer so tracks look smooth.
 */
export class BotRunner {
  readonly client: BotClient
  readonly track: TrackPoint[] = []
  readonly fixes: Fix[] = []

  private readonly graph: WalkGraph
  private readonly seed: number
  private readonly skill: number
  private readonly aggression: number
  private readonly pace: number
  private walker: Walker | null = null
  private brain: Brain | null = null
  private gps: GpsModel | null = null
  private timer: NodeJS.Timeout | null = null
  private lastStepAt = Date.now()
  private lastDecisionAt = 0
  private lastFixAt = 0
  private started = false

  constructor(options: BotRunnerOptions) {
    this.client = options.client
    this.graph = options.graph
    this.seed = options.seed
    this.skill = options.skill
    this.aggression = options.aggression
    this.pace = Math.min(1.8, Math.max(0.5, options.pace ?? 1))
  }

  /** Current true position, if the walker is spawned. */
  get position(): LatLng | null {
    return this.walker?.position ?? null
  }

  /** Current gait name, mainly for diagnostics. */
  get gait(): string {
    return this.walker?.gait ?? 'idle'
  }

  /** Starts the movement/decision loop. Safe to call once. */
  start(): void {
    if (this.started) return
    this.started = true
    this.tick()
    this.timer = setInterval(() => this.tick(), STEP_MS)
    this.timer.unref?.()
  }

  /**
   * Spawns the walker and sends one lobby fix, so a denner's count circle is
   * anchored where the bot actually stands when the host starts the game.
   */
  prime(area: Circle | null): void {
    if (
      this.walker !== null &&
      area !== null &&
      distanceM(this.walker.position, area.center) > area.radius * 0.9
    ) {
      this.walker = null
      this.brain = null
      this.gps = null
    }
    this.ensureWalkerWithArea(area)
    this.sendFix(Date.now())
  }

  /** Stops the loop. */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private tick(): void {
    const view = this.client.view
    if (view === null) return
    if (view.phase === 'lobby') return
    if (view.phase === 'ended') {
      this.walker?.stop()
      this.stop()
      return
    }
    if (!this.ensureWalker(view)) return

    const now = Date.now()
    const dt = Math.min(0.5, Math.max(0, (now - this.lastStepAt) / 1000))
    this.lastStepAt = now
    this.walker?.step(dt * this.pace)

    if (now - this.lastDecisionAt >= DECIDE_MS) {
      this.lastDecisionAt = now
      const walker = this.walker
      const brain = this.brain
      if (walker && brain) {
        const decision = brain.decide(view, view.now)
        for (const intent of decision.intents) this.client.sendIntent(intent)
        for (const action of decision.hostActions) this.client.sendHostAction(action)
      }
    }

    if (now - this.lastFixAt >= FIX_MS) {
      this.lastFixAt = now
      this.sendFix(now)
    }
  }

  private ensureWalker(view: PlayerView): boolean {
    return this.ensureWalkerWithArea(view.settings.playArea ?? view.zone)
  }

  private ensureWalkerWithArea(area: Circle | null): boolean {
    if (this.walker !== null) return true
    const center = area?.center ?? this.graph.center
    const radius = Math.max(50, area?.radius ?? 600)
    const candidates = this.graph.nodes.filter(
      (node) => distanceM(node, center) <= radius * 0.85,
    )
    const pool = candidates.length > 0 ? candidates : [...this.graph.nodes]
    const rng = createRng(this.seed)
    const node = pool[rng.int(0, pool.length)]
    if (!node) return false
    const walker = new Walker({
      id: this.client.playerId ?? this.client.name,
      start: node,
      graph: this.graph,
      rng: createRng(this.seed ^ 0x9e3779b1),
    })
    const brain = new Brain({
      walker,
      graph: this.graph,
      rng: createRng(this.seed ^ 0x85ebca6b),
      skill: this.skill,
      aggression: this.aggression,
    })
    this.client.onNotice = (notice) => brain.handleNotice(notice)
    this.walker = walker
    this.brain = brain
    this.gps = new GpsModel(createRng(this.seed ^ 0xc2b2ae35))
    this.lastStepAt = Date.now()
    this.sendFix(this.lastStepAt)
    return true
  }

  private sendFix(now: number): void {
    const walker = this.walker
    const gps = this.gps
    if (!walker || !gps) return
    const speed = walker.speedMps > 0.05 ? walker.speedMps * this.pace : null
    const fix = gps.sample(walker.position, speed, now)
    if (fix === null) return
    this.client.sendLocation(fix)
    this.fixes.push(fix)
    this.track.push({ ...walker.position, ts: now })
  }
}
