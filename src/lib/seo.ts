// What search engines and link previews are told about a page: whether it may be indexed, its title and
// description, and its Open Graph and Twitter tags. Pure, and imports only types, so pages, robots.ts, sitemap.ts
// and the tests all read the same rules. The words are the pages' own: a title is a page's visible heading, a
// description its visible opening line (or the site's, APP_DESCRIPTION). Nothing here is new copy.
import type { Metadata, MetadataRoute } from 'next'

/**
 * Indexing is off unless ALLOW_INDEXING is exactly "true": a typo, an empty value or anything else keeps every
 * page noindex and robots.txt closed. Off by default so a preview, the beta or a copy of the site is never indexed.
 * Read when a page is drawn: a page drawn at build time (FAQ, Terms, Privacy, How it works) keeps the value the
 * build had, so after changing it, deploy again.
 */
export function indexingAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.ALLOW_INDEXING === 'true'
}

/** The robots meta tag every page carries while indexing is off. Undefined (no tag) once it is on. */
export function siteRobots(env: Record<string, string | undefined> = process.env): Metadata['robots'] {
  return indexingAllowed(env) ? undefined : { index: false, follow: false }
}

/** A page that is never to be indexed, whatever ALLOW_INDEXING says (a profile that is not public, a listing
 *  that is not shown to everyone, a listing that does not exist). */
export const NEVER_INDEX: NonNullable<Metadata['robots']> = { index: false, follow: false }

/** The site's address (NEXTAUTH_URL, with a scheme if it has none), as `appUrl` in lib/messaging/config.ts reads
 *  it: absolute links in the tags and the sitemap are built on it. */
export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = (env.NEXTAUTH_URL?.trim() || 'http://localhost:3000').replace(/\/+$/, '')
  if (/^https?:\/\//i.test(raw)) return raw
  return `${/^(localhost|127\.)/.test(raw) ? 'http' : 'https'}://${raw}`
}

/** The picture a link preview shows when a page has none of its own: the FieGH mark on the brand's off-white
 *  (public/og-image.png, drawn by scripts/og-image.mjs). */
export const DEFAULT_OG_IMAGE = { url: '/og-image.png', width: 1200, height: 630, alt: 'FieGH' } as const

export const SITE_NAME = 'FieGH'

/** "Page title | FieGH", the pattern the site's titles already use (FAQ, account). */
export const pageTitle = (name: string) => `${name} | ${SITE_NAME}`

/** The title of a listing page that draws "Listing not found": its tags for a listing that does not exist, and
 *  the page's own <title> whenever it draws those words (ListingNotFound), so a title kept from a prefetch made
 *  while the home was public never stays on it (AS43). */
export const LISTING_NOT_FOUND_TITLE = pageTitle('Listing not found')

type OgImage = { url: string; width?: number; height?: number; alt?: string }

/**
 * Title, description, canonical address and the Open Graph and Twitter tags for one page. A page that sets its own
 * Open Graph tags replaces the layout's whole set (Next merges metadata one key deep), so each page gets the full
 * set from here, with the default picture unless it has one of its own.
 */
export function pageMeta(o: { title: string; description?: string; path: string; image?: OgImage; robots?: Metadata['robots'] }): Metadata {
  const image = o.image ?? DEFAULT_OG_IMAGE
  return {
    title: o.title,
    ...(o.description ? { description: o.description } : {}),
    alternates: { canonical: o.path },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      locale: 'en_GH',
      title: o.title,
      ...(o.description ? { description: o.description } : {}),
      url: o.path,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title: o.title,
      ...(o.description ? { description: o.description } : {}),
      images: [image.url],
    },
    ...(o.robots ? { robots: o.robots } : {}),
  }
}

