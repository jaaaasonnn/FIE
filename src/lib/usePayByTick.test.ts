import { describe, expect, it } from 'vitest'
import { MAX_TIMER_MS, nextPayBy, tickDelay } from './usePayByTick'
import { pastPayBy } from './payDeadline'

// The sums behind usePayByTick: which pay-by time to wait for, and how long a timer may wait for it.
// The hook's redraws on the three pages are covered end to end in e2e/tests/journeys/pay-by-passes.spec.ts.

const NOW = new Date('2027-03-01T10:00:00Z').getTime()
const MIN = 60 * 1000
const DAY = 24 * 60 * MIN

describe('nextPayBy', () => {
  it('is the earliest pay-by time still to come', () => {
    expect(nextPayBy([new Date(NOW + 30 * MIN), new Date(NOW + 5 * MIN), new Date(NOW + 60 * MIN)], NOW)).toBe(NOW + 5 * MIN)
  })

  it('leaves out times already passed, and bookings with none', () => {
    expect(nextPayBy([new Date(NOW - MIN), null, undefined, new Date(NOW + 20 * MIN)], NOW)).toBe(NOW + 20 * MIN)
  })

  it('is null when nothing is still to come', () => {
    expect(nextPayBy([], NOW)).toBeNull()
    expect(nextPayBy([null, undefined], NOW)).toBeNull()
    expect(nextPayBy([new Date(NOW - 1)], NOW)).toBeNull()
  })

  it('counts a pay-by time that is now as still to come: it has not passed until the clock is beyond it', () => {
    expect(pastPayBy(new Date(NOW), new Date(NOW))).toBe(false)
    expect(nextPayBy([new Date(NOW)], NOW)).toBe(NOW)
  })

  it('reads the strings the booking API gives, and ignores one that is not a date', () => {
    expect(nextPayBy([new Date(NOW + MIN).toISOString(), 'not a date'], NOW)).toBe(NOW + MIN)
  })
})

describe('tickDelay', () => {
  it('waits until 1 ms after the pay-by time, when the page reads it as passed', () => {
    const at = NOW + 20_000
    expect(tickDelay(at, NOW)).toBe(20_001)
    expect(pastPayBy(new Date(at), new Date(NOW + tickDelay(at, NOW)))).toBe(true)
    expect(pastPayBy(new Date(at), new Date(NOW + tickDelay(at, NOW) - 1))).toBe(false)
  })

  it('is never negative', () => {
    expect(tickDelay(NOW - 5_000, NOW)).toBe(0)
  })

  it('is capped at 2^31-1 ms, the most a browser timer can wait', () => {
    expect(MAX_TIMER_MS).toBe(2_147_483_647)
    expect(tickDelay(NOW + 30 * DAY, NOW)).toBe(MAX_TIMER_MS)
    expect(tickDelay(NOW + MAX_TIMER_MS - 1, NOW)).toBe(MAX_TIMER_MS)
    expect(tickDelay(NOW + MAX_TIMER_MS - 2, NOW)).toBe(MAX_TIMER_MS - 1)
  })
})
