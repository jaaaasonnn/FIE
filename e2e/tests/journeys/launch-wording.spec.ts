import type { Page, Route } from '@playwright/test'
import { test, expect } from '../../lib/test'
import { db } from '../../lib/db'
import { audit } from '../../lib/phoneFit'

// launch-wording: the words people see before launch, and the desktop home page's region tiles.
//  1. "Top host" wherever "Superhost" was shown (the badge, the FAQ, How it works, the search filter, wishlists);
//  2. mobile money networks named as they are today: Telecel Cash, AT Money (AirtelTigo), and they fit on phones;
//  4. region tiles: a region with no homes is not drawn once the counts are known (see lib/regionTiles.ts);
//  5. the FAQ's payments answer, and "No longer available" on the host's bookings.
// AS39 (item 3) is in switched-off.spec.ts. Each test sets its own screen width: Chromium set-up only.

const WIDTHS = [320, 360, 390, 430]
const only = () => test.skip(test.info().project.name !== 'chromium', 'each test sets its own widths')

/** The desktop home page with the region counts answered as given (null: never answered) */
async function homeWithCounts(page: Page, counts: Record<string, number> | null) {
  await page.route('**/api/listings/region-counts', (route: Route) =>
    counts === null ? undefined : route.fulfill({ json: { counts } }))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
}
const tiles = (page: Page) => page.locator('section', { has: page.getByRole('heading', { name: 'Explore by region' }) }).locator('a[href^="/search?region="]')
const box = async (page: Page, region: string) => (await tiles(page).and(page.locator(`[href="/search?region=${encodeURIComponent(region)}"]`)).boundingBox())!

