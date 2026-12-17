// Turns an event and the IDs it was raised with into the facts a template
// needs, read fresh from the database. Call sites pass IDs only, so nothing a
// caller holds (a stale booking, an amount from a request) can end up in a
// message. A loader returns null when there is nothing to say.

import { payoutCedis } from '@/lib/payoutCedis'
import { db } from '@/lib/db'
import { usableRate } from '@/lib/exchangeRateShared'
import { HOST_CANCEL_REASONS } from '@/lib/cancellationPolicy'
import { hostShare, outcomeLabel, reasonLabel } from '@/lib/disputes'
import { OVERDUE_REMINDER_DAYS, daysPastDue, depositLeft, isOpen, outstanding, tenancyStands } from '@/lib/rentRules'
import { ghanaDate, maskEmail, usd } from '@/lib/messaging/format'
import type { Sealed } from '@/lib/sealed'
import { removalReasonText } from '@/lib/listingCheckRules'
import { HOST_ID_SELECT, hostIdApproved } from '@/lib/hostId'
import type { Audience, EventName, Facts } from '@/lib/messaging/templates'
import { HOME_UNAVAILABLE } from '@/lib/homeAvailability'
import { wasAcceptedRequest } from '@/lib/payDeadline'

/** The IDs each event is raised with. */
export type EventIds = {
  'booking.requested': { bookingId: string }
  'booking.accepted': { bookingId: string }
  'booking.declined': { bookingId: string }
  'booking.confirmed': { bookingId: string }
  'booking.expired': { bookingId: string }
  'payment.failed': { bookingId: string; paymentId: string }
  'payment.late_refund': { bookingId: string }
  'booking.cancelled_by_guest': { bookingId: string }
  'booking.request_withdrawn': { bookingId: string }
  'booking.cancelled_by_host': { bookingId: string }
  'refund.sent': { refundId: string }
  'refund.arrived': { refundId: string }
  'refund.needs_attention': { refundId: string }
  /** `pesewas` is the amount Paystack says it transferred, when the webhook carries it */
  'payout.sent': { payoutId: string; pesewas?: unknown }
  'payout.failed': { payoutId: string }
  'payout.waiting': { bookingId: string; instalmentId?: string }
  'payout.held': { payoutId: string }
  'payout.held_for_id': { bookingId: string; instalmentId?: string }
  'rent.due_soon': { instalmentId: string }
  'rent.due_today': { instalmentId: string }
  /** `day` is the Ghana date the reminder is for: one a day and no more */
  'rent.overdue': { instalmentId: string; day: string }
  'rent.overdue_notice': { instalmentId: string }
  'rent.reminders_stopped': { instalmentId: string }
  'rent.paid': { instalmentId: string }
  'rent.covered_from_deposit': { instalmentId: string }
  'tenancy.ended_early': { bookingId: string }
  'payout_method.changed': { userId: string }
  'dispute.raised': { disputeId: string }
  'dispute.replied': { disputeId: string }
  'dispute.decided': { disputeId: string }
  'dispute.correction': { disputeId: string; eventId: string }
  'verification.submitted': { verificationId: string }
  'verification.decided': { verificationId: string }
  'listing.held': { listingId: string }
  'listing.auto_held': { listingId: string }
  'listing.reactivated': { listingId: string }
  'listing.checked': { checkId: string }
  'listing.check_removed': { checkId: string }
  'listing.check_expiring': { checkId: string }
  'message.received': { messageId: string }
  'booking.completed': { bookingId: string }
  'review.received': { reviewId: string }
  'account.welcome': { userId: string }
  'account.became_host': { userId: string }
  // Links that prove an address (lib/authTokens.ts). `token` is the raw
  // single-use token: it exists only in the request that made it and in the
  // email, and is stored nowhere readable.
  'account.verify_email': { tokenId: string; token: string }
  'account.confirm_new_email': { tokenId: string; token: string }
  'account.password_reset': { tokenId: string; token: string }
  /** `oldEmail` is the address in force before the change: the notice goes there, not to the account's email */
  'account.email_change_requested': { tokenId: string; oldEmail: string }
  'account.email_changed': { tokenId: string; oldEmail: string }
  'account.password_changed': { tokenId: string }
  /** Changed while signed in, from the profile page. `at` is when, so each change is its own occurrence. */
  'account.password_updated': { userId: string; at: number }
  /** An admin suspended or restored the account. `at` is when, so each time is its own occurrence. */
  'account.suspended': { userId: string; at: number }
  'account.restored': { userId: string; at: number }
}

