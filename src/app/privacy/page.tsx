import { SUPPORT_EMAIL } from '@/lib/contact'
import { BottomBar } from '@/components/layout/BottomBar'
import { pageMeta, pageTitle } from '@/lib/seo'
import { APP_DESCRIPTION } from '@/lib/appManifest'

// The page's own heading, and the site's description (lib/seo.ts)
export const metadata = pageMeta({ title: pageTitle('Privacy Policy'), description: APP_DESCRIPTION, path: '/privacy' })

export default function PrivacyPage() {
  return (
    <>
    <div style={{ backgroundColor: 'var(--color-bg)' }}>
      <header className="max-w-3xl mx-auto px-4 pt-10 md:pt-14">
        <h1 className="text-[2.25rem] md:text-[3rem] mb-2" style={{ color: 'var(--color-text-primary)' }}>
          Privacy Policy
        </h1>
        <p style={{ color: 'var(--color-text-secondary)' }}>Last updated: January 2025, FieGH Platform</p>
      </header>

      <div className="max-w-3xl mx-auto px-4 pt-10 pb-16 md:pb-24">
        <div className="space-y-8 text-sm text-[#4A4540] leading-relaxed">
          {[
            {
              title: '1. Information We Collect',
              body: 'We collect: personal information (name, email, phone, nationality); identity documents (Ghana Card, Passport, Voter ID, selfie) for verification; booking and payment information; messages sent through the platform; device and usage data (IP address, browser, pages visited).'
            },
            {
              title: '2. How We Use Your Information',
              body: 'We use your information to: operate the FieGH platform; verify your identity; process payments and payouts; send booking confirmations and other messages about your bookings by email, SMS and in the app; calculate trust scores; improve the platform through analytics; comply with Ghanaian law.'
            },
            {
              title: '3. Identity Document Security',
              body: 'Your Ghana Card, Passport, or Voter ID is only used for verification. It is stored securely and never shared with other users. Only authorized FieGH staff can access ID documents for verification purposes. Selfie images are used for identity matching only.'
            },
            {
              title: '4. Payment Data',
              body: 'Payment processing is handled by Paystack and mobile money operators (MTN, Telecel, AT (AirtelTigo)). FieGH does not store raw card numbers. We store transaction references, amounts, and status for bookkeeping and dispute resolution.'
            },
            {
              title: '5. Sharing Your Information',
              body: 'We share limited information with: hosts (your name, profile photo, and trust score when you book); guests (host name, profile photo, whether their ID has been checked); Paystack and MoMo operators (for payment processing); government authorities (only when legally required). We do not sell your data to third parties.'
            },
            {
              title: '6. Emails, SMS and Notifications',
              body: 'We send messages about your bookings, payments and account by email and in the app, and by SMS for the few that cannot wait, such as a new booking request, a confirmed booking, a cancellation or a payout. These are always sent, because they are about your booking or your money. A few emails are optional (new messages in your inbox, reminders to write a review, reviews you receive and welcome notes) and you can turn them off on your profile page. We do not send marketing messages. Messages are delivered by email and SMS providers acting on our behalf, who receive only what is needed to deliver them.'
            },
            {
              title: '7. Data Retention',
              body: 'We retain your account data as long as your account is active. Transaction records are kept for 7 years for financial compliance. ID verification records are retained for 3 years after account closure. You may request deletion of your account at any time.'
            },
            {
              title: '8. Your Rights',
              body: `You have the right to: access your personal data; correct inaccurate information; delete your account; export your data; withdraw consent for optional processing. Contact ${SUPPORT_EMAIL} to exercise these rights.`
            },
            {
              title: '9. Cookies',
              body: 'We use essential cookies for authentication and platform functionality. We do not use advertising cookies. You can manage cookies through your browser settings.'
            },
            {
              title: '10. Contact',
              body: `For privacy questions, or any other help, contact ${SUPPORT_EMAIL}.`
            },
          ].map(({ title, body }) => (
            <div key={title}>
              <h2 className="text-lg font-bold mb-2" style={{ color: 'var(--color-text-primary)' }}>{title}</h2>
              <p>{body}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
      <BottomBar />
    </>
  )
}
