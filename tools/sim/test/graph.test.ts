import { describe, expect, it } from 'vitest'
import { offsetM, distanceM } from '../src/geo'
import {
  buildGraph,
  gridGraph,
  loadIitdGraph,
  nearestNode,
  randomReachableNode,
  reachableNodeIds,
  shortestPath,
} from '../src/graph'
import type { GraphData } from '../src/graph'
import { createRng } from '../src/rng'

const center = { lat: 28.545, lng: 77.1926 }

describe('IIT Delhi graph', () => {
  const graph = loadIitdGraph()

  it('has a plausible campus-sized node set', () => {
    expect(graph.nodes.length).toBeGreaterThanOrEqual(40)
    expect(graph.nodes.length).toBeLessThanOrEqual(80)
    for (const node of graph.nodes) {
      expect(distanceM(graph.center, node)).toBeLessThanOrEqual(1200)
      const degree = graph.adjacency.get(node.id)?.length ?? 0
      expect(degree).toBeGreaterThan(0)
    }
  })

  it('is fully connected', () => {
    const first = graph.nodes[0]
    expect(first).toBeDefined()
    const reachable = reachableNodeIds(graph, first?.id ?? '')
    expect(reachable.size).toBe(graph.nodes.length)
  })

  it('finds the nearest node to a point', () => {
    const target = graph.nodeById.get('main_building')
    expect(target).toBeDefined()
    if (!target) return
    const p = offsetM(target, 8, -5)
    expect(nearestNode(graph, p).id).toBe('main_building')
  })

  it('picks reachable destinations inside a circle', () => {
    const circle = { center: graph.center, radius: 400 }
    const rng = createRng(9)
    for (let i = 0; i < 50; i += 1) {
      const node = randomReachableNode(graph, 'main_building', circle, rng)
      expect(node).not.toBeNull()
      if (node) expect(distanceM(circle.center, node)).toBeLessThanOrEqual(400)
    }
  })
})

describe('A* shortest path', () => {
  const data: GraphData = {
    name: 'test',
    center,
    nodes: [
      { id: 'a', name: 'A', ...center },
      { id: 'b', name: 'B', ...offsetM(center, 100, 0) },
      { id: 'c', name: 'C', ...offsetM(center, 200, 0) },
      { id: 'd', name: 'D', ...offsetM(center, 100, 100) },
      { id: 'e', name: 'E', ...offsetM(center, 200, 100) },
    ],
    edges: [
      ['a', 'b'],
      ['b', 'c'],
      ['b', 'd'],
      ['b', 'e'],
      ['c', 'e'],
    ],
  }
  const graph = buildGraph(data)

  it('returns the shortest node sequence', () => {
    const path = shortestPath(graph, 'a', 'c')
    expect(path.map((node) => node.id)).toEqual(['a', 'b', 'c'])
  })

  it('matches the known geodesic length', () => {
    const path = shortestPath(graph, 'a', 'e')
    expect(path.map((node) => node.id)).toEqual(['a', 'b', 'e'])
    const length = path.slice(1).reduce((sum, node, index) => {
      const previous = path[index]
      return previous ? sum + distanceM(previous, node) : sum
    }, 0)
    const expected =
      distanceM(graph.nodeById.get('a') ?? center, graph.nodeById.get('b') ?? center) +
      distanceM(graph.nodeById.get('b') ?? center, graph.nodeById.get('e') ?? center)
    expect(length).toBeCloseTo(expected, 6)
  })

  it('handles a single-node path', () => {
    expect(shortestPath(graph, 'a', 'a').map((node) => node.id)).toEqual(['a'])
  })
})

describe('grid fallback graph', () => {
  it('is connected and clipped to the requested radius', () => {
    const graph = gridGraph(center, 450, 100)
    expect(graph.nodes.length).toBeGreaterThan(10)
    const first = graph.nodes[0]
    expect(first).toBeDefined()
    expect(reachableNodeIds(graph, first?.id ?? '').size).toBe(graph.nodes.length)
    for (const node of graph.nodes) {
      expect(distanceM(center, node)).toBeLessThanOrEqual(450 + 1e-6)
    }
  })
})