export type Loaded = {
  facts: Omit<Facts, 'appUrl' | 'supportEmail'>
  /** Who each audience in the template is. `admin` needs no entry. */
  recipients: Partial<Record<Exclude<Audience, 'admin'>, string>>
  /** What makes this occurrence of the event the same one if it is raised again */
  key: string
  bookingId?: string
  /**
   * A secret link's token, and the address to send to when it is not the one
   * on the account. Kept out of the stored message (lib/sealed.ts).
   */
  secret?: Sealed
}

/** New-message emails: at most one per conversation in this long. */
export const MESSAGE_ALERT_WINDOW_MS = 30 * 60 * 1000

async function booking(bookingId: string): Promise<Loaded | null> {
  const b = await db.booking.findUnique({
    where: { id: bookingId },
    include: {
      listing: { select: { id: true, title: true, isActive: true, moderationHold: true } },
      guest: { select: { id: true, name: true } },
      host: { select: { id: true, name: true, paystackRecipientCode: true, payoutMethodVerifiedAt: true, suspendedAt: true, ...HOST_ID_SELECT } },
      // The payment that confirmed the booking: on a booking paid in
      // instalments, later rent payments are not what "was paid" for it
      payments: { where: { status: 'SUCCESS', OR: [{ instalmentId: null }, { instalment: { sequence: 1 } }] }, orderBy: { createdAt: 'desc' }, take: 1 },
      refund: true,
      instalments: { orderBy: { sequence: 'asc' }, take: 2 },
    },
  })
  if (!b) return null
  // Paid in instalments: what is paid now is the first one, not the whole tenancy
  const [first, second] = b.instalments
  const dueNow = first ? first.amount + first.depositAmount : b.totalPrice
  const rentPlan = !first ? undefined
    : !second ? undefined
    : `That first payment covers the rent to ${ghanaDate(first.periodEnd)}${first.depositAmount > 0 ? ' and the damage deposit' : ''}. After that the rent is ${usd(second.amount)} a month, due from ${ghanaDate(second.dueDate)}.`
  const rate = await db.exchangeRate.findFirst({ orderBy: { updatedAt: 'desc' } })
  // The host's payout, in dollars and in the cedis the guest paid (lib/payoutCedis.ts)
  const payoutUsd = hostShare(first ? first.amount : b.subtotal, b.refund?.stayRefund ?? 0)
  const [payoutPesewas] = await payoutCedis([{ bookingId: b.id, instalmentId: first?.id ?? null, amount: payoutUsd }])
  const reasonCode = (b.cancelReason ?? '').split(':')[0]
  return {
    key: b.id,
    bookingId: b.id,
    recipients: { guest: b.guestId, host: b.hostId },
    facts: {
      bookingId: b.id,
      listingId: b.listing.id,
      title: b.listing.title,
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      guestName: b.guest.name,
      hostName: b.host.name,
      totalUsd: dueNow,
      rentPlan,
      // Only a usable stored rate: with none the amount is written in dollars only
      usdToGhs: usableRate(rate?.usdToGhs) ?? undefined,
      paidPesewas: b.payments[0]?.amountPesewas ?? null,
      payBy: b.payBy,
      hostHasPayoutMethod: !!b.host.paystackRecipientCode && !!b.host.payoutMethodVerifiedAt,
      // Only ever used in what the host is told, never the guest
      hostIdApproved: hostIdApproved(b.host),
      // The reason from the list only: a host's own note is never passed on
      cancelReason: HOST_CANCEL_REASONS[reasonCode as keyof typeof HOST_CANCEL_REASONS] ?? null,
      refundUsd: b.refund?.amount ?? null,
      refundPesewas: b.refund?.amountPesewas ?? null,
      refundId: b.refund?.id,
      expiredFor: b.cancelReason === HOME_UNAVAILABLE ? 'HOME_UNAVAILABLE' : b.cancelReason === 'NO_HOST_RESPONSE' ? 'NO_HOST_RESPONSE' : 'UNPAID_EXPIRED',
      homeGone: b.cancelReason !== HOME_UNAVAILABLE ? null : b.host.suspendedAt ? 'HOST_SUSPENDED' : 'SWITCHED_OFF',
      // A request the host accepted, or an instant booking (lib/payDeadline.ts): the host's expiry messages differ
      acceptedRequest: wasAcceptedRequest(b),
      payoutUsd,
      payoutPesewas,
    },
  }
}

