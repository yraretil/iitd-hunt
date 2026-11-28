/**
 * Wall-clock abstraction for game time.
 *
 * Production runs at scale 1 (game time == wall time). Integration tests run a
 * compressed game by scaling elapsed real time; `tickMs` is reduced so each
 * tick still advances by one game second. Keeping time in one object means the
 * only difference between a test run and production is configuration.
 */
export class Clock {
  private readonly wallStart: number
  private readonly gameStart: number

  constructor(
    readonly timeScale = 1,
    startAt = Date.now(),
  ) {
    if (!Number.isFinite(timeScale) || timeScale <= 0) {
      throw new Error(`timeScale must be positive, got ${timeScale}`)
    }
    this.wallStart = Date.now()
    this.gameStart = startAt
  }

  /** Current game time, ms epoch. */
  now(): number {
    return this.gameStart + (Date.now() - this.wallStart) * this.timeScale
  }
}
