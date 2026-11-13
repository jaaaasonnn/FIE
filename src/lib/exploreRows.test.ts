import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { State } from './security/harness'

// Explore on a phone (app shell, stage 2; more rows in explore-rows): which rows there are and in what order, which
// homes are in each, what a card's price says, that the rows are made of live homes only (switched on, not on hold,
// the host not suspended, with a photo), and that two reads make the whole page.

const state = vi.hoisted(() => ({ tables: {}, user: null } as State))
vi.mock('@/lib/db', async () => ({ db: (await import('@/lib/testing/fakeDb')).fakeDb(state.tables) }))

import { NOW, home, person, reset } from './security/harness'
import {
  aboutCedis, cardPrice, cityKey, pickCities, pickTypes, planRows, seeAllHref, CARDS_PER_ROW, MAX_ROWS, TYPE_TITLES,
  type IndexHome, type RowPlan,
} from '@/lib/exploreRows'
import { getExplore } from '@/lib/explore'
import { db } from '@/lib/db'
import { PROPERTY_TYPES } from '@/lib/utils'
import { forgetCached } from '@/lib/shortCache'

const photo = (id: string) => JSON.stringify([`https://images.unsplash.com/photo-${id}?w=800`])

describe('pickCities', () => {
  it('needs three homes for a row, the most homes first, at most four rows', () => {
    const cities = [
      ...Array(5).fill('Accra'), ...Array(4).fill('Kumasi'), ...Array(3).fill('Tema'), ...Array(3).fill('Cape Coast'),
      ...Array(3).fill('Ho'), ...Array(2).fill('Tamale'),
    ]
    expect(pickCities(cities).map((c) => [c.label, c.count])).toEqual([['Accra', 5], ['Kumasi', 4], ['Cape Coast', 3], ['Ho', 3]])
  })

  it('counts spellings that differ only in case or spaces as one city, under its most used spelling', () => {
    const picks = pickCities(['Accra', 'accra ', ' Accra', 'Accra', 'Kumasi'])
    expect(picks).toEqual([{ label: 'Accra', variants: ['Accra', 'accra ', ' Accra'], count: 4 }])
    expect(cityKey('  Cape   Coast ')).toBe('cape coast')
  })

  it('gives no rows with fewer than three homes anywhere, and none with no homes', () => {
    expect(pickCities(['Accra', 'Accra', 'Kumasi'])).toEqual([])
    expect(pickCities([])).toEqual([])
    expect(pickCities(['', '   '])).toEqual([])
  })
})

describe('cardPrice', () => {
  const base = { priceNightly: null, priceMonthly: null, priceAnnual: null }
  it('is per night for a home that offers short stays', () => {
    expect(cardPrice({ ...base, rentalModes: ['TEMP_STAY', 'SHORT_STAY'], priceNightly: 80, priceMonthly: 900 })).toEqual({ usd: 80, unit: '/night' })
  })
  it('is per month otherwise: the monthly price, or a long-term home\'s yearly price / 12 as the listing page shows it', () => {
    expect(cardPrice({ ...base, rentalModes: ['TEMP_STAY', 'PERMANENT'], priceMonthly: 900, priceAnnual: 9600 })).toEqual({ usd: 900, unit: '/month' })
    expect(cardPrice({ ...base, rentalModes: ['PERMANENT'], priceAnnual: 9000 })).toEqual({ usd: 750, unit: '/month' })
  })
  it('is nothing when the home has no usable price for what it offers', () => {
    expect(cardPrice({ ...base, rentalModes: ['SHORT_STAY'], priceMonthly: 900 })).toBeNull()
    expect(cardPrice({ ...base, rentalModes: ['SHORT_STAY'], priceNightly: 0 })).toBeNull()
  })
  it('writes cedis as the listing page does', () => {
    expect(aboutCedis(100, 15.5)).toBe('About GH₵ 1,550')
    expect(aboutCedis(123.45, 15.5)).toBe('About GH₵ 1,913')
  })
})

// ── The rows (explore-rows) ───────────────────────────────────────────────────────────────────────────────────
const DAY = 86_400_000
const OLD = new Date(NOW.getTime() - 400 * DAY)
let seq = 0
/** One live home's row facts: an old short-stay apartment in Accra, unrated, unchecked, unless told otherwise */
const h = (over: Partial<IndexHome> = {}): IndexHome => ({
  id: `h${String(++seq).padStart(3, '0')}`, city: 'Accra', propertyType: 'Apartment', rentalModes: ['SHORT_STAY'], createdAt: OLD,
  avgRating: 0, reviewCount: 0, isFeatured: false, checked: false, ...over,
})
const many = (n: number, over: Partial<IndexHome> = {}) => Array.from({ length: n }, () => h(over))
const kinds = (rows: RowPlan[]) => rows.map((r) => r.kind === 'city' ? `city:${r.city}` : r.kind === 'mode' ? `mode:${r.mode}` : r.kind === 'type' ? `type:${r.type}` : r.kind)
const ago = (days: number) => new Date(NOW.getTime() - days * DAY)

