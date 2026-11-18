import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { State } from './security/harness'

// What search engines and link previews are told (launch-polish): nothing is indexable unless ALLOW_INDEXING is
// exactly "true"; the sitemap never holds a private page or a home the public cannot open; a listing's tags carry its
// own title and photo only when everyone may see it; the region tiles count homes as search shows them (AS7).

const state = vi.hoisted(() => ({ tables: {}, user: null } as State))
vi.mock('@/lib/db', async () => {
  const fake = (await import('@/lib/testing/fakeDb')).fakeDb(state.tables) as unknown as Record<string, Record<string, unknown>>
  // The fake has no groupBy: the region tiles' count is worked out from findMany with the same where
  const groupBy = async ({ by, where }: { by: string[]; where: object }) => {
    const rows = await (fake.listing.findMany as (a: object) => Promise<Record<string, unknown>[]>)({ where })
    const counts = new Map<unknown, number>()
    for (const r of rows) counts.set(r[by[0]], (counts.get(r[by[0]]) ?? 0) + 1)
    return [...counts].map(([k, n]) => ({ [by[0]]: k, _count: n }))
  }
  return {
    db: new Proxy(fake, {
      get: (t, model: string) => (model === 'listing' ? new Proxy(t.listing, { get: (m, op: string) => (op === 'groupBy' ? groupBy : m[op]) }) : t[model]),
    }),
  }
})

import { NOW, home, person, reset } from './security/harness'
import {
  DEFAULT_OG_IMAGE, NEVER_INDEX, PRIVATE_PATHS, SITEMAP_PAGES, indexingAllowed, isPrivatePath, listingMeta, pageMeta,
  photoList, previewImage, shortDescription, siteRobots, siteUrl, sitemapEntries, type ListingForMeta,
} from '@/lib/seo'
import { listingVisible } from '@/lib/privacy'
import robots from '@/app/robots'
import sitemap from '@/app/sitemap'
import { GET as regionCounts } from '@/app/api/listings/region-counts/route'
import { forgetCached } from '@/lib/shortCache'

const photo = (id: string) => JSON.stringify([`https://images.unsplash.com/photo-${id}?w=800`])
const SITE = 'https://fiegh.example'

beforeEach(() => {
  reset(state)
  vi.stubEnv('NEXTAUTH_URL', SITE)
  vi.stubEnv('ALLOW_INDEXING', '')
})
afterEach(() => vi.unstubAllEnvs())

describe('indexing is off unless ALLOW_INDEXING is exactly "true"', () => {
  it('only the exact word switches it on', () => {
    expect(indexingAllowed({ ALLOW_INDEXING: 'true' })).toBe(true)
    for (const v of [undefined, '', 'TRUE', 'True', ' true', 'true ', '1', 'yes', 'on', 'false']) {
      expect(indexingAllowed({ ALLOW_INDEXING: v })).toBe(false)
    }
  })

  it('off: every page carries noindex, nofollow; on: no robots tag at all', () => {
    expect(siteRobots({})).toEqual({ index: false, follow: false })
    expect(siteRobots({ ALLOW_INDEXING: 'yes' })).toEqual({ index: false, follow: false })
    expect(siteRobots({ ALLOW_INDEXING: 'true' })).toBeUndefined()
  })

  it('off: robots.txt shuts every crawler out of everything, and names no sitemap', () => {
    const file = robots()
    expect(file).toEqual({ rules: { userAgent: '*', disallow: '/' } })
    expect(file.sitemap).toBeUndefined()
  })

  it('on: robots.txt lets crawlers in, keeps them out of every private path and the API, and names the sitemap', () => {
    vi.stubEnv('ALLOW_INDEXING', 'true')
    const file = robots()
    expect(file.sitemap).toBe(`${SITE}/sitemap.xml`)
    const rules = file.rules as { userAgent: string; allow: string; disallow: string[] }
    expect(rules.allow).toBe('/')
    for (const p of ['/api/', '/admin', '/dashboard/', '/account', '/messages', '/checkout/', '/bookings/', '/auth/', '/login', '/profile/edit']) {
      expect(rules.disallow).toContain(p)
    }
  })

  it('robots.txt follows the variable on every request, not the value it had when first read', () => {
    expect(robots().rules).toEqual({ userAgent: '*', disallow: '/' })
    vi.stubEnv('ALLOW_INDEXING', 'true')
    expect((robots().rules as { allow?: string }).allow).toBe('/')
    vi.stubEnv('ALLOW_INDEXING', 'false')
    expect(robots().rules).toEqual({ userAgent: '*', disallow: '/' })
  })
})

