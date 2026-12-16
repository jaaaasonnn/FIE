import { describe, expect, it } from 'vitest'
import { RENTAL_MODES as FORM_MODES } from './utils'
import { RENTAL_MODES } from './rentalModes'

// beta-fixes item 6: the host's listing form names each rental type as guests see it
// (Monthly, Long-Term), with the month ranges as the smaller line under it.
describe('the host form names rental types as guests see them', () => {
  it('uses the same label as the rest of the site for each type', () => {
    for (const { value, label } of RENTAL_MODES) expect(FORM_MODES[value].label).toBe(label)
  })
  it('keeps the month ranges as the helper line', () => {
    expect(FORM_MODES.TEMP_STAY.desc).toBe('1 to 11 months')
    expect(FORM_MODES.PERMANENT.desc).toBe('12+ months lease')
  })
})