/** A big FieGH: every kind of row has homes */
function launch(): IndexHome[] {
  return [
    ...many(10, { city: 'Accra', rentalModes: ['SHORT_STAY', 'TEMP_STAY'] }),
    ...many(8, { city: 'Kumasi', propertyType: 'House', rentalModes: ['PERMANENT'] }),
    ...many(6, { city: 'Tema', propertyType: 'Villa', createdAt: ago(3) }),
    ...many(5, { city: 'Takoradi', propertyType: 'Studio', checked: true, rentalModes: ['TEMP_STAY'] }),
    ...many(4, { city: 'Ho', propertyType: 'Townhouse', avgRating: 4.8, reviewCount: 9 }),
  ]
}

describe('planRows: which rows, in what order', () => {
  it('mixes the cities in with the other rows, in the fixed order, at most twelve rows', () => {
    const rows = planRows(launch(), NOW)
    expect(kinds(rows)).toEqual([
      'city:Accra', 'mode:SHORT_STAY', 'city:Kumasi', 'new', 'mode:TEMP_STAY', 'city:Tema', 'checked', 'mode:PERMANENT',
      'top', 'type:Apartment', 'city:Takoradi', 'type:House',
    ])
    expect(rows).toHaveLength(MAX_ROWS)
  })

  it('a row without enough homes is left out and the next one moves up: the beta, with seven homes', () => {
    const homes = [
      ...many(3, { city: 'Accra', propertyType: 'Apartment', rentalModes: ['SHORT_STAY', 'TEMP_STAY'], createdAt: ago(2) }),
      h({ city: 'Accra', propertyType: 'House', rentalModes: ['SHORT_STAY', 'TEMP_STAY'], createdAt: ago(2) }),
      h({ city: 'Accra', propertyType: 'Villa', rentalModes: ['SHORT_STAY'], createdAt: ago(2) }),
      h({ city: 'Kumasi', propertyType: 'House', rentalModes: ['SHORT_STAY', 'PERMANENT'], createdAt: ago(2) }),
      h({ city: 'Kumasi', propertyType: 'Studio', rentalModes: ['PERMANENT'], createdAt: ago(2) }),
    ]
    const rows = planRows(homes, NOW)
    // No "New on FieGH" under twelve homes, no checked or rated homes, two long-term homes are too few, as are two houses
    expect(kinds(rows)).toEqual(['city:Accra', 'mode:SHORT_STAY', 'mode:TEMP_STAY', 'type:Apartment', 'more'])
    // "More homes on FieGH" as it was: the homes in no row above, however few (the Kumasi studio)
    expect(rows.at(-1)!.ids).toEqual([homes[6].id])
  })

  it('every row but "More homes" needs three homes', () => {
    const base = many(3, { city: 'Accra' })
    const two = [h({ city: 'Kumasi', rentalModes: ['PERMANENT'], propertyType: 'Villa', checked: true, avgRating: 5, reviewCount: 5 }), h({ city: 'Kumasi', rentalModes: ['PERMANENT'], propertyType: 'Villa', checked: true, avgRating: 5, reviewCount: 5 })]
    expect(kinds(planRows([...base, ...two], NOW))).toEqual(['city:Accra', 'mode:SHORT_STAY', 'type:Apartment', 'more'])
    const three = [...two, h({ city: 'Kumasi', rentalModes: ['PERMANENT'], propertyType: 'Villa', checked: true, avgRating: 5, reviewCount: 5 })]
    expect(kinds(planRows([...base, ...three], NOW))).toEqual([
      'city:Accra', 'mode:SHORT_STAY', 'city:Kumasi', 'checked', 'mode:PERMANENT', 'top', 'type:Apartment', 'type:Villa',
    ])
  })

  it('no live homes, no rows', () => {
    expect(planRows([], NOW)).toEqual([])
  })

  it('the first row is a city\'s whenever a city has three homes (the tab placeholder is drawn in its shape)', () => {
    const rows = planRows([...many(3, { city: 'Ho', rentalModes: ['PERMANENT'] }), ...many(9, { city: 'x', propertyType: 'Studio' }).map((x, i) => ({ ...x, city: `Town ${i}` }))], NOW)
    expect(rows[0]).toMatchObject({ kind: 'city', city: 'Ho' })
  })

  it('is the same page whatever order the homes are read in', () => {
    const homes = launch()
    const again = [...homes].reverse()
    expect(planRows(again, NOW)).toEqual(planRows(homes, NOW))
  })
})