describe('the sitemap', () => {
  it('lists the main public pages and only homes anyone may open, on the site address', async () => {
    const host = person(state, 'h1', 'HOST').id as string
    const gone = person(state, 'h2', 'HOST', { suspendedAt: NOW }).id as string
    home(state, 'live', host, { photos: photo('1') })
    home(state, 'off', host, { photos: photo('2'), isActive: false })
    home(state, 'held', host, { photos: photo('3'), isActive: false, moderationHold: true })
    home(state, 'suspended', gone, { photos: photo('4') })
    home(state, 'nophoto', host, { photos: '[]' })

    const urls = (await sitemap()).map((e) => e.url)
    expect(urls).toEqual([...SITEMAP_PAGES.map((p) => (p === '/' ? SITE : `${SITE}${p}`)), `${SITE}/listings/live`])
  })

  it('never holds a private page, an admin page or the API, whatever it is given', () => {
    const entries = sitemapEntries(SITE, [{ id: 'a', updatedAt: NOW }])
    for (const e of entries) expect(isPrivatePath(new URL(e.url).pathname)).toBe(false)
    expect(entries.map((e) => new URL(e.url).pathname).filter((p) => /^\/(api|admin|dashboard|account|messages|checkout|bookings|auth|login|profile|become-a-host)/.test(p))).toEqual([])
    for (const p of SITEMAP_PAGES) expect(isPrivatePath(p)).toBe(false)
    for (const p of PRIVATE_PATHS) expect(isPrivatePath(p.replace(/\/$/, ''))).toBe(true)
    expect(isPrivatePath('/dashboard/host/payouts')).toBe(true)
    expect(isPrivatePath('/admin')).toBe(true)
    expect(isPrivatePath('/api/listings')).toBe(true)
    expect(isPrivatePath('/listings/abc')).toBe(false)
    expect(isPrivatePath('/administrator-guide')).toBe(false)
  })

  it('lists the pages alone if the database cannot be read', async () => {
    const tables = state.tables as Record<string, unknown>
    Object.defineProperty(tables, 'listing', { get: () => { throw new Error('down') }, configurable: true })
    try {
      expect((await sitemap()).map((e) => e.url)).toHaveLength(SITEMAP_PAGES.length)
    } finally {
      delete tables.listing
    }
  })
})

