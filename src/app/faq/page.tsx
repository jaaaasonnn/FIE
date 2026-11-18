import type { Metadata } from 'next'
import Link from 'next/link'
import { BadgeCheck, Shield, CreditCard, MessageSquare, ShieldAlert } from 'lucide-react'
import { RENTAL_MODES } from '@/lib/rentalModes'
import { FaqAccordion } from '@/components/faq/FaqAccordion'
import { POLICIES, POLICY_LABELS, policyRuleLines } from '@/lib/cancellationPolicy'
import { DECISION_AIM, GUEST_REASONS, HOST_REASONS, MAX_EVIDENCE_PER_SIDE } from '@/lib/disputes'
import { COMMISSION_PERCENT, GUEST_FEE_CHARGED, GUEST_FEE_LINE, HOST_KEEPS_PERCENT, PAYOUT_IN_CEDIS_LINE } from '@/lib/fees'
import { ADVANCE_RULE_NOTE } from '@/lib/rentRules'
import { SUPPORT_EMAIL } from '@/lib/contact'
import { CHECK_FAQ } from '@/lib/listingCheckRules'
import { PAYOUTS_NEED_ID, WHO_NEEDS_ID } from '@/lib/hostId'
import { BottomBar } from '@/components/layout/BottomBar'
import { pageMeta } from '@/lib/seo'

// Built from the dispute rules in lib/disputes.ts
const PROBLEM_ANSWER =
  'Open the booking and choose "Report a problem" on the check-in day or the day after. Tell us what is wrong ('
  + Object.values(GUEST_REASONS).map((r) => r.toLowerCase()).join(', ')
  + `) and add up to ${MAX_EVIDENCE_PER_SIDE} photos. The host can reply once, and the host is not paid while your report is open. ${DECISION_AIM}`
const OUTCOME_ANSWER =
  'Our team reads both sides and decides one of three things: a full refund of everything you paid, a partial refund taken from the stay price, or no refund, in which case the host is paid as normal. You will see the decision and the reason on the booking. Decisions are final.'
const HOST_PROBLEM_ANSWER =
  'Open the booking and choose "Report a problem" on the check-out day or within the two days after. A host report ('
  + Object.values(HOST_REASONS).map((r) => r.toLowerCase()).join(', ')
  + `) is about the damage deposit. Add up to ${MAX_EVIDENCE_PER_SIDE} photos; the guest can reply once. Our team then decides whether the deposit is returned to the guest or kept, in full or in part, for you. ${DECISION_AIM}`

// Built from the same table the refund is worked out from
const CANCEL_ANSWER =
  `Yes. You can cancel from your bookings page up to the day before check-in, and you will see the exact refund before you confirm. How much comes back depends on the cancellation policy the host chose (Flexible, Moderate or Strict), which is shown on the listing page, at checkout and on your booking. From the check-in day onwards, contact support at ${SUPPORT_EMAIL}.`
const REFUND_ANSWER =
  'For short stays: '
  + POLICIES.map((p) => `${POLICY_LABELS[p]}: ${policyRuleLines('SHORT_STAY', p).join(' ')}`).join(' ')
  + " Monthly and long-term stays have longer notice periods, shown on each listing, and we never keep more than one month's rent."
  + (GUEST_FEE_CHARGED ? ' The service fee is refunded only with a full refund.' : '')
  + ' The damage deposit is always refunded if you cancel before check-in. Refunds go back to the card or mobile money number you paid with and can take up to 10 working days.'


export const metadata: Metadata = pageMeta({
  title: 'FAQ | FieGH',
  description:
    'How short stays, monthly lets and long-term leases work on FieGH, how payments are protected, and answers to common questions from guests and hosts.',
  path: '/faq',
})

// ── Three ways to rent (moved here from the homepage) ───────────────────────
const RENTAL_DETAILS: Record<string, { length: string; desc: string }> = {
  SHORT_STAY: {
    length: 'Nightly and weekly',
    desc: 'Perfect for Detty December, business trips, or holiday escapes. Book for 1 night or a few weeks, with instant confirmation on Instant Book listings.',
  },
  TEMP_STAY: {
    length: '1 to 11 months',
    desc: 'Relocating for work? Visiting family from the diaspora? Monthly furnished rentals with flexible lease terms.',
  },
  PERMANENT: {
    length: '12 months and up',
    desc: 'Long-term tenancy agreements with clear advance payment terms upfront. No surprises: everything is agreed before you move in.',
  },
}