describe('planRows: which homes', () => {
  it('at most eight a row, in Explore\'s usual order (featured, best rated, newest)', () => {
    const homes = many(11, { city: 'Accra' })
    const star = h({ city: 'Accra', isFeatured: true })
    const rated = h({ city: 'Accra', avgRating: 4 })
    const fresh = h({ city: 'Accra', createdAt: ago(1) })
    const rows = planRows([...homes, fresh, rated, star], NOW)
    expect(rows[0].ids).toHaveLength(CARDS_PER_ROW)
    expect(rows[0].ids.slice(0, 3)).toEqual([star.id, rated.id, fresh.id])
  })

  it('a row shows the homes not already in a row above it first, then the others (a home can be in two rows)', () => {
    const accra = many(8, { city: 'Accra' })
    const elsewhere = many(3, { city: 'Tamale' }).map((x, i) => ({ ...x, city: `Village ${i}` }))
    const rows = planRows([...accra, ...elsewhere], NOW)
    expect(kinds(rows).slice(0, 2)).toEqual(['city:Accra', 'mode:SHORT_STAY'])
    // Short stays: the three not in Accra's row first, then five of Accra's again
    expect(rows[1].ids.slice(0, 3).sort()).toEqual(elsewhere.map((x) => x.id).sort())
    expect(rows[1].ids.slice(3).every((id) => rows[0].ids.includes(id))).toBe(true)
    expect(rows[1].ids).toHaveLength(8)
  })

  it('a row whose homes are all in rows above still stands', () => {
    const rows = planRows(many(3, { city: 'Accra' }), NOW)
    expect(kinds(rows)).toEqual(['city:Accra', 'mode:SHORT_STAY', 'type:Apartment'])
    expect(rows[1].ids.sort()).toEqual(rows[0].ids.slice().sort())
  })
})

describe('"New on FieGH"', () => {
  it('needs three homes listed in the last 30 days and twelve live homes in all', () => {
    expect(kinds(planRows([...many(3, { createdAt: ago(1) }), ...many(8)], NOW))).not.toContain('new')
    expect(kinds(planRows([...many(2, { createdAt: ago(1) }), ...many(10)], NOW))).not.toContain('new')
    const rows = planRows([...many(3, { createdAt: ago(1) }), ...many(9)], NOW)
    expect(kinds(rows)).toContain('new')
    // Every home new is no reason to leave it out
    expect(kinds(planRows(many(12, { createdAt: ago(1) }), NOW))).toContain('new')
  })

  it('has only homes from the last 30 days, the newest first', () => {
    const edge = h({ createdAt: ago(30) })
    const tooOld = h({ createdAt: new Date(NOW.getTime() - 30 * DAY - 1000) })
    const newest = h({ createdAt: ago(0.5) })
    const middle = h({ createdAt: ago(10) })
    const rows = planRows([...many(10), edge, tooOld, middle, newest], NOW)
    const row = rows.find((r) => r.kind === 'new')!
    expect(row.ids).toEqual([newest.id, middle.id, edge.id])
  })
})

describe('"Top-rated homes"', () => {
  it('an average of 4.5 or more from at least three reviews, the best first, then the most reviewed', () => {
    const a = h({ avgRating: 4.9, reviewCount: 3 })
    const b = h({ avgRating: 4.5, reviewCount: 30 })
    const c = h({ avgRating: 4.5, reviewCount: 3 })
    const low = h({ avgRating: 4.49, reviewCount: 50 })
    const few = h({ avgRating: 5, reviewCount: 2 })
    const row = planRows([...many(3), low, few, c, b, a], NOW).find((r) => r.kind === 'top')!
    expect(row.ids).toEqual([a.id, b.id, c.id])
  })
})

describe('home-type rows', () => {
  it('only the eight types the listing form offers, the most homes first, at most three', () => {
    const homes = [
      ...many(5, { propertyType: 'Castle' }), ...many(4, { propertyType: 'apartment' }),
      ...many(3, { propertyType: 'Studio' }), ...many(4, { propertyType: 'Villa' }), ...many(3, { propertyType: 'House' }),
      ...many(5, { propertyType: 'Guestroom' }),
    ]
    // Studio and House have three each: the listing form's order settles it
    expect(pickTypes(homes)).toEqual(['Guestroom', 'Villa', 'House'])
  })

  it('every type the form offers has a title, and nothing else does', () => {
    expect(Object.keys(TYPE_TITLES)).toEqual(PROPERTY_TYPES)
    expect(Object.values(TYPE_TITLES)).toEqual(['Apartments', 'Houses', 'Villas', 'Studios', 'Townhouses', 'Guestrooms', 'Entire compounds', 'Serviced apartments'])
  })
})

