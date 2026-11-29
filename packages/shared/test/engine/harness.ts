/**
 * Black-box test harness for the rules engine.
 *
 * It speaks only the public API from `.dev/DESIGN.md` ("engine/**"):
 * `createGame / addPlayer / removePlayer / startGame / step / tick / project`
 * and drives time manually. No engine internals are touched: every observation
 * goes through `project()` and every input through `step()`/`tick()`.
 *
 * Times are ms epoch. `advance(n)` performs n one-second ticks, sending a fresh
 * fix for every connected player before each tick unless disabled, which is what
 * a real client at 1 Hz would do.
 */
import {
  addPlayer,
  createGame,
  createRng,
  defaultSettings,
  distanceM,
  normalizeSettings,
  offsetM,
  project,
  removePlayer,
  startGame,
  step,
  tick,
} from '../../src/index'
import type {
  Circle,
  Fix,
  GameSettings,
  HostAction,
  Intent,
  LatLng,
  PlayerId,
  ReplayEvent,
  Rng,
} from '../../src/index'

// Re-export the foundation helpers the suites use, so tests have one import.
export {
  bearingDeg,
  circleContainsCircle,
  createRng,
  defaultSettings,
  destination,
  distanceM,
  normalizeSettings,
  offsetM,
  PRESETS,
  toLocalM,
} from '../../src/index'
export type { Circle, Fix, GameSettings, Intent, LatLng, HostAction, PlayerId, Rng }

/** IIT Delhi campus centre used by the bot simulator (SPEC §10). */
export const IIT: LatLng = { lat: 28.545, lng: 77.1926 }

/** 600 m radius play area centred on IIT Delhi. */
export const PLAY_AREA: Circle = { center: IIT, radius: 600 }

export type Game = ReturnType<typeof createGame>
export type Out = ReturnType<typeof tick>
export type View = ReturnType<typeof project>
export type Notice = Out['notices'][number]['notice']

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K]
}

export type AdvanceOptions = {
  /** Send a fix for every player before each tick (default true). */
  fixes?: boolean
  /** Players that should not send fixes (e.g. testing location_off). */
  skip?: PlayerId[]
  /** Called after each tick. */
  onTick?: (h: Harness) => void
}

export type BuildOptions = {
  mode?: GameSettings['mode']
  hiders?: number
  denners?: number
  seed?: number
  now?: number
  /** When false the game stays in the lobby. */
  start?: boolean
  settings?: DeepPartial<GameSettings>
  id?: string
}

/** Live client-side simulation state for one player. */
type SimPlayer = {
  id: PlayerId
  name: string
}

export class Harness {
  readonly st: Game
  readonly settings: GameSettings
  readonly seed: number
  readonly hostId: PlayerId
  readonly rng: Rng
  readonly ids: PlayerId[] = []
  hiders: PlayerId[] = []
  denners: PlayerId[] = []
  players: PlayerId[] = []
  now: number
  startedAt: number | null = null
  huntStartAt: number | null = null
  endedAt: number | null = null
  truePos = new Map<PlayerId, LatLng>()
  lastFix = new Map<PlayerId, LatLng>()
  private lastFixTs = new Map<PlayerId, number>()
  accuracy = new Map<PlayerId, number>()
  notices = new Map<PlayerId, Notice[]>()
  /** Every engine replay log entry, in emission order. */
  allLogs: ReplayEvent[] = []
  allNotices: Array<{ at: number; to: PlayerId[] | 'all'; notice: Notice }> = []
  rejections: Array<{ at: number; playerId: PlayerId; reason: string }> = []
  last: Out | null = null

  private sim = new Map<PlayerId, SimPlayer>()

