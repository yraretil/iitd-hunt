import { describe, expect, it } from 'vitest'
import { createRng, distanceM, normalizeSettings, offsetM } from '@den/shared'
import type {
  Circle,
  GameSettings,
  MeView,
  PlayerView,
  Role,
  CompassReading,
} from '@den/shared'
import { Brain } from '../src/brain'
import { gridGraph } from '../src/graph'
import { Walker } from '../src/walker'

const center = { lat: 28.545, lng: 77.1926 }
const area: Circle = { center, radius: 320 }

function settingsFor(mode: GameSettings['mode']): GameSettings {
  return normalizeSettings({
    mode,
    playArea: area,
    headstartSec: 300,
    timeLimitSec: 1800,
    decoys: 0,
  })
}

function makeWalker(seed = 1, start = center): Walker {
  const graph = gridGraph(center, 420, 80)
  return new Walker({ id: 'walker', start, graph, rng: createRng(seed) })
}

function makeView(options: {
  now: number
  phase: PlayerView['phase']
  role: Role
  settings: GameSettings
  me?: Partial<MeView>
  phaseEndsAt?: number | null
  endsAt?: number | null
  countCircles?: PlayerView['countCircles']
  blobs?: PlayerView['blobs']
  tracked?: CompassReading
  compass?: PlayerView['compass']
  denners?: PlayerView['denners']
}): PlayerView {
  const { now, phase, role, settings } = options
  const me: MeView = {
    id: 'me',
    role,
    status: 'active',
    ...options.me,
  }
  return {
    gameId: 'g',
    phase,
    now,
    endsAt: options.endsAt ?? now + 1_800_000,
    phaseEndsAt: options.phaseEndsAt ?? null,
    paused: false,
    me,
    players: [
      {
        id: 'me',
        name: 'Me',
        role,
        status: 'active',
        isHost: true,
        flags: [],
      },
    ],
    zone: area,
    nextZone: null,
    countCircles: options.countCircles ?? [],
    freezeCircles: [],
    blobs: options.blobs,
    compass: options.compass ?? null,
    tracked: options.tracked ?? null,
    hidersLeft: 1,
    settings,
  }
}

describe('hider brain', () => {
  it('locks before the headstart deadline', () => {
    const now = 1_000_000
    const walker = makeWalker(2)
    const brain = new Brain({ walker, graph: gridGraph(center, 420, 80), rng: createRng(3), skill: 0.7, aggression: 0.5 })
    const view = makeView({
      now,
      phase: 'headstart',
      role: 'hider',
      settings: settingsFor('hide_seek'),
      phaseEndsAt: now + 4_000,
    })
    const intents = brain.decide(view, now).intents
    expect(intents).toContainEqual({ kind: 'lock' })
  })

  it('relocates when tracked and locks inside the window', () => {
    const now = 2_000_000
    const graph = gridGraph(center, 420, 80)
    const walker = makeWalker(4)
    const brain = new Brain({ walker, graph, rng: createRng(5), skill: 0.9, aggression: 1 })
    const settings = settingsFor('hide_seek')
    const lock = { center: walker.position, radius: settings.hideRadius, blobId: 'b1' }
    const tracked: CompassReading = { band: 'hot', sector: 2 }
    const move = brain.decide(
      makeView({
        now,
        phase: 'hunt',
        role: 'hider',
        settings,
        me: { lock, relocationsLeft: 3, decoysLeft: 0 },
        tracked,
      }),
      now,
    )
    expect(move.intents).toContainEqual({ kind: 'relocate' })

    const lockIntents = brain.decide(
      makeView({
        now: now + 9_000,
        phase: 'hunt',
        role: 'hider',
        settings,
        me: { lock: null, relocationsLeft: 2, relocatingUntil: now + 10_000, decoysLeft: 0 },
      }),
      now + 9_000,
    )
    expect(lockIntents.intents).toContainEqual({ kind: 'lock' })
  })

  it('sprints away when its tracked band is burning', () => {
    const now = 3_000_000
    const walker = makeWalker(6)
    const brain = new Brain({ walker, graph: gridGraph(center, 420, 80), rng: createRng(7), skill: 0.6, aggression: 0.8 })
    const view = makeView({
      now,
      phase: 'hunt',
      role: 'hider',
      settings: settingsFor('manhunt'),
      tracked: { band: 'burning', sector: 0 },
    })
    brain.decide(view, now)
    expect(walker.isMoving).toBe(true)
    expect(walker.gait).toBe('sprint')
  })
})

describe('denner brain', () => {
  it('returns to and stays inside the count circle', () => {
    const now = 4_000_000
    const walker = makeWalker(8)
    const brain = new Brain({ walker, graph: gridGraph(center, 420, 80), rng: createRng(9), skill: 0.7, aggression: 0.6 })
    const circle = { center: offsetM(center, 130, 0), radius: 15 }
    const view = makeView({
      now,
      phase: 'headstart',
      role: 'denner',
      settings: settingsFor('hide_seek'),
      countCircles: [{ dennerId: 'me', circle }],
      phaseEndsAt: now + 300_000,
    })
    brain.decide(view, now)
    for (let index = 0; index < 240; index += 1) walker.step(1)
    expect(distanceM(walker.position, circle.center)).toBeLessThanOrEqual(circle.radius + 1e-6)
  })

  it('does not tag during cooldown, then tags a plausible blob', () => {
    const now = 5_000_000
    const walker = makeWalker(10)
    const brain = new Brain({ walker, graph: gridGraph(center, 420, 80), rng: createRng(11), skill: 0.8, aggression: 0.8 })
    const settings = settingsFor('hide_seek')
    const blob = { id: 'blob', circle: { center: walker.position, radius: settings.blobRadius } }
    const cooling = brain.decide(
      makeView({
        now,
        phase: 'hunt',
        role: 'denner',
        settings,
        me: { tagCooldownUntil: now + 5_000 },
        blobs: [blob],
      }),
      now,
    )
    expect(cooling.intents).not.toContainEqual({ kind: 'tag' })

    const ready = brain.decide(
      makeView({
        now: now + 6_000,
        phase: 'hunt',
        role: 'denner',
        settings,
        me: { tagCooldownUntil: null },
        blobs: [blob],
      }),
      now + 6_000,
    )
    expect(ready.intents).toContainEqual({ kind: 'tag' })
  })

  it('freezes inside the blackout freeze circle', () => {
    const now = 6_000_000
    const walker = makeWalker(12)
    const brain = new Brain({ walker, graph: gridGraph(center, 420, 80), rng: createRng(13), skill: 0.6, aggression: 0.5 })
    const view = makeView({
      now,
      phase: 'hunt',
      role: 'denner',
      settings: settingsFor('hide_seek'),
      me: { frozenUntil: now + 30_000 },
      compass: null,
    })
    const freeze = { dennerId: 'me', circle: { center: offsetM(center, 40, 0), radius: 15 }, until: now + 30_000 }
    view.freezeCircles = [freeze]
    view.blackout = { until: now + 60_000 }
    brain.decide(view, now)
    for (let index = 0; index < 120; index += 1) walker.step(1)
    expect(distanceM(walker.position, freeze.circle.center)).toBeLessThanOrEqual(15 + 1e-6)
  })
})
