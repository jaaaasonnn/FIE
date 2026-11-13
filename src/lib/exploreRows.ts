// Explore on a phone (app shell, stage 2; more rows in explore-rows): which rows there are, which homes are in each,
// and what a card's price says. Pure, so the rules are tested on their own (exploreRows.test.ts); the database
// reads are lib/explore.ts. Imports nothing: components/home/ExplorePhone.tsx draws from it.

/** A city needs this many live homes for a row of its own */
export const MIN_HOMES_PER_CITY = 3
export const MAX_CITY_ROWS = 4
export const CARDS_PER_ROW = 8
/** With fewer city rows than this, one row of other homes follows them ("More homes on FieGH") */
export const MIN_CITY_ROWS = 2
/** Every other row needs this many live homes, and the page has at most MAX_ROWS rows */
export const MIN_HOMES_PER_ROW = 3
export const MAX_ROWS = 12
/** "New on FieGH": homes listed in the last NEW_DAYS days, shown only once FieGH has NEW_MIN_LIVE live homes */
export const NEW_DAYS = 30
export const NEW_MIN_LIVE = 12
/** "Top-rated homes": an average of TOP_MIN_RATING or more from at least TOP_MIN_REVIEWS reviews */
export const TOP_MIN_RATING = 4.5
export const TOP_MIN_REVIEWS = 3
export const MAX_TYPE_ROWS = 3

/**
 * The home types a row can be made of, with the row's title: the eight the listing form offers (PROPERTY_TYPES in
 * lib/utils.ts, the same order). A host's own wording for a type never becomes a row or a title.
 */
export const TYPE_TITLES: Record<string, string> = {
  'Apartment': 'Apartments',
  'House': 'Houses',
  'Villa': 'Villas',
  'Studio': 'Studios',
  'Townhouse': 'Townhouses',
  'Guestroom': 'Guestrooms',
  'Entire compound': 'Entire compounds',
  'Serviced apartment': 'Serviced apartments',
}

export type RowMode = 'SHORT_STAY' | 'TEMP_STAY' | 'PERMANENT'

/** One live home as the first read gives it: what decides which rows it can be in, and their order */
export type IndexHome = {
  id: string
  city: string
  propertyType: string
  rentalModes: string[]
  createdAt: Date
  avgRating: number
  reviewCount: number
  isFeatured: boolean
  /** It has the "Address and photos checked" badge now */
  checked: boolean
}

/** What a row is: its title and its "See all" come from this alone */
export type RowKey =
  | { kind: 'city'; city: string }
  | { kind: 'mode'; mode: RowMode }
  | { kind: 'new' | 'checked' | 'top' | 'more' }
  | { kind: 'type'; type: string }

export type RowPlan = RowKey & { ids: string[] }

type Slot =
  | { kind: 'city'; n: number }
  | { kind: 'mode'; mode: RowMode }
  | { kind: 'new' | 'checked' | 'top' }
  | { kind: 'type'; n: number }

/**
 * The page from the top: the cities mixed in with the other rows. A row without enough homes is left out and the
 * next one moves up.
 */
const SLOTS: Slot[] = [
  { kind: 'city', n: 0 },
  { kind: 'mode', mode: 'SHORT_STAY' },
  { kind: 'city', n: 1 },
  { kind: 'new' },
  { kind: 'mode', mode: 'TEMP_STAY' },
  { kind: 'city', n: 2 },
  { kind: 'checked' },
  { kind: 'mode', mode: 'PERMANENT' },
  { kind: 'top' },
  { kind: 'type', n: 0 },
  { kind: 'city', n: 3 },
  { kind: 'type', n: 1 },
  { kind: 'type', n: 2 },
]

const DAY_MS = 86_400_000
const time = (d: Date) => d.getTime()

/** Explore's usual order (featured, then the best rated, then the newest); the id settles a tie, so a page is the same each time */
function usual(a: IndexHome, b: IndexHome): number {
  return Number(b.isFeatured) - Number(a.isFeatured) || b.avgRating - a.avgRating || time(b.createdAt) - time(a.createdAt) || a.id.localeCompare(b.id)
}
const newest = (a: IndexHome, b: IndexHome) => time(b.createdAt) - time(a.createdAt) || a.id.localeCompare(b.id)
const bestRated = (a: IndexHome, b: IndexHome) => b.avgRating - a.avgRating || b.reviewCount - a.reviewCount || newest(a, b)