  constructor(opts: BuildOptions = {}) {
    const mode = opts.mode ?? 'hide_seek'
    const hiderCount = Math.max(1, opts.hiders ?? 2)
    const dennerCount = Math.max(1, opts.denners ?? 1)
    const total = hiderCount + dennerCount
    this.now = opts.now ?? 1_700_000_000_000
    this.seed = opts.seed ?? 1
    this.rng = createRng((this.seed * 2654435761) ^ 0x9e3779b9)

    const base = defaultSettings(mode)
    const merged = deepMerge(base, {
      mode,
      playArea: PLAY_AREA,
      dennerCount,
      maxPlayers: Math.max(base.maxPlayers, total),
      ...(opts.settings as Record<string, unknown> | undefined),
    })
    this.settings = normalizeSettings(merged)

    for (let i = 0; i < total; i++) this.ids.push(`p${i}`)
    this.players = [...this.ids]
    this.hostId = this.ids[0] as PlayerId
    this.hiders = this.ids.slice(0, hiderCount)
    this.denners = this.ids.slice(hiderCount)

    for (let i = 0; i < hiderCount; i++) {
      const id = this.ids[i] as PlayerId
      this.sim.set(id, { id, name: `Player${i}` })
      this.truePos.set(id, offsetM(IIT, -150 + i * 70, -80))
      this.accuracy.set(id, 5)
    }
    for (let j = 0; j < dennerCount; j++) {
      const id = this.ids[hiderCount + j] as PlayerId
      this.sim.set(id, { id, name: `Player${hiderCount + j}` })
      this.truePos.set(id, offsetM(IIT, 60 + j * 70, 200))
      this.accuracy.set(id, 5)
    }

    this.st = createGame({
      id: opts.id ?? 'game-1',
      seed: this.seed,
      settings: this.settings,
      hostId: this.hostId,
    })

    for (const id of this.players) {
      this.record(addPlayer(this.st, { id, name: this.nameOf(id) }, this.now))
    }
    for (const id of this.players) this.sendFix(id)
    if (opts.start !== false) this.start()
  }

  nameOf(id: PlayerId): string {
    return this.sim.get(id)?.name ?? id
  }

  hider(i = 0): PlayerId {
    return must(this.hiders[i], `no hider ${i}`)
  }

  denner(i = 0): PlayerId {
    return must(this.denners[i], `no denner ${i}`)
  }

  // ---------------------------------------------------------------- lifecycle

  start(): Out {
    const out = startGame(this.st, { dennerIds: [...this.denners] }, this.now)
    this.record(out)
    this.startedAt = this.now
    return out
  }

  phase(): View['phase'] {
    return this.view(this.hostId).phase
  }

  view(player: PlayerId): View {
    return project(this.st, player, this.now)
  }

  /** Advance n seconds, one 1 Hz tick per second. */
  advance(seconds: number, opts: AdvanceOptions = {}): void {
    for (let i = 0; i < seconds; i++) {
      this.now += 1000
      if (opts.fixes !== false) {
        for (const p of this.players) {
          if (opts.skip?.includes(p)) continue
          this.sendFix(p)
        }
      }
      this.tickOnly()
      opts.onTick?.(this)
    }
  }

  /** Single 1 Hz tick with no automatic fixes. */
  tickOnly(): void {
    this.record(tick(this.st, this.now))
    const phase = this.view(this.hostId).phase
    if (phase === 'hunt' && this.huntStartAt === null) this.huntStartAt = this.now
    if (phase === 'ended' && this.endedAt === null) this.endedAt = this.now
  }

  advanceUntil(predicate: (h: Harness) => boolean, maxSeconds = 3600): void {
    for (let i = 0; i < maxSeconds; i++) {
      if (predicate(this)) return
      this.advance(1)
    }
    throw new Error(`advanceUntil: condition not met within ${maxSeconds}s`)
  }

  /** Run until the hunt starts (release). */
  advanceToHunt(maxSeconds = 1200): void {
    this.advanceUntil((h) => h.phase() === 'hunt', maxSeconds)
  }

  // ------------------------------------------------------------------ players

  /** Late-join at an absolute local offset from the play-area centre. */
  joinAt(id: PlayerId, east: number, north: number, name?: string): Out {
    const pos = offsetM(IIT, east, north)
    this.truePos.set(id, pos)
    this.accuracy.set(id, 5)
    this.sim.set(id, { id, name: name ?? `Late${this.players.length}` })
    this.players.push(id)
    const out = addPlayer(this.st, { id, name: this.nameOf(id) }, this.now)
    this.record(out)
    const role = this.view(id).me.role
    if (role === 'hider') this.hiders.push(id)
    else if (role === 'denner') this.denners.push(id)
    this.sendFix(id)
    return out
  }

  remove(id: PlayerId): Out {
    const out = removePlayer(this.st, id, this.now)
    this.record(out)
    this.players = this.players.filter((p) => p !== id)
    this.hiders = this.hiders.filter((p) => p !== id)
    this.denners = this.denners.filter((p) => p !== id)
    return out
  }

  // ------------------------------------------------------------------- inputs

  sendFix(player: PlayerId, at?: LatLng, accuracy?: number): Out {
    const pos = at ?? this.truePos.get(player) ?? IIT
    return this.sendFixRaw(player, {
      lat: pos.lat,
      lng: pos.lng,
      accuracy: accuracy ?? this.accuracy.get(player) ?? 5,
      ts: this.now,
    })
  }