describe('a listing page\'s tags', () => {
  const listing = (over: Partial<ListingForMeta> = {}): ListingForMeta => ({
    id: 'L1', title: 'Sunny flat in Osu', description: 'A bright two-bedroom flat near Oxford Street.', city: 'Accra',
    neighbourhood: 'Osu', photos: photo('9'), isActive: true, moderationHold: false, host: { suspendedAt: null }, ...over,
  })
  const isPublic = (l: ListingForMeta) => listingVisible({ hostId: 'h', isActive: l.isActive, moderationHold: l.moderationHold, hostSuspended: !!l.host.suspendedAt }, null, false)

  it('a home anyone may open: its title, description, address and first photo, resized, for Open Graph and Twitter', () => {
    const meta = listingMeta(listing(), isPublic)
    expect(meta.title).toBe('Sunny flat in Osu | FieGH')
    expect(meta.description).toBe('A bright two-bedroom flat near Oxford Street.')
    expect(meta.alternates).toEqual({ canonical: '/listings/L1' })
    const og = meta.openGraph as { title: string; images: { url: string }[]; url: string }
    expect(og.title).toBe('Sunny flat in Osu | FieGH')
    expect(og.url).toBe('/listings/L1')
    expect(og.images[0].url).toBe(previewImage('https://images.unsplash.com/photo-9?w=800'))
    expect(og.images[0].url).toMatch(/^\/_next\/image\?url=https%3A%2F%2Fimages\.unsplash\.com%2Fphoto-9%3Fw%3D800&w=1200&q=75$/)
    const tw = meta.twitter as { card: string; images: string[] }
    expect(tw.card).toBe('summary_large_image')
    expect(tw.images).toEqual([og.images[0].url])
    expect(meta.robots).toBeUndefined()
  })

  it('no photo: the default picture; no description: its place', () => {
    const meta = listingMeta(listing({ photos: '[]', description: '  ' }), isPublic)
    expect((meta.openGraph as { images: unknown[] }).images).toEqual([DEFAULT_OG_IMAGE])
    expect(meta.description).toBe('Osu, Accra')
    expect(listingMeta(listing({ photos: 'not json' }), isPublic).openGraph).toMatchObject({ images: [DEFAULT_OG_IMAGE] })
  })

  it('a home the public cannot open (switched off, on hold, host suspended) gives nothing of itself away and is never indexed', () => {
    for (const hidden of [listing({ isActive: false }), listing({ isActive: false, moderationHold: true }), listing({ host: { suspendedAt: NOW } })]) {
      const meta = listingMeta(hidden, isPublic)
      expect(meta).toEqual({ robots: NEVER_INDEX })
      expect(JSON.stringify(meta)).not.toMatch(/Sunny|Osu|bright|photo-9/)
    }
  })

  it('no such listing: "Listing not found", as the page says, never indexed', () => {
    expect(listingMeta(null, isPublic)).toEqual({ title: 'Listing not found | FieGH', robots: NEVER_INDEX })
  })
})

describe('the pieces', () => {
  it('pageMeta gives a page the whole set, with the default picture unless it has its own', () => {
    const meta = pageMeta({ title: 'FAQ | FieGH', description: 'Answers.', path: '/faq' })
    expect(meta).toMatchObject({
      title: 'FAQ | FieGH', description: 'Answers.', alternates: { canonical: '/faq' },
      openGraph: { title: 'FAQ | FieGH', description: 'Answers.', url: '/faq', siteName: 'FieGH', images: [DEFAULT_OG_IMAGE] },
      twitter: { card: 'summary_large_image', title: 'FAQ | FieGH', images: [DEFAULT_OG_IMAGE.url] },
    })
    expect(meta.robots).toBeUndefined()
  })

  it('shortDescription keeps one line and cuts at a word', () => {
    expect(shortDescription('  Two\n\nlines  ')).toBe('Two lines')
    expect(shortDescription('')).toBeUndefined()
    const long = shortDescription('word '.repeat(80))!
    expect(long.length).toBeLessThanOrEqual(200)
    expect(long.endsWith('word…')).toBe(true)
  })

  it('photoList takes only https addresses from a JSON array', () => {
    expect(photoList('["https://a/1.jpg","http://b/2.jpg",3]')).toEqual(['https://a/1.jpg'])
    expect(photoList('{}')).toEqual([])
    expect(photoList(null)).toEqual([])
  })

  it('siteUrl reads NEXTAUTH_URL as the message links do', () => {
    expect(siteUrl({ NEXTAUTH_URL: 'https://fiegh.com/' })).toBe('https://fiegh.com')
    expect(siteUrl({ NEXTAUTH_URL: 'beta.fiegh.com' })).toBe('https://beta.fiegh.com')
    expect(siteUrl({})).toBe('http://localhost:3000')
  })
})

describe('the region tiles count homes as search shows them (AS7)', () => {
  it('a suspended host\'s homes and homes on hold or switched off are not counted', async () => {
    forgetCached('region-counts')
    const host = person(state, 'h1', 'HOST').id as string
    const gone = person(state, 'h2', 'HOST', { suspendedAt: NOW }).id as string
    home(state, 'a', host, { region: 'Greater Accra' })
    home(state, 'b', host, { region: 'Greater Accra' })
    home(state, 'c', gone, { region: 'Greater Accra' })
    home(state, 'd', gone, { region: 'Ashanti' })
    home(state, 'e', host, { region: 'Ashanti', isActive: false, moderationHold: true })
    home(state, 'f', host, { region: 'Volta', isActive: false })
    const { counts } = await (await regionCounts()).json()
    expect(counts).toEqual({ 'Greater Accra': 2 })
  })
})
