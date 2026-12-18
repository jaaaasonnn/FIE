import type { Page } from '@playwright/test'
import { test, expect } from '../../lib/test'
import { db } from '../../lib/db'
import type { Actor, World } from '../../lib/world'

// "Pay now" goes from a page that is already open when the booking's time to pay passes, without a reload
// (usePayByTick, src/lib/usePayByTick.ts): on the guest dashboard, the booking page and checkout. The page
// then says what it said before for a booking whose time to pay has passed. Nothing is fetched: the expiry
// job has not run, and the booking in the database is as it was.
//
// The browser's clock is Playwright's: installed at the real time (the server draws these pages from its own
// clock, so the two must agree at first), then moved on past the pay-by time.

const AHEAD_MS = 20_000

/** An instant booking, unpaid, whose time to pay ends 20 seconds from now. */
async function payableFor20s(world: World): Promise<{ guest: Actor; id: string }> {
  const host = await world.host()
  const guest = await world.guest()
  const home = await world.listing(host)
  const id = await world.mustBook(guest, home.id)
  await db.booking.update({ where: { id }, data: { payBy: new Date(Date.now() + AHEAD_MS) } })
  return { guest, id }
}

type Where = { path: (id: string) => string; payNow: (page: Page) => ReturnType<Page['getByRole']>; passed: (page: Page) => ReturnType<Page['getByText']> }
const PAGES: Record<string, Where> = {
  'the guest dashboard': {
    path: () => '/dashboard/guest',
    payNow: (page) => page.getByRole('link', { name: 'Pay now', exact: true }),
    passed: (page) => page.getByText('Not paid in time', { exact: true }),
  },
  'the booking page': {
    path: (id) => `/bookings/${id}`,
    payNow: (page) => page.getByRole('link', { name: 'Pay now', exact: true }),
    passed: (page) => page.getByRole('heading', { name: 'The time to pay has passed' }),
  },
  checkout: {
    path: (id) => `/checkout/${id}`,
    payNow: (page) => page.getByRole('button', { name: /^Pay .* Securely/ }),
    passed: (page) => page.getByRole('heading', { name: 'The time to pay has passed' }),
  },
}

// The set-up's own width, and in Chromium a phone's as well
const WIDTHS = [null, 390] as const

for (const [name, where] of Object.entries(PAGES)) {
  for (const width of WIDTHS) {
    const at = width ? ` at ${width} px` : ''

    test(`${name}${at}: Pay now goes when the time to pay passes, with no reload @core`, async ({ page, world, signIn, browserName }, testInfo) => {
      test.skip(!!width && (browserName !== 'chromium' || testInfo.project.name !== 'chromium'), 'the phone width is added in the desktop Chromium set-up only')
      if (width) await page.setViewportSize({ width, height: 844 })
      const { guest, id } = await payableFor20s(world)
      await page.clock.install({ time: new Date() })
      await signIn(guest)
      let loads = 0
      page.on('load', () => { loads++ })
      await page.goto(where.path(id))
      await expect(where.payNow(page).filter({ visible: true }).first()).toBeVisible()
      await expect(where.passed(page).filter({ visible: true })).toHaveCount(0)
      const loadsBefore = loads

      await page.clock.runFor(AHEAD_MS + 1_000)

      await expect(where.passed(page).filter({ visible: true }).first()).toBeVisible()
      await expect(where.payNow(page)).toHaveCount(0)
      expect(loads, 'the page was not loaded again').toBe(loadsBefore)
      // Only the clock moved: the booking still waits for the expiry job
      expect(await db.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'UNPAID' })
    })

    test(`${name}${at}: a tab hidden while the time to pay passes updates when it is shown again @core`, async ({ page, world, signIn, browserName }, testInfo) => {
      test.skip(!!width && (browserName !== 'chromium' || testInfo.project.name !== 'chromium'), 'the phone width is added in the desktop Chromium set-up only')
      if (width) await page.setViewportSize({ width, height: 844 })
      const { guest, id } = await payableFor20s(world)
      await page.clock.install({ time: new Date() })
      await signIn(guest)
      await page.goto(where.path(id))
      await expect(where.payNow(page).filter({ visible: true }).first()).toBeVisible()
      // Let the page finish starting first. Checkout asks for the session and the rate in the browser; an
      // answer that lands after the clock has moved redraws it, and any redraw shows the time as passed
      // (correct: it is worked out on every draw), so the hidden tab would seem to update by itself (AS48)
      await page.waitForLoadState('networkidle')

      // The tab goes to the background, and its timers stop (as a phone's do when it sleeps): the clock is
      // paused and then set past the pay-by time, which moves Date on without running any timer
      await page.clock.pauseAt(new Date(Date.now() + 1_000))
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await page.clock.setSystemTime(new Date(Date.now() + AHEAD_MS + 5_000))
      await expect(where.payNow(page).filter({ visible: true }).first(), 'nothing redraws while hidden and no timer runs').toBeVisible()

      // Shown again
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await expect(where.passed(page).filter({ visible: true }).first()).toBeVisible()
      await expect(where.payNow(page)).toHaveCount(0)
    })
  }
}
