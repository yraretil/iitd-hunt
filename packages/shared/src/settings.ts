import { z } from 'zod'
import { DEFAULT_BAND_THRESHOLDS } from './bands'
import { CircleSchema } from './geo'
import { MAX_ACCURACY_M } from './config'

const seconds = (min: number, max: number, def: number) =>
  z.number().int().min(min).max(max).default(def)

const count = (min: number, max: number, def: number) =>
  z.number().int().min(min).max(max).default(def)

const modeSchema = z.enum(['hide_seek', 'manhunt'])

/** Play area: a circle 100-5000 m in radius. */
export const PlayAreaSchema = CircleSchema.extend({
  radius: z.number().finite().min(100).max(5000),
})

const ThresholdsSchema = z.object({
  burning: z.number().finite().min(1).max(500),
  hot: z.number().finite().min(1).max(2000),
  warm: z.number().finite().min(1).max(5000),
  cold: z.number().finite().min(1).max(10_000),
})

const CompassSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  arrow: z.boolean().default(true),
  thresholds: ThresholdsSchema.default(() => ({ ...DEFAULT_BAND_THRESHOLDS })),
  updateSec: seconds(5, 60, 5),
})

const ShrinkSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  phases: count(1, 12, 4),
  intervalSec: seconds(30, 3600, 480),
  factor: z.number().finite().min(0.1).max(0.95).default(0.6),
  minRadius: z.number().finite().min(10).max(1000).default(75),
  announceLeadSec: seconds(0, 600, 90),
  outsidePenalty: z.enum(['eliminate', 'reveal']).default('eliminate'),
  outsideGraceSec: seconds(0, 300, 30),
  blackoutSec: seconds(30, 1800, 300),
  freezeSec: seconds(0, 600, 60),
  freezeRadius: z.number().finite().min(5).max(100).default(15),
})

const LateJoinSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  as: z.enum(['hider', 'denner']).default('hider'),
  protectSec: seconds(10, 900, 180),
})

const AntiCheatSettingsSchema = z.object({
  locationOffFlagSec: seconds(5, 600, 30),
  locationOffEliminateSec: seconds(10, 3600, 120),
  mockAutoEliminate: z.boolean().default(false),
  maxSpeedMps: z.number().finite().min(1).max(100).default(12),
  speedSustainSec: seconds(1, 120, 10),
  exitDwellSec: seconds(1, 60, 10),
  maxAccuracyM: z.number().finite().min(5).max(200).default(MAX_ACCURACY_M),
})

const BleSettingsSchema = z.object({
  enabled: z.boolean().default(false),
})

const DEFAULT_SHRINK = ShrinkSettingsSchema.parse({})

const settingsFieldsSchema = z.object({
  mode: modeSchema.default('hide_seek'),
  playArea: PlayAreaSchema.nullable().default(null),
  maxPlayers: count(2, 24, 12),
  dennerCount: count(1, 6, 1),
  dennerSelection: z.enum(['host', 'random', 'volunteer']).default('host'),
  timeLimitSec: seconds(60, 14_400, 2700),
  headstartSec: seconds(1, 3600, 300),
  countCircleRadius: z.number().finite().min(5).max(200).default(15),
  hideRadius: z.number().finite().min(20).max(50).default(30),
  blobRadius: z.number().finite().min(20).max(500).default(60),
  relocations: count(0, 10, 3),
  relocationWindowSec: seconds(10, 900, 120),
  tracking: z.enum(['live_blob', 'hot_cold']).default('live_blob'),
  blobUpdateSec: seconds(5, 60, 5),
  compass: CompassSettingsSchema.default(() => CompassSettingsSchema.parse({})),
  decoys: count(0, 5, 1),
  decoyDurationSec: seconds(10, 900, 180),
  decoyMinM: z.number().finite().min(10).max(1000).default(80),
  decoyMaxM: z.number().finite().min(10).max(2000).default(200),
  decoyCompassSec: seconds(10, 600, 60),
  zombie: z.boolean().default(false),
  tagRadius: z.number().finite().min(1).max(100).default(10),
  tagConfirmSec: seconds(5, 120, 20),
  tagDisputeSec: seconds(10, 600, 60),
  tagMissCooldownSec: seconds(0, 300, 30),
  shrink: ShrinkSettingsSchema.default(() => ShrinkSettingsSchema.parse({})),
  lateJoin: LateJoinSettingsSchema.default(() => LateJoinSettingsSchema.parse({})),
  antiCheat: AntiCheatSettingsSchema.default(() => AntiCheatSettingsSchema.parse({})),
  ble: BleSettingsSchema.default(() => BleSettingsSchema.parse({})),
})

