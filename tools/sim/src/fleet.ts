import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { PRESETS } from '@den/shared'
import type {
  Circle,
  GameSettingsPatch,
  GameWinner,
  LobbyView,
  Notice,
  PlayerId,
  PlayerView,
  PresetKey,
} from '@den/shared'
import { loadIitdGraph } from './graph'
import type { WalkGraph } from './graph'
import { BotClient } from './net'
import { BotRunner } from './runner'

/** How bots should volunteer before a host starts a joined lobby. */
export type RolePlan = 'auto' | 'hiders' | 'denners'

/** Shared options for every simulator mode. */
export interface FleetOptions {
  server: string
  bots: number
  seed: number
  /** 0..1 brain quality. */
  skill?: number
  /** 0..1 aggression. */
  aggression?: number
  /** Movement pace multiplier (all-bot games only). */
  speed?: number
  graph?: WalkGraph
  geojson?: string
  log?: (line: string) => void
  statusIntervalMs?: number
  /** Hard wall-clock cap; defaults to the lobby's headstart + time limit + 2 min. */
  maxWallMs?: number
}

/** Hosted/all-bot options. */
export interface HostedGameOptions extends FleetOptions {
  mode: 'hide_seek' | 'manhunt'
  preset?: PresetKey
  headstartSec?: number
  timeLimitSec?: number
  radiusM?: number
  /** Seconds to wait for a human after printing the code. */
  startAfterSec?: number
  /** Start as soon as the bots are in the lobby. */
  allBots?: boolean
}

/** Join-an-existing-lobby options. */
export interface JoinGameOptions extends FleetOptions {
  code: string
  roles?: RolePlan
}

/** Final, machine-readable outcome of one simulated game. */
export interface GameSummary {
  winner: GameWinner | null
  phase: PlayerView['phase']
  bots: number
  tags: number
  misses: number
  catches: number
  eliminations: number
  flags: string[]
  errors: string[]
  rejections: number
  durationMs: number
}

interface Fleet {
  clients: BotClient[]
  runners: BotRunner[]
  botIds: Set<PlayerId>
  graph: WalkGraph
  log: (line: string) => void
  stopped: boolean
}

function makeFleet(options: FleetOptions): Fleet {
  const graph = options.graph ?? loadIitdGraph()
  const log = options.log ?? ((line: string) => console.log(line))
  const runTag = randomUUID().slice(0, 8)
  const clients: BotClient[] = []
  for (let index = 0; index < options.bots; index += 1) {
    clients.push(
      new BotClient({
        url: options.server,
        deviceId: `den-sim-${runTag}-${index}`,
        name: index === 0 ? 'Sim Host' : `Sim Bot ${index}`,
        log,
      }),
    )
  }
  const botIds = new Set<PlayerId>()
  for (const client of clients) {
    if (client.playerId) botIds.add(client.playerId)
  }
  return { clients, runners: [], botIds, graph, log, stopped: false }
}

function startRunners(fleet: Fleet, options: FleetOptions): void {
  fleet.runners = fleet.clients.map(
    (client, index) =>
      new BotRunner({
        client,
        graph: fleet.graph,
        seed: (options.seed * 1009 + index * 7919) >>> 0,
        skill: options.skill ?? 0.65,
        aggression: options.aggression ?? 0.6,
        pace: options.speed ?? 1,
      }),
  )
  for (const runner of fleet.runners) runner.start()
}

function closeFleet(fleet: Fleet): void {
  if (fleet.stopped) return
  fleet.stopped = true
  for (const runner of fleet.runners) runner.stop()
  for (const client of fleet.clients) client.close()
}

function primeFleet(fleet: Fleet, lobby: LobbyView | null): void {
  const area = lobby?.settings.playArea ?? null
  for (const runner of fleet.runners) runner.prime(area)
}

