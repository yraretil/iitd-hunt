import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { distanceM, offsetM } from './geo'
import type { Circle, LatLng } from './geo'
import type { Rng } from './rng'

/** A walkable waypoint on a simulated street/path network. */
export interface GraphNode {
  id: string
  name: string
  lat: number
  lng: number
}

/** An undirected graph edge with its great-circle length. */
export interface GraphEdge {
  a: string
  b: string
  lengthM: number
}

/** Serialisable graph description; edges are undirected pairs of node ids. */
export interface GraphData {
  name: string
  center: LatLng
  nodes: GraphNode[]
  edges: Array<[string, string]>
}

/** One outgoing edge from a node. */
export interface Adjacency {
  to: string
  lengthM: number
}

/** An immutable, indexed walkable graph. */
export interface WalkGraph {
  readonly name: string
  readonly center: LatLng
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
  readonly nodeById: ReadonlyMap<string, GraphNode>
  readonly adjacency: ReadonlyMap<string, readonly Adjacency[]>
}

const IITD_GRAPH_URL = new URL('../data/iitd.json', import.meta.url)

let iitdCache: WalkGraph | null = null

/** Build and validate a walkable graph from plain data. */
export function buildGraph(data: GraphData): WalkGraph {
  if (data.nodes.length === 0) throw new Error(`graph ${data.name} has no nodes`)
  const nodeById = new Map<string, GraphNode>()
  for (const node of data.nodes) {
    if (!node.id) throw new Error(`graph ${data.name} has a node without an id`)
    if (nodeById.has(node.id)) throw new Error(`graph ${data.name} has duplicate node ${node.id}`)
    if (!Number.isFinite(node.lat) || !Number.isFinite(node.lng)) {
      throw new Error(`graph ${data.name} node ${node.id} has invalid coordinates`)
    }
    nodeById.set(node.id, { id: node.id, name: node.name, lat: node.lat, lng: node.lng })
  }

  const adjacency = new Map<string, Adjacency[]>()
  for (const id of nodeById.keys()) adjacency.set(id, [])
  const edges: GraphEdge[] = []
  const seen = new Set<string>()

  for (const [a, b] of data.edges) {
    const na = nodeById.get(a)
    const nb = nodeById.get(b)
    if (!na || !nb) throw new Error(`graph ${data.name} edge ${a}-${b} references an unknown node`)
    if (a === b) throw new Error(`graph ${data.name} has a self-loop on ${a}`)
    const key = a < b ? `${a}|${b}` : `${b}|${a}`
    if (seen.has(key)) throw new Error(`graph ${data.name} has duplicate edge ${a}-${b}`)
    seen.add(key)
    const lengthM = distanceM(na, nb)
    if (!(lengthM > 0)) throw new Error(`graph ${data.name} edge ${a}-${b} has zero length`)
    edges.push({ a, b, lengthM })
    adjacency.get(a)?.push({ to: b, lengthM })
    adjacency.get(b)?.push({ to: a, lengthM })
  }

  return {
    name: data.name,
    center: { ...data.center },
    nodes: data.nodes.map((n) => nodeById.get(n.id) as GraphNode),
    edges,
    nodeById,
    adjacency,
  }
}

/** Load the bundled IIT Delhi campus graph (`data/iitd.json`). */
export function loadIitdGraph(): WalkGraph {
  if (!iitdCache) {
    const raw = readFileSync(fileURLToPath(IITD_GRAPH_URL), 'utf8')
    iitdCache = buildGraph(JSON.parse(raw) as GraphData)
  }
  return iitdCache
}

/**
 * Synthesise a street-like grid over any circular area.
 *
 * Nodes sit on a regular `spacingM` lattice clipped to `radiusM`; neighbours
 * are connected with four-way edges. Useful as a generic fallback when no
 * hand-built graph exists for a real place.
 */
export function gridGraph(center: LatLng, radiusM: number, spacingM = 100): WalkGraph {
  const radius = Math.max(30, radiusM)
  const spacing = Math.max(20, spacingM)
  const reach = Math.floor(radius / spacing)
  const nodes: GraphNode[] = []
  const index = new Map<string, GraphNode>()

  for (let i = -reach; i <= reach; i += 1) {
    for (let j = -reach; j <= reach; j += 1) {
      if (Math.hypot(i, j) * spacing > radius) continue
      const p = offsetM(center, i * spacing, j * spacing)
      const id = `g_${i}_${j}`
      const node: GraphNode = { id, name: `Grid ${i},${j}`, lat: p.lat, lng: p.lng }
      nodes.push(node)
      index.set(id, node)
    }
  }

  const edges: Array<[string, string]> = []
  for (let i = -reach; i <= reach; i += 1) {
    for (let j = -reach; j <= reach; j += 1) {
      const here = index.get(`g_${i}_${j}`)
      if (!here) continue
      const east = index.get(`g_${i + 1}_${j}`)
      if (east) edges.push([here.id, east.id])
      const north = index.get(`g_${i}_${j + 1}`)
      if (north) edges.push([here.id, north.id])
    }
  }

  return buildGraph({ name: `grid r=${Math.round(radius)}`, center: { ...center }, nodes, edges })
}

