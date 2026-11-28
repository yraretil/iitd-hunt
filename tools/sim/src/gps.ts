import { offsetM } from './geo'
import type { LatLng } from './geo'
import type { Rng } from './rng'

/** A GPS fix as reported by a simulated device. */
export interface Fix {
  lat: number
  lng: number
  /** Reported 1σ accuracy in metres. */
  accuracy: number
  /** Milliseconds since the Unix epoch. */
  ts: number
  /** Reported ground speed in m/s, when available. */
  speed?: number | null
  /** Always false: simulator fixes are not mock-location fixes. */
  mocked?: boolean
}

/** Tuning for the GPS error model. */
export interface GpsOptions {
  /** Nominal 1σ accuracy for a good fix in metres. Default 4.5. */
  sigmaM?: number
  /** AR(1) correlation of the error between consecutive fixes. Default 0.9. */
  correlation?: number
  /** Probability of a bad fix with 30–80 m reported accuracy. Default 0.01. */
  badFixRate?: number
  /** Probability that a fix is missing entirely. Default 0.002. */
  dropoutRate?: number
}

function gaussian(rng: Rng): number {
  let u = 0
  let v = 0
  while (u === 0) u = rng.next()
  while (v === 0) v = rng.next()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Seeded GPS error model.
 *
 * Errors are a two-axis AR(1) random walk so consecutive fixes drift together
 * instead of jittering independently. The reported accuracy scales the error,
 * which keeps the accuracy field consistent with the actual error magnitude.
 */
export class GpsModel {
  private readonly rng: Rng
  private readonly sigmaM: number
  private readonly correlation: number
  private readonly badFixRate: number
  private readonly dropoutRate: number
  private zEast: number
  private zNorth: number

  constructor(rng: Rng, opts: GpsOptions = {}) {
    this.rng = rng
    this.sigmaM = opts.sigmaM ?? 4.5
    this.correlation = clamp(opts.correlation ?? 0.9, 0, 0.99)
    this.badFixRate = clamp(opts.badFixRate ?? 0.01, 0, 1)
    this.dropoutRate = clamp(opts.dropoutRate ?? 0.002, 0, 1)
    this.zEast = gaussian(rng)
    this.zNorth = gaussian(rng)
  }

  /**
   * Produce a fix for `truePos` at `ts`. Returns `null` for an occasional
   * dropout. `speedMps` is the true speed, or `null` when unknown.
   */
  sample(truePos: LatLng, speedMps: number | null, ts: number): Fix | null {
    const dropped = this.rng.next() < this.dropoutRate
    const bad = this.rng.next() < this.badFixRate
    const accuracy = bad
      ? 30 + this.rng.next() * 50
      : clamp(this.sigmaM + gaussian(this.rng) * 1.3, 2.5, 10)

    const rho = this.correlation
    const innovation = Math.sqrt(1 - rho * rho)
    this.zEast = rho * this.zEast + innovation * gaussian(this.rng)
    this.zNorth = rho * this.zNorth + innovation * gaussian(this.rng)

    if (dropped) return null

    const fix = offsetM(truePos, accuracy * this.zEast, accuracy * this.zNorth)
    const speed =
      speedMps === null ? null : Math.max(0, speedMps + gaussian(this.rng) * 0.15)
    return {
      lat: fix.lat,
      lng: fix.lng,
      accuracy,
      ts,
      speed,
      mocked: false,
    }
  }
}