function buildHostPatch(options: HostedGameOptions, graph: WalkGraph): GameSettingsPatch {
  const preset = options.preset ? PRESETS[options.preset] : undefined
  const mode = options.mode ?? preset?.mode ?? 'hide_seek'
  const playArea: Circle = {
    center: { ...graph.center },
    radius: options.radiusM ?? 650,
  }
  const patch: GameSettingsPatch = {
    ...(preset ?? {}),
    mode,
    playArea,
    dennerSelection: 'host',
    ...(options.headstartSec !== undefined ? { headstartSec: options.headstartSec } : {}),
    ...(options.timeLimitSec !== undefined ? { timeLimitSec: options.timeLimitSec } : {}),
  }
  return patch
}

async function connectAndJoin(
  fleet: Fleet,
): Promise<{ joined: BotClient[]; failed: string[] }> {
  const results = await Promise.allSettled(fleet.clients.map((client) => client.connect()))
  const joined: BotClient[] = []
  const failed: string[] = []
  results.forEach((result, index) => {
    const client = fleet.clients[index]
    if (!client) return
    if (result.status === 'fulfilled') {
      joined.push(client)
      if (client.playerId) fleet.botIds.add(client.playerId)
    } else {
      failed.push(`${client.name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`)
    }
  })
  return { joined, failed }
}

function waitForGameEnd(clients: readonly BotClient[], timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const started = Date.now()
    const timer = setInterval(() => {
      const ended = clients.some(
        (client) =>
          client.view?.phase === 'ended' ||
          client.notices.some((notice) => notice.type === 'game_over'),
      )
      if (ended) {
        clearInterval(timer)
        resolve()
        return
      }
      if (Date.now() - started > timeoutMs) {
        clearInterval(timer)
        reject(new Error(`game did not end within ${Math.round(timeoutMs / 1000)} s`))
      }
    }, 100)
    timer.unref?.()
  })
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function statusLine(view: PlayerView | null, tags: number): string {
  if (view === null) return 'waiting for the game to start'
  const left = view.endsAt === null ? '--:--' : formatClock(view.endsAt - view.now)
  const total = view.players.filter((player) => player.role === 'hider').length
  const blobs = view.blobs?.length ?? 0
  const flags = new Set(
    view.players.flatMap((player) => player.flags.map((flag) => `${player.name}:${flag.kind}`)),
  ).size
  return `${view.phase} ${left} left | hiders ${view.hidersLeft}/${total} | blobs ${blobs} | tags ${tags} | flags ${flags}`
}

function collectSummary(
  fleet: Fleet,
  startedAt: number,
  phase: PlayerView['phase'],
  errors: string[],
  tags: number,
  misses: number,
): GameSummary {
  const notices: Notice[] = fleet.clients.flatMap((client) => client.notices)
  const winnerNotice = notices.find((notice) => notice.type === 'game_over')
  const winner = winnerNotice?.type === 'game_over' ? winnerNotice.winner : null
  const catches = new Set(
    notices.flatMap((notice) => (notice.type === 'player_caught' ? [notice.name] : [])),
  )
  const eliminations = notices.filter((notice) => notice.type === 'eliminated').length
  const flags = new Set<string>()
  const hostView = fleet.clients[0]?.view ?? null
  for (const player of hostView?.players ?? []) {
    for (const flag of player.flags) flags.add(`${player.name}:${flag.kind}`)
  }
  for (const notice of notices) {
    if (notice.type === 'flag') flags.add(`${notice.name}:${notice.kind}`)
  }
  const rejected = fleet.clients.reduce(
    (sum, client) => sum + client.errors.filter((error) => error.code === 'rejected').length,
    0,
  )
  const protocolErrors = [
    ...errors,
    ...fleet.clients.flatMap((client) =>
      client.errors.filter((error) => error.code !== 'rejected').map((error) => error.code),
    ),
  ]
  return {
    winner,
    phase,
    bots: fleet.clients.length,
    tags,
    misses,
    catches: catches.size,
    eliminations,
    flags: [...flags].sort(),
    errors: [...new Set(protocolErrors)],
    rejections: rejected,
    durationMs: Date.now() - startedAt,
  }
}

