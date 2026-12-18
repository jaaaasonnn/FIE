import type { Page } from '@playwright/test'
import { test, expect } from '../../lib/test'
import { audit } from '../../lib/phoneFit'
import type { Actor } from '../../lib/world'

// AS45 (seen on a real iPhone at about 402 px): an open conversation on a phone was wider than the screen. The
// safety notice was cut off on the right, the person's own right-aligned bubbles showed only their first letters,
// and the message field ran past the edge. Here, at 320, 360, 390, 402 and 430 px, in both inboxes, a conversation
// with short and long messages from both sides, one long unbroken word and one long link: the page does not scroll
// sideways, every bubble, the notice and the field end inside the screen, no bubble's words run out of it, and the
// phone fit check (text outside its box, 44 px targets, 12 px text) finds nothing. @core: it sets its own widths.

const WIDTHS = [320, 360, 390, 402, 430]
const onlyIn = () => test.skip(!['chromium', 'iphone', 'android'].includes(test.info().project.name), 'widths are set by the test; three set-ups are enough')

const NOTICE = 'Never share payment details outside FieGH. Report suspicious requests.'
const WORD = 'Supercalifragilisticexpialidocious'.repeat(3)
const LINK = 'https://www.example.com/directions/to/the/house/in/east-legon?from=kotoka-international-airport&by=car&avoid=tolls'
const FROM_HOST = [
  'Welcome!',
  'The key is with the caretaker at the gate. He is there from seven in the morning until late in the evening, so any time is fine.',
  `Directions: ${LINK}`,
]
const FROM_GUEST = [
  'Thank you',
  'We land at about six in the evening and will come straight from the airport, probably by taxi, so around eight.',
  `My booking note says ${WORD}`,
  LINK,
]

async function conversation(world: import('../../lib/world').World): Promise<{ guest: Actor; host: Actor }> {
  const host = await world.host()
  const guest = await world.guest()
  const home = await world.listing(host)
  const bookingId = await world.mustBook(guest, home.id)
  const send = async (from: Actor, to: Actor, content: string) =>
    expect((await from.call('POST', '/api/messages', { receiverId: to.id, content, bookingId, listingId: home.id })).status).toBe(201)
  for (let i = 0; i < FROM_GUEST.length; i++) {
    if (FROM_HOST[i]) await send(host, guest, FROM_HOST[i])
    await send(guest, host, FROM_GUEST[i])
  }
  return { guest, host }
}

/** What reaches past the screen's right (or left) edge, or whose words run out of their own box */
async function overflow(page: Page, where: string): Promise<string[]> {
  const out: string[] = []
  const vw = await page.evaluate(() => window.innerWidth)
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth)
  if (scroll !== vw) out.push(`${where}: the page is ${scroll} px wide at ${vw}`)
  const boxes: [string, import('@playwright/test').Locator][] = [
    ['the notice', page.getByText(NOTICE, { exact: true })],
    ['the message field', page.getByRole('textbox', { name: 'Message', exact: true })],
    ['the send button', page.locator('form button[type="submit"]')],
    // A bubble holds its words and then its time
    ...[...FROM_HOST, ...FROM_GUEST].map((text) => [`the bubble "${text.slice(0, 24)}"`, page.locator('div.rounded-2xl', { hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })] as [string, import('@playwright/test').Locator]),
  ]
  for (const [name, box] of boxes) {
    await expect(box, `${where}: ${name}`).toHaveCount(1)
    const r = await box.evaluate((el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, scroll: el.scrollWidth, client: el.clientWidth } })
    if (r.right > vw + 0.5 || r.left < -0.5) out.push(`${where}: ${name} spans ${Math.round(r.left)}-${Math.round(r.right)} on a ${vw} px screen`)
    if (r.scroll > r.client + 1) out.push(`${where}: ${name}'s words run out of it (${r.scroll} > ${r.client})`)
  }
  return out
}

