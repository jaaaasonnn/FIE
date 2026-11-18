import type { APIRequestContext } from '@playwright/test'
import { test, expect } from '../../lib/test'
import { db } from '../../lib/db'
import { withPhotos } from '../../lib/photos'

// What search engines and link previews get (launch-polish, lib/seo.ts). The test stack never sets ALLOW_INDEXING,
// so this is the default: every page noindex, robots.txt closed to everything. (The "on" side is in
// src/lib/seo.test.ts: robots.txt, the robots tag and the variable read exactly.) The sitemap never holds a private
// page or a home the public cannot open; a listing's and a host's tags are their own only while they are public.

const NOINDEX = '<meta name="robots" content="noindex, nofollow"/>'
const PUBLIC_PAGES = ['/', '/search', '/how-it-works', '/faq', '/terms', '/privacy']

/** A link-preview bot that reads only the <head> (Next's HTML-limited bots: the tags are not streamed for them) */
const WHATSAPP = 'WhatsApp/2.23.20.0'
const FACEBOOK = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)'

/** The page's HTML document, no script run: as a browser receives it (tags from generateMetadata are streamed into
 *  the body) or, with `ua`, as that bot does */
async function html(request: APIRequestContext, path: string, ua?: string): Promise<string> {
  const res = await request.get(path, ua ? { headers: { 'user-agent': ua } } : undefined)
  expect(res.status(), path).toBe(200)
  return res.text()
}
const head = (doc: string) => doc.slice(0, doc.indexOf('</head>'))
const tag = (doc: string, property: string) =>
  doc.match(new RegExp(`<meta (?:property|name)="${property.replace(':', '\\:')}" content="([^"]*)"/>`))?.[1] ?? null
const title = (doc: string) => doc.match(/<title>([^<]*)<\/title>/)?.[1] ?? null