/** A rent instalment and its booking. `key` is the instalment, so each one is its own occurrence. */
async function instalment({ instalmentId }: { instalmentId: string }): Promise<Loaded | null> {
  const i = await db.instalment.findUnique({
    where: { id: instalmentId },
    include: {
      payments: { where: { status: 'SUCCESS' }, orderBy: { createdAt: 'desc' }, take: 1 },
      booking: {
        select: {
          status: true, paymentStatus: true, damageDeposit: true,
          refund: { select: { depositRefund: true } },
          instalments: { select: { sequence: true, status: true, coveredFromDeposit: true } },
        },
      },
    },
  })
  if (!i) return null
  const loaded = await booking(i.bookingId)
  if (!loaded) return null
  const payment = i.payments[0]
  const days = daysPastDue(i.dueDate)
  const [payoutPesewas] = await payoutCedis([{ bookingId: i.bookingId, instalmentId: i.id, coveredFromDeposit: i.coveredFromDeposit, amount: hostShare(i.amount) }])
  return {
    ...loaded,
    key: i.id,
    facts: {
      ...loaded.facts,
      instalmentId: i.id,
      // Still owed: what is left to pay. Settled: what was paid for it.
      rentUsd: isOpen(i) ? outstanding(i) : payment?.amount ?? i.amount + i.depositAmount,
      paidPesewas: payment?.amountPesewas ?? null,
      rentDue: i.dueDate,
      rentPeriodStart: i.periodStart,
      rentDaysLate: days,
      rentLastReminder: days >= OVERDUE_REMINDER_DAYS,
      coveredUsd: i.coveredFromDeposit,
      shortfallUsd: outstanding(i),
      depositLeftUsd: depositLeft(i.booking.damageDeposit, i.booking.instalments, i.booking.refund?.depositRefund ?? 0),
      payoutUsd: hostShare(i.amount),
      payoutPesewas,
    },
  }
}

/** A reminder is only worth sending while the rent is still owed on a tenancy that stands. */
async function owedInstalment(ids: { instalmentId: string }): Promise<Loaded | null> {
  const state = await db.instalment.findUnique({
    where: { id: ids.instalmentId },
    select: { status: true, booking: { select: { status: true, paymentStatus: true } } },
  })
  return state && isOpen(state) && tenancyStands(state.booking) ? instalment(ids) : null
}

/** A booking event that only makes sense while the booking is in a given state. */
const bookingIf = (ok: (b: { status: string; paymentStatus: string }) => boolean) => async ({ bookingId }: { bookingId: string }) => {
  const state = await db.booking.findUnique({ where: { id: bookingId }, select: { status: true, paymentStatus: true } })
  return state && ok(state) ? booking(bookingId) : null
}

async function refund({ refundId }: { refundId: string }): Promise<Loaded | null> {
  const r = await db.refund.findUnique({ where: { id: refundId }, select: { id: true, bookingId: true, failureReason: true } })
  if (!r) return null
  const loaded = await booking(r.bookingId)
  return loaded && { ...loaded, key: r.id, facts: { ...loaded.facts, failureReason: r.failureReason } }
}

async function payout({ payoutId, pesewas }: { payoutId: string; pesewas?: unknown }): Promise<Loaded | null> {
  const p = await db.payout.findUnique({
    where: { id: payoutId },
    select: { id: true, bookingId: true, instalmentId: true, amount: true, failureReason: true, instalment: { select: { periodStart: true, coveredFromDeposit: true } } },
  })
  if (!p?.bookingId) return null
  const loaded = await booking(p.bookingId)
  const sent = Number(pesewas)
  // What Paystack says it sent, when the webhook carries it; otherwise worked out from the guest's payment
  const [worked] = await payoutCedis([{ bookingId: p.bookingId, instalmentId: p.instalmentId, coveredFromDeposit: p.instalment?.coveredFromDeposit, amount: p.amount }])
  return loaded && {
    ...loaded,
    key: p.id,
    recipients: { host: loaded.recipients.host },
    facts: {
      ...loaded.facts, payoutId: p.id, payoutUsd: p.amount, failureReason: p.failureReason,
      // Set when the payout is for one instalment of rent
      rentPeriodStart: p.instalment?.periodStart,
      payoutPesewas: Number.isInteger(sent) && sent > 0 ? sent : worked,
    },
  }
}