test.describe('an open conversation on a phone fits the screen (AS45)', () => {
  for (const inbox of ['guest', 'host'] as const) {
    test(`the ${inbox}'s conversation at 320 to 430 px: nothing wider than the screen @core`, async ({ page, world, signIn }) => {
      onlyIn()
      test.setTimeout(180_000)
      const { guest, host } = await conversation(world)
      const [me, other] = inbox === 'guest' ? [guest, host] : [host, guest]
      await signIn(me)
      const found: string[] = []
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 })
        await page.goto(`/dashboard/${inbox}/messages`, { waitUntil: 'load' })
        await page.getByRole('button').filter({ hasText: other.name }).click()
        await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
        await expect(page.locator('div.rounded-2xl', { hasText: /^Thank you/ })).toBeVisible()
        await page.waitForTimeout(300)
        const where = `${width}px ${inbox}`
        found.push(...await overflow(page, where), ...await audit(page, where))
      }
      expect(found).toEqual([])
    })
  }
})

// AS49: "Message Host" (booking page, checkout) and "Message Guest" (host's bookings) open the booking's thread with
// no message yet. That empty thread, with a long listing title, at 320 to 430 px in both inboxes: nothing wider than
// the screen, the header's name and title, the notice, the "Say hello" line, the field and the send button inside it,
// and the phone fit check finds nothing.
const LONG_TITLE = 'Spacious three-bedroom family house with garden, generator and borehole near the East Legon shopping mall'

async function emptyOverflow(page: Page, where: string, title: string): Promise<string[]> {
  const out: string[] = []
  const vw = await page.evaluate(() => window.innerWidth)
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth)
  if (scroll !== vw) out.push(`${where}: the page is ${scroll} px wide at ${vw}`)
  const boxes: [string, import('@playwright/test').Locator][] = [
    ['the notice', page.getByText(NOTICE, { exact: true })],
    ['the "Say hello" line', page.getByText(`No messages yet. Say hello about ${title}.`, { exact: true })],
    ['the header title', page.locator('p.font-semibold.truncate').locator('xpath=following-sibling::p[1]')],
    ['the message field', page.getByRole('textbox', { name: 'Message', exact: true })],
    ['the send button', page.locator('form button[type="submit"]')],
  ]
  for (const [name, box] of boxes) {
    await expect(box, `${where}: ${name}`).toHaveCount(1)
    const r = await box.evaluate((el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, scroll: el.scrollWidth, client: el.clientWidth, truncated: getComputedStyle(el).textOverflow === 'ellipsis' } })
    if (r.right > vw + 0.5 || r.left < -0.5) out.push(`${where}: ${name} spans ${Math.round(r.left)}-${Math.round(r.right)} on a ${vw} px screen`)
    if (!r.truncated && r.scroll > r.client + 1) out.push(`${where}: ${name}'s words run out of it (${r.scroll} > ${r.client})`)
  }
  return out
}

test.describe('an empty thread opened from a booking fits the screen on a phone (AS49)', () => {
  for (const inbox of ['guest', 'host'] as const) {
    test(`the ${inbox}'s empty booking thread at 320 to 430 px: nothing wider than the screen @core`, async ({ page, world, signIn }) => {
      onlyIn()
      test.setTimeout(180_000)
      const host = await world.host()
      const guest = await world.guest()
      const home = await world.listing(host, { title: LONG_TITLE })
      const bookingId = await world.mustBook(guest, home.id)
      const [me, other] = inbox === 'guest' ? [guest, host] : [host, guest]
      const q = new URLSearchParams({ [inbox === 'guest' ? 'hostId' : 'guestId']: other.id, bookingId, listingId: home.id })
      await signIn(me)
      const found: string[] = []
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 })
        await page.goto(`/dashboard/${inbox}/messages?${q}`, { waitUntil: 'load' })
        await expect(page.getByText(`No messages yet. Say hello about ${LONG_TITLE}.`, { exact: true })).toBeVisible()
        await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
        await page.waitForTimeout(300)
        const where = `${width}px ${inbox} empty`
        found.push(...await emptyOverflow(page, where, LONG_TITLE), ...await audit(page, where))
      }
      expect(found).toEqual([])
    })
  }
})
