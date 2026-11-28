/**
 * Regenerates the simulator's walk graph from OpenStreetMap data.
 *
 * The default area is the IIT Delhi campus. Ways are reduced to walkable
 * anchors and shape points, nearby disconnected pieces are bridged, and named
 * OSM nodes are snapped onto the nearest walkway so landmarks survive.
 *
 * Usage:
 *   pnpm --filter @den/sim fetch-osm -- --bbox 28.54,77.185,28.55,77.20
 *   pnpm --filter @den/sim fetch-osm -- --bbox ... --osm-file campus.osm
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { distanceM } from '@den/shared'

const HIGHWAY_TYPES = new Set([
  'footway',
  'path',
  'service',
  'residential',
  'unclassified',
  'pedestrian',
  'tertiary',
  'living_street',
])

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

const OSM_API = 'https://api.openstreetmap.org/api/0.6/map'

interface Bbox {
  south: number
  west: number
  north: number
  east: number
}

interface OsmNode {
  id: string
  lat: number
  lng: number
  name: string
}

interface OsmWay {
  id: string
  refs: string[]
  highway: string
  name: string
}

interface OsmData {
  nodes: Map<string, OsmNode>
  ways: OsmWay[]
}

interface GraphNode {
  id: string
  name: string
  lat: number
  lng: number
}

interface GraphData {
  name: string
  center: { lat: number; lng: number }
  nodes: GraphNode[]
  edges: Array<[string, string]>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseBbox(raw: string): Bbox {
  const parts = raw.split(',').map((part) => Number(part.trim()))
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) {
    throw new Error('--bbox must be "south,west,north,east"')
  }
  const [south, west, north, east] = parts as [number, number, number, number]
  if (!(south < north) || !(west < east)) throw new Error('--bbox must be south<north and west<east')
  return { south, west, north, east }
}

function overpassQuery(bbox: Bbox): string {
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`
  return [
    '[out:json][timeout:90];',
    '(',
    `  way["highway"~"^(${[...HIGHWAY_TYPES].join('|')})$"](${box});`,
    `  node["name"](${box});`,
    ');',
    'out body;',
    '>;',
    'out skel qt;',
  ].join('\n')
}

async function fetchOverpass(bbox: Bbox, endpoint: string): Promise<unknown> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent': 'den-sim/0.1 (campus bot simulator)',
    },
    body: new URLSearchParams({ data: overpassQuery(bbox) }),
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok) {
    throw new Error(`Overpass ${endpoint} returned ${response.status}`)
  }
  return (await response.json()) as unknown
}

function parseOverpass(payload: unknown): OsmData {
  const nodes = new Map<string, OsmNode>()
  const ways: OsmWay[] = []
  if (!isRecord(payload) || !Array.isArray(payload.elements)) {
    throw new Error('Overpass payload has no elements')
  }
  for (const element of payload.elements) {
    if (!isRecord(element)) continue
    const type = element.type
    const id = String(element.id ?? '')
    if (type === 'node') {
      const lat = Number(element.lat)
      const lng = Number(element.lon)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
      const tags = isRecord(element.tags) ? element.tags : {}
      nodes.set(id, { id, lat, lng, name: typeof tags.name === 'string' ? tags.name : '' })
    } else if (type === 'way') {
      const refs = Array.isArray(element.nodes) ? element.nodes.map(String) : []
      const tags = isRecord(element.tags) ? element.tags : {}
      const highway = typeof tags.highway === 'string' ? tags.highway : ''
      if (!HIGHWAY_TYPES.has(highway) || refs.length < 2) continue
      ways.push({
        id,
        refs,
        highway,
        name: typeof tags.name === 'string' ? tags.name : '',
      })
    }
  }
  return { nodes, ways }
}

function decodeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const pattern = /([A-Za-z_:][\w:.-]*)="([^"]*)"/g
  for (;;) {
    const match = pattern.exec(raw)
    if (match === null) break
    const key = match[1]
    const value = match[2]
    if (key !== undefined && value !== undefined) attrs[key] = decodeXml(value)
  }
  return attrs
}

function parseNameTag(body: string): string {
  const matches = body.matchAll(/<tag\b([^>]*?)\/?>/g)
  for (const match of matches) {
    const attrs = parseAttrs(match[1] ?? '')
    if (attrs.k === 'name' && attrs.v) return attrs.v
  }
  return ''
}

function parseOsmXml(xml: string): OsmData {
  const nodes = new Map<string, OsmNode>()
  const ways: OsmWay[] = []

  for (const match of xml.matchAll(/<node\b([^>]*?)\/>|<node\b([^>]*?)>([\s\S]*?)<\/node>/g)) {
    const attrs = parseAttrs(match[1] ?? match[2] ?? '')
    const id = attrs.id
    const lat = Number(attrs.lat)
    const lng = Number(attrs.lon)
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lng)) continue
    nodes.set(id, { id, lat, lng, name: parseNameTag(match[3] ?? '') })
  }

  for (const match of xml.matchAll(/<way\b([^>]*?)>([\s\S]*?)<\/way>/g)) {
    const attrs = parseAttrs(match[1] ?? '')
    const body = match[2] ?? ''
    const id = attrs.id ?? ''
    const refs: string[] = []
    for (const nd of body.matchAll(/<nd\b([^>]*?)\/>/g)) {
      const ref = parseAttrs(nd[1] ?? '').ref
      if (ref) refs.push(ref)
    }
    let highway = ''
    let name = ''
    for (const tag of body.matchAll(/<tag\b([^>]*?)\/>/g)) {
      const tagAttrs = parseAttrs(tag[1] ?? '')
      if (tagAttrs.k === 'highway' && tagAttrs.v) highway = tagAttrs.v
      if (tagAttrs.k === 'name' && tagAttrs.v) name = tagAttrs.v
    }
    if (!HIGHWAY_TYPES.has(highway) || refs.length < 2) continue
    ways.push({ id, refs, highway, name })
  }

  return { nodes, ways }
}

async function fetchOsmApi(bbox: Bbox): Promise<OsmData> {
  const url = `${OSM_API}?bbox=${bbox.west},${bbox.south},${bbox.east},${bbox.north}`
  const response = await fetch(url, {
    headers: { 'user-agent': 'den-sim/0.1 (campus bot simulator)' },
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok) throw new Error(`OSM API returned ${response.status}`)
  return parseOsmXml(await response.text())
}

async function loadOsm(bbox: Bbox, source: string, osmFile: string | undefined): Promise<OsmData> {
  if (osmFile) return parseOsmXml(readFileSync(resolve(osmFile), 'utf8'))
  if (source === 'osm') return fetchOsmApi(bbox)
  const errors: string[] = []
  if (source !== 'osm') {
    for (const endpoint of OVERPASS_ENDPOINTS) {
      try {
        return parseOverpass(await fetchOverpass(bbox, endpoint))
      } catch (err) {
        errors.push(`${endpoint}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }
  console.warn(`Overpass unavailable (${errors.join('; ')}), falling back to the OSM map API`)
  return fetchOsmApi(bbox)
}

interface Component {
  ids: string[]
}

function componentsOf(
  ids: readonly string[],
  adjacency: ReadonlyMap<string, readonly string[]>,
): Component[] {
  const seen = new Set<string>()
  const components: Component[] = []
  for (const start of ids) {
    if (seen.has(start)) continue
    const stack = [start]
    seen.add(start)
    const members: string[] = []
    while (stack.length > 0) {
      const id = stack.pop()
      if (id === undefined) continue
      members.push(id)
      for (const next of adjacency.get(id) ?? []) {
        if (seen.has(next)) continue
        seen.add(next)
        stack.push(next)
      }
    }
    components.push({ ids: members })
  }
  return components.sort((a, b) => b.ids.length - a.ids.length)
}

function buildGraph(
  data: OsmData,
  bbox: Bbox,
  name: string,
  simplifyM: number,
): GraphData {
  const wayNodes = data.nodes
  const usage = new Map<string, number>()
  for (const way of data.ways) {
    for (const ref of new Set(way.refs)) usage.set(ref, (usage.get(ref) ?? 0) + 1)
  }

  const keptIds = new Set<string>()
  const edges: Array<[string, string]> = []
  const edgeKeys = new Set<string>()

  const addEdge = (a: string, b: string): void => {
    if (a === b) return
    const key = a < b ? `${a}|${b}` : `${b}|${a}`
    if (edgeKeys.has(key)) return
    edgeKeys.add(key)
    edges.push([a, b])
  }

  const keepNode = (ref: string): boolean => {
    if (keptIds.has(ref)) return true
    const node = wayNodes.get(ref)
    if (!node || !Number.isFinite(node.lat) || !Number.isFinite(node.lng)) return false
    keptIds.add(ref)
    return true
  }

  for (const way of data.ways) {
    const refs = way.refs.filter((ref) => wayNodes.has(ref))
    if (refs.length < 2) continue
    const lastIndex = refs.length - 1
    const kept: string[] = []
    let lastPoint: OsmNode | null = null
    for (let index = 0; index < refs.length; index += 1) {
      const ref = refs[index]
      if (ref === undefined) continue
      const node = wayNodes.get(ref)
      if (!node) continue
      const anchor = index === 0 || index === lastIndex || (usage.get(ref) ?? 0) >= 2
      if (anchor || lastPoint === null || distanceM(lastPoint, node) >= simplifyM) {
        if (keepNode(ref)) {
          kept.push(ref)
          lastPoint = node
        }
      }
    }
    for (let index = 1; index < kept.length; index += 1) {
      const a = kept[index - 1]
      const b = kept[index]
      if (a !== undefined && b !== undefined) addEdge(a, b)
    }
  }

  let adjacency = new Map<string, string[]>()
  const rebuildAdjacency = (): void => {
    adjacency = new Map()
    for (const id of keptIds) adjacency.set(id, [])
    for (const [a, b] of edges) {
      adjacency.get(a)?.push(b)
      adjacency.get(b)?.push(a)
    }
  }
  rebuildAdjacency()

  const components = componentsOf([...keptIds], adjacency)
  const connected = new Set<string>()
  const first = components[0]
  if (!first) throw new Error('no walkable ways in the requested area')
  for (const id of first.ids) connected.add(id)

  let bridgeCount = 0
  const pending = components.slice(1)
  while (pending.length > 0) {
    let bestIndex = -1
    let bestDistance = Number.POSITIVE_INFINITY
    let bestA = ''
    let bestB = ''
    for (let index = 0; index < pending.length; index += 1) {
      const component = pending[index]
      if (!component) continue
      for (const a of component.ids) {
        const na = wayNodes.get(a)
        if (!na) continue
        for (const b of connected) {
          const nb = wayNodes.get(b)
          if (!nb) continue
          const d = distanceM(na, nb)
          if (d < bestDistance) {
            bestDistance = d
            bestIndex = index
            bestA = a
            bestB = b
          }
        }
      }
    }
    if (bestIndex < 0 || bestDistance > 80) break
    const component = pending.splice(bestIndex, 1)[0]
    if (!component) continue
    addEdge(bestA, bestB)
    bridgeCount += 1
    for (const id of component.ids) connected.add(id)
  }

  const finalEdges = edges.filter(([a, b]) => connected.has(a) && connected.has(b))
  const degree = new Map<string, number>()
  for (const [a, b] of finalEdges) {
    degree.set(a, (degree.get(a) ?? 0) + 1)
    degree.set(b, (degree.get(b) ?? 0) + 1)
  }

  const nodes: GraphNode[] = []
  for (const id of connected) {
    if ((degree.get(id) ?? 0) === 0) continue
    const node = wayNodes.get(id)
    if (!node) continue
    nodes.push({
      id,
      name: node.name,
      lat: Math.round(node.lat * 1e7) / 1e7,
      lng: Math.round(node.lng * 1e7) / 1e7,
    })
  }
  nodes.sort((a, b) => a.id.localeCompare(b.id))

  const nodeIndex = new Map(nodes.map((node) => [node.id, node]))
  const named = new Set(nodes.filter((node) => node.name !== '').map((node) => node.id))

  for (const way of data.ways) {
    if (way.name === '') continue
    const refs = way.refs.filter((ref) => nodeIndex.has(ref))
    const firstRef = refs[0]
    if (firstRef === undefined || named.has(firstRef)) continue
    const target = nodeIndex.get(firstRef)
    if (!target || target.name !== '') continue
    target.name = way.name
    named.add(firstRef)
  }

  const namedPois = [...data.nodes.values()]
    .filter((node) => node.name !== '')
    .map((node) => {
      let best: GraphNode | null = null
      let bestDistance = Number.POSITIVE_INFINITY
      for (const candidate of nodes) {
        const d = distanceM(node, candidate)
        if (d < bestDistance) {
          bestDistance = d
          best = candidate
        }
      }
      return { name: node.name, target: best, distance: bestDistance }
    })
    .filter((entry) => entry.target !== null && entry.distance <= 60)
    .sort((a, b) => a.distance - b.distance)

  for (const poi of namedPois) {
    const target = poi.target
    if (target === null || target.name !== '') continue
    target.name = poi.name
    named.add(target.id)
  }

  const center = {
    lat: Math.round(((bbox.south + bbox.north) / 2) * 1e7) / 1e7,
    lng: Math.round(((bbox.west + bbox.east) / 2) * 1e7) / 1e7,
  }
  console.log(`  ${components.length} components, ${bridgeCount} bridges, ${named.size} named nodes`)
  return { name, center, nodes, edges: finalEdges }
}

function numeric(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) throw new Error(`--${name} must be a number`)
  return parsed
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      bbox: { type: 'string', default: '28.5400,77.1850,28.5500,77.2000' },
      out: { type: 'string', default: 'data/iitd.json' },
      name: { type: 'string', default: 'IIT Delhi' },
      simplify: { type: 'string', default: '20' },
      source: { type: 'string', default: 'auto' },
      'osm-file': { type: 'string' },
    },
    strict: true,
  })

  const bbox = parseBbox(values.bbox)
  const simplifyM = numeric(values.simplify, 'simplify', 20)
  if (!(simplifyM >= 1)) throw new Error('--simplify must be at least 1 metre')

  console.log(`Fetching OSM highways in ${values.bbox} ...`)
  const data = await loadOsm(bbox, values.source, values['osm-file'])
  console.log(`  ${data.nodes.size} nodes, ${data.ways.length} selected ways`)
  const graph = buildGraph(data, bbox, values.name, simplifyM)

  const text = JSON.stringify(graph)
  const outPath = resolve(values.out)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, text)
  const kb = (Buffer.byteLength(text) / 1024).toFixed(1)
  console.log(`Wrote ${graph.nodes.length} nodes / ${graph.edges.length} edges to ${outPath} (${kb} KB)`)
  if (Buffer.byteLength(text) > 300 * 1024) {
    console.warn('graph exceeds 300 KB; increase --simplify or shrink the bbox')
  }
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exitCode = 1
})