// ── Rent with confidence (moved here from the homepage) ─────────────────────
const TRUST = [
  {
    icon: BadgeCheck,
    title: 'Host ID checks',
    desc: 'Hosts can have their Ghana Card, Passport or Voter ID checked by FieGH. Those who have show "Host ID checked".',
  },
  {
    icon: Shield,
    title: 'Payments held by FieGH',
    desc: 'Your payment is held by FieGH, and for short stays the host is paid 48 hours after check-in. If anything is wrong when you arrive, report a problem from your booking by the end of the day after check-in.',
  },
  {
    icon: CreditCard,
    title: 'MoMo and card payments',
    desc: 'Pay with MTN MoMo, Vodafone Cash, AirtelTigo Money, or Visa/Mastercard via Paystack.',
  },
  {
    icon: MessageSquare,
    title: 'In-app messaging',
    desc: "Chat directly with your host before booking. No need to share phone numbers until you're ready.",
  },
]

const FAQS = [
  {
    id: 'general',
    category: 'General',
    questions: [
      { q: 'What does "Fie" mean?', a: '"Fie" (pronounced fee-yeh) means "home" in Twi, one of Ghana\'s most widely spoken languages. FieGH helps you find yours, with Ghanaian hospitality at the heart of the experience.' },
      { q: 'What regions does FieGH cover?', a: 'FieGH is live in Accra and Kumasi today. More cities and regions open as hosts list homes there, and the region tiles on the homepage show where homes are available right now.' },
      { q: 'Is FieGH only for Ghanaians?', a: 'No! FieGH is for anyone looking for a stay or a longer rental: locals, diaspora, expats, tourists, and business travellers. We accept international payments via card.' },
    ],
  },
  {
    id: 'payments',
    category: 'Payments',
    questions: [
      { q: 'What payment methods are accepted?', a: 'We accept MTN Mobile Money, Vodafone Cash, AirtelTigo Money, and Visa/Mastercard debit or credit cards. All payments are processed via Paystack, Ghana\'s leading payment gateway.' },
      { q: 'Are my payments safe?', a: 'Yes. Your payment is held by FieGH, not paid straight to the host. For short stays the host is paid 48 hours after check-in. If there is a problem when you arrive, report it from your booking by the end of the day after check-in, and the host is not paid until we have decided.' },
      { q: 'What currencies are accepted?', a: 'Prices are listed in USD and shown in GHS (Ghana Cedis) for reference. The exchange rate updates automatically every 6 hours, and MoMo payments are converted at the current rate.' },
      { q: 'Can I pay in Ghana Cedis?', a: 'Yes. When paying via MoMo, the amount is charged in GHS at the current exchange rate shown at checkout.' },
      { q: 'Why can\'t I pay outside the app?', a: 'For your protection. Cash and direct bank transfers have no protection. If you pay outside FieGH, we cannot help you recover funds in case of a scam. Always book and pay through the app.' },
    ],
  },
  {
    id: 'bookings',
    category: 'Bookings',
    questions: [
      { q: 'What\'s the difference between Short Stay, Monthly, and Long-Term?', a: 'Short Stay is nightly or weekly (like Airbnb). Monthly is 1 to 11 months, ideal for workers or diaspora visitors. Long-Term is 12 months and up, with a formal tenancy agreement. Hosts can enable one or more of these on each listing.' },
      { q: 'What is Instant Book?', a: 'Instant Book means your booking is confirmed automatically without waiting for host approval. Not all listings have this. Some hosts prefer to approve guests manually.' },
      { q: 'What happens if the property doesn\'t match the listing?', a: PROBLEM_ANSWER },
      { q: 'What can happen after I report a problem?', a: OUTCOME_ANSWER },
      { q: 'Can I cancel my booking?', a: CANCEL_ANSWER },
      { q: 'How much do I get back if I cancel?', a: REFUND_ANSWER },
      { q: 'What if the host cancels?', a: `You are refunded everything you paid: the stay price${GUEST_FEE_CHARGED ? ', the service fee' : ''} and the damage deposit.` },
    ],
  },
  {
    id: 'verification',
    category: 'ID checks',
    questions: [
      { q: 'Why should I have my ID checked?', a: 'Ghana\'s rental market has historically suffered from fraud. An ID check helps us know that a guest or host is a real, accountable person. ' + WHO_NEEDS_ID },
      { q: 'What ID is accepted?', a: 'We accept Ghana Card (NIA), Passport, and Voter ID. Hosts outside Ghana can use their national passport.' },
      { q: 'How long does an ID check take?', a: 'Usually within a few hours. Sometimes up to 24 hours. We will email you and show a notice in the app once it has been reviewed.' },
    ],
  },
  {
    id: 'listing-checks',
    category: 'Listing checks',
    questions: CHECK_FAQ,
  },
  {
    id: 'hosting',
    category: 'Hosting',
    questions: [
      { q: 'How much does it cost to list on FieGH?', a: `Listing is completely free. FieGH takes a ${COMMISSION_PERCENT} commission from each payout, so you keep ${HOST_KEEPS_PERCENT} of the rent. ${GUEST_FEE_LINE} No listing fees, no subscription.` },
      { q: 'What is Superhost status?', a: 'Superhost is automatically awarded to hosts with a 4.8+ average rating and at least 10 completed reviews. It shows as a gold badge on your profile and listings, and increases your bookings.' },
      { q: 'How do I get paid?', a: 'For short stays you get paid 48 hours after the guest checks in, via MTN MoMo (primary) or bank transfer (secondary). For monthly and long-term stays you are paid for the first payment 48 hours after move-in, and for each later month once its rent has been paid and has fallen due. ' + PAYOUTS_NEED_ID + ' You will see your net payout (after the ' + COMMISSION_PERCENT + ' commission) clearly in your dashboard. ' + PAYOUT_IN_CEDIS_LINE },
      { q: 'What if a guest reports a problem with my home?', a: 'You are notified and can reply once, with photos. The payout for that stay waits until our team decides. ' + DECISION_AIM },
      { q: 'What if a guest damages my home?', a: HOST_PROBLEM_ANSWER },
      { q: 'For long-term rentals, how do I collect advance payment?', a: `Choose how many months of rent the tenant pays up front when you create the listing. ${ADVANCE_RULE_NOTE} The tenant sees this before they book, pays the advance and the deposit through FieGH once you accept, and then pays each month through FieGH. We remind them before each payment is due.` },
    ],
  },
]

