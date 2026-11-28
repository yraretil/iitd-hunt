import { describe, expect, it } from 'vitest'
import { distanceM } from '../src/geo'
import { runSimulation, toGeoJSON } from '../src/simulate'
import type { SimOptions } from '../src/simulate'

const baseOptions: SimOptions = {
  botCount: 6,
  seed: 1,
  minutes: 5,
  startTs: Date.UTC(2024, 0, 1),
}

describe('headless simulation', () => {
  const result = runSimulation(baseOptions)

  it('runs every bot for the full duration', () => {
    expect(result.bots).toHaveLength(6)
    for (const bot of result.bots) {
      expect(bot.track).toHaveLength(5 * 60 + 1)
      expect(bot.fixes.length).toBeGreaterThan(250)
      expect(bot.distanceM).toBeGreaterThan(0)
      expect(bot.fixes.every((fix) => fix.mocked === false)).toBe(true)
    }
  })

  it('keeps all true track points within 1.5 km of the campus centre', () => {
    for (const bot of result.bots) {
      for (const point of bot.track) {
        expect(distanceM(result.center, point)).toBeLessThanOrEqual(1500)
      }
    }
  })

  it('keeps noisy fixes inside the same 1.5 km check', () => {
    for (const bot of result.bots) {
      for (const fix of bot.fixes) {
        expect(distanceM(result.center, fix)).toBeLessThanOrEqual(1500)
      }
    }
  })

  it('mixes roles and behaviours', () => {
    const roles = new Set(result.bots.map((bot) => bot.role))
    const behaviours = new Set(result.bots.map((bot) => bot.behaviour))
    expect(roles.has('hider')).toBe(true)
    expect(roles.has('denner')).toBe(true)
    expect(behaviours.size).toBeGreaterThanOrEqual(2)
  })

  it('is deterministic for a fixed seed', () => {
    const again = runSimulation(baseOptions)
    expect(again.bots.map((bot) => bot.track)).toEqual(result.bots.map((bot) => bot.track))
    expect(again.bots.map((bot) => bot.fixes)).toEqual(result.bots.map((bot) => bot.fixes))
  })

  it('emits one GeoJSON track per bot and matches track coordinates', () => {
    const geo = toGeoJSON(result)
    const tracks = geo.features.filter((feature) => feature.properties.kind === 'track')
    expect(tracks).toHaveLength(6)
    for (const track of tracks) {
      expect(track.geometry.type).toBe('LineString')
      if (track.geometry.type !== 'LineString') continue
      expect(track.geometry.coordinates.length).toBe(5 * 60 + 1)
      for (const [lng, lat] of track.geometry.coordinates) {
        expect(distanceM(result.center, { lat, lng })).toBeLessThanOrEqual(1500)
      }
    }
    const fixes = geo.features.filter((feature) => feature.properties.kind === 'fix')
    expect(fixes.length).toBeGreaterThan(1500)
  })

  it('supports the generic grid fallback area', () => {
    const grid = runSimulation({ ...baseOptions, botCount: 3, minutes: 1, area: 'grid' })
    expect(grid.bots).toHaveLength(3)
    for (const bot of grid.bots) {
      for (const point of bot.track) {
        expect(distanceM(grid.center, point)).toBeLessThanOrEqual(900)
      }
    }
  })

  it('changes behaviour when the seed changes', () => {
    const other = runSimulation({ ...baseOptions, seed: 2 })
    expect(other.bots.map((bot) => bot.track)).not.toEqual(result.bots.map((bot) => bot.track))
  })
})
