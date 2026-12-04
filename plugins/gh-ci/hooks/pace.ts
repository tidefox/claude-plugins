/** GitHub's REST rate limit as its response headers last reported it. */
export type RateLimit = { remaining: number; limit: number }

/** CI this old is polled at the configured interval, then slower. */
export const FULL_PACE_MS = 10 * 60 * 1000
export const OLD_PACE_MS = 30 * 60 * 1000
/** Below this share of the hourly limit left, polling slows. */
export const LOW_RATE = 0.1
export const LOW_RATE_SLOWDOWN = 4

/** Whether the REST rate limit is nearly spent. */
export const isRateLow = (rate: RateLimit | null) => rate !== null && rate.limit > 0 && rate.remaining / rate.limit < LOW_RATE

/** The most any mix of slowdowns waits, as a multiple of the configured interval. */
export const MAX_SLOWDOWN = 8

/**
 * How long to wait before polling a run `ageMs` old: `base` for its first 10 minutes, double
 * until 30, four times after; four times more while the rate limit is low, and four times more
 * with the window in the background (`slowdown`). Together never past 8 times `base`.
 */
export function pollInterval(base: number, ageMs: number, rate: RateLimit | null, slowdown = 1): number {
  const aged = ageMs < FULL_PACE_MS ? 1 : ageMs < OLD_PACE_MS ? 2 : 4
  return base * Math.min(MAX_SLOWDOWN, aged * (isRateLow(rate) ? LOW_RATE_SLOWDOWN : 1) * slowdown)
}