/** The home types with a row: the eight known ones with enough homes, the most homes first, at most MAX_TYPE_ROWS */
export function pickTypes(homes: IndexHome[]): string[] {
  const known = Object.keys(TYPE_TITLES)
  const counts = new Map<string, number>()
  for (const h of homes) if (known.includes(h.propertyType)) counts.set(h.propertyType, (counts.get(h.propertyType) ?? 0) + 1)
  return [...counts.entries()]
    .filter(([, n]) => n >= MIN_HOMES_PER_ROW)
    .sort((a, b) => b[1] - a[1] || known.indexOf(a[0]) - known.indexOf(b[0]))
    .slice(0, MAX_TYPE_ROWS)
    .map(([type]) => type)
}

/**
 * Explore's rows, from every live home: which rows, in what order, and which homes in each (at most CARDS_PER_ROW).
 * A row has only homes that belong in it, and needs MIN_HOMES_PER_ROW of them (a city MIN_HOMES_PER_CITY); it
 * shows homes not already in a row above it first, then the others, so a home can be in more than one row.
 * "More homes on FieGH" is as it was: with fewer than MIN_CITY_ROWS city rows, the homes in no row above, however
 * few. At most MAX_ROWS rows in all.
 */
export function planRows(homes: IndexHome[], now: Date): RowPlan[] {
  const cities = pickCities(homes.map((h) => h.city))
  const types = pickTypes(homes)
  const since = time(now) - NEW_DAYS * DAY_MS

  const candidates = (slot: Slot): { plan: RowKey; homes: IndexHome[] } | null => {
    switch (slot.kind) {
      case 'city': {
        const c = cities[slot.n]
        if (!c) return null
        const keys = new Set(c.variants)
        return { plan: { kind: 'city', city: c.label }, homes: homes.filter((h) => keys.has(h.city)).sort(usual) }
      }
      case 'mode':
        return { plan: { kind: 'mode', mode: slot.mode }, homes: homes.filter((h) => h.rentalModes.includes(slot.mode)).sort(usual) }
      case 'new':
        if (homes.length < NEW_MIN_LIVE) return null
        return { plan: { kind: 'new' }, homes: homes.filter((h) => time(h.createdAt) >= since).sort(newest) }
      case 'checked':
        return { plan: { kind: 'checked' }, homes: homes.filter((h) => h.checked).sort(usual) }
      case 'top':
        return { plan: { kind: 'top' }, homes: homes.filter((h) => h.avgRating >= TOP_MIN_RATING && h.reviewCount >= TOP_MIN_REVIEWS).sort(bestRated) }
      case 'type': {
        const type = types[slot.n]
        if (!type) return null
        return { plan: { kind: 'type', type }, homes: homes.filter((h) => h.propertyType === type).sort(usual) }
      }
    }
  }

  const shown = new Set<string>()
  const rows: RowPlan[] = []
  for (const slot of SLOTS) {
    if (rows.length >= MAX_ROWS) break
    const found = candidates(slot)
    // A city's homes were counted by pickCities (MIN_HOMES_PER_CITY); every other row needs MIN_HOMES_PER_ROW
    if (!found || found.homes.length < (slot.kind === 'city' ? MIN_HOMES_PER_CITY : MIN_HOMES_PER_ROW)) continue
    const fresh = found.homes.filter((h) => !shown.has(h.id))
    const again = found.homes.filter((h) => shown.has(h.id))
    const ids = [...fresh, ...again].slice(0, CARDS_PER_ROW).map((h) => h.id)
    ids.forEach((id) => shown.add(id))
    rows.push({ ...found.plan, ids })
  }

  const cityRows = rows.filter((r) => r.kind === 'city').length
  if (cityRows < MIN_CITY_ROWS && rows.length < MAX_ROWS) {
    const rest = homes.filter((h) => !shown.has(h.id)).sort(usual).slice(0, CARDS_PER_ROW)
    if (rest.length > 0) rows.push({ kind: 'more', ids: rest.map((h) => h.id) })
  }
  return rows
}

/** Where a row's "See all" goes: search with the row's filter or order (lib/searchQuery.ts reads each) */
export function seeAllHref(row: RowKey): string {
  switch (row.kind) {
    case 'city': return `/search?q=${encodeURIComponent(row.city)}`
    case 'mode': return `/search?mode=${row.mode}`
    case 'checked': return '/search?checked=true'
    case 'top': return '/search?sort=top_rated'
    case 'type': return `/search?propertyType=${encodeURIComponent(row.type)}`
    case 'new':
    case 'more': return '/search'
  }
}

/** Hosts type the city: "Accra", "accra " and "Accra" are one place. */
export function cityKey(city: string): string {
  return city.trim().replace(/\s+/g, ' ').toLowerCase()
}