  sendFixRaw(player: PlayerId, fix: Fix): Out {
    // Clients only ever move forward in time; several fixes can be sent at the
    // same server `now` in a test, so make `fix.ts` strictly increasing.
    const ts = Math.max(fix.ts, (this.lastFixTs.get(player) ?? -Infinity) + 1)
    this.lastFixTs.set(player, ts)
    this.lastFix.set(player, { lat: fix.lat, lng: fix.lng })
    const out = step(this.st, { type: 'location', playerId: player, fix: { ...fix, ts } }, this.now)
    this.record(out)
    return out
  }

  locationLost(player: PlayerId, reason: 'permission' | 'services_off' = 'services_off'): Out {
    const out = step(this.st, { type: 'location_lost', playerId: player, reason }, this.now)
    this.record(out)
    return out
  }

  /** Move a player's true position and immediately report a fix. */
  moveTo(player: PlayerId, east: number, north: number, accuracy?: number): Out {
    if (accuracy !== undefined) this.accuracy.set(player, accuracy)
    this.truePos.set(player, offsetM(IIT, east, north))
    return this.sendFix(player)
  }

  moveBy(player: PlayerId, dEast: number, dNorth: number, accuracy?: number): Out {
    if (accuracy !== undefined) this.accuracy.set(player, accuracy)
    const p = this.truePos.get(player) ?? IIT
    this.truePos.set(player, offsetM(p, dEast, dNorth))
    return this.sendFix(player)
  }

  place(player: PlayerId, pos: LatLng, accuracy?: number): Out {
    if (accuracy !== undefined) this.accuracy.set(player, accuracy)
    this.truePos.set(player, pos)
    return this.sendFix(player)
  }

  setAccuracy(player: PlayerId, accuracy: number): void {
    this.accuracy.set(player, accuracy)
  }

  /** Move the true position only (the next `advance` sends the fix). */
  nudge(player: PlayerId, distM: number, angleRad: number): void {
    const p = this.truePos.get(player) ?? IIT
    this.truePos.set(
      player,
      offsetM(p, distM * Math.sin(angleRad), distM * Math.cos(angleRad)),
    )
  }

  /** Send a fix jittered around the true position without moving the player. */
  jitterFix(player: PlayerId, radiusM: number, rng: Rng): Out {
    const p = this.truePos.get(player) ?? IIT
    const theta = rng.next() * Math.PI * 2
    const r = Math.sqrt(rng.next()) * radiusM
    return this.sendFix(player, offsetM(p, r * Math.sin(theta), r * Math.cos(theta)))
  }

  lock(player: PlayerId): Out {
    return this.intent(player, { kind: 'lock' })
  }

  intent(player: PlayerId, intent: Intent): Out {
    const out = step(this.st, { type: 'intent', playerId: player, intent }, this.now)
    this.record(out)
    return out
  }

  host(action: HostAction): Out {
    const out = step(this.st, { type: 'host', playerId: this.hostId, action }, this.now)
    this.record(out)
    return out
  }

  // ------------------------------------------------------------------ notices

  clearNotices(): void {
    this.notices.clear()
    this.allNotices = []
    this.rejections = []
  }

  noticesFor(player: PlayerId, type?: string): Notice[] {
    const list = this.notices.get(player) ?? []
    return type === undefined ? list : list.filter((n) => n.type === type)
  }

  noticeTypes(player: PlayerId): string[] {
    return this.noticesFor(player).map((n) => n.type)
  }

  hasNotice(player: PlayerId, type: string): boolean {
    return this.noticesFor(player, type).length > 0
  }

  private record(out: Out): void {
    if (!out) return
    this.last = out
    if (out.log) this.allLogs.push(...out.log)
    if (out.rejected) {
      this.rejections.push({
        at: this.now,
        playerId: out.rejected.playerId,
        reason: out.rejected.reason,
      })
    }
    for (const entry of out.notices ?? []) {
      this.allNotices.push({ at: this.now, to: entry.to, notice: entry.notice })
      const targets = entry.to === 'all' ? this.players : entry.to
      for (const target of targets) {
        const list = this.notices.get(target) ?? []
        list.push(entry.notice)
        this.notices.set(target, list)
      }
    }
  }
}

export function buildGame(opts: BuildOptions = {}): Harness {
  return new Harness(opts)
}

/** Build a GPS fix; `ts` defaults to 0 and is normally overridden by the harness. */
export function fix(lat: number, lng: number, accuracy = 5, ts = 0): Fix {
  return { lat, lng, accuracy, ts }
}