function writeGeoJson(path: string, fleet: Fleet): void {
  const features = fleet.runners.map((runner) => {
    const role = runner.client.view?.me.role ?? 'hider'
    const coordinates = runner.track.map((point) => [point.lng, point.lat])
    return {
      type: 'Feature' as const,
      geometry:
        coordinates.length >= 2
          ? { type: 'LineString' as const, coordinates }
          : {
              type: 'Point' as const,
              coordinates: coordinates[0] ?? [fleet.graph.center.lng, fleet.graph.center.lat],
            },
      properties: {
        kind: 'track',
        bot: runner.client.name,
        role,
        distanceM: Math.round(trackDistance(runner) * 10) / 10,
      },
    }
  })
  const outPath = resolve(path)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify({ type: 'FeatureCollection', features }))
}

function trackDistance(runner: BotRunner): number {
  let total = 0
  for (let index = 1; index < runner.track.length; index += 1) {
    const previous = runner.track[index - 1]
    const current = runner.track[index]
    if (!previous || !current) continue
    total += distance(previous, current)
  }
  return total
}

function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * 111_320
  const dLng = (b.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180)
  return Math.hypot(dLat, dLng)
}

function countTagResults(fleet: Fleet, result: 'hit' | 'miss'): number {
  return fleet.clients.reduce(
    (sum, client) =>
      sum +
      client.notices.filter(
        (notice) => notice.type === 'tag_result' && notice.result === result,
      ).length,
    0,
  )
}

/**
 * Hosts a lobby as the first bot, optionally waits for a human phone, starts
 * the game and runs every bot until the server declares a winner.
 */
export async function runHostedGame(options: HostedGameOptions): Promise<GameSummary> {
  const startedAt = Date.now()
  const graph = options.graph ?? loadIitdGraph()
  const fleet = makeFleet(options)
  const setupErrors: string[] = []
  let statusTimer: NodeJS.Timeout | null = null
  try {
    const { joined, failed } = await connectAndJoin(fleet)
    setupErrors.push(...failed)
    const host = joined[0]
    if (!host || joined.length !== fleet.clients.length) {
      throw new Error(`could not connect every bot: ${failed.join('; ')}`)
    }

    const lobby = await host.createLobby(buildHostPatch(options, graph), false)
    const code = lobby.code
    if (code === null) throw new Error('server returned no lobby code')
    fleet.log('')
    fleet.log('  ==========================================')
    fleet.log(`        DEN LOBBY CODE:   ${code}`)
    fleet.log('  ==========================================')
    fleet.log(`  ${options.bots} bots on ${lobby.settings.mode}; join from the phone.`)
    if (!options.allBots) {
      fleet.log(`  Starting when a phone joins or after ${options.startAfterSec ?? 60} s.`)
    }

    const others = joined.slice(1)
    await Promise.all(others.map((client) => client.joinLobby(code)))
    await host.waitForLobby(
      (current) => joined.every((client) => current.players.some((player) => player.id === client.playerId)),
      'all bots in the lobby',
      15_000,
    )
    for (const client of joined) {
      if (client.playerId) fleet.botIds.add(client.playerId)
    }

    startRunners(fleet, options)
    joined.forEach((client, index) => {
      client.onLobby = (current) => fleet.runners[index]?.prime(current.settings.playArea)
    })
    primeFleet(fleet, host.lobby)
    await sleep(400)

    if (options.allBots) {
      host.startGame()
    } else {
      const waitMs = Math.max(0, options.startAfterSec ?? 60) * 1000
      const deadline = Date.now() + waitMs
      for (;;) {
        const current = host.lobby
        const human = current?.players.some((player) => !fleet.botIds.has(player.id)) ?? false
        if (human || Date.now() >= deadline) break
        await sleep(100)
      }
      host.startGame()
    }

    await host.waitForPhase(['headstart', 'hunt', 'ended'], 20_000)
    primeFleet(fleet, host.lobby)
    statusTimer = setInterval(() => {
      const tags = countTagResults(fleet, 'hit')
      fleet.log(`[sim] ${statusLine(host.view, tags)}`)
    }, options.statusIntervalMs ?? 5000)
    statusTimer.unref?.()

    const settings = host.view?.settings ?? lobby.settings
    const timeout =
      options.maxWallMs ?? (settings.headstartSec + settings.timeLimitSec + 120) * 1000
    await waitForGameEnd(joined, timeout)
    await sleep(250)
    if (statusTimer) clearInterval(statusTimer)
    statusTimer = null

    const phase = host.view?.phase ?? 'ended'
    const summary = collectSummary(
      fleet,
      startedAt,
      phase,
      setupErrors,
      countTagResults(fleet, 'hit'),
      countTagResults(fleet, 'miss'),
    )
    if (options.geojson) writeGeoJson(options.geojson, fleet)
    return summary
  } finally {
    if (statusTimer) clearInterval(statusTimer)
    closeFleet(fleet)
  }
}

