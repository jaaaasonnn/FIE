import { describe, expect, it } from 'vitest'
import { NO_PAYOUT_LINE, amountPaidFor, guestRefundLine, hostEarningLine } from './hostEarningLine'
import { PLATFORM_COMMISSION } from './utils'

// beta-fixes item 2: the host bookings page says what the payout code does.
// A cancelled or declined booking is never paid out (initiateHostPayout), so
// it shows no earnings and the guest's refund; any other booking earns the
// host's share of the stay price less any of it refunded.

const base = { subtotal: 90, totalPrice: 90 }
const keeps = 1 - PLATFORM_COMMISSION

describe('hostEarningLine', () => {
  it('a standing booking: the host share of the whole stay price', () => {
    expect(hostEarningLine({ ...base, status: 'CONFIRMED' })).toEqual({ noPayout: false, text: `You earn $${(90 * keeps).toFixed(2)} after commission` })
    expect(hostEarningLine({ ...base, status: 'COMPLETED', refund: null }).text).toBe('You earn $81.00 after commission')
  })

  it('a dispute part refund: the share of what is left of the stay price', () => {
    const b = { ...base, status: 'CONFIRMED', refund: { reason: 'DISPUTE_PARTIAL', amount: 45, stayRefund: 45 } }
    expect(hostEarningLine(b).text).toBe('You earn $40.50 after commission')
  })

  it('a dispute full refund: $0', () => {
    const b = { ...base, status: 'CONFIRMED', refund: { reason: 'DISPUTE_FULL', amount: 90, stayRefund: 90 } }
    expect(hostEarningLine(b).text).toBe('You earn $0.00 after commission')
  })

  it('a deposit returned leaves the stay price whole', () => {
    const b = { ...base, subtotal: 80, status: 'COMPLETED', refund: { reason: 'DISPUTE_DEPOSIT', amount: 10, stayRefund: 0 } }
    expect(hostEarningLine(b).text).toBe('You earn $72.00 after commission')
  })

  it('a cancelled booking, part refunded or not: no payout (the payout code never pays one)', () => {
    expect(hostEarningLine({ ...base, status: 'CANCELLED', refund: { amount: 45, stayRefund: 45 } })).toEqual({ noPayout: true, text: NO_PAYOUT_LINE })
    expect(hostEarningLine({ ...base, status: 'CANCELLED', refund: { amount: 90, stayRefund: 90 } }).text).toBe('Booking cancelled: no payout')
    expect(hostEarningLine({ ...base, status: 'CANCELLED' }).text).toBe('Booking cancelled: no payout')
  })

  it('a declined booking: no payout, and says declined', () => {
    expect(hostEarningLine({ ...base, status: 'DECLINED' })).toEqual({ noPayout: true, text: 'Booking declined: no payout' })
  })

  it('never earns a share of more than the stay price, and never below 0', () => {
    expect(hostEarningLine({ ...base, status: 'CONFIRMED', refund: { stayRefund: 500 } }).text).toBe('You earn $0.00 after commission')
    expect(hostEarningLine({ ...base, status: 'CONFIRMED', refund: { stayRefund: 'x' } }).text).toBe('You earn $81.00 after commission')
  })
})

describe('guestRefundLine', () => {
  it('says how much of what was paid came back', () => {
    expect(guestRefundLine({ ...base, status: 'CANCELLED', refund: { amount: 45 } })).toBe('Guest refunded $45.00 of $90.00')
    expect(guestRefundLine({ ...base, status: 'CANCELLED', refund: { amount: 90 } })).toBe('Guest refunded $90.00 of $90.00')
  })

  it('is nothing without a refund', () => {
    expect(guestRefundLine({ ...base, status: 'CANCELLED' })).toBeNull()
    expect(guestRefundLine({ ...base, status: 'CANCELLED', refund: null })).toBeNull()
  })

  it('on rent paid in instalments, is out of the first payment (rent plus deposit), not the whole tenancy', () => {
    const b = { status: 'CANCELLED', subtotal: 12000, totalPrice: 12500, refund: { amount: 3500 },
      instalments: [{ sequence: 2, amount: 1000, depositAmount: 0 }, { sequence: 1, amount: 3000, depositAmount: 500 }] }
    expect(amountPaidFor(b)).toBe(3500)
    expect(guestRefundLine(b)).toBe('Guest refunded $3,500.00 of $3,500.00')
  })
})