/** Full game settings. Every field has a spec default. */
/** Minimum blob radius: enough fuzz that the blob is not a hide-circle outline. */
export const MIN_BLOB_RADIUS_M = 50
/** The blob must be at least twice the hide circle's radius. */
export const MIN_BLOB_HIDE_RATIO = 2
/** Narrowest allowed compass band; keeps the meter coarse rather than a rangefinder. */
export const MIN_BAND_WIDTH_M = 20
/** Smallest `burning` threshold; below this the meter is a close-range locator. */
export const MIN_BURNING_M = 15

export const GameSettingsSchema = settingsFieldsSchema.superRefine((s, ctx) => {
  const minBlob = Math.max(MIN_BLOB_RADIUS_M, s.hideRadius * MIN_BLOB_HIDE_RATIO)
  if (s.blobRadius < minBlob) {
    ctx.addIssue({
      code: 'custom',
      path: ['blobRadius'],
      message: `blobRadius must be at least ${minBlob} (2x hideRadius, minimum ${MIN_BLOB_RADIUS_M})`,
    })
  }
  if (s.shrink.enabled && s.shrink.blackoutSec >= s.shrink.intervalSec) {
    ctx.addIssue({
      code: 'custom',
      path: ['shrink', 'blackoutSec'],
      message: 'blackoutSec must be shorter than intervalSec',
    })
  }
  const t = s.compass.thresholds
  if (!(t.burning < t.hot && t.hot < t.warm && t.warm < t.cold)) {
    ctx.addIssue({
      code: 'custom',
      path: ['compass', 'thresholds'],
      message: 'thresholds must increase: burning < hot < warm < cold',
    })
  } else if (
    t.burning < MIN_BURNING_M ||
    t.hot - t.burning < MIN_BAND_WIDTH_M ||
    t.warm - t.hot < MIN_BAND_WIDTH_M ||
    t.cold - t.warm < MIN_BAND_WIDTH_M
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['compass', 'thresholds'],
      message: `compass bands must be at least ${MIN_BAND_WIDTH_M} m wide with burning >= ${MIN_BURNING_M} m`,
    })
  }
})

export type GameSettings = z.infer<typeof GameSettingsSchema>

/** Loose input accepted by `normalizeSettings` before defaults are applied. */
export type GameSettingsInput = z.input<typeof GameSettingsSchema>