describe('"More homes on FieGH"', () => {
  it('as it was: only with fewer than two city rows, with the homes in no row above', () => {
    expect(kinds(planRows([...many(3, { city: 'Accra' }), ...many(3, { city: 'Kumasi' }), h({ city: 'Ho', rentalModes: ['PERMANENT'] })], NOW))).not.toContain('more')
    const odd = h({ city: 'Ho', rentalModes: ['PERMANENT'], propertyType: 'Villa' })
    const rows = planRows([...many(3, { city: 'Accra' }), odd], NOW)
    expect(rows.at(-1)).toEqual({ kind: 'more', ids: [odd.id] })
  })

  it('no city with three homes: one row of homes, at most eight', () => {
    const homes = many(10).map((x, i) => ({ ...x, city: `Town ${i}`, rentalModes: [], propertyType: `Kind ${i}` }))
    const rows = planRows(homes, NOW)
    expect(kinds(rows)).toEqual(['more'])
    expect(rows[0].ids).toHaveLength(8)
  })
})

describe('"See all"', () => {
  it('goes to search with the row\'s filter or order', () => {
    expect(seeAllHref({ kind: 'city', city: 'Cape Coast' })).toBe('/search?q=Cape%20Coast')
    expect(seeAllHref({ kind: 'mode', mode: 'TEMP_STAY' })).toBe('/search?mode=TEMP_STAY')
    expect(seeAllHref({ kind: 'new' })).toBe('/search')
    expect(seeAllHref({ kind: 'checked' })).toBe('/search?checked=true')
    expect(seeAllHref({ kind: 'top' })).toBe('/search?sort=top_rated')
    expect(seeAllHref({ kind: 'type', type: 'Entire compound' })).toBe('/search?propertyType=Entire%20compound')
    expect(seeAllHref({ kind: 'more' })).toBe('/search')
  })
})

