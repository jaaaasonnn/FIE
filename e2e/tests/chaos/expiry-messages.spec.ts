import { spawnSync } from 'child_process'
import path from 'path'
import { test, expect } from '../../lib/test'
import { db, ageBooking } from '../../lib/db'
import { fakes } from '../../lib/fakes'
import { cron, type World } from '../../lib/world'

// The expiry messages (journeys/expiry-messages.spec.ts) with messaging switched off, and a dry run. Here
// because they need the stack to themselves: the first restarts the app on 3201 with MESSAGING_ENABLED unset,
// and a dry run must not meet another test's live expiry run, which takes every booking that is due.

const RUN = path.resolve(__dirname, '../../run.mjs')
const launcher = (...args: string[]) => { const r = spawnSync('node', [RUN, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } as unknown as NodeJS.ProcessEnv }); if (r.status !== 0) throw new Error(`launcher ${args.join(' ')} failed: ${r.stdout}${r.stderr}`) }

/** A request the host accepted, not paid, past its time to pay and the grace. */
async function acceptedUnpaid(world: World) {
  const host = await world.host()
  const guest = await world.guest()
  const home = await world.listing(host, { instantBook: false })
  const id = await world.mustBook(guest, home.id)
  expect((await host.call('PATCH', `/api/bookings/${id}`, { action: 'accept' })).status).toBe(200)
  await ageBooking(id, 25.5 / 24)
  return { host, guest, id }
}
const rows = (id: string) => db.messageLog.findMany({ where: { bookingId: id, event: 'booking.expired' } })

test.describe('expiry messages, on their own', () => {
  test.describe('with messaging switched off', () => {
    test.beforeAll(() => { launcher('app:kill', '3201'); launcher('app:start', '3201', '--messaging-off') })
    test.afterAll(() => { launcher('app:kill', '3201'); launcher('app:start', '3201') })

    test('every message is recorded as LOGGED, the in-app notices are written, and no email leaves', async ({ world }) => {
      const { host, guest, id } = await acceptedUnpaid(world)
      expect((await cron('expire-bookings', { server: 1 })).status).toBe(200)
      await expect.poll(async () => (await db.booking.findUniqueOrThrow({ where: { id } })).cancelReason).toBe('UNPAID_EXPIRED')
      await expect.poll(async () => (await rows(id)).length).toBe(4)
      const byWho = Object.fromEntries((await rows(id)).map((m) => [`${m.recipientRole} ${m.channel}`, m.status]))
      expect(byWho).toEqual({ 'GUEST EMAIL': 'LOGGED', 'HOST EMAIL': 'LOGGED', 'GUEST IN_APP': 'SENT', 'HOST IN_APP': 'SENT' })
      expect(await db.notification.count({ where: { userId: { in: [guest.id, host.id] }, type: 'BOOKING_EXPIRED' } })).toBe(2)
      // The send job (on the server with messaging off) sends nothing, and a row logged while off is never sent later
      expect((await cron('send-messages', { server: 1 })).status).toBe(200)
      expect((await cron('send-messages')).status).toBe(200)
      for (const who of [guest, host]) expect((await fakes.inbox(who.email)).filter((m) => /expired/i.test(m.subject))).toHaveLength(0)
      expect((await rows(id)).filter((m) => m.channel === 'EMAIL').map((m) => m.status)).toEqual(['LOGGED', 'LOGGED'])
    })
  })

  test('a dry run reports the booking and writes nothing', async ({ world }) => {
    const { id } = await acceptedUnpaid(world)
    const before = await db.booking.findUniqueOrThrow({ where: { id } })
    const run = await cron('expire-bookings', { dryRun: true })
    expect(run.status).toBe(200)
    expect(run.json.mode).toBe('dry-run')
    expect(run.json.results).toContainEqual(expect.objectContaining({ bookingId: id, kind: 'UNPAID', action: 'would-expire' }))
    // Nothing written, then or after the response
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    expect(await db.booking.findUniqueOrThrow({ where: { id } })).toEqual(before)
    expect(await rows(id)).toEqual([])
    expect(await db.notification.count({ where: { type: 'BOOKING_EXPIRED', userId: { in: [before.guestId, before.hostId] } } })).toBe(0)
  })
})