/** Top-level patch; a provided nested section replaces that whole section. */
export const GameSettingsPatchSchema = z.object({
  mode: modeSchema.optional(),
  playArea: PlayAreaSchema.nullable().optional(),
  maxPlayers: settingsFieldsSchema.shape.maxPlayers.removeDefault().optional(),
  dennerCount: settingsFieldsSchema.shape.dennerCount.removeDefault().optional(),
  dennerSelection: z.enum(['host', 'random', 'volunteer']).optional(),
  timeLimitSec: settingsFieldsSchema.shape.timeLimitSec.removeDefault().optional(),
  headstartSec: settingsFieldsSchema.shape.headstartSec.removeDefault().optional(),
  countCircleRadius: z.number().finite().min(5).max(200).optional(),
  hideRadius: z.number().finite().min(20).max(50).optional(),
  blobRadius: z.number().finite().min(20).max(500).optional(),
  relocations: settingsFieldsSchema.shape.relocations.removeDefault().optional(),
  relocationWindowSec: settingsFieldsSchema.shape.relocationWindowSec.removeDefault().optional(),
  tracking: z.enum(['live_blob', 'hot_cold']).optional(),
  blobUpdateSec: settingsFieldsSchema.shape.blobUpdateSec.removeDefault().optional(),
  compass: CompassSettingsSchema.optional(),
  decoys: settingsFieldsSchema.shape.decoys.removeDefault().optional(),
  decoyDurationSec: settingsFieldsSchema.shape.decoyDurationSec.removeDefault().optional(),
  decoyMinM: z.number().finite().min(10).max(1000).optional(),
  decoyMaxM: z.number().finite().min(10).max(2000).optional(),
  decoyCompassSec: settingsFieldsSchema.shape.decoyCompassSec.removeDefault().optional(),
  zombie: z.boolean().optional(),
  tagRadius: z.number().finite().min(1).max(100).optional(),
  tagConfirmSec: settingsFieldsSchema.shape.tagConfirmSec.removeDefault().optional(),
  tagDisputeSec: settingsFieldsSchema.shape.tagDisputeSec.removeDefault().optional(),
  tagMissCooldownSec: settingsFieldsSchema.shape.tagMissCooldownSec.removeDefault().optional(),
  shrink: ShrinkSettingsSchema.optional(),
  lateJoin: LateJoinSettingsSchema.optional(),
  antiCheat: AntiCheatSettingsSchema.optional(),
  ble: BleSettingsSchema.optional(),
})

export type GameSettingsPatch = z.infer<typeof GameSettingsPatchSchema>

/**
 * Applies spec defaults, then the two auto-fixable cross-field rules:
 * relocations are forced to 0 for shrinking hide-and-seek, and blobRadius is
 * raised to the privacy floor (2x hideRadius, at least 50 m). Remaining
 * cross-field problems are returned as validation errors.
 */
export function normalizeSettings(input: GameSettingsInput): GameSettings {
  const s = settingsFieldsSchema.parse(input)
  if (s.shrink.enabled && s.mode === 'hide_seek') s.relocations = 0
  const minBlob = Math.max(MIN_BLOB_RADIUS_M, s.hideRadius * MIN_BLOB_HIDE_RATIO)
  if (s.blobRadius < minBlob) s.blobRadius = minBlob
  return GameSettingsSchema.parse(s)
}

/** Mode defaults; manhunt starts with a 10-minute headstart, hide-and-seek 5. */
export function defaultSettings(mode: GameSettings['mode']): GameSettings {
  return normalizeSettings({ mode, headstartSec: mode === 'manhunt' ? 600 : 300 })
}

/** Named lobby presets. Apply on top of `defaultSettings` and normalise. */
export type PresetKey = 'quick_hs' | 'classic_manhunt' | 'battle_royale'

export const PRESETS: Record<PresetKey, Partial<GameSettings>> = {
  quick_hs: {
    mode: 'hide_seek',
    headstartSec: 180,
    timeLimitSec: 1200,
    relocations: 2,
    relocationWindowSec: 90,
  },
  classic_manhunt: {
    mode: 'manhunt',
    headstartSec: 600,
    timeLimitSec: 2700,
    tracking: 'live_blob',
  },
  battle_royale: {
    mode: 'manhunt',
    headstartSec: 600,
    timeLimitSec: 2700,
    tracking: 'live_blob',
    zombie: true,
    shrink: { ...DEFAULT_SHRINK, enabled: true },
  },
}

