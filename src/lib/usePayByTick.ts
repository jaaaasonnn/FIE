'use client'

import { useEffect, useState } from 'react'

// Redraws a page when a pay-by time passes, so "Pay now" goes from a page that is already open without a
// reload. The pages work their pay state out from the clock as they draw (payState in lib/payDeadline.ts);
// this only makes them draw again at the right moment:
//   - once, just after the next pay-by time still to come;
//   - whenever the tab is shown again or the window takes focus, because a hidden tab's timers are slowed
//     or stopped and a phone may have slept through the moment.
// Nothing is fetched: the booking is as it was, only the clock has moved. The expiry job ends the booking
// later; until a page is loaded again it keeps saying the time to pay has passed.

type PayBy = string | Date | null | undefined

/** The longest a browser timer can wait (2^31-1 ms, about 24.8 days); a longer one fires at once. */
export const MAX_TIMER_MS = 2 ** 31 - 1

/** The earliest pay-by time after `now`, in ms, or null when none is still to come. */
export function nextPayBy(payBys: readonly PayBy[], now: number): number | null {
  let next: number | null = null
  for (const payBy of payBys) {
    if (!payBy) continue
    const at = new Date(payBy).getTime()
    if (!Number.isFinite(at) || at < now) continue
    if (next === null || at < next) next = at
  }
  return next
}

/**
 * How long to wait from `now` for the moment `at` has passed. A pay-by time has passed only once the clock
 * is beyond it (pastPayBy), hence the 1 ms. Never past what a timer can hold: a timer that fires early
 * only draws the page again, which sets the next one.
 */
export function tickDelay(at: number, now: number): number {
  return Math.min(Math.max(at - now + 1, 0), MAX_TIMER_MS)
}

/**
 * Draws the calling component again when the next of these pay-by times passes, and when the page is shown
 * again or takes focus. Pass one booking's payBy, or every payBy on a page: the earliest still to come is
 * the one waited for.
 */
export function usePayByTick(payBy: PayBy | readonly PayBy[]): void {
  const [tick, setTick] = useState(0)
  const list = Array.isArray(payBy) ? payBy : [payBy as PayBy]
  // One string for the effect to compare, so a new array with the same times sets no new timer
  const key = list.map((p) => (p ? new Date(p).getTime() : '')).join(',')

  useEffect(() => {
    const times = key ? key.split(',').map((t) => (t ? Number(t) : null)) : []
    const now = Date.now()
    const next = nextPayBy(times.map((t) => (t === null ? null : new Date(t))), now)
    if (next === null) return
    const timer = setTimeout(() => setTick((n) => n + 1), tickDelay(next, now))
    return () => clearTimeout(timer)
  }, [key, tick])

  useEffect(() => {
    const redraw = () => { if (document.visibilityState === 'visible') setTick((n) => n + 1) }
    document.addEventListener('visibilitychange', redraw)
    window.addEventListener('focus', redraw)
    return () => {
      document.removeEventListener('visibilitychange', redraw)
      window.removeEventListener('focus', redraw)
    }
  }, [])
}