test.describe('launch wording', () => {
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  test('4. region tiles: blank while counts load; once known, no region without homes, equal tiles for one or two, the first with homes leads', async ({ page }) => {
    only()
    // Still loading: every region, with a blank line where its count goes
    await homeWithCounts(page, null)
    await expect(tiles(page)).toHaveCount(6)
    await expect(tiles(page).first()).not.toContainText('home')
    await page.unrouteAll({ behavior: 'ignoreErrors' })

    // None with homes: no section at all (drawn until the answer comes, so this waits for it)
    await homeWithCounts(page, {})
    await expect(page.getByRole('heading', { name: 'Explore by region' })).toHaveCount(0)
    await page.unrouteAll({ behavior: 'ignoreErrors' })

    // One or two: equal tiles side by side, no tall tile
    await homeWithCounts(page, { 'Greater Accra': 0, Ashanti: 3, Western: 1 })
    await expect(tiles(page)).toHaveCount(2)
    await expect(tiles(page).nth(0)).toContainText('Kumasi3 homes')
    await expect(tiles(page).nth(1)).toContainText('Takoradi1 home')
    const [a, b] = [await box(page, 'Ashanti'), await box(page, 'Western')]
    expect(Math.abs(a.width - b.width)).toBeLessThan(1)
    expect(Math.abs(a.height - b.height)).toBeLessThan(1)
    expect(Math.abs(a.y - b.y)).toBeLessThan(1)
    await page.unrouteAll({ behavior: 'ignoreErrors' })

    // Three or more: today's layout, led by the first region that has homes, at full height
    await homeWithCounts(page, { 'Greater Accra': 0, Ashanti: 2, Western: 4, Central: 1, Northern: 5 })
    await expect(tiles(page)).toHaveCount(4)
    await expect(tiles(page).and(page.locator('[href="/search?region=Greater%20Accra"]'))).toHaveCount(0)
    const lead = await box(page, 'Ashanti')
    const second = await box(page, 'Western')
    expect(lead.height).toBeGreaterThan(second.height * 1.5)
    expect(lead.width).toBeGreaterThan(second.width)
  })

  test('1. Top host on the listing, search filter, wishlist, FAQ and How it works; never Superhost', async ({ page, world, signIn }) => {
    only()
    const host = await world.host()
    await db.user.update({ where: { id: host.id }, data: { isSuperhost: true } })
    const home = await world.listing(host)
    const guest = await world.guest()
    expect((await guest.call('POST', '/api/wishlists', { listingId: home.id })).status).toBeLessThan(300)
    await signIn(guest)
    await page.setViewportSize({ width: 1280, height: 900 })

    await page.goto(`/listings/${home.id}`)
    await expect(page.getByRole('heading', { name: home.title, level: 1 })).toBeVisible()
    await expect(page.getByText('Top host').first()).toBeVisible()
    await page.goto('/dashboard/guest/wishlist')
    await expect(page.getByText(home.title).first()).toBeVisible()
    await expect(page.getByText('Top host').first()).toBeVisible()
    await page.goto('/search')
    await page.getByRole('button', { name: 'Filters', exact: true }).filter({ visible: true }).first().click()
    await expect(page.getByLabel('Top host')).toBeVisible()
    await page.goto('/faq')
    await page.getByRole('button', { name: 'What is Top host status?' }).click()
    await expect(page.getByText('It shows as a gold badge on your profile and listings.')).toBeAttached()
    await expect(page.getByText(/increases your bookings/)).toHaveCount(0)
    await page.goto('/how-it-works')
    await expect(page.getByText(/to earn Top host status\./).first()).toBeAttached()
    for (const url of [`/listings/${home.id}`, '/dashboard/guest/wishlist', '/search', '/faq', '/how-it-works']) {
      await page.goto(url)
      await expect(page.locator('body')).not.toContainText(/superhost/i)
    }
  })

  test('2. networks: Telecel Cash and AT Money (AirtelTigo) in checkout, payouts, payments, FAQ, How it works and Privacy; they fit at every phone width', async ({ page, world, signIn }) => {
    only()
    test.setTimeout(180_000)
    const host = await world.host()
    await db.user.update({ where: { id: host.id }, data: { payoutMomoNetwork: 'AIRTELTIGO' } })
    const home = await world.listing(host)
    const guest = await world.guest()
    const unpaid = await world.mustBook(guest, home.id)
    const { id: paid } = await world.paidBooking(guest, home.id, { checkIn: new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10), checkOut: new Date(Date.now() + 42 * 86_400_000).toISOString().slice(0, 10) })
    await db.payment.updateMany({ where: { bookingId: paid }, data: { method: 'MOMO', momoNetwork: 'AIRTELTIGO' } })

    await signIn(guest)
    const found = []
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`/checkout/${unpaid}`)
      await expect(page.getByRole('button', { name: 'Telecel Cash' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'AT Money (AirtelTigo)' })).toBeVisible()
      found.push(...await audit(page, `${width}px checkout`))
      await page.goto('/dashboard/guest/payments')
      await expect(page.getByText('AT Money (AirtelTigo)').first()).toBeVisible()
      found.push(...await audit(page, `${width}px payments`))
    }
    for (const url of ['/faq', '/how-it-works', '/privacy']) {
      await page.goto(url)
      await expect(page.locator('body')).not.toContainText(/Vodafone|AirtelTigo Money/)
    }
    await page.goto('/faq')
    await expect(page.getByText('Pay with MTN MoMo, Telecel Cash, AT Money (AirtelTigo), or Visa/Mastercard via Paystack.')).toBeAttached()
    await page.goto('/privacy')
    await expect(page.getByText(/mobile money operators \(MTN, Telecel, AT \(AirtelTigo\)\)\./)).toBeAttached()

    await signIn(host)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/dashboard/host/payouts')
      await expect(page.getByText(/AT Money \(AirtelTigo\) · /).first()).toBeVisible()
      // The form, with the longer name chosen in its select
      await page.getByRole('button', { name: 'Add / Change' }).click()
      const network = page.getByLabel('Mobile money network')
      await expect(network.locator('option[value="VODAFONE"]')).toHaveText('Telecel Cash')
      await expect(network.locator('option[value="AIRTELTIGO"]')).toHaveText('AT Money (AirtelTigo)')
      await network.selectOption('AIRTELTIGO')
      found.push(...await audit(page, `${width}px payouts`))
    }
    expect(found).toEqual([])
  })

  test('5. the FAQ payments answer ends at Paystack; the host sees a booking on a switched-off home as No longer available', async ({ page, world, signIn }) => {
    only()
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/faq')
    await page.getByRole('button', { name: 'What payment methods are accepted?' }).click()
    await expect(page.getByText('We accept MTN Mobile Money, Telecel Cash, AT Money (AirtelTigo), and Visa/Mastercard debit or credit cards. All payments are processed via Paystack.', { exact: true })).toBeAttached()
    await expect(page.getByText(/leading payment gateway/)).toHaveCount(0)

    const host = await world.host()
    const home = await world.listing(host)
    const guest = await world.guest()
    await world.mustBook(guest, home.id)
    expect((await host.call('DELETE', `/api/listings/${home.id}`)).status).toBe(200)
    await signIn(host)
    for (const width of [1280, ...WIDTHS]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/dashboard/host/bookings')
      await expect(page.getByText(home.title).first()).toBeVisible()
      await expect(page.getByText('No longer available').first()).toBeVisible()
      await expect(page.getByText('Home switched off')).toHaveCount(0)
    }
  })
})
