// Every message FieGH sends, in one place: who gets it, on which channels,
// and the words. Nothing here touches the database or the network, so the
// admin preview and the real thing render from exactly the same code.
//
// Rules the templates keep to:
//  - Email carries the detail. SMS is for the few events that cannot wait
//    (and for rent reminders), fits one plain 160-character segment, writes
//    cedis as "GHS", and never carries a name, an address, a phone number or
//    an account detail.
//  - In-app rows are written only for events that had none before; the five
//    older in-app notices are still written where they always were.
//  - An event marked `optional` is one a person can turn off in their profile.
//    Everything else is about their booking or their money and is always sent.

import { PAYOUT_SENT_NOTE } from '@/lib/fees'
import { aboutGhs, aboutSmsGhs, firstName, ghanaDate, ghanaTime, ghs, sms, smsGhs, smsSafe, SMS_MAX, usd } from '@/lib/messaging/format'
import { TOKEN_PLACEHOLDER } from '@/lib/sealed'
import { SUPPORT_EMAIL } from '@/lib/contact'
import { CHECK_BADGE } from '@/lib/listingCheckRules'
import { VERIFY_ID_PATH } from '@/lib/hostId'

/** What a template may use. Filled in from the database by lib/messaging/events.ts. */
export type Facts = {
  appUrl: string
  supportEmail: string
  // The booking
  bookingId?: string
  title?: string
  checkIn?: Date
  checkOut?: Date
  guestName?: string | null
  hostName?: string | null
  totalUsd?: number
  /** The latest rate, for amounts not paid yet */
  usdToGhs?: number
  /** What the guest was actually charged, when they have paid */
  paidPesewas?: number | null
  payBy?: Date | null
  hostHasPayoutMethod?: boolean
  /** False while FieGH has not approved the host's ID. For the host's messages only. */
  hostIdApproved?: boolean
  // Cancelling and refunds
  cancelReason?: string | null
  refundUsd?: number | null
  refundPesewas?: number | null
  refundId?: string
  expiredFor?: 'UNPAID_EXPIRED' | 'NO_HOST_RESPONSE' | 'HOME_UNAVAILABLE'
  /**
   * On an unpaid booking that expired: true for a request the host accepted, false for an instant booking
   * (wasAcceptedRequest in lib/payDeadline.ts)
   */
  acceptedRequest?: boolean
  /** Why the home is no longer available, when expiredFor is HOME_UNAVAILABLE (SU7) */
  homeGone?: 'SWITCHED_OFF' | 'HOST_SUSPENDED' | null
  // Payouts
  payoutUsd?: number | null
  payoutPesewas?: number | null
  payoutId?: string
  payoutMethodLabel?: string
  failureReason?: string | null
  // Disputes
  raisedByRole?: 'GUEST' | 'HOST'
  disputeReason?: string
  outcomeLabel?: string
  resolution?: string | null
  note?: string | null
  // Rent instalments (monthly and long-term bookings)
  /** How the rent is paid, in one sentence, on a booking paid in instalments */
  rentPlan?: string
  instalmentId?: string
  /** What is owed on the instalment, or what was paid for it */
  rentUsd?: number
  rentDue?: Date
  rentPeriodStart?: Date
  rentDaysLate?: number
  /** True on the last day a late reminder is sent */
  rentLastReminder?: boolean
  coveredUsd?: number
  shortfallUsd?: number
  depositLeftUsd?: number
  tenancyEndsOn?: Date
  endedBy?: 'HOST' | 'ADMIN'
  // "Address and photos checked" on a listing
  checkExpires?: Date
  /** Why a check was removed, as a few plain words */
  checkRemovedWhy?: string
  /** False when the listing was also switched off, so it is not "still live" */
  listingStillLive?: boolean
  // Account links
  /** The address a link was sent to, masked: "k***@gmail.com" */
  newEmailMasked?: string
  // People and listings
  userName?: string | null
  verificationStatus?: string
  /** True when the person whose ID was decided is a host: payouts depend on it */
  userIsHost?: boolean
  senderName?: string | null
  inboxPath?: string
  reviewPublished?: boolean
  listingId?: string
}

export type Audience = 'guest' | 'host' | 'user' | 'admin'

export type Piece = {
  to: Audience
  email?: { subject: string; lines: string[]; link?: { label: string; path: string } }
  sms?: string
  inApp?: { title: string; body: string }
}

export type Template = {
  /** What the event is, for the admin pages */
  label: string
  /** True for the few a person can turn off in their profile */
  optional?: boolean
  render: (f: Facts) => Piece[]
}

// ── Small helpers ──────────────────────────────────────────────────────────

const hello = (name: string | null | undefined) => (firstName(name) ? `Hello ${firstName(name)},` : 'Hello,')
const stay = (f: Facts) => `${ghanaDate(f.checkIn!)} to ${ghanaDate(f.checkOut!)}`
const shortStay = (f: Facts) => `${ghanaDate(f.checkIn!, true)}-${ghanaDate(f.checkOut!, true)}`
const home = (f: Facts) => f.title ?? 'your booking'
/** "9 Mar to 12 Mar": a stay's dates without the weekday or year, for a subject line */
const shortDates = (f: Facts) => `${ghanaDate(f.checkIn!, true)} to ${ghanaDate(f.checkOut!, true)}`
/** "Ama's request", or "A guest's request" ("a guest's" inside a sentence) when there is no name */
const guestsRequest = (f: Facts, inSentence = false) =>
  `${firstName(f.guestName) || (inSentence ? 'a guest' : 'A guest')}'s request`
/** The price before it is paid: dollars, with cedis at today's rate as a guide. */
const price = (f: Facts) => `${usd(f.totalUsd ?? 0)}${f.usdToGhs ? ` (${aboutGhs(f.totalUsd ?? 0, f.usdToGhs)})` : ''}`
/** What was paid: the cedis charged, with the dollar price beside it. */
const paid = (f: Facts) => (f.paidPesewas ? `${ghs(f.paidPesewas)} (${usd(f.totalUsd ?? 0)})` : usd(f.totalUsd ?? 0))
const refund = (f: Facts) => (f.refundPesewas ? `${ghs(f.refundPesewas)} (${usd(f.refundUsd ?? 0)})` : usd(f.refundUsd ?? 0))
const payout = (f: Facts) => (f.payoutPesewas ? `${ghs(f.payoutPesewas)}${f.payoutUsd ? ` (${usd(f.payoutUsd)})` : ''}` : usd(f.payoutUsd ?? 0))
const payByText = (f: Facts) => `${ghanaDate(f.payBy!)} at ${ghanaTime(f.payBy!)} (Ghana time)`
/** "The stay comes to" for a booking paid at once; "The first payment comes to" for one paid in instalments. */
const comesTo = (f: Facts) => `${f.rentPlan ? 'The first payment' : 'The stay'} comes to ${price(f)}.`
const rentPlan = (f: Facts) => (f.rentPlan ? [f.rentPlan] : [])
/** What a payout is for: a stay, or one instalment of rent. */
const payoutFor = (f: Facts) => (f.rentPeriodStart
  ? `the rent at ${home(f)} for the period starting ${ghanaDate(f.rentPeriodStart)}`
  : `the stay at ${home(f)} from ${stay(f)}`)
