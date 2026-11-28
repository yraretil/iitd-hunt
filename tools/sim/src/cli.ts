import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { runSimulation, toGeoJSON } from './simulate'
import type { SimArea } from './simulate'

interface CliOptions {
  bots: number
  area: SimArea
  seed: number
  minutes: number
  out: string
  radius: number | undefined
  hz: number
}

function numeric(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) throw new Error(`--${name} must be a finite number`)
  return parsed
}

function parseCli(argv: string[]): CliOptions {
  // pnpm forwards a literal `--` from `pnpm start -- --bots ...`.
  const args = argv[0] === '--' ? argv.slice(1) : argv
  const { values } = parseArgs({
    args,
    options: {
      bots: { type: 'string', default: '6' },
      area: { type: 'string', default: 'iitd' },
      seed: { type: 'string', default: '1' },
      minutes: { type: 'string', default: '5' },
      out: { type: 'string', default: 'sim-out.geojson' },
      radius: { type: 'string' },
      hz: { type: 'string', default: '1' },
    },
    allowPositionals: false,
    strict: true,
  })

  const area = values.area
  if (area !== 'iitd' && area !== 'grid') {
    throw new Error(`--area must be "iitd" or "grid" (got ${String(area)})`)
  }
  const bots = numeric(values.bots, 'bots', 6)
  if (!Number.isInteger(bots) || bots < 1) throw new Error('--bots must be a positive integer')
  const minutes = numeric(values.minutes, 'minutes', 5)
  if (!(minutes > 0)) throw new Error('--minutes must be positive')
  const hz = numeric(values.hz, 'hz', 1)
  if (!(hz > 0)) throw new Error('--hz must be positive')

  return {
    bots,
    area,
    seed: Math.trunc(numeric(values.seed, 'seed', 1)),
    minutes,
    out: values.out,
    radius: values.radius === undefined ? undefined : numeric(values.radius, 'radius', 0),
    hz,
  }
}

function main(): void {
  const opts = parseCli(process.argv.slice(2))
  const started = Date.now()
  const result = runSimulation({
    botCount: opts.bots,
    seed: opts.seed,
    minutes: opts.minutes,
    hz: opts.hz,
    area: opts.area,
    radiusM: opts.radius,
  })
  const outPath = resolve(opts.out)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify(toGeoJSON(result)))

  console.log(
    `@den/sim: ${opts.bots} bots, ${opts.minutes} min, seed ${opts.seed}, area ${opts.area}`,
  )
  for (const bot of result.bots) {
    const meanAccuracy =
      bot.fixes.length === 0
        ? 0
        : bot.fixes.reduce((sum, fix) => sum + fix.accuracy, 0) / bot.fixes.length
    console.log(
      `  ${bot.id}  ${bot.role}/${bot.behaviour}  ` +
        `${bot.distanceM.toFixed(0).padStart(5)} m  ` +
        `mean accuracy ${meanAccuracy.toFixed(1)} m  ` +
        `${bot.fixes.length} fixes`,
    )
  }
  const fixes = result.bots.reduce((sum, bot) => sum + bot.fixes.length, 0)
  const elapsed = ((Date.now() - started) / 1000).toFixed(2)
  console.log(`wrote ${result.bots.length} tracks + ${fixes} fixes to ${outPath} (${elapsed}s)`)
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main()
}
