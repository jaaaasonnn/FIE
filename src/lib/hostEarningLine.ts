// What the host bookings page says a host earns on a booking. It must say
// what the payout code does: a cancelled or declined booking is never paid
// out (initiateHostPayout, lib/payouts.ts), so it shows no earnings, and the
// refund the guest had. Any other booking earns the host's share of the stay
// price less any of it refunded (hostShare, the same sum the payout uses).

import { hostShare } from '@/lib/disputes'
import { formatUsd } from '@/lib/utils'

export const NO_PAYOUT_LINE = 'Booking cancelled: no payout'
export const NO_PAYOUT_DECLINED_LINE = 'Booking declined: no payout'

export type EarningLineBooking = {
  status: string
  subtotal: number
  totalPrice: number
  refund?: unknown
  instalments?: { sequence: number; amount: number; depositAmount: number }[]
}

type RefundFacts = { amount?: unknown; stayRefund?: unknown }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** What the guest paid that a refund is taken from: the first payment on a stay paid in instalments, else the whole charge. */
export function amountPaidFor(b: Pick<EarningLineBooking, 'totalPrice' | 'instalments'>): number {
  const first = b.instalments?.find((i) => i.sequence === 1)
  return first ? first.amount + first.depositAmount : b.totalPrice
}

/** "Guest refunded $45.00 of $90.00", or null when there is no refund. */
export function guestRefundLine(b: EarningLineBooking): string | null {
  const amount = num((b.refund as RefundFacts | null | undefined)?.amount)
  if (amount == null) return null
  return `Guest refunded ${formatUsd(amount)} of ${formatUsd(amountPaidFor(b))}`
}

/** The earnings line: no payout on a cancelled or declined booking, else the host's share after any stay refund. */
export function hostEarningLine(b: EarningLineBooking): { noPayout: boolean; text: string } {
  if (b.status === 'CANCELLED') return { noPayout: true, text: NO_PAYOUT_LINE }
  if (b.status === 'DECLINED') return { noPayout: true, text: NO_PAYOUT_DECLINED_LINE }
  const stayRefund = num((b.refund as RefundFacts | null | undefined)?.stayRefund) ?? 0
  return { noPayout: false, text: `You earn ${formatUsd(hostShare(b.subtotal, stayRefund))} after commission` }
}