test.describe('search engines and link previews (launch-polish)', () => {
  test('indexing is off by default: every public page is noindex and robots.txt shuts every crawler out @core', async ({ page, world }) => {
    const host = await world.host()
    const home = await world.listing(host)
    for (const path of [...PUBLIC_PAGES, `/listings/${home.id}`, `/profile/${host.id}`]) {
      expect(await html(page.request, path), path).toContain(NOINDEX)
    }
    const robots = await page.request.get('/robots.txt')
    expect(robots.status()).toBe(200)
    expect((await robots.text()).trim()).toBe('User-Agent: *\nDisallow: /')
    // And the browser's own copy of a page says so too, once its script has run
    await page.goto('/faq')
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow')
  })

  test('the sitemap: the main public pages and the homes anyone may open; never a private page or a hidden home @core', async ({ page, world }) => {
    const host = await world.host()
    const live = await world.listing(host)
    const off = await world.listing(host)
    const held = await world.listing(host)
    for (const h of [live, off, held]) await withPhotos(h.id, 1)
    expect((await host.call('DELETE', `/api/listings/${off.id}`)).status).toBe(200)
    await db.listing.update({ where: { id: held.id }, data: { isActive: false, moderationHold: true } })
    const other = await world.host()
    const suspended = await world.listing(other)
    await withPhotos(suspended.id, 1)
    const admin = await world.admin()
    expect((await admin.call('POST', '/api/admin/users', { userId: other.id, action: 'suspend', reason: 'Suspended by the sitemap test.' })).status).toBe(200)

    const res = await page.request.get('/sitemap.xml')
    expect(res.status()).toBe(200)
    expect(res.headers()['content-type']).toMatch(/xml/)
    const paths = [...(await res.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
    for (const p of PUBLIC_PAGES) expect(paths, p).toContain(p)
    expect(paths).toContain(`/listings/${live.id}`)
    for (const hidden of [off, held, suspended]) expect(paths).not.toContain(`/listings/${hidden.id}`)
    const allowed = new Set(PUBLIC_PAGES)
    expect(paths.filter((p) => !allowed.has(p) && !/^\/listings\/[^/]+$/.test(p))).toEqual([])
    expect(paths.filter((p) => /^\/(api|admin|dashboard|account|messages|checkout|bookings|auth|login|profile|become-a-host)\b/.test(p))).toEqual([])
  })

  test('a listing: its own title, description, address and first photo for previews; a hidden one gives nothing away @core', async ({ page, world }) => {
    const host = await world.host()
    const home = await world.listing(host)
    const [first] = await withPhotos(home.id, 3)
    const doc = await html(page.request, `/listings/${home.id}`)
    const listing = await db.listing.findUniqueOrThrow({ where: { id: home.id } })
    expect(title(doc)).toBe(`${home.title} | FieGH`)
    expect(tag(doc, 'og:title')).toBe(`${home.title} | FieGH`)
    expect(tag(doc, 'twitter:card')).toBe('summary_large_image')
    // The host's own description, on one line (the test home's is short, so nothing is cut)
    const description = listing.description.replace(/\s+/g, ' ').trim()
    expect(description.length).toBeLessThanOrEqual(200)
    expect(tag(doc, 'description')).toBe(description)
    expect(tag(doc, 'og:description')).toBe(description)
    const image = new URL(tag(doc, 'og:image')!.replace(/&amp;/g, '&'))
    expect(image.pathname).toBe('/_next/image')
    expect(image.searchParams.get('url')).toBe(first)
    expect(image.searchParams.get('w')).toBe('1200')
    expect(tag(doc, 'twitter:image')!.replace(/&amp;/g, '&')).toBe(image.href)
    expect(doc).toMatch(new RegExp(`<link rel="canonical" href="[^"]*/listings/${home.id}"/>`))
    // A preview bot gets every tag in the <head>, where it looks
    for (const ua of [WHATSAPP, FACEBOOK]) {
      const bot = head(await html(page.request, `/listings/${home.id}`, ua))
      expect(title(bot), ua).toBe(`${home.title} | FieGH`)
      expect(tag(bot, 'og:title'), ua).toBe(`${home.title} | FieGH`)
      expect(tag(bot, 'og:image')!.replace(/&amp;/g, '&'), ua).toBe(image.href)
      expect(tag(bot, 'og:description'), ua).toBe(description)
      expect(bot, ua).toContain(NOINDEX)
    }
    // The browser's tab says the same
    await page.goto(`/listings/${home.id}`)
    await expect(page).toHaveTitle(`${home.title} | FieGH`)

    // Switched off: the site's own title and picture, nothing of the home
    expect((await host.call('DELETE', `/api/listings/${home.id}`)).status).toBe(200)
    for (const ua of [undefined, WHATSAPP]) {
      const hidden = await html(page.request, `/listings/${home.id}`, ua)
      expect(title(hidden), ua).toBe('FieGH | Find your fie')
      expect(tag(hidden, 'og:image'), ua).toMatch(/\/og-image\.png$/)
      expect(hidden, ua).not.toContain(home.title)
      expect(hidden, ua).not.toContain(encodeURIComponent(first))
      expect(hidden, ua).toContain(NOINDEX)
    }
  })

  test('a host\'s profile is titled with their name; a guest\'s never names them @core', async ({ page, world }) => {
    const host = await world.host()
    const guest = await world.guest()
    const hostDoc = await html(page.request, `/profile/${host.id}`)
    expect(title(hostDoc)).toBe(`${host.name} | FieGH`)
    expect(title(head(await html(page.request, `/profile/${host.id}`, WHATSAPP)))).toBe(`${host.name} | FieGH`)
    for (const ua of [undefined, WHATSAPP]) {
      const guestDoc = await html(page.request, `/profile/${guest.id}`, ua)
      expect(title(guestDoc), ua).toBe('Profile | FieGH')
      expect(guestDoc, ua).not.toContain(guest.name)
    }
  })

  test('the default preview picture is served, 1200 x 630 @core', async ({ page }) => {
    const doc = await html(page.request, '/')
    expect(tag(doc, 'og:image')).toMatch(/\/og-image\.png$/)
    expect(tag(doc, 'og:image:width')).toBe('1200')
    expect(tag(doc, 'og:image:height')).toBe('630')
    const res = await page.request.get('/og-image.png')
    expect(res.status()).toBe(200)
    expect(res.headers()['content-type']).toBe('image/png')
    const png = await res.body()
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
  })
})