async function dispute({ disputeId }: { disputeId: string }): Promise<Loaded | null> {
  const d = await db.dispute.findUnique({ where: { id: disputeId } })
  if (!d) return null
  const loaded = await booking(d.bookingId)
  return loaded && {
    ...loaded,
    key: d.id,
    facts: {
      ...loaded.facts,
      raisedByRole: d.raisedByRole === 'HOST' ? 'HOST' : 'GUEST',
      disputeReason: reasonLabel(d.raisedByRole, d.reason),
      outcomeLabel: d.outcome ? outcomeLabel(d.raisedByRole, d.outcome) : undefined,
      resolution: d.resolution,
    },
  }
}

async function listing({ listingId }: { listingId: string }): Promise<Loaded | null> {
  const l = await db.listing.findUnique({ where: { id: listingId }, select: { id: true, title: true, hostId: true, updatedAt: true, host: { select: { name: true } } } })
  if (!l) return null
  return {
    // A listing can be held and switched back on more than once
    key: `${l.id}:${l.updatedAt.getTime()}`,
    recipients: { host: l.hostId },
    facts: { listingId: l.id, title: l.title, hostName: l.host.name },
  }
}

async function verification({ verificationId }: { verificationId: string }): Promise<Loaded | null> {
  const v = await db.verification.findUnique({ where: { id: verificationId }, select: { id: true, userId: true, status: true, updatedAt: true, user: { select: { name: true, role: true } } } })
  if (!v) return null
  return {
    // Sent again and decided again after a rejection: each round is its own occurrence
    key: `${v.id}:${v.updatedAt.getTime()}`,
    recipients: { user: v.userId },
    facts: { userName: v.user.name, verificationStatus: v.status, userIsHost: v.user.role === 'HOST' },
  }
}

async function user({ userId }: { userId: string }): Promise<Loaded | null> {
  const u = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, payoutMethod: true, payoutMomoNetwork: true, payoutMomoNumber: true, payoutBankAccountNumber: true, payoutMethodVerifiedAt: true },
  })
  if (!u) return null
  const ending = (u.payoutMethod === 'MOMO' ? u.payoutMomoNumber : u.payoutBankAccountNumber)?.slice(-4)
  return {
    key: u.id,
    recipients: { user: u.id },
    facts: {
      userName: u.name,
      payoutMethodLabel: `${u.payoutMethod === 'MOMO' ? `${u.payoutMomoNetwork ?? ''} Mobile Money`.trim() : 'a bank account'}${ending ? `, ending ${ending}` : ''}`,
    },
  }
}

/** A listing's check and its host. `key` is the check, so each check is its own occurrence. */
async function listingCheck({ checkId }: { checkId: string }) {
  const c = await db.listingCheck.findUnique({
    where: { id: checkId },
    select: {
      id: true, expiresAt: true, revokedAt: true, revokeReason: true, revokeNote: true,
      listing: { select: { id: true, title: true, hostId: true, isActive: true, moderationHold: true, host: { select: { name: true } } } },
    },
  })
  if (!c) return null
  const loaded: Loaded = {
    key: c.id,
    recipients: { host: c.listing.hostId },
    facts: {
      listingId: c.listing.id, title: c.listing.title, hostName: c.listing.host.name,
      checkExpires: c.expiresAt,
      // Never the admin's private note about what was checked: only the reason given for removing it
      checkRemovedWhy: removalReasonText(c.revokeReason, c.revokeNote),
      listingStillLive: c.listing.isActive && !c.listing.moderationHold,
    },
  }
  return { loaded, revoked: !!c.revokedAt, replaced: c.revokeReason === 'REPLACED', expired: c.expiresAt.getTime() <= Date.now() }
}

/** The account a link token belongs to. `key` is the token, so each link is its own occurrence. */
async function authToken(tokenId: string, purposes: string[]): Promise<(Loaded & { email: string }) | null> {
  const t = await db.authToken.findUnique({
    where: { id: tokenId },
    select: { id: true, purpose: true, email: true, userId: true, user: { select: { name: true } } },
  })
  if (!t || !purposes.includes(t.purpose)) return null
  return {
    key: t.id,
    recipients: { user: t.userId },
    email: t.email,
    facts: { userName: t.user.name, newEmailMasked: maskEmail(t.email) },
  }
}

/** A link sent to the address the token is for. */
const linkTo = (purposes: string[]) => async ({ tokenId, token }: { tokenId: string; token: string }): Promise<Loaded | null> => {
  const loaded = await authToken(tokenId, purposes)
  if (!loaded || typeof token !== 'string' || !token) return null
  const { email, ...rest } = loaded
  return { ...rest, secret: { token, to: email } }
}