/**
 * Joins an existing lobby code (created by a human phone), volunteers the bot
 * roles and runs until the game ends.
 */
export async function runJoinGame(options: JoinGameOptions): Promise<GameSummary> {
  const startedAt = Date.now()
  const fleet = makeFleet(options)
  let statusTimer: NodeJS.Timeout | null = null
  const setupErrors: string[] = []
  try {
    const { joined, failed } = await connectAndJoin(fleet)
    setupErrors.push(...failed)
    if (joined.length !== fleet.clients.length) {
      throw new Error(`could not connect every bot: ${failed.join('; ')}`)
    }
    const lobby = await joined[0]?.joinLobby(options.code)
    if (!lobby) throw new Error('join returned no lobby')
    fleet.log(`Joined ${options.code} (${lobby.settings.mode}, ${lobby.players.length}/${lobby.maxPlayers}).`)
    await Promise.all(joined.slice(1).map((client) => client.joinLobby(options.code)))

    startRunners(fleet, options)
    joined.forEach((client, index) => {
      client.onLobby = (current) => fleet.runners[index]?.prime(current.settings.playArea)
    })
    primeFleet(fleet, lobby)

    const plan = options.roles ?? 'auto'
    const dennerSlots = lobby.settings.dennerCount
    joined.forEach((client, index) => {
      const volunteer = plan === 'denners' || (plan === 'auto' && index < dennerSlots)
      client.volunteer(volunteer)
    })
    fleet.log(`Waiting for the host to start (volunteers: ${plan}).`)
    statusTimer = setInterval(() => {
      const tags = countTagResults(fleet, 'hit')
      fleet.log(`[sim] ${statusLine(joined[0]?.view ?? null, tags)}`)
    }, options.statusIntervalMs ?? 5000)
    statusTimer.unref?.()

    await joined[0]?.waitForPhase(['headstart', 'hunt', 'ended'], 24 * 60 * 60 * 1000)
    const settings = joined[0]?.view?.settings ?? lobby.settings
    const timeout =
      options.maxWallMs ?? (settings.headstartSec + settings.timeLimitSec + 120) * 1000
    await waitForGameEnd(joined, timeout)
    await sleep(250)
    if (statusTimer) clearInterval(statusTimer)
    statusTimer = null

    const phase = joined[0]?.view?.phase ?? 'ended'
    const summary = collectSummary(
      fleet,
      startedAt,
      phase,
      setupErrors,
      countTagResults(fleet, 'hit'),
      countTagResults(fleet, 'miss'),
    )
    if (options.geojson) writeGeoJson(options.geojson, fleet)
    return summary
  } finally {
    if (statusTimer) clearInterval(statusTimer)
    closeFleet(fleet)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
