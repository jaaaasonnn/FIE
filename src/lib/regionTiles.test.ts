import { describe, expect, it } from 'vitest'
import { shownRegions } from './regionTiles'

const regions = [{ name: 'Greater Accra' }, { name: 'Ashanti' }, { name: 'Western' }, { name: 'Central' }]
const names = (counts: Record<string, number> | null) => shownRegions(regions, counts).map((r) => r.name)

describe('region tiles on the desktop home page', () => {
  it('draws every region while the counts load', () => {
    expect(names(null)).toEqual(['Greater Accra', 'Ashanti', 'Western', 'Central'])
  })

  it('leaves out a region with no homes once the counts are known, keeping the order', () => {
    expect(names({ 'Greater Accra': 0, Ashanti: 3, Western: 0, Central: 1 })).toEqual(['Ashanti', 'Central'])
    // A region missing from the counts has none
    expect(names({ Western: 2 })).toEqual(['Western'])
  })

  it('leaves none when no region has a home, so the section is not drawn', () => {
    expect(names({})).toEqual([])
    expect(names({ 'Greater Accra': 0, Ashanti: 0 })).toEqual([])
  })
})