/** One-line explanations for every user-facing setting, keyed by field path. */
export const SETTING_HELP: Record<string, string> = {
  mode: 'Hide and seek locks hiders in place; manhunt keeps everyone moving.',
  playArea: 'The outer circle everyone must stay inside.',
  maxPlayers: 'Most players allowed in the lobby.',
  dennerCount: 'How many players start as denners.',
  dennerSelection: 'How denners are chosen: host pick, random, or volunteers.',
  timeLimitSec: 'Maximum game length in seconds.',
  headstartSec: 'How long hiders get before denners are released.',
  countCircleRadius: 'How far denners may wander while counting.',
  hideRadius: 'Radius of the circle a hider locks into.',
  blobRadius: 'Radius of the fuzzy circle denners see instead of a hider.',
  relocations: 'How many times each hider may move to a new hiding spot.',
  relocationWindowSec: 'Time allowed to pick a new spot while relocating.',
  tracking: 'Live blobs, or only hot/cold distance and direction.',
  blobUpdateSec: 'How often blob positions refresh.',
  'compass.enabled': 'Show the hot/cold distance meter.',
  'compass.arrow': 'Show the coarse direction arrow.',
  'compass.thresholds': 'Distance limits for each hot/cold band, in metres.',
  'compass.thresholds.burning': 'Distance below which the meter reads burning.',
  'compass.thresholds.hot': 'Distance below which the meter reads hot.',
  'compass.thresholds.warm': 'Distance below which the meter reads warm.',
  'compass.thresholds.cold': 'Distance below which the meter reads cold.',
  'compass.updateSec': 'How often the compass reading refreshes.',
  decoys: 'How many fake blobs each hider can place.',
  decoyDurationSec: 'How long a decoy stays on the map.',
  decoyMinM: 'Closest a decoy may be placed to the hider.',
  decoyMaxM: 'Furthest a decoy may be placed from the hider.',
  decoyCompassSec: 'How long a decoy diverts the compass in hot/cold mode.',
  zombie: 'Caught hiders join the denners instead of spectating.',
  tagRadius: 'How close a denner must be to tag a hider.',
  tagConfirmSec: 'Time before a tag confirms if the hider does not respond.',
  tagDisputeSec: 'Time the host has to rule on a dispute before the tag stands.',
  tagMissCooldownSec: 'Cooldown after a missed tag.',
  'shrink.enabled': 'Slowly shrink the playable area during the game.',
  'shrink.phases': 'How many times the zone shrinks.',
  'shrink.intervalSec': 'Time between zone shrinks.',
  'shrink.factor': 'Each new zone radius as a fraction of the previous one.',
  'shrink.minRadius': 'The zone never shrinks below this radius.',
  'shrink.announceLeadSec': 'How early the next zone is shown.',
  'shrink.outsidePenalty': 'Whether leaving the zone eliminates or reveals you.',
  'shrink.outsideGraceSec': 'Time outside the zone before the penalty applies.',
  'shrink.blackoutSec': 'Hide-and-seek blackout length after each shrink.',
  'shrink.freezeSec': 'How long denners are frozen during blackout.',
  'shrink.freezeRadius': 'Radius denners must stay within while frozen.',
  'lateJoin.enabled': 'Allow players to join after the game starts.',
  'lateJoin.as': 'Role given to late joiners.',
  'lateJoin.protectSec': 'How long late-joining hiders stay hidden and untaggable.',
  'antiCheat.locationOffFlagSec': 'Time without a location update before flagging.',
  'antiCheat.locationOffEliminateSec': 'Time without location before elimination.',
  'antiCheat.mockAutoEliminate': 'Eliminate players who report a mock location.',
  'antiCheat.maxSpeedMps': 'Speed above which a player is flagged.',
  'antiCheat.speedSustainSec': 'How long impossible speed must last to flag.',
  'antiCheat.exitDwellSec': 'How long outside a circle counts as leaving it.',
  'antiCheat.maxAccuracyM': 'Fixes less accurate than this are ignored for rules.',
  'ble.enabled': 'Use Bluetooth proximity to verify tags.',
}