export type CityPick = {
  /** The spelling most of its homes use (the first in alphabetical order on a tie) */
  label: string
  /** Every spelling stored for it, to ask the database for its homes */
  variants: string[]
  count: number
}

/**
 * The cities with a row: at least MIN_HOMES_PER_CITY live homes, the most homes first (then by name), at most
 * MAX_CITY_ROWS. `cities` is the stored city of every live home, one entry per home.
 */
export function pickCities(cities: string[]): CityPick[] {
  const byKey = new Map<string, Map<string, number>>()
  for (const raw of cities) {
    const key = cityKey(raw)
    if (!key) continue
    const spellings = byKey.get(key) ?? new Map<string, number>()
    spellings.set(raw, (spellings.get(raw) ?? 0) + 1)
    byKey.set(key, spellings)
  }
  const picks: CityPick[] = []
  for (const spellings of byKey.values()) {
    const entries = [...spellings.entries()]
    const count = entries.reduce((n, [, c]) => n + c, 0)
    if (count < MIN_HOMES_PER_CITY) continue
    const [label] = entries
      .map(([s, c]) => [s.trim().replace(/\s+/g, ' '), c] as const)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'))[0]
    picks.push({ label, variants: entries.map(([s]) => s), count })
  }
  return picks.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'en')).slice(0, MAX_CITY_ROWS)
}

export type CardPriceInput = {
  rentalModes: string[]
  priceNightly: number | null
  priceMonthly: number | null
  priceAnnual: number | null
}

export type CardPrice = { usd: number; unit: '/night' | '/month' }

/**
 * Per night for a home that offers short stays, otherwise per month, as the listing page's booking box shows
 * it: a monthly stay's monthly price, a long-term home's yearly price / 12 (ListingClient.tsx). Null when the
 * home has no usable price.
 */
export function cardPrice(l: CardPriceInput): CardPrice | null {
  const offers = (m: string) => l.rentalModes.includes(m)
  const ok = (n: number | null): n is number => typeof n === 'number' && n > 0
  if (offers('SHORT_STAY') && ok(l.priceNightly)) return { usd: l.priceNightly, unit: '/night' }
  if (offers('TEMP_STAY') && ok(l.priceMonthly)) return { usd: l.priceMonthly, unit: '/month' }
  if (offers('PERMANENT') && ok(l.priceAnnual)) return { usd: l.priceAnnual / 12, unit: '/month' }
  return null
}

/**
 * A search card's price for the rental type searched: per night for Short Stay, per month for Monthly, a long-term
 * home's yearly price / 12 per month for Long-Term, and with no type chosen the same rule as Explore.
 */
export function cardPriceFor(l: CardPriceInput, mode: string): CardPrice | null {
  const ok = (n: number | null): n is number => typeof n === 'number' && n > 0
  if (mode === 'SHORT_STAY') return ok(l.priceNightly) ? { usd: l.priceNightly, unit: '/night' } : cardPrice(l)
  if (mode === 'TEMP_STAY') return ok(l.priceMonthly) ? { usd: l.priceMonthly, unit: '/month' } : cardPrice(l)
  if (mode === 'PERMANENT') return ok(l.priceAnnual) ? { usd: l.priceAnnual / 12, unit: '/month' } : cardPrice(l)
  return cardPrice(l)
}

/**
 * The stay price for the dates searched, as the booking box works it out (price per unit x units): nights x the
 * nightly price for a short stay, months x the monthly price for a monthly stay. Null for anything else (a
 * long-term rental, no dates, or a price that is not per night or per month). Never the deposit.
 */
export function stayPrice(price: CardPrice | null, dates: { mode: string; checkIn: string; checkOut: string; months: string }): { usd: number; units: number; unit: 'night' | 'month' } | null {
  if (!price || !dates.checkIn) return null
  if (price.unit === '/night' && (dates.mode === 'SHORT_STAY' || dates.mode === '') && dates.checkOut) {
    const nights = Math.round((Date.parse(`${dates.checkOut}T12:00:00Z`) - Date.parse(`${dates.checkIn}T12:00:00Z`)) / 86_400_000)
    return nights > 0 ? { usd: price.usd * nights, units: nights, unit: 'night' } : null
  }
  const months = parseInt(dates.months, 10)
  if (price.unit === '/month' && dates.mode === 'TEMP_STAY' && months > 0) return { usd: price.usd * months, units: months, unit: 'month' }
  return null
}

/** "About GH₵ 1,550", written as the listing page writes it */
export function aboutCedis(usd: number, rate: number): string {
  return `About GH₵ ${(usd * rate).toLocaleString('en-US', { maximumFractionDigits: 0 })}`
}