// --------------------------------------------------------------------- typing

export function must<T>(v: T | null | undefined, message = 'expected a value'): T {
  if (v === null || v === undefined) throw new Error(message)
  return v
}

export function phaseDeadline(v: View): number | null {
  return v.phaseEndsAt ?? v.endsAt ?? null
}

export function lockOf(h: Harness, player: PlayerId) {
  return must(h.view(player).me.lock, `${player} has no lock`)
}

export type BlobView = { id: string; circle: Circle }

export function blobsOf(h: Harness, viewer: PlayerId): BlobView[] {
  return (h.view(viewer).blobs ?? []) as BlobView[]
}

export function blobOf(h: Harness, viewer: PlayerId, blobId: string): BlobView | undefined {
  return blobsOf(h, viewer).find((b) => b.id === blobId)
}

export function flagsOf(h: Harness, viewer: PlayerId, target: PlayerId): string[] {
  const players = h.view(viewer).players as Array<{
    id: PlayerId
    flags: Array<{ kind: string }>
  }>
  const row = players.find((p) => p.id === target)
  return (row?.flags ?? []).map((f) => f.kind)
}

export function pendingTagOf(h: Harness, player: PlayerId) {
  return h.view(player).me.pendingTag ?? null
}

export function noticeField(notice: Notice, key: string): unknown {
  return (notice as unknown as Record<string, unknown>)[key]
}

export function noticeTypesOf(list: Notice[]): string[] {
  return list.map((n) => n.type)
}

// ------------------------------------------------------- leak-walk primitives

/**
 * Collects every object with numeric `lat` and numeric `lng` anywhere in a JSON
 * tree. Used by the leak invariant: engine output is JSON round-tripped first.
 */
export function collectLatLngs(node: unknown, out: LatLng[] = []): LatLng[] {
  if (Array.isArray(node)) {
    for (const item of node) collectLatLngs(item, out)
    return out
  }
  if (typeof node === 'object' && node !== null) {
    const rec = node as Record<string, unknown>
    if (typeof rec.lat === 'number' && typeof rec.lng === 'number') {
      out.push({ lat: rec.lat, lng: rec.lng })
    }
    for (const value of Object.values(rec)) collectLatLngs(value, out)
  }
  return out
}

/** Stable key for comparing coordinates that came from the same JSON payload. */
export function coordKey(p: LatLng): string {
  return `${p.lat.toFixed(9)},${p.lng.toFixed(9)}`
}

/**
 * Coordinate keys a viewer is allowed to receive: fuzzed blob centres, the
 * zone/next zone, count and freeze circles, denner positions, and the viewer's
 * own lock point. Everything else must stay >= 1 m from another hider's real
 * position and lock centre (DESIGN "The leak invariant").
 */
export function allowedCoordinateKeys(v: View): Set<string> {
  const keys = new Set<string>()
  const add = (p: LatLng | null | undefined): void => {
    if (p) keys.add(coordKey(p))
  }
  const blobs = (v.blobs ?? []) as BlobView[]
  for (const b of blobs) add(b.circle.center)
  add(v.zone?.center)
  add(v.nextZone?.circle.center)
  const counts = (v.countCircles ?? []) as Array<{ dennerId: PlayerId; circle: Circle }>
  for (const c of counts) add(c.circle.center)
  const freezes = (v.freezeCircles ?? []) as Array<{ dennerId: PlayerId; circle: Circle }>
  for (const c of freezes) add(c.circle.center)
  const denners = (v.denners ?? []) as Array<{ id: PlayerId; pos: LatLng }>
  for (const d of denners) add(d.pos)
  add(v.me.lock?.center)
  return keys
}

/** JSON round-trip so only client-serialisable fields are inspected. */
export function clientJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

// ------------------------------------------------------------------- helpers

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isRecord(base) || !isRecord(patch)) {
    return (patch === undefined ? base : patch) as T
  }
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    out[key] = isRecord(value) && isRecord(out[key]) ? deepMerge(out[key], value) : value
  }
  return out as T
}

/** Local east/north of `p` relative to the play-area centre. */
export function localOffset(p: LatLng): { x: number; y: number } {
  const dLat = (p.lat - IIT.lat) * 110_574
  const dLng = (p.lng - IIT.lng) * 111_320 * Math.cos((IIT.lat * Math.PI) / 180)
  return { x: dLng, y: dLat }
}

/** A non-random deterministic RNG for tests that only need "some" values. */
export function fixedRng(seed = 7): Rng {
  return createRng(seed)
}
