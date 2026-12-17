import { test, expect } from '../../lib/test'
import { db, ageBooking } from '../../lib/db'
import { cron, type Actor, type World } from '../../lib/world'

// What the guest and the host are told when the expiry job ends an unpaid booking (UNPAID_EXPIRED):
//   - the guest: the email and in-app notice they always had, word for word;
//   - the host of an accepted request: an email, with a link to their bookings, and an in-app notice;
//   - the host of an instant booking, which they never saw as a request: the in-app notice only.
// Which kind it was is read from the deadline (wasAcceptedRequest, src/lib/payDeadline.ts).
// Messaging switched off and a dry run are in tests/chaos/expiry-messages.spec.ts: the first restarts an app
// server, and the second needs no other test's live expiry run (each run takes every booking that is due).

const GUEST_SUBJECT = /^Your booking for .+ has expired$/m

async function unpaid(world: World, kind: 'INSTANT' | 'ACCEPTED') {
  const host = await world.host({ name: `Kofi Host ${Date.now().toString(36)}` })
  const guest = await world.guest({ name: `Abena Guest${Date.now().toString(36)}` })
  const home = await world.listing(host, { instantBook: kind === 'INSTANT' })
  const id = await world.mustBook(guest, home.id)
  if (kind === 'ACCEPTED') expect((await host.call('PATCH', `/api/bookings/${id}`, { action: 'accept' })).status).toBe(200)
  // Past the time to pay and the 15 minutes' grace: an hour for an instant booking, 24 for an accepted request
  await ageBooking(id, kind === 'INSTANT' ? 1.5 / 24 : 25.5 / 24)
  return { host, guest, home, id }
}

/** The booking's message log, as "ROLE CHANNEL" */
const logged = async (id: string) =>
  (await db.messageLog.findMany({ where: { bookingId: id, event: 'booking.expired' } })).map((m) => `${m.recipientRole} ${m.channel}`).sort()

async function expire(id: string) {
  expect((await cron('expire-bookings')).status).toBe(200)
  await expect.poll(async () => (await db.booking.findUniqueOrThrow({ where: { id } })).status).toBe('CANCELLED')
  expect(await db.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({ cancelledBy: 'SYSTEM', cancelReason: 'UNPAID_EXPIRED' })
}

const notices = (who: Actor) => db.notification.findMany({ where: { userId: who.id, type: 'BOOKING_EXPIRED' } })

async function guestToldAsBefore(guest: Actor, home: { id: string; title: string }) {
  const [mail] = await guest.mail(GUEST_SUBJECT)
  expect(mail.subject).toBe(`Your booking for ${home.title} has expired`)
  expect(mail.text).toMatch(new RegExp(`Your booking at ${escape(home.title)} from .+ was not paid in time, so the dates have been released\\.`))
  expect(mail.text).toContain('Nothing was charged. You can book again if the dates are still free.')
  expect(mail.text).toContain(`Look at the home again: `)
  expect(mail.text).toContain(`/listings/${home.id}`)
  const [notice] = await notices(guest)
  expect(notice.title).toBe('Your booking expired')
  expect(notice.body).toMatch(new RegExp(`^${escape(home.title)}, .+\\. It was not paid in time\\. Nothing was charged\\.$`))
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

test.describe('an unpaid booking expires', () => {
  test('an instant booking: the guest is told as before, the host in the app only', async ({ world }) => {
    const { host, guest, home, id } = await unpaid(world, 'INSTANT')
    await expire(id)
    await expect.poll(() => logged(id)).toEqual(['GUEST EMAIL', 'GUEST IN_APP', 'HOST IN_APP'])
    await guestToldAsBefore(guest, home)

    await expect.poll(async () => (await notices(host)).length).toBe(1)
    const [notice] = await notices(host)
    expect(notice.title).toBe('An unpaid booking expired')
    expect(notice.body).toMatch(new RegExp(`^${escape(home.title)}, .+\\. The guest did not pay in time, so the dates are open again\\.$`))
    // No email to the host, after the send job has run
    expect((await host.inbox()).filter((m) => /expired/i.test(m.subject))).toHaveLength(0)
  })

  test('an accepted request: the host gets an email with a link to their bookings, and an in-app notice', async ({ world }) => {
    const { host, guest, home, id } = await unpaid(world, 'ACCEPTED')
    await expire(id)
    await expect.poll(() => logged(id)).toEqual(['GUEST EMAIL', 'GUEST IN_APP', 'HOST EMAIL', 'HOST IN_APP'])
    await guestToldAsBefore(guest, home)

    const [mail] = await host.mail(/request for .+ has expired/)
    const first = guest.name.split(' ')[0]
    expect(mail.subject).toMatch(new RegExp(`^${first}'s request for \\d+ \\w+ to \\d+ \\w+ has expired$`))
    expect(mail.text).toMatch(new RegExp(`You accepted ${first}'s request to stay at ${escape(home.title)} from .+, but it was not paid in time, so it has expired\\. The dates are open again\\.`))
    expect(mail.text).toMatch(/Open your bookings: http:\/\/localhost:\d+\/dashboard\/host\/bookings/)
    const [notice] = await notices(host)
    expect(notice.title).toBe('A request you accepted expired')
    expect(notice.body).toMatch(new RegExp(`^${escape(home.title)}, .+\\. The guest did not pay in time, so the dates are open again\\.$`))
  })

  test('running the job again changes nothing and writes no message', async ({ world }) => {
    const { host, guest, id } = await unpaid(world, 'ACCEPTED')
    await expire(id)
    await expect.poll(() => logged(id)).toHaveLength(4)
    const before = await db.booking.findUniqueOrThrow({ where: { id } })
    const rows = await db.messageLog.count({ where: { bookingId: id } })
    for (let i = 0; i < 2; i++) {
      const run = await cron('expire-bookings')
      expect(run.status).toBe(200)
      expect((run.json.results as { bookingId: string }[]).some((r) => r.bookingId === id)).toBe(false)
    }
    expect(await db.booking.findUniqueOrThrow({ where: { id } })).toEqual(before)
    expect(await db.messageLog.count({ where: { bookingId: id } })).toBe(rows)
    expect((await notices(host)).length).toBe(1)
    expect((await notices(guest)).length).toBe(1)
  })

  test('the admin messages page lists the rows', async ({ world }) => {
    const { id, home } = await unpaid(world, 'ACCEPTED')
    await expire(id)
    await expect.poll(() => logged(id)).toHaveLength(4)
    const admin = await world.admin()
    const r = await admin.call('GET', '/api/admin/messages?event=booking.expired')
    expect(r.status).toBe(200)
    const mine = (r.json.messages as { bookingId: string; recipientRole: string; channel: string; subject: string | null }[]).filter((m) => m.bookingId === id)
    expect(mine.map((m) => `${m.recipientRole} ${m.channel}`).sort()).toEqual(['GUEST EMAIL', 'GUEST IN_APP', 'HOST EMAIL', 'HOST IN_APP'])
    expect(mine.find((m) => m.recipientRole === 'GUEST' && m.channel === 'EMAIL')!.subject).toBe(`Your booking for ${home.title} has expired`)
    expect(mine.find((m) => m.recipientRole === 'HOST' && m.channel === 'IN_APP')!.subject).toBe('A request you accepted expired')
  })
})
