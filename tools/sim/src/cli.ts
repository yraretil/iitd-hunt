import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { LobbyCodeSchema, PRESETS } from '@den/shared'
import type { PresetKey } from '@den/shared'
import { runHostedGame, runJoinGame } from './fleet'
import type { GameSummary, RolePlan } from './fleet'

interface CliOptions {
  server: string
  join: string | undefined
  host: boolean
  allBots: boolean
  bots: number
  roles: RolePlan
  seed: number
  speed: number
  mode: 'hide_seek' | 'manhunt'
  preset: PresetKey | undefined
  startAfter: number
  headstart: number | undefined
  timeLimit: number | undefined
  radius: number
  skill: number
  aggression: number
  geojson: string | undefined
}

function numeric(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) throw new Error(`--${name} must be a finite number`)
  return parsed
}

function integer(value: string | undefined, name: string, fallback: number): number {
  const parsed = numeric(value, name, fallback)
  if (!Number.isInteger(parsed)) throw new Error(`--${name} must be an integer`)
  return parsed
}

function parseSkill(raw: string | undefined): number {
  if (raw === undefined) return 0.65
  if (raw === 'easy') return 0.3
  if (raw === 'normal') return 0.65
  if (raw === 'hard') return 0.9
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error('--skill must be easy|normal|hard or a number from 0 to 1')
  }
  return value
}

function usage(): string {
  return [
    'Usage:',
    '  pnpm sim -- --join CODE [--server ws://localhost:8787] [--bots 6] [--roles auto|hiders|denners]',
    '  pnpm sim -- --host [--bots 6] [--mode hide_seek|manhunt] [--preset quick_hs|classic_manhunt|battle_royale]',
    '               [--start-after 60] [--headstart 20] [--time-limit 180] [--radius 650]',
    '  pnpm sim -- --all-bots [--bots 6] [--mode hide_seek|manhunt] [--headstart 20] [--time-limit 180]',
    '',
    'Options:',
    '  --server URL        Server base URL (default ws://localhost:8787)',
    '  --bots N            Number of simulated bots (default 6)',
    '  --seed N            Deterministic bot seeds (default 1)',
    '  --roles PLAN        Join-mode volunteers: auto | hiders | denners',
    '  --speed X           Movement pace, all-bot games only (default 1, max 1.8)',
    '  --preset NAME       quick_hs | classic_manhunt | battle_royale',
    '  --headstart SEC     Override the mode headstart',
    '  --time-limit SEC    Override the game time limit',
    '  --area iitd         Walk graph area (only iitd is bundled)',
    '  --radius M          Play-area radius around the IIT Delhi centre (default 650)',
    '  --skill LEVEL       easy | normal | hard | 0..1',
    '  --aggression X      0..1 (default 0.6)',
    '  --geojson PATH      Write all bot tracks as a GeoJSON FeatureCollection',
  ].join('\n')
}

