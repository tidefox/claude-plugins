import { expect, test } from 'claude-code/testing'

import { isRateLow, MAX_SLOWDOWN, pollInterval } from './pace'

const MIN = 60_000

test('polls a run less often as it ages', () => {
  expect(pollInterval(30_000, 0, null)).toBe(30_000)
  expect(pollInterval(30_000, 9 * MIN, null)).toBe(30_000)
  expect(pollInterval(30_000, 10 * MIN, null)).toBe(60_000)
  expect(pollInterval(30_000, 29 * MIN, null)).toBe(60_000)
  expect(pollInterval(30_000, 30 * MIN, null)).toBe(120_000)
  expect(pollInterval(30_000, 600 * MIN, null)).toBe(120_000)
  // The window in the background: four times, the same way.
  expect(pollInterval(30_000, 0, null, 4)).toBe(120_000)
})

test('slows further when the rate limit is below a tenth', () => {
  expect(isRateLow({ remaining: 500, limit: 5000 })).toBe(false)
  expect(isRateLow({ remaining: 499, limit: 5000 })).toBe(true)
  expect(isRateLow(null)).toBe(false)
  expect(pollInterval(30_000, 0, { remaining: 100, limit: 5000 })).toBe(120_000)
  expect(pollInterval(30_000, 15 * MIN, { remaining: 100, limit: 5000 })).toBe(240_000)
  expect(pollInterval(30_000, 15 * MIN, { remaining: 4000, limit: 5000 })).toBe(60_000)
})

test('caps the age, rate limit and background slowdowns together at 8x', () => {
  const low = { remaining: 1, limit: 5000 }
  expect(MAX_SLOWDOWN).toBe(8)
  expect(pollInterval(30_000, 60 * MIN, low, 4)).toBe(240_000)
  expect(pollInterval(30_000, 15 * MIN, low, 4)).toBe(240_000)
  expect(pollInterval(30_000, 0, low, 4)).toBe(240_000)
  expect(pollInterval(30_000, 60 * MIN, null, 4)).toBe(240_000)
  expect(pollInterval(30_000, 15 * MIN, null, 2)).toBe(120_000)
})