const ON_THIS_PAGE = [
  { id: 'ways-to-rent', label: 'Three ways to rent' },
  { id: 'trust', label: 'Rent with confidence' },
  ...FAQS.map(({ id, category }) => ({ id, label: category })),
]

const h2 = 'text-[1.5rem] md:text-[1.75rem] mb-5 scroll-mt-24'
const linkStyle = { color: 'var(--color-accent-deep)' }

export default function FAQPage() {
  return (
    <>
    <div style={{ backgroundColor: 'var(--color-bg)' }}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 md:pt-14 pb-16 md:pb-24">
        <header className="mb-10 md:mb-14">
          <h1 className="text-[2.25rem] md:text-[3rem]" style={{ color: 'var(--color-text-primary)' }}>
            Frequently asked questions
          </h1>
          <p className="mt-3 text-base md:text-lg max-w-[60ch]" style={{ color: 'var(--color-text-secondary)' }}>
            Everything you need to know about FieGH. For a step-by-step walkthrough, see{' '}
            <Link href="/how-it-works" className="focus-ring rounded-sm font-semibold underline underline-offset-4 decoration-1" style={linkStyle}>
              How it Works
            </Link>.
          </p>
        </header>

        <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-14">
          {/* On this page */}
          <nav aria-label="On this page" className="hidden lg:block">
            <ul className="sticky top-24 space-y-2.5 text-sm">
              {ON_THIS_PAGE.map(({ id, label }) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="focus-ring rounded-sm font-medium hover:underline underline-offset-4"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="space-y-14 md:space-y-16">
            {/* ── Three ways to rent ── */}
            <section aria-labelledby="ways-to-rent">
              <h2 id="ways-to-rent" className={h2}>Three ways to rent</h2>
              <p className="mb-7 text-[15px] max-w-[60ch]" style={{ color: 'var(--color-text-secondary)' }}>
                Whether you need a place for a night or a year, there&apos;s a calm path to the right home.
              </p>
              <div
                className="grid grid-cols-1 md:grid-cols-3 border-t md:border-t-0 divide-y md:divide-y-0 md:divide-x divide-[var(--color-border)]"
                style={{ borderColor: 'var(--color-border)' }}
              >
                {RENTAL_MODES.map(({ value, label, plural, icon: Icon }) => (
                  <div key={value} className="py-6 md:py-0 md:px-6 md:first:pl-0 md:last:pr-0 flex flex-col">
                    <Icon size={22} strokeWidth={1.75} aria-hidden style={{ color: 'var(--color-accent-deep)' }} />
                    <h3 className="mt-3 text-lg" style={{ color: 'var(--color-text-primary)' }}>{label}</h3>
                    <p className="text-sm font-semibold" style={{ color: 'var(--color-accent-deep)' }}>
                      {RENTAL_DETAILS[value].length}
                    </p>
                    <p className="mt-3 mb-4 text-sm leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
                      {RENTAL_DETAILS[value].desc}
                    </p>
                    <Link
                      href={`/search?mode=${value}`}
                      className="focus-ring rounded-sm mt-auto self-start text-sm font-semibold underline underline-offset-4 decoration-1"
                      style={linkStyle}
                    >
                      Browse {plural}
                    </Link>
                  </div>
                ))}
              </div>
            </section>

            {/* ── Rent with confidence ── */}
            <section aria-labelledby="trust">
              <h2 id="trust" className={h2}>Rent with confidence</h2>
              <p className="mb-7 text-[15px] max-w-[60ch]" style={{ color: 'var(--color-text-secondary)' }}>
                FieGH grew from Ghanaian culture, trust systems, and payment infrastructure, and that warmth shapes how we host.
              </p>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-8">
                {TRUST.map(({ icon: Icon, title, desc }) => (
                  // A group in a list of terms may hold only the term and its description, so the
                  // icon sits inside the term, placed where it was: to the left, with the same gap
                  <div key={title} className="relative pl-[38px]">
                    <dt className="font-semibold" style={{ color: 'var(--color-text-primary)' }}>
                      <Icon size={22} strokeWidth={1.75} aria-hidden className="absolute left-0 top-0.5" style={{ color: 'var(--color-accent-deep)' }} />
                      {title}
                    </dt>
                    <dd className="mt-1 text-sm leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>{desc}</dd>
                  </div>
                ))}
              </dl>

              <div
                className="mt-9 p-5 rounded-2xl flex items-start gap-3"
                style={{ backgroundColor: 'var(--color-accent-subtle)' }}
              >
                <ShieldAlert size={20} aria-hidden className="flex-shrink-0 mt-0.5" style={{ color: 'var(--color-accent-deep)' }} />
                <p className="text-sm leading-relaxed" style={{ color: 'var(--color-text-primary)' }}>
                  <strong>Stay safe:</strong> Never pay outside the FieGH app.
                  FieGH does not support direct bank transfers or cash payments. Report any host asking you
                  to pay outside the platform immediately.
                </p>
              </div>
            </section>

            {/* ── Questions ── */}
            {FAQS.map(({ id, category, questions }) => (
              <section key={id} aria-labelledby={id}>
                <h2 id={id} className={h2}>{category}</h2>
                <FaqAccordion questions={questions} />
              </section>
            ))}

            {/* ── Contact ── */}
            <section
              className="pt-9 border-t flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5"
              style={{ borderColor: 'var(--color-border)' }}
            >
              <div>
                <h2 className="text-xl mb-1">Still have questions?</h2>
                <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                  Our team is available via WhatsApp and email.
                </p>
              </div>
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="pressable focus-ring self-start sm:self-auto flex-shrink-0 inline-flex items-center justify-center h-12 px-7 rounded-full text-sm font-bold whitespace-nowrap hover:bg-[var(--color-accent-hover)]"
                style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-text-primary)' }}
              >
                Contact support
              </a>
            </section>
          </div>
        </div>
      </div>
    </div>
      <BottomBar />
    </>
  )
}
