import type { MetadataRoute } from 'next'
import { db } from '@/lib/db'
import { LIVE_HOME } from '@/lib/explore'
import { siteUrl, sitemapEntries } from '@/lib/seo'

// sitemap.xml (lib/seo.ts): the main public pages, then every home anyone may open (LIVE_HOME: switched on, not on
// hold, host not suspended, a photo). Nothing behind a sign-in, no admin, no API. Read on every request; if the
// database cannot be read the pages are listed alone.
export const dynamic = 'force-dynamic'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const homes = await db.listing
    .findMany({ where: LIVE_HOME, select: { id: true, updatedAt: true }, orderBy: { updatedAt: 'desc' }, take: 45000 })
    .catch(() => [])
  return sitemapEntries(siteUrl(), homes)
}