/** Rent not yet paid: dollars, with cedis at today's rate as a guide. */
const rent = (f: Facts) => `${usd(f.rentUsd ?? 0)}${f.usdToGhs ? ` (${aboutGhs(f.rentUsd ?? 0, f.usdToGhs)})` : ''}`
const rentPaid = (f: Facts) => (f.paidPesewas ? `${ghs(f.paidPesewas)} (${usd(f.rentUsd ?? 0)})` : usd(f.rentUsd ?? 0))
const rentMonth = (f: Facts) => `the period starting ${ghanaDate(f.rentPeriodStart!)}`
const rentLink = (f: Facts) => ({ label: 'Pay your rent', path: `/checkout/${f.bookingId}?instalment=${f.instalmentId}` })
/** Rent not yet paid, for SMS: cedis at today's rate, marked "about", since the charge is made at the rate on the day. Dollars only if no rate is known. */
const smsRent = (f: Facts) => (f.usdToGhs ? aboutSmsGhs(f.rentUsd ?? 0, f.usdToGhs) : usd(f.rentUsd ?? 0))
/** The support address when it fits in one SMS; otherwise the message still makes sense without it. */
function payoutMethodSms(supportEmail: string): string {
  const full = smsSafe(`FieGH: The payout method on your account was changed. If this was not you, write to ${supportEmail} straight away.`)
  return full.length <= SMS_MAX ? full : 'FieGH: The payout method on your account was changed. If this was not you, contact FieGH support straight away.'
}
const RENT_HOW = 'Rent is charged in cedis at the rate on the day you pay. Nothing is taken automatically: you pay each month yourself, by card or mobile money.'
/**
 * A link that carries a single-use token. The stored message holds the
 * placeholder; the real token is put in at the moment of sending (lib/sealed.ts).
 */
const secretLink = (label: string, page: string) => ({ label, path: `${page}?token=${TOKEN_PLACEHOLDER}` })
const NOT_YOU = (f: Facts) => `If this was not you, write to ${f.supportEmail} straight away.`
const REFUND_TIMING = 'Refunds go back to the card or mobile money number you paid with, and can take up to 10 working days to arrive.'

const bookingLink = (f: Facts, label = 'View your booking') => ({ label, path: `/bookings/${f.bookingId}` })
const hostBookingsLink = { label: 'Open your bookings', path: '/dashboard/host/bookings' }
const payoutsLink = { label: 'Open your payouts', path: '/dashboard/host/payouts' }
const adminLink = { label: 'Open the admin page', path: '/admin' }
const sendIdLink = { label: 'Send your ID', path: VERIFY_ID_PATH }
const bookingUrl = (f: Facts) => `${f.appUrl}/bookings/${f.bookingId}`
const hostUrl = (f: Facts) => `${f.appUrl}/dashboard/host/bookings`
const payoutsUrl = (f: Facts) => `${f.appUrl}/dashboard/host/payouts`

// ── The templates ──────────────────────────────────────────────────────────

