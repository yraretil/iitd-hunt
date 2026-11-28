import { describe, expect, it } from 'vitest'
import { destination, distanceM } from '../src/geo'
import type { LatLng } from '../src/geo'
import { gridGraph, loadIitdGraph } from '../src/graph'
import { createRng } from '../src/rng'
import { GAIT_BOUNDS, Walker } from '../src/walker'
import type { Gait } from '../src/walker'

const center = { lat: 28.545, lng: 77.1926 }

function straightWalker(seed: number, gait: Gait): Walker {
  const graph = gridGraph(center, 400, 100)
  const walker = new Walker({ id: 'w', start: center, graph, rng: createRng(seed) })
  walker.setPath([destination(center, 0, 5000)])
  walker.setGait(gait)
  return walker
}

describe('Walker speed profiles', () => {
  for (const gait of ['walk', 'jog', 'sprint'] as const) {
    it(`keeps ${gait} speed within its profile bounds`, () => {
      const walker = straightWalker(5, gait)
      walker.step(8)
      const bounds = GAIT_BOUNDS[gait]
      for (let i = 0; i < 150; i += 1) {
        walker.step(0.2)
        expect(walker.speedMps).toBeGreaterThanOrEqual(bounds.min - 1e-9)
        expect(walker.speedMps).toBeLessThanOrEqual(bounds.max + 1e-9)
      }
      expect(walker.distanceWalkedM).toBeGreaterThan(10)
    })
  }

  it('stops after a path completes', () => {
    const graph = gridGraph(center, 200, 100)
    const walker = new Walker({ id: 'w', start: center, graph, rng: createRng(2) })
    walker.setPath([destination(center, 0, 5)])
    walker.setGait('walk')
    walker.step(30)
    expect(walker.isMoving).toBe(false)
    expect(walker.speedMps).toBeLessThan(0.01)
  })
})

describe('Walker containment', () => {
  it('stays inside a hide circle for a long stay', () => {
    const graph = gridGraph(center, 300, 100)
    const walker = new Walker({ id: 'w', start: center, graph, rng: createRng(11) })
    const circle = { center, radius: 30 }
    for (let i = 0; i < 300; i += 1) {
      walker.stayWithin(circle)
      walker.step(1)
      expect(distanceM(circle.center, walker.position)).toBeLessThanOrEqual(circle.radius + 1e-6)
    }
  })

  it('does not wander outside a small circle from any starting seed', () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const graph = gridGraph(center, 300, 100)
      const start = destination(center, seed * 31, 20)
      const walker = new Walker({ id: 'w', start, graph, rng: createRng(seed) })
      const circle = { center, radius: 25 }
      for (let i = 0; i < 120; i += 1) {
        walker.stayWithin(circle)
        walker.step(1)
        expect(distanceM(circle.center, walker.position)).toBeLessThanOrEqual(circle.radius + 1e-6)
      }
    }
  })
})

describe('Walker routing', () => {
  it('goes to a graph destination', () => {
    const graph = loadIitdGraph()
    const start = graph.nodeById.get('main_building')
    const target = graph.nodeById.get('lhc')
    expect(start).toBeDefined()
    expect(target).toBeDefined()
    if (!start || !target) return
    const walker = new Walker({ id: 'w', start, graph, rng: createRng(4) })
    walker.goTo(target)
    walker.setGait('walk')
    for (let i = 0; i < 300; i += 1) walker.step(1)
    expect(distanceM(walker.position, target)).toBeLessThanOrEqual(3)
  })

  it('flees away from a threat', () => {
    const graph = loadIitdGraph()
    const start = graph.nodeById.get('main_building')
    const threat = graph.nodeById.get('main_gate')
    expect(start).toBeDefined()
    expect(threat).toBeDefined()
    if (!start || !threat) return
    const walker = new Walker({ id: 'w', start, graph, rng: createRng(8) })
    const before = distanceM(walker.position, threat)
    walker.fleeFrom(threat)
    for (let i = 0; i < 60; i += 1) walker.step(1)
    expect(distanceM(walker.position, threat)).toBeGreaterThan(before + 20)
  })

  it('is deterministic for a given seed', () => {
    const run = (): LatLng[] => {
      const graph = loadIitdGraph()
      const walker = new Walker({
        id: 'w',
        start: graph.center,
        graph,
        rng: createRng(21),
      })
      walker.wanderWithin({ center: graph.center, radius: 600 })
      walker.setGait('jog')
      const points: LatLng[] = []
      for (let i = 0; i < 60; i += 1) {
        walker.step(1)
        points.push(walker.position)
      }
      return points
    }
    expect(run()).toEqual(run())
  })
})
