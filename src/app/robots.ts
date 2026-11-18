import type { MetadataRoute } from 'next'
import { robotsFile } from '@/lib/seo'

// robots.txt (lib/seo.ts): closed to every crawler unless ALLOW_INDEXING is exactly "true"; open then, except the
// pages behind a sign-in and the API, with the sitemap's address. Read on every request, so it follows the
// deployment's own setting.
export const dynamic = 'force-dynamic'

export default function robots(): MetadataRoute.Robots {
  return robotsFile()
}
