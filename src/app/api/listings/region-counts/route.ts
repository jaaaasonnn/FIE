import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { cached } from '@/lib/shortCache'
import { REGION_COUNTED } from '@/lib/explore'

/**
 * GET /api/listings/region-counts — public, unauthenticated. Real active
 * listing counts grouped by region, so the landing page's region cards
 * (and anything else needing this) never have to hardcode a number that
 * goes stale the moment inventory changes. Regions with zero listings
 * simply don't appear in the response — the caller decides how to render
 * that (e.g. "Coming soon"), not this endpoint.
 *
 * Counted as search shows them (REGION_COUNTED, AS7): a suspended host's
 * homes and homes on hold are not counted.
 */
export async function GET() {
  // Kept for a few seconds: every visit to the home page asks (lib/shortCache.ts)
  const counts = await cached('region-counts', async () => {
    const rows = await db.listing.groupBy({
      by: ['region'],
      where: REGION_COUNTED,
      _count: true,
    })
    return Object.fromEntries(rows.map((r) => [r.region, r._count]))
  })
  return NextResponse.json({ counts })
}