function parseCli(argv: string[]): CliOptions {
  const args = argv[0] === '--' ? argv.slice(1) : argv
  const { values } = parseArgs({
    args,
    options: {
      server: { type: 'string', default: 'ws://localhost:8787' },
      join: { type: 'string' },
      host: { type: 'boolean', default: false },
      'all-bots': { type: 'boolean', default: false },
      bots: { type: 'string', default: '6' },
      roles: { type: 'string', default: 'auto' },
      seed: { type: 'string', default: '1' },
      speed: { type: 'string', default: '1' },
      mode: { type: 'string' },
      preset: { type: 'string' },
      'start-after': { type: 'string', default: '60' },
      headstart: { type: 'string' },
      'time-limit': { type: 'string' },
      radius: { type: 'string', default: '650' },
      area: { type: 'string', default: 'iitd' },
      skill: { type: 'string', default: 'normal' },
      aggression: { type: 'string', default: '0.6' },
      geojson: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
    allowPositionals: false,
    strict: true,
  })

  if (values.help) {
    console.log(usage())
    process.exit(0)
  }

  const preset = values.preset
  if (preset !== undefined && !(preset in PRESETS)) {
    throw new Error(`--preset must be one of ${Object.keys(PRESETS).join(', ')}`)
  }
  const mode = values.mode ?? (preset ? PRESETS[preset as PresetKey].mode ?? 'hide_seek' : 'hide_seek')
  if (mode !== 'hide_seek' && mode !== 'manhunt') {
    throw new Error('--mode must be hide_seek or manhunt')
  }
  const roles = values.roles
  if (roles !== 'auto' && roles !== 'hiders' && roles !== 'denners') {
    throw new Error('--roles must be auto, hiders or denners')
  }
  if (values.join && (values.host || values['all-bots'])) {
    throw new Error('--join cannot be combined with --host or --all-bots')
  }
  if (!values.join && !values.host && !values['all-bots']) {
    throw new Error('pass --join CODE, --host, or --all-bots')
  }
  if (values.join) {
    const parsed = LobbyCodeSchema.safeParse(values.join)
    if (!parsed.success) throw new Error('--join must be a six-character lobby code')
  }
  const bots = integer(values.bots, 'bots', 6)
  if (bots < 1) throw new Error('--bots must be at least 1')
  if ((values.host || values['all-bots']) && bots < 2) {
    throw new Error('hosted games need at least 2 bots (a denner and a hider)')
  }
  const speed = numeric(values.speed, 'speed', 1)
  if (speed < 0.5 || speed > 2) throw new Error('--speed must be between 0.5 and 2')
  if (speed > 1 && !values['all-bots']) {
    throw new Error('--speed above 1 is only allowed with --all-bots')
  }
  const startAfter = integer(values['start-after'], 'start-after', 60)
  if (startAfter < 0) throw new Error('--start-after must be zero or more')
  if (values.area !== 'iitd') throw new Error('--area currently supports only iitd')
  const radius = numeric(values.radius, 'radius', 650)
  if (radius < 100 || radius > 5000) throw new Error('--radius must be between 100 and 5000 m')
  const aggression = numeric(values.aggression, 'aggression', 0.6)
  if (aggression < 0 || aggression > 1) throw new Error('--aggression must be between 0 and 1')

  return {
    server: values.server,
    join: values.join,
    host: values.host,
    allBots: values['all-bots'],
    bots,
    roles,
    seed: integer(values.seed, 'seed', 1),
    speed,
    mode,
    preset: preset as PresetKey | undefined,
    startAfter,
    headstart:
      values.headstart === undefined ? undefined : integer(values.headstart, 'headstart', 300),
    timeLimit:
      values['time-limit'] === undefined
        ? undefined
        : integer(values['time-limit'], 'time-limit', 1800),
    radius,
    skill: parseSkill(values.skill),
    aggression,
    geojson: values.geojson,
  }
}

function printSummary(summary: GameSummary): void {
  const flags = summary.flags.length === 0 ? 'none' : summary.flags.join(', ')
  const errors = summary.errors.length === 0 ? 'none' : summary.errors.join(', ')
  console.log('')
  console.log(`Winner: ${summary.winner ?? 'unknown'}`)
  console.log(
    `Tags ${summary.tags} (misses ${summary.misses}) | catches ${summary.catches} | eliminations ${summary.eliminations} | flags ${flags}`,
  )
  console.log(
    `Wall time ${(summary.durationMs / 1000).toFixed(1)} s | protocol errors ${errors} | rejected intents ${summary.rejections}`,
  )
}

async function main(): Promise<void> {
  const options = parseCli(process.argv.slice(2))
  if (options.headstart !== undefined && options.headstart < 0) {
    throw new Error('--headstart must be zero or more')
  }
  if (options.timeLimit !== undefined && options.timeLimit < 60) {
    throw new Error('--time-limit must be at least 60 s')
  }

  const log = (line: string): void => console.log(line)
  let summary: GameSummary
  if (options.join) {
    summary = await runJoinGame({
      server: options.server,
      bots: options.bots,
      seed: options.seed,
      code: options.join,
      roles: options.roles,
      skill: options.skill,
      aggression: options.aggression,
      geojson: options.geojson,
      log,
    })
  } else {
    summary = await runHostedGame({
      server: options.server,
      bots: options.bots,
      seed: options.seed,
      skill: options.skill,
      aggression: options.aggression,
      speed: options.speed,
      mode: options.mode,
      preset: options.preset,
      headstartSec: options.headstart,
      timeLimitSec: options.timeLimit,
      radiusM: options.radius,
      startAfterSec: options.allBots ? 0 : options.startAfter,
      allBots: options.allBots,
      geojson: options.geojson,
      log,
    })
  }
  printSummary(summary)
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  void main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
