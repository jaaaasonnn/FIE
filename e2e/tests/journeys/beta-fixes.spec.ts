import crypto from 'crypto'
import type { Page } from '@playwright/test'
import { test, expect } from '../../lib/test'
import { db } from '../../lib/db'
import { audit } from '../../lib/phoneFit'
import { resultCount, searchFor } from '../../pages'
import type { Actor, World } from '../../lib/world'

// beta-fixes: what the manual walkthrough of the beta found, item by item.
//  1. the host dashboard's "Avg Rating" is over the reviews themselves ("New" with none);
//  2. the host bookings page says what the payout code does: no payout on a cancelled booking, and the refund;
//  3. a cancelled booking on the guest's side shows what was paid and refunded, never "Total due now";
//  4. a trust score of 0 (no score yet) is not shown;
//  5. a search for a city outside Greater Accra opens the map on that city's region, so its pins are on it;
//  6. "1 Bedroom", "New" on desktop search cards, the wishlist's rating to one decimal, no "Download Receipt",
//     and the guest names Monthly and Long-Term on the listing page.
// Each test sets its own screen width, so it runs in the Chromium set-up only.

const WIDTHS = [320, 360, 390, 430]
const only = () => test.skip(test.info().project.name !== 'chromium', 'each test sets its own widths')
const statCard = (page: Page, label: string) => page.locator('div.p-5', { has: page.locator(`p[title="${label}"]`) }).first()
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

/** A paid $45 x 2 night stay ($90, no deposit) under Moderate, 4 days ahead, cancelled by the guest: half the stay comes back */
async function cancelledHalf(world: World, host: Actor) {
  const guest = await world.guest()
  const home = await world.listing(host, { priceNightly: 45, damageDeposit: 0, cancellationPolicy: 'MODERATE' })
  const { id } = await world.paidBooking(guest, home.id, { checkIn: day(4), checkOut: day(6) })
  const preview = (await guest.call('GET', `/api/bookings/${id}/cancellation`)).json.preview
  expect(preview.quote.total).toBe(45)
  const done = await guest.call('PATCH', `/api/bookings/${id}`, { action: 'cancel', expectedRefund: 45 })
  expect(done.status, done.text).toBe(200)
  return { guest, home, id }
}