export const TEMPLATES = {
  'booking.requested': {
    label: 'A guest sends a booking request',
    render: (f) => [
      {
        to: 'host',
        email: {
          subject: `New booking request for ${home(f)}`,
          lines: [
            hello(f.hostName),
            `${firstName(f.guestName) || 'A guest'} would like to stay at ${home(f)} from ${stay(f)}.`,
            `${comesTo(f)} Nothing is charged until you accept and the guest pays.`,
            ...rentPlan(f),
            'Please accept or decline within 48 hours. After that the request ends on its own and the dates open up again.',
          ],
          link: hostBookingsLink,
        },
        sms: sms(f.title, (t) => `FieGH: New booking request for "${t}", ${shortStay(f)}. Accept or decline within 48 hours: ${hostUrl(f)}`),
        inApp: { title: 'New booking request', body: `${home(f)}, ${stay(f)}. Accept or decline it on your bookings page within 48 hours.` },
      },
      {
        to: 'guest',
        email: {
          subject: `Your request for ${home(f)} has been sent`,
          lines: [
            hello(f.guestName),
            `We have sent your request to stay at ${home(f)} from ${stay(f)} to the host.`,
            'Nothing has been charged. The host has 48 hours to answer. If they accept, we will let you know and you will have 24 hours to pay and confirm the booking.',
          ],
          link: bookingLink(f, 'View your request'),
        },
      },
    ],
  },

  'booking.accepted': {
    label: 'The host accepts a request',
    render: (f) => [{
      to: 'guest',
      email: {
        subject: `Your request for ${home(f)} was accepted`,
        lines: [
          hello(f.guestName),
          `Good news: your host accepted your request to stay at ${home(f)} from ${stay(f)}.`,
          `The booking is not confirmed until it is paid for. ${f.rentPlan ? 'The first payment' : 'The total'} is ${price(f)}.`,
          ...rentPlan(f),
          f.payBy ? `Please pay by ${payByText(f)}. After that the dates are released for other guests.` : 'Please pay to confirm it.',
        ],
        link: { label: 'Pay now', path: `/checkout/${f.bookingId}` },
      },
      sms: sms(f.title, (t) => `FieGH: Your request for "${t}" was accepted. ${f.payBy ? `Pay by ${ghanaDate(f.payBy, true)} ${ghanaTime(f.payBy)} GMT` : 'Pay'} to keep your dates: ${bookingUrl(f)}`),
    }],
  },

  'booking.declined': {
    label: 'The host declines a request',
    render: (f) => [{
      to: 'guest',
      email: {
        subject: `Your request for ${home(f)} was declined`,
        lines: [
          hello(f.guestName),
          `We are sorry: the host could not accept your request to stay at ${home(f)} from ${stay(f)}.`,
          'Nothing was charged. There are other homes for the same dates, and you are welcome to send another request.',
        ],
        link: { label: 'Find another home', path: '/search' },
      },
      inApp: { title: 'Your request was declined', body: `${home(f)}, ${stay(f)}. Nothing was charged.` },
    }],
  },

  'booking.confirmed': {
    label: 'A booking is paid for and confirmed',
    render: (f) => [
      {
        to: 'guest',
        email: {
          subject: `Booking confirmed: ${home(f)}`,
          lines: [
            hello(f.guestName),
            `Your booking is confirmed. You are staying at ${home(f)} from ${stay(f)}.`,
            `We received your payment of ${paid(f)}. This email is your receipt. Your reference is ${f.bookingId}.`,
            ...rentPlan(f),
            ...(f.rentPlan ? [RENT_HOW] : []),
            'FieGH holds your payment and pays the host after you have checked in.',
            'If something is wrong with the home when you arrive, tell us from your booking page by the end of the day after check-in.',
          ],
          link: bookingLink(f),
        },
        sms: sms(f.title, (t) => `FieGH: Booking confirmed. "${t}", ${shortStay(f)}.${f.paidPesewas ? ` We received ${smsGhs(f.paidPesewas)}.` : ''} Details: ${bookingUrl(f)}`),
      },
      {
        to: 'host',
        email: {
          subject: `Booking confirmed and paid: ${home(f)}`,
          lines: [
            hello(f.hostName),
            `${firstName(f.guestName) || 'Your guest'} has paid, so the booking for ${home(f)} from ${stay(f)} is confirmed.`,
            f.rentPlan
              ? 'Your payout for the first payment is sent 48 hours after move-in. Each later month is paid out once its rent has been paid and has fallen due.'
              : 'For a short stay, your payout is sent 48 hours after check-in.',
            ...(f.hostHasPayoutMethod === false ? ['You have not added a payout method yet. Please add one so we can pay you.'] : []),
            ...(f.hostIdApproved === false ? ['We have not approved your ID yet, so we will hold the payout for this booking until we have. Send it now so you are paid on time.'] : []),
          ],
          link: f.hostIdApproved === false ? sendIdLink : f.hostHasPayoutMethod === false ? payoutsLink : hostBookingsLink,
        },
        sms: sms(f.title, (t) => `FieGH: The booking for "${t}", ${shortStay(f)} is paid and confirmed. Details: ${hostUrl(f)}`),
        inApp: { title: 'A booking is paid and confirmed', body: `${home(f)}, ${stay(f)}.` },
      },
    ],
  },

  'booking.expired': {
    label: 'A booking or request runs out of time, or its home is no longer available',
    render: (f) => f.expiredFor === 'HOME_UNAVAILABLE'
      ? [
          {
            to: 'guest',
            email: {
              subject: `Your booking for ${home(f)} has ended`,
              lines: [
                hello(f.guestName),
                `The home you booked is no longer available, so your booking from ${stay(f)} has ended. You have not been charged.`,
              ],
              link: { label: 'Find another home', path: '/search' },
            },
            inApp: { title: 'Your booking has ended', body: `${home(f)}, ${stay(f)}. The home you booked is no longer available, so your booking has ended. You have not been charged.` },
          },
          // A suspended host's account is in a person's hands; only a host who switched the home off is told
          ...(f.homeGone === 'SWITCHED_OFF'
            ? [{
                to: 'host' as const,
                email: {
                  subject: `A booking for ${home(f)} has ended`,
                  lines: [
                    hello(f.hostName),
                    `Your booking for ${home(f)} from ${stay(f)} ended because the home is switched off. The guest was not charged.`,
                  ],
                  link: hostBookingsLink,
                },
              }]
            : []),
        ]
      : f.expiredFor === 'NO_HOST_RESPONSE'
      ? [
          {
            to: 'guest',
            email: {
              subject: `Your request for ${home(f)} has expired`,
              lines: [
                hello(f.guestName),
                `The host did not answer your request to stay at ${home(f)} from ${stay(f)} in time, so it has ended.`,
                'Nothing was charged. You can send a new request or choose another home.',
              ],
              link: { label: 'Find another home', path: '/search' },
            },
            inApp: { title: 'Your request expired', body: `${home(f)}, ${stay(f)}. The host did not answer in time. Nothing was charged.` },
          },
          {
            to: 'host',
            email: {
              subject: `A booking request for ${home(f)} has expired`,
              lines: [
                hello(f.hostName),
                `A request to stay at ${home(f)} from ${stay(f)} was not answered within 48 hours, so it has ended and the dates are open again.`,
                'Answering requests quickly helps guests choose your home.',
              ],
              link: hostBookingsLink,
            },
          },
        ]
      : [
          {
            to: 'guest',
            email: {
              subject: `Your booking for ${home(f)} has expired`,
              lines: [
                hello(f.guestName),
                `Your booking at ${home(f)} from ${stay(f)} was not paid in time, so the dates have been released.`,
                'Nothing was charged. You can book again if the dates are still free.',
              ],
              link: { label: 'Look at the home again', path: `/listings/${f.listingId}` },
            },
            inApp: { title: 'Your booking expired', body: `${home(f)}, ${stay(f)}. It was not paid in time. Nothing was charged.` },
          },
          // The host: a request they accepted gets an email and an in-app notice; an instant booking, which
          // they never saw as a request, the in-app notice only
          f.acceptedRequest
            ? {
                to: 'host',
                email: {
                  subject: `${guestsRequest(f)} for ${shortDates(f)} has expired`,
                  lines: [
                    hello(f.hostName),
                    `You accepted ${guestsRequest(f, true)} to stay at ${home(f)} from ${stay(f)}, but it was not paid in time, so it has expired. The dates are open again.`,
                  ],
                  link: hostBookingsLink,
                },
                inApp: { title: 'A request you accepted expired', body: `${home(f)}, ${stay(f)}. The guest did not pay in time, so the dates are open again.` },
              }
            : {
                to: 'host',
                inApp: { title: 'An unpaid booking expired', body: `${home(f)}, ${stay(f)}. The guest did not pay in time, so the dates are open again.` },
              },
        ],
  },

  'payment.failed': {
    label: 'A payment does not go through',
    render: (f) => [{
      to: 'guest',
      email: {
        subject: `Your payment for ${home(f)} did not go through`,
        lines: [
          hello(f.guestName),
          `Your payment for ${home(f)} from ${stay(f)} was not completed, so nothing was charged.`,
          f.payBy ? `Your booking is still waiting. You can try again until ${payByText(f)}.` : 'Your booking is still waiting, and you can try again.',
        ],
        link: { label: 'Try again', path: `/checkout/${f.bookingId}` },
      },
    }],
  },

  'payment.late_refund': {
    label: 'A payment arrives for a booking that no longer stands',
    render: (f) => [
      {
        to: 'guest',
        email: {
          subject: `Your payment for ${home(f)} is being refunded`,
          lines: f.expiredFor === 'HOME_UNAVAILABLE'
            ? [
                hello(f.guestName),
                `The home became unavailable before your payment of ${paid(f)} for ${home(f)} from ${stay(f)} arrived, so it is being refunded in full: ${refund(f)}. Refunds can take several working days to arrive.`,
              ]
            : [
                hello(f.guestName),
                `Your payment of ${paid(f)} reached us after the booking for ${home(f)} from ${stay(f)} had ended, so the booking could not be confirmed.`,
                `We are refunding the whole amount: ${refund(f)}. ${REFUND_TIMING}`,
              ],
          link: bookingLink(f),
        },
      },
      {
        to: 'admin',
        inApp: { title: 'A payment arrived for a booking that had ended', body: `${home(f)}: ${usd(f.refundUsd ?? 0)} is owed back to the guest in full. Booking ${f.bookingId}.` },
      },
    ],
  },

  'booking.cancelled_by_guest': {
    label: 'A guest cancels a booking',
    render: (f) => [
      {
        to: 'guest',
        email: {
          subject: `Your booking for ${home(f)} is cancelled`,
          lines: [
            hello(f.guestName),
            `Your booking at ${home(f)} from ${stay(f)} has been cancelled, as you asked.`,
            f.refundUsd
              ? `You will be refunded ${refund(f)}. ${REFUND_TIMING}`
              : f.paidPesewas ? 'Under the cancellation policy for this booking, nothing is refunded.' : 'Nothing was charged.',
          ],
          link: bookingLink(f),
        },
      },
      {
        to: 'host',
        email: {
          subject: `A guest cancelled their booking for ${home(f)}`,
          lines: [
            hello(f.hostName),
            `${firstName(f.guestName) || 'Your guest'} cancelled their booking for ${home(f)} from ${stay(f)}.`,
            'Those dates are open again for other guests.',
          ],
          link: hostBookingsLink,
        },
        sms: sms(f.title, (t) => `FieGH: The guest cancelled their booking for "${t}", ${shortStay(f)}. Those dates are open again. ${hostUrl(f)}`),
        inApp: { title: 'A guest cancelled a booking', body: `${home(f)}, ${stay(f)}. Those dates are open again.` },
      },
    ],
  },

  'booking.request_withdrawn': {
    label: 'A guest withdraws a request',
    render: (f) => [{
      to: 'host',
      email: {
        subject: `A booking request for ${home(f)} was withdrawn`,
        lines: [
          hello(f.hostName),
          `The guest withdrew their request to stay at ${home(f)} from ${stay(f)}. There is nothing for you to do.`,
        ],
        link: hostBookingsLink,
      },
      inApp: { title: 'A booking request was withdrawn', body: `${home(f)}, ${stay(f)}. There is nothing for you to do.` },
    }],
  },

  'booking.cancelled_by_host': {
    label: 'A host cancels a confirmed booking',
    render: (f) => [
      {
        to: 'guest',
        email: {
          subject: `Your host cancelled your booking for ${home(f)}`,
          lines: [
            hello(f.guestName),
            `We are sorry: your host has cancelled your booking at ${home(f)} from ${stay(f)}.`,
            f.refundUsd ? `You will be refunded in full: ${refund(f)}. ${REFUND_TIMING}` : 'Nothing was charged.',
            `If you need help finding another home for these dates, write to ${f.supportEmail}.`,
          ],
          link: { label: 'Find another home', path: '/search' },
        },
        sms: sms(f.title, (t) => `FieGH: Your host cancelled your booking for "${t}", ${shortStay(f)}. ${f.refundUsd ? 'You will be refunded in full.' : 'Nothing was charged.'} Details: ${bookingUrl(f)}`),
        inApp: { title: 'Your host cancelled your booking', body: `${home(f)}, ${stay(f)}. ${f.refundUsd ? 'You will be refunded in full.' : 'Nothing was charged.'}` },
      },
      {
        to: 'host',
        email: {
          subject: `You cancelled a booking for ${home(f)}`,
          lines: [
            hello(f.hostName),
            `You cancelled the booking for ${home(f)} from ${stay(f)}. The guest has been told${f.refundUsd ? ' and will be refunded in full' : ''}.`,
            'The dates are open again.',
          ],
          link: hostBookingsLink,
        },
      },
      {
        to: 'admin',
        email: {
          subject: 'A host cancelled a confirmed booking',
          lines: [
            `${home(f)}, ${stay(f)}.`,
            `Reason given: ${f.cancelReason ?? 'none'}.`,
            f.refundUsd ? `The guest is owed ${usd(f.refundUsd)}.` : 'Nothing had been paid.',
            `Booking ${f.bookingId}.`,
          ],
          link: adminLink,
        },
      },
    ],
  },

  'refund.sent': {
    label: 'A refund is sent',
    render: (f) => [{
      to: 'guest',
      email: {
        subject: 'Your refund is on its way',
        lines: [
          hello(f.guestName),
          `We have sent your refund of ${refund(f)} for ${home(f)}.`,
          REFUND_TIMING,
        ],
        link: bookingLink(f),
      },
    }],
  },

  'refund.arrived': {
    label: 'A refund arrives',
    render: (f) => [{
      to: 'guest',
      email: {
        subject: 'Your refund has been paid',
        lines: [
          hello(f.guestName),
          `Your refund of ${refund(f)} for ${home(f)} has been paid back to the card or mobile money number you paid with.`,
          `If you cannot see it in a few days, write to ${f.supportEmail}.`,
        ],
        link: bookingLink(f),
      },
    }],
  },

  'refund.needs_attention': {
    label: 'A refund fails and needs a person',
    render: (f) => [{
      to: 'admin',
      email: {
        subject: 'A guest refund needs attention',
        lines: [
          `A refund of ${usd(f.refundUsd ?? 0)} for ${home(f)} could not be sent automatically and will not be retried.`,
          `Why: ${f.failureReason ?? 'not recorded'}.`,
          `Refund ${f.refundId}. Booking ${f.bookingId}.`,
        ],
        link: adminLink,
      },
    }],
  },

  'payout.sent': {
    label: 'A payout reaches the host',
    render: (f) => [{
      to: 'host',
      email: {
        subject: `Your payout for ${home(f)} has been sent`,
        lines: [
          hello(f.hostName),
          `We have sent your payout of ${payout(f)} for ${payoutFor(f)}.`,
          ...(f.payoutPesewas ? [PAYOUT_SENT_NOTE] : []),
          'It went to the payout method on your account. Mobile money usually arrives within minutes; a bank account can take a working day.',
        ],
        link: payoutsLink,
      },
      sms: sms(f.title, (t) => `FieGH: Your payout of ${f.payoutPesewas ? smsGhs(f.payoutPesewas) : usd(f.payoutUsd ?? 0)} for "${t}" has been sent to your payout method. ${payoutsUrl(f)}`),
    }],
  },

  'payout.failed': {
    label: 'A payout fails and needs a person',
    render: (f) => [
      {
        to: 'host',
        email: {
          subject: `Your payout for ${home(f)} is delayed`,
          lines: [
            hello(f.hostName),
            `We could not send your payout of ${payout(f)} for ${payoutFor(f)}.`,
            'Our team has been told and is looking into it. Please check that the payout method on your account is still correct.',
            `If you have questions, write to ${f.supportEmail}.`,
          ],
          link: payoutsLink,
        },
      },
      {
        to: 'admin',
        email: {
          subject: 'A host payout failed',
          lines: [
            `A payout of ${payout(f)} for ${home(f)} failed and will not be retried.`,
            `Why: ${f.failureReason ?? 'not recorded'}.`,
            `Payout ${f.payoutId}. Booking ${f.bookingId}.`,
          ],
          link: adminLink,
        },
      },
    ],
  },

  'payout.waiting': {
    label: 'A payout is waiting for a payout method',
    render: (f) => [{
      to: 'host',
      email: {
        subject: `A payout is waiting for you: ${home(f)}`,
        lines: [
          hello(f.hostName),
          `Your payout of ${payout(f)} for ${payoutFor(f)} is ready, but there is no payout method on your account yet.`,
          'Add a mobile money number or a bank account and we will send it within the hour.',
        ],
        link: { label: 'Add a payout method', path: '/dashboard/host/payouts' },
      },
      sms: sms(f.title, (t) => `FieGH: A payout for "${t}" is waiting. Add a payout method in FieGH to be paid: ${payoutsUrl(f)}`),
    }],
  },

  'payout.held_for_id': {
    label: 'A payout is waiting for the host\'s ID to be approved',
    render: (f) => [{
      to: 'host',
      email: {
        subject: `A payout is waiting for your ID check: ${home(f)}`,
        lines: [
          hello(f.hostName),
          `Your payout of ${payout(f)} for ${payoutFor(f)} is ready, but we have not approved your ID yet. We are holding it for you.`,
          'Send your ID and, once it is approved, the payout goes out on our next payout run.',
          ...(f.hostHasPayoutMethod === false ? ['You also have no payout method on your account yet. Please add one so we can pay you.'] : []),
        ],
        link: sendIdLink,
      },
      inApp: { title: 'A payout is waiting for your ID check', body: `${payout(f)} for ${home(f)} is held until your ID is approved. Send your ID to be paid.` },
    }],
  },

  'payout.held': {
    label: 'A payout is over the transfer limit and is held',
    render: (f) => [
      {
        to: 'host',
        email: {
          subject: `Your payout for ${home(f)} is being sent by our team`,
          lines: [
            hello(f.hostName),
            `Your payout of ${payout(f)} for ${payoutFor(f)} is larger than we can send in one automatic transfer.`,
            'Our team has been told and will send it to you directly. You do not need to do anything.',
            `If you have questions, write to ${f.supportEmail}.`,
          ],
          link: payoutsLink,
        },
      },
      {
        to: 'admin',
        email: {
          subject: 'A host payout is held: over the transfer limit',
          lines: [
            `A payout of ${payout(f)} for ${home(f)} is over the transfer limit. It was not sent and will not be split or retried.`,
            'Pay it to the host by hand.',
            `Payout ${f.payoutId}. Booking ${f.bookingId}.`,
          ],
          link: adminLink,
        },
        inApp: { title: 'A payout is held: over the transfer limit', body: `${payout(f)} for ${home(f)}. Pay it to the host by hand. Payout ${f.payoutId}.` },
      },
    ],
  },

  'rent.due_soon': {
    label: 'Rent falls due in a few days',
    render: (f) => [{
      to: 'guest',
      email: {
        subject: `Rent for ${home(f)} is due on ${ghanaDate(f.rentDue!)}`,
        lines: [
          hello(f.guestName),
          `Your rent of ${rent(f)} for ${home(f)} is due on ${ghanaDate(f.rentDue!)}. It covers ${rentMonth(f)}.`,
          RENT_HOW,
        ],
        link: rentLink(f),
      },
      sms: sms(f.title, (t) => `FieGH: Rent of ${smsRent(f)} for "${t}" is due on ${ghanaDate(f.rentDue!, true)}. Pay from your booking: ${bookingUrl(f)}`),
    }],
  },

  'rent.due_today': {
    label: 'Rent falls due today',
    render: (f) => [{
      to: 'guest',
      email: {
        subject: `Rent for ${home(f)} is due today`,
        lines: [
          hello(f.guestName),
          `Your rent of ${rent(f)} for ${home(f)} is due today. It covers ${rentMonth(f)}.`,
          RENT_HOW,
        ],
        link: rentLink(f),
      },
      sms: sms(f.title, (t) => `FieGH: Rent of ${smsRent(f)} for "${t}" is due today. Pay from your booking: ${bookingUrl(f)}`),
    }],
  },

  'rent.overdue': {
    label: 'Rent is late (sent daily to the tenant)',
    render: (f) => [{
      to: 'guest',
      email: {
        subject: `Your rent for ${home(f)} is late`,
        lines: [
          hello(f.guestName),
          `Your rent of ${rent(f)} for ${home(f)} was due on ${ghanaDate(f.rentDue!)} and has not been paid. It covers ${rentMonth(f)}.`,
          'Please pay it today. If rent stays unpaid, it can be taken from your damage deposit, and your host can end the tenancy at the end of the last month paid for.',
          ...(f.rentLastReminder ? ['This is our last reminder. Our team has been told and will be in touch.'] : []),
          `If you have already paid, or something is wrong, write to ${f.supportEmail}.`,
        ],
        link: rentLink(f),
      },
      sms: sms(f.title, (t) => `FieGH: Rent of ${smsRent(f)} for "${t}" was due on ${ghanaDate(f.rentDue!, true)} and is late. Please pay today: ${bookingUrl(f)}`),
    }],
  },

  'rent.overdue_notice': {
    label: 'Rent is late (the host and the admins are told once)',
    render: (f) => [
      {
        to: 'host',
        email: {
          subject: `Rent for ${home(f)} is late`,
          lines: [
            hello(f.hostName),
            `Your tenant's rent of ${usd(f.rentUsd ?? 0)} for ${home(f)}, due on ${ghanaDate(f.rentDue!)}, has not been paid.`,
            'We are reminding them every day. You are paid for a month once its rent has been paid.',
            'You can end the tenancy from your bookings page. It then ends at the end of the last month paid for.',
          ],
          link: hostBookingsLink,
        },
      },
      {
        to: 'admin',
        email: {
          subject: 'A rent payment is late',
          lines: [`${home(f)}: rent of ${usd(f.rentUsd ?? 0)} due on ${ghanaDate(f.rentDue!)} is unpaid.`, `Booking ${f.bookingId}.`],
          link: adminLink,
        },
      },
    ],
  },

  'rent.reminders_stopped': {
    label: 'Late rent reminders end and the admins are told',
    render: (f) => [{
      to: 'admin',
      email: {
        subject: 'Rent is still unpaid and reminders have stopped',
        lines: [
          `${home(f)}: rent of ${usd(f.rentUsd ?? 0)} due on ${ghanaDate(f.rentDue!)} is still unpaid. The tenant is no longer being reminded.`,
          'It can be covered from the damage deposit on the Rent tab, or the host can end the tenancy.',
          `Booking ${f.bookingId}.`,
        ],
        link: adminLink,
      },
      inApp: { title: 'Rent is still unpaid and reminders have stopped', body: `${home(f)}: ${usd(f.rentUsd ?? 0)} due on ${ghanaDate(f.rentDue!)}. Open the Rent tab. Booking ${f.bookingId}.` },
    }],
  },

  'rent.paid': {
    label: 'A rent payment is received',
    render: (f) => [
      {
        to: 'guest',
        email: {
          subject: `We received your rent for ${home(f)}`,
          lines: [
            hello(f.guestName),
            `We received your rent payment of ${rentPaid(f)} for ${home(f)}. It covers ${rentMonth(f)}.`,
            `This email is your receipt. Your reference is ${f.bookingId}.`,
          ],
          link: bookingLink(f),
        },
      },
      {
        to: 'host',
        email: {
          subject: `Rent received for ${home(f)}`,
          lines: [
            hello(f.hostName),
            `Your tenant has paid the rent for ${home(f)} for ${rentMonth(f)}.`,
            'Your payout is sent once that rent has fallen due.',
            ...(f.hostHasPayoutMethod === false ? ['You have not added a payout method yet. Please add one so we can pay you.'] : []),
          ],
          link: payoutsLink,
        },
      },
    ],
  },

  'rent.covered_from_deposit': {
    label: 'A missed rent payment is covered from the deposit',
    render: (f) => {
      const left = (f.shortfallUsd ?? 0) > 0
      return [
        {
          to: 'guest',
          email: {
            subject: `Rent for ${home(f)} was taken from your deposit`,
            lines: [
              hello(f.guestName),
              `Your rent for ${home(f)}, due on ${ghanaDate(f.rentDue!)}, was not paid, so ${usd(f.coveredUsd ?? 0)} has been taken from your damage deposit to cover it.`,
              left
                ? `That did not cover all of it. ${usd(f.shortfallUsd ?? 0)} is still owed for that period. Please pay it from your booking.`
                : 'That period is now paid for.',
              `${usd(f.depositLeftUsd ?? 0)} of your deposit is left.`,
              `If you think this is wrong, write to ${f.supportEmail}.`,
            ],
            link: left ? rentLink(f) : bookingLink(f),
          },
        },
        {
          to: 'host',
          email: {
            subject: `Missed rent for ${home(f)} was covered from the deposit`,
            lines: [
              hello(f.hostName),
              `Your tenant's rent for ${home(f)}, due on ${ghanaDate(f.rentDue!)}, was not paid. Our team has taken ${usd(f.coveredUsd ?? 0)} from the damage deposit to cover it.`,
              left
                ? `${usd(f.shortfallUsd ?? 0)} is still owed by the tenant for that period. You are paid for it once it has been paid in full.`
                : 'That period is now paid for, and your payout follows as usual.',
              `${usd(f.depositLeftUsd ?? 0)} of the deposit is left.`,
            ],
            link: hostBookingsLink,
          },
        },
        {
          to: 'admin',
          inApp: {
            title: 'Rent was covered from a deposit',
            body: `${home(f)}: ${usd(f.coveredUsd ?? 0)} taken from the deposit for rent due on ${ghanaDate(f.rentDue!)}. ${left ? `${usd(f.shortfallUsd ?? 0)} still owed.` : 'Covered in full.'} Booking ${f.bookingId}.`,
          },
        },
      ]
    },
  },

  'tenancy.ended_early': {
    label: 'A host or an admin ends a tenancy early',
    render: (f) => {
      const by = f.endedBy === 'ADMIN' ? 'FieGH' : 'Your host'
      return [
        {
          to: 'guest',
          email: {
            subject: `Your tenancy at ${home(f)} ends on ${ghanaDate(f.tenancyEndsOn!)}`,
            lines: [
              hello(f.guestName),
              `${by} has ended your tenancy at ${home(f)}. It now ends on ${ghanaDate(f.tenancyEndsOn!)}, the end of the last month that was paid for.`,
              'No more rent is due after that date, and nothing already paid is refunded. Your damage deposit is returned by our team after you move out.',
              `If you have questions, write to ${f.supportEmail}.`,
            ],
            link: bookingLink(f),
          },
        },
        {
          to: 'host',
          email: {
            subject: `The tenancy at ${home(f)} ends on ${ghanaDate(f.tenancyEndsOn!)}`,
            lines: [
              hello(f.hostName),
              `The tenancy at ${home(f)} has been ended${f.endedBy === 'ADMIN' ? ' by our team' : ''}. It now ends on ${ghanaDate(f.tenancyEndsOn!)}, the end of the last month that was paid for.`,
              'The dates after that are open for booking again. You are still paid for every month already paid for.',
            ],
            link: hostBookingsLink,
          },
        },
        {
          to: 'admin',
          inApp: { title: 'A tenancy was ended early', body: `${home(f)} now ends on ${ghanaDate(f.tenancyEndsOn!)}. Ended by ${f.endedBy === 'ADMIN' ? 'an admin' : 'the host'}. Booking ${f.bookingId}.` },
        },
      ]
    },
  },

  'payout_method.changed': {
    label: 'A host changes their payout method',
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'Your payout method was changed',
        lines: [
          hello(f.userName),
          `The payout method on your FieGH account was changed to ${f.payoutMethodLabel ?? 'a new account'}.`,
          `If this was you, there is nothing to do. If it was not, write to ${f.supportEmail} straight away.`,
        ],
        link: payoutsLink,
      },
      sms: payoutMethodSms(f.supportEmail),
    }],
  },

  'dispute.raised': {
    label: 'A problem is reported on a booking',
    render: (f) => {
      const byGuest = f.raisedByRole === 'GUEST'
      return [
        {
          to: byGuest ? 'guest' : 'host',
          email: {
            subject: `We have your report about ${home(f)}`,
            lines: [
              hello(byGuest ? f.guestName : f.hostName),
              `We have received your report about ${home(f)} (${stay(f)}): ${f.disputeReason}.`,
              `The ${byGuest ? 'host' : 'guest'} can reply once, and then our team decides. We aim to decide within 3 working days.`,
            ],
            link: { label: 'View your report', path: `/bookings/${f.bookingId}/problem` },
          },
        },
        {
          to: byGuest ? 'host' : 'guest',
          email: {
            subject: `A problem was reported about ${home(f)}`,
            lines: [
              hello(byGuest ? f.hostName : f.guestName),
              `${byGuest ? 'Your guest' : 'Your host'} has reported a problem with the stay at ${home(f)} (${stay(f)}): ${f.disputeReason}.`,
              'You can read it and reply once, with photos if you have them. Our team then decides. We aim to decide within 3 working days.',
              ...(byGuest ? ['Your payout for this stay waits until the decision is made.'] : []),
            ],
            link: { label: 'Read it and reply', path: `/bookings/${f.bookingId}/problem` },
          },
        },
        {
          to: 'admin',
          email: {
            subject: `A ${byGuest ? 'guest' : 'host'} reported a problem`,
            lines: [`${home(f)}, ${stay(f)}: ${f.disputeReason}.`, `Booking ${f.bookingId}.`],
            link: adminLink,
          },
        },
      ]
    },
  },

  'dispute.replied': {
    label: 'The other side replies to a reported problem',
    render: (f) => {
      const byGuest = f.raisedByRole === 'GUEST'
      return [
        {
          to: byGuest ? 'guest' : 'host',
          email: {
            subject: `There is a reply to your report about ${home(f)}`,
            lines: [
              hello(byGuest ? f.guestName : f.hostName),
              `The ${byGuest ? 'host' : 'guest'} has replied to the problem you reported about ${home(f)}.`,
              'Our team will now decide. We aim to decide within 3 working days.',
            ],
            link: { label: 'Read the reply', path: `/bookings/${f.bookingId}/problem` },
          },
        },
        {
          to: 'admin',
          email: {
            subject: 'A reported problem has a reply',
            lines: [`${home(f)}: the ${byGuest ? 'host' : 'guest'} has replied. It is ready to decide.`, `Booking ${f.bookingId}.`],
            link: adminLink,
          },
        },
      ]
    },
  },

  'dispute.decided': {
    label: 'A reported problem is decided',
    render: (f) => (['guest', 'host'] as const).map((to) => ({
      to,
      email: {
        subject: `A decision on the problem reported about ${home(f)}`,
        lines: [
          hello(to === 'guest' ? f.guestName : f.hostName),
          `Our team has decided the problem reported about ${home(f)} (${stay(f)}).`,
          `Decision: ${f.outcomeLabel}.`,
          ...(f.resolution ? [`Why: ${f.resolution}`] : []),
          ...(to === 'guest' && f.refundUsd ? [`You will be refunded ${refund(f)}. ${REFUND_TIMING}`] : []),
          'Decisions are final.',
        ],
        link: { label: 'View the decision', path: `/bookings/${f.bookingId}/problem` },
      },
    })),
  },

  'dispute.correction': {
    label: 'A correction is written on a decided problem',
    render: (f) => (['guest', 'host'] as const).map((to) => ({
      to,
      email: {
        subject: `An update on the problem reported about ${home(f)}`,
        lines: [
          hello(to === 'guest' ? f.guestName : f.hostName),
          `Our team has added a note to the problem reported about ${home(f)}:`,
          f.note ?? '',
        ],
        link: { label: 'View it', path: `/bookings/${f.bookingId}/problem` },
      },
    })),
  },

  'verification.submitted': {
    label: 'Someone submits their ID',
    render: (f) => [{
      to: 'admin',
      inApp: { title: 'An ID is waiting for review', body: `${firstName(f.userName) || 'Someone'} has submitted their ID. Open the Verifications tab to review it.` },
    }],
  },

  'verification.decided': {
    label: 'An ID check is approved or rejected',
    render: (f) => {
      const approved = f.verificationStatus === 'APPROVED'
      return [{
        to: 'user',
        email: {
          subject: approved ? 'Your ID has been checked' : 'We could not check your ID',
          lines: approved
            ? [
                hello(f.userName),
                'Your ID has been checked. Your profile now shows "ID checked".',
                ...(f.userIsHost ? ['We can now pay you. Any payouts that were waiting for your ID check are no longer held for it and go out on our normal payout schedule.'] : []),
              ]
            : [
                hello(f.userName),
                'We could not verify the ID you sent. This is usually because the photo was unclear or part of the document was cut off.',
                `You can send it again at any time. If you need help, write to ${f.supportEmail}.`,
                ...(f.userIsHost ? ['Until your ID is approved we hold your payouts. Nothing is lost: they are sent once it is approved.'] : []),
              ],
          link: approved ? { label: 'Open FieGH', path: '/' } : { label: 'Send your ID again', path: '/auth/verify-id' },
        },
        inApp: approved
          ? { title: 'Your ID has been checked', body: 'Your profile now shows "ID checked".' }
          : { title: 'We could not check your ID', body: 'Please send a clear photo of the whole document again.' },
      }]
    },
  },

  'listing.held': {
    label: 'An admin switches a listing off',
    render: (f) => [{
      to: 'host',
      email: {
        subject: `Your listing ${home(f)} has been switched off`,
        lines: [
          hello(f.hostName),
          `Our team has switched off your listing ${home(f)}, so guests cannot see or book it for now.`,
          `Bookings already confirmed are not affected. To find out why, or to have it looked at again, write to ${f.supportEmail}.`,
        ],
        link: { label: 'Open your dashboard', path: '/dashboard/host' },
      },
      inApp: { title: 'Your listing has been switched off', body: `${home(f)} is hidden from guests for now. Write to ${f.supportEmail} to have it looked at again.` },
    }],
  },

  'listing.auto_held': {
    label: 'A listing is held for containing contact details',
    render: (f) => [
      {
        to: 'host',
        email: {
          subject: `Your listing ${home(f)} is on hold`,
          lines: [
            hello(f.hostName),
            `Your listing ${home(f)} is on hold because its description looks like it contains contact details (a phone number, an email address or a messaging app).`,
            'Listings cannot carry contact details: it keeps bookings and payments safe for you and your guests. Please remove them, and our team will switch the listing back on.',
          ],
          link: { label: 'Edit your listing', path: `/dashboard/host/listings/${f.listingId}/edit` },
        },
        inApp: { title: 'Your listing is on hold', body: `${home(f)}: the description looks like it contains contact details. Remove them and our team will switch it back on.` },
      },
      {
        to: 'admin',
        inApp: { title: 'A listing was put on hold', body: `${home(f)}: the description looks like it contains contact details. Open the Listings tab to review it.` },
      },
    ],
  },

  'listing.checked': {
    label: 'An admin records that a listing\'s address and photos were checked',
    render: (f) => [{
      to: 'host',
      email: {
        subject: `We have checked the address and photos of ${home(f)}`,
        lines: [
          hello(f.hostName),
          `We have checked the address and photos of ${home(f)}. It now shows "${CHECK_BADGE}" to guests until ${ghanaDate(f.checkExpires!)}.`,
          'If you change the address or the photos, it is removed until we check again.',
        ],
        link: { label: 'Open your dashboard', path: '/dashboard/host' },
      },
    }],
  },

  'listing.check_removed': {
    label: 'A listing\'s check is removed, by an admin or by an edit',
    render: (f) => [{
      to: 'host',
      email: {
        subject: `${home(f)} no longer shows "${CHECK_BADGE}"`,
        lines: [
          hello(f.hostName),
          `${home(f)} no longer shows "${CHECK_BADGE}". Reason: ${f.checkRemovedWhy}.`,
          `${f.listingStillLive === false ? '' : 'Your listing is still live. '}Write to ${f.supportEmail} to arrange a new check.`,
        ],
        link: { label: 'Open your dashboard', path: '/dashboard/host' },
      },
    }],
  },

  'listing.check_expiring': {
    label: 'A listing\'s check runs out in 30 days',
    render: (f) => [{
      to: 'host',
      email: {
        subject: `The check on ${home(f)} runs out on ${ghanaDate(f.checkExpires!)}`,
        lines: [
          hello(f.hostName),
          `The check on ${home(f)} runs out on ${ghanaDate(f.checkExpires!)}. Write to ${f.supportEmail} to arrange a new one.`,
          `After that date the listing stays live without "${CHECK_BADGE}".`,
        ],
        link: { label: 'Open your dashboard', path: '/dashboard/host' },
      },
    }],
  },

  'listing.reactivated': {
    label: 'An admin switches a listing back on',
    render: (f) => [{
      to: 'host',
      email: {
        subject: `Your listing ${home(f)} is live again`,
        lines: [hello(f.hostName), `Your listing ${home(f)} has been switched back on. Guests can see and book it again.`],
        link: { label: 'View your listing', path: `/listings/${f.listingId}` },
      },
      inApp: { title: 'Your listing is live again', body: `${home(f)} has been switched back on.` },
    }],
  },

  'message.received': {
    label: 'A new message in the inbox',
    optional: true,
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'You have a new message on FieGH',
        lines: [
          hello(f.userName),
          `${firstName(f.senderName) || 'Someone'} sent you a message${f.title ? ` about ${f.title}` : ''}.`,
          'Open your inbox to read it and reply. Please keep messages and payments on FieGH.',
        ],
        link: { label: 'Open your inbox', path: f.inboxPath ?? '/dashboard/guest/messages' },
      },
    }],
  },

  'booking.completed': {
    label: 'A stay ends: please review',
    optional: true,
    render: (f) => [
      {
        to: 'guest',
        email: {
          subject: `How was your stay at ${home(f)}?`,
          lines: [
            hello(f.guestName),
            `We hope you enjoyed your stay at ${home(f)}.`,
            'A short review helps other guests and your host. It is shown once you have both written one.',
          ],
          link: { label: 'Write a review', path: '/dashboard/guest' },
        },
      },
      {
        to: 'host',
        email: {
          subject: `How was your guest at ${home(f)}?`,
          lines: [
            hello(f.hostName),
            `The stay at ${home(f)} from ${stay(f)} has ended.`,
            'A short review of your guest helps other hosts. It is shown once you have both written one.',
          ],
          link: { label: 'Write a review', path: '/dashboard/host/bookings' },
        },
      },
    ],
  },

  'review.received': {
    label: 'Someone is reviewed',
    optional: true,
    render: (f) => [{
      to: 'user',
      email: {
        subject: f.reviewPublished ? 'You have a new review' : 'You have been reviewed',
        lines: [
          hello(f.userName),
          f.reviewPublished
            ? `${firstName(f.senderName) || 'Someone'} reviewed you after the stay at ${home(f)}. You can read it on your profile.`
            : `${firstName(f.senderName) || 'Someone'} has written a review after the stay at ${home(f)}. Write yours and you will both see what the other said.`,
        ],
        link: f.reviewPublished ? { label: 'Read it', path: '/profile/edit' } : { label: 'Write your review', path: f.inboxPath ?? '/dashboard/guest' },
      },
    }],
  },

  'account.welcome': {
    label: 'Someone creates an account',
    optional: true,
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'Welcome to FieGH',
        lines: [
          hello(f.userName),
          'Akwaaba, and welcome to FieGH. Fie means home in Twi.',
          'You can find a home for a few nights, a few months or the long term, and pay safely by mobile money or card. FieGH holds your payment until after you have checked in.',
          'Verifying your ID takes a few minutes and helps hosts say yes.',
        ],
        link: { label: 'Find a home', path: '/search' },
      },
    }],
  },

  'account.became_host': {
    label: 'A guest becomes a host',
    optional: true,
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'Welcome to hosting on FieGH',
        lines: [
          hello(f.userName),
          'Your account can now host. Three things get you ready for your first guest:',
          '1. Add your home, with clear photos and an honest description.',
          '2. Add a payout method, so we can pay you.',
          '3. Verify your ID, so guests know who they are booking with.',
        ],
        link: { label: 'Open your host dashboard', path: '/dashboard/host' },
      },
    }],
  },

  'account.verify_email': {
    label: 'Someone signs up: confirm the email address',
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'Confirm your email address for FieGH',
        lines: [
          hello(f.userName),
          'Please confirm that this is your email address. Open the link below and press the button on the page.',
          'The link works once, for 24 hours. If you did not create a FieGH account, you can ignore this email and nothing will happen.',
        ],
        link: secretLink('Confirm your email', '/auth/confirm-email'),
      },
    }],
  },

  'account.confirm_new_email': {
    label: 'Changing email: the link sent to the new address',
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'Confirm your new email address for FieGH',
        lines: [
          hello(f.userName),
          'You asked to use this address for your FieGH account. Open the link below and press the button on the page to make the change.',
          'Until you do, your account keeps its current email. The link works once, for 24 hours. If you did not ask for this, you can ignore this email and nothing will change.',
        ],
        link: secretLink('Confirm your new email', '/auth/confirm-email'),
      },
    }],
  },

  'account.email_change_requested': {
    label: 'Changing email: the current address is told',
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'A change of email was asked for on your FieGH account',
        lines: [
          hello(f.userName),
          `Someone signed in to your FieGH account asked to change its email to ${f.newEmailMasked}.`,
          'Nothing has changed yet. The email changes only if the link we sent to that new address is followed.',
          `If this was you, there is nothing to do here. ${NOT_YOU(f)}`,
        ],
      },
    }],
  },

  'account.email_changed': {
    label: 'Changing email: the old address is told it has changed',
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'The email on your FieGH account has changed',
        lines: [
          hello(f.userName),
          `The email on your FieGH account is now ${f.newEmailMasked}. Messages about your account and bookings will go there from now on, and this address can no longer be used to sign in.`,
          `If this was you, there is nothing to do. ${NOT_YOU(f)}`,
        ],
      },
    }],
  },

  'account.password_reset': {
    label: 'Someone asks to reset a password',
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'Reset your FieGH password',
        lines: [
          hello(f.userName),
          'We were asked to reset the password on your FieGH account. Open the link below to choose a new one.',
          'The link works once, for one hour. If you did not ask for this, you can ignore this email: your password stays as it is.',
        ],
        link: secretLink('Choose a new password', '/auth/reset-password'),
      },
    }],
  },

  'account.password_changed': {
    label: 'A password is reset',
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'Your FieGH password was changed',
        lines: [
          hello(f.userName),
          'The password on your FieGH account was changed, and the account was signed out everywhere. Sign in again with the new password.',
          `If this was you, there is nothing more to do. ${NOT_YOU(f)}`,
        ],
        link: { label: 'Sign in', path: '/login' },
      },
    }],
  },

  'account.password_updated': {
    label: 'A password is changed from the profile page',
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'Your FieGH password was changed',
        lines: [
          hello(f.userName),
          'The password on your FieGH account was changed from your profile page. Every other device was signed out.',
          `If this was you, there is nothing more to do. ${NOT_YOU(f)}`,
        ],
        link: { label: 'Open your profile', path: '/profile/edit' },
      },
    }],
  },

  'account.suspended': {
    label: 'An admin suspends an account',
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'Your FieGH account has been suspended',
        lines: [
          hello(f.userName),
          'We have suspended your FieGH account. You cannot sign in for now.',
          'If you host, your homes are not shown in search and cannot be booked, and we hold your payouts until the account is restored. Bookings already made are not cancelled by this.',
          `If you think this is a mistake, write to ${f.supportEmail}.`,
        ],
      },
    }],
  },

  'account.restored': {
    label: 'An admin restores a suspended account',
    render: (f) => [{
      to: 'user',
      email: {
        subject: 'Your FieGH account has been restored',
        lines: [
          hello(f.userName),
          'Your FieGH account is no longer suspended. You can sign in again.',
          'If you host, your homes are back in search, and any payouts that were waiting are sent in the usual way.',
        ],
        link: { label: 'Sign in', path: '/login' },
      },
    }],
  },
} satisfies Record<string, Template>

