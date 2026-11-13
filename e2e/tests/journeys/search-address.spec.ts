import { test, expect } from '../../lib/test'
import { db } from '../../lib/db'
import { resultCount } from '../../pages'

// explore-rows, stage A: the search page starts from the home type and the order in its address (Explore's
// "See all" on a home-type row and on "Top-rated homes", src/lib/searchQuery.ts), and top rated is put in order by
// the server over every home (GET /api/listings), not by the browser over the 50 newest. @core: every set-up.

const visibleCards = (page: import('@playwright/test').Page) => page.locator('a[href^="/listings/"]:visible')
const idOf = async (link: import('@playwright/test').Locator) => (await link.getAttribute('href'))!.split('/')[2].split('?')[0]

test.describe('search from the address', () => {
  test('a home type in the address narrows the search to it; one search does not offer is left out @core', async ({ page, world }) => {
    const host = await world.host()
    const city = `Ty${Date.now().toString(36)}`
    const villa = await world.listing(host, { city, propertyType: 'Villa' })
    const flat = await world.listing(host, { city, propertyType: 'Apartment' })
    const compound = await world.listing(host, { city, propertyType: 'Entire compound' })

    await page.goto(`/search?q=${city}&propertyType=Villa`)
    await expect(resultCount(page, 1)).toBeVisible()
    await expect(page.locator(`a[href^="/listings/${villa.id}"]:visible`).first()).toBeVisible()
    await expect(page.locator(`a[href^="/listings/${flat.id}"]:visible`)).toHaveCount(0)

    // Two words, as a "See all" link writes them
    await page.goto(`/search?q=${city}&propertyType=${encodeURIComponent('Entire compound')}`)
    await expect(resultCount(page, 1)).toBeVisible()
    await expect(page.locator(`a[href^="/listings/${compound.id}"]:visible`).first()).toBeVisible()

    // A type search does not offer (or written in another case) is not a filter: every home in the place
    for (const type of ['Castle', 'villa']) {
      await page.goto(`/search?q=${city}&propertyType=${type}`)
      await expect(resultCount(page, 3), type).toBeVisible()
    }
  })

  test('top rated: the best-rated home comes first even when it is older than the 50 newest @core', async ({ page, world }) => {
    const host = await world.host()
    const city = `Tr${Date.now().toString(36)}`
    const star = await world.listing(host, { city })
    // The oldest home in the place, and the best rated
    await db.listing.update({ where: { id: star.id }, data: { createdAt: new Date('2020-01-01T00:00:00Z'), avgRating: 4.9, reviewCount: 7 } })
    const row = await db.listing.findUniqueOrThrow({ where: { id: star.id } })
    // 55 newer homes in the same place, rated lower: the browser only ever had the newest 50 of the 56
    const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = row
    void _id; void _c; void _u
    await db.listing.createMany({
      data: Array.from({ length: 55 }, (_, i) => ({ ...copy, title: `E2E newer home ${i} ${city}`, avgRating: 4, reviewCount: 1, createdAt: new Date(Date.now() - i * 1000) })),
    })

    await page.goto(`/search?q=${city}&sort=top_rated`)
    await expect(resultCount(page, 56)).toBeVisible()
    expect(await idOf(visibleCards(page).first())).toBe(star.id)

    // The newest first without it, as before: the oldest home is not among the 50 shown
    await page.goto(`/search?q=${city}`)
    await expect(resultCount(page, 56)).toBeVisible()
    expect(await idOf(visibleCards(page).first())).not.toBe(star.id)
    await expect(page.locator(`a[href^="/listings/${star.id}"]`)).toHaveCount(0)
  })

  test('an order search does not offer is refused by the API, and the page searches newest first @core', async ({ page, world }) => {
    const guest = await world.guest()
    expect((await guest.call('GET', '/api/listings?sort=cheapest')).status).toBe(400)
    expect((await guest.call('GET', '/api/listings?sort=top_rated')).status).toBe(200)
    const host = await world.host()
    const city = `So${Date.now().toString(36)}`
    await world.listing(host, { city })
    await page.goto(`/search?q=${city}&sort=cheapest`)
    await expect(resultCount(page, 1)).toBeVisible()
  })
})
