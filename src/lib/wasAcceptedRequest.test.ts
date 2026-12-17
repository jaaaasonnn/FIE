import { describe, expect, it } from 'vitest'
import {
  ACCEPTED_PAY_WINDOW_MS, ACCEPTED_REQUEST_SLACK_MS, INSTANT_PAY_WINDOW_MS, endOfCheckInDay, payDeadline, wasAcceptedRequest,
} from './payDeadline'

// Which kind of unpaid booking expired: an instant booking (payBy at most an hour after it was made) or a
// request the host accepted (payBy 24 hours after the host accepted it). Nothing stores which it was.

const MADE = new Date('2027-03-01T09:00:00Z')
const after = (ms: number) => new Date(MADE.getTime() + ms)
const CHECK_IN = new Date('2027-03-20T12:00:00Z')

describe('wasAcceptedRequest', () => {
  it('an instant booking is not an accepted request: its payBy is an hour after it was made', () => {
    expect(wasAcceptedRequest({ createdAt: MADE, payBy: payDeadline('INSTANT', CHECK_IN, MADE) })).toBe(false)
  })

  it('a request accepted at once is an accepted request: its payBy is 24 hours on', () => {
    expect(wasAcceptedRequest({ createdAt: MADE, payBy: payDeadline('ACCEPTED', CHECK_IN, MADE) })).toBe(true)
  })

  it('a request accepted two days after it was made is an accepted request', () => {
    expect(wasAcceptedRequest({ createdAt: MADE, payBy: after(48 * 60 * 60 * 1000 + ACCEPTED_PAY_WINDOW_MS) })).toBe(true)
  })

  it.each([
    ['exactly the hour', INSTANT_PAY_WINDOW_MS, false],
    ['the hour and a few seconds (the database\'s clock ahead of the app\'s)', INSTANT_PAY_WINDOW_MS + 4_000, false],
    ['the hour and the slack exactly', INSTANT_PAY_WINDOW_MS + ACCEPTED_REQUEST_SLACK_MS, false],
    ['1 ms past the hour and the slack', INSTANT_PAY_WINDOW_MS + ACCEPTED_REQUEST_SLACK_MS + 1, true],
    ['under the hour (an instant booking cut short by the end of the check-in day)', 20 * 60 * 1000, false],
  ])('payBy %s after it was made', (_label, held, accepted) => {
    expect(wasAcceptedRequest({ createdAt: MADE, payBy: after(held) })).toBe(accepted)
  })

  it('reads strings as the booking API gives them', () => {
    expect(wasAcceptedRequest({ createdAt: MADE.toISOString(), payBy: after(ACCEPTED_PAY_WINDOW_MS).toISOString() })).toBe(true)
    expect(wasAcceptedRequest({ createdAt: MADE.toISOString(), payBy: after(INSTANT_PAY_WINDOW_MS).toISOString() })).toBe(false)
  })

  it('a booking with no payBy was never given a time to pay, so it is not an accepted request', () => {
    expect(wasAcceptedRequest({ createdAt: MADE, payBy: null })).toBe(false)
    expect(wasAcceptedRequest({ createdAt: MADE })).toBe(false)
  })

  it('the same-hour edge case: a request made late on its check-in day and accepted at once reads as instant', () => {
    // Made 40 minutes before the check-in day ends: accepting it gives a payBy at the end of the day
    const checkIn = new Date('2027-03-01T12:00:00Z')
    const made = new Date(endOfCheckInDay(checkIn).getTime() - 40 * 60 * 1000)
    const payBy = payDeadline('ACCEPTED', checkIn, made)
    expect(payBy.getTime()).toBe(endOfCheckInDay(checkIn).getTime())
    expect(wasAcceptedRequest({ createdAt: made, payBy })).toBe(false)
  })
})
