import { describe, expect, it } from 'vitest'
import {
  defaultSettings,
  GameSettingsPatchSchema,
  GameSettingsSchema,
  normalizeSettings,
  PRESETS,
  SETTING_HELP,
} from '../src/settings'

const flattenPaths = (value: unknown, prefix = ''): string[] => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [prefix]
  const paths: string[] = []
  for (const [key, child] of Object.entries(value)) {
    paths.push(...flattenPaths(child, prefix ? `${prefix}.${key}` : key))
  }
  return paths
}

describe('GameSettingsSchema defaults', () => {
  const s = GameSettingsSchema.parse({})

  it('applies spec defaults', () => {
    expect(s.mode).toBe('hide_seek')
    expect(s.playArea).toBeNull()
    expect(s.maxPlayers).toBe(12)
    expect(s.dennerCount).toBe(1)
    expect(s.dennerSelection).toBe('host')
    expect(s.timeLimitSec).toBe(2700)
    expect(s.headstartSec).toBe(300)
    expect(s.countCircleRadius).toBe(15)
    expect(s.hideRadius).toBe(30)
    expect(s.blobRadius).toBe(60)
    expect(s.relocations).toBe(3)
    expect(s.relocationWindowSec).toBe(120)
    expect(s.tracking).toBe('live_blob')
    expect(s.blobUpdateSec).toBe(5)
    expect(s.decoys).toBe(1)
    expect(s.decoyDurationSec).toBe(180)
    expect(s.decoyMinM).toBe(80)
    expect(s.decoyMaxM).toBe(200)
    expect(s.decoyCompassSec).toBe(60)
    expect(s.zombie).toBe(false)
    expect(s.tagRadius).toBe(10)
    expect(s.tagConfirmSec).toBe(20)
    expect(s.tagDisputeSec).toBe(60)
    expect(s.tagMissCooldownSec).toBe(30)
  })

  it('applies nested defaults', () => {
    expect(s.compass).toEqual({
      enabled: true,
      arrow: true,
      thresholds: { burning: 30, hot: 75, warm: 150, cold: 300 },
      updateSec: 5,
    })
    expect(s.shrink).toEqual({
      enabled: false,
      phases: 4,
      intervalSec: 480,
      factor: 0.6,
      minRadius: 75,
      announceLeadSec: 90,
      outsidePenalty: 'eliminate',
      outsideGraceSec: 30,
      blackoutSec: 300,
      freezeSec: 60,
      freezeRadius: 15,
    })
    expect(s.lateJoin).toEqual({ enabled: false, as: 'hider', protectSec: 180 })
    expect(s.antiCheat).toEqual({
      locationOffFlagSec: 30,
      locationOffEliminateSec: 120,
      mockAutoEliminate: false,
      maxSpeedMps: 12,
      speedSustainSec: 10,
      exitDwellSec: 10,
      maxAccuracyM: 50,
    })
    expect(s.ble).toEqual({ enabled: false })
  })

  it('fills nested defaults from a partial section', () => {
    const parsed = GameSettingsSchema.parse({ shrink: { enabled: true } })
    expect(parsed.shrink.enabled).toBe(true)
    expect(parsed.shrink.intervalSec).toBe(480)
    expect(parsed.shrink.minRadius).toBe(75)
  })

  it('does not share nested default objects between parses', () => {
    const first = GameSettingsSchema.parse({})
    const second = GameSettingsSchema.parse({})
    first.compass.thresholds.hot = 99
    expect(second.compass.thresholds.hot).toBe(75)
  })
})

describe('defaultSettings', () => {
  it('uses a 5-minute hide-and-seek headstart', () => {
    expect(defaultSettings('hide_seek').headstartSec).toBe(300)
  })

  it('uses a 10-minute manhunt headstart', () => {
    expect(defaultSettings('manhunt').headstartSec).toBe(600)
    expect(defaultSettings('manhunt').mode).toBe('manhunt')
  })
})

describe('normalizeSettings', () => {
  it('forces relocations to zero for shrinking hide-and-seek', () => {
    const base = defaultSettings('hide_seek')
    const s = normalizeSettings({
      ...base,
      relocations: 5,
      shrink: { ...base.shrink, enabled: true },
    })
    expect(s.relocations).toBe(0)
  })

  it('keeps relocations for shrinking manhunt', () => {
    const base = defaultSettings('manhunt')
    const s = normalizeSettings({
      ...base,
      relocations: 2,
      shrink: { ...base.shrink, enabled: true },
    })
    expect(s.relocations).toBe(2)
  })

  it('raises blobRadius to the privacy floor (2x hideRadius, at least 50 m)', () => {
    const s = normalizeSettings({ hideRadius: 45, blobRadius: 40 })
    expect(s.blobRadius).toBe(90)
    expect(normalizeSettings({ hideRadius: 50, blobRadius: 60 }).blobRadius).toBe(100)
    expect(normalizeSettings({ hideRadius: 20, blobRadius: 20 }).blobRadius).toBe(50)
  })

  it('applies defaults before normalising', () => {
    const s = normalizeSettings({ mode: 'hide_seek' })
    expect(s.blobRadius).toBe(60)
    expect(s.relocations).toBe(3)
  })

  it('rejects a blackout that is not shorter than the shrink interval', () => {
    const base = defaultSettings('hide_seek')
    expect(() =>
      normalizeSettings({
        ...base,
        shrink: { ...base.shrink, enabled: true, blackoutSec: 600, intervalSec: 480 },
      }),
    ).toThrow(/blackoutSec/)
  })

  it('ignores blackout length when shrinking is off', () => {
    const base = defaultSettings('hide_seek')
    expect(() =>
      normalizeSettings({
        ...base,
        shrink: { ...base.shrink, enabled: false, blackoutSec: 600, intervalSec: 480 },
      }),
    ).not.toThrow()
  })
})

