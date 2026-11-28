import type { GpsOptions, Fix } from './gps'
import { GpsModel } from './gps'
import { gridGraph, loadIitdGraph } from './graph'
import type { WalkGraph } from './graph'
import { createRng } from './rng'
import { LocalBot } from './bot'
import type { BotBehaviour, BotRole } from './bot'
import { Walker } from './walker'
import type { LatLng } from './geo'

/** Geographic area the simulator should use. */
export type SimArea = 'iitd' | 'grid'

/** Configuration for a headless simulation run. */
export interface SimOptions {
  botCount: number
  seed: number
  minutes: number
  /** Fixes per simulated second. Default 1. */
  hz?: number
  area?: SimArea
  /** Grid centre; ignored for `iitd`. */
  center?: LatLng
  /** Roaming radius in metres. Defaults to 950 m for IITD, 800 m for grids. */
  radiusM?: number
  gps?: GpsOptions
  /** Fixed simulation start time in ms epoch; defaults to 2024-01-01T00:00:00Z. */
  startTs?: number
}

/** Per-bot outcome of a simulation run. */
export interface SimBotResult {
  id: string
  role: BotRole
  behaviour: BotBehaviour
  track: LatLng[]
  fixes: Fix[]
  distanceM: number
}

/** Full outcome of a simulation run. */
export interface SimResult {
  seed: number
  area: SimArea
  startTs: number
  endTs: number
  center: LatLng
  radiusM: number
  bots: SimBotResult[]
}

/** A GeoJSON position: `[longitude, latitude]`. */
export type GeoJsonPosition = [number, number]

/** Minimal GeoJSON feature emitted by the simulator. */
export interface GeoJsonFeature {
  type: 'Feature'
  geometry:
    | { type: 'LineString'; coordinates: GeoJsonPosition[] }
    | { type: 'Point'; coordinates: GeoJsonPosition }
  properties: Record<string, string | number | boolean | null>
}

/** Minimal GeoJSON feature collection emitted by the simulator. */
export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection'
  features: GeoJsonFeature[]
}

const DEFAULT_CENTER: LatLng = { lat: 28.545, lng: 77.1926 }
const DEFAULT_START_TS = Date.UTC(2024, 0, 1)
const HIDER_BEHAVIOURS: readonly BotBehaviour[] = ['explorer', 'camper', 'explorer', 'camper', 'runner']

function laneSeed(seed: number, lane: number, salt: number): number {
  let h = (seed ^ Math.imul(lane, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

function pickStart(graph: WalkGraph, seed: number): LatLng {
  const rng = createRng(seed)
  const node = graph.nodes[rng.int(0, graph.nodes.length)]
  if (!node) throw new Error(`graph ${graph.name} has no nodes`)
  return { lat: node.lat, lng: node.lng }
}

/**
 * Run `botCount` walkers headlessly for `minutes` of simulated time, writing
 * true tracks and noisy GPS fixes into memory.
 */
export function runSimulation(opts: SimOptions): SimResult {
  if (!Number.isInteger(opts.botCount) || opts.botCount < 1) {
    throw new Error('botCount must be a positive integer')
  }
  if (!(opts.minutes > 0)) throw new Error('minutes must be positive')
  const hz = opts.hz ?? 1
  if (!(hz > 0)) throw new Error('hz must be positive')

  const area: SimArea = opts.area ?? 'iitd'
  const graph =
    area === 'iitd' ? loadIitdGraph() : gridGraph(opts.center ?? DEFAULT_CENTER, opts.radiusM ?? 800)
  const radiusM = opts.radiusM ?? (area === 'iitd' ? 950 : 800)
  const roamCircle = { center: graph.center, radius: radiusM }
  const startTs = opts.startTs ?? DEFAULT_START_TS
  const dt = 1 / hz
  const steps = Math.round(opts.minutes * 60 * hz)

  const bots = Array.from({ length: opts.botCount }, (_, index) => {
    const role: BotRole =
      index === 0 || (opts.botCount >= 4 && index === Math.floor(opts.botCount / 2))
        ? 'denner'
        : 'hider'
    const behaviour: BotBehaviour =
      role === 'denner'
        ? 'runner'
        : (HIDER_BEHAVIOURS[index % HIDER_BEHAVIOURS.length] ?? 'explorer')
    const walker = new Walker({
      id: `bot-${index + 1}`,
      start: pickStart(graph, laneSeed(opts.seed, index + 1, 1)),
      graph,
      rng: createRng(laneSeed(opts.seed, index + 1, 2)),
    })
    const brain = new LocalBot({
      id: `bot-${index + 1}`,
      role,
      behaviour,
      walker,
      rng: createRng(laneSeed(opts.seed, index + 1, 3)),
    })
    const gps = new GpsModel(createRng(laneSeed(opts.seed, index + 1, 4)), opts.gps)
    return { walker, brain, gps }
  })

  const results: SimBotResult[] = bots.map(({ walker, brain }) => ({
    id: walker.id,
    role: brain.role,
    behaviour: brain.behaviour,
    track: [walker.position],
    fixes: [],
    distanceM: 0,
  }))

  for (let stepIndex = 0; stepIndex < steps; stepIndex += 1) {
    const now = startTs + Math.round((stepIndex + 1) * dt * 1000)
    for (let botIndex = 0; botIndex < bots.length; botIndex += 1) {
      const bot = bots[botIndex]
      const result = results[botIndex]
      if (!bot || !result) continue
      bot.brain.decide({ now, role: bot.brain.role, roamCircle, threats: [] }, now)
      bot.walker.step(dt)
      const speed = bot.walker.speedMps > 0.05 ? bot.walker.speedMps : null
      const fix = bot.gps.sample(bot.walker.position, speed, now)
      result.track.push(bot.walker.position)
      if (fix) result.fixes.push(fix)
      result.distanceM = bot.walker.distanceWalkedM
    }
  }

  const endTs = startTs + Math.round(steps * dt * 1000)
  return { seed: opts.seed, area, startTs, endTs, center: { ...graph.center }, radiusM, bots: results }
}

/** Convert a simulation result to a map-friendly GeoJSON feature collection. */
export function toGeoJSON(result: SimResult): GeoJsonFeatureCollection {
  const features: GeoJsonFeature[] = []
  for (const bot of result.bots) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: bot.track.map((point) => [point.lng, point.lat] as GeoJsonPosition),
      },
      properties: {
        kind: 'track',
        bot: bot.id,
        role: bot.role,
        behaviour: bot.behaviour,
        distanceM: Math.round(bot.distanceM * 10) / 10,
      },
    })
    for (const fix of bot.fixes) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [fix.lng, fix.lat] },
        properties: {
          kind: 'fix',
          bot: bot.id,
          ts: fix.ts,
          accuracy: Math.round(fix.accuracy * 10) / 10,
          speed: fix.speed === undefined || fix.speed === null ? null : Math.round(fix.speed * 10) / 10,
          mocked: fix.mocked ?? false,
        },
      })
    }
  }
  return { type: 'FeatureCollection', features }
}