describe('getExplore', () => {
  beforeEach(() => {
    reset(state)
    forgetCached('exchange-rate')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    vi.restoreAllMocks()
    person(state, 'host', 'HOST')
    person(state, 'gone', 'HOST', { suspendedAt: NOW })
    ;(state.tables.exchangeRate ??= []).push({ id: 'r', usdToGhs: 15.5, updatedAt: NOW })
  })

  it('makes rows of live homes only', async () => {
    for (let i = 0; i < 3; i++) home(state, `a${i}`, 'host', { city: 'Accra', photos: photo(`a${i}`) })
    home(state, 'off', 'host', { city: 'Accra', photos: photo('off'), isActive: false })
    home(state, 'held', 'host', { city: 'Accra', photos: photo('held'), isActive: false, moderationHold: true })
    home(state, 'suspended', 'gone', { city: 'Accra', photos: photo('s') })
    home(state, 'nophoto', 'host', { city: 'Accra' })
    const { rows, rate, failed } = await getExplore(NOW)
    expect(failed).toBe(false)
    expect(rate).toBe(15.5)
    expect(rows.map((r) => r.kind)).toEqual(['city', 'mode', 'type'])
    expect(rows[0]).toMatchObject({ kind: 'city', city: 'Accra' })
    for (const row of rows) expect(row.homes.map((x) => x.id).sort()).toEqual(['a0', 'a1', 'a2'])
    const shown = rows.flatMap((r) => r.homes.map((x) => x.id))
    for (const id of ['off', 'held', 'suspended', 'nophoto']) expect(shown).not.toContain(id)
  })

  it('a city with too few live homes has no row: its homes are in "More homes on FieGH"', async () => {
    home(state, 'a0', 'host', { city: 'Accra', photos: photo('a0') })
    home(state, 'a1', 'host', { city: 'Accra', photos: photo('a1') })
    home(state, 'held', 'host', { city: 'Accra', photos: photo('held'), isActive: false, moderationHold: true })
    const { rows } = await getExplore(NOW)
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('more')
    expect(rows[0].homes.map((x) => x.id).sort()).toEqual(['a0', 'a1'])
  })

  it('at most eight cards a row', async () => {
    for (let i = 0; i < 11; i++) home(state, `a${i}`, 'host', { city: 'Accra', photos: photo(`a${i}`) })
    for (let i = 0; i < 3; i++) home(state, `k${i}`, 'host', { city: 'Kumasi', photos: photo(`k${i}`) })
    const { rows } = await getExplore(NOW)
    expect(rows.length).toBeGreaterThan(2)
    for (const row of rows) expect(row.homes.length).toBeLessThanOrEqual(CARDS_PER_ROW)
    expect(rows.slice(0, 3).map((r) => [r.kind, r.homes.length])).toEqual([['city', 8], ['mode', 8], ['city', 3]])
  })

  it('no live homes: no rows, so the page shows its empty state', async () => {
    home(state, 'off', 'host', { photos: photo('off'), isActive: false })
    expect((await getExplore(NOW)).rows).toEqual([])
  })

  it('reads the database twice however many rows there are (once with no live homes)', async () => {
    const spy = vi.spyOn(db.listing, 'findMany')
    const types = ['Apartment', 'House', 'Villa', 'Studio']
    const cities = ['Accra', 'Kumasi', 'Tema', 'Ho', 'Tamale']
    for (let i = 0; i < 60; i++) {
      home(state, `x${i}`, 'host', {
        city: cities[i % 5], propertyType: types[i % 4], photos: photo(`x${i}`),
        rentalModes: JSON.stringify([['SHORT_STAY'], ['TEMP_STAY'], ['PERMANENT']][i % 3]),
        createdAt: i % 2 ? NOW : new Date('2025-01-01T00:00:00Z'), avgRating: i % 4 === 0 ? 4.8 : 0, reviewCount: i % 4 === 0 ? 5 : 0,
      })
    }
    for (let i = 0; i < 4; i++) (state.tables.listingCheck ??= []).push({ id: `c${i}`, listingId: `x${i}`, checkedAt: NOW, expiresAt: new Date('2028-01-01T00:00:00Z'), revokedAt: null })
    const { rows } = await getExplore(NOW)
    expect(rows).toHaveLength(MAX_ROWS)
    expect(rows.map((r) => r.kind)).toContain('checked')
    expect(rows.map((r) => r.kind)).toContain('top')
    expect(rows.map((r) => r.kind)).toContain('new')
    expect(spy).toHaveBeenCalledTimes(2)

    spy.mockClear()
    reset(state)
    person(state, 'host', 'HOST')
    await getExplore(NOW)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('a home switched off between the two reads leaves its rows; a row left with too few homes goes', async () => {
    for (let i = 0; i < 3; i++) home(state, `a${i}`, 'host', { city: 'Accra', photos: photo(`a${i}`) })
    for (let i = 0; i < 4; i++) home(state, `k${i}`, 'host', { city: 'Kumasi', photos: photo(`k${i}`), rentalModes: '["PERMANENT"]', propertyType: 'House' })
    const real = db.listing.findMany.bind(db.listing)
    let calls = 0
    vi.spyOn(db.listing, 'findMany').mockImplementation(((args: unknown) => {
      if (++calls === 2) (state.tables.listing as { id: string; isActive: boolean }[]).find((l) => l.id === 'a0')!.isActive = false
      return real(args as never)
    }) as never)
    const { rows } = await getExplore(NOW)
    const shown = rows.flatMap((r) => r.homes.map((x) => x.id))
    expect(shown).not.toContain('a0')
    // Accra's row, its short stays and its apartments had three homes and are left with two; Kumasi's four stand
    expect(rows.map((r) => r.kind === 'city' ? r.city : r.kind)).toEqual(['Kumasi', 'mode', 'type'])
  })
})

// AS10: a card's price is written the same way everywhere (Explore, search, Wishlists): whole dollars when there are
// no cents, cents when there are, never a stray decimal; cedis rounded to whole cedis with thousands marked.
describe('prices as cards write them', async () => {
  const { formatUsdCompact } = await import('@/lib/utils')
  it('dollars', () => {
    expect(formatUsdCompact(80)).toBe('$80')
    expect(formatUsdCompact(1250.5)).toBe('$1,250.50')
    expect(formatUsdCompact(0.1 + 0.2)).toBe('$0.30')
    expect(formatUsdCompact(1234567.891)).toBe('$1,234,567.89')
    expect(formatUsdCompact(18000 / 12)).toBe('$1,500')
    expect(formatUsdCompact(10000 / 12)).toBe('$833.33')
  })
  it('cedis', () => {
    expect(aboutCedis(1250.5, 15.655)).toBe('About GH₵ 19,577')
    expect(aboutCedis(80, 15.5)).toBe('About GH₵ 1,240')
    expect(aboutCedis(0.1 + 0.2, 15.5)).toBe('About GH₵ 5')
    expect(aboutCedis(1234567.891, 15.5)).toBe('About GH₵ 19,135,802')
  })
})