/** A notice to the address that was the account's email before a change. */
const noticeToOld = async ({ tokenId, oldEmail }: { tokenId: string; oldEmail: string }): Promise<Loaded | null> => {
  const loaded = await authToken(tokenId, ['CHANGE_EMAIL'])
  if (!loaded || typeof oldEmail !== 'string' || !oldEmail) return null
  const { email: _new, ...rest } = loaded
  return { ...rest, secret: { to: oldEmail } }
}

export const LOADERS: { [E in EventName]: (ids: EventIds[E]) => Promise<Loaded | null> } = {
  'booking.requested': ({ bookingId }) => booking(bookingId),
  'booking.accepted': ({ bookingId }) => booking(bookingId),
  'booking.declined': ({ bookingId }) => booking(bookingId),
  'booking.confirmed': bookingIf((b) => b.paymentStatus === 'PAID'),
  'booking.expired': bookingIf((b) => b.status === 'CANCELLED'),
  'payment.failed': async ({ bookingId, paymentId }) => {
    const loaded = await booking(bookingId)
    return loaded && { ...loaded, key: paymentId, recipients: { guest: loaded.recipients.guest } }
  },
  'payment.late_refund': ({ bookingId }) => booking(bookingId),
  'booking.cancelled_by_guest': ({ bookingId }) => booking(bookingId),
  'booking.request_withdrawn': ({ bookingId }) => booking(bookingId),
  'booking.cancelled_by_host': ({ bookingId }) => booking(bookingId),
  'refund.sent': refund,
  'refund.arrived': refund,
  'refund.needs_attention': refund,
  'payout.sent': payout,
  'payout.failed': payout,
  // Only while the host still has nothing to be paid into
  'payout.waiting': async ({ bookingId, instalmentId }) => {
    // One notice per payout that is waiting: the booking's, or each rent instalment's
    const loaded = instalmentId ? await instalment({ instalmentId }) : await booking(bookingId)
    return loaded && !loaded.facts.hostHasPayoutMethod ? { ...loaded, recipients: { host: loaded.recipients.host } } : null
  },
  'payout.held': payout,
  // Only while the host's ID is still not approved. One notice per payout
  // that is waiting (the booking's, or each rent instalment's), however many
  // runs see it: the key is the booking or the instalment.
  'payout.held_for_id': async ({ bookingId, instalmentId }) => {
    const loaded = instalmentId ? await instalment({ instalmentId }) : await booking(bookingId)
    return loaded && loaded.facts.hostIdApproved === false ? { ...loaded, recipients: { host: loaded.recipients.host } } : null
  },
  'rent.due_soon': async (ids) => {
    const loaded = await owedInstalment(ids)
    return loaded && { ...loaded, recipients: { guest: loaded.recipients.guest } }
  },
  'rent.due_today': async (ids) => {
    const loaded = await owedInstalment(ids)
    return loaded && { ...loaded, recipients: { guest: loaded.recipients.guest } }
  },
  'rent.overdue': async ({ instalmentId, day }) => {
    const loaded = await owedInstalment({ instalmentId })
    return loaded && { ...loaded, key: `${instalmentId}:${day}`, recipients: { guest: loaded.recipients.guest } }
  },
  'rent.overdue_notice': async (ids) => {
    const loaded = await owedInstalment(ids)
    return loaded && { ...loaded, recipients: { host: loaded.recipients.host } }
  },
  'rent.reminders_stopped': owedInstalment,
  'rent.paid': instalment,
  'rent.covered_from_deposit': instalment,
  'tenancy.ended_early': async ({ bookingId }) => {
    const ended = await db.booking.findUnique({ where: { id: bookingId }, select: { checkOut: true, endedEarlyBy: true, endedEarlyAt: true } })
    if (!ended?.endedEarlyAt) return null
    const loaded = await booking(bookingId)
    return loaded && { ...loaded, facts: { ...loaded.facts, tenancyEndsOn: ended.checkOut, endedBy: ended.endedEarlyBy === 'ADMIN' ? 'ADMIN' : 'HOST' } }
  },
  'payout_method.changed': async (ids) => {
    const loaded = await user(ids)
    const changed = await db.user.findUnique({ where: { id: ids.userId }, select: { payoutMethodVerifiedAt: true } })
    return loaded && { ...loaded, key: `${ids.userId}:${changed?.payoutMethodVerifiedAt?.getTime() ?? 0}` }
  },
  'dispute.raised': dispute,
  'dispute.replied': dispute,
  'dispute.decided': dispute,
  'dispute.correction': async ({ disputeId, eventId }) => {
    const loaded = await dispute({ disputeId })
    const event = await db.disputeEvent.findUnique({ where: { id: eventId }, select: { id: true, type: true, note: true } })
    // Only a correction: an admin's private note is never passed on
    if (!loaded || event?.type !== 'CORRECTION') return null
    return { ...loaded, key: event.id, facts: { ...loaded.facts, note: event.note } }
  },
  'verification.submitted': verification,
  'verification.decided': async (ids) => {
    const loaded = await verification(ids)
    return loaded && (loaded.facts.verificationStatus === 'APPROVED' || loaded.facts.verificationStatus === 'REJECTED') ? loaded : null
  },
  'listing.held': listing,
  'listing.auto_held': listing,
  'listing.reactivated': listing,
  // Each says nothing if the check is no longer in the state the message is about
  'listing.checked': async (ids) => {
    const c = await listingCheck(ids)
    return c && !c.revoked ? c.loaded : null
  },
  // A check replaced by a newer one was not "removed": the listing still has the badge
  'listing.check_removed': async (ids) => {
    const c = await listingCheck(ids)
    return c && c.revoked && !c.replaced ? c.loaded : null
  },
  'listing.check_expiring': async (ids) => {
    const c = await listingCheck(ids)
    return c && !c.revoked && !c.expired ? c.loaded : null
  },
  'message.received': async ({ messageId }) => {
    const m = await db.message.findUnique({
      where: { id: messageId },
      select: {
        senderId: true, receiverId: true, bookingId: true, listingId: true, createdAt: true,
        sender: { select: { name: true } }, receiver: { select: { name: true, role: true } },
        listing: { select: { title: true } }, booking: { select: { listing: { select: { title: true } } } },
      },
    })
    if (!m) return null
    // One email per conversation per half hour, however many messages arrive in it
    const bucket = Math.floor(m.createdAt.getTime() / MESSAGE_ALERT_WINDOW_MS)
    return {
      key: `${m.senderId}>${m.receiverId}:${m.bookingId ?? m.listingId ?? '-'}:${bucket}`,
      recipients: { user: m.receiverId },
      facts: {
        userName: m.receiver.name,
        senderName: m.sender.name,
        title: m.listing?.title ?? m.booking?.listing.title,
        inboxPath: m.receiver.role === 'HOST' ? '/dashboard/host/messages' : '/dashboard/guest/messages',
      },
    }
  },
  'booking.completed': bookingIf((b) => b.status === 'COMPLETED'),
  'review.received': async ({ reviewId }) => {
    const r = await db.review.findUnique({
      where: { id: reviewId },
      select: {
        id: true, type: true, isPublished: true, revieweeId: true,
        reviewer: { select: { name: true } }, reviewee: { select: { name: true } },
        booking: { select: { id: true, listing: { select: { title: true } } } },
      },
    })
    if (!r) return null
    return {
      key: r.id,
      bookingId: r.booking.id,
      recipients: { user: r.revieweeId },
      facts: {
        userName: r.reviewee.name,
        senderName: r.reviewer.name,
        title: r.booking.listing.title,
        reviewPublished: r.isPublished,
        inboxPath: r.type === 'GUEST_TO_HOST' ? '/dashboard/host/bookings' : '/dashboard/guest',
      },
    }
  },
  'account.welcome': user,
  'account.became_host': user,
  'account.verify_email': linkTo(['VERIFY_EMAIL']),
  'account.confirm_new_email': linkTo(['CHANGE_EMAIL']),
  'account.password_reset': linkTo(['RESET_PASSWORD']),
  'account.email_change_requested': noticeToOld,
  'account.email_changed': noticeToOld,
  'account.password_changed': async ({ tokenId }) => {
    const loaded = await authToken(tokenId, ['RESET_PASSWORD'])
    if (!loaded) return null
    const { email: _sentTo, ...rest } = loaded
    return rest
  },
  'account.password_updated': async ({ userId, at }) => {
    const u = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true } })
    return u && { key: `${u.id}:${at}`, recipients: { user: u.id }, facts: { userName: u.name } }
  },
  'account.suspended': async ({ userId, at }) => {
    const u = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true } })
    return u && { key: `${u.id}:${at}`, recipients: { user: u.id }, facts: { userName: u.name } }
  },
  'account.restored': async ({ userId, at }) => {
    const u = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true } })
    return u && { key: `${u.id}:${at}`, recipients: { user: u.id }, facts: { userName: u.name } }
  },
}
