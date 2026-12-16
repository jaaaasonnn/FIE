// Ratings and trust scores as people read them. Pure and imports nothing,
// so any page (desktop search included) may use it without adding a module.

/** "New" for a home with no reviews, otherwise its average to one decimal: "4.7". */
export function ratingText(avg: number | null | undefined, count: number | null | undefined): string {
  return count && count > 0 && avg != null && Number.isFinite(avg) ? avg.toFixed(1) : 'New'
}

/**
 * A host's average over every review of every home they list: each home's
 * stored average weighted by its number of reviews, so a home with no
 * reviews counts for nothing (not as 0). Null when there are no reviews.
 */
export function hostAvgRating(listings: { avgRating?: number | null; reviewCount?: number | null }[]): number | null {
  let sum = 0
  let count = 0
  for (const l of listings) {
    const n = l.reviewCount ?? 0
    if (n > 0 && l.avgRating != null && Number.isFinite(l.avgRating)) {
      sum += l.avgRating * n
      count += n
    }
  }
  return count > 0 ? sum / count : null
}

/**
 * Whether a trust score exists yet. A score starts at 0 and is only ever
 * raised by an approved ID (api/verifications), so 0 or none means "no score
 * yet" and is not shown. Admin pages show the stored number as it is.
 */
export function hasTrustScore(score: number | null | undefined): score is number {
  return typeof score === 'number' && score > 0
}
