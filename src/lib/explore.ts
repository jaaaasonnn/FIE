import { db } from '@/lib/db'
import { cached } from '@/lib/shortCache'
import { envRate, rateInForce } from '@/lib/exchangeRateShared'
import { HOST_NOT_SUSPENDED } from '@/lib/suspension'
import { liveChecksInclude } from '@/lib/listingChecks'
import { liveCheck, publicCheck, type PublicCheck } from '@/lib/listingCheckRules'
import { MIN_HOMES_PER_CITY, MIN_HOMES_PER_ROW, cardPrice, cityKey, planRows, type CardPrice, type IndexHome, type RowKey } from '@/lib/exploreRows'

// What Explore shows on a phone (app shell, stage 2; more rows in explore-rows): rows of live homes, read with the
// home page. The page is kept ready made and drawn again at most once a minute or after a change that could take a
// home off it (lib/homePage.ts), so these reads run then, never once per visit. Two reads, however many rows: every
// live home's few row facts (lib/exploreRows.ts picks the rows and their homes from them), then the cards of the
// homes picked. No read per row.

/**
 * A live home: switched on, not on hold, its host not suspended, with a photo. A home on hold has isActive
 * false, so isActive alone already leaves it out; moderationHold is named too, as the hero's query does.
 */
export const LIVE_HOME = {
  isActive: true,
  moderationHold: false,
  host: { ...HOST_NOT_SUSPENDED },
  NOT: { photos: '[]' },
} as const

/** A home counted on the desktop home page's region tiles (/api/listings/region-counts): as search shows it,
 *  switched on, not on hold, host not suspended (AS7). A photo is not needed to be counted. */
export const REGION_COUNTED = {
  isActive: true,
  moderationHold: false,
  host: { ...HOST_NOT_SUSPENDED },
} as const

export type ExploreCard = {
  id: string
  title: string
  city: string
  neighbourhood: string | null
  photo: string
  avgRating: number
  reviewCount: number
  price: CardPrice | null
  check: PublicCheck | null
}

export type ExploreRow = RowKey & { homes: ExploreCard[] }

export type Explore = {
  rows: ExploreRow[]
  /** USD to GHS, as guests are shown it (GET /api/exchange-rate); null when there is no usable rate (dollars only) */
  rate: number | null
  /** Places to suggest in the search sheet: the cities with live homes, the most homes first */
  places: string[]
  /** The database could not be read while the site was being built: the rows say so and link to search */
  failed: boolean
}

const CARD_SELECT = {
  id: true, title: true, city: true, neighbourhood: true, photos: true, avgRating: true, reviewCount: true,
  rentalModes: true, priceNightly: true, priceMonthly: true, priceAnnual: true,
} as const

/** What decides which rows a home can be in, and their order (IndexHome) */
const INDEX_SELECT = {
  id: true, city: true, propertyType: true, rentalModes: true, createdAt: true, avgRating: true, reviewCount: true, isFeatured: true,
} as const

function parseList(value: string | null | undefined): string[] {
  try {
    const list = JSON.parse(value || '[]')
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string' && v.length > 0) : []
  } catch {
    return []
  }
}

type Row = {
  id: string; title: string; city: string; neighbourhood: string | null; photos: string; avgRating: number
  reviewCount: number; rentalModes: string; priceNightly: number | null; priceMonthly: number | null
  priceAnnual: number | null; checks?: { checkedAt: Date; expiresAt: Date; revokedAt: Date | null }[]
}

function toCard(l: Row, now: Date): ExploreCard | null {
  const photo = parseList(l.photos)[0]
  if (!photo) return null
  return {
    id: l.id, title: l.title, city: l.city, neighbourhood: l.neighbourhood, photo,
    avgRating: l.avgRating, reviewCount: l.reviewCount,
    price: cardPrice({ rentalModes: parseList(l.rentalModes), priceNightly: l.priceNightly, priceMonthly: l.priceMonthly, priceAnnual: l.priceAnnual }),
    check: publicCheck(liveCheck(l.checks, now)),
  }
}

