import type { Page } from '@playwright/test'
import { test, expect } from '../../lib/test'
import type { Actor, World } from '../../lib/world'

// AS49 (seen on beta): "Message Host" on a booking page went to the inbox with nothing to say which conversation, so
// a guest who had never written to the host found an empty inbox ("No messages yet.") and no way to write. The
// booking page, checkout's paid screen and the host's "Message Guest" now name the other person, the booking and the
// listing, and the inbox opens that booking's thread, empty if need be, with the message box ready for a first
// message. Each test starts with no message between the two, sends the first one through the page, and checks the
// other side receives it. @core: every set-up, at its own width (thread beside the list on a tablet and desktop, on
// its own on a phone).

const FIELD = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true })

async function pair(world: World): Promise<{ guest: Actor; host: Actor; home: { id: string; title: string } }> {
  const host = await world.host()
  const guest = await world.guest()
  const home = await world.listing(host)
  return { guest, host, home }
}

/** The thread with `other` about `title` is open, empty, with the message box ready */
async function emptyThreadOpen(page: Page, other: Actor, title: string) {
  await expect(page.getByText(`No messages yet. Say hello about ${title}.`, { exact: true })).toBeVisible()
  await expect(FIELD(page)).toBeVisible()
  await expect(FIELD(page)).toBeEditable()
  // The thread's header: the other person's name and the listing's title (both cut with an ellipsis if long)
  // (the list's rows give the name in a span; only the thread's header has it in a paragraph)
  const name = page.locator('p.font-semibold.truncate', { hasText: other.name })
  await expect(name).toBeVisible()
  await expect(name.locator('xpath=following-sibling::p[1]')).toHaveText(title)
  await expect(page.getByText('Your inbox is quiet')).toBeHidden()
}

/** Types and sends `text` through the page; the server answers 201 and the bubble is drawn */
async function sendFirst(page: Page, text: string) {
  await FIELD(page).fill(text)
  const sent = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/messages')
  await page.locator('form button[type="submit"]').click()
  expect((await sent).status()).toBe(201)
  await expect(page.locator('div.rounded-2xl', { hasText: new RegExp(`^${text}`) })).toBeVisible()
  await expect(page.getByText(/^No messages yet\. Say hello about/)).toBeHidden()
}

/** What `to` has from `from` on this booking, read through the API */
async function received(to: Actor, from: Actor, bookingId: string): Promise<string[]> {
  const r = await to.call('GET', `/api/messages?otherUserId=${from.id}&bookingId=${bookingId}`)
  expect(r.status).toBe(200)
  return (r.json.messages as { senderId: string; content: string }[]).filter((m) => m.senderId === from.id).map((m) => m.content)
}

function expectSeedAddress(page: Page, inbox: 'guest' | 'host', other: Actor, bookingId: string, listingId: string) {
  const url = new URL(page.url())
  expect(url.pathname).toBe(`/dashboard/${inbox}/messages`)
  expect(url.searchParams.get(inbox === 'guest' ? 'hostId' : 'guestId')).toBe(other.id)
  expect(url.searchParams.get('bookingId')).toBe(bookingId)
  expect(url.searchParams.get('listingId')).toBe(listingId)
}

test.describe('"Message Host" and "Message Guest" open the booking\'s thread, ready for a first message (AS49)', () => {
  test('the booking page: a guest with no messages writes first, the host gets it and replies @core', async ({ page, world, signIn }) => {
    const { guest, host, home } = await pair(world)
    const bookingId = await world.mustBook(guest, home.id)
    expect((await guest.call('GET', '/api/messages')).json.messages).toHaveLength(0)
    await signIn(guest)
    await page.goto(`/bookings/${bookingId}`)
    await page.getByRole('link', { name: 'Message Host' }).click()
    await page.waitForURL(/\/dashboard\/guest\/messages\?/)
    expectSeedAddress(page, 'guest', host, bookingId, home.id)
    await emptyThreadOpen(page, host, home.title)

    await sendFirst(page, 'Hello, what time can we check in?')
    expect(await received(host, guest, bookingId)).toEqual(['Hello, what time can we check in?'])

    // The host's reply reaches the open thread (it polls every 8 s)
    expect((await host.call('POST', '/api/messages', { receiverId: guest.id, content: 'Any time after two', bookingId, listingId: home.id })).status).toBe(201)
    await expect(page.locator('div.rounded-2xl', { hasText: /^Any time after two/ })).toBeVisible({ timeout: 20_000 })
  })

  test('checkout\'s paid screen: "Message Host" opens the thread and the first message goes @core', async ({ page, world, signIn }) => {
    const { guest, host, home } = await pair(world)
    const { id: bookingId } = await world.paidBooking(guest, home.id)
    await signIn(guest)
    await page.goto(`/checkout/${bookingId}`)
    await expect(page.getByRole('button', { name: 'View My Bookings' })).toBeVisible()
    await page.getByRole('button', { name: 'Message Host' }).click()
    await page.waitForURL(/\/dashboard\/guest\/messages\?/)
    expectSeedAddress(page, 'guest', host, bookingId, home.id)
    await emptyThreadOpen(page, host, home.title)
    await sendFirst(page, 'Thanks, booked!')
    expect(await received(host, guest, bookingId)).toEqual(['Thanks, booked!'])
  })

  test('the host\'s bookings: "Message Guest" opens the thread and the host writes first @core', async ({ page, world, signIn }) => {
    const { guest, host, home } = await pair(world)
    const bookingId = await world.mustBook(guest, home.id)
    await signIn(host)
    await page.goto('/dashboard/host/bookings')
    // A new host with this one booking: one "Message Guest"
    await expect(page.getByRole('heading', { name: guest.name, exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'Message Guest' }).click()
    await page.waitForURL(/\/dashboard\/host\/messages\?/)
    expectSeedAddress(page, 'host', guest, bookingId, home.id)
    await emptyThreadOpen(page, guest, home.title)
    await sendFirst(page, 'Welcome! The caretaker has the key.')
    expect(await received(guest, host, bookingId)).toEqual(['Welcome! The caretaker has the key.'])
  })

  test('a booking that already has a thread opens that thread, not a second one @core', async ({ page, world, signIn }) => {
    const { guest, host, home } = await pair(world)
    const bookingId = await world.mustBook(guest, home.id)
    expect((await host.call('POST', '/api/messages', { receiverId: guest.id, content: 'Welcome', bookingId, listingId: home.id })).status).toBe(201)
    await signIn(guest)
    await page.goto(`/bookings/${bookingId}`)
    await page.getByRole('link', { name: 'Message Host' }).click()
    await page.waitForURL(/\/dashboard\/guest\/messages\?/)
    await expect(page.locator('div.rounded-2xl', { hasText: /^Welcome/ })).toBeVisible()
    await expect(FIELD(page)).toBeVisible()
    await expect(page.getByText(/^No messages yet\. Say hello about/)).toHaveCount(0)
    // One row for this host in the list (hidden beside the thread on a phone, so counted whether shown or not)
    await expect(page.locator('button', { hasText: host.name }).filter({ hasText: home.title })).toHaveCount(1)
    await sendFirst(page, 'Thank you') // a reply here, through the same box
    expect(await received(host, guest, bookingId)).toEqual(['Thank you'])
  })
})