/** A description cut to at most `max` characters at a word, on one line. */
export function shortDescription(text: string | null | undefined, max = 200): string | undefined {
  const one = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!one) return undefined
  if (one.length <= max) return one
  const cut = one.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:!-]+$/, '')}…`
}

/** A listing's photos column (a JSON array of addresses) read safely: anything else is no photos. */
export function photoList(photos: unknown): string[] {
  if (typeof photos !== 'string') return []
  try {
    const list: unknown = JSON.parse(photos)
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string' && /^https:\/\//.test(p)) : []
  } catch {
    return []
  }
}

/** A photo through next/image at 1200 px (a size next.config allows), as the gallery asks for it: a preview gets a
 *  resized picture, not the original upload. */
export const previewImage = (src: string) => `/_next/image?url=${encodeURIComponent(src)}&w=1200&q=75`

export type ListingForMeta = {
  id: string
  title: string
  description: string | null
  city: string
  neighbourhood: string | null
  photos: string
  isActive: boolean
  moderationHold: boolean
  host: { suspendedAt: Date | null }
}

/**
 * A listing page's tags. Only a listing everyone may see (switched on, not on hold, host not suspended:
 * `listingVisible` for a visitor who is signed out) has its title, description and photo in them. One that exists
 * but is not shown to everyone keeps the site's own title and picture (its host, an admin or a guest who booked it
 * may be the one looking); one that does not exist gets the heading its page shows, "Listing not found". Neither is
 * ever indexed, so the tags never tell anyone about a home they could not open.
 */
export function listingMeta(listing: ListingForMeta | null, isPublic: (l: ListingForMeta) => boolean): Metadata {
  if (!listing) return { title: LISTING_NOT_FOUND_TITLE, robots: NEVER_INDEX }
  if (!isPublic(listing)) return { robots: NEVER_INDEX }
  const place = [listing.neighbourhood, listing.city].filter(Boolean).join(', ')
  const photo = photoList(listing.photos)[0]
  return pageMeta({
    title: pageTitle(listing.title),
    description: shortDescription(listing.description) ?? (place || undefined),
    path: `/listings/${listing.id}`,
    image: photo ? { url: previewImage(photo), width: 1200, alt: listing.title } : undefined,
  })
}

/** The public pages a sitemap lists, besides the listings. Nothing behind a sign-in, no admin, no API. */
export const SITEMAP_PAGES = ['/', '/search', '/how-it-works', '/faq', '/terms', '/privacy'] as const

/** Paths that robots.txt keeps crawlers out of even when indexing is on: everything behind a sign-in, and the API. */
export const PRIVATE_PATHS = [
  '/api/', '/admin', '/dashboard/', '/account', '/messages', '/checkout/', '/bookings/', '/auth/', '/login',
  '/profile/edit', '/become-a-host',
] as const

/** True for an address the sitemap must never hold. */
export function isPrivatePath(path: string): boolean {
  return PRIVATE_PATHS.some((p) => {
    const base = p.replace(/\/$/, '')
    return path === base || path.startsWith(`${base}/`)
  })
}

export function robotsFile(env: Record<string, string | undefined> = process.env): MetadataRoute.Robots {
  if (!indexingAllowed(env)) return { rules: { userAgent: '*', disallow: '/' } }
  return {
    rules: { userAgent: '*', allow: '/', disallow: [...PRIVATE_PATHS] },
    sitemap: `${siteUrl(env)}/sitemap.xml`,
  }
}

/** The sitemap's entries: the public pages, then each listing everyone may see. Private addresses are dropped
 *  whatever is passed in. */
export function sitemapEntries(base: string, listings: { id: string; updatedAt: Date }[]): MetadataRoute.Sitemap {
  const pages = SITEMAP_PAGES.map((p) => ({ url: p === '/' ? base : `${base}${p}`, changeFrequency: 'daily' as const }))
  const homes = listings.map((l) => ({ url: `${base}/listings/${encodeURIComponent(l.id)}`, lastModified: l.updatedAt }))
  return [...pages, ...homes].filter((e) => !isPrivatePath(new URL(e.url).pathname))
}