function nodeFor(graph: WalkGraph, node: GraphNode | string): GraphNode {
  if (typeof node !== 'string') return node
  const found = graph.nodeById.get(node)
  if (!found) throw new Error(`graph ${graph.name} has no node ${node}`)
  return found
}

/** Closest graph node to an arbitrary coordinate. */
export function nearestNode(graph: WalkGraph, p: LatLng): GraphNode {
  let best: GraphNode | null = null
  let bestDistance = Infinity
  for (const node of graph.nodes) {
    const d = distanceM(p, node)
    if (d < bestDistance) {
      bestDistance = d
      best = node
    }
  }
  if (!best) throw new Error(`graph ${graph.name} has no nodes`)
  return best
}

interface HeapItem {
  id: string
  g: number
  f: number
}

function heapPush(heap: HeapItem[], item: HeapItem): void {
  heap.push(item)
  let i = heap.length - 1
  while (i > 0) {
    const parent = (i - 1) >> 1
    const a = heap[parent]
    const b = heap[i]
    if (!a || !b || a.f <= b.f) break
    heap[parent] = b
    heap[i] = a
    i = parent
  }
}

function heapPop(heap: HeapItem[]): HeapItem | undefined {
  const top = heap[0]
  const last = heap.pop()
  if (!top || !last || heap.length === 0) return top
  heap[0] = last
  let i = 0
  for (;;) {
    const left = i * 2 + 1
    const right = left + 1
    let smallest = i
    const current = heap[smallest]
    const l = heap[left]
    const r = heap[right]
    if (l && current && l.f < current.f) smallest = left
    const smallestItem = heap[smallest]
    if (r && smallestItem && r.f < smallestItem.f) smallest = right
    if (smallest === i) break
    const a = heap[i]
    const b = heap[smallest]
    if (!a || !b) break
    heap[i] = b
    heap[smallest] = a
    i = smallest
  }
  return top
}

/**
 * A* shortest path between two nodes (or coordinates already resolved to
 * nodes). Returns the node list including both endpoints.
 */
export function shortestPath(
  graph: WalkGraph,
  from: GraphNode | string,
  to: GraphNode | string,
): GraphNode[] {
  const start = nodeFor(graph, from)
  const goal = nodeFor(graph, to)
  if (start.id === goal.id) return [start]

  const heap: HeapItem[] = []
  const gScore = new Map<string, number>([[start.id, 0]])
  const cameFrom = new Map<string, string>()
  const closed = new Set<string>()
  heapPush(heap, { id: start.id, g: 0, f: distanceM(start, goal) })

  while (heap.length > 0) {
    const current = heapPop(heap)
    if (!current || closed.has(current.id)) continue
    if (current.id === goal.id) {
      const path: GraphNode[] = []
      let id: string | undefined = goal.id
      while (id !== undefined) {
        const node = graph.nodeById.get(id)
        if (!node) throw new Error(`graph ${graph.name} lost node ${id} during reconstruction`)
        path.push(node)
        id = cameFrom.get(id)
      }
      return path.reverse()
    }
    closed.add(current.id)
    if (current.g > (gScore.get(current.id) ?? Infinity)) continue
    if (!graph.nodeById.has(current.id)) continue
    for (const edge of graph.adjacency.get(current.id) ?? []) {
      if (closed.has(edge.to)) continue
      const tentative = current.g + edge.lengthM
      if (tentative >= (gScore.get(edge.to) ?? Infinity)) continue
      const target = graph.nodeById.get(edge.to)
      if (!target) continue
      gScore.set(edge.to, tentative)
      cameFrom.set(edge.to, current.id)
      heapPush(heap, {
        id: edge.to,
        g: tentative,
        f: tentative + distanceM(target, goal),
      })
    }
  }

  throw new Error(`graph ${graph.name} has no path from ${start.id} to ${goal.id}`)
}

/** All node ids reachable from `fromId` (including itself). */
export function reachableNodeIds(graph: WalkGraph, fromId: string): Set<string> {
  if (!graph.nodeById.has(fromId)) throw new Error(`graph ${graph.name} has no node ${fromId}`)
  const seen = new Set<string>([fromId])
  const queue: string[] = [fromId]
  while (queue.length > 0) {
    const id = queue.pop()
    if (!id) continue
    for (const edge of graph.adjacency.get(id) ?? []) {
      if (seen.has(edge.to)) continue
      seen.add(edge.to)
      queue.push(edge.to)
    }
  }
  return seen
}

/**
 * Random reachable node inside `circle`, optionally at least `minM` from its
 * centre. Returns `null` when the circle contains no such node.
 */
export function randomReachableNode(
  graph: WalkGraph,
  from: GraphNode | string,
  circle: Circle,
  rng: Rng,
  minM = 0,
): GraphNode | null {
  const start = nodeFor(graph, from)
  const reachable = reachableNodeIds(graph, start.id)
  const candidates = graph.nodes.filter((node) => {
    if (!reachable.has(node.id)) return false
    const d = distanceM(circle.center, node)
    return d <= circle.radius && d >= minM
  })
  if (candidates.length === 0) return null
  return candidates[rng.int(0, candidates.length)] ?? null
}
