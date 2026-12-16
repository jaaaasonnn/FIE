import { describe, expect, it } from 'vitest'
import { hasTrustScore, hostAvgRating, ratingText } from './ratings'

// beta-fixes items 1, 4 and 6: a host's average over real reviews, "New" for
// no reviews, one decimal everywhere, and no trust score until one exists.

describe('ratingText', () => {
  it('is "New" for a home with no reviews, whatever average is stored', () => {
    expect(ratingText(0, 0)).toBe('New')
    expect(ratingText(4.5, 0)).toBe('New')
    expect(ratingText(null, null)).toBe('New')
    expect(ratingText(undefined, 3)).toBe('New')
    expect(ratingText(Number.NaN, 3)).toBe('New')
  })

  it('is the average to one decimal once there are reviews', () => {
    expect(ratingText(4.67, 3)).toBe('4.7')
    expect(ratingText(5, 1)).toBe('5.0')
    expect(ratingText(4.25, 4)).toBe('4.3')
  })
})

describe('hostAvgRating', () => {
  it('leaves homes with no reviews out of the average, rather than counting them as 0', () => {
    // The beta walkthrough: one reviewed home among several new ones showed 0.8
    const listings = [
      { avgRating: 4.67, reviewCount: 6 },
      { avgRating: 0, reviewCount: 0 },
      { avgRating: 0, reviewCount: 0 },
      { avgRating: 0, reviewCount: 0 },
      { avgRating: 0, reviewCount: 0 },
      { avgRating: 0, reviewCount: 0 },
    ]
    expect(hostAvgRating(listings)).toBeCloseTo(4.67, 5)
    expect(hostAvgRating(listings)!.toFixed(1)).toBe('4.7')
  })

  it('weights each home by its reviews, so it is the average of the reviews themselves', () => {
    // Reviews 5,5,5 on one home and 3 on the other: (15 + 3) / 4 = 4.5, not (5 + 3) / 2 = 4
    expect(hostAvgRating([{ avgRating: 5, reviewCount: 3 }, { avgRating: 3, reviewCount: 1 }])).toBe(4.5)
  })

  it('is null with no reviews at all, or no homes', () => {
    expect(hostAvgRating([])).toBeNull()
    expect(hostAvgRating([{ avgRating: 0, reviewCount: 0 }, { avgRating: null, reviewCount: null }])).toBeNull()
  })
})

describe('hasTrustScore', () => {
  it('is false for a score that does not exist yet: none, or the starting 0', () => {
    expect(hasTrustScore(0)).toBe(false)
    expect(hasTrustScore(null)).toBe(false)
    expect(hasTrustScore(undefined)).toBe(false)
  })

  it('is true once a score has been earned (an approved ID adds 40)', () => {
    expect(hasTrustScore(40)).toBe(true)
    expect(hasTrustScore(100)).toBe(true)
  })
})