test.describe('beta walkthrough fixes', () => {
  test('1. the host dashboard averages the reviews themselves; a host with none sees "New"', async ({ page, world, signIn }) => {
    only()
    const host = await world.host()
    const reviewed = await world.listing(host)
    const fresh = await world.listing(host)
    // As the reviews route leaves it: the average to two decimals and the count
    await db.listing.update({ where: { id: reviewed.id }, data: { avgRating: 4.67, reviewCount: 6 } })
    await signIn(host)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/dashboard/host')
    const avg = statCard(page, 'Avg Rating')
    await expect(avg).toContainText('4.7')
    await expect(avg).toContainText('6 reviews')
    await expect(avg).not.toContainText('2.3') // the old figure: (4.67 + 0) / 2
    // The new home's own card says New, not 0.0
    const freshCard = page.locator('div', { has: page.getByRole('heading', { name: fresh.title, exact: true }) }).filter({ hasText: 'reviews' }).last()
    await expect(freshCard).toContainText('New')
    await expect(freshCard).not.toContainText('0.0')

    const newHost = await world.host()
    await world.listing(newHost)
    await signIn(newHost)
    await page.goto('/dashboard/host')
    await expect(statCard(page, 'Avg Rating')).toContainText('New')
  })

  test('2. a cancelled booking earns the host nothing and shows the refund; a part-refunded dispute earns its share', async ({ page, world, signIn }) => {
    only()
    test.setTimeout(120_000)
    const host = await world.host()
    const { guest } = await cancelledHalf(world, host)
    // A standing stay whose guest had half the stay back after a dispute: the host's share of what is left
    const standingGuest = await world.guest()
    const home = await world.listing(host, { priceNightly: 45, damageDeposit: 0 })
    const standing = await world.paidBooking(standingGuest, home.id, { checkIn: day(10), checkOut: day(12) })
    const payment = await db.payment.findFirstOrThrow({ where: { bookingId: standing.id } })
    await db.refund.create({ data: { bookingId: standing.id, paymentId: payment.id, reason: 'DISPUTE_PARTIAL', stayRefund: 45, serviceFeeRefund: 0, depositRefund: 0, amount: 45, status: 'PENDING' } })

    await signIn(host)
    for (const width of [1280, ...WIDTHS]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/dashboard/host/bookings')
      const cancelledRow = page.locator('div.soft-panel', { hasText: guest.name })
      await expect(cancelledRow).toContainText('Booking cancelled: no payout')
      await expect(cancelledRow).toContainText('Guest refunded $45.00 of $90.00')
      await expect(cancelledRow).not.toContainText('You earn')
      const standingRow = page.locator('div.soft-panel', { hasText: standingGuest.name })
      await expect(standingRow).toContainText('You earn $40.50 after commission')
      if (width < 768) expect(await audit(page, `${width}px host bookings`)).toEqual([])
    }
  })

  test('3. the guest sees what was paid and refunded on a cancelled booking, never "Total due now"', async ({ page, world, signIn }) => {
    only()
    test.setTimeout(120_000)
    const host = await world.host()
    const { guest, home, id } = await cancelledHalf(world, host)
    // And one that ended before it was paid
    const unpaid = await world.mustBook(guest, home.id, { checkIn: day(20), checkOut: day(22) })
    expect((await guest.call('PATCH', `/api/bookings/${unpaid}`, { action: 'cancel', expectedRefund: 0 })).status).toBe(200)

    await signIn(guest)
    for (const width of [1280, ...WIDTHS]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/dashboard/guest')
      const cards = page.locator('div.soft-panel.overflow-hidden', { hasText: home.title })
      await expect(cards).toHaveCount(2)
      await expect(cards.filter({ hasText: 'Total paid' })).toContainText('$90.00')
      await expect(cards.filter({ hasText: 'Total paid' })).toContainText('$45.00')
      await expect(cards.filter({ hasText: 'Nothing was charged.' })).toHaveCount(1)
      await expect(page.getByText('Total due now')).toHaveCount(0)
      if (width < 768) expect(await audit(page, `${width}px guest dashboard`)).toEqual([])
    }
    // Once Paystack has returned the money, as refunds.ts leaves it: still what was paid, never due
    await db.booking.update({ where: { id }, data: { paymentStatus: 'PARTIALLY_REFUNDED' } })
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/dashboard/guest')
      const card = page.locator('div.soft-panel.overflow-hidden', { hasText: home.title }).filter({ hasText: '$45.00' })
      await expect(card).toContainText('Total paid')
      await expect(card).toContainText('$90.00')
      await expect(page.getByText('Total due now')).toHaveCount(0)
    }
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto(`/bookings/${id}`)
    await expect(page.getByText('Total paid', { exact: true })).toBeVisible()
    await page.goto(`/bookings/${unpaid}`)
    await expect(page.getByText('Total, not charged', { exact: true })).toBeVisible()
    await expect(page.getByText('Total due now')).toHaveCount(0)
  })

  test('4. a trust score of 0 is not shown anywhere a person sees it; a real one is', async ({ page, world, signIn }) => {
    only()
    const host = await world.host()
    const home = await world.listing(host)
    const guest = await world.guest()
    await world.mustBook(guest, home.id)
    await signIn(guest)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`/listings/${home.id}`)
    await expect(page.getByRole('heading', { name: home.title, level: 1 })).toBeVisible()
    await expect(page.getByText(/Trust score/)).toHaveCount(0)
    await page.goto('/dashboard/guest')
    await expect(page.getByText(home.title).first()).toBeVisible()
    await expect(page.getByText(/Trust Score|\/100/)).toHaveCount(0)
    await page.goto(`/profile/${host.id}`)
    await expect(page.getByText(host.name).first()).toBeVisible()
    await expect(page.getByText('Trust', { exact: true })).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto('/dashboard/guest')
    await expect(page.locator('dl dt', { hasText: 'Bookings' })).toBeVisible()
    await expect(page.locator('dl dt', { hasText: 'Trust' })).toHaveCount(0)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      expect(await audit(page, `${width}px guest dashboard, no trust score`)).toEqual([])
    }
    await signIn(host)
    await page.goto('/dashboard/host/bookings')
    await expect(page.locator('div.soft-panel', { hasText: guest.name })).toBeVisible()
    await expect(page.getByText(/Trust: /)).toHaveCount(0)

    // Once a score exists it is shown
    await db.user.update({ where: { id: host.id }, data: { trustScore: 40 } })
    await db.user.update({ where: { id: guest.id }, data: { trustScore: 40 } })
    await page.reload()
    await expect(page.getByText('Trust: 40/100')).toBeVisible()
    await signIn(guest)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`/listings/${home.id}`)
    await expect(page.getByText(/Trust score\s*40\s*\/100/)).toBeVisible()
    await page.goto('/dashboard/guest')
    await expect(statCard(page, 'Trust Score')).toContainText('40/100')
  })

  test('5. a search for a city outside Greater Accra opens the map on it, with its pins', async ({ page, world }) => {
    only()
    const host = await world.host()
    const city = `Takoradi${crypto.randomBytes(4).toString('hex')}`
    // Near Takoradi (Western region), far outside the map's first view of Accra
    // (far enough apart not to be one cluster)
    const a = await world.listing(host, { city, region: 'Western', lat: 4.901, lng: -1.741 - 0.03 })
    const b = await world.listing(host, { city, region: 'Western', lat: 4.906, lng: -1.741 + 0.03 })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/search')
    await searchFor(page, city)
    await expect(resultCount(page, 2)).toBeVisible()
    await expect(page.locator('canvas.maplibregl-canvas:visible').first()).toBeVisible({ timeout: 20_000 })
    await expect(page.locator(`[data-map-pin="${a.id}"]`)).toBeVisible()
    await expect(page.locator(`[data-map-pin="${b.id}"]`)).toBeVisible()
  })

  test('6. copy: one bedroom, New on desktop search, the wishlist to one decimal, no receipt button, Monthly and Long-Term', async ({ page, world, signIn }) => {
    only()
    const host = await world.host()
    const city = `Sekondi${crypto.randomBytes(4).toString('hex')}`
    const home = await world.listing(host, { city, rentalModes: ['SHORT_STAY', 'TEMP_STAY', 'PERMANENT'], priceNightly: 50, priceMonthly: 900, priceAnnual: 10000 })
    await db.listing.update({ where: { id: home.id }, data: { bedrooms: 1, bathrooms: 1, maxGuests: 1 } })
    const rated = await world.listing(host, { city })
    await db.listing.update({ where: { id: rated.id }, data: { avgRating: 4.67, reviewCount: 3 } })
    const guest = await world.guest()
    await signIn(guest)

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`/listings/${home.id}`)
    for (const words of ['1 Bedroom', '1 Bathroom', 'Up to 1 guest']) await expect(page.getByText(words, { exact: true })).toBeVisible()
    await expect(page.getByText(/1 Bedrooms|1 Bathrooms|1 guests/)).toHaveCount(0)
    await expect(page.getByText('Monthly', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Long-Term', { exact: true }).first()).toBeVisible()
    await expect(page.getByText(/Temporary Stay|Permanent Rental/)).toHaveCount(0)
    // No reviews yet: the header under the title says New, not 0.0 (0 reviews)
    const header = page.getByRole('heading', { name: home.title, level: 1 }).locator('xpath=following-sibling::div[1]')
    await expect(header).toContainText('New')
    await expect(header).not.toContainText('0.0')
    await expect(header).not.toContainText('0 reviews')

    await page.goto('/search')
    await searchFor(page, city)
    await expect(resultCount(page, 2)).toBeVisible()
    const cardTop = (title: string) => page.getByRole('heading', { name: title, exact: true }).filter({ visible: true }).locator('xpath=..')
    await expect(cardTop(home.title)).toContainText('New')
    await expect(cardTop(home.title)).not.toContainText('0.0')
    await expect(cardTop(rated.title)).toContainText('4.7')

    expect((await guest.call('POST', '/api/wishlists', { listingId: rated.id })).status).toBeLessThan(300)
    await page.goto('/dashboard/guest/wishlist')
    const saved = page.locator('div', { has: page.getByRole('heading', { name: rated.title, exact: true }) }).last()
    await expect(saved).toContainText('4.7')
    await expect(saved).not.toContainText('4.67')

    const booking = await world.paidBooking(guest, home.id)
    await page.goto(`/bookings/${booking.id}`)
    await expect(page.getByRole('link', { name: 'My Bookings' })).toBeVisible()
    await expect(page.getByText('Download Receipt')).toHaveCount(0)
  })
})
