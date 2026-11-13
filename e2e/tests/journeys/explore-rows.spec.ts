import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../../lib/test'
import { db } from '../../lib/db'
import type { Actor, World } from '../../lib/world'

// explore-rows: Explore's rows on a phone (src/lib/exploreRows.ts, src/components/home/ExplorePhone.tsx). The rows
// are drawn from every live home in the test database, which other tests change as they run, so these tests check
// the rules on whatever page they find and use their own homes only where they need a row to hold something
// known: top rated, checked, and their own city. Which rows there are, in what order, is in exploreRows.test.ts;
// a page filled to twelve rows in tests/chaos/explore-full.spec.ts. @core: every set-up, phones only.

const isPhone = () => (test.info().project.use.viewport?.width ?? 1280) < 768
const phonesOnly = () => test.skip(!isPhone(), 'Explore is the phone\'s page')
const PHOTOS = ['https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?w=1200&q=80']
// The home page is kept and drawn again after a change, at most a minute later (SU6)
const KEPT_PAGE_MS = 75_000

const TYPES: Record<string, string> = {
  Apartments: 'Apartment', Houses: 'House', Villas: 'Villa', Studios: 'Studio', Townhouses: 'Townhouse',
  Guestrooms: 'Guestroom', 'Entire compounds': 'Entire compound', 'Serviced apartments': 'Serviced apartment',
}
/** Where each title's "See all" goes; null for a title no row may have */
function seeAllFor(title: string): string | null {
  const city = /^Homes in (.+)$/.exec(title)
  if (city) return `/search?q=${encodeURIComponent(city[1])}`
  if (title in TYPES) return `/search?propertyType=${encodeURIComponent(TYPES[title])}`
  return ({
    'Short stays': '/search?mode=SHORT_STAY', 'Monthly lets': '/search?mode=TEMP_STAY', 'Long-term homes': '/search?mode=PERMANENT',
    'New on FieGH': '/search', 'Checked homes': '/search?checked=true', 'Top-rated homes': '/search?sort=top_rated',
    'More homes on FieGH': '/search',
  } as Record<string, string>)[title] ?? null
}

const rowNamed = (page: Page, title: string) => page.locator('.explore-row').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
const idsIn = (row: Locator) => row.locator('.explore-card-link').evaluateAll((as) => as.map((a) => a.getAttribute('href')!.split('/')[2]))

/** A host's homes in a place of their own, live (with a photo), rated, reviewed and featured as asked, and the page drawn again */
async function homes(world: World, host: Actor, city: string, n: number, over: { rating?: number; reviews?: (i: number) => number; checkedBy?: Actor; modes?: string[] } = {}) {
  const made: { id: string; title: string }[] = []
  for (let i = 0; i < n; i++) made.push(await world.listing(host, { city, rentalModes: over.modes ?? ['SHORT_STAY', 'TEMP_STAY'], priceMonthly: 900, priceAnnual: 9600, propertyType: 'Townhouse' }))
  for (const [i, home] of made.entries()) {
    await db.listing.update({ where: { id: home.id }, data: { photos: JSON.stringify(PHOTOS), isFeatured: true, avgRating: over.rating ?? 0, reviewCount: over.reviews?.(i) ?? 0 } })
    if (over.checkedBy) {
      await db.listingCheck.create({ data: {
        listingId: home.id, checkedById: over.checkedBy.id, expiresAt: new Date(Date.now() + 300 * 86_400_000), method: 'VIDEO_CALL',
        checks: '[]', note: 'An end-to-end test of Explore.', digitalAddress: 'GA-183-8164', photos: JSON.stringify(PHOTOS),
      } })
    }
  }
  // An edit through the app, so the kept home page is drawn again (lib/homePage.ts)
  expect((await host.call('PATCH', `/api/listings/${made[0].id}`, { title: made[0].title })).status).toBe(200)
  return made
}