export type EventName = keyof typeof TEMPLATES
export const EVENT_NAMES = Object.keys(TEMPLATES) as EventName[]

/** The body stored in the log and sent as the plain-text email. */
export function emailText(email: NonNullable<Piece['email']>, appUrl: string, footer: string): string {
  return [
    ...email.lines.filter(Boolean),
    ...(email.link ? [`${email.link.label}: ${appUrl}${email.link.path}`] : []),
    footer,
  ].join('\n\n')
}

/** What goes under every email. Optional ones say how to turn them off. */
export function emailFooter(f: Pick<Facts, 'appUrl' | 'supportEmail'>, optional: boolean): string {
  return optional
    ? `FieGH. You can turn off emails like this one in your profile: ${f.appUrl}/profile/edit`
    : `FieGH. This message is about your booking or your account, so it is always sent. Questions? Write to ${f.supportEmail}`
}

// ── Sample data for the admin preview ──────────────────────────────────────

export const SAMPLE_FACTS: Facts = {
  appUrl: 'https://fiegh.com',
  supportEmail: SUPPORT_EMAIL,
  bookingId: 'cmexamplebooking0000000001',
  listingId: 'cmexamplelisting0000000001',
  title: 'Sea-view apartment in Labadi with a garden',
  checkIn: new Date('2027-03-09T12:00:00Z'),
  checkOut: new Date('2027-03-12T12:00:00Z'),
  guestName: 'Ama Owusu',
  hostName: 'Kwame Mensah',
  userName: 'Ama Owusu',
  senderName: 'Kwame Mensah',
  totalUsd: 386,
  usdToGhs: 15.5,
  paidPesewas: 598_300,
  payBy: new Date('2027-03-02T15:45:00Z'),
  hostHasPayoutMethod: false,
  hostIdApproved: false,
  userIsHost: true,
  cancelReason: 'The home is no longer available',
  refundUsd: 386,
  refundPesewas: 598_300,
  refundId: 'cmexamplerefund00000000001',
  expiredFor: 'UNPAID_EXPIRED',
  acceptedRequest: true,
  payoutUsd: 276,
  payoutPesewas: 427_800,
  payoutId: 'cmexamplepayout00000000001',
  payoutMethodLabel: 'MTN Mobile Money, ending 4567',
  failureReason: 'Paystack returned HTTP 400: Account closed',
  raisedByRole: 'GUEST',
  disputeReason: 'The home was not clean',
  outcomeLabel: 'Part of the stay price is refunded to the guest',
  resolution: 'The photos show the kitchen and bathroom had not been cleaned. One night is refunded.',
  note: 'The refund amount in our first message was wrong. The correct amount is $95.00.',
  verificationStatus: 'APPROVED',
  inboxPath: '/dashboard/guest/messages',
  reviewPublished: true,
  instalmentId: 'cmexampleinstalment0000001',
  rentUsd: 1333.33,
  rentDue: new Date('2027-06-09T12:00:00Z'),
  rentPeriodStart: new Date('2027-06-09T12:00:00Z'),
  rentDaysLate: 3,
  rentLastReminder: false,
  coveredUsd: 600,
  shortfallUsd: 733.33,
  depositLeftUsd: 0,
  tenancyEndsOn: new Date('2027-07-09T12:00:00Z'),
  endedBy: 'HOST',
  newEmailMasked: 'a***@example.com',
  checkExpires: new Date('2028-03-12T10:00:00Z'),
  checkRemovedWhy: 'the photos were changed',
  listingStillLive: true,
}
