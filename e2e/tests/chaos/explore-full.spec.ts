import zlib from 'zlib'
import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '../../lib/test'
import { db } from '../../lib/db'
import { audit } from '../../lib/phoneFit'
import { recordShifts, shiftOf } from '../../lib/layoutShift'

// explore-rows: Explore filled to its limit, twelve rows of eight homes, and the home page's own size with it. In the
// chaos project, which runs alone after the Chromium suite, because 48 live homes of its own change every other
// test's Explore while they stand; it deletes them however it ends (its people are cleaned up by id).
//  - every kind of row, in the fixed order, each with eight homes;
//  - the home page's document (HTML, with the page data Next puts in it) within HOME_HTML_MAX_KB compressed. The
//    phone's Explore is in the document at every width (CSS hides it from 768 px up), so this is a desktop's
//    document too, though a desktop draws none of it and fetches none of its photos;
//  - layout shift 0, the phone fit at 320 to 430 px, and the accessibility scan, all on the full page;
//  - from 768 px up: no Explore, none of its photos fetched.
// E2E_EXPLORE_SHOTS=<label> saves the full page at 390 px to e2e/.reports/explore-rows/<label>.

/**
 * The home page's document, gzipped, at most. Measured 2026-11-13 with this page: 37.773 KB (594.684 KB as sent before
 * compression), 96 cards; main with the same 48 homes drew 32 cards in 26.252 KB (256.780 KB). Most of a card is its
 * photo's srcset, in the HTML and again in the page data (e2e/REPORT.md, explore-rows).
 */
const HOME_HTML_MAX_KB = 40
const KEPT_PAGE_MS = 75_000
const PHOTOS = (i: number) => [`https://images.unsplash.com/photo-15${String(10_000_000 + i)}-1c1ef2d93688?w=1200&q=80`]
const TYPES = ['Villa', 'House', 'Studio']
const MODES = [['SHORT_STAY'], ['TEMP_STAY'], ['PERMANENT']]

test.describe('Explore filled to twelve rows', () => {
  test('twelve rows of eight; the home page\'s document size; no shift, fits, accessible; nothing on a desktop', async ({ page, world }) => {
    test.setTimeout(KEPT_PAGE_MS + 240_000)
    const host = await world.host()
    const admin = await world.admin()
    const tag = Date.now().toString(36)
    const cities = [0, 1, 2, 3].map((n) => `Full${n}${tag}`)
    const made: string[] = []
    for (let i = 0; i < 48; i++) {
      const home = await world.listing(host, {
        city: cities[i % 4], propertyType: TYPES[i % 3], rentalModes: MODES[Math.floor(i / 4) % 3],
        priceNightly: 80 + i, priceMonthly: 900 + i, priceAnnual: 9600 + i,
      })
      made.push(home.id)
      await db.listing.update({ where: { id: home.id }, data: {
        photos: JSON.stringify(PHOTOS(i)), avgRating: i % 4 === 1 ? 4.8 : 0, reviewCount: i % 4 === 1 ? 5 : 0,
        title: `A home of ${i % 2 ? 'four' : 'two'} rooms with a long name to fill its card ${tag} ${i}`,
      } })
      if (i % 4 === 2) {
        await db.listingCheck.create({ data: {
          listingId: home.id, checkedById: admin.id, expiresAt: new Date(Date.now() + 300 * 86_400_000), method: 'VISIT',
          checks: '[]', note: 'An end-to-end test of a full Explore.', digitalAddress: 'GA-183-8164', photos: JSON.stringify(PHOTOS(i)),
        } })
      }
    }
    expect((await host.call('PATCH', `/api/listings/${made[0]}`, { priceNightly: 80 })).status).toBe(200)

    await page.setViewportSize({ width: 390, height: 844 })
    const titles = () => page.locator('.explore-row h2').allTextContents()
    const want = [
      `Homes in ${cities[0]}`, 'Short stays', `Homes in ${cities[1]}`, 'New on FieGH', 'Monthly lets', `Homes in ${cities[2]}`,
      // Sixteen homes of each type: the listing form's order settles it (House before Villa before Studio)
      'Checked homes', 'Long-term homes', 'Top-rated homes', 'Houses', `Homes in ${cities[3]}`, 'Villas',
    ]
    await expect.poll(async () => { await page.goto('/'); return titles() }, { timeout: KEPT_PAGE_MS, intervals: [3000] }).toEqual(want)
    // The document's size, as a browser is sent it (gzip)
    const html = await (await page.request.get('/')).text()
    const kb = zlib.gzipSync(Buffer.from(html)).length / 1000
    console.log(`[e2e] explore-full: home document ${(Buffer.byteLength(html) / 1000).toFixed(3)} KB, ${kb.toFixed(3)} KB gzipped, ${await page.locator('.explore-card').count()} cards`)
    expect(kb, 'the home page\'s document, gzipped (KB)').toBeLessThanOrEqual(HOME_HTML_MAX_KB)

    expect(await page.locator('.explore-row').evaluateAll((rows) => rows.map((r) => r.querySelectorAll('.explore-card').length))).toEqual(Array(12).fill(8))
    if (process.env.E2E_EXPLORE_SHOTS) await page.screenshot({ path: `e2e/.reports/explore-rows/${process.env.E2E_EXPLORE_SHOTS}/390-full-12-rows.png`, fullPage: true })

    // Layout shift 0 on the full page, scrolled to the bottom with every photo arriving
    const shifts = await page.context().newPage()
    await recordShifts(shifts)
    await shifts.setViewportSize({ width: 390, height: 844 })
    const first = await shiftOf(shifts, '/')
    await shifts.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)) } })
    await shifts.waitForTimeout(1500)
    const after = await shifts.evaluate(() => (window as unknown as { __shift: { total: number; worst: string[] } }).__shift)
    expect(first.total, first.worst.join('\n')).toBe(0)
    expect(after.total, after.worst.join('\n')).toBe(0)
    await shifts.close()

    // The phone fit at every width, and the accessibility scan
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/', { waitUntil: 'load' })
      await page.waitForTimeout(800)
      expect(await audit(page, `${width}px / (12 rows)`)).toEqual([])
    }
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([])

    // A desktop: no Explore, and none of its photos fetched (its own hero and rows show these homes, from their
    // own larger sources)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await expect(page.locator('.explore-phone')).toBeHidden()
    const loaded = await page.locator('.explore-phone img').evaluateAll((imgs) => imgs.filter((img) => (img as HTMLImageElement).currentSrc !== '').length)
    expect(await page.locator('.explore-phone img').count()).toBe(96)
    expect(loaded, 'Explore photos a desktop fetched').toBe(0)
  })
})