/** The rate guests are shown: the same read, and the same short-kept answer, as GET /api/exchange-rate. Null: there is
 *  no usable rate, and cards show dollars only. */
export function shownRate(): Promise<number | null> {
  return cached('exchange-rate', async () => {
    const rateRow = await db.exchangeRate.findFirst({ orderBy: { updatedAt: 'desc' }, select: { usdToGhs: true } })
    return rateInForce(rateRow, process.env.INITIAL_USD_TO_GHS)
  })
}

async function readExplore(now: Date): Promise<Omit<Explore, 'failed'>> {
  const include = { checks: liveChecksInclude(now) }
  // Read 1: every live home's row facts
  const [homes, rate] = await Promise.all([
    db.listing.findMany({ where: LIVE_HOME, select: { ...INDEX_SELECT, ...include } }),
    shownRate(),
  ])
  const index: IndexHome[] = homes.map((h) => ({
    id: h.id, city: h.city, propertyType: h.propertyType, rentalModes: parseList(h.rentalModes), createdAt: h.createdAt,
    avgRating: h.avgRating, reviewCount: h.reviewCount, isFeatured: h.isFeatured, checked: liveCheck(h.checks, now) !== null,
  }))
  const plans = planRows(index, now)

  // Read 2: the cards of the homes picked, all rows at once. Live again: a home switched off between the two reads
  // is left out
  const ids = [...new Set(plans.flatMap((p) => p.ids))]
  const found = ids.length === 0 ? [] : await db.listing.findMany({
    where: { ...LIVE_HOME, id: { in: ids } }, select: { ...CARD_SELECT, ...include },
  }) as Row[]
  const cards = new Map<string, ExploreCard>()
  for (const l of found) {
    const made = toCard(l, now)
    if (made) cards.set(made.id, made)
  }

  const rows: ExploreRow[] = []
  for (const { ids: rowIds, ...key } of plans) {
    const rowHomes = rowIds.map((id) => cards.get(id)).filter((c): c is ExploreCard => !!c)
    // Still enough homes for the row after any that left between the reads ("More homes" needs only one)
    const least = key.kind === 'more' ? 1 : key.kind === 'city' ? MIN_HOMES_PER_CITY : MIN_HOMES_PER_ROW
    if (rowHomes.length >= least) rows.push({ ...key, homes: rowHomes })
  }

  return { rows, rate, places: placesOf(homes) }
}

/**
 * Places to suggest in the search sheet (components/search/SearchSheet.tsx): every city with a live home, the
 * most homes first, one spelling each. Kept for a few seconds (lib/shortCache.ts): the search page asks on
 * every visit.
 */
export function livePlaces(): Promise<string[]> {
  return cached('live-places', async () => placesOf(await db.listing.findMany({ where: LIVE_HOME, select: { city: true } })))
}

function placesOf(homes: { city: string }[]): string[] {
  const counts = new Map<string, { label: string; n: number }>()
  for (const { city } of homes) {
    const key = cityKey(city)
    if (!key) continue
    const seen = counts.get(key)
    counts.set(key, { label: seen?.label ?? city.trim().replace(/\s+/g, ' '), n: (seen?.n ?? 0) + 1 })
  }
  return [...counts.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label, 'en')).map((p) => p.label)
}

/**
 * Explore's rows. If the database cannot be read while the page is being drawn again, this throws, so Next
 * keeps serving the last good copy; only while the site is being built (no copy yet) does it answer with
 * `failed`, and the rows then say so and link to search.
 */
export async function getExplore(now: Date = new Date()): Promise<Explore> {
  try {
    return { ...(await readExplore(now)), failed: false }
  } catch (error) {
    if (process.env.NEXT_PHASE !== 'phase-production-build') throw error
    console.error('[Explore] could not read the homes while building:', error instanceof Error ? error.message : 'unknown')
    return { rows: [], rate: envRate(process.env.INITIAL_USD_TO_GHS), places: [], failed: true }
  }
}