describe('validation errors', () => {
  it.each([
    ['play area too small', { playArea: { center: { lat: 0, lng: 0 }, radius: 50 } }],
    ['play area too large', { playArea: { center: { lat: 0, lng: 0 }, radius: 5001 } }],
    ['too many players', { maxPlayers: 25 }],
    ['too few players', { maxPlayers: 1 }],
    ['too many denners', { dennerCount: 7 }],
    ['no denners', { dennerCount: 0 }],
    ['hide radius below minimum', { hideRadius: 19 }],
    ['hide radius above maximum', { hideRadius: 51 }],
    ['blob update below minimum', { blobUpdateSec: 4 }],
    ['zero time limit', { timeLimitSec: 0 }],
    ['bad shrink factor', { shrink: { enabled: false, factor: 1.2 } }],
    ['bad tracking mode', { tracking: 'radar' }],
  ])('rejects %s', (_label, input) => {
    expect(() => GameSettingsSchema.parse(input)).toThrow()
  })

  it('rejects a blob that cannot contain the hide circle', () => {
    expect(() => GameSettingsSchema.parse({ hideRadius: 40, blobRadius: 49 })).toThrow(
      /blobRadius/,
    )
    // 2x hideRadius is the floor even when the old +10 rule was satisfied.
    expect(() => GameSettingsSchema.parse({ hideRadius: 40, blobRadius: 70 })).toThrow(
      /blobRadius/,
    )
    expect(() => GameSettingsSchema.parse({ hideRadius: 20, blobRadius: 45 })).toThrow(
      /blobRadius/,
    )
  })

  it('rejects compass thresholds that are out of order', () => {
    expect(() =>
      GameSettingsSchema.parse({
        compass: {
          thresholds: { burning: 100, hot: 75, warm: 150, cold: 300 },
        },
      }),
    ).toThrow(/thresholds/)
  })

  it('rejects a compass that is a rangefinder rather than a coarse meter', () => {
    expect(() =>
      GameSettingsSchema.parse({
        compass: {
          thresholds: { burning: 10, hot: 12, warm: 14, cold: 16 },
        },
      }),
    ).toThrow(/burning|wide/)
    expect(() =>
      GameSettingsSchema.parse({
        compass: {
          thresholds: { burning: 30, hot: 40, warm: 45, cold: 300 },
        },
      }),
    ).toThrow(/wide/)
  })

  it('rejects a zero-length headstart', () => {
    expect(() => GameSettingsSchema.parse({ headstartSec: 0 })).toThrow()
    expect(() => GameSettingsPatchSchema.parse({ headstartSec: 0 })).toThrow()
  })
})

describe('GameSettingsPatchSchema', () => {
  it('accepts an empty patch and leaves unset fields alone', () => {
    expect(GameSettingsPatchSchema.parse({})).toEqual({})
    const patch = GameSettingsPatchSchema.parse({ maxPlayers: 16 })
    expect(patch).toEqual({ maxPlayers: 16 })
    expect(patch).not.toHaveProperty('timeLimitSec')
  })

  it('accepts a full nested section without adding defaults at the patch level', () => {
    const patch = GameSettingsPatchSchema.parse({ shrink: { enabled: true } })
    expect(patch.shrink?.enabled).toBe(true)
    expect(patch.shrink?.intervalSec).toBe(480)
  })

  it('rejects invalid patch values', () => {
    expect(() => GameSettingsPatchSchema.parse({ maxPlayers: 99 })).toThrow()
    expect(() => GameSettingsPatchSchema.parse({ blobUpdateSec: 1 })).toThrow()
  })
})

describe('PRESETS', () => {
  it('exposes the three lobby presets', () => {
    expect(Object.keys(PRESETS).sort()).toEqual([
      'battle_royale',
      'classic_manhunt',
      'quick_hs',
    ])
  })

  it('builds a short hide-and-seek preset', () => {
    const quick = normalizeSettings({ ...defaultSettings('hide_seek'), ...PRESETS.quick_hs })
    expect(quick.mode).toBe('hide_seek')
    expect(quick.headstartSec).toBe(180)
    expect(quick.timeLimitSec).toBe(1200)
  })

  it('builds a classic manhunt preset with a 10-minute headstart', () => {
    const classic = normalizeSettings({
      ...defaultSettings('manhunt'),
      ...PRESETS.classic_manhunt,
    })
    expect(classic.mode).toBe('manhunt')
    expect(classic.headstartSec).toBe(600)
    expect(classic.tracking).toBe('live_blob')
  })

  it('builds a battle-royale manhunt with shrink and zombies', () => {
    const battle = normalizeSettings({
      ...defaultSettings('manhunt'),
      ...PRESETS.battle_royale,
    })
    expect(battle.mode).toBe('manhunt')
    expect(battle.tracking).toBe('live_blob')
    expect(battle.shrink.enabled).toBe(true)
    expect(battle.zombie).toBe(true)
  })
})

describe('SETTING_HELP', () => {
  it('has a one-line explanation for every user-facing setting', () => {
    const settings = defaultSettings('manhunt')
    const paths = flattenPaths(settings)
    const missing = paths.filter((path) => !(path in SETTING_HELP))
    expect(missing).toEqual([])
  })

  it('keeps every help line short and non-empty', () => {
    for (const [key, help] of Object.entries(SETTING_HELP)) {
      expect(key.length).toBeGreaterThan(0)
      expect(help.length).toBeGreaterThan(5)
      expect(help.length).toBeLessThan(110)
      expect(help.endsWith('.')).toBe(true)
    }
  })
})