test.describe('Explore\'s rows', () => {
  test('every row as written: a known title once, its "See all", three to eight homes (More at least one), at most twelve, a city first @core', async ({ page, world }) => {
    phonesOnly()
    test.setTimeout(KEPT_PAGE_MS + 30_000)
    const city = `Rw${Date.now().toString(36)}`
    const mine = await homes(world, await world.host(), city, 4)
    await expect.poll(async () => { await page.goto('/'); return rowNamed(page, `Homes in ${city}`).count() }, { timeout: KEPT_PAGE_MS }).toBe(1)

    const rows = await page.locator('.explore-row').evaluateAll((els) => els.map((el) => ({
      title: el.querySelector('h2')!.textContent!.trim(),
      all: el.querySelector('.explore-row-all')!.getAttribute('href'),
      label: el.querySelector('.explore-row-all')!.getAttribute('aria-label'),
      cards: el.querySelectorAll('.explore-card').length,
      ids: Array.from(el.querySelectorAll('.explore-card-link')).map((a) => a.getAttribute('href')),
    })))
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThanOrEqual(12)
    expect(rows[0].title).toMatch(/^Homes in /)
    expect(new Set(rows.map((r) => r.title)).size, rows.map((r) => r.title).join(' | ')).toBe(rows.length)
    for (const row of rows) {
      expect(seeAllFor(row.title), `a title no row may have: "${row.title}"`).not.toBeNull()
      expect(row.all, row.title).toBe(seeAllFor(row.title))
      expect(row.label).toBe(`See all: ${row.title}`)
      expect(row.cards, row.title).toBeLessThanOrEqual(8)
      expect(row.cards, row.title).toBeGreaterThanOrEqual(row.title === 'More homes on FieGH' ? 1 : 3)
      // Never one home twice in a row
      expect(new Set(row.ids).size, row.title).toBe(row.ids.length)
    }
    // Sentence case (a capital only at the start, in "FieGH" and in a city's name), no emoji
    for (const { title } of rows) {
      expect(title, title).not.toMatch(/\p{Extended_Pictographic}/u)
      if (!title.startsWith('Homes in ')) expect(title.replace('FieGH', 'fiegh').slice(1), title).toBe(title.replace('FieGH', 'fiegh').slice(1).toLowerCase())
    }
    // Its own city's row has the four homes
    expect((await idsIn(rowNamed(page, `Homes in ${city}`))).sort()).toEqual(mine.map((m) => m.id).sort())
  })

  test('"Top-rated homes": 4.5 or more from three reviews, the best first; its "See all" puts search in the same order @core', async ({ page, world }) => {
    phonesOnly()
    test.setTimeout(KEPT_PAGE_MS + 45_000)
    const city = `Tp${Date.now().toString(36)}`
    // Rated above any other test's home (some rate theirs in the thousands to put them first), with the most reviews:
    // first, in this order, in the row and in search
    const best = await homes(world, await world.host(), city, 3, { rating: 1_000_000, reviews: (i) => 900_000 - i })
    // Rated as high, from two reviews: not top rated
    const [few] = await homes(world, await world.host(), `${city}b`, 1, { rating: 1_000_000, reviews: () => 2 })
    const top = rowNamed(page, 'Top-rated homes')
    await expect.poll(async () => { await page.goto('/'); return (await idsIn(top)).slice(0, 3) }, { timeout: KEPT_PAGE_MS }).toEqual(best.map((b) => b.id))
    expect(await idsIn(top)).not.toContain(few.id)

    await top.getByRole('link', { name: 'See all: Top-rated homes' }).click()
    await expect(page).toHaveURL(/\/search\?sort=top_rated$/)
    const first = page.locator('a[href^="/listings/"]:visible').first()
    await expect(first).toHaveAttribute('href', new RegExp(`^/listings/${best[0].id}`))
  })

  test('"Checked homes": only homes with the badge now; its "See all" shows them in search @core', async ({ page, world }) => {
    phonesOnly()
    test.setTimeout(KEPT_PAGE_MS * 2 + 45_000)
    const admin = await world.admin()
    const city = `Ck${Date.now().toString(36)}`
    // Rated above any other test's home, so first in a row ordered as Explore orders
    const checked = await homes(world, await world.host(), city, 3, { rating: 4_000, checkedBy: admin })
    const row = rowNamed(page, 'Checked homes')
    await expect.poll(async () => { await page.goto('/'); return (await idsIn(row)).slice(0, 3).sort() }, { timeout: KEPT_PAGE_MS }).toEqual(checked.map((c) => c.id).sort())
    for (const id of await idsIn(row)) expect(await db.listingCheck.count({ where: { listingId: id, revokedAt: null, expiresAt: { gt: new Date() } } }), id).toBeGreaterThan(0)
    await expect(row.locator('.explore-card').first().locator('.explore-card-badge')).not.toBeEmpty()

    await row.getByRole('link', { name: 'See all: Checked homes' }).click()
    await expect(page).toHaveURL(/\/search\?checked=true$/)
    for (const c of checked) await expect(page.locator(`a[href^="/listings/${c.id}"]:visible`).first()).toBeVisible()

    // A check taken away takes the home out of the row
    await db.listingCheck.updateMany({ where: { listingId: checked[0].id }, data: { revokedAt: new Date(), revokeReason: 'ADMIN' } })
    expect((await admin.call('PATCH', `/api/listings/${checked[1].id}`, { title: checked[1].title })).status).toBe(200)
    await expect.poll(async () => { await page.goto('/'); return idsIn(row) }, { timeout: KEPT_PAGE_MS }).not.toContain(checked[0].id)
  })

  test('a home in several rows: its heart in one row fills it in every row, and it stays saved @core', async ({ page, world, signIn }) => {
    phonesOnly()
    test.setTimeout(KEPT_PAGE_MS + 45_000)
    const guest = await world.guest()
    const city = `Ht${Date.now().toString(36)}`
    // Long-term homes, which few other tests make live: so the row of long-term homes has room for these again
    const [home] = await homes(world, await world.host(), city, 3, { rating: 3_500, modes: ['PERMANENT'] })
    await signIn(guest)
    const hearts = page.locator(`.explore-phone [data-heart="${home.id}"]`)
    // Its city's row, and at least one more (long-term homes, townhouses)
    await expect.poll(async () => { await page.goto('/'); return hearts.count() }, { timeout: KEPT_PAGE_MS }).toBeGreaterThan(1)
    const n = await hearts.count()
    await rowNamed(page, `Homes in ${city}`).locator(`[data-heart="${home.id}"]`).click()
    for (let i = 0; i < n; i++) await expect(hearts.nth(i)).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => db.wishlist.count({ where: { userId: guest.id, listingId: home.id } })).toBe(1)

    await page.goto('/')
    for (let i = 0; i < n; i++) await expect(hearts.nth(i)).toHaveAttribute('aria-pressed', 'true')
    // Unsaved from another row
    await hearts.last().click()
    for (let i = 0; i < n; i++) await expect(hearts.nth(i)).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(() => db.wishlist.count({ where: { userId: guest.id, listingId: home.id } })).toBe(0)
  })

  test('each row\'s title and "See all" fit on one line at 320 to 430 px @core', async ({ page, world }) => {
    phonesOnly()
    test.setTimeout(KEPT_PAGE_MS + 45_000)
    const city = `Ft${Date.now().toString(36)}`
    await homes(world, await world.host(), city, 3)
    await expect.poll(async () => { await page.goto('/'); return rowNamed(page, `Homes in ${city}`).count() }, { timeout: KEPT_PAGE_MS }).toBe(1)
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/')
      const heads = await page.locator('.explore-row-head').evaluateAll((els) => els.map((el) => {
        const h2 = el.querySelector('h2')!
        const all = el.querySelector('.explore-row-all')!.getBoundingClientRect()
        return { title: h2.textContent!.trim(), cut: h2.scrollWidth > h2.clientWidth, inside: all.right <= window.innerWidth && all.left >= 0, tall: h2.getBoundingClientRect().height }
      }))
      expect(heads.length).toBeGreaterThan(0)
      for (const head of heads) {
        expect(head.inside, `${width}px "See all" of "${head.title}"`).toBe(true)
        // A city's name is a host's words and may be long (it ends in "..." as before); every other title is ours
        if (!head.title.startsWith('Homes in ')) expect(head.cut, `${width}px "${head.title}" cut short`).toBe(false)
      }
      expect(new Set(heads.map((x) => Math.round(x.tall))).size, `${width}px: every title one line`).toBe(1)
    }
  })
})
